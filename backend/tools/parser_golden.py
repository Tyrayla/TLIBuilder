"""Pin and compare private, season-wide modifier parser results.

Run from the checkout root: py -3.12 backend/tools/parser_golden.py --pin
Outputs contain private catalog text and belong in tli-data, never this repository.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from dataclasses import asdict
import difflib
import json
import os
from pathlib import Path
import re
import sys

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from engine.modifier_lines import line_text
from persistence import season_manager


# Fields contain modifier text, rather than names, provenance, glossary entries,
# rendered raw-page duplicates, or numerical metadata. New catalogs are rejected
# until their text-bearing fields have been reviewed here.
CATALOGS = {
    "_craft_base_types": ("gear_affixes", "gear"),
    "_craft_base_items": ("gear_bases", "gear"),
    "_legendary_gear": ("legendary_gear", "gear"),
    "_grafts": ("grafts", "gear"),
    "_hero_memories": ("hero_memories", "memory"),
    "_memory_revival": ("memory_revival", "memory"),
    "_pact_spirits": ("pactspirits", "spirit"),
    "_hero_traits": ("hero_traits", "trait"),
    "_divinity_slates": ("slates", "node"),
    "_new_god_talents": ("slates", "node"),
    "_ethereal_prism": ("prisms", "node"),
    "_destiny": ("destiny", "spirit"),
    "_belt_blends": ("belt_blends", "core"),
    "_tower_sequence": ("tower_sequence", "gear"),
    "_skills": ("skills", "skill"),
    "_tartarus_skills": ("tartarus_skills", "skill"),
    "_origin_tartarus_skills": ("origin_tartarus_skills", "skill"),
    "_followers": ("followers", "custom"),
}
METADATA_FILES = {
    "_season", "_legendary_gear_index", "_hero_memory_log_crosswalk",
    "_minion_base_stats", "_minion_coefficient_overrides", "_talent_tree_selector_icons",
}
TEXT_FIELDS = {
    "effects", "effect", "modifiers", "modifier", "implicits", "explicits",
    "implicit", "detail", "description_lines", "simple_description", "detailed_description",
    "base_affixes", "random_affixes", "affix", "effect_text", "main_skill_effect",
}
AFFIX_FIELDS = {"affixes", "base_affixes", "random_affixes", "implicits", "explicits",
                "corrosion_base_affixes", "sweet_dream_affixes"}
SKIP_FIELDS = {"glossary", "raw_text", "expression", "numeric_values", "effect_raw"}
PERMISSIVE = {
    "enemy_cursed": True, "enemy_numbed": True, "numbed_stacks": 10,
    "fervor_rating": 100, "focus_blessings": 4, "ignite_stacks": 5,
    "ailment_type_count": 3, "standing_still": True, "willpower_stacks": 6,
}
STATUSES = ("resolved", "inert", "unsupported")


def stable(value) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def data_root() -> Path:
    return Path(season_manager._DATA_ROOT)


def public_ci() -> bool:
    return any(os.environ.get(name, "").strip().lower() not in ("", "0", "false")
               for name in ("CI", "GITHUB_ACTIONS"))


def selected_season(season: str | None) -> str:
    season = season if season is not None else season_manager.get_active_season()
    if not season or not re.fullmatch(r"[A-Za-z0-9_-]+", season):
        raise ValueError("Select a season with --season or hydrate data/seasons/.active")
    return season


def collect_corpus(root: Path, season: str) -> tuple[list[dict], list[str]]:
    """One row per exact nonblank text, retaining every distinct resolver context.

    Source counts deduplicate text within a source. Origins retain repeated tiers,
    variants, and entities so grouping the golden never discards their provenance.
    """
    folder = root / "seasons" / season
    if not folder.is_dir():
        raise FileNotFoundError(f"Missing season dataset: {folder}")
    corpus: dict[str, dict[str, dict]] = defaultdict(dict)
    files = []

    def add(text, source, mode, origin, **context):
        text = line_text(text).strip()
        if not text:
            return
        context = {"mode": mode, **context}
        key = stable(context)
        reading = corpus[text].setdefault(key, {"context": context, "origins": []})
        reading["origins"].append({"source": source, "path": origin})

    def walk(obj, source, mode, path, field="", item_id=None, trait_id=None):
        if isinstance(obj, list):
            for i, child in enumerate(obj):
                walk(child, source, mode, f"{path}/{i}", field, item_id, trait_id)
        elif isinstance(obj, dict):
            item_id = obj.get("item_id", item_id)
            trait_id = obj.get("trait_id", trait_id)
            if source == "belt_blends" and obj.get("talent_type") not in (None, "core"):
                mode = "node"
            if "raw_text" in obj and ("affix_kind" in obj or field in AFFIX_FIELDS):
                affix = {k: obj[k] for k in ("affix_kind", "condition", "numeric_values") if k in obj}
                affix.setdefault("affix_kind", "numeric")
                add(obj["raw_text"], source, "gear", path, affix=affix)
                return
            if "text" in obj and field in TEXT_FIELDS:
                context = {"item_id": item_id} if mode == "skill" else {"trait_id": trait_id} if mode == "trait" else {}
                add(obj, source, mode, path, **context)
                return
            skill_type = obj.get("skill_type", "")
            if mode == "skill" and skill_type:
                source = skill_type if "support" in skill_type or "activation_medium" in skill_type else source
                # Preserve the engine's parsed scaling lines, their tier tables,
                # and flat remainders as well as the stored description lines.
                if "support" in skill_type or "activation_medium" in skill_type:
                    from engine.support_lines import parse_support
                    normalized = {**obj, "description_lines": [line_text(x) for x in obj.get("description_lines") or []]}
                    parsed = parse_support(normalized)
                    for i, ln in enumerate(parsed.lines):
                        add(ln.text, source, "support", f"{path}/parsed_support/{i}",
                            item_id=item_id, line=asdict(ln), gate=parsed.gate, gate_text=parsed.gate_text)
            for key, child in obj.items():
                if key in SKIP_FIELDS:
                    continue
                child_source, child_mode = source, mode
                if key == "core_talents":
                    child_source, child_mode = "core_talents", "core"
                elif key == "nodes" and mode == "node":
                    child_source = "talents"
                if key == "progression" and mode == "skill":
                    for i, tier in enumerate(child or []):
                        for template, val in (tier.get("values") or {}).items():
                            text = val if template in ("Descript", "name") else template
                            if isinstance(text, str):
                                add(text, source, "skill", f"{path}/progression/{i}/values/{template}", item_id=item_id)
                    continue
                if isinstance(child, (dict, list)):
                    walk(child, child_source, child_mode, f"{path}/{key}", key, item_id, trait_id)
                elif isinstance(child, str) and (key in TEXT_FIELDS or (key == "description" and source == "followers")):
                    context = {"item_id": item_id} if child_mode == "skill" else {"trait_id": trait_id} if child_mode == "trait" else {}
                    add(child, child_source, child_mode, f"{path}/{key}", **context)
        elif isinstance(obj, str) and field in TEXT_FIELDS:
            context = {"item_id": item_id} if mode == "skill" else {"trait_id": trait_id} if mode == "trait" else {}
            add(obj, source, mode, path, **context)

    for path in sorted(folder.glob("*.json")):
        obj = json.loads(path.read_text(encoding="utf-8"))
        if path.stem in METADATA_FILES:
            continue
        if path.stem in CATALOGS:
            source, mode = CATALOGS[path.stem]
        elif isinstance(obj, dict) and "nodes" in obj:
            source, mode = "talents", "node"
        else:
            raise ValueError(f"Unclassified season file {path.name}; review its modifier fields before pinning")
        files.append(path.name)
        walk(obj, source, mode, path.name)
    rows = []
    for text, readings in sorted(corpus.items()):
        values = []
        for _, reading in sorted(readings.items()):
            reading["origins"] = sorted({stable(o): o for o in reading["origins"]}.values(), key=stable)
            values.append(reading)
        rows.append({"text": text, "readings": values})
    if not rows:
        raise ValueError(f"No modifier lines found in {folder}")
    return rows, files


def read_line(text: str, context: dict) -> dict:
    """Keep entire resolver return values, including flags, scope and per clauses.

    Resolved means the text reader accepts the line, not that a chosen build uses
    it. Unconsumed keys remain explicit and are never called harmless utility.
    """
    import server
    from engine.mod_parser import _parse_custom_mod_text

    mode = context["mode"]
    raw = _parse_custom_mod_text(text)
    result = {"custom_parser": raw}
    keys = set()
    accepted = False
    inert = False
    reason = "No result from the source resolver"
    if mode == "gear":
        affix = {"raw_text": text, "affix_kind": "numeric", **context.get("affix", {})}
        catalog = server._resolve_affix(affix)
        clauses = server._resolve_gear_affix_clauses(text)
        keys.update(server._affix_resolved_keys(catalog, text))
        result.update(catalog=catalog, clauses=clauses)
        accepted = bool(keys) or any(c["resolved"] for c in clauses)
        if any(not c["resolved"] for c in clauses):
            reason = "At least one gear clause is unresolved"
            # A catalog-only single-line format (such as a weapon base or a
            # signed roll range) can resolve without the freeform clause parser.
            # Multiple clauses must each resolve to count the whole line.
            accepted = len(clauses) == 1 and bool(server._affix_stat_keys(catalog))
    elif mode in ("node", "core"):
        from engine.core_talent_resolver import _resolve_talent
        from engine.node_resolver import _resolve_node
        if mode == "core":
            contribs, flags, statuses = _resolve_talent("__golden__", [text], _parse_custom_mod_text, server._translate_condition_expr)
            result["flags"] = sorted(flags)
        else:
            contribs, statuses = _resolve_node("__golden__", [text], 1, "", "node", _parse_custom_mod_text, server._translate_condition_expr)
        result.update(contributions=contribs, statuses=statuses)
        keys.update(c["stat_key"] for c in contribs)
        accepted = bool(statuses) and all(s["resolved"] for s in statuses)
        reason = ", ".join(sorted({s["kind"] for s in statuses if not s["resolved"]})) or reason
    elif mode in ("memory", "spirit"):
        contribs = server._resolve_effect_modifiers(text, is_memory=mode == "memory")
        result["contributions"] = contribs
        keys.update(c["stat_key"] for c in contribs)
        accepted = bool(contribs)
    elif mode in ("skill", "support"):
        from engine import skill_effects
        from engine.support_lines import SupportLine, _template
        from engine.support_mapper import map_line, map_autoderive_line
        item_id = context.get("item_id")
        bespoke = skill_effects.resolve_line_keys(text, item_id)
        result["bespoke_keys"] = bespoke
        keys.update(server._resolve_skill_line_keys(text, item_id))
        ln = context.get("line")
        line = SupportLine(**{**ln, "tier_values": {int(k): v for k, v in ln["tier_values"].items()}}) if ln else SupportLine(text, _template(text), False)
        effects = map_autoderive_line(line, item_id)
        result["condition_effects"] = [asdict(e) for e in effects]
        probes = []
        categories = ("attack", "spell") if mode == "support" else (None,)
        profiles = (("default", {}), ("permissive", PERMISSIVE)) if mode == "support" else (("permissive", PERMISSIVE),)
        for level in sorted(line.tier_values) or [20]:
            for cat in categories:
                for profile, conds in profiles:
                    probe = {"level": level, "category": cat, "conditions": profile}
                    try:
                        mapped = map_line(line, level, cat, conds)
                        probe["contributions"] = [asdict(c) for c in mapped]
                    except Exception as exc:
                        # Pin existing reader failures as results too. Do not
                        # repair or omit malformed lines in a baseline capture.
                        probe.update(contributions=[], error={"type": type(exc).__name__, "message": str(exc)})
                    probes.append(probe)
        result["probes"] = probes
        mapped = [c for p in probes for c in p["contributions"]]
        keys.update(c["stat_key"] for c in mapped)
        accepted = bespoke is not None or bool(keys or effects)
        # A behavioral line may affect DPS without exposing a plain stat key.
        # Only the mapper's explicit inert captures belong in the inert bucket.
        inert = bool(mapped) and all(not c["modeled"] for c in mapped) and not effects
        if inert:
            reason = "Support mapper explicitly captures this line as inert"
    else:
        # Traits are bespoke modules, not freeform parsers. This captures their
        # text reading without claiming a generic match verifies the trait module.
        contribs, status = server._resolve_custom_mod(text)
        result.update(contributions=contribs, source_status=status)
        keys.update(c["stat_key"] for c in contribs)
        accepted = status["resolved"]
        if mode == "trait":
            trait_id = context.get("trait_id")
            if not trait_id:
                result["trait_coverage"] = {"status": "unknown", "details": ["Trait id is missing from source data"]}
            else:
                try:
                    from engine.coverage import trait_coverage
                    coverage, details = trait_coverage(trait_id)
                    result["trait_coverage"] = {"status": coverage, "details": details}
                except Exception as exc:
                    result["trait_coverage"] = {
                        "status": "error", "error": {"type": type(exc).__name__, "message": str(exc)}}
    from engine.coverage import consumable_universe
    result["stat_keys"] = sorted(keys)
    result["unconsumed_keys"] = sorted(keys - consumable_universe())
    result["status"] = "inert" if inert else "resolved" if accepted else "unsupported"
    result["resolved"] = accepted
    result["reason"] = reason if inert or not accepted else None
    return result


def snapshot(root: Path, season: str) -> tuple[list[dict], dict]:
    rows, files = collect_corpus(root, season)
    # Missing global parser metadata is an installation error, not thousands of
    # unsupported lines. Import before capturing individual reader exceptions.
    import server  # noqa: F401
    for row in rows:
        for reading in row["readings"]:
            try:
                reading["result"] = read_line(row["text"], reading["context"])
            except Exception as exc:
                reading["result"] = {"status": "unsupported", "resolved": False, "stat_keys": [],
                                     "reason": "Source resolver raised an exception",
                                     "error": {"type": type(exc).__name__, "message": str(exc)}}
    return rows, coverage_report(rows, season, files)


def coverage_report(rows: list[dict], season: str, files: list[str]) -> dict:
    counts = defaultdict(Counter)
    unsupported = defaultdict(list)
    for row in rows:
        by_source = defaultdict(list)
        for reading in row["readings"]:
            for source in {o["source"] for o in reading["origins"]}:
                by_source[source].append(reading)
        for source, readings in sorted(by_source.items()):
            statuses = {r["result"]["status"] for r in readings}
            status = "unsupported" if "unsupported" in statuses else "resolved" if "resolved" in statuses else "inert"
            counts[source]["lines"] += 1
            counts[source][status] += 1
            if status == "unsupported":
                pattern = re.sub(r"\d+(?:[.,]\d+)?", "#", row["text"])
                pattern = " ".join(pattern.split()).casefold()
                origin = next(o for r in readings if r["result"]["status"] == "unsupported"
                              for o in r["origins"] if o["source"] == source)
                unsupported[pattern].append({"text": row["text"], **origin})
    groups = []
    for pattern, examples in unsupported.items():
        examples.sort(key=stable)
        groups.append({"wording": pattern, "count": len(examples), "example": examples[0],
                       "sources": dict(sorted(Counter(e["source"] for e in examples).items()))})
    groups.sort(key=lambda g: (-g["count"], g["wording"]))
    return {"schema_version": 1, "season": season, "distinct_lines": len(rows), "files": files,
            "count_unit": "Distinct text per source; unsupported wins across resolver contexts",
            "scope": "Text resolution, not build DPS coverage. Inert includes explicitly captured support lines. Unconsumed keys are recorded separately.",
            "sources": {s: {k: c[k] for k in ("lines", *STATUSES)} for s, c in sorted(counts.items())},
            "unsupported_wordings": groups}


def markdown(report: dict) -> str:
    def cell(value):
        return str(value).replace("\\", "\\\\").replace("|", "\\|").replace("\n", "<br>").replace("\r", "")
    lines = [f"# Parser coverage for {report['season']}", "", report["count_unit"] + ".", "", report["scope"], "",
             "| Source | Lines | Resolved | Inert | Unsupported |", "|---|---:|---:|---:|---:|"]
    for source, c in report["sources"].items():
        lines.append(f"| {source} | {c['lines']} | {c['resolved']} | {c['inert']} | {c['unsupported']} |")
    lines += ["", "## Unsupported wordings", "", "Counts use distinct text per source, including the same text in different sources.", "",
              "| Count | Wording | Example | Source | Location |", "|---:|---|---|---|---|"]
    for group in report["unsupported_wordings"]:
        e = group["example"]
        lines.append("| " + " | ".join(cell(x) for x in (group["count"], group["wording"], e["text"], e["source"], e["path"])) + " |")
    return "\n".join(lines) + "\n"


def artifacts(root: Path, season: str) -> dict[Path, str]:
    rows, report = snapshot(root, season)
    folder = root / "parser-golden"
    return {folder / f"{season}.jsonl": "".join(stable(row) + "\n" for row in rows),
            folder / f"coverage-{season}.json": json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n",
            folder / f"coverage-{season}.md": markdown(report)}


def readable_diff(path: Path, expected: str, actual: str) -> str:
    if path.suffix != ".jsonl":
        return "\n".join(difflib.unified_diff(expected.splitlines(), actual.splitlines(), fromfile=str(path), tofile="current", lineterm=""))
    before = {r["text"]: r for r in map(json.loads, expected.splitlines())}
    after = {r["text"]: r for r in map(json.loads, actual.splitlines())}
    changes = []
    for text in sorted(before.keys() | after.keys()):
        if before.get(text) == after.get(text):
            continue
        changes.append(f"Modifier: {text!r}")
        a = json.dumps(before.get(text), ensure_ascii=False, sort_keys=True, indent=2).splitlines()
        b = json.dumps(after.get(text), ensure_ascii=False, sort_keys=True, indent=2).splitlines()
        changes.extend(difflib.unified_diff(a, b, fromfile="pinned", tofile="current", lineterm=""))
    return "\n".join(changes) or f"{path}: serialization differs"


def check(root: Path, season: str) -> list[str]:
    differences = []
    for path, actual in artifacts(root, season).items():
        if not path.is_file():
            differences.append(f"Missing parser golden artifact: {path}. Run --pin and review the companion tli-data diff.")
            continue
        expected = path.read_text(encoding="utf-8")
        if expected != actual:
            if public_ci():
                differences.append(f"Parser artifact changed: {path.name}. Private diff redacted in CI; run --check locally and review the companion tli-data diff.")
            else:
                differences.append(readable_diff(path, expected, actual))
    return differences


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--pin", action="store_true")
    action.add_argument("--check", action="store_true")
    parser.add_argument("--season")
    args = parser.parse_args(argv)
    try:
        root, season = data_root(), selected_season(args.season)
        if args.pin:
            for path, content in artifacts(root, season).items():
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8", newline="\n")
                print(f"Pinned {path}")
        else:
            differences = check(root, season)
            if differences:
                print("\n\n".join(differences))
                return 1
            print(f"Parser golden and coverage match for {season}")
    except Exception as exc:
        message = f"Parser golden failed ({type(exc).__name__}); private details redacted in CI. Run locally for details." if public_ci() else str(exc)
        print(message, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

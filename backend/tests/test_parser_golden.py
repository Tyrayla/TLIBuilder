"""Private season corpus gate and public synthetic checks for the pin workflow."""
import json

import pytest

from tools import parser_golden as golden


_PARSER_DATA = pytest.mark.skipif(
    not (golden.data_root() / "trees_meta.json").is_file(),
    reason="The source resolvers require hydrated private parser metadata",
)


def test_active_season_parser_golden():
    root = golden.data_root()
    if not (root / "parser-golden").is_dir():
        pytest.skip("Private data/parser-golden/ is absent; hydrate the companion tli-data parser golden")
    season = golden.selected_season(None)
    differences = golden.check(root, season)
    assert differences == [], "\n\n".join(differences)


def make_season(tmp_path, catalogs):
    season = tmp_path / "seasons" / "TEST"
    season.mkdir(parents=True)
    for name, obj in catalogs.items():
        (season / name).write_text(json.dumps(obj), encoding="utf-8")
    return tmp_path


def test_corpus_retains_source_contexts_and_omits_metadata(tmp_path):
    root = make_season(tmp_path, {
        "tree.json": {"nodes": [{"effects": [{"text": "+8% Fire Damage", "uuid": "identity"}]}],
                      "core_talents": [{"effects": ["+8% Fire Damage"]}],
                      "glossary": {"label": "Do not parse this"}},
        "_hero_memories.json": {"fixed_affixes": [{"modifier": "+8% Fire Damage"}]},
        "_legendary_gear.json": {"items": [{"variants": {"base": {"explicits": [
            {"raw_text": "+8% Fire Damage", "affix_kind": "numeric", "condition": None}]}}}]},
    })
    rows, files = golden.collect_corpus(root, "TEST")
    assert [row["text"] for row in rows] == ["+8% Fire Damage"]
    assert sorted(r["context"]["mode"] for r in rows[0]["readings"]) == ["core", "gear", "memory", "node"]
    assert sorted(o["source"] for r in rows[0]["readings"] for o in r["origins"]) == [
        "core_talents", "hero_memories", "legendary_gear", "talents"]
    assert files == ["_hero_memories.json", "_legendary_gear.json", "tree.json"]


def test_unreviewed_catalog_fails_instead_of_silently_losing_lines(tmp_path):
    root = make_season(tmp_path, {"_future_catalog.json": {"effects": ["+8% Fire Damage"]}})
    with pytest.raises(ValueError, match="Unclassified season file _future_catalog.json"):
        golden.collect_corpus(root, "TEST")


def test_report_ranks_number_normalized_wordings_and_keeps_partial_gaps():
    def reading(source, status):
        return {"origins": [{"source": source, "path": "synthetic.json/effects/0"}],
                "result": {"status": status}}
    rows = [
        {"text": "+4 unknown widgets", "readings": [reading("gear", "unsupported"), reading("gear", "resolved")]},
        {"text": "+7 unknown widgets", "readings": [reading("gear", "unsupported"), reading("talents", "unsupported")]},
        {"text": "Other unknown text", "readings": [reading("talents", "unsupported")]},
        {"text": "+8% Fire Damage", "readings": [reading("gear", "resolved")]},
        {"text": "Recognized utility", "readings": [reading("talents", "inert")]},
    ]
    report = golden.coverage_report(rows, "TEST", ["synthetic.json"])
    assert report["sources"] == {
        "gear": {"lines": 3, "resolved": 1, "inert": 0, "unsupported": 2},
        "talents": {"lines": 3, "resolved": 0, "inert": 1, "unsupported": 2},
    }
    assert [(g["wording"], g["count"]) for g in report["unsupported_wordings"]] == [
        ("+# unknown widgets", 3), ("other unknown text", 1)]
    assert report["unsupported_wordings"][0]["sources"] == {"gear": 2, "talents": 1}
    assert "| gear | 3 | 1 | 0 | 2 |" in golden.markdown(report)


@_PARSER_DATA
def test_pin_check_and_changed_rule_names_the_line(tmp_path, monkeypatch, capsys):
    # Synthetic input is public. The expected stat and amount follow the parser's
    # percent convention; no private dataset text is embedded in this test.
    monkeypatch.delenv("CI", raising=False)
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)
    root = make_season(tmp_path, {"_hero_memories.json": {"fixed_affixes": [{"modifier": "+8% Fire Damage"}]}})
    monkeypatch.setattr(golden, "data_root", lambda: root)
    assert golden.main(["--pin", "--season", "TEST"]) == 0
    original = (root / "parser-golden" / "TEST.jsonl").read_bytes()
    row = json.loads(original)
    result = row["readings"][0]["result"]
    assert result["stat_keys"] == ["fire_dmg_inc"]
    assert result["contributions"] == [{"stat_key": "fire_dmg_inc", "amount": 0.08,
                                         "text": "+8% Fire Damage", "scope": None, "condition": None, "confident": True}]
    assert golden.main(["--check", "--season", "TEST"]) == 0
    assert golden.main(["--pin", "--season", "TEST"]) == 0
    assert (root / "parser-golden" / "TEST.jsonl").read_bytes() == original
    # Mutate the authoritative rule table in memory, leaving the source file
    # untouched. The same regression must be detected by CLI and pytest gate.
    from engine import mod_parser
    monkeypatch.setitem(mod_parser._EXPRESSION_STAT_OVERRIDES, "+(#) % fire damage", "cold_dmg_inc")
    assert golden.main(["--check", "--season", "TEST"]) == 1
    output = capsys.readouterr().out
    assert "Modifier: '+8% Fire Damage'" in output
    assert '"cold_dmg_inc"' in output
    assert '"fire_dmg_inc"' in output
    monkeypatch.setattr(golden, "selected_season", lambda _: "TEST")
    with pytest.raises(AssertionError, match="Fire Damage"):
        test_active_season_parser_golden()


@_PARSER_DATA
def test_missing_baseline_is_a_failure_when_directory_exists(tmp_path, monkeypatch, capsys):
    root = make_season(tmp_path, {"_hero_memories.json": {"fixed_affixes": [{"modifier": "+8% Fire Damage"}]}})
    (root / "parser-golden").mkdir()
    monkeypatch.setattr(golden, "data_root", lambda: root)
    assert golden.main(["--check", "--season", "TEST"]) == 1
    assert "Missing parser golden artifact:" in capsys.readouterr().out


def test_no_private_golden_directory_skips(tmp_path, monkeypatch):
    monkeypatch.setattr(golden, "data_root", lambda: tmp_path)
    with pytest.raises(pytest.skip.Exception, match="Private data/parser-golden/ is absent"):
        test_active_season_parser_golden()


@_PARSER_DATA
def test_existing_support_reader_exception_is_preserved():
    text = "Adds 2 - 3 Fire Damage to the supported skill"
    result = golden.read_line(text, {"mode": "support", "item_id": "synthetic_support"})
    assert result["probes"][0]["error"] == {
        "type": "ValueError", "message": "could not convert string to float: 'Adds 2 - 3 Fire Damage to the supported skill'"}
    assert result["stat_keys"] == ["fire_attack_dmg_flat_max", "fire_attack_dmg_flat_min",
                                    "fire_spell_dmg_flat_max", "fire_spell_dmg_flat_min"]


def test_affix_without_kind_is_still_in_the_corpus(tmp_path):
    root = make_season(tmp_path, {"_legendary_gear.json": {"items": [{"variants": {"base": {
        "explicits": [{"raw_text": "+8% Fire Damage"}]}}}]}})
    rows, _ = golden.collect_corpus(root, "TEST")
    assert [row["text"] for row in rows] == ["+8% Fire Damage"]
    assert rows[0]["readings"][0]["context"] == {"mode": "gear", "affix": {"affix_kind": "numeric"}}


@_PARSER_DATA
def test_trait_coverage_is_separate_from_text_resolution(tmp_path, monkeypatch):
    root = make_season(tmp_path, {"_hero_traits.json": {"traits": [{
        "trait_id": "synthetic_trait", "levels": [{"effects": ["+8% Fire Damage"]}],
    }]}})
    rows, _ = golden.collect_corpus(root, "TEST")
    context = rows[0]["readings"][0]["context"]
    assert context == {"mode": "trait", "trait_id": "synthetic_trait"}

    import server
    from engine import coverage
    monkeypatch.setattr(server, "_resolve_custom_mod", lambda text: (
        [{"stat_key": "fire_dmg_inc", "value": 8}], {"resolved": True}))
    monkeypatch.setattr(coverage, "trait_coverage", lambda trait_id: ("partial", ["Unmodeled trait behavior"]))
    result = golden.read_line("+8% Fire Damage", context)
    assert result["contributions"] == [{"stat_key": "fire_dmg_inc", "value": 8}]
    assert result["trait_coverage"] == {"status": "partial", "details": ["Unmodeled trait behavior"]}
    assert result["status"] == "resolved"
    assert result["resolved"] is True
    assert result["reason"] is None


@_PARSER_DATA
def test_trait_coverage_exception_does_not_replace_text_result(monkeypatch):
    import server
    from engine import coverage
    monkeypatch.setattr(server, "_resolve_custom_mod", lambda text: (
        [{"stat_key": "fire_dmg_inc", "value": 8}], {"resolved": True}))
    def broken_coverage(trait_id):
        raise RuntimeError("trait probe failed")
    monkeypatch.setattr(coverage, "trait_coverage", broken_coverage)
    result = golden.read_line("+8% Fire Damage", {"mode": "trait", "trait_id": "synthetic_trait"})
    assert result["status"] == "resolved"
    assert result["resolved"] is True
    assert result["trait_coverage"] == {
        "status": "error", "error": {"type": "RuntimeError", "message": "trait probe failed"}}
    missing_id = golden.read_line("+8% Fire Damage", {"mode": "trait"})
    assert missing_id["status"] == "resolved"
    assert missing_id["trait_coverage"] == {
        "status": "unknown", "details": ["Trait id is missing from source data"]}


def test_support_corpus_retains_scaling_tiers_and_raw_context(tmp_path):
    text = "+8% Fire Damage for the supported skill"
    root = make_season(tmp_path, {"_skills.json": {"skills": [{
        "item_id": "synthetic_support", "skill_type": "support_skill", "skill_tags": ["Spell"],
        "description_lines": [{"text": "Supports Spell Skills. " + text}],
        "progression": [{"level": 1, "values": {text: "8"}}, {"level": 2, "values": {text: "12"}}],
    }]}})
    rows, _ = golden.collect_corpus(root, "TEST")
    readings = [r for row in rows for r in row["readings"]]
    support = next(r["context"] for r in readings if r["context"]["mode"] == "support")
    assert support["line"]["tier_values"] == {1: "8", 2: "12"}
    assert support["line"]["scaling"] is True
    assert support["item_id"] == "synthetic_support"
    assert support["gate"] == "spell-only"
    assert sorted({r["context"]["mode"] for r in readings}) == ["skill", "support"]
    assert {o["source"] for r in readings for o in r["origins"]} == {"support_skill"}


@_PARSER_DATA
def test_partial_gear_catalog_mapping_does_not_hide_unsupported_clause(monkeypatch):
    import server
    text = "+8% Fire Damage. Unmodeled widgets"
    # A catalog rule can recognize the whole affix while clause parsing leaves
    # a gap. The report must retain that gap even when the primary path has keys.
    monkeypatch.setitem(server._MULTI_STAT_OVERRIDES, server._norm_expr(text), ["fire_dmg_inc"])
    result = golden.read_line(text, {"mode": "gear"})
    assert result["catalog"]["stat_keys"] == ["fire_dmg_inc"]
    assert [c["resolved"] for c in result["clauses"]] == [True, False]
    assert result["status"] == "unsupported"
    assert result["reason"] == "At least one gear clause is unresolved"


@_PARSER_DATA
def test_explicit_inert_capture_and_unknown_text_have_distinct_statuses():
    inert = golden.read_line("The supported skill cannot inflict Ignite", {"mode": "support", "item_id": "synthetic_support"})
    unknown = golden.read_line("Unmodeled widgets", {"mode": "memory"})
    assert (inert["status"], inert["stat_keys"], inert["reason"]) == (
        "inert", ["cannot_inflict_ignite"], "Support mapper explicitly captures this line as inert")
    assert (unknown["status"], unknown["stat_keys"], unknown["reason"]) == (
        "unsupported", [], "No result from the source resolver")


@_PARSER_DATA
@pytest.mark.parametrize("ci_variable", ["CI", "GITHUB_ACTIONS"])
def test_ci_check_never_prints_private_modifier_text(tmp_path, monkeypatch, capsys, ci_variable):
    text = "+8% Fire Damage"
    root = make_season(tmp_path, {"_hero_memories.json": {"fixed_affixes": [{"modifier": text}]}})
    monkeypatch.setattr(golden, "data_root", lambda: root)
    assert golden.main(["--pin", "--season", "TEST"]) == 0
    from engine import mod_parser
    monkeypatch.setitem(mod_parser._EXPRESSION_STAT_OVERRIDES, "+(#) % fire damage", "cold_dmg_inc")
    monkeypatch.setenv(ci_variable, "true")
    capsys.readouterr()
    assert golden.main(["--check", "--season", "TEST"]) == 1
    output = capsys.readouterr().out
    assert "TEST.jsonl" in output
    assert "redacted" in output
    assert text not in output
    assert "fire_dmg_inc" not in output
    assert "cold_dmg_inc" not in output


def test_ranked_example_points_at_the_unsupported_context():
    rows = [{"text": "Unmodeled widgets", "readings": [
        {"origins": [{"source": "gear", "path": "resolved/path"}], "result": {"status": "resolved"}},
        {"origins": [{"source": "gear", "path": "unsupported/path"}], "result": {"status": "unsupported"}},
    ]}]
    report = golden.coverage_report(rows, "TEST", ["synthetic.json"])
    assert report["unsupported_wordings"][0]["example"] == {
        "text": "Unmodeled widgets", "source": "gear", "path": "unsupported/path"}


@_PARSER_DATA
def test_pin_preserves_a_reader_exception_as_an_unsupported_result(tmp_path, monkeypatch):
    text = "+8% Fire Damage for the supported skill"
    root = make_season(tmp_path, {"_skills.json": {"skills": [{
        "item_id": "synthetic_support", "skill_type": "support_skill", "skill_tags": ["Spell"],
        "description_lines": ["Supports Spell Skills. " + text],
        "progression": [{"level": "bad", "values": {text: "8"}}],
    }]}})
    monkeypatch.setattr(golden, "data_root", lambda: root)
    assert golden.main(["--pin", "--season", "TEST"]) == 0
    rows = [json.loads(line) for line in (root / "parser-golden" / "TEST.jsonl").read_text(encoding="utf-8").splitlines()]
    result = next(r["result"] for row in rows for r in row["readings"] if r["context"]["mode"] == "support")
    assert result == {"status": "unsupported", "resolved": False, "stat_keys": [],
                      "reason": "Source resolver raised an exception",
                      "error": {"type": "ValueError", "message": "invalid literal for int() with base 10: 'bad'"}}
    assert golden.main(["--check", "--season", "TEST"]) == 0

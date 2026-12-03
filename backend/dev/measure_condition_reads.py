"""Dev probe: which conditions each registered skill's default build READS vs what referenced_conditions lists.

Run from backend/: python -m dev.measure_condition_reads [--json out.json]
Prints, per condition key the Config screen gates on references (Skill category, non-always-show categories),
the skills whose calculation reads it but whose referenced list lacks it ("newly shown"), and the reverse.
"""
from __future__ import annotations

import argparse
import collections
import json
import sys

import engine.condition_state as cs_mod
from engine.skill_resolver import _REGISTRY
from models.conditions import ALL_CONDITIONS
from persistence import season_manager
from server import EngineStatsRequest, engine_stats
from tests.mock_build import make_request

# Mirrors BuildOverviewScreen.tsx (ALWAYS_SHOW_CATEGORIES, REFERENCE_GATED_KEYS, EQUIPMENT_GATE).
_ALWAYS = {"Blessings", "Enemy", "Debuffs", "Resources", "Movement", "Character", "Recent", "Fervor", "Attributes"}
_REF_GATED = {"mana_consumed_recently", "life_consumed_recently"}
_EQUIP = {"holding_shield", "holding_one_handed", "holding_two_handed", "dual_wielding"}

_states: list = []


class _Tracked(cs_mod.ConditionState):
    __slots__ = ()

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        _states.append(self)


def _reference_gated(c) -> bool:
    if getattr(c, "visible", True) is False or c.key in _EQUIP or getattr(c, "trait_id", None):
        return False
    if c.category == "Skill":
        return True
    return not (c.category in _ALWAYS and c.key not in _REF_GATED)


def _trait_ids() -> list[str]:
    import pkgutil
    import engine.hero_traits as ht
    return sorted(m.name for m in pkgutil.iter_modules(ht.__path__) if not m.name.startswith("_"))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json")
    args = ap.parse_args()
    cs_mod.ConditionState = _Tracked   # compute imports it at call time
    gated = {c.key for c in ALL_CONDITIONS if _reference_gated(c)}
    skills = season_manager.load_skills(season_manager.get_active_season()) or []
    ids = sorted({s["item_id"] for s in (skills.get("skills", skills) if isinstance(skills, dict) else skills)
                  if s.get("item_id") in _REGISTRY})
    support_types = {"support_skill", "magnificent_support_skill", "noble_support_skill"}
    all_skills = skills.get("skills", skills) if isinstance(skills, dict) else skills
    supports = sorted((s["item_id"], s.get("skill_type")) for s in all_skills if s.get("skill_type") in support_types)
    cases: list[tuple[str, dict]] = [(sid, make_request(sid, 20)) for sid in ids]
    for summon in ("summon_thunder_magus", "summon_rock_magus", "summon_erosion_magus"):
        cases.append((summon, make_request(summon, 20)))
    for trait in _trait_ids():
        cases.append((f"trait:{trait}", make_request("chain_lightning", 20, trait_id=trait)))
    for host in ("chain_lightning", "berserking_blade"):
        for sup, st in supports:
            cases.append((f"{host}+{sup}", make_request(host, 20, attached_supports=[
                {"item_id": sup, "skill_type": st, "rank": 1, "level": 20}])))
    newly: dict[str, list[str]] = collections.defaultdict(list)
    lost: dict[str, list[str]] = collections.defaultdict(list)
    failures = []
    for name, payload in cases:
        _states.clear()
        try:
            r = engine_stats(EngineStatsRequest(**payload))
        except Exception as e:  # noqa: BLE001 - probe reports, never stops
            failures.append((name, repr(e)[:120]))
            continue
        r = r if isinstance(r, dict) else r.model_dump()
        referenced = set(r.get("referenced_conditions") or [])
        reads = set().union(*(s.reads for s in _states)) if _states else set()
        for k in (reads - referenced) & gated:
            newly[k].append(name)
        for k in (referenced - reads) & gated:
            lost[k].append(name)
    ids = [c[0] for c in cases]
    print(f"cases probed: {len(ids)}, failures: {len(failures)}")
    print("\nNEWLY SHOWN (read but not referenced) - key: count [examples]")
    for k, v in sorted(newly.items(), key=lambda kv: -len(kv[1])):
        print(f"  {k}: {len(v)} {v[:4]}")
    print("\nREFERENCED BUT NOT READ - key: count [examples]")
    for k, v in sorted(lost.items(), key=lambda kv: -len(kv[1])):
        print(f"  {k}: {len(v)} {v[:4]}")
    for f in failures[:10]:
        print("  FAIL", f)
    if args.json:
        json.dump({"newly": newly, "lost": lost, "failures": failures}, open(args.json, "w"), indent=1)


if __name__ == "__main__":
    sys.exit(main())

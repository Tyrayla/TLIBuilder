"""Recorded condition reads: the Config screen lists a build's conditions from what the calculation READ.

engine/condition_state.py records every condition lookup; StatResult.referenced_conditions is the union of
those reads and the conditions gated mods name. These tests pin the recorder and the guard against copies that
would drop it, then check real builds: conditions their calculation uses are listed (several were missing
when the list was registered by hand), and conditions an unrelated build never uses are not.
"""
import ast
import os

import pytest

from engine.condition_state import ConditionState, as_condition_state, read_if
from server import EngineStatsRequest, engine_stats
from tests.mock_build import make_request

_ENGINE = os.path.join(os.path.dirname(__file__), "..", "engine")


# ── the recorder ─────────────────────────────────────────────────────────────────────────────────────

def test_lookups_are_recorded():
    cs = ConditionState({"frozen": True, "focus_blessing_stacks": 4.0})
    cs.get("frozen")
    cs["focus_blessing_stacks"]
    "enemy_cursed" in cs
    cs.get("missing_key", 0.0)
    assert cs.reads == {"frozen", "focus_blessing_stacks", "enemy_cursed", "missing_key"}


def test_iteration_and_peek_are_not_recorded():
    cs = ConditionState({"frozen": True, "focus_blessing_stacks": 4.0})
    list(cs.items()), list(cs.keys()), list(cs.values()), list(cs)
    assert cs.peek("frozen") is True
    assert cs.unrecorded() == {"frozen": True, "focus_blessing_stacks": 4.0}
    assert cs.reads == set()


def test_copies_record_into_the_same_log():
    cs = ConditionState({"frozen": True})
    copy = cs.copy()
    derived = cs.derive({"ignited": True})
    copy.get("frozen")
    derived.get("ignited")
    assert isinstance(copy, ConditionState) and isinstance(derived, ConditionState)
    assert cs.reads == {"frozen", "ignited"}


def test_read_if_records_only_when_relevant():
    cs = ConditionState({"active_minions": 3.0})
    assert read_if(cs, False, "active_minions") == 3.0
    assert cs.reads == set()
    assert read_if(cs, True, "active_minions") == 3.0
    assert cs.reads == {"active_minions"}
    assert read_if({"active_minions": 2.0}, False, "active_minions") == 2.0   # plain dicts still read


def test_as_condition_state_keeps_an_existing_log():
    cs = ConditionState({"frozen": True})
    assert as_condition_state(cs) is cs
    wrapped = as_condition_state({"frozen": False})
    assert isinstance(wrapped, ConditionState) and wrapped.reads == set()


# ── guard: engine code must not copy a condition state into a plain dict ─────────────────────────────

def _plain_copies(tree: ast.AST) -> list[int]:
    def condish(node) -> bool:
        name = node.id if isinstance(node, ast.Name) else node.attr if isinstance(node, ast.Attribute) else ""
        return "cond" in name.lower()
    lines = []
    for node in ast.walk(tree):
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "dict"
                and len(node.args) == 1 and condish(node.args[0])):
            lines.append(node.lineno)
        if isinstance(node, ast.Dict) and any(k is None and condish(v) for k, v in zip(node.keys, node.values)):
            lines.append(node.lineno)
    return lines


def test_engine_never_copies_condition_state_into_a_plain_dict():
    offenders = []
    for root, _, files in os.walk(_ENGINE):
        for f in files:
            if not f.endswith(".py") or f == "condition_state.py":
                continue
            path = os.path.join(root, f)
            with open(path, encoding="utf-8") as fh:
                tree = ast.parse(fh.read(), path)
            offenders += [f"{os.path.relpath(path, _ENGINE)}:{n}" for n in _plain_copies(tree)]
    # dict(state) / {**state} drop the read log: use state.copy(), state.derive(values) or state.unrecorded().
    assert offenders == []


def test_guard_catches_a_plain_copy():
    tree = ast.parse("a = dict(condition_state)\nb = {**cond_state, 'x': 1}\nc = condition_state.copy()\n")
    assert _plain_copies(tree) == [1, 2]


# ── real builds ──────────────────────────────────────────────────────────────────────────────────────

def _referenced(skill_id: str, **kw) -> set[str]:
    r = engine_stats(EngineStatsRequest(**make_request(skill_id, 20, **kw)))
    r = r if isinstance(r, dict) else r.model_dump()
    return set(r["referenced_conditions"])


def _support(item_id: str, skill_type: str) -> list[dict]:
    return [{"item_id": item_id, "skill_type": skill_type, "rank": 1, "level": 20}]


def test_spell_tangle_lists_the_tangle_conditions_it_reads():
    # Both were read by the calculation but missing from the hand-registered list before recording.
    refs = _referenced("chain_lightning", attached_supports=_support("spell_tangle", "support_skill"))
    assert {"active_tangles", "has_dormant_entanglement"} <= refs


def test_spirit_magus_lists_active_minions():
    assert "active_minions" in _referenced("summon_thunder_magus")


def test_electric_overload_lists_its_condition():
    refs = _referenced("chain_lightning", attached_supports=_support("electric_overload", "support_skill"))
    assert "electric_overload" in refs


def test_wind_stalker_lists_performing_multistrike():
    assert "performing_multistrike" in _referenced("chain_lightning", trait_id="wind_stalker")


def test_warcry_power_is_listed_only_with_a_warcry():
    with_warcry = make_request("chain_lightning", 20)
    with_warcry["skills"].append({"slot": 2, "skill_id": "fearless_warcry", "level": 20})
    r = engine_stats(EngineStatsRequest(**with_warcry))
    r = r if isinstance(r, dict) else r.model_dump()
    assert "warcry_power" in r["referenced_conditions"]
    assert "warcry_power" not in _referenced("chain_lightning")


def test_engine_internal_keys_are_not_listed():
    for refs in (_referenced("summon_erosion_magus"), _referenced("chain_lightning", trait_id="vigilant_breeze")):
        assert not [k for k in refs if k.startswith("_")]


def test_unrelated_build_does_not_list_conditions_read_only_for_bookkeeping():
    # Every build checks these before it knows whether it uses them; a plain Chain Lightning build does not.
    refs = _referenced("chain_lightning")
    assert not refs & {"active_minions", "warcry_power", "has_squidnova", "spell_burst_active"}

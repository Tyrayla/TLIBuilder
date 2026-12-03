"""Condition state that records which conditions a calculation reads.

The Config screen shows a build's skill and source-gated conditions only when the calculation uses them
(`StatResult.referenced_conditions`). Registering each use by hand drifted: the engine reads conditions in
far more places than were registered. `ConditionState` records every lookup at the moment it happens, so
the list is exactly what the calculation read.

What counts as a read: `.get()`, `[key]`, `key in state`, `.setdefault()` and `.pop()`. Iterating the state
(`for k in`, `.items()`, `.keys()`, `.values()`) does not count: walking every key is bookkeeping (clamping,
re-deriving, snapshots), not a sign that a condition matters to this build.

Copies keep recording into the same log: use `.copy()` or `derive()`, never `dict(state)` or `{**state}`
(both drop the recorder; tests/test_condition_state.py forbids them in the engine). Code that has to read
every key for bookkeeping works on `unrecorded()`, a plain-dict snapshot, and hands its result back with
`derive()`.
"""
from __future__ import annotations

from typing import Any, Iterable


class ConditionState(dict):
    """A dict of condition values whose lookups are logged in `reads` (shared by every copy)."""

    __slots__ = ("reads",)

    def __init__(self, *args: Any, reads: set[str] | None = None, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.reads: set[str] = reads if reads is not None else set()

    # ── recorded lookups ──────────────────────────────────────────────────────────────────────────
    def get(self, key: str, default: Any = None) -> Any:
        self.reads.add(key)
        return super().get(key, default)

    def __getitem__(self, key: str) -> Any:
        self.reads.add(key)
        return super().__getitem__(key)

    def __contains__(self, key: object) -> bool:
        if isinstance(key, str):
            self.reads.add(key)
        return super().__contains__(key)

    def setdefault(self, key: str, default: Any = None) -> Any:
        self.reads.add(key)
        return super().setdefault(key, default)

    def pop(self, key: str, *default: Any) -> Any:
        self.reads.add(key)
        return super().pop(key, *default)

    # ── copies that keep the log ──────────────────────────────────────────────────────────────────
    def copy(self) -> "ConditionState":
        return ConditionState(dict.items(self), reads=self.reads)

    def derive(self, values: dict) -> "ConditionState":
        """A new state holding `values`, recording into this state's log."""
        return ConditionState(values, reads=self.reads)

    def unrecorded(self) -> dict:
        """A plain-dict snapshot for bookkeeping that walks every key; its lookups are not recorded."""
        return dict(dict.items(self))

    def peek(self, key: str, default: Any = None) -> Any:
        """Look a value up without recording it (bookkeeping only)."""
        return dict.get(self, key, default)


def as_condition_state(values: dict | None, reads: set[str] | None = None) -> ConditionState:
    """Wrap a plain dict (or reuse a ConditionState, keeping its log)."""
    if isinstance(values, ConditionState):
        return values
    return ConditionState(values or {}, reads=reads)


def reads_of(states: Iterable[dict]) -> set[str]:
    """Union of the recorded reads of any ConditionStates among `states`."""
    out: set[str] = set()
    for s in states:
        if isinstance(s, ConditionState):
            out |= s.reads
    return out


def read_if(state: dict, relevant: bool, key: str, default: Any = None) -> Any:
    """`state.get(key, default)`, recorded only when `relevant` (the build has a source that uses `key`).

    For reads that happen on every build, e.g. checking whether the user overrode a default before the engine
    knows the build uses it: the value is the same either way, but an unrelated build must not list the
    condition as used."""
    if relevant or not isinstance(state, ConditionState):
        return state.get(key, default)
    return state.peek(key, default)

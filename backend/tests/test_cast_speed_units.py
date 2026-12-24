"""Season catalogs store a skill's base cast speed as seconds per cast ("0.65 s").

tlidb switched its display to casts per second in SS14 ("1.54"), and SS14 was imported with that number
read as seconds, so 110 skills (Chain Lightning, Ice Lances, ...) cast at the reciprocal of their real
rate. Every engine reader (skill_resolver._parse_cast_time, minion and Spirit Magus paths) divides by it.
These tests read the hydrated catalogs (`npm run fetch:data`).
"""
import json
import os
import re

import pytest

from persistence import season_manager

_CATALOGS = ("_skills.json", "_tartarus_skills.json", "_origin_tartarus_skills.json")
_NUMBER = re.compile(r"\d+(?:\.\d+)?")


def _season_key(name: str):
    m = re.search(r"(\d+)$", name)
    return (int(m.group(1)) if m else -1, name)


def _cast_speeds(season: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for filename in _CATALOGS:
        path = os.path.join(season_manager._SEASONS_DIR, season, filename)
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as f:
            skills = json.load(f).get("skills", [])
        for skill in skills if isinstance(skills, list) else skills.values():
            if skill.get("cast_speed"):
                out.setdefault(skill["name"], skill["cast_speed"])
    return out


_SEASONS = sorted((s for s in season_manager.list_seasons() if _cast_speeds(s)), key=_season_key)
pytestmark = pytest.mark.skipif(not _SEASONS, reason="no hydrated season catalogs (run npm run fetch:data)")


@pytest.mark.parametrize("season", _SEASONS)
def test_every_cast_speed_is_seconds_per_cast(season):
    bad = {n: v for n, v in _cast_speeds(season).items() if not re.fullmatch(r"\d+(?:\.\d+)? s", v)}
    assert bad == {}


@pytest.mark.parametrize("older, newer", list(zip(_SEASONS, _SEASONS[1:])))
def test_no_cast_speed_flips_to_its_reciprocal_between_seasons(older, newer):
    before, after = _cast_speeds(older), _cast_speeds(newer)
    flipped = {}
    for name in before.keys() & after.keys():
        a = float(_NUMBER.search(before[name]).group())
        b = float(_NUMBER.search(after[name]).group())
        if abs(a - b) > 0.02 and abs(a * b - 1.0) < 0.02:
            flipped[name] = (before[name], after[name])
    assert flipped == {}

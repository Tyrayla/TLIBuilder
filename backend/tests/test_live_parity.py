"""Live-backend parity: compare the RUNNING dev backend against the in-process (source) engine for the same
payloads. Its job is to catch the "stale backend" class of disconnect — where the app is talking to a Python
process started before the latest code change, so the UI shows results the source no longer produces — WITHOUT
needing manual in-app testing.

Behaviour:
  • Set TLI_DEV_PYTHON_PORT to target a worktree's isolated backend.
  • With no explicit port and no backend on 8765-8774, every live case is skipped.
  • A backend IS running                → each payload is computed BOTH live (HTTP) and in-process (import), and
                                          their key offense outputs must match. A mismatch means the running
                                          backend is STALE (or otherwise diverged) → relaunch the dev app.

Run it after relaunching, or any time the app is open, to verify the live client matches HEAD.
"""
import json
import os
import urllib.request

import pytest

from tests.mock_build import make_request
import server
from server import engine_stats, EngineStatsRequest


def _find_port() -> int | None:
    configured_port = os.environ.get("TLI_DEV_PYTHON_PORT")
    ports = [int(configured_port)] if configured_port else range(8765, 8775)
    for p in ports:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{p}/api/trees", timeout=1).read()
            return p
        except Exception:
            continue
    if configured_port:
        raise RuntimeError(f"Configured parity backend on port {configured_port} is unavailable")
    return None


def test_find_port_uses_configured_worktree_backend(monkeypatch):
    """An unrelated default-port backend must not become this worktree's parity target."""
    monkeypatch.setenv("TLI_DEV_PYTHON_PORT", "8822")

    class Reply:
        def read(self):
            return b"[]"

    def local_trees(url, timeout):
        if url == "http://127.0.0.1:8822/api/trees":
            return Reply()
        raise OSError("not this worktree's backend")

    monkeypatch.setattr(urllib.request, "urlopen", local_trees)
    assert _find_port() == 8822


def test_find_port_requires_configured_backend_instead_of_falling_back(monkeypatch):
    monkeypatch.setenv("TLI_DEV_PYTHON_PORT", "8822")

    def unreachable(url, timeout):
        raise OSError("backend stopped")

    monkeypatch.setattr(urllib.request, "urlopen", unreachable)
    with pytest.raises(RuntimeError, match="Configured parity backend on port 8822 is unavailable"):
        _find_port()


def test_stats_batch_can_return_item_error_without_discarding_other_results(monkeypatch, caplog):
    from server import EngineStatsBatchRequest, EngineStatsRequest, engine_stats_batch

    requests = [EngineStatsRequest(slots=[]), EngineStatsRequest(slots=[])]
    calls = 0

    def compute(_request):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise ValueError("bad variant")
        return {"total_dps": 123}

    monkeypatch.setattr(server, "engine_stats", compute)
    with caplog.at_level("ERROR", logger="server"):
        response = engine_stats_batch(EngineStatsBatchRequest(requests=requests, continue_on_error=True))
    assert response == {"results": [{"error": "This comparison failed."}, {"total_dps": 123}]}
    assert "Stats batch comparison at index 0 failed" in caplog.text


def test_stats_batch_keeps_existing_fail_fast_behavior_by_default(monkeypatch):
    from server import EngineStatsBatchRequest, EngineStatsRequest, engine_stats_batch

    def fail(_request):
        raise ValueError("bad request")

    monkeypatch.setattr(server, "engine_stats", fail)
    request = EngineStatsBatchRequest(requests=[EngineStatsRequest(slots=[])])
    with pytest.raises(ValueError, match="bad request"):
        engine_stats_batch(request)


def test_stats_batch_preserves_expected_build_error_for_one_comparison(monkeypatch, caplog):
    from fastapi import HTTPException
    from server import EngineStatsBatchRequest, EngineStatsRequest, engine_stats_batch

    calls = 0

    def compute(_request):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise HTTPException(status_code=422, detail={"code": "TLI-CALC-001", "message": "Unsupported build"})
        return {"total_dps": 123}

    monkeypatch.setattr(server, "engine_stats", compute)
    with caplog.at_level("WARNING", logger="server"):
        response = engine_stats_batch(EngineStatsBatchRequest(
            requests=[EngineStatsRequest(slots=[]), EngineStatsRequest(slots=[])], continue_on_error=True,
        ))
    assert response == {"results": [{"error": "TLI-CALC-001: Unsupported build"}, {"total_dps": 123}]}
    assert "HTTP 422" in caplog.text

# Representative payloads — extend as new mechanics land (each should exercise a Config input → engine path).
_CASES = [
    ("chromatic_default", make_request("chromatic_shot", 20)),
    ("chromatic_shots_1", make_request("chromatic_shot", 20, extra_conditions={"chromatic_shots_on_target": 1})),
    ("chain_lightning", make_request("chain_lightning", 14)),
]


def _live(payload: dict) -> dict:
    port = _find_port()
    if port is None:
        pytest.skip("no live dev backend on 8765-8774 (start the app to run live parity)")
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/engine/stats",
        data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    return json.loads(urllib.request.urlopen(req, timeout=30).read())


def _source(payload: dict) -> dict:
    r = engine_stats(EngineStatsRequest(**payload))
    return r if isinstance(r, dict) else r.model_dump()


# The offense fields whose divergence would signal a real stale-backend disconnect.
_KEYS = ("total_dps", "total_dps_vs_target", "skills_per_second")


@pytest.mark.parametrize("name,payload", _CASES, ids=[c[0] for c in _CASES])
def test_live_matches_source(name, payload):
    live, src = _live(payload), _source(payload)
    lo, so = live.get("offense") or {}, src.get("offense") or {}
    diffs = [f"{k}: live={lo.get(k)!r} source={so.get(k)!r}"
             for k in _KEYS if not _approx(lo.get(k), so.get(k))]
    # auto_conditions parity too (this is exactly the field whose staleness caused the Projectile Hits disconnect)
    if (live.get("auto_conditions") or {}) != (src.get("auto_conditions") or {}):
        diffs.append(f"auto_conditions: live={live.get('auto_conditions')} source={src.get('auto_conditions')}")
    assert not diffs, (
        f"LIVE backend differs from source for '{name}' — the running dev backend is likely STALE; relaunch "
        f"the app.\n  " + "\n  ".join(diffs))


def _approx(a, b, tol=1e-6) -> bool:
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) <= tol
    return a == b

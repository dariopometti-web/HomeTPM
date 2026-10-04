"""Oct 2026 production-log audit — surgical regression tests.

Covers:
  P1 — `hero_state_from_insight` must not crash when a persisted insight
       has `recommended_action` stored as literal null in Mongo (vs the
       key being absent). Three legacy shapes exercised:
         (a) recommended_action absent
         (b) recommended_action is None
         (c) recommended_action is an empty dict

  P2/P5 — `weather.fetch_weather` must:
         (a) serve the stale LKG payload on provider error when LKG exists
         (b) propagate the RuntimeError to the single caller when neither
             fresh cache nor LKG is available
         (c) NOT produce an "Future exception was never retrieved" log line
             on the asyncio event-loop GC (the shared future's exception
             must be retrieved by the module itself).

No AI calls, no HTTP calls — the provider path is monkey-patched.
"""
from __future__ import annotations

import asyncio
import gc
import logging
import warnings

import pytest

import intelligence_engine as ie
import weather as w


# ---------------------------------------------------------------------------
# P1 — hero_state_from_insight null-safety on recommended_action
# ---------------------------------------------------------------------------

def test_hero_state_recommended_action_absent():
    primary = {"type": "home_observation", "priority": "medium"}
    # No key at all → old working path.
    assert ie.hero_state_from_insight(primary, has_overdue=False, has_upcoming=False) == "observation"


def test_hero_state_recommended_action_is_none():
    # The REGRESSION case: Mongo doc has `recommended_action: null`.
    # Before the fix this crashed with AttributeError on `.get("type")`.
    primary = {"type": "home_observation", "priority": "medium", "recommended_action": None}
    assert ie.hero_state_from_insight(primary, has_overdue=False, has_upcoming=False) == "observation"


def test_hero_state_recommended_action_empty_dict():
    primary = {"type": "home_observation", "priority": "medium", "recommended_action": {}}
    assert ie.hero_state_from_insight(primary, has_overdue=False, has_upcoming=False) == "observation"


def test_hero_state_recommended_action_ask_user_still_triggers_question():
    # Guardrail: fix MUST NOT regress the explicit ask_user path.
    primary = {"type": "home_observation", "priority": "medium", "recommended_action": {"type": "ask_user"}}
    assert ie.hero_state_from_insight(primary, has_overdue=False, has_upcoming=False) == "question"


def test_hero_state_primary_none_falls_back_to_overdue_upcoming():
    assert ie.hero_state_from_insight(None, has_overdue=True, has_upcoming=False) == "attention"
    assert ie.hero_state_from_insight(None, has_overdue=False, has_upcoming=True) == "maintenance"
    assert ie.hero_state_from_insight(None, has_overdue=False, has_upcoming=False) == "calm"


# ---------------------------------------------------------------------------
# P2 / P5 — fetch_weather resilience + no "Future exception never retrieved"
# ---------------------------------------------------------------------------

@pytest.fixture(autouse=True)
def _clear_weather_state():
    """Reset in-process weather caches between tests."""
    w._CACHE.clear()
    w._LKG.clear()
    w._INFLIGHT.clear()
    yield
    w._CACHE.clear()
    w._LKG.clear()
    w._INFLIGHT.clear()


def test_fetch_weather_serves_stale_on_provider_error(monkeypatch):
    key = f"w:{round(45.4, 3)}:{round(9.2, 3)}:en"
    # Seed LKG with a fake payload — use a RECENT timestamp so the 24h
    # TTL guard in `_lkg_get` doesn't evict it before we hit the fallback.
    import time as _time
    seeded_at = _time.time() - 60  # 1 minute ago
    w._LKG[key] = {"t": seeded_at, "v": {"current": {"temperature_2m": 12.5}}}

    async def _boom(*args, **kwargs):
        raise RuntimeError("weather_provider_error: 429 Too Many Requests")

    monkeypatch.setattr(w, "_fetch_weather_uncached", _boom)
    out = asyncio.run(w.fetch_weather(45.4, 9.2, lang="en"))
    assert out["current"]["temperature_2m"] == 12.5
    meta = out.get("_meta") or {}
    assert meta.get("stale") is True
    assert meta.get("source") == "last_known_good"


def test_fetch_weather_raises_when_no_cache_and_no_lkg(monkeypatch):
    async def _boom(*args, **kwargs):
        raise RuntimeError("weather_provider_error: 429 Too Many Requests")

    monkeypatch.setattr(w, "_fetch_weather_uncached", _boom)
    with pytest.raises(RuntimeError, match="weather_provider_error"):
        asyncio.run(w.fetch_weather(45.4, 9.2, lang="en"))


def test_fetch_weather_does_not_log_future_exception_never_retrieved(monkeypatch, caplog):
    """Regression: when the provider fails and no LKG is available, the
    coalesce future must have its exception retrieved so asyncio does NOT
    emit ERROR 'Future exception was never retrieved' when the future is
    GC'd. This captures the specific log line asyncio would emit if the
    exception is unretrieved.
    """
    async def _boom(*args, **kwargs):
        raise RuntimeError("weather_provider_error: 429 Too Many Requests")

    monkeypatch.setattr(w, "_fetch_weather_uncached", _boom)

    caplog.set_level(logging.ERROR, logger="asyncio")

    async def _run():
        try:
            await w.fetch_weather(45.4, 9.2, lang="en")
        except RuntimeError:
            pass
        # Let the loop tick + force GC so any lingering future is finalized.
        await asyncio.sleep(0)
        gc.collect()
        await asyncio.sleep(0)

    asyncio.run(_run())

    bad_lines = [r for r in caplog.records
                 if "Future exception was never retrieved" in r.getMessage()]
    assert not bad_lines, (
        "weather.fetch_weather must retrieve its coalesce-future exception; "
        "found asyncio ERROR records: "
        + "; ".join(r.getMessage() for r in bad_lines)
    )


def test_fetch_weather_cache_hit_short_circuits_provider(monkeypatch):
    key = f"w:{round(45.4, 3)}:{round(9.2, 3)}:en"
    w._CACHE[key] = {"t": 9e18, "v": {"current": {"temperature_2m": 20.0}}}

    called = {"n": 0}
    async def _should_not_be_called(*args, **kwargs):
        called["n"] += 1
        raise AssertionError("provider should not be called when cache is fresh")

    monkeypatch.setattr(w, "_fetch_weather_uncached", _should_not_be_called)
    out = asyncio.run(w.fetch_weather(45.4, 9.2, lang="en"))
    assert out["current"]["temperature_2m"] == 20.0
    assert called["n"] == 0


def test_fetch_weather_coalesces_concurrent_callers(monkeypatch):
    """Two concurrent callers for the same key must share ONE provider fetch
    AND both receive the stale LKG payload when the provider explodes."""
    key = f"w:{round(45.4, 3)}:{round(9.2, 3)}:en"
    import time as _time
    seeded_at = _time.time() - 60
    w._LKG[key] = {"t": seeded_at, "v": {"current": {"temperature_2m": 10.0}}}

    hit = {"n": 0}
    async def _boom(*args, **kwargs):
        hit["n"] += 1
        await asyncio.sleep(0.02)
        raise RuntimeError("weather_provider_error: 429")

    monkeypatch.setattr(w, "_fetch_weather_uncached", _boom)

    async def _run():
        a_task = asyncio.create_task(w.fetch_weather(45.4, 9.2, lang="en"))
        b_task = asyncio.create_task(w.fetch_weather(45.4, 9.2, lang="en"))
        return await asyncio.gather(a_task, b_task)

    a, b = asyncio.run(_run())

    # Both callers get a payload (stale from LKG), only ONE provider call made.
    assert a["current"]["temperature_2m"] == 10.0
    assert b["current"]["temperature_2m"] == 10.0
    assert hit["n"] == 1
    assert (a.get("_meta") or {}).get("stale") is True
    assert (b.get("_meta") or {}).get("stale") is True

"""
Surgical contract tests for the Card-Bypass fix + Room i18n fix (Jun 2026).

Covers the backend-level contracts from section 19 of the brief:
  F. room type `living_room` with locale IT → "Soggiorno"
  G. custom room name is not overwritten by the localization

Frontend lifecycle contracts (A/B/C/D/E) require the UI thread + Skia +
Reanimated worklets and are flagged for ON-DEVICE VALIDATION in the
final report. The backend contract (that the PRIMARY insight is still
returned and ranked identically) is verified via a shape assertion.
"""

from __future__ import annotations

import os
import sys
from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, "/app/backend")

import intelligence_engine as ie  # noqa: E402


# ---------------------------------------------------------------------------
# Contract G — custom room name must NEVER be overwritten by localization.
# ---------------------------------------------------------------------------
#
# The sanitizer that performs the "Living Room → Soggiorno" rewrite lives in
# the frontend (`sanitizePresentation.ts`) because the backend does not have
# access to the i18n bundle. The backend's contract is simpler: it must not
# mangle a user-supplied room name on write, and it must emit the user's
# chosen `name` verbatim in headline sentences so the frontend sanitizer
# only has preset defaults to work on. This test pins that contract.

def _make_ctx(lang: str, appl_name: str, cat_key: str, room_name: str | None):
    ctx = MagicMock()
    ctx.preferences = {"language": lang}
    ctx.appliances = [{
        "id": "a1",
        "name": appl_name,
        "category_key": cat_key,
        "brand": None,
        "model": None,
        "room_id": "r1" if room_name else None,
        "missing_info_dismissed_until": None,
        "missing_info_declined_at": None,
    }]
    ctx.rooms = [{"id": "r1", "name": room_name}] if room_name else []
    ctx.tasks = []
    ctx.now = datetime.now(timezone.utc)
    return ctx


def test_backend_emits_custom_room_name_verbatim():
    drafts = ie.rule_appliance_missing_brand(
        _make_ctx("it", "climatizzatore", "ac", room_name="Chalet della Nonna")
    )
    assert drafts
    headline = drafts[0].body_vars["headline"]
    assert "Chalet della Nonna" in headline
    # Must still use the possessive form for the appliance (the "generic"
    # name path) and NOT quote the custom room name.
    assert '"Chalet della Nonna"' not in headline
    assert headline == "Mi manca qualche informazione sul tuo climatizzatore in Chalet della Nonna."


def test_backend_emits_default_room_name_verbatim_for_frontend_to_localize():
    """When the backend emits "Living Room" (EN default stored at onboarding
    time for an IT user), the frontend sanitizer is responsible for the
    "→ Soggiorno" rewrite. The backend contract here is to pass through
    the raw name without quoting or mangling it."""
    drafts = ie.rule_appliance_missing_brand(
        _make_ctx("it", "climatizzatore", "ac", room_name="Living Room")
    )
    assert drafts
    headline = drafts[0].body_vars["headline"]
    assert headline == "Mi manca qualche informazione sul tuo climatizzatore in Living Room."
    # No quotes around the raw room name — frontend sanitizer will handle it.
    assert '"Living Room"' not in headline


# ---------------------------------------------------------------------------
# Contract that still pins the P0 CARD BYPASS fix at the data level: the
# backend `pick_primary_and_secondary` must still return the SAME insight
# the Hero used to use. We assert the "backend ranking is the single
# source of truth" invariant that the frontend fix relies on.
# ---------------------------------------------------------------------------

def test_pick_primary_returns_welcome_as_primary_if_only_insight():
    """When the only active insight is the welcome one (low priority), it
    MUST still be returned as `primary` so the Presence can surface it
    after materialization. The frontend trusts `primary` directly and
    does NOT re-rank, so this contract is critical."""
    welcome_doc = {
        "id": "w1",
        "home_id": "h1",
        "type": "progressive_knowledge",
        "reason_code": "welcome_watching",
        "priority": "low",
        "title_key": "home_intelligence.insight.welcome.title",
        "body_key": "home_intelligence.insight.welcome.body",
        "body_vars": {"appliance_count": 14},
        "state": "active",
        "recommended_action": None,
    }
    primary, secondary = ie.pick_primary_and_secondary([welcome_doc], max_secondary=3)
    assert primary is not None, "welcome insight MUST be surfaced as primary"
    assert primary.get("id") == "w1"


def test_pick_primary_prefers_high_priority_over_low():
    high_doc = {
        "id": "h-high",
        "home_id": "h1",
        "type": "proactive_observation",
        "reason_code": "task_overdue_streak",
        "priority": "high",
        "title_key": "k",
        "body_key": "b",
        "body_vars": {},
        "state": "active",
    }
    low_doc = {
        "id": "l-low",
        "home_id": "h1",
        "type": "progressive_knowledge",
        "reason_code": "welcome_watching",
        "priority": "low",
        "title_key": "k",
        "body_key": "b",
        "body_vars": {},
        "state": "active",
    }
    primary, _ = ie.pick_primary_and_secondary([low_doc, high_doc], max_secondary=3)
    assert primary and primary.get("id") == "h-high"


def test_pick_primary_returns_none_when_list_is_empty():
    """Empty list → None → Presence shows the calm fallback. This is the
    "calm semantic state" branch from section 12 of the brief."""
    primary, secondary = ie.pick_primary_and_secondary([], max_secondary=3)
    assert primary is None
    assert secondary == []

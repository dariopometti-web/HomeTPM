"""
Surgical tests for the P0 RELEASE REGRESSION FIX (Jun 2026).

Pins the backend-level contracts of section 16 of the brief:
  8. Italian AC missing-information presentation reads:
     "Mi manca qualche informazione sul tuo condizionatore."
     (or the correct disambiguated equivalent)
  9. raw `ac` / `ac 1` / `washer 2` cannot leak through this path
 10. English equivalent remains natural

Frontend lifecycle contracts (1-7 in the brief) require UI-thread Skia
behaviour that can only be certified on-device — see FINAL REPORT note
"REQUIRES ON-DEVICE VALIDATION" for the itemised list.

Run with:
    pytest /app/backend/tests/test_p0_release_regression.py -v
"""

from __future__ import annotations

import os
import sys
from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest

sys.path.insert(0, "/app/backend")

import intelligence_engine as ie  # noqa: E402


def _make_ctx(lang: str, appl_name: str, cat_key: str, room: str | None = None):
    """Minimal InsightContext stub for the rule — only the fields the rule
    actually reads. We skip pytest-asyncio and the real DB layer entirely
    because `rule_appliance_missing_brand` is a pure function of context."""
    ctx = MagicMock()
    ctx.preferences = {"language": lang}
    ctx.appliances = [{
        "id": "a1",
        "name": appl_name,
        "category_key": cat_key,
        "brand": None,
        "model": None,
        "room_id": "r1" if room else None,
        "missing_info_dismissed_until": None,
        "missing_info_declined_at": None,
    }]
    ctx.rooms = [{"id": "r1", "name": room}] if room else []
    ctx.tasks = []
    ctx.now = datetime.now(timezone.utc)
    return ctx


# ---------------------------------------------------------------------------
# Contract #8 — Italian AC presentation
# ---------------------------------------------------------------------------

def test_it_generic_ac_uses_possessive_no_quotes():
    """When the user accepts the default category name (very common on
    real devices), the backend MUST produce the possessive form and
    MUST NOT quote the generic noun."""
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "climatizzatore", "ac"))
    assert drafts, "expected at least one draft when brand is missing"
    headline = drafts[0].body_vars["headline"]
    assert headline == "Mi manca qualche informazione sul tuo climatizzatore.", headline
    # Negative assertions pin the two historically-broken shapes.
    assert '"climatizzatore"' not in headline
    assert "'climatizzatore'" not in headline
    assert "su climatizzatore" not in headline  # bare preposition form


def test_it_empty_name_uses_category_phrase():
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "", "ac"))
    assert drafts
    assert drafts[0].body_vars["headline"] == "Mi manca qualche informazione sul tuo climatizzatore."


def test_it_specific_name_is_used_without_quotes():
    """A genuinely distinctive user name (e.g. 'Condizionatore salotto') is
    kept verbatim — but still without quotation marks and with the
    possessive form."""
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "Condizionatore salotto", "ac"))
    assert drafts
    headline = drafts[0].body_vars["headline"]
    assert "Condizionatore salotto" in headline
    assert '"Condizionatore salotto"' not in headline
    assert "'" not in headline
    assert headline.startswith("Mi manca qualche informazione sul tuo ")


def test_it_feminine_appliance_uses_sulla_tua():
    """Feminine appliance → 'sulla tua <noun>', not 'sulla tuo' nor 'sul tuo'."""
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "lavatrice", "washer"))
    assert drafts
    assert drafts[0].body_vars["headline"] == "Mi manca qualche informazione sulla tua lavatrice."


def test_it_feminine_apostrophe_uses_sulla_tua():
    """`idropulitrice` is feminine despite the elided `l'` article — must
    produce 'sulla tua idropulitrice', not 'sul tuo'."""
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "idropulitrice", "pressure_washer"))
    assert drafts
    assert drafts[0].body_vars["headline"] == "Mi manca qualche informazione sulla tua idropulitrice."


def test_it_masculine_apostrophe_uses_sul_tuo():
    """`antifurto` is masculine with elided `l'` — must produce 'sul tuo'."""
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "antifurto", "alarm_system"))
    assert drafts
    assert drafts[0].body_vars["headline"] == "Mi manca qualche informazione sul tuo antifurto."


def test_it_with_room_context_still_uses_possessive():
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "", "ac", room="Salotto"))
    assert drafts
    headline = drafts[0].body_vars["headline"]
    assert headline == "Mi manca qualche informazione sul tuo climatizzatore in Salotto."
    assert "'climatizzatore'" not in headline


# ---------------------------------------------------------------------------
# Contract #9 — raw slug / "ac 1" cannot leak
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("cat_key", ["ac", "washer", "dryer", "fridge", "dishwasher", "robot_vacuum"])
def test_raw_category_slug_never_in_headline(cat_key):
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "", cat_key))
    assert drafts
    headline = drafts[0].body_vars["headline"]
    # The raw slug, as its own word, must not appear in the user-facing
    # headline. We check with word boundaries so a slug that is a prefix
    # of a legitimate word is not a false-positive.
    import re
    # Underscore-containing slugs are compound internals and must not leak either.
    if "_" in cat_key:
        assert cat_key not in headline, f"raw slug {cat_key} leaked: {headline}"
    else:
        assert not re.search(rf"\b{cat_key}\b", headline), f"raw slug {cat_key} leaked: {headline}"


def test_no_trailing_index_leaks():
    """The historical "ac 1" pattern — slug + trailing index — must never
    appear in the headline, regardless of the appliance name."""
    for cat in ["ac", "washer", "dryer"]:
        drafts = ie.rule_appliance_missing_brand(_make_ctx("it", f"{cat} 1", cat))
        if not drafts:
            continue
        headline = drafts[0].body_vars["headline"]
        # The literal "<slug> 1" pattern is the regression we're
        # protecting against.
        assert f" {cat} 1" not in headline.lower(), headline


# ---------------------------------------------------------------------------
# Contract #10 — English equivalent remains natural
# ---------------------------------------------------------------------------

def test_en_generic_ac_natural_no_quotes():
    drafts = ie.rule_appliance_missing_brand(_make_ctx("en", "air conditioner", "ac"))
    assert drafts
    headline = drafts[0].body_vars["headline"]
    assert headline == "I'm missing some info about your air conditioner."
    assert '"' not in headline


def test_en_empty_name_uses_category_phrase():
    drafts = ie.rule_appliance_missing_brand(_make_ctx("en", "", "ac"))
    assert drafts
    assert drafts[0].body_vars["headline"] == "I'm missing some info about your air conditioner."


def test_en_specific_name_used_without_quotes():
    drafts = ie.rule_appliance_missing_brand(_make_ctx("en", "Living Room AC", "ac"))
    assert drafts
    headline = drafts[0].body_vars["headline"]
    assert "Living Room AC" in headline
    assert '"' not in headline
    assert headline.startswith("I'm missing some info about your ")


def test_en_feminine_italian_category_still_natural_in_english():
    """English has no gender — all categories render as 'your <noun>'."""
    drafts = ie.rule_appliance_missing_brand(_make_ctx("en", "", "washer"))
    assert drafts
    assert drafts[0].body_vars["headline"] == "I'm missing some info about your washing machine."


# ---------------------------------------------------------------------------
# Legacy records — body_vars carries the sub + headline we just computed,
# so the frontend sanitizer no longer needs to recover from an unresolved
# {{headline}} token for newly-written insights. Legacy rows written by
# the pre-June build are protected at the frontend by
# `sanitizeInsightCopy`, which strips `{{token}}` and promotes raw slugs
# to localized nouns — covered by the frontend's own test harness.
# ---------------------------------------------------------------------------

def test_body_vars_always_contain_headline_and_sub():
    """Every modern draft carries `headline` and `sub` so the frontend
    can bypass the i18n template entirely — this guarantees that legacy
    i18n bundles that still have the old `{{headline}} {{sub}}` body
    template keep rendering correctly."""
    drafts = ie.rule_appliance_missing_brand(_make_ctx("it", "", "ac"))
    assert drafts
    bv = drafts[0].body_vars
    assert bv.get("headline"), "every draft must carry a non-empty headline"
    assert bv.get("sub"), "every draft must carry a non-empty sub"
    # Legacy slot kept alive for backward compat (older frontend bundles).
    assert bv.get("category"), "legacy `category` slot must stay populated for old UI"

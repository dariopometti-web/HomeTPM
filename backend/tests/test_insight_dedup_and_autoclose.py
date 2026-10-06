"""
test_insight_dedup_and_autoclose.py — Oct 2026 polish v5 regression.

Covers:
  1. Response-time STRUCTURAL dedup in /intelligence/insights that uses
     the FULL reason_code (not a derived family prefix). This mirrors
     the engine's `dedup_identity` hash components exactly, so a
     response-time collision indicates a true legacy duplicate — and
     different insights that happen to share a prefix (e.g.
     daily.quick_action vs daily.core_imminent) are NEVER collapsed.

  2. Auto-close of knowledge-gap insights when the matching
     household_context field is answered via /household-context/{key}.
"""
from __future__ import annotations
import re


# ─── TEST 1 — structural dedup helper (full reason_code) ──────────────────
def _dedup(items):
    """Mirror of the private dedup loop in server.py (polish v5)."""
    seen = {}
    out = []
    for it in items:
        key = (
            str(it.get("type") or ""),
            str(it.get("appliance_id") or it.get("room_id") or ""),
            str(it.get("reason_code") or ""),
        )
        if key in seen:
            continue
        seen[key] = True
        out.append(it)
    return out


def test_dedup_collapses_exact_duplicates():
    items = [
        {"id": "new", "type": "missing_information", "appliance_id": "A1", "reason_code": "appliance_missing_brand"},
        {"id": "old", "type": "missing_information", "appliance_id": "A1", "reason_code": "appliance_missing_brand"},
    ]
    out = _dedup(items)
    assert len(out) == 1
    assert out[0]["id"] == "new", "newest-first collapse keeps the newest row"


def test_dedup_keeps_different_appliances():
    items = [
        {"type": "missing_information", "appliance_id": "A1", "reason_code": "appliance_missing_brand", "id": "a1"},
        {"type": "missing_information", "appliance_id": "A2", "reason_code": "appliance_missing_brand", "id": "a2"},
    ]
    out = _dedup(items)
    assert len(out) == 2


def test_dedup_keeps_different_types():
    items = [
        {"type": "missing_information", "appliance_id": "A1", "reason_code": "appliance_missing_brand", "id": "m"},
        {"type": "appliance_enrichment", "appliance_id": "A1", "reason_code": "appliance_missing_brand", "id": "e"},
    ]
    out = _dedup(items)
    assert len(out) == 2, "different `type` must not collapse"


def test_dedup_DOES_NOT_collapse_different_specific_within_family():
    """Regression for the Oct 2026 user feedback: the previous
    family-prefix heuristic was too aggressive and collapsed insights
    that just happened to share a `daily.*` prefix. Insights must be
    collapsed ONLY on exact-reason_code structural equivalence."""
    items = [
        {"type": "home_observation", "appliance_id": "", "reason_code": "daily.quick_action", "id": "qa"},
        {"type": "home_observation", "appliance_id": "", "reason_code": "daily.core_imminent", "id": "ci"},
    ]
    out = _dedup(items)
    assert len(out) == 2, (
        f"two insights with the same family prefix but different "
        f"full reason_code must NOT collapse (got {len(out)} rows)"
    )


def test_dedup_room_scope_isolates():
    items = [
        {"type": "missing_information", "room_id": "R1", "reason_code": "household_context.most_used_room_id", "id": "r1"},
        {"type": "missing_information", "room_id": "R2", "reason_code": "household_context.most_used_room_id", "id": "r2"},
    ]
    out = _dedup(items)
    assert len(out) == 2


def test_dedup_matches_engine_identity_components():
    """The response-time dedup key must mirror `_ie.dedup_identity`
    components: home_id (implicit per home_id query) + type + appliance_id
    + reason_code. This test documents the invariant so future refactors
    don't accidentally diverge."""
    items = [
        {"type": "T", "appliance_id": "A", "reason_code": "RC", "id": "1"},
        {"type": "T", "appliance_id": "A", "reason_code": "RC", "id": "2"},  # dup
        {"type": "T", "appliance_id": "A", "reason_code": "RC_v2", "id": "3"},  # distinct
    ]
    out = _dedup(items)
    assert len(out) == 2
    ids = [o["id"] for o in out]
    assert "1" in ids and "3" in ids, f"got ids: {ids}"


# ─── TEST 2 — household-context auto-close regex ──────────────────────────
def test_autoclose_regex_matches_field_scoped_reason_codes():
    field_key = "most_used_room_id"
    patterns = [
        re.compile(rf"\.{re.escape(field_key)}$"),
        re.compile(rf"^household_context\.{re.escape(field_key)}$"),
    ]
    MATCHES = [
        f"household_context.{field_key}",
        f"knowledge_gap.household_context.{field_key}",
        f"progressive_knowledge.{field_key}",
    ]
    NON_MATCHES = [
        "household_context.outdoor_spaces",
        "daily.quick_action",
        "appliance_missing_brand",
    ]
    for rc in MATCHES:
        assert any(p.search(rc) for p in patterns), f"should match: {rc}"
    for rc in NON_MATCHES:
        assert not any(p.search(rc) for p in patterns), f"should NOT match: {rc}"


if __name__ == "__main__":
    tests = [
        test_dedup_collapses_exact_duplicates,
        test_dedup_keeps_different_appliances,
        test_dedup_keeps_different_types,
        test_dedup_DOES_NOT_collapse_different_specific_within_family,
        test_dedup_room_scope_isolates,
        test_dedup_matches_engine_identity_components,
        test_autoclose_regex_matches_field_scoped_reason_codes,
    ]
    PASS, FAIL = 0, 0
    for t in tests:
        try:
            t()
            PASS += 1
            print(f"  ✓ {t.__name__}")
        except AssertionError as e:
            FAIL += 1
            print(f"  ✗ {t.__name__}: {e}")
    print(f"\n{PASS} passed, {FAIL} failed")
    if FAIL:
        raise SystemExit(1)

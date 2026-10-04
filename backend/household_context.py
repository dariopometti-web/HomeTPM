"""
HomeTPM 1.1 — B7 Progressive Home Knowledge (June 2026).

Deterministic, contextual, home-level knowledge that improves rule output.
Six fields total (see /app/memory/B7_FINAL_DESIGN.md for the final spec):

    1. most_used_room_id         (string, room.id)
    2. outdoor_spaces             (List[canonical], multi-select)
    3. daytime_home_presence      (enum: rarely | some_hours | often)
    4. winter_target_temp         (int 16-24 °C, seasonal)
    5. home_ventilation_habit     (enum: rarely | occasional | daily)
    6. heating_type               (enum: radiators | underfloor | fan_coil
                                  | air_only | other | unknown)

Semantics (approved):
    - state ∈ {unknown, answered, declined, cleared}
    - Rules consume ONLY state == "answered". UNKNOWN / declined / cleared are
      all treated as "no signal" — HomeTPM never infers.
    - `declined` means user explicitly said "Preferisco non dirlo" and must
      not be re-asked (semantically distinct from UNKNOWN).
    - `cleared` means user removed the answer in Settings; may be re-asked
      only after `cooldown_after_clear_days` (90d).
    - At most ONE progressive-knowledge card per home per 14 days (ask-level
      cooldown). Per-field cooldown is independent and longer.

Rollout rule: questions appear progressively over time, one at a time, and
only when the current home/weather/season context makes that specific field
useful. Never a questionnaire.

ZERO AI calls in this module. Pure deterministic logic.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional, Tuple

# -----------------------------------------------------------------------------
# Canonical taxonomies
# -----------------------------------------------------------------------------
FIELD_KEYS: Tuple[str, ...] = (
    "most_used_room_id",
    "outdoor_spaces",
    "daytime_home_presence",
    "winter_target_temp",
    "home_ventilation_habit",
    "heating_type",
)

STATE_UNKNOWN = "unknown"
STATE_ANSWERED = "answered"
STATE_DECLINED = "declined"
STATE_CLEARED = "cleared"
VALID_STATES = (STATE_UNKNOWN, STATE_ANSWERED, STATE_DECLINED, STATE_CLEARED)

# Allowed values for enum/multi-select fields
OUTDOOR_SPACE_VALUES = ("balcony", "terrace", "garden", "courtyard", "none")
DAYTIME_PRESENCE_VALUES = ("rarely", "some_hours", "often")
VENTILATION_VALUES = ("rarely", "occasional", "daily")
HEATING_TYPE_VALUES = ("radiators", "underfloor", "fan_coil", "air_only", "other", "unknown")

# Cooldowns
COOLDOWN_PER_FIELD_DAYS = 14          # min days between asking the SAME field
COOLDOWN_BETWEEN_ANY_ASK_DAYS = 14    # min days between any two progressive-knowledge
                                       # cards (home-wide), to prevent the "5 consecutive
                                       # questions" scenario the user explicitly forbade.
COOLDOWN_AFTER_CLEAR_DAYS = 90        # user removed an answer → wait before re-asking
MAX_DISMISSED_COUNT = 3               # beyond this, never auto-ask again (settings only)

# Heating generator appliance categories — used to decide whether winter_target_temp
# or heating_type can be asked at all.
HEATING_GENERATOR_CATEGORIES = {"boiler", "heat_pump", "fireplace", "wood_stove"}

# -----------------------------------------------------------------------------
# B7 Rules Consumer Wiring (Jun 2026 — final 1.1):
#
# A field is auto-asked by the resolver ONLY if it has an ACTIVE deterministic
# consumer that would change user-visible behaviour in the 1.1 release. Fields
# collected only for future context MUST NOT be surfaced as progressive
# questions — they remain editable manually in Settings → Casa.
#
# Decided after the Rules Consumer Wiring audit:
#   - most_used_room_id      → ACTIVE (tie-breaker priority boost)
#   - outdoor_spaces         → ACTIVE (safety-net silence gate)
#   - heating_type           → ACTIVE (specialised heating pre-winter copy)
#   - daytime_home_presence  → FUTURE-CONTEXT (no safe consumer today;
#                               user explicitly forbade inferring presence)
#   - winter_target_temp     → FUTURE-CONTEXT (no energy data; user forbade
#                               consumption/efficiency inference)
#   - home_ventilation_habit → FUTURE-CONTEXT (humidity is outdoor-only; no
#                               indoor sensor; no hourly forecast)
#
# Rules downstream still only read `state == "answered"`, so even FUTURE-CONTEXT
# fields the user fills manually in Settings cannot accidentally trigger
# unsupported inferences — nothing consumes them in the 1.1 release.
# -----------------------------------------------------------------------------
FIELDS_WITH_ACTIVE_CONSUMER_1_1: Tuple[str, ...] = (
    "most_used_room_id",
    "outdoor_spaces",
    "heating_type",
)
FUTURE_CONTEXT_FIELDS: Tuple[str, ...] = (
    "daytime_home_presence",
    "winter_target_temp",
    "home_ventilation_habit",
)


# -----------------------------------------------------------------------------
# Pure validators — easy to unit-test
# -----------------------------------------------------------------------------
def validate_value(field_key: str, value: Any) -> Tuple[bool, Optional[str]]:
    """Return (True, canonical_value) if valid, (False, error_message) otherwise.

    `canonical_value` is normalized when the input is close but not exact
    (e.g. stripped strings). For multi-select fields, duplicate values are
    collapsed and `none` is enforced as mutually exclusive.
    """
    if value is None:
        return False, "value_required"

    if field_key == "most_used_room_id":
        if not isinstance(value, str) or not value.strip():
            return False, "invalid_room_id"
        return True, value.strip()

    if field_key == "outdoor_spaces":
        if not isinstance(value, list) or len(value) == 0:
            return False, "invalid_outdoor_spaces"
        cleaned: List[str] = []
        for v in value:
            if not isinstance(v, str):
                return False, "invalid_outdoor_space_item"
            vl = v.strip().lower()
            if vl not in OUTDOOR_SPACE_VALUES:
                return False, "invalid_outdoor_space_item"
            if vl not in cleaned:
                cleaned.append(vl)
        if "none" in cleaned and len(cleaned) > 1:
            # "none" is mutually exclusive with the rest — enforce canonical form.
            cleaned = ["none"]
        return True, cleaned  # type: ignore[return-value]

    if field_key == "daytime_home_presence":
        if value not in DAYTIME_PRESENCE_VALUES:
            return False, "invalid_daytime_home_presence"
        return True, value

    if field_key == "winter_target_temp":
        try:
            iv = int(value)
        except (TypeError, ValueError):
            return False, "invalid_winter_target_temp"
        if iv < 16 or iv > 24:
            return False, "winter_target_temp_out_of_range"
        return True, iv  # type: ignore[return-value]

    if field_key == "home_ventilation_habit":
        if value not in VENTILATION_VALUES:
            return False, "invalid_home_ventilation_habit"
        return True, value

    if field_key == "heating_type":
        if value not in HEATING_TYPE_VALUES:
            return False, "invalid_heating_type"
        return True, value

    return False, "unknown_field_key"


# -----------------------------------------------------------------------------
# Candidate selection — pure function, driven by the InsightContext snapshot
# -----------------------------------------------------------------------------
def _is_contextually_useful(
    field_key: str,
    *,
    season: str,
    appliance_categories: set,
    rooms_count: int,
) -> bool:
    """Return True if asking this field RIGHT NOW would unlock a decision.

    Rules Consumer Wiring (1.1): fields without an active consumer in this
    release return False here — they are collected only when the user
    manually fills them from Settings → Casa.
    """
    if field_key in FUTURE_CONTEXT_FIELDS:
        return False

    if field_key == "most_used_room_id":
        # Useful only if the user has at least 2 rooms (otherwise there's
        # nothing to prioritize).
        return rooms_count >= 2

    if field_key == "outdoor_spaces":
        # Always contextually useful once asked for the first time: it gates
        # irrigation / lawn-mower / hedge-trimmer suggestions regardless of
        # season. No seasonal gate.
        return True

    if field_key == "heating_type":
        # Only when user has a heating generator AND season in {autumn, winter}.
        if season not in ("autumn", "winter", "fall"):  # season name differs by caller
            return False
        return bool(appliance_categories & HEATING_GENERATOR_CATEGORIES)

    return False


def _field_is_eligible_for_ask(
    row: Dict[str, Any],
    *,
    now: datetime,
) -> bool:
    """Row-level eligibility — independent of context."""
    state = row.get("state") or STATE_UNKNOWN
    if state == STATE_ANSWERED or state == STATE_DECLINED:
        # Answered → nothing to ask. Declined → user said no, respect it.
        return False
    if int(row.get("dismissed_count") or 0) >= MAX_DISMISSED_COUNT:
        return False

    last_asked = row.get("last_asked_at")
    if isinstance(last_asked, datetime):
        if last_asked.tzinfo is None:
            last_asked = last_asked.replace(tzinfo=timezone.utc)
        if now - last_asked < timedelta(days=COOLDOWN_PER_FIELD_DAYS):
            return False

    if state == STATE_CLEARED:
        updated_at = row.get("updated_at")
        if isinstance(updated_at, datetime):
            if updated_at.tzinfo is None:
                updated_at = updated_at.replace(tzinfo=timezone.utc)
            if now - updated_at < timedelta(days=COOLDOWN_AFTER_CLEAR_DAYS):
                return False

    return True


# Stable priority order for the 3 fields with an ACTIVE consumer in 1.1.
# Tie-breaker when more than one field is eligible. The future-context
# fields are intentionally NOT listed — they can only be edited manually
# from Settings → Casa.
_PRIORITY_ORDER: Tuple[str, ...] = (
    "heating_type",            # critical: enables maintenance rule specialisation
    "outdoor_spaces",          # gates outdoor-seasonal suggestions
    "most_used_room_id",       # tie-breaker priority boost
)


def select_progressive_candidate(
    *,
    rows_by_key: Dict[str, Dict[str, Any]],
    last_progressive_asked_at: Optional[datetime],
    season: str,
    appliance_categories: set,
    rooms_count: int,
    now: datetime,
) -> Optional[str]:
    """Pick ONE field_key to ask, or None if nothing applies.

    - `rows_by_key`: per-field rows from household_context (may be missing
      for a field — treated as `unknown` with no prior ask).
    - `last_progressive_asked_at`: when the last progressive-knowledge card
      was shown for this home (any field). Used to enforce the home-level
      cooldown that prevents consecutive questions.
    """
    # Home-level cooldown: no card at all if we asked something recently.
    if isinstance(last_progressive_asked_at, datetime):
        lpa = last_progressive_asked_at
        if lpa.tzinfo is None:
            lpa = lpa.replace(tzinfo=timezone.utc)
        if now - lpa < timedelta(days=COOLDOWN_BETWEEN_ANY_ASK_DAYS):
            return None

    for key in _PRIORITY_ORDER:
        if not _is_contextually_useful(
            key, season=season, appliance_categories=appliance_categories,
            rooms_count=rooms_count,
        ):
            continue
        row = rows_by_key.get(key) or {
            "state": STATE_UNKNOWN,
            "dismissed_count": 0,
            "last_asked_at": None,
            "updated_at": None,
        }
        if _field_is_eligible_for_ask(row, now=now):
            return key
    return None


# -----------------------------------------------------------------------------
# Localised question/subtitle/cta copy — centralised so Casa Oggi + the
# dedicated question screen share the same strings.
# -----------------------------------------------------------------------------
def question_copy(field_key: str, lang: str) -> Dict[str, str]:
    """Return {title, subtitle, cta_label} for the Daily Action card."""
    it = (lang or "it").lower().startswith("it")

    questions = {
        "most_used_room_id": (
            "In quale stanza passate più tempo durante il giorno?",
            "Which room do you spend the most time in during the day?",
        ),
        "outdoor_spaces": (
            "Hai spazi esterni a casa? (puoi sceglierne più di uno)",
            "Do you have outdoor spaces? (you can pick more than one)",
        ),
        "daytime_home_presence": (
            "Durante il giorno c'è solitamente qualcuno in casa?",
            "During the day, is someone usually at home?",
        ),
        "winter_target_temp": (
            "Che temperatura preferisci in casa d'inverno?",
            "What indoor temperature do you prefer in winter?",
        ),
        "home_ventilation_habit": (
            "Quanto spesso arieggi la casa aprendo le finestre?",
            "How often do you air out your home by opening windows?",
        ),
        "heating_type": (
            "Come viene distribuito il caldo nella tua casa?",
            "How is heat distributed in your home?",
        ),
    }
    q_it, q_en = questions.get(field_key, ("", ""))
    return {
        "title": "Una domanda veloce" if it else "A quick question",
        "subtitle": q_it if it else q_en,
        "cta_label": "Rispondi" if it else "Answer",
    }


def human_label_for_value(field_key: str, value: Any, lang: str) -> str:
    """Return a human-friendly string of the stored value, used by Settings → Casa.

    Returns an empty string when the value is None/empty.
    """
    it = (lang or "it").lower().startswith("it")
    if value is None:
        return ""

    if field_key == "most_used_room_id":
        # The caller should resolve the room name — this function only
        # formats the raw id (fallback for safety).
        return str(value)

    if field_key == "outdoor_spaces":
        if not isinstance(value, list):
            return ""
        it_map = {
            "balcony": "Balcone", "terrace": "Terrazzo", "garden": "Giardino",
            "courtyard": "Cortile", "none": "Nessuno",
        }
        en_map = {
            "balcony": "Balcony", "terrace": "Terrace", "garden": "Garden",
            "courtyard": "Courtyard", "none": "None",
        }
        m = it_map if it else en_map
        return ", ".join(m.get(v, v) for v in value) if value else ""

    if field_key == "daytime_home_presence":
        it_map = {"rarely": "Quasi mai", "some_hours": "Alcune ore", "often": "Spesso"}
        en_map = {"rarely": "Rarely", "some_hours": "Some hours", "often": "Often"}
        return (it_map if it else en_map).get(str(value), str(value))

    if field_key == "winter_target_temp":
        try:
            return f"{int(value)} °C"
        except Exception:
            return ""

    if field_key == "home_ventilation_habit":
        it_map = {"rarely": "Raramente", "occasional": "Qualche volta", "daily": "Ogni giorno"}
        en_map = {"rarely": "Rarely", "occasional": "Occasionally", "daily": "Daily"}
        return (it_map if it else en_map).get(str(value), str(value))

    if field_key == "heating_type":
        it_map = {
            "radiators": "Termosifoni", "underfloor": "Pavimento",
            "fan_coil": "Ventilconvettori", "air_only": "Solo aria",
            "other": "Altro", "unknown": "Non so",
        }
        en_map = {
            "radiators": "Radiators", "underfloor": "Underfloor",
            "fan_coil": "Fan coil", "air_only": "Air only",
            "other": "Other", "unknown": "Unknown",
        }
        return (it_map if it else en_map).get(str(value), str(value))

    return str(value)


def field_display_name(field_key: str, lang: str) -> str:
    """Human-copy row title for Settings → Casa. Never a technical name."""
    it = (lang or "it").lower().startswith("it")
    labels = {
        "most_used_room_id": ("La stanza che vivete di più", "Most-lived-in room"),
        "outdoor_spaces": ("Spazi esterni", "Outdoor spaces"),
        "daytime_home_presence": ("Presenza diurna in casa", "Daytime home presence"),
        "winter_target_temp": ("Comfort invernale", "Winter comfort"),
        "home_ventilation_habit": ("Abitudine di ventilazione", "Ventilation habit"),
        "heating_type": ("Tipo di riscaldamento", "Heating distribution"),
    }
    pair = labels.get(field_key, (field_key, field_key))
    return pair[0] if it else pair[1]


# -----------------------------------------------------------------------------
# Consumer helpers — downstream rules (suggestions_engine, intelligence_engine)
# must call this to get a safe view of what the user actually CONFIRMED.
# UNKNOWN, DECLINED and CLEARED all collapse to "no signal available" —
# honours the invariant that rules never infer from missing data.
# -----------------------------------------------------------------------------
def answered_values_only(rows_by_key: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """Return a dict {field_key: value} containing ONLY fields with
    state == "answered" and a non-null value. UNKNOWN / DECLINED / CLEARED
    are omitted entirely so a caller using `.get(key)` sees `None` for
    anything that is not explicitly confirmed.
    """
    out: Dict[str, Any] = {}
    for key, row in (rows_by_key or {}).items():
        if not isinstance(row, dict):
            continue
        if row.get("state") != STATE_ANSWERED:
            continue
        value = row.get("value")
        if value is None:
            continue
        if isinstance(value, list) and not value:
            continue
        out[key] = value
    return out


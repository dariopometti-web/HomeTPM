"""HomeTPM Smart Suggestions — Deterministic Rule Engine
=========================================================

**Opzione 2 refactor · BLOCCO B · June 2026**

This module is the ONLY place where Smart Suggestions are generated.

CRITICAL DESIGN CONSTRAINTS
---------------------------
1. **ZERO LLM**. This engine MUST NEVER call Claude, OpenAI, Emergent LLM
   or any generative-AI provider. Every title/body/priority is decided by
   deterministic rules based on the home context.
2. **ZERO Task creation**. This engine only produces `Suggestion` drafts.
   The Suggestion → Task conversion belongs to a different endpoint,
   triggered exclusively by an explicit user action.
3. **Localization**. `title` and `body` are English fallbacks; the
   frontend translates by `key` (see i18n resource `suggestions.<key>`).
4. **Deduplication**. The engine is idempotent — running it twice in a
   row does NOT produce duplicates. Callers must persist drafts through
   the dedup helper (`persist_drafts`) which enforces:
   - one active/scheduled suggestion per (home, key, room_id, appliance_id)
   - dismissed suggestions respect `dismiss_cooldown_days`
   - active suggestions respect `cooldown_days` since `last_shown_at`
   - semantic collision with existing Tasks (matching `task_dedup_keys`)
5. **Context snapshot**. `context_snapshot` on each draft captures ONLY
   the signals that explain WHY the suggestion fired. It is NOT a dump
   of the full home context.

The engine consumes a `RuleContext` (see below) built by the caller from:
- rooms, appliances, features, pet_counts, cleaning_level (from profile)
- weather + air quality (already fetched, cached)
- season (derived from month)
- existing tasks (for semantic dedup)
- existing suggestions (for state / cooldown decisions)
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional, Set


# ---------------------------------------------------------------------------
# Data types
# ---------------------------------------------------------------------------

SeasonName = str  # "spring" | "summer" | "fall" | "winter"


@dataclass
class RuleContext:
    """Everything a rule needs to decide whether to fire.

    All fields are read-only from the rule's perspective — rules never
    mutate the context, they only inspect it.
    """
    now: datetime
    season: SeasonName
    # Weather is a minimal dict of the signals we actually use:
    #   { "temp": float?, "code": int?, "precip_next24h_mm": float?,
    #     "humidity": int?, "aqi_us": int?, "aqi_eu": int?, "pm2_5": float? }
    # None when the user hasn't configured a location or the fetch failed.
    weather: Optional[Dict[str, Any]]
    rooms: List[Dict[str, Any]]
    appliances: List[Dict[str, Any]]
    room_keys: Set[str]
    appliance_categories: Set[str]
    features: Set[str]
    pet_counts: Dict[str, int]
    cleaning_level: str  # "essential" | "balanced" | "accurate"
    household_size: int
    # Existing Task documents — used for semantic-collision dedup.
    tasks: List[Dict[str, Any]]
    # Existing Suggestion documents keyed by their `key`. Multiple entries
    # for the same key may exist (dismissed history) — the persist layer
    # handles the fine-grained decision. Rules use this only to skip a
    # generation entirely when redundant (rare — persist_drafts does the
    # heavy lifting).
    existing_suggestions: List[Dict[str, Any]] = field(default_factory=list)
    # HomeTPM 1.1 (Oct 2026) — household composition modifiers for
    # context-aware rules (e.g. robot vacuum frequency with toddlers).
    adults_count: Optional[int] = None
    children_count: Optional[int] = None
    children_age_bands: List[str] = field(default_factory=list)
    # Robot capability declared during onboarding — "none" | "vacuum" | "vacuum_mop".
    # Rules that propose robot routines must honour this (never suggest a
    # mop routine to someone with vacuum-only hardware).
    robot_type: str = "none"
    daily_pace: str = "steady"  # "minimum" | "light" | "steady" | "intense"
    # HomeTPM 1.1 B7 Rules Consumer Wiring (Jun 2026). Only ANSWERED values.
    # UNKNOWN / DECLINED / CLEARED are omitted so rules reading
    # `.get("heating_type")` naturally see None and skip. See
    # household_context.answered_values_only() for the invariant.
    household_context_answered: Dict[str, Any] = field(default_factory=dict)


@dataclass
class SuggestionDraft:
    """A draft Suggestion emitted by a rule before dedup/persistence."""
    key: str
    title_en: str
    body_en: str
    category: str = "cleaning"
    icon: str = "bulb-outline"
    priority: str = "medium"           # low | medium | high
    room_id: Optional[str] = None
    appliance_id: Optional[str] = None
    context_snapshot: Dict[str, Any] = field(default_factory=dict)
    # Recurrence rule proposed to the user when they tap "Programma".
    # None means the UI must ask the user directly (BLOCCO F hardening).
    # NB: this field is a *proposal*, NOT a gate. Whether the user can
    # convert a Suggestion into a Task is governed by `schedulable`.
    scheduling_hint: Optional[Dict[str, Any]] = None
    # BLOCCO F (June 2026) — explicit "can this Suggestion become a Task?" flag.
    # Ephemeral suggestions (air-out, AQI stay-indoors, weather alerts) set
    # this to False; they are inspirational nudges that should never enter
    # the Task lifecycle. All other rules default to True.
    schedulable: bool = True
    # BLOCCO E (June 2026) — explicit `task_type` and `impact` that the
    # backend will use when the user converts this Suggestion into a Task.
    # Declared per-rule (never derived from `category`) so a routine
    # cleaning suggestion never accidentally becomes a `maintenance/core`
    # Task that would penalize the Home Health Score.
    suggested_task_type: str = "routine"    # maintenance | routine | inspection
    suggested_impact: str = "optional"      # core | optional
    # Cooldown after being SHOWN in the UI (i.e. after last_shown_at).
    # The engine will not re-suggest the same key within this window.
    cooldown_days: int = 14
    # Cooldown after DISMISSAL. Longer than `cooldown_days` because a
    # dismiss is a stronger signal ("I don't need this right now").
    dismiss_cooldown_days: int = 30
    # Task keys whose presence in the tasks collection means the user is
    # already tracking this activity — skip generation.
    task_dedup_keys: List[str] = field(default_factory=list)
    # Semantic scope for dedup (Nov 2026 — 1.1 hardening).
    #   "appliance" (default): the identity is (home_id, key, room_id, appliance_id)
    #   "room": the identity is (home_id, key, room_id, None)   → one per room
    #   "house": the identity is (home_id, key, None, None)     → one per house
    # House-level suggestions (heating pre-winter check, air out reminder,
    # window cleaning, terrace furniture rotation, ...) MUST use "house" so
    # they never duplicate across multiple heating/room/appliance instances.
    scope: str = "appliance"


# ---------------------------------------------------------------------------
# Season / weather helpers (pure functions, no I/O)
# ---------------------------------------------------------------------------

def compute_season(now: datetime, hemisphere: str = "north") -> SeasonName:
    """Cheap, hemisphere-aware season derivation.

    We use meteorological seasons (Mar-May spring, Jun-Aug summer, etc.)
    because they align better with home-maintenance cycles than
    astronomical seasons. Hemisphere is a hook for future
    location-derived personalization; today we always assume north.
    """
    m = now.month
    if hemisphere == "south":
        if 12 == m or m <= 2:
            return "summer"
        if 3 <= m <= 5:
            return "fall"
        if 6 <= m <= 8:
            return "winter"
        return "spring"
    # Northern hemisphere (default)
    if 3 <= m <= 5:
        return "spring"
    if 6 <= m <= 8:
        return "summer"
    if 9 <= m <= 11:
        return "fall"
    return "winter"


def _weather_is_nice(w: Optional[Dict[str, Any]]) -> bool:
    """Deterministic 'good weather' check for air-out / windows rules."""
    if not w:
        return False
    temp = w.get("temp")
    code = w.get("code")
    precip = w.get("precip_next24h_mm")
    if temp is None:
        return False
    if temp < 12 or temp > 32:
        return False
    if precip is not None and precip > 0.5:
        return False
    # Open-Meteo WMO codes: 0-3 = clear / partly cloudy; 45+ = fog/rain/storms.
    if code is not None and code >= 45:
        return False
    return True


def _weather_bad_air(w: Optional[Dict[str, Any]]) -> bool:
    if not w:
        return False
    aqi_us = w.get("aqi_us")
    aqi_eu = w.get("aqi_eu")
    pm25 = w.get("pm2_5")
    if aqi_us is not None and aqi_us >= 101:
        return True
    if aqi_eu is not None and aqi_eu >= 4:  # 4=Poor, 5=Very Poor
        return True
    if pm25 is not None and pm25 >= 35:
        return True
    return False


def _room_of_key(ctx: RuleContext, key: str) -> Optional[Dict[str, Any]]:
    for r in ctx.rooms:
        if r.get("room_key") == key or r.get("key") == key:
            return r
    return None


def _rooms_by_key(ctx: RuleContext, key: str) -> List[Dict[str, Any]]:
    return [r for r in ctx.rooms if r.get("room_key") == key or r.get("key") == key]


def _appliances_by_cat(ctx: RuleContext, cat: str) -> List[Dict[str, Any]]:
    return [a for a in ctx.appliances if a.get("category_key") == cat]


# ---------------------------------------------------------------------------
# B7 Rules Consumer Wiring helpers (Jun 2026)
# ---------------------------------------------------------------------------
# Outdoor-feature keys that count as structured evidence of outdoor space.
# If any of these are present in the home model, outdoor_spaces=["none"]
# is ignored (we don't let a stale declaration silently retire rules).
_B7_OUTDOOR_FEATURE_KEYS = {"outdoor", "terrace", "garden", "pool", "barbecue"}
_B7_OUTDOOR_ROOM_KEYS = {"terrace", "balcony", "garden"}
# Appliance categories that only make sense outdoors (treated as evidence).
_B7_OUTDOOR_APPLIANCE_CATEGORIES = {"lawn_mower", "pool_pump", "hedge_trimmer"}


def _b7_outdoor_denied(ctx: RuleContext) -> bool:
    """Return True iff the user explicitly declared `outdoor_spaces == ['none']`
    AND the structured home model offers NO contradicting evidence.

    Any outdoor feature, outdoor-type room, or outdoor-only appliance
    overrides the declaration — HomeTPM never silently rewrites user data.
    """
    val = (ctx.household_context_answered or {}).get("outdoor_spaces")
    if val != ["none"]:
        return False
    # Check for structured evidence of outdoor presence.
    for k in _B7_OUTDOOR_FEATURE_KEYS:
        if k in (ctx.features or set()):
            return False
    for r in (ctx.rooms or []):
        if r.get("room_key") in _B7_OUTDOOR_ROOM_KEYS or r.get("key") in _B7_OUTDOOR_ROOM_KEYS:
            return False
    for a in (ctx.appliances or []):
        if a.get("category_key") in _B7_OUTDOOR_APPLIANCE_CATEGORIES:
            return False
    return True


# ---------------------------------------------------------------------------
# Rules registry
# ---------------------------------------------------------------------------

RuleFn = Callable[[RuleContext], List[SuggestionDraft]]
_RULES: List[RuleFn] = []


def _rule(fn: RuleFn) -> RuleFn:
    _RULES.append(fn)
    return fn


# ---- ROUTINES / cleaning ---------------------------------------------------

@_rule
def rule_clean_windows(ctx: RuleContext) -> List[SuggestionDraft]:
    """Suggest cleaning windows when the weather cooperates and the user
    has a cleaning profile that welcomes it."""
    if not ctx.rooms:
        return []
    if ctx.cleaning_level == "essential":
        return []
    if not _weather_is_nice(ctx.weather):
        return []
    # BLOCCO B FIX #B (June 2026): don't suggest opening/cleaning windows
    # when air quality is poor. Same weather dict, cheap check.
    if _weather_bad_air(ctx.weather):
        return []
    priority = "medium" if ctx.cleaning_level == "accurate" else "low"
    return [SuggestionDraft(
        key="clean_windows", suggested_task_type="routine", suggested_impact="optional",
        title_en="Great weather for cleaning your windows",
        body_en="Conditions look right today — no rain expected and mild temperature.",
        category="cleaning",
        icon="sunny-outline",
        priority=priority,
        scope="house",
        context_snapshot={
            "cleaning_level": ctx.cleaning_level,
            "temp": ctx.weather.get("temp") if ctx.weather else None,
            "season": ctx.season,
        },
        scheduling_hint={"frequency": "monthly", "interval": 1},
        cooldown_days=21,
        dismiss_cooldown_days=45,
        task_dedup_keys=["cleaning.clean_windows"],
    )]


@_rule
def rule_air_out_home(ctx: RuleContext) -> List[SuggestionDraft]:
    """Very short-lived suggestion when weather is objectively good."""
    if not _weather_is_nice(ctx.weather):
        return []
    if _weather_bad_air(ctx.weather):
        return []
    return [SuggestionDraft(
        key="air_out_home", suggested_task_type="routine", suggested_impact="optional",
        title_en="A quick airing-out would do good today",
        body_en="Open the windows for 10–15 minutes to refresh the indoor air.",
        category="health",
        icon="leaf-outline",
        priority="low",
        scope="house",
        context_snapshot={
            "temp": ctx.weather.get("temp") if ctx.weather else None,
            "code": ctx.weather.get("code") if ctx.weather else None,
        },
        scheduling_hint=None,
        schedulable=False,   # Ephemeral micro-nudge; never becomes a Task.
        cooldown_days=5,
        dismiss_cooldown_days=10,
        task_dedup_keys=[],
    )]


@_rule
def rule_mattress_care(ctx: RuleContext) -> List[SuggestionDraft]:
    """Rotate/vacuum the mattress. Only for balanced/accurate profiles."""
    bedrooms = _rooms_by_key(ctx, "bedroom")
    if not bedrooms:
        return []
    if ctx.cleaning_level == "essential":
        return []
    drafts: List[SuggestionDraft] = []
    for bedroom in bedrooms:
        drafts.append(SuggestionDraft(
            key="mattress_care", suggested_task_type="routine", suggested_impact="optional",
            title_en="It might be a good time to care for your mattress",
            body_en="Rotate it, vacuum the surface and let it breathe by the window.",
            category="cleaning",
            icon="bed-outline",
            priority="medium" if ctx.cleaning_level == "accurate" else "low",
            room_id=bedroom.get("id"),
            context_snapshot={"room_key": "bedroom", "season": ctx.season},
            scheduling_hint={"frequency": "monthly", "interval": 3},
            cooldown_days=60,
            dismiss_cooldown_days=90,
            # Actual preset key from ROOM_TASK_PRESETS["bedroom"] (BLOCCO C).
            task_dedup_keys=["rotate_mattress"],
        ))
    return drafts


@_rule
def rule_shower_head_descale(ctx: RuleContext) -> List[SuggestionDraft]:
    baths = _rooms_by_key(ctx, "bathroom")
    if not baths:
        return []
    return [SuggestionDraft(
        key="shower_head_descale", suggested_task_type="maintenance", suggested_impact="core",
        title_en="Descale your shower head",
        body_en="A short soak in a mild descaler restores water flow and prevents buildup.",
        category="maintenance",
        icon="water-outline",
        priority="low",
        room_id=baths[0].get("id"),
        context_snapshot={"cleaning_level": ctx.cleaning_level},
        scheduling_hint={"frequency": "monthly", "interval": 3},
        cooldown_days=45,
        dismiss_cooldown_days=90,
        # Actual preset key from ROOM_TASK_PRESETS["bathroom"] (BLOCCO C).
        task_dedup_keys=["descale_shower_head"],
    )]


@_rule
def rule_wipe_kitchen_counters(ctx: RuleContext) -> List[SuggestionDraft]:
    """A gentle daily-ish nudge for balanced/accurate profiles."""
    if ctx.cleaning_level == "essential":
        return []
    kitchens = _rooms_by_key(ctx, "kitchen")
    if not kitchens:
        return []
    return [SuggestionDraft(
        key="wipe_kitchen_counters", suggested_task_type="routine", suggested_impact="optional",
        title_en="A quick counter wipe keeps the kitchen fresh",
        body_en="One minute now can save you a deeper clean tomorrow.",
        category="cleaning",
        icon="restaurant-outline",
        priority="low",
        room_id=kitchens[0].get("id"),
        context_snapshot={"cleaning_level": ctx.cleaning_level},
        scheduling_hint={"frequency": "daily", "interval": 1},
        cooldown_days=3,
        dismiss_cooldown_days=7,
        task_dedup_keys=["cleaning.wipe_kitchen_counters"],
    )]


# ---- PETS ------------------------------------------------------------------

@_rule
def rule_cat_litter_scoop(ctx: RuleContext) -> List[SuggestionDraft]:
    if int(ctx.pet_counts.get("cats") or 0) <= 0:
        return []
    return [SuggestionDraft(
        key="cat_litter_scoop", suggested_task_type="routine", suggested_impact="optional",
        title_en="Time to scoop the litter box",
        body_en="A quick scoop today keeps things fresh for you and your cat.",
        category="cleaning",
        icon="paw-outline",
        priority="high",
        context_snapshot={"cats": ctx.pet_counts.get("cats")},
        scheduling_hint={"frequency": "daily", "interval": 1},
        cooldown_days=2,
        dismiss_cooldown_days=3,
        # BLOCCO C (June 2026): NO dedup with `pet_cat_litter_full_maintenance`.
        # The scoop suggestion and the full-maintenance task are distinct
        # concepts (routine reminder vs periodic complete overhaul) and
        # must coexist. The legacy `pet.clean_litter_box` dedup key has
        # been removed because that preset no longer exists.
        task_dedup_keys=[],
    )]


# ---- APPLIANCE routines (NOT maintenance) ---------------------------------

@_rule
def rule_dishwasher_salt_check(ctx: RuleContext) -> List[SuggestionDraft]:
    dws = _appliances_by_cat(ctx, "dishwasher")
    if not dws:
        return []
    dw = dws[0]
    return [SuggestionDraft(
        key="dishwasher_salt_check", suggested_task_type="maintenance", suggested_impact="optional",
        title_en="Check your dishwasher salt level",
        body_en="Refill the salt if the indicator light is on.",
        category="maintenance",
        icon="cog-outline",
        priority="low",
        appliance_id=dw.get("id"),
        room_id=dw.get("room_id"),
        context_snapshot={"appliance": "dishwasher"},
        scheduling_hint={"frequency": "monthly", "interval": 1},
        cooldown_days=30,
        dismiss_cooldown_days=45,
        task_dedup_keys=["maintenance.dishwasher_salt_check"],
    )]


@_rule
def rule_dishwasher_rinse_aid_check(ctx: RuleContext) -> List[SuggestionDraft]:
    dws = _appliances_by_cat(ctx, "dishwasher")
    if not dws:
        return []
    dw = dws[0]
    return [SuggestionDraft(
        key="dishwasher_rinse_aid_check", suggested_task_type="maintenance", suggested_impact="optional",
        title_en="Top up the rinse aid",
        body_en="Rinse aid helps dishes dry spot-free — check the reservoir this week.",
        category="maintenance",
        icon="cog-outline",
        priority="low",
        appliance_id=dw.get("id"),
        room_id=dw.get("room_id"),
        context_snapshot={"appliance": "dishwasher"},
        scheduling_hint={"frequency": "monthly", "interval": 1},
        cooldown_days=30,
        dismiss_cooldown_days=45,
        task_dedup_keys=["maintenance.dishwasher_rinse_aid_check"],
    )]


@_rule
def rule_robot_water_tank(ctx: RuleContext) -> List[SuggestionDraft]:
    robots = _appliances_by_cat(ctx, "robot_vacuum")
    if not robots:
        return []
    r = robots[0]
    # Only if it has mop capability (heuristic: model name contains "mop"
    # or user tagged it — we stay conservative and always show it for now,
    # BLOCCO C will refine).
    return [SuggestionDraft(
        key="robot_water_tank_check", suggested_task_type="maintenance", suggested_impact="optional",
        title_en="Refill your robot's water tank",
        body_en="A refill keeps the mopping cycle running clean.",
        category="maintenance",
        icon="cog-outline",
        priority="low",
        appliance_id=r.get("id"),
        room_id=r.get("room_id"),
        context_snapshot={"appliance": "robot_vacuum"},
        scheduling_hint={"frequency": "weekly", "interval": 1},
        cooldown_days=5,
        dismiss_cooldown_days=10,
        task_dedup_keys=["maintenance.robot_water_tank"],
    )]


# ---- SEASONAL --------------------------------------------------------------

@_rule
def rule_ac_pre_summer(ctx: RuleContext) -> List[SuggestionDraft]:
    """Spring: prepare the AC for the heat."""
    if ctx.season != "spring":
        return []
    if ctx.now.month < 4:  # April–May window
        return []
    acs = _appliances_by_cat(ctx, "ac")
    if not acs:
        return []
    ac = acs[0]
    return [SuggestionDraft(
        key="ac_pre_summer_check", suggested_task_type="maintenance", suggested_impact="core",
        title_en="Prep your air conditioner for summer",
        body_en="A quick filter clean and a test cycle now save trouble in July.",
        category="seasonal",
        icon="snow-outline",
        priority="medium",
        appliance_id=ac.get("id"),
        room_id=ac.get("room_id"),
        context_snapshot={"season": "spring"},
        scheduling_hint={"frequency": "yearly", "interval": 1},
        cooldown_days=180,
        dismiss_cooldown_days=180,
        task_dedup_keys=["maintenance.ac_seasonal_check"],
    )]


@_rule
def rule_heating_pre_winter(ctx: RuleContext) -> List[SuggestionDraft]:
    if ctx.season != "fall":
        return []
    if ctx.now.month < 9:
        return []
    # BLOCCO B FIX #A (June 2026): fire only if HomeTPM has a reliable
    # signal that the user actually owns a heating system. We look for
    # any of: boiler / fireplace / wood_stove appliances. No inference
    # from geography or season alone. If no signal exists, we silently
    # skip — better than nudging a nonsensical maintenance.
    heating_cats = {"boiler", "fireplace", "wood_stove"}
    heating_appliances = [a for a in ctx.appliances if a.get("category_key") in heating_cats]
    if not heating_appliances:
        return []
    # Attach the suggestion to the primary heat source when available, but
    # mark it as HOUSE-scoped so 2+ heating appliances (boiler + fireplace,
    # two boilers, ...) never yield two "Check your heating" cards. The
    # `primary` metadata is preserved in `context_snapshot` for the UI.
    primary = heating_appliances[0]
    # B7 Consumer 6 — specialise the body for the user's declared heating
    # distribution system. `heating_type` answers describe EMISSION only
    # (radiators, underfloor, fan_coil, air_only, other, unknown). The
    # GENERATOR is still tracked via appliance category — never conflate
    # the two. If no answer or an unsupported value, fall back to the
    # generic body (`body` without variant).
    heating_type_val = (ctx.household_context_answered or {}).get("heating_type")
    allowed_variants = {"radiators", "underfloor", "fan_coil", "air_only"}
    variant = heating_type_val if heating_type_val in allowed_variants else None
    return [SuggestionDraft(
        key="heating_pre_winter_check", suggested_task_type="maintenance", suggested_impact="core",
        title_en="Check your heating before it gets cold",
        body_en="Test each radiator, bleed if needed, and confirm the boiler is due for service.",
        category="seasonal",
        icon="flame-outline",
        priority="medium",
        # scope="house" → identity = (home_id, key) → guaranteed unique
        # regardless of appliance_id / room_id.
        appliance_id=None,
        room_id=None,
        scope="house",
        context_snapshot={
            "season": "fall",
            "heat_source": primary.get("category_key"),
            "primary_appliance_id": primary.get("id"),
            "primary_room_id": primary.get("room_id"),
            # B7 — the UI reads this to pick a specialised i18n body variant.
            # Omitted when the user hasn't answered → generic body applies.
            "heating_variant": variant,
        },
        scheduling_hint={"frequency": "yearly", "interval": 1},
        cooldown_days=180,
        dismiss_cooldown_days=180,
        task_dedup_keys=["maintenance.heating_seasonal_check"],
    )]


@_rule
def rule_terrace_furniture(ctx: RuleContext) -> List[SuggestionDraft]:
    if ctx.season not in ("spring", "summer"):
        return []
    if "outdoor" not in ctx.features and "terrace" not in ctx.features and "garden" not in ctx.features:
        # Also allow if there's a room of terrace/balcony type
        outdoor_rooms = [r for r in ctx.rooms if r.get("room_key") in ("terrace", "balcony", "garden")]
        if not outdoor_rooms:
            return []
    # B7 Consumer 2 — safety-net silence gate. Only honoured when the
    # structured home model has NO contradicting evidence (no outdoor
    # feature/room/appliance). The user's declaration never silently
    # overrides evidence; it only reinforces an already-empty signal.
    if _b7_outdoor_denied(ctx):
        return []
    return [SuggestionDraft(
        key="terrace_furniture_clean", suggested_task_type="routine", suggested_impact="optional",
        title_en="Give your outdoor furniture a refresh",
        body_en="Wipe down and check cushions for the sunny days ahead.",
        category="seasonal",
        icon="sunny-outline",
        priority="low",
        scope="house",
        context_snapshot={"season": ctx.season},
        scheduling_hint={"frequency": "monthly", "interval": 2},
        cooldown_days=45,
        dismiss_cooldown_days=60,
        task_dedup_keys=["cleaning.terrace_furniture_clean"],
    )]


@_rule
def rule_bbq_clean(ctx: RuleContext) -> List[SuggestionDraft]:
    if ctx.season != "summer":
        return []
    if "barbecue" not in ctx.features:
        return []
    # B7 Consumer 2 — honour the outdoor_spaces=none silence gate (only
    # when no contradicting structured evidence exists).
    if _b7_outdoor_denied(ctx):
        return []
    return [SuggestionDraft(
        key="bbq_clean", suggested_task_type="routine", suggested_impact="optional",
        title_en="Deep-clean the barbecue",
        body_en="A clean grill cooks better and lasts longer — takes about 20 minutes.",
        category="seasonal",
        icon="flame-outline",
        priority="low",
        scope="house",
        context_snapshot={"season": "summer"},
        scheduling_hint={"frequency": "monthly", "interval": 1},
        cooldown_days=21,
        dismiss_cooldown_days=30,
        task_dedup_keys=["cleaning.bbq_clean"],
    )]


@_rule
def rule_pool_water_test(ctx: RuleContext) -> List[SuggestionDraft]:
    if ctx.season != "summer":
        return []
    if "pool" not in ctx.features:
        return []
    # B7 Consumer 2 — honour outdoor_spaces=none silence gate. A pool is
    # inherently outdoor; if the user declared no outdoor spaces AND no
    # structured evidence contradicts them, respect the declaration.
    if _b7_outdoor_denied(ctx):
        return []
    return [SuggestionDraft(
        key="pool_water_test", suggested_task_type="inspection", suggested_impact="core",
        title_en="Test your pool water",
        body_en="Check pH and chlorine — quick strips give you a clear picture.",
        category="seasonal",
        icon="water-outline",
        priority="medium",
        scope="house",
        context_snapshot={"season": "summer"},
        scheduling_hint={"frequency": "weekly", "interval": 1},
        cooldown_days=7,
        dismiss_cooldown_days=10,
        task_dedup_keys=["maintenance.pool_water_test"],
    )]


# ---- HEALTH / WEATHER ------------------------------------------------------

@_rule
def rule_bad_air_indoor(ctx: RuleContext) -> List[SuggestionDraft]:
    if not _weather_bad_air(ctx.weather):
        return []
    return [SuggestionDraft(
        key="aqi_stay_indoors", suggested_task_type="routine", suggested_impact="optional",
        title_en="Air quality is poor today",
        body_en="Consider keeping windows closed and running the air purifier if you have one.",
        category="health",
        icon="warning-outline",
        priority="high",
        scope="house",
        context_snapshot={
            "aqi_us": ctx.weather.get("aqi_us") if ctx.weather else None,
            "aqi_eu": ctx.weather.get("aqi_eu") if ctx.weather else None,
            "pm2_5": ctx.weather.get("pm2_5") if ctx.weather else None,
        },
        scheduling_hint=None,
        schedulable=False,   # Ephemeral safety nudge; never becomes a Task.
        cooldown_days=1,
        dismiss_cooldown_days=2,
        task_dedup_keys=[],
    )]


# ---------------------------------------------------------------------------
# HomeTPM 1.1 (Oct 2026) — Robot routine Suggestions.
# These are proposed USAGE routines (not maintenance) for owners of a robot
# vacuum / mop. They surface right after onboarding when the plan would
# otherwise look empty, and let the user decide whether to actually convert
# them into recurring Tasks.
#
# Frequency logic (deterministic, 0 AI calls):
#   - Base cadence: 7 days (weekly) for vacuum, 14 days for mop
#   - Boost if household has young children (0-3 or 4-10) → vacuum every 4d
#   - Boost if household has >=2 pets or has_young_children → mop every 7d
#   - Dampen if daily_pace="minimum" → vacuum every 10d, mop every 21d
# All proposed as `task_type=routine, impact=optional` so Health Score is
# never impacted by a user who prefers a lower cleaning rhythm.
# ---------------------------------------------------------------------------

def _household_has_young_children(ctx: RuleContext) -> bool:
    bands = ctx.children_age_bands or []
    return bool((ctx.children_count or 0) > 0 and any(b in ("0-3", "4-10") for b in bands))


def _pet_count(ctx: RuleContext) -> int:
    return int(ctx.pet_counts.get("cats", 0) or 0) + int(ctx.pet_counts.get("dogs", 0) or 0)


@_rule
def rule_robot_vacuum_routine(ctx: RuleContext) -> List[SuggestionDraft]:
    """Propose a weekly (or more frequent) vacuum routine when a robot is present."""
    if ctx.robot_type not in ("vacuum", "vacuum_mop"):
        return []
    # Decide cadence deterministically.
    if ctx.daily_pace == "minimum":
        every_days = 10
    elif _household_has_young_children(ctx) or _pet_count(ctx) >= 2:
        every_days = 4
    else:
        every_days = 7
    return [SuggestionDraft(
        key="robot_vacuum_routine",
        title_en="Set up a robot vacuuming routine",
        body_en=f"With your home context, running the robot every {every_days} days keeps floors clean effortlessly.",
        category="cleaning",
        icon="refresh-outline",
        priority="medium",
        scope="house",
        scheduling_hint={"type": "every", "n": every_days, "unit": "day"},
        schedulable=True,
        suggested_task_type="routine",
        suggested_impact="optional",
        cooldown_days=30,
        dismiss_cooldown_days=60,
        task_dedup_keys=["robot_vacuum_routine"],
        context_snapshot={
            "robot_type": ctx.robot_type,
            "every_days": every_days,
            "has_young_children": _household_has_young_children(ctx),
            "pets": _pet_count(ctx),
            "daily_pace": ctx.daily_pace,
        },
    )]


@_rule
def rule_robot_mop_routine(ctx: RuleContext) -> List[SuggestionDraft]:
    """Propose a mop routine when the user owns a combo vacuum+mop robot."""
    if ctx.robot_type != "vacuum_mop":
        return []
    if ctx.daily_pace == "minimum":
        every_days = 21
    elif _household_has_young_children(ctx) or _pet_count(ctx) >= 2:
        every_days = 7
    else:
        every_days = 14
    return [SuggestionDraft(
        key="robot_mop_routine",
        title_en="Set up a robot mopping routine",
        body_en=f"A mop pass every {every_days} days keeps hard floors shining.",
        category="cleaning",
        icon="water-outline",
        priority="medium",
        scope="house",
        scheduling_hint={"type": "every", "n": every_days, "unit": "day"},
        schedulable=True,
        suggested_task_type="routine",
        suggested_impact="optional",
        cooldown_days=30,
        dismiss_cooldown_days=60,
        task_dedup_keys=["robot_mop_routine"],
        context_snapshot={
            "robot_type": ctx.robot_type,
            "every_days": every_days,
            "has_young_children": _household_has_young_children(ctx),
            "pets": _pet_count(ctx),
        },
    )]


# ---------------------------------------------------------------------------
# Engine entry point
# ---------------------------------------------------------------------------

def run_engine(ctx: RuleContext) -> List[SuggestionDraft]:
    """Evaluate every registered rule against the context and return the
    combined list of drafts.

    Rules are pure functions — no I/O, no LLM. Failures in a single rule
    are swallowed so a bug in one rule cannot break the entire refresh.
    """
    drafts: List[SuggestionDraft] = []
    for rule in _RULES:
        try:
            out = rule(ctx) or []
        except Exception:
            # We intentionally silence per-rule exceptions in production;
            # the caller can add structured logging around this list.
            out = []
        drafts.extend(out)
    return drafts


def rule_count() -> int:
    return len(_RULES)


def rule_keys() -> List[str]:
    """Return the list of rule function names — useful for tests."""
    return [r.__name__ for r in _RULES]

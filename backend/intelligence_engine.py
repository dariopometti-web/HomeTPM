"""
HomeTPM 1.1 — Home Intelligence engine (Phase 2, Oct 2026).

Deterministic-first architecture:

    HOME SIGNALS
         │
         ▼
    DETERMINISTIC CANDIDATES  (zero-cost rules below)
         │
         ▼
    CHANGE DETECTION  (home_fingerprint; no-change → return cached insights)
         │
         ▼
    AI REASONING (optional, Premium-only, capped)
         │
         ▼
    STRUCTURED INSIGHT  (validated JSON schema, safely discarded if invalid)
         │
         ▼
    PERSIST (home_insights collection, dedup via partial unique index)

Guardrails (centralised, server-side configurable):

    MAX_AI_INSIGHTS_PER_HOME_PER_DAY = 1
    MIN_HOURS_BETWEEN_AI_EVALUATIONS = 20
    MAX_CANDIDATES_PER_AI_CALL = 5

These are CAPS. If the home fingerprint hasn't changed since the last
evaluation, ZERO AI calls are made regardless of elapsed time.

Insight model is intentionally small and backward-compatible: adding
fields to this module does not require any migration. The partial unique
index on `(home_id, type, appliance_id, reason_code, state in {active,
snoozed})` prevents duplicates even under concurrent evaluation.

Tenant isolation: every function in this module takes `home_id` and
`user_id` and NEVER crosses them. Rules receive a minimal context — no
PII, no email, no raw lat/lon beyond the season/weather bucket.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Literal, Optional, Set, Tuple

import household_context as _hc  # B7 Progressive Home Knowledge

# ---------------------------------------------------------------------------
# Configuration — SERVER-SIDE CENTRALISED CAPS
# ---------------------------------------------------------------------------
# All AI-budget guardrails live here so they can be adjusted operationally
# without touching call sites. Values are HARD caps enforced in the engine
# entry point. "1/day" is a ceiling, not a frequency: with a stable
# fingerprint the engine makes ZERO AI calls regardless of elapsed time.
INTELLIGENCE_CONFIG: Dict[str, Any] = {
    "enabled": True,                              # kill switch
    "max_ai_insights_per_home_per_day": 1,
    "min_hours_between_ai_evaluations": 20,
    "max_candidates_per_ai_call": 5,
    "max_active_insights_per_home": 12,           # hard cap to keep UI readable
    "insight_default_cooldown_days": 14,
    "insight_dismissed_cooldown_days": 60,
    # Welcome insight — one-shot within the first N days after home creation.
    "welcome_window_days": 7,
    # Fingerprint version — bump to force re-eval on deploy when logic
    # that reads the fingerprinted signals changes semantically.
    "fingerprint_version": "v2",
}


# ---------------------------------------------------------------------------
# Enums + data classes
# ---------------------------------------------------------------------------
InsightType = Literal[
    "maintenance_question",     # "Have you cleaned the AC filters?"
    "missing_information",      # "I don't know the brand of your washer"
    "seasonal_preparation",     # "Summer starts — AC maintenance window opens"
    "schedule_suggestion",      # "Postponed 3 times — propose a different cadence"
    "frequency_review",         # "You often clean X — want to schedule it as routine?"
    "appliance_enrichment",     # "Add brand/model via AI Vision"
    "home_observation",         # Generic AI-generated observation (Premium only)
]
InsightPriority = Literal["low", "medium", "high"]
InsightState = Literal["active", "answered", "dismissed", "snoozed", "expired"]
InsightSource = Literal["rule", "ai"]


@dataclass
class InsightDraft:
    """A deterministic candidate OR an AI-produced insight before persistence.

    Dedup identity is `(home_id, type, appliance_id, reason_code)` — same
    identity + state in {active, snoozed} → refresh, not duplicate.

    `ai_eligible` controls whether this candidate (or the context around it)
    is a good reason to call the AI. Default is False: a deterministic
    candidate alone must NOT justify an AI call. The AI should only be
    invoked when at least one `ai_eligible=True` candidate exists OR when
    the engine has detected a correlational "AI opportunity" in the home
    context (see `has_ai_opportunity`).

    Rule of thumb:
      - Fully-resolvable, single-signal observations → ai_eligible=False
        (e.g. missing brand, welcome, postpone count, single-signal AQI).
      - Multi-signal, context-rich observations that benefit from
        correlation → ai_eligible=True (e.g. seasonal preparation across
        multiple appliances, humid+season+appliance stacking).
    """
    type: str
    reason_code: str
    priority: InsightPriority = "medium"
    title_key: str = ""                           # i18n key for the headline
    body_key: str = ""                            # i18n key for the body
    body_vars: Dict[str, Any] = field(default_factory=dict)
    source: InsightSource = "rule"
    room_id: Optional[str] = None
    appliance_id: Optional[str] = None
    task_id: Optional[str] = None
    suggestion_id: Optional[str] = None
    recommended_action: Optional[Dict[str, Any]] = None
    context_snapshot: Optional[Dict[str, Any]] = None
    cooldown_days: int = 14
    expires_days: Optional[int] = None            # None → no expiry
    # Phase 3.1 (Nov 2026) — AI eligibility classification.
    # False = this draft is fully-resolvable deterministically, so it must
    # NOT by itself justify an AI call. See `has_ai_opportunity` for the
    # context-level signal.
    ai_eligible: bool = False


@dataclass
class InsightContext:
    """Minimal snapshot handed to rules — zero PII, no cross-tenant data."""
    now: datetime
    home_id: str
    user_id: str
    is_premium: bool
    season: str                                   # winter / spring / summer / autumn
    weather_bucket: str                           # mild / hot / cold / humid / aqi_bad / unknown
    appliances: List[Dict[str, Any]]              # id, category_key, brand?, model?, room_id?
    rooms: List[Dict[str, Any]]
    tasks: List[Dict[str, Any]]                   # includes next_due, postpone_count
    recent_answered_insights: List[Dict[str, Any]]
    adults_count: Optional[int] = None
    children_count: Optional[int] = None
    children_age_bands: List[str] = field(default_factory=list)
    pets_count: int = 0
    daily_pace: str = "steady"
    # Phase 3 — needed for one-shot welcome + relevance checks.
    home_created_at: Optional[datetime] = None
    recent_dismissed_identities: Set[str] = field(default_factory=set)
    robot_type: Optional[str] = None
    home_features: List[str] = field(default_factory=list)
    # B7 Progressive Home Knowledge (Jun 2026). The rows_by_key dict carries
    # the current household_context snapshot (one row per field_key); the
    # resolver uses it at rank 7 to decide whether to ask something. Rules
    # downstream read only values whose state == "answered".
    household_context_rows: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    last_progressive_asked_at: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Deterministic rules registry
# ---------------------------------------------------------------------------
_INSIGHT_RULES: List[Callable[[InsightContext], List[InsightDraft]]] = []


def _insight_rule(fn):
    _INSIGHT_RULES.append(fn)
    return fn


# ---- Rules ----------------------------------------------------------------

@_insight_rule
def rule_appliance_missing_brand(ctx: InsightContext) -> List[InsightDraft]:
    """Progressive knowledge — offer to enrich appliances that are still generic.

    One insight per home (not per appliance) to avoid noise. The copy picks
    the appliance with the oldest `created_at` to encourage completing the
    oldest unknowns first.
    """
    missing = [a for a in ctx.appliances if not (a.get("brand") or "").strip()]
    if not missing:
        return []
    # Sort by created_at (string ISO or datetime, missing → oldest)
    missing.sort(key=lambda a: a.get("created_at") or "")
    target = missing[0]
    # Oct 2026 — localisation hygiene (user-reported release blocker):
    # NEVER expose a raw category key (e.g. "ac", "washer") in a
    # user-visible string. The appliance's user-provided `name` is the
    # strongest signal; failing that, we build a localised phrase from
    # a small mapping keyed by the system locale. The frontend still
    # consumes `{{category}}` in the body template, so this value MUST
    # already be a natural-language word before it leaves the backend.
    appl_name = (target.get("name") or "").strip()
    cat_key = target.get("category_key") or ""
    # Minimal IT/EN mapping for the top appliance categories. Anything
    # unmapped falls back to the generic word ("elettrodomestico" / "appliance")
    # so we never render the raw internal id.
    _CATEGORY_LABELS = {
        "it": {
            # HARDENING PASS 2 (Jun 2026) — expanded coverage so NO raw
            # category key ever leaks into Italian UI. One entry per
            # appliance category present in MAINTENANCE_SUGGESTIONS +
            # every category used by the frontend `appliance.categories.*`
            # i18n table.
            "ac": "del tuo climatizzatore",
            "washer": "della tua lavatrice",
            "dryer": "della tua asciugatrice",
            "fridge": "del tuo frigorifero",
            "freezer": "del tuo congelatore",
            "oven": "del tuo forno",
            "dishwasher": "della tua lavastoviglie",
            "coffee": "della tua macchina del caffè",
            "coffee_machine": "della tua macchina del caffè",
            "robot_vacuum": "del tuo robot aspirapolvere",
            "robot_mop": "del tuo robot lavapavimenti",
            "tv": "del tuo televisore",
            "boiler": "della tua caldaia",
            "hood": "della tua cappa",
            "range_hood": "della tua cappa",
            "microwave": "del tuo microonde",
            "kettle": "del tuo bollitore",
            "steam_iron": "del tuo ferro da stiro",
            "vacuum_cleaner": "del tuo aspirapolvere",
            "vacuum": "del tuo aspirapolvere",
            "air_purifier": "del tuo purificatore d'aria",
            "humidifier": "del tuo umidificatore",
            "dehumidifier": "del tuo deumidificatore",
            "heat_pump": "della tua pompa di calore",
            "water_softener": "del tuo addolcitore",
            "photovoltaic": "del tuo impianto fotovoltaico",
            "lawn_mower": "del tuo tagliaerba",
            "hedge_trimmer": "del tuo tagliasiepi",
            "water_heater": "del tuo scaldabagno",
            "solar_water_heater": "del tuo scaldabagno solare",
            "fan": "del tuo ventilatore",
            "heater": "del tuo riscaldamento",
            "cooktop": "del tuo piano cottura",
            "induction_hob": "del tuo piano a induzione",
            "wine_cellar": "della tua cantinetta vino",
            "toaster": "del tuo tostapane",
            "blender": "del tuo frullatore",
            "window_bot": "del tuo pulisci-vetri",
            "sound_system": "del tuo impianto audio",
            "gaming_console": "della tua console",
            "smart_speaker": "del tuo smart speaker",
            "router": "del tuo router",
            "security_camera": "della tua videocamera",
            "alarm_system": "del tuo antifurto",
            "doorbell": "del tuo campanello smart",
            "smart_lock": "della tua serratura smart",
            "thermostat": "del tuo termostato",
            "electric_bike": "della tua bici elettrica",
            "e_scooter": "del tuo monopattino",
            "pressure_washer": "della tua idropulitrice",
            "irrigation": "del tuo impianto di irrigazione",
            "pool_pump": "della tua pompa piscina",
            "barbecue": "del tuo barbecue",
            "fireplace": "del tuo camino",
            "wood_stove": "della tua stufa a legna",
            "other": "del tuo dispositivo",
        },
        "en": {
            "ac": "your air conditioner",
            "washer": "your washing machine",
            "dryer": "your dryer",
            "fridge": "your fridge",
            "freezer": "your freezer",
            "oven": "your oven",
            "dishwasher": "your dishwasher",
            "coffee": "your coffee machine",
            "coffee_machine": "your coffee machine",
            "robot_vacuum": "your robot vacuum",
            "robot_mop": "your robot mop",
            "tv": "your TV",
            "boiler": "your boiler",
            "hood": "your range hood",
            "range_hood": "your range hood",
            "microwave": "your microwave",
            "kettle": "your kettle",
            "steam_iron": "your steam iron",
            "vacuum_cleaner": "your vacuum",
            "vacuum": "your vacuum",
            "air_purifier": "your air purifier",
            "humidifier": "your humidifier",
            "dehumidifier": "your dehumidifier",
            "heat_pump": "your heat pump",
            "water_softener": "your water softener",
            "photovoltaic": "your solar system",
            "lawn_mower": "your lawn mower",
            "hedge_trimmer": "your hedge trimmer",
            "water_heater": "your water heater",
            "solar_water_heater": "your solar water heater",
            "fan": "your fan",
            "heater": "your heater",
            "cooktop": "your cooktop",
            "induction_hob": "your induction hob",
            "wine_cellar": "your wine cellar",
            "toaster": "your toaster",
            "blender": "your blender",
            "window_bot": "your window-cleaning robot",
            "sound_system": "your sound system",
            "gaming_console": "your gaming console",
            "smart_speaker": "your smart speaker",
            "router": "your router",
            "security_camera": "your security camera",
            "alarm_system": "your alarm system",
            "doorbell": "your smart doorbell",
            "smart_lock": "your smart lock",
            "thermostat": "your thermostat",
            "electric_bike": "your electric bike",
            "e_scooter": "your e-scooter",
            "pressure_washer": "your pressure washer",
            "irrigation": "your irrigation system",
            "pool_pump": "your pool pump",
            "barbecue": "your barbecue",
            "fireplace": "your fireplace",
            "wood_stove": "your wood stove",
            "other": "your appliance",
        },
    }
    # Detect locale from household preferences; default IT (primary market).
    locale = "it"
    try:
        lang = (ctx.preferences or {}).get("language") or (ctx.preferences or {}).get("locale") or "it"
        locale = "en" if str(lang).lower().startswith("en") else "it"
    except Exception:
        pass
    # HARDENING PASS 3 (Jun 2026) — A2 + A3 structural fix.
    # Previously `category_label` was pre-composed as "del tuo climatizzatore"
    # and interpolated inside an i18n template that already added "di",
    # producing broken Italian ("di del tuo climatizzatore"). Worse, when
    # the DB-stored `body_vars.category` was stale from an earlier release
    # the user saw the raw category key ("di ac").
    #
    # The structural fix is to STOP interpolating a pre-composed phrase.
    # Instead we build a grammatically complete sentence here, using
    # proper Italian preposition-agreement (`sul`/`sulla`/`sull'`) when
    # we have a canonical category label, and plain `su "<name>"` when
    # the user named the appliance. The template becomes a dumb
    # "{{headline}}" slot, so the UI cannot leak raw keys or produce
    # broken grammar — ever.
    _CATEGORY_PHRASE_IT = {
        # value = bare noun with its correct Italian article; the
        # headline builder picks the proper preposition at render time.
        "ac": ("il", "climatizzatore"),
        "washer": ("la", "lavatrice"),
        "dryer": ("l'", "asciugatrice"),
        "fridge": ("il", "frigorifero"),
        "freezer": ("il", "congelatore"),
        "oven": ("il", "forno"),
        "dishwasher": ("la", "lavastoviglie"),
        "coffee": ("la", "macchina del caffè"),
        "coffee_machine": ("la", "macchina del caffè"),
        "robot_vacuum": ("il", "robot aspirapolvere"),
        "robot_mop": ("il", "robot lavapavimenti"),
        "tv": ("il", "televisore"),
        "boiler": ("la", "caldaia"),
        "hood": ("la", "cappa"),
        "range_hood": ("la", "cappa"),
        "microwave": ("il", "microonde"),
        "kettle": ("il", "bollitore"),
        "steam_iron": ("il", "ferro da stiro"),
        "vacuum_cleaner": ("l'", "aspirapolvere"),
        "vacuum": ("l'", "aspirapolvere"),
        "air_purifier": ("il", "purificatore d'aria"),
        "humidifier": ("l'", "umidificatore"),
        "dehumidifier": ("il", "deumidificatore"),
        "heat_pump": ("la", "pompa di calore"),
        "water_softener": ("l'", "addolcitore"),
        "photovoltaic": ("l'", "impianto fotovoltaico"),
        "lawn_mower": ("il", "tagliaerba"),
        "hedge_trimmer": ("il", "tagliasiepi"),
        "water_heater": ("lo", "scaldabagno"),
        "solar_water_heater": ("lo", "scaldabagno solare"),
        "fan": ("il", "ventilatore"),
        "heater": ("il", "riscaldamento"),
        "cooktop": ("il", "piano cottura"),
        "induction_hob": ("il", "piano a induzione"),
        "wine_cellar": ("la", "cantinetta vino"),
        "toaster": ("il", "tostapane"),
        "blender": ("il", "frullatore"),
        "window_bot": ("il", "pulisci-vetri"),
        "sound_system": ("l'", "impianto audio"),
        "gaming_console": ("la", "console"),
        "smart_speaker": ("lo", "smart speaker"),
        "router": ("il", "router"),
        "security_camera": ("la", "videocamera"),
        "alarm_system": ("l'", "antifurto"),
        "doorbell": ("il", "campanello smart"),
        "smart_lock": ("la", "serratura smart"),
        "thermostat": ("il", "termostato"),
        "electric_bike": ("la", "bici elettrica"),
        "e_scooter": ("il", "monopattino"),
        "pressure_washer": ("l'", "idropulitrice"),
        "irrigation": ("l'", "impianto di irrigazione"),
        "pool_pump": ("la", "pompa piscina"),
        "barbecue": ("il", "barbecue"),
        "fireplace": ("il", "camino"),
        "wood_stove": ("la", "stufa a legna"),
        "other": ("il", "dispositivo"),
    }

    def _it_about(article: str, noun: str) -> str:
        # Italian preposition `su` + article → sul / sullo / sulla / sull'
        mapping = {
            "il": f"sul {noun}",
            "lo": f"sullo {noun}",
            "la": f"sulla {noun}",
            "l'": f"sull'{noun}",
            "i": f"sui {noun}",
            "gli": f"sugli {noun}",
            "le": f"sulle {noun}",
        }
        return mapping.get(article, f"su {noun}")

    # REGRESSION FIX (Jun 2026, P1-B) — "Mi manca qualche informazione sul tuo
    # condizionatore." (NOT "su '…'", NOT "su condizionatore"). The possessive
    # "tuo/tua" is what makes the sentence natural in Italian. We derive the
    # grammatical gender from the article so we never produce *"sullo tuo" /
    # *"sulla tuo" / etc. The `l'` prefix is ambiguous for gender in Italian
    # so we enumerate the known-feminine nouns explicitly (keeps the current
    # _CATEGORY_PHRASE_IT shape untouched).
    _IT_FEM_L_APOSTROPHE_NOUNS = {"idropulitrice"}

    def _it_about_your(article: str, noun: str) -> str:
        # Produces "sul tuo <noun>" / "sulla tua <noun>" / "sui tuoi <noun>" /
        # "sulle tue <noun>". For the `l'` case we need the explicit gender.
        if article == "la":
            return f"sulla tua {noun}"
        if article == "le":
            return f"sulle tue {noun}"
        if article in ("i", "gli"):
            return f"sui tuoi {noun}"
        if article == "l'":
            # l' absorbs the article vowel; the gender is encoded only in the
            # noun's membership of _IT_FEM_L_APOSTROPHE_NOUNS.
            if noun in _IT_FEM_L_APOSTROPHE_NOUNS:
                return f"sulla tua {noun}"
            return f"sul tuo {noun}"
        # il, lo, or fallback — Italian uses "sul tuo" for both masculine
        # singular variants when combined with the possessive adjective.
        return f"sul tuo {noun}"

    # Resolve room name once (used in the headline for extra context).
    room_name = ""
    try:
        if target.get("room_id"):
            for r in (ctx.rooms or []):
                if r.get("id") == target.get("room_id"):
                    room_name = (r.get("name") or "").strip()
                    break
    except Exception:
        pass

    # Build grammatically complete sentences (never a template concatenation).
    if locale == "it":
        # REGRESSION FIX (Jun 2026, P1-B) — the previous build composed
        # 'Mi manca qualche informazione su "<nome>".' which on real
        # devices rendered as "Mi manca qualche informazione su
        # 'climatizzatore'." when the user named the appliance identically
        # to its category (very common). Required phrasing is possessive +
        # noun, with no quotation marks around a generic word:
        #     "Mi manca qualche informazione sul tuo condizionatore."
        # We detect "generic" names by checking whether the trimmed,
        # lowercased name matches the Italian category noun exactly, and
        # we then fall through to the category-based sentence. Only for a
        # genuinely-specific user name (e.g. "Condizionatore salotto") we
        # keep the user-facing wording — but still without quotes and
        # using the possessive form.
        cat_phrase = _CATEGORY_PHRASE_IT.get(cat_key)
        cat_noun_norm = (cat_phrase[1].strip().lower() if cat_phrase else "")
        name_norm = (appl_name or "").strip().lower()
        # REGRESSION FIX (Jun 2026, P1-B) — treat the following shapes as
        # "generic" (and therefore substitute them with the proper category
        # phrase) so they can NEVER reach the UI:
        #     - name_norm == category noun  ("climatizzatore")
        #     - name_norm == internal slug  ("ac")
        #     - name_norm == slug + trailing digit  ("ac 1", "washer 2")
        # The last case is what shipped as "Mi manca qualche informazione
        # su 'ac 1'." on real devices (legacy auto-generated appliance
        # names of the form "<slug> <index>").
        import re as _re
        slug_norm = (cat_key or "").strip().lower()
        name_is_generic = bool(name_norm) and (
            name_norm == cat_noun_norm
            or name_norm == slug_norm
            or bool(slug_norm and _re.match(rf"^{_re.escape(slug_norm)}\s+\d+$", name_norm))
            or bool(cat_noun_norm and _re.match(rf"^{_re.escape(cat_noun_norm)}\s+\d+$", name_norm))
        )

        if appl_name and not name_is_generic and cat_phrase:
            # User gave a specific name — use it naturally with the right
            # possessive, no quotes. We take the article from the category
            # (same noun class as a reasonable default).
            about_you = _it_about_your(cat_phrase[0], appl_name)
            if room_name:
                headline = f"Mi manca qualche informazione {about_you} in {room_name}."
            else:
                headline = f"Mi manca qualche informazione {about_you}."
        elif cat_phrase:
            art, noun = cat_phrase
            about_you = _it_about_your(art, noun)
            if room_name:
                headline = f"Mi manca qualche informazione {about_you} in {room_name}."
            else:
                headline = f"Mi manca qualche informazione {about_you}."
        else:
            # Unknown category — fall back to a neutral but complete sentence.
            headline = "Mi manca qualche informazione sul tuo dispositivo."
        sub = "Fotografa l'etichetta e posso riconoscere marca e modello."
    else:  # EN
        # REGRESSION FIX (Jun 2026, P1-B) — mirror the Italian fix: no
        # quotation marks around a name that is identical to the category
        # label (which happens when the user accepts the default appliance
        # name). Natural EN phrasing is "I'm missing some info about your
        # <noun>" — no quotes.
        en_label_full = _CATEGORY_LABELS["en"].get(cat_key, "your appliance")
        en_noun = en_label_full[len("your "):] if en_label_full.startswith("your ") else en_label_full
        name_norm_en = (appl_name or "").strip().lower()
        slug_norm_en = (cat_key or "").strip().lower()
        en_noun_norm = en_noun.strip().lower()
        # Same "generic shape" detection as the IT branch — see comment above.
        import re as _re_en
        name_is_generic_en = bool(name_norm_en) and (
            name_norm_en == en_noun_norm
            or name_norm_en == slug_norm_en
            or bool(slug_norm_en and _re_en.match(rf"^{_re_en.escape(slug_norm_en)}\s+\d+$", name_norm_en))
            or bool(en_noun_norm and _re_en.match(rf"^{_re_en.escape(en_noun_norm)}\s+\d+$", name_norm_en))
        )

        if appl_name and not name_is_generic_en:
            if room_name:
                headline = f"I'm missing some info about your {appl_name} in {room_name}."
            else:
                headline = f"I'm missing some info about your {appl_name}."
        else:
            if room_name:
                headline = f"I'm missing some info about your {en_noun} in {room_name}."
            else:
                headline = f"I'm missing some info about your {en_noun}."
        sub = "Snap the label and I can recognise the brand and model."

    # Keep the deprecated `category` field alive for a release so stale UI
    # bundles don't regress. The frontend 1.1.1+ uses `headline`/`sub`.
    cat_map = _CATEGORY_LABELS.get(locale, _CATEGORY_LABELS["it"])
    legacy_category = cat_map.get(cat_key, "del tuo elettrodomestico" if locale == "it" else "your appliance")

    return [InsightDraft(
        type="appliance_enrichment",
        reason_code="appliance_missing_brand",
        priority="low",
        title_key="home_intelligence.insight.appliance_missing_brand.title",
        body_key="home_intelligence.insight.appliance_missing_brand.body",
        body_vars={
            # NEW primary slots — grammatically complete, no template math.
            "headline": headline,
            "sub": sub,
            # Legacy slots (deprecated, retained for backward compat only).
            "category": legacy_category,
            "appliance_name": appl_name,
            "appliance_i18n_key": f"appliance.category.{cat_key}.label" if cat_key else "",
        },
        appliance_id=target.get("id"),
        recommended_action={"type": "ai_vision_enrichment", "appliance_id": target.get("id")},
        context_snapshot={"total_missing": len(missing), "category_key": cat_key, "room_name": room_name},
        cooldown_days=21,
    )]


@_insight_rule
def rule_season_start_ac(ctx: InsightContext) -> List[InsightDraft]:
    """At the beginning of warm season, ask about AC maintenance baseline."""
    if ctx.season not in ("spring", "summer"):
        return []
    acs = [a for a in ctx.appliances if (a.get("category_key") or "") in ("ac", "air_conditioner")]
    if not acs:
        return []
    # Only trigger when we lack a recent maintenance signal: no task_last_completed_at
    # within 180 days for an AC maintenance task.
    cutoff = ctx.now - timedelta(days=180)
    def has_recent_maint(appliance_id: str) -> bool:
        for t in ctx.tasks:
            if t.get("appliance_id") != appliance_id:
                continue
            if (t.get("category_key") or "") not in ("ac_maintenance", "ac_filter"):
                last = t.get("last_completed_at") or t.get("baseline_last_maintenance_at")
                if last and _parse_dt(last) >= cutoff:
                    return True
        return False
    target = next((a for a in acs if not has_recent_maint(a["id"])), None)
    if not target:
        return []
    return [InsightDraft(
        type="maintenance_question",
        reason_code="ac_season_start_no_baseline",
        priority="medium",
        title_key="home_intelligence.insight.ac_season_start.title",
        body_key="home_intelligence.insight.ac_season_start.body",
        appliance_id=target.get("id"),
        recommended_action={
            "type": "ask_user",
            "options": ["yes", "no", "dont_remember", "later"],
        },
        context_snapshot={"season": ctx.season},
        cooldown_days=90,
    )]


@_insight_rule
def rule_task_postponed_often(ctx: InsightContext) -> List[InsightDraft]:
    """When a task is postponed >= 3 times, propose reviewing its frequency."""
    out: List[InsightDraft] = []
    for t in ctx.tasks:
        if int(t.get("postpone_count") or 0) < 3:
            continue
        out.append(InsightDraft(
            type="frequency_review",
            reason_code="task_postponed_often",
            priority="medium",
            title_key="home_intelligence.insight.frequency_review.title",
            body_key="home_intelligence.insight.frequency_review.body",
            body_vars={"task_name": t.get("name", "")},
            task_id=t.get("id"),
            appliance_id=t.get("appliance_id"),
            recommended_action={"type": "propose_frequency_change", "task_id": t.get("id")},
            context_snapshot={"postpone_count": t.get("postpone_count")},
            cooldown_days=30,
        ))
        if len(out) >= 2:
            break   # at most 2 of this kind at once
    return out


@_insight_rule
def rule_bad_air_action(ctx: InsightContext) -> List[InsightDraft]:
    """When AQI is poor, surface a short actionable observation."""
    if ctx.weather_bucket != "aqi_bad":
        return []
    return [InsightDraft(
        type="home_observation",
        reason_code="bad_air_quality",
        priority="medium",
        title_key="home_intelligence.insight.bad_air.title",
        body_key="home_intelligence.insight.bad_air.body",
        context_snapshot={"weather_bucket": ctx.weather_bucket},
        cooldown_days=2,  # short cooldown; air quality changes fast
    )]


@_insight_rule
def rule_welcome_after_onboarding(ctx: InsightContext) -> List[InsightDraft]:
    """One-shot welcome shown ONLY within the first N days after the home
    was created. Dedup via the partial-unique index on identity hash makes
    this effectively one-shot: once answered or dismissed it will NOT
    reappear even if the user is still inside the welcome window.

    Signals used:
      - home.created_at (persistent — survives app restarts, task completions)
      - the engine's own dedup identity (home_id|type|appliance_id|reason_code)

    What we deliberately DON'T use anymore:
      - `completed <= 1` (an historical user who has few completions is
        NOT a new user; this produced false welcomes).
    """
    if not ctx.home_created_at:
        return []
    window_days = int(INTELLIGENCE_CONFIG.get("welcome_window_days", 7))
    try:
        created = ctx.home_created_at
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        if (ctx.now - created) > timedelta(days=window_days):
            return []
    except Exception:
        return []
    if not ctx.appliances:
        # Avoid welcoming an empty home — would be awkward and uninformative.
        return []
    return [InsightDraft(
        type="home_observation",
        reason_code="welcome_watching",
        priority="low",
        title_key="home_intelligence.insight.welcome.title",
        body_key="home_intelligence.insight.welcome.body",
        body_vars={"appliance_count": len(ctx.appliances)},
        # Long cooldown — the dedup identity already makes this one-shot;
        # the cooldown just avoids an identical welcome being re-created
        # for 6 months even if the record is manually purged.
        cooldown_days=180,
        expires_days=window_days,
    )]


# ---------------------------------------------------------------------------
# Fingerprint / change detection
# ---------------------------------------------------------------------------
# Semantics (Phase 3, Nov 2026):
#
# The fingerprint must represent SEMANTICALLY RELEVANT changes to the state
# of the home. Administrative or cosmetic changes MUST NOT invalidate it.
#
# INVALIDATE  (fingerprint changes → eligible for re-evaluation)
#   - Appliance added / removed
#   - Appliance category or brand/model presence changes
#   - Task created / completed / snoozed-postponed / next_due shift
#   - Postpone count changes
#   - Baseline maintenance / last_completed_at shift
#   - A new Insight answered (new information acquired via Progressive Knowledge)
#   - Season bucket change
#   - Weather bucket change (hot / cold / humid / aqi_bad / mild / unknown)
#   - Household composition: adults_count, children_age_bands, pets_count
#   - robot_type / daily_pace / home_features (actually used by rules)
#
# DO NOT INVALIDATE  (fingerprint stable)
#   - Premium status (that's an AI *eligibility* gate, not a home state)
#   - Raw address / city / lat / lon  (season/weather bucket already captures
#     the derived context; precise location is NEVER in the AI prompt either)
#   - Cosmetic renames of home / room / appliance / task
#   - UI order / sorting / pagination
#   - Opening the app / manual refresh with no underlying change
#   - Minor numeric weather fluctuations within the same bucket
#
# `fingerprint_version` is included so that a future logic change can force
# a one-time re-evaluation for every home without a destructive migration.
# ---------------------------------------------------------------------------
def home_fingerprint(ctx: InsightContext) -> str:
    """Deterministic hash — stable fingerprint = NO AI call."""
    def _appliance_sig(a: Dict[str, Any]) -> str:
        return "|".join([
            str(a.get("id", "")),
            str(a.get("category_key", "")),
            "1" if (a.get("brand") or "").strip() else "0",
            "1" if (a.get("model") or "").strip() else "0",
        ])

    def _task_sig(t: Dict[str, Any]) -> str:
        nd = str(t.get("next_due") or "")[:10]
        lc = str(t.get("last_completed_at") or "")[:10]
        bl = str(t.get("baseline_last_maintenance_at") or "")[:10]
        pc = int(t.get("postpone_count") or 0)
        completed = "1" if t.get("last_completed_at") else "0"
        return f"{t.get('id','')}|{nd}|{lc}|{bl}|{pc}|{completed}"

    payload = {
        "v": INTELLIGENCE_CONFIG["fingerprint_version"],
        "appliances": sorted(_appliance_sig(a) for a in ctx.appliances),
        "tasks": sorted(_task_sig(t) for t in ctx.tasks),
        "season": ctx.season,
        "weather_bucket": ctx.weather_bucket,
        # Answered insights count — a NEW answer means new information
        # acquired, which can meaningfully shift the state of the home.
        "answered_count": len(ctx.recent_answered_insights),
        # Household composition — kept at the band level (not raw ages).
        "adults_count": int(ctx.adults_count or 0),
        "children_bands": sorted(ctx.children_age_bands or []),
        "pets_count": int(ctx.pets_count or 0),
        # Rule-relevant preferences — only those actually read by rules.
        "robot_type": (ctx.robot_type or ""),
        "daily_pace": (ctx.daily_pace or ""),
        "home_features": sorted(ctx.home_features or []),
        # NOT INCLUDED (deliberately): is_premium, raw address, home_name,
        # room/appliance names, UI order, last_open_at, cosmetic timestamps.
    }
    return hashlib.sha1(json.dumps(payload, sort_keys=True).encode()).hexdigest()


# ---------------------------------------------------------------------------
# AI structured output validation
# ---------------------------------------------------------------------------
AI_OUTPUT_ALLOWED_ACTIONS = {"ask_user", "propose_frequency_change", "ai_vision_enrichment", "info_only"}
AI_OUTPUT_ALLOWED_TYPES = {
    "maintenance_question", "missing_information", "seasonal_preparation",
    "schedule_suggestion", "frequency_review", "appliance_enrichment", "home_observation",
}
AI_OUTPUT_ALLOWED_PRIORITIES = {"low", "medium", "high"}


def validate_ai_insight_payload(payload: Any) -> Optional[Dict[str, Any]]:
    """Validate a single AI-produced insight. Returns the normalised dict or None.

    An invalid payload MUST be discarded silently — never persisted, never
    mutated into something half-structured. The engine falls back to the
    deterministic candidates it already has.
    """
    if not isinstance(payload, dict):
        return None
    try:
        ptype = str(payload.get("type") or "").strip()
        if ptype not in AI_OUTPUT_ALLOWED_TYPES:
            return None
        reason = str(payload.get("reason_code") or "").strip()
        if not reason or len(reason) > 80:
            return None
        priority = str(payload.get("priority") or "medium").strip()
        if priority not in AI_OUTPUT_ALLOWED_PRIORITIES:
            priority = "medium"
        title = str(payload.get("title") or "").strip()
        body = str(payload.get("body") or "").strip()
        if not title or len(title) > 160 or not body or len(body) > 400:
            return None
        action = payload.get("action") or {}
        if not isinstance(action, dict):
            return None
        if action.get("type") and action["type"] not in AI_OUTPUT_ALLOWED_ACTIONS:
            return None
        return {
            "type": ptype,
            "reason_code": reason,
            "priority": priority,
            "title": title,
            "body": body,
            "action": action,
            "appliance_id": payload.get("appliance_id"),
            "room_id": payload.get("room_id"),
        }
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Candidate generation entry point (deterministic — ZERO AI calls)
# ---------------------------------------------------------------------------
def generate_candidates(ctx: InsightContext) -> List[InsightDraft]:
    """Run every registered rule in a safe isolation. Rule crashes don't fail the batch."""
    out: List[InsightDraft] = []
    for rule in _INSIGHT_RULES:
        try:
            drafts = rule(ctx) or []
            out.extend(drafts)
        except Exception:
            # Rule failures are swallowed to keep the engine resilient.
            continue
    # Priority-sorted (high > medium > low) + stable
    rank = {"high": 0, "medium": 1, "low": 2}
    out.sort(key=lambda d: (rank.get(d.priority, 3), d.type, d.reason_code))
    # Hard cap on active insights per home to keep UI readable.
    return out[: INTELLIGENCE_CONFIG["max_active_insights_per_home"]]


def filter_dismissed(home_id: str, drafts: List[InsightDraft], dismissed_identities: Set[str]) -> List[InsightDraft]:
    """Drop drafts whose dedup identity is currently in the dismissed cooldown.

    This keeps dismissed/snoozed insights from silently re-appearing when
    the engine re-runs. The caller is responsible for building the set of
    recently-dismissed identities (within `insight_dismissed_cooldown_days`).
    """
    if not dismissed_identities:
        return drafts
    out: List[InsightDraft] = []
    for d in drafts:
        if dedup_identity(home_id, d) in dismissed_identities:
            continue
        out.append(d)
    return out


def pick_primary_and_secondary(
    insights: List[Dict[str, Any]],
    *,
    max_secondary: int = 3,
) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]]]:
    """Presentation policy — pick ONE primary insight for the Hero and up
    to `max_secondary` for the dedicated section.

    Ordering:
      1. priority (high > medium > low)
      2. source  (ai > rule — AI insights are rarer so when present they lead)
      3. created_at descending (newer first) when all else is equal

    `insights` are already filtered by state=active upstream. snoozed/dismissed
    are never passed here.
    """
    if not insights:
        return None, []
    rank_p = {"high": 0, "medium": 1, "low": 2}
    rank_s = {"ai": 0, "rule": 1}

    # HARDENING PASS 3 Phase 2 (Jun 2026) · B5 enforcement.
    # Enrichment insights (missing brand/model, "I can learn more…")
    # are correctly emitted at `priority=low`, but on real device the
    # user still saw them dominate the Hero when no higher-priority
    # insight was active. We tighten the rule here so that even when
    # enrichment is the ONLY low-priority candidate, it can only be
    # chosen as primary if there are literally no other candidates.
    # In practice: if there's any non-enrichment insight at ANY
    # priority, that wins the Hero slot; enrichment slides to the
    # secondary list ("Posso imparare" on the Experience screen).
    def _is_enrichment(it: Dict[str, Any]) -> bool:
        return str(it.get("type") or "") == "appliance_enrichment"

    def _key(it: Dict[str, Any]) -> Tuple[int, int, int, str]:
        return (
            # B5: enrichment goes LAST within same priority band.
            1 if _is_enrichment(it) else 0,
            rank_p.get(str(it.get("priority") or "medium"), 3),
            rank_s.get(str(it.get("source") or "rule"), 2),
            # created_at is sorted descending → invert via negation on timestamp
            # when it is a datetime we can compare via `.timestamp()`, when a
            # string we fall back to the ISO ordering (reversed).
            "" if not it.get("created_at") else str(it.get("created_at")),
        )

    s = sorted(insights, key=_key)
    primary = s[0]
    secondary = s[1 : 1 + max_secondary]
    return primary, secondary


def hero_state_from_insight(primary: Optional[Dict[str, Any]], has_overdue: bool, has_upcoming: bool) -> str:
    """Semantic Hero state. Keep in sync with the frontend state union:
         'calm' | 'maintenance' | 'attention' | 'observation' | 'question'
    """
    if primary:
        t = str(primary.get("type") or "")
        pr = str(primary.get("priority") or "medium")
        # Legacy-safe guard (Oct 2026 production audit) — some persisted
        # insights have `recommended_action` stored as literal null in
        # Mongo (either because the AI output had no action or because
        # of an older schema). `dict.get("k", {})` returns the default
        # ONLY when the key is MISSING; it returns `None` when the key
        # exists with a null value. Normalize both shapes.
        _ra = primary.get("recommended_action") or {}
        if t == "maintenance_question" or (_ra.get("type") if isinstance(_ra, dict) else None) == "ask_user":
            return "question"
        if t == "home_observation":
            return "attention" if pr == "high" else "observation"
        if pr == "high":
            return "attention"
        return "maintenance"
    if has_overdue:
        return "attention"
    if has_upcoming:
        return "maintenance"
    return "calm"


def dedup_identity(home_id: str, draft: InsightDraft) -> str:
    """Stable identity used by the Mongo partial unique index."""
    return hashlib.sha1(
        f"{home_id}|{draft.type}|{draft.appliance_id or ''}|{draft.reason_code}".encode()
    ).hexdigest()


def should_call_ai(
    *,
    is_premium: bool,
    last_ai_eval_at: Optional[datetime],
    last_fingerprint: Optional[str],
    current_fingerprint: str,
    ai_calls_today: int,
    now: datetime,
) -> Tuple[bool, str]:
    """Return (allowed, reason).

    Order matters: cheapest/safest short-circuits first.
    """
    if not INTELLIGENCE_CONFIG.get("enabled"):
        return False, "kill_switch"
    if not is_premium:
        return False, "not_premium"
    if last_fingerprint == current_fingerprint:
        return False, "no_change"
    if ai_calls_today >= INTELLIGENCE_CONFIG["max_ai_insights_per_home_per_day"]:
        return False, "daily_cap"
    if last_ai_eval_at:
        delta = now - last_ai_eval_at
        if delta < timedelta(hours=INTELLIGENCE_CONFIG["min_hours_between_ai_evaluations"]):
            return False, "cooldown"
    return True, "allowed"


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _parse_dt(v: Any) -> datetime:
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except Exception:
        return datetime(1970, 1, 1, tzinfo=timezone.utc)


def rule_keys() -> List[str]:
    return [r.__name__ for r in _INSIGHT_RULES]


def rule_count() -> int:
    return len(_INSIGHT_RULES)


# ---------------------------------------------------------------------------
# AI reasoning — prompt builder (zero PII, minimal context)
# ---------------------------------------------------------------------------
# The AI is called ONLY when deterministic reasoning cannot do the job:
# correlations like (season + appliance + maintenance history + household
# + weather + task history). We send a strictly-shaped context payload.
#
# NEVER included in the prompt:
#   - home_id / user_id / email / names
#   - raw address / city / lat / lon
#   - specific appliance brand/model free-text that the user has written
#     (we send presence booleans only when brand helps reasoning)
#   - task names free-text that the user has customised
#
# The AI output is validated against `validate_ai_insight_payload`. Any
# invalid output is discarded; we never attempt to repair/partially persist.
# ---------------------------------------------------------------------------

_AI_SYSTEM_PROMPT = (
    "You are HomeTPM's Home Intelligence reasoner. You observe a household "
    "snapshot and emit AT MOST ONE insight that a deterministic rule could "
    "NOT have produced. Prefer silence (output {\"skip\":true}) when nothing "
    "correlative/contextual is worth saying.\n\n"
    "Rules:\n"
    "- Output STRICT JSON matching the schema. No markdown. No prose outside JSON.\n"
    "- Never invent brand-specific procedures or dangerous DIY steps.\n"
    "- Never mention personal data, address, names.\n"
    "- Prefer gentle, observational tone. Max 160 chars for title, 400 for body.\n"
    "- `type` must be one of: maintenance_question, missing_information, "
    "seasonal_preparation, schedule_suggestion, frequency_review, home_observation.\n"
    "- `priority` must be one of: low, medium, high.\n"
    "- `action.type` must be one of: ask_user, propose_frequency_change, "
    "ai_vision_enrichment, info_only.\n"
    "- `reason_code` must be a short snake_case code (<=80 chars) that "
    "identifies the kind of reasoning (e.g. 'correlation_season_washer_humidity').\n"
    "- If no correlation adds value beyond deterministic rules, output "
    "{\"skip\": true} and nothing else.\n\n"
    "Schema:\n"
    '{"type":"...","reason_code":"...","priority":"...","title":"...","body":"...",'
    '"action":{"type":"...","options":["yes","no","dont_remember","later"]}}'
)


def build_ai_user_prompt(ctx: InsightContext, candidates: List[InsightDraft]) -> str:
    """Build the minimal user prompt the AI reasons over."""
    # Light appliance summary — category + brand/model PRESENCE only, no names.
    def _appl_summary(a: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "category": a.get("category_key") or "appliance",
            "has_brand": bool((a.get("brand") or "").strip()),
            "has_model": bool((a.get("model") or "").strip()),
        }

    def _task_summary(t: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "category": t.get("category_key") or t.get("task_type") or "task",
            "has_last_completed": bool(t.get("last_completed_at")),
            "postpone_count": int(t.get("postpone_count") or 0),
        }

    payload: Dict[str, Any] = {
        "season": ctx.season,
        "weather_bucket": ctx.weather_bucket,
        "household": {
            "adults": int(ctx.adults_count or 0),
            "children_bands": sorted(ctx.children_age_bands or []),
            "pets": int(ctx.pets_count or 0),
        },
        "daily_pace": ctx.daily_pace,
        "appliance_counts": _appliance_counts(ctx.appliances),
        "appliances_sample": [_appl_summary(a) for a in ctx.appliances[:20]],
        "task_summary": {
            "overdue_count": sum(1 for t in ctx.tasks if (t.get("state") or "") == "overdue"),
            "upcoming_count": sum(1 for t in ctx.tasks if (t.get("state") or "") == "upcoming"),
            "postponed_often_count": sum(1 for t in ctx.tasks if int(t.get("postpone_count") or 0) >= 3),
            "completed_last_30d": sum(1 for t in ctx.tasks if _completed_within(t, ctx.now, 30)),
        },
        "deterministic_candidates": [
            {"type": d.type, "reason_code": d.reason_code, "priority": d.priority}
            for d in candidates[: INTELLIGENCE_CONFIG["max_candidates_per_ai_call"]]
        ],
    }
    return json.dumps(payload, sort_keys=True)


def _appliance_counts(appliances: List[Dict[str, Any]]) -> Dict[str, int]:
    buckets: Dict[str, int] = {}
    for a in appliances:
        c = str(a.get("category_key") or "other")
        buckets[c] = buckets.get(c, 0) + 1
    return buckets


def _completed_within(t: Dict[str, Any], now: datetime, days: int) -> bool:
    v = t.get("last_completed_at")
    if not v:
        return False
    try:
        dt = _parse_dt(v)
        return (now - dt) <= timedelta(days=days)
    except Exception:
        return False


def ai_payload_to_draft(payload: Dict[str, Any]) -> InsightDraft:
    """Convert a VALIDATED AI output dict into an InsightDraft for persistence.

    MUST be called only after `validate_ai_insight_payload()` succeeds.
    """
    return InsightDraft(
        type=str(payload.get("type") or "home_observation"),
        reason_code=str(payload.get("reason_code") or "ai_observation"),
        priority=str(payload.get("priority") or "medium"),
        # AI-produced copy is persisted inline — not via i18n keys — because
        # it is a one-off dynamic text. The frontend will render it as-is.
        title_key="",
        body_key="",
        body_vars={
            "ai_title": payload.get("title"),
            "ai_body": payload.get("body"),
        },
        source="ai",
        appliance_id=payload.get("appliance_id"),
        room_id=payload.get("room_id"),
        recommended_action=payload.get("action") or None,
        context_snapshot={"source": "ai"},
        cooldown_days=INTELLIGENCE_CONFIG["insight_default_cooldown_days"],
        # AI-sourced drafts are inherently ai_eligible (they already are
        # the AI's output). This flag is mostly meaningful for the pre-AI
        # gate; here it just stays consistent for symmetry.
        ai_eligible=True,
    )


# ---------------------------------------------------------------------------
# Phase 3.1 — AI opportunity detector (Nov 2026)
# ---------------------------------------------------------------------------
# The AI must only be called when reasoning adds VALUE beyond deterministic
# rules. There are two ways we classify a refresh as "AI-worthy":
#
#   (a) at least one deterministic draft is `ai_eligible=True`
#       (today: none — all 5 current rules are fully resolvable by code);
#   (b) `has_ai_opportunity(ctx)` returns True — i.e. the home context
#       has enough signal richness that CORRELATION reasoning can produce
#       a non-trivial observation that no single rule could.
#
# This keeps homes with only trivial, single-signal candidates (missing
# brand, welcome, postpone count, single-signal AQI) from spending the
# AI budget on something a deterministic rule already handled perfectly.
# ---------------------------------------------------------------------------
def has_ai_opportunity(ctx: "InsightContext") -> Tuple[bool, str]:
    """Return (eligible, reason).

    Signals that justify AI reasoning (any single one is enough):
      - 2+ appliances AND a season change window (seasonal correlation)
      - 2+ appliances AND a strong weather bucket (hot / cold / humid / aqi_bad)
      - 2+ postponed-often tasks across different appliances/rooms
      - Household with young children (0-5 band) AND strong weather bucket
      - Pets present AND seasonal transition (fur/dust interplay)

    Deliberately NOT a signal on its own:
      - Just "has appliances" or "has tasks" — too noisy.
      - Weather bucket alone with no appliance context.
      - Missing brand only (deterministic rule already handles it).
    """
    appl_count = len(ctx.appliances or [])
    tasks = ctx.tasks or []
    strong_weather = ctx.weather_bucket in ("hot", "cold", "humid", "aqi_bad")
    season_transition_window = ctx.season in ("spring", "autumn")   # most-correlative seasons
    postponed_often = sum(1 for t in tasks if int(t.get("postpone_count") or 0) >= 3)
    has_young_children = any(b in ("0-2", "3-5") for b in (ctx.children_age_bands or []))
    has_pets = int(ctx.pets_count or 0) > 0

    if appl_count >= 2 and season_transition_window:
        return True, "seasonal_appliance_correlation"
    if appl_count >= 2 and strong_weather:
        return True, "weather_appliance_correlation"
    if postponed_often >= 2:
        return True, "multi_postpone_pattern"
    if has_young_children and strong_weather:
        return True, "household_weather_correlation"
    if has_pets and season_transition_window:
        return True, "pets_seasonal_correlation"
    return False, "no_opportunity"


def is_ai_eligible_batch(drafts: List[InsightDraft], ctx: "InsightContext") -> Tuple[bool, str]:
    """Return (eligible, reason) for the whole batch.

    The gate accepts if ANY draft is `ai_eligible=True` OR if the context
    has a correlational AI opportunity. This is used in addition to (not
    instead of) `should_call_ai` — it's the FINAL relevance check between
    "fingerprint changed" and "AI call made".
    """
    if any(getattr(d, "ai_eligible", False) for d in drafts):
        return True, "draft_ai_eligible"
    return has_ai_opportunity(ctx)


# =============================================================================
# PHASE 2 (HARDENING PASS 3) — "Casa Oggi" / Daily Home Action resolver
# =============================================================================
#
# A single deterministic function that picks AT MOST ONE Daily Action for the
# user, choosing from an ordered priority chain. See
# /app/memory/HARDENING_PASS_3_REPORT.md § PART II / B1 for the full product
# design, and the user's approval message for the final priority ordering:
#
#   1. safety                 → overdue CORE tasks, risk-type insights
#   2. important_maintenance  → CORE task next_due in [today, +1g]
#   3. weather                → seasonal / weather-contextual insights
#   4. quick_action           → any task next_due in [today, +2g] AND duration ≤ 10min
#   5. check                  → micro-check observation (deterministic)
#   6. optimize               → comfort / energy optimisation (where supported)
#   7. progressive_knowledge  → UNUSED until schema B7 is approved
#   8. discover               → AI-gated discover card (Premium only)
#   9. nothing                → "La casa è tranquilla oggi."
#
# Design invariants:
#   - Deterministic-first. AI only when gates authorise AND rank == 8.
#   - At most 1 Daily Action per call. The screen renders max 3 items
#     elsewhere (Home Intelligence Experience), this resolver only picks
#     the ONE action to feature on the Home.
#   - Progressive knowledge (rank 7) is deliberately deprioritised: it must
#     never dominate Casa Oggi when real risk/maintenance exists.
#   - Dismiss / later / cooldown are respected via the same identity
#     (home_id, type, appliance_id, reason_code) + `recent_dismissed_identities`
#     that drives insights today.
#   - "Nothing" is a VALID outcome — HomeTPM must never invent activity.
# -----------------------------------------------------------------------------

DailyFamily = Literal[
    "safety", "important_maintenance", "weather", "quick_action", "check",
    "optimize", "progressive_knowledge", "discover", "nothing",
]

# Internal priority rank per family. Lower = higher priority.
_FAMILY_RANK: Dict[str, int] = {
    "safety": 1,
    "important_maintenance": 2,
    "weather": 3,
    "quick_action": 4,
    "check": 5,
    "optimize": 6,
    "progressive_knowledge": 7,
    "discover": 8,
    "nothing": 9,
}


@dataclass
class DailyAction:
    """Single Daily Action surface payload. All strings are already localized
    (built here, not interpolated by the client) to avoid the class of
    grammar bugs that led to Hardening Pass 3 A2/A3.
    """
    family: DailyFamily
    priority_rank: int
    reason_code: str
    title: str
    subtitle: str
    cta_label: str
    cta_action: Dict[str, Any]
    duration_min: Optional[int] = None
    source_task_id: Optional[str] = None
    source_insight_id: Optional[str] = None
    source_appliance_id: Optional[str] = None
    # i18n PRIMARY ROUTING (Jun 2026) — stable preset key for the task
    # whose human name is embedded in `subtitle`. Enables the frontend
    # to re-resolve the localized name from `presets.tasks.<key>.name`
    # (or `presets.maintenance.<key>.name`) BEFORE the subtitle is
    # composed, so EN preset labels never leak into the Italian UI
    # even when the DB stores the task name in English. Falls back to
    # `dynamicLocalization` only when the preset key is unknown.
    source_task_key: Optional[str] = None


def _loc(lang: str, it: str, en: str) -> str:
    return it if (lang or "it").lower().startswith("it") else en


def _task_is_overdue_core(task: Dict[str, Any], now: datetime) -> bool:
    """A CORE task is considered overdue when its next_due is strictly in
    the past. We treat `impact in (None, "core")` as core; "optional" is
    deliberately NOT escalated to the safety family."""
    due = task.get("next_due")
    if not due:
        return False
    try:
        due_dt = due if isinstance(due, datetime) else datetime.fromisoformat(str(due).replace("Z", "+00:00"))
    except Exception:
        return False
    if due_dt.tzinfo is None:
        due_dt = due_dt.replace(tzinfo=timezone.utc)
    impact = (task.get("impact") or "core").lower()
    return impact == "core" and due_dt < now


def _task_is_core_imminent(task: Dict[str, Any], now: datetime, days: int = 1) -> bool:
    due = task.get("next_due")
    if not due:
        return False
    try:
        due_dt = due if isinstance(due, datetime) else datetime.fromisoformat(str(due).replace("Z", "+00:00"))
    except Exception:
        return False
    if due_dt.tzinfo is None:
        due_dt = due_dt.replace(tzinfo=timezone.utc)
    impact = (task.get("impact") or "core").lower()
    return impact == "core" and now <= due_dt <= now + timedelta(days=days)


def _task_is_quick(task: Dict[str, Any], now: datetime, max_min: int = 10, horizon_days: int = 2) -> bool:
    duration = int(task.get("estimated_duration_min") or 0)
    if duration <= 0 or duration > max_min:
        return False
    due = task.get("next_due")
    if not due:
        return False
    try:
        due_dt = due if isinstance(due, datetime) else datetime.fromisoformat(str(due).replace("Z", "+00:00"))
    except Exception:
        return False
    if due_dt.tzinfo is None:
        due_dt = due_dt.replace(tzinfo=timezone.utc)
    return now - timedelta(days=1) <= due_dt <= now + timedelta(days=horizon_days)


def select_daily_action(
    ctx: InsightContext,
    drafts: List[InsightDraft],
    *,
    lang: str = "it",
) -> DailyAction:
    """Pick ONE Daily Action using the approved priority chain.

    The function is pure and deterministic; it consumes the already-computed
    deterministic drafts (so weather/seasonal insights produced by existing
    rules can be reused without duplication) and the raw task/appliance
    context from `ctx`.
    """
    tasks = ctx.tasks or []

    # --- Family 1: SAFETY — overdue CORE tasks ---------------------------
    overdue_core = [t for t in tasks if _task_is_overdue_core(t, ctx.now)]
    overdue_core.sort(key=lambda t: str(t.get("next_due") or ""))  # oldest first
    if overdue_core:
        t = overdue_core[0]
        name = t.get("name") or _loc(lang, "attività", "task")
        subtitle = _loc(lang,
            f"Scaduta: {name}. Più tardi diventa più faticoso.",
            f"Overdue: {name}. The longer it waits, the harder it gets.")
        return DailyAction(
            family="safety",
            priority_rank=_FAMILY_RANK["safety"],
            reason_code="daily.overdue_core",
            title=_loc(lang, "Da fare oggi", "To do today"),
            subtitle=subtitle,
            cta_label=_loc(lang, "Inizia", "Start"),
            cta_action={"type": "open_task", "target_id": t.get("id")},
            duration_min=int(t.get("estimated_duration_min") or 0) or None,
            source_task_id=t.get("id"),
            source_task_key=t.get("key"),
        )

    # --- Family 2: IMPORTANT_MAINTENANCE — CORE due in [today, +1g] ------
    imminent_core = [t for t in tasks if _task_is_core_imminent(t, ctx.now, days=1)]
    imminent_core.sort(key=lambda t: str(t.get("next_due") or ""))
    if imminent_core:
        t = imminent_core[0]
        name = t.get("name") or _loc(lang, "manutenzione", "maintenance")
        duration = int(t.get("estimated_duration_min") or 0)
        duration_hint = f" · ~{duration} min" if duration else ""
        subtitle = _loc(lang,
            f"{name} è in programma per oggi/domani.",
            f"{name} is scheduled for today/tomorrow.")
        return DailyAction(
            family="important_maintenance",
            priority_rank=_FAMILY_RANK["important_maintenance"],
            reason_code="daily.core_imminent",
            title=_loc(lang, "Casa Oggi", "Casa Today"),
            subtitle=subtitle,
            cta_label=_loc(lang, f"Inizia{duration_hint}", f"Start{duration_hint}"),
            cta_action={"type": "open_task", "target_id": t.get("id")},
            duration_min=duration or None,
            source_task_id=t.get("id"),
            source_task_key=t.get("key"),
        )

    # --- Family 3: WEATHER / SEASONAL — pick highest-prio existing draft -
    # Use already-generated deterministic drafts whose reason_code starts
    # with a known weather/seasonal prefix. This REUSES, not duplicates.
    weather_drafts = [d for d in drafts if d.reason_code.startswith((
        "weather_", "season_", "wind_", "heatwave_", "cold_snap_", "aqi_",
    ))]
    if weather_drafts:
        # Keep critical/high before medium/low.
        prio_rank = {"critical": 0, "high": 1, "medium": 2, "low": 3}
        weather_drafts.sort(key=lambda d: prio_rank.get(d.priority, 2))
        d = weather_drafts[0]
        bv = d.body_vars or {}
        headline = bv.get("headline") or bv.get("ai_title") or ""
        sub = bv.get("sub") or bv.get("ai_body") or ""
        return DailyAction(
            family="weather",
            priority_rank=_FAMILY_RANK["weather"],
            reason_code=f"daily.{d.reason_code}",
            title=_loc(lang, "Oggi tieni d'occhio", "Keep an eye out today"),
            subtitle=(headline or sub)[:160] or _loc(lang,
                "Condizione meteo rilevante per casa tua.",
                "Weather condition relevant to your home."),
            cta_label=_loc(lang, "Controlla", "Check"),
            cta_action={
                "type": "open_insight" if d.appliance_id or d.room_id else "none",
                "target_id": d.appliance_id or d.room_id,
            },
            source_insight_id=None,  # drafts don't have ids yet
            source_appliance_id=d.appliance_id,
        )

    # --- Family 4: QUICK_ACTION — short task due within 2 days -----------
    quick = [t for t in tasks if _task_is_quick(t, ctx.now, max_min=10, horizon_days=2)]
    quick.sort(key=lambda t: str(t.get("next_due") or ""))
    if quick:
        t = quick[0]
        name = t.get("name") or _loc(lang, "attività veloce", "quick task")
        duration = int(t.get("estimated_duration_min") or 0)
        duration_hint = f" · ~{duration} min" if duration else ""
        subtitle = _loc(lang,
            f"Hai qualche minuto? {name} si fa in fretta.",
            f"Got a few minutes? {name} is a quick one.")
        return DailyAction(
            family="quick_action",
            priority_rank=_FAMILY_RANK["quick_action"],
            reason_code="daily.quick_action",
            title=_loc(lang, "Un piccolo passo oggi", "A quick win today"),
            subtitle=subtitle,
            cta_label=_loc(lang, f"Inizia{duration_hint}", f"Start{duration_hint}"),
            cta_action={"type": "open_task", "target_id": t.get("id")},
            duration_min=duration or None,
            source_task_id=t.get("id"),
            source_task_key=t.get("key"),
        )

    # --- Family 5: CHECK — contextual micro-check ------------------------
    # Reuse deterministic observation-style drafts (e.g. humidity, aqi,
    # pet-schedule hints) that are LOW-priority and not weather/seasonal.
    check_drafts = [d for d in drafts if d.type in ("observation", "reminder")
                    and not d.reason_code.startswith(("weather_", "season_"))
                    and d.priority in ("medium", "low")]
    if check_drafts:
        d = check_drafts[0]
        bv = d.body_vars or {}
        headline = bv.get("headline") or bv.get("ai_title") or ""
        return DailyAction(
            family="check",
            priority_rank=_FAMILY_RANK["check"],
            reason_code=f"daily.{d.reason_code}",
            title=_loc(lang, "Un controllo veloce", "A quick check"),
            subtitle=headline[:160] or _loc(lang,
                "Un controllo veloce può prevenire problemi.",
                "A quick check can prevent surprises."),
            cta_label=_loc(lang, "Controlla", "Check"),
            cta_action={
                "type": "open_insight" if d.appliance_id or d.room_id else "none",
                "target_id": d.appliance_id or d.room_id,
            },
            source_appliance_id=d.appliance_id,
        )

    # --- Family 6: OPTIMIZE — not yet enabled (needs data signals) -------
    # Reserved for future comfort/energy signals. We keep the rank slot so
    # the resolver remains stable; today it always falls through.

    # --- Family 7: PROGRESSIVE_KNOWLEDGE — B7 (June 2026) ----------------
    # Ask ONE useful knowledge question when ranks 1-6 produced nothing.
    # Guardrails (see household_context.select_progressive_candidate):
    #   - at most ONE progressive-knowledge card per home per 14 days,
    #   - at most 3 declines per field before auto-ask stops,
    #   - only when the specific field is contextually useful right now,
    #   - cleared (user removed in Settings) → waits 90 days before re-ask.
    try:
        appliance_cats = {str(a.get("category_key") or "").lower() for a in (ctx.appliances or [])}
        rooms_count = len(ctx.rooms or [])
        candidate_key = _hc.select_progressive_candidate(
            rows_by_key=ctx.household_context_rows or {},
            last_progressive_asked_at=ctx.last_progressive_asked_at,
            season=ctx.season or "",
            appliance_categories=appliance_cats,
            rooms_count=rooms_count,
            now=ctx.now,
        )
    except Exception:
        candidate_key = None

    if candidate_key:
        copy = _hc.question_copy(candidate_key, lang)
        return DailyAction(
            family="progressive_knowledge",
            priority_rank=_FAMILY_RANK["progressive_knowledge"],
            reason_code=f"daily.progressive_knowledge.{candidate_key}",
            title=copy["title"],
            subtitle=copy["subtitle"],
            cta_label=copy["cta_label"],
            cta_action={"type": "open_knowledge_question", "target_id": candidate_key},
        )

    # --- Family 8: DISCOVER — AI-gated, Premium ONLY ---------------------
    # We DO NOT trigger AI here. The AI pipeline in server.py already
    # computes ai_eligible_batch; if that fired AND produced an insight
    # whose type == "discover", the drafts list will include it. We just
    # pick it up when present. Otherwise fall through.
    discover_drafts = [d for d in drafts if d.source == "ai" and d.type == "discover"]
    if ctx.is_premium and discover_drafts:
        d = discover_drafts[0]
        bv = d.body_vars or {}
        return DailyAction(
            family="discover",
            priority_rank=_FAMILY_RANK["discover"],
            reason_code=f"daily.{d.reason_code or 'discover'}",
            title=_loc(lang, "Ho notato una cosa", "I noticed something"),
            subtitle=str(bv.get("ai_body") or bv.get("sub") or "")[:200]
                     or _loc(lang,
                             "Un'osservazione sulla tua casa.",
                             "Something about your home."),
            cta_label=_loc(lang, "Scopri", "Discover"),
            cta_action={"type": "open_insight", "target_id": d.appliance_id or d.room_id},
            source_appliance_id=d.appliance_id,
        )

    # --- Family 9: NOTHING — valid outcome -------------------------------
    return DailyAction(
        family="nothing",
        priority_rank=_FAMILY_RANK["nothing"],
        reason_code="daily.quiet_home",
        title=_loc(lang, "Casa tranquilla oggi", "Quiet home today"),
        subtitle=_loc(lang,
            "Non c'è niente di urgente. Goditi la casa.",
            "Nothing urgent today — enjoy your home."),
        cta_label=_loc(lang, "Vedi cosa c'è oggi", "See what's today"),
        cta_action={"type": "open_intelligence", "target_id": None},
    )

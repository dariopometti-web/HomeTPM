from fastapi import FastAPI, APIRouter, HTTPException, Body, Request, Header, BackgroundTasks
from fastapi.responses import JSONResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
import os
import logging
import uuid
import json
import time
import asyncio
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any, Literal, Tuple, Set
from weather import fetch_weather, search_city, describe_code  # noqa: E402
from datetime import datetime, timedelta, timezone

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

mongo_url = os.environ['MONGO_URL']
# tz_aware=True so all datetimes we read from Mongo are already offset-aware
# (UTC). Prevents the "can't compare offset-naive and offset-aware datetimes"
# class of bugs that plagued the SIWA rollout (auth refresh, session expiry,
# subscription expiry, ai chat timestamps).
client = AsyncIOMotorClient(mongo_url, tz_aware=True, tzinfo=timezone.utc)
db = client[os.environ['DB_NAME']]

EMERGENT_LLM_KEY = os.environ.get('EMERGENT_LLM_KEY', '')
# HOMEFLOW_ENV controls whether dev-only endpoints (like the Premium
# demo toggle) are exposed. Since iter 53 (security audit fix SEC-002),
# the default is FAIL-CLOSED to "production". Local development must set
# HOMEFLOW_ENV=development explicitly in the container env. Any unknown
# value ("staging", typo, missing) is treated as production (fail-closed).
_raw_env = os.environ.get('HOMEFLOW_ENV', 'production').strip().lower()
HOMEFLOW_ENV = _raw_env if _raw_env in ('development', 'production') else 'production'
IS_DEV_ENV = (HOMEFLOW_ENV == 'development')

app = FastAPI(title="HomeTPM API")
api_router = APIRouter(prefix="/api")


# ── K8s liveness / readiness probes ────────────────────────────────────
# The Kubernetes ingress redirects `/api/*` to this backend, but the pod's
# own health probes hit `/health` (unprefixed). Without this handler every
# probe returns 404 → dozens of noise lines/min in the logs and a latent
# risk of the pod being marked unhealthy. Bare-bones 200 keeps everyone
# happy without exposing any application data.
@app.get("/health", include_in_schema=False)
@app.get("/healthz", include_in_schema=False)
async def _health_probe():
    return {"status": "ok"}


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


# ---------- Models ----------
class Room(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    icon: str = "home-outline"
    color: str = "#248A59"
    key: Optional[str] = None  # i18n key like "kitchen", "bathroom"...
    # User-authored custom name. When set, the frontend prefers it over the
    # localized preset name for `key`. This preserves the i18n key even after
    # a rename (previously the key was dropped, which then leaked English
    # room names like "Bathroom" back into IT UI).
    custom_name: Optional[str] = None
    created_at: datetime = Field(default_factory=now_utc)


class RoomCreate(BaseModel):
    name: str
    icon: Optional[str] = "home-outline"
    color: Optional[str] = "#248A59"
    key: Optional[str] = None


class RoomUpdate(BaseModel):
    name: Optional[str] = None
    icon: Optional[str] = None
    color: Optional[str] = None


class RecurrenceRule(BaseModel):
    frequency: Literal["daily", "weekly", "monthly", "yearly", "custom_days"]
    interval: int = 1


class ChecklistItem(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    label: str
    mandatory: bool = True
    key: Optional[str] = None  # i18n preset key, e.g. "move_chairs"


TaskCategory = Literal["cleaning", "maintenance"]
# Task impact on Health Score (v4, June 2026):
# - "core":     essential maintenance/cleanliness. Overdue lowers the score.
# - "optional": lifestyle extras (plants, hedges, outdoor furniture, garage
#               tools, barbecue, fireplace, pool). Weight 0 — never impacts
#               the score if skipped, but still tracked so completions earn
#               UX rewards (badges/streaks).
TaskImpact = Literal["core", "optional"]

# Semantic task type (June 2026, Opzione 2 — data-model refactor).
# Describes WHAT the task IS, orthogonal to `impact` (which describes HOW
# MUCH it moves the Home Health Score) and to `category` (which is now a
# lightweight rendering hint).
# - "maintenance": true preventive maintenance (filter changes, servicing,
#                  gasket checks, deep cleanings).
# - "routine":    recurring activity the user explicitly opted to track
#                  (e.g. a weekly window wipe they chose to schedule).
# - "inspection": periodic check/verification (drainage, hose integrity,
#                  seal condition).
TaskType = Literal["maintenance", "routine", "inspection"]


class Task(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    key: Optional[str] = None  # i18n preset key, e.g. "vacuum_living_room"; None for user-created tasks
    room_id: Optional[str] = None
    appliance_id: Optional[str] = None
    category: TaskCategory = "cleaning"
    icon: str = "sparkles-outline"
    frequency_label: str = "Weekly"
    recurrence: RecurrenceRule
    estimated_duration_min: int = 15
    difficulty: Literal["easy", "medium", "hard"] = "easy"
    products: List[str] = []
    tools: List[str] = []
    safety_tips: List[str] = []
    checklist: List[ChecklistItem] = []
    notes: Optional[str] = None
    next_due: datetime = Field(default_factory=now_utc)
    last_completed_at: Optional[datetime] = None
    # Robot Mode extension (June 2026):
    # - `robot_capability`: the type of robot capability this task can be
    #   performed with. `vacuum` covers dry vacuuming, `mop` covers wet mopping.
    #   `None` means the task is manual only (e.g. cleaning windows).
    # - `execution_mode`: how the *user* wants to complete this task.
    #   `manual`: always by hand. `robot`: always by robot. `both`: pick each time.
    #   Defaults to `manual` when robot_capability is None.
    robot_capability: Optional[Literal["vacuum", "mop"]] = None
    execution_mode: Literal["manual", "robot", "both"] = "manual"
    # Postpone tracking (FASE 2, June 2026). Both fields are optional/nullable
    # and default to None so pre-existing task documents remain valid.
    postpone_count: Optional[int] = 0
    last_postponed_at: Optional[datetime] = None
    # Semantic task type (Opzione 2 refactor, June 2026). Every Task belongs
    # to exactly one of: maintenance | routine | inspection. Orthogonal to
    # `impact` (score weight) and `category` (rendering hint).
    #
    # BLOCCO C fail-fast (June 2026): the previous default of "routine"
    # has been REMOVED. Callers MUST pass task_type explicitly — Pydantic
    # will raise `ValidationError` on a missing value. Because there are
    # no production users yet, we prefer a loud crash to a silent misfit.
    task_type: TaskType
    # Auto-generated flag (Aug 2026, plan-regeneration). When True the task
    # was created by HomeTPM (onboarding, room-creation, appliance-attach) and
    # therefore CAN be recycled by `POST /api/plan/regenerate`. Manually-
    # authored tasks (via `POST /api/tasks`) default to False and are ALWAYS
    # preserved across regeneration so no user-authored content is lost.
    auto_generated: Optional[bool] = True
    # Health Score impact (June 2026, v4). Defaults to "core" for legacy
    # docs; presets tagged with `impact: "optional"` (piante, siepi, arredo
    # esterno, garage extras, camino, barbecue, piscina) are excluded from
    # score penalties.
    # NEO iter 44 (June 2026) — Maintenance baseline. When the user
    # tells us during onboarding when the previous maintenance was
    # performed on the physical appliance (e.g. "last serviced 3 months
    # ago" for a boiler), we store that date HERE — distinct from
    # `last_completed_at`, which only tracks completions logged inside
    # HomeTPM. `next_due` is computed as `baseline + recurrence_interval`
    # so the first reminder respects real-world history. Baselines DO
    # NOT create fake completions, do NOT touch streaks, and do NOT
    # move the Health Score.
    baseline_last_maintenance_at: Optional[datetime] = None
    impact: TaskImpact = "core"
    # Feature requirements (June 2026). If set, the task is only surfaced /
    # activated when ALL listed features are present in `preferences.home_features`.
    # Used by onboarding_apply, plan/regenerate, /rooms POST and the Task Library.
    requires: Optional[List[str]] = None
    created_at: datetime = Field(default_factory=now_utc)


class TaskCreate(BaseModel):
    name: str
    room_id: Optional[str] = None
    appliance_id: Optional[str] = None
    category: Optional[TaskCategory] = "cleaning"
    icon: Optional[str] = "sparkles-outline"
    frequency_label: Optional[str] = "Weekly"
    recurrence: RecurrenceRule
    estimated_duration_min: Optional[int] = 15
    difficulty: Optional[Literal["easy", "medium", "hard"]] = "easy"
    products: Optional[List[str]] = []
    tools: Optional[List[str]] = []
    safety_tips: Optional[List[str]] = []
    checklist: Optional[List[ChecklistItem]] = []
    notes: Optional[str] = None
    next_due: Optional[datetime] = None
    robot_capability: Optional[Literal["vacuum", "mop"]] = None
    execution_mode: Optional[Literal["manual", "robot", "both"]] = "manual"
    # BLOCCO C fail-fast: task_type is REQUIRED for every TaskCreate.
    task_type: TaskType
    impact: Optional[TaskImpact] = "core"


class TaskUpdate(BaseModel):
    name: Optional[str] = None
    room_id: Optional[str] = None
    appliance_id: Optional[str] = None
    category: Optional[TaskCategory] = None
    icon: Optional[str] = None
    frequency_label: Optional[str] = None
    recurrence: Optional[RecurrenceRule] = None
    estimated_duration_min: Optional[int] = None
    difficulty: Optional[Literal["easy", "medium", "hard"]] = None
    products: Optional[List[str]] = None
    tools: Optional[List[str]] = None
    safety_tips: Optional[List[str]] = None
    checklist: Optional[List[ChecklistItem]] = None
    notes: Optional[str] = None
    next_due: Optional[datetime] = None
    robot_capability: Optional[Literal["vacuum", "mop"]] = None
    execution_mode: Optional[Literal["manual", "robot", "both"]] = None
    task_type: Optional[TaskType] = None
    impact: Optional[TaskImpact] = None


class Appliance(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    category_key: str  # ac, washer, dryer, fridge, oven, dishwasher, coffee, robot_vacuum, tv, boiler, other
    brand: Optional[str] = None
    model: Optional[str] = None
    serial: Optional[str] = None
    room_id: Optional[str] = None
    purchase_date: Optional[datetime] = None
    warranty_expiry: Optional[datetime] = None
    manual_base64: Optional[str] = None
    manual_filename: Optional[str] = None
    invoice_base64: Optional[str] = None
    invoice_filename: Optional[str] = None
    photo_base64: Optional[str] = None
    notes: Optional[str] = None
    qr_token: str = Field(default_factory=lambda: uuid.uuid4().hex)
    created_at: datetime = Field(default_factory=now_utc)
    # Statistics V2 (Nov 2026): timestamp of the LAST enrichment event.
    # Only set when at least one of the ENRICHMENT_FIELDS below actually
    # changes (brand/model/serial/purchase_date/warranty_expiry). Writes
    # to name/room_id/notes/photos do NOT bump this. Nullable so legacy
    # appliances are not retro-dated.
    last_enriched_at: Optional[datetime] = None


class ApplianceCreate(BaseModel):
    name: str
    category_key: str
    brand: Optional[str] = None
    model: Optional[str] = None
    serial: Optional[str] = None
    room_id: Optional[str] = None
    purchase_date: Optional[datetime] = None
    warranty_expiry: Optional[datetime] = None
    manual_base64: Optional[str] = None
    manual_filename: Optional[str] = None
    invoice_base64: Optional[str] = None
    invoice_filename: Optional[str] = None
    photo_base64: Optional[str] = None
    notes: Optional[str] = None


class ApplianceUpdate(BaseModel):
    name: Optional[str] = None
    category_key: Optional[str] = None
    brand: Optional[str] = None
    model: Optional[str] = None
    serial: Optional[str] = None
    room_id: Optional[str] = None
    purchase_date: Optional[datetime] = None
    warranty_expiry: Optional[datetime] = None
    manual_base64: Optional[str] = None
    manual_filename: Optional[str] = None
    invoice_base64: Optional[str] = None
    invoice_filename: Optional[str] = None
    photo_base64: Optional[str] = None
    notes: Optional[str] = None


class Completion(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    task_id: str
    completed_at: datetime = Field(default_factory=now_utc)
    time_spent_min: Optional[int] = None
    notes: Optional[str] = None
    photo_base64: Optional[str] = None
    completed_steps: List[str] = []
    mode: Optional[Literal["manual", "robot"]] = None  # for tasks with robot alternative


class CompletionCreate(BaseModel):
    task_id: str
    time_spent_min: Optional[int] = None
    notes: Optional[str] = None
    photo_base64: Optional[str] = None
    completed_steps: List[str] = []
    mode: Optional[Literal["manual", "robot"]] = None


# ---------- Smart Suggestions (Opzione 2 refactor, June 2026) ----------
# A Suggestion is a *recommendation* generated by the deterministic rule
# engine (or, in a future release, by an AI source). It is NEVER a Task —
# it has no next_due, no notifications, no Health Score impact.
#
# The user can voluntarily convert a Suggestion into a Task via
# POST /api/suggestions/{id}/schedule; from that moment onwards the Task
# owns recurrence/history/notifications and the Suggestion transitions to
# state="scheduled".
#
# Deduplication is enforced on (source, key, room_id, appliance_id) — only
# ONE active Suggestion of the same shape at any time. Cooldown is enforced
# via last_shown_at + a per-key cooldown days (defined in the engine).
SuggestionSource = Literal["algorithm", "ai"]
SuggestionState = Literal["active", "dismissed", "scheduled"]
SuggestionCategory = Literal[
    "cleaning", "maintenance", "inspection",
    "seasonal", "weather", "energy", "health", "safety",
]
SuggestionPriority = Literal["low", "medium", "high"]


class Suggestion(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    source: SuggestionSource = "algorithm"
    key: str                                    # e.g. "clean_windows", "cat_litter_routine"
    # Localization: the frontend translates by key using
    # `suggestions.<key>.title` / `.body`. `title` and `body` are kept as
    # English fallbacks so a broken locale still shows readable text.
    title: str
    body: str
    category: SuggestionCategory = "cleaning"
    icon: str = "bulb-outline"
    priority: SuggestionPriority = "medium"
    room_id: Optional[str] = None
    appliance_id: Optional[str] = None
    # BLOCCO E (June 2026): explicit task_type/impact carried on the
    # Suggestion document so the schedule endpoint doesn't have to
    # re-derive from category. Populated by the engine's SuggestionDraft.
    suggested_task_type: TaskType = "routine"
    suggested_impact: TaskImpact = "optional"
    # Context snapshot at generation time — used for debugging and to allow
    # the frontend to render context-aware micro-copy without re-fetching.
    context: Dict[str, Any] = Field(default_factory=dict)
    # Default recurrence to propose when the user taps "Programma attività".
    # None means the UI must ask the user directly (weekly x1 default in
    # the modal). NB: this field is a *proposal*, NOT a gate. Whether the
    # user can convert a Suggestion into a Task is governed by `schedulable`.
    scheduling_hint: Optional[RecurrenceRule] = None
    # BLOCCO F (June 2026) — explicit "can become a Task?" flag. Ephemeral
    # suggestions (air-out, AQI stay-indoors, weather alerts) set this to
    # False; they are inspirational nudges outside the Task lifecycle.
    # Persisted so the frontend can decide independent of scheduling_hint.
    schedulable: bool = True
    state: SuggestionState = "active"
    scheduled_task_id: Optional[str] = None
    created_at: datetime = Field(default_factory=now_utc)
    last_shown_at: Optional[datetime] = None
    dismissed_at: Optional[datetime] = None
    # Statistics V2 (Nov 2026): timestamp of the active→scheduled transition.
    # Set only when the schedule write actually transitions a suggestion to
    # the `scheduled` state (idempotent: subsequent duplicate POSTs leave it
    # unchanged). Nullable so legacy rows are not retro-dated.
    scheduled_at: Optional[datetime] = None


class SuggestionScheduleRequest(BaseModel):
    """Body for POST /api/suggestions/{id}/schedule.

    The user can override the recurrence and task_type if they wish. The
    resulting Task inherits room_id/appliance_id from the Suggestion.

    BLOCCO E fix (June 2026): defaults MUST stay `None` here. If we
    defaulted to `"routine"` / `"optional"`, the endpoint's fallback
    chain (`payload.task_type or doc.suggested_task_type or …`) would
    always short-circuit on the pseudo-default and every maintenance /
    inspection suggestion would silently be downgraded to a routine
    Task at scheduling time — bypassing the explicit per-rule mapping.
    Keep these Optional[…] = None and let the endpoint decide.
    """
    recurrence: Optional[RecurrenceRule] = None
    task_type: Optional[TaskType] = None
    impact: Optional[TaskImpact] = None
    estimated_duration_min: Optional[int] = None


# ---------- Preferences (single-user, single row in "preferences" collection) ----------
# HouseProfile — 4 elegant levels (June 2026 rebrand)
#   minimalist  — bare essentials
#   relaxed     — light rhythm (was "relax")
#   balanced    — default
#   impeccable  — thorough (was "premium")
# Legacy values `relax` and `premium` are still accepted and mapped internally
# so existing accounts don't break.
HouseProfile = Literal["minimalist", "relaxed", "balanced", "impeccable", "relax", "premium"]

# DailyPace — 4 qualitative levels (replaces raw minute ranges)
#   minimum  — only the priorities
#   light    — a little each day
#   steady   — consistent rhythm
#   intense  — nothing left to chance
DailyPace = Literal["minimum", "light", "steady", "intense"]

# Robot config — single question with 3 states
#   none         — no robot
#   vacuum       — vacuum-only robot
#   vacuum_mop   — combo vacuum + mop robot
RobotType = Literal["none", "vacuum", "vacuum_mop"]

# Mapping helpers
def normalize_house_profile(v: Optional[str]) -> str:
    """Legacy → new profile mapping. Keeps backward compat with older DBs."""
    if v == "relax":
        return "relaxed"
    if v == "premium":
        return "impeccable"
    return v or "balanced"


PACE_TO_MINUTES: Dict[str, int] = {
    "minimum": 10,
    "light": 20,
    "steady": 35,
    "intense": 55,
}


def pace_to_minutes(pace: Optional[str], legacy_minutes: Optional[int] = None) -> int:
    if pace and pace in PACE_TO_MINUTES:
        return PACE_TO_MINUTES[pace]
    if legacy_minutes and legacy_minutes > 0:
        return max(5, int(legacy_minutes))
    return PACE_TO_MINUTES["steady"]


def minutes_to_pace(minutes: Optional[int]) -> str:
    m = int(minutes or 0)
    if m <= 12:
        return "minimum"
    if m <= 25:
        return "light"
    if m <= 40:
        return "steady"
    return "intense"


class Preferences(BaseModel):
    house_profile: HouseProfile = "balanced"
    daily_time_budget_min: int = 20   # legacy; kept for backward compat
    daily_pace: DailyPace = "light"    # new — qualitative pace (June 2026)
    robot_type: RobotType = "none"     # new — replaces has_robot flag
    onboarding_completed: bool = False
    # Location for weather/AI features. Populated at onboarding (manual city or
    # geolocation) so the AI Assistant always has a valid coordinate. Optional
    # for backward compat with pre-Block 8 databases.
    location: Optional[Dict[str, Any]] = None  # {lat, lon, label, country_code?}
    # Digital Twin composition — user-authored floorplan.
    # Schema: { placements: [{ room_id, gx, gy, w, h, rotation }], grid: {...} }
    # rooms collection is the source of truth for what rooms exist; this only
    # stores position/size/rotation. See /api/house-layout endpoints.
    house_layout: Optional[Dict[str, Any]] = None
    # Home features declared by the user (June 2026, "Racconta la tua casa" step).
    # Canonical keys: plants, garden, hedges, outdoor_furniture, car,
    # fireplace, barbecue, pool, curtains, sofa_covers.
    # Opt-in only: an empty list means the user has NOT declared anything
    # and the corresponding tasks are neither generated nor shown in the
    # Task Library.
    home_features: List[str] = []
    # Household composition (Phase 1, Oct 2026 — HomeTPM 1.1 Home Intelligence).
    # Adults + children broken down by age band. `household_size` legacy field
    # is kept but derived (adults_count + children_count) when both are set.
    # Children bands drive Rules Engine modifiers (robot vacuum frequency,
    # air filter priority, etc.). All fields optional for backward compat.
    adults_count: Optional[int] = None
    children_count: Optional[int] = None
    # Multi-select bands — e.g. ["0-3", "4-10"]. No names, no DOBs.
    children_age_bands: Optional[List[str]] = None
    updated_at: datetime = Field(default_factory=now_utc)


class PreferencesUpdate(BaseModel):
    house_profile: Optional[HouseProfile] = None
    daily_time_budget_min: Optional[int] = None
    daily_pace: Optional[DailyPace] = None
    robot_type: Optional[RobotType] = None
    location: Optional[Dict[str, Any]] = None
    onboarding_completed: Optional[bool] = None
    # UI language override. Frontend uses AsyncStorage as the primary source
    # of truth for language, but persisting it here lets us (a) reflect the
    # chosen locale on push notification templates, (b) survive full app
    # reinstalls when the account is signed in on another device.
    language: Optional[str] = None
    # Household context — used by the AI Assistant + scheduling engine.
    household_size: Optional[int] = None
    pet_counts: Optional[Dict[str, int]] = None
    # Home features (June 2026). Full replace semantics — client sends the
    # complete list. Used by "Impostazioni → La mia casa → Caratteristiche".
    home_features: Optional[List[str]] = None
    # House type visual (2026 pivot from Digital Twin). Purely decorative,
    # drives which Hero image is shown on the "La tua casa" tab. Independent
    # from the real rooms configured by the user.
    # DEPRECATED in Phase 1 (Oct 2026) — no longer collected during onboarding.
    # Preserved for backward compat; `/api/user/house-type` endpoints still
    # read/write it so existing users don't lose their saved choice.
    house_type: Optional[str] = None
    # Household composition (Phase 1, Oct 2026 — HomeTPM 1.1 Home Intelligence).
    adults_count: Optional[int] = None
    children_count: Optional[int] = None
    children_age_bands: Optional[List[str]] = None


class HouseTypeUpdate(BaseModel):
    house_type: str


# ---- Digital Twin layout ----------------------------------------------------
# Compositing rules — see /twin-editor screen. Coordinates are in "cells";
# each cell represents one grid unit. The canvas is dynamic — cols/rows are
# computed on read from the placements' bounding box, so a house with 10 rooms
# is not forced into the same grid as a house with 4.
class HouseLayoutPlacement(BaseModel):
    room_id: str
    # Grid coordinates. We ENFORCE non-negative values at the API boundary
    # because the isometric renderer only draws cells at `(gx>=0, gy>=0)`
    # and the modern editor clamps drags to that range. A tolerant model in
    # the past let a few legacy rows with `gx<0` slip in; the frontend now
    # sanitises those on load, and the backend rejects new ones outright.
    gx: int = Field(0, ge=0, le=100)
    gy: int = Field(0, ge=0, le=100)
    w: int = Field(1, ge=1, le=10)     # footprint width in cells
    h: int = Field(1, ge=1, le=10)     # footprint height in cells
    rotation: int = 0                  # 0/90/180/270 — reserved for future use


class HouseLayoutPayload(BaseModel):
    placements: List[HouseLayoutPlacement] = []


# Onboarding payload — client sends this after the wizard to bootstrap the account.
class OnboardingApply(BaseModel):
    house_profile: HouseProfile = "balanced"
    daily_time_budget_min: int = 20              # legacy
    daily_pace: Optional[DailyPace] = None       # preferred over daily_time_budget_min
    robot_type: RobotType = "none"               # new
    household_size: int = 1
    # HomeTPM 1.1 (Oct 2026) — adults + children with age bands.
    # When both adults_count and children_count are provided, household_size
    # is derived (= adults + children) so we never have contradictory data.
    adults_count: Optional[int] = None
    children_count: Optional[int] = None
    children_age_bands: Optional[List[str]] = None
    has_pets: bool = False               # deprecated (kept for backward compat)
    pet_counts: Optional[Dict[str, int]] = None  # {cats: N, dogs: N}
    room_keys: List[str] = []            # deprecated (kept for backward compat)
    room_counts: Optional[Dict[str, int]] = None  # {kitchen: 1, bedroom: 2, bathroom: 2, ...}
    appliance_keys: List[str] = []       # DEPRECATED — subset of PRESET_MAINTENANCE keys
                                         # (kept for backward-compat; still accepted for
                                         # legacy 1-per-type onboarding payloads)
    # NEO iter 44 (June 2026) — Multi-appliance support:
    #   `appliance_counts`  — how many instances of each category the user
    #                          has (e.g. {"ac": 3, "tv": 2}). Overrides
    #                          `appliance_keys` when present.
    #   `appliance_instances` — per-instance metadata: room mapping and
    #                          optional maintenance baseline.
    # Both fields are optional and additive; a client that hasn't been
    # updated for BLOCCO F+multi-instance still works via appliance_keys.
    appliance_counts: Optional[Dict[str, int]] = None
    appliance_instances: Optional[List[Dict[str, Any]]] = None
    # BLOCCO F (June 2026) — explicit appliance→room mapping produced by
    # the "Where do you keep your devices?" onboarding step. Key is the
    # appliance category key (e.g. "washer"), value is the room_key the
    # user assigned it to (e.g. "laundry", "bathroom"). When present,
    # this override wins over the legacy `default_room_key` heuristic.
    # Value may be an empty string / None to signal "unassigned" — the
    # appliance is then created without a room binding, exactly as if
    # the user hadn't gone through the step (backward compatible).
    # DEPRECATED in favour of `appliance_instances` for multi-instance
    # scenarios; still honoured when there's exactly one instance per
    # category_key.
    appliance_rooms: Optional[Dict[str, Optional[str]]] = None
    language: Optional[str] = None
    # Location for weather/AI features. Mandatory in new onboarding but optional
    # in this payload so pre-Block 8 clients still work.
    location: Optional[Dict[str, Any]] = None
    # Home features declared during onboarding (June 2026). Opt-in only.
    home_features: List[str] = []


# ---------- Helpers ----------
def strip_id(doc: Dict[str, Any]) -> Dict[str, Any]:
    if doc is None:
        return doc
    doc.pop("_id", None)
    return doc


def advance_next_due(current: datetime, rule: RecurrenceRule, from_date: Optional[datetime] = None) -> datetime:
    base = from_date or current
    if base.tzinfo is None:
        base = base.replace(tzinfo=timezone.utc)
    interval = max(1, rule.interval)
    if rule.frequency in ("daily", "custom_days"):
        return base + timedelta(days=interval)
    if rule.frequency == "weekly":
        return base + timedelta(weeks=interval)
    if rule.frequency == "monthly":
        month = base.month - 1 + interval
        year = base.year + month // 12
        month = month % 12 + 1
        day = min(base.day, 28)
        return base.replace(year=year, month=month, day=day)
    if rule.frequency == "yearly":
        return base.replace(year=base.year + interval)
    return base + timedelta(days=interval)


def _recurrence_interval_days(rule: Any) -> int:
    """Approximate a RecurrenceRule (or dict) as calendar days.

    Used to schedule the *first* next_due of a brand-new task so it lands one
    full cycle in the future, never in the immediate past/present.
    """
    if isinstance(rule, dict):
        freq = rule.get("frequency", "weekly")
        interval = max(1, int(rule.get("interval", 1)))
    else:
        freq = getattr(rule, "frequency", "weekly")
        interval = max(1, int(getattr(rule, "interval", 1)))
    if freq == "daily":
        return interval
    if freq == "weekly":
        return interval * 7
    if freq == "custom_days":
        return interval
    if freq == "monthly":
        return interval * 30
    if freq == "yearly":
        return interval * 365
    return interval * 7  # safe fallback


def initial_next_due_offset(rule: Any) -> int:
    """Day 0 rule: a newly created recurring task is due at `baseline + full
    recurrence interval` — never in the same day (which would show as overdue
    to a brand-new user). Minimum offset is 1 day so daily tasks land tomorrow.
    """
    return max(1, _recurrence_interval_days(rule))


def _schedule_anchor() -> datetime:
    """Baseline used to compute `next_due` for freshly-created tasks.

    We snap to 09:00 UTC to keep due dates on a clean human-friendly time,
    but we always move forward when the current instant is already past
    today's 09:00 — otherwise `today + 1d` would land in ~10 hours instead
    of a full day ahead (violates the Day 0 contract).
    """
    now = now_utc()
    anchor = now.replace(hour=9, minute=0, second=0, microsecond=0)
    if anchor <= now:
        anchor = anchor + timedelta(days=1)
    return anchor


def parse_dt(v: Any) -> Optional[datetime]:
    if v is None:
        return None
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    if isinstance(v, str):
        try:
            dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except Exception:
            return None
    return None


def _serialize(doc: Dict[str, Any], keys: List[str]) -> Dict[str, Any]:
    doc = strip_id(dict(doc))
    for k in keys:
        if k in doc and isinstance(doc[k], datetime):
            doc[k] = iso(doc[k])
    return doc


def serialize_task(d): return _serialize(d, ["next_due", "last_completed_at", "created_at", "last_postponed_at", "baseline_last_maintenance_at"])
def serialize_completion(d): return _serialize(d, ["completed_at"])
def serialize_room(d): return _serialize(d, ["created_at"])
def serialize_appliance(d): return _serialize(d, ["purchase_date", "warranty_expiry", "created_at"])


def serialize_timeline_entry(d):
    d = dict(d)
    if isinstance(d.get("date"), datetime):
        d["date"] = iso(d["date"])
    return d


# ---------- Seeding ----------
DEFAULT_ROOMS = [
    {"name": "Kitchen", "key": "kitchen", "icon": "restaurant-outline", "color": "#FF9500"},
    {"name": "Bathroom", "key": "bathroom", "icon": "water-outline", "color": "#5AC8FA"},
    {"name": "Bedroom", "key": "bedroom", "icon": "bed-outline", "color": "#AF52DE"},
    {"name": "Living Room", "key": "living_room", "icon": "tv-outline", "color": "#248A59"},
    {"name": "Laundry", "key": "laundry", "icon": "shirt-outline", "color": "#FF3B30"},
    {"name": "Garage", "key": "garage", "icon": "car-outline", "color": "#8E8E93"},
    {"name": "Garden", "key": "garden", "icon": "leaf-outline", "color": "#34C759"},
    {"name": "Balcony", "key": "balcony", "icon": "sunny-outline", "color": "#FF9F0A"},
    # New room types (June 2026 — Block 6 "Smart Rooms")
    {"name": "Studio", "key": "studio", "icon": "book-outline", "color": "#5856D6"},
    {"name": "Cellar", "key": "cellar", "icon": "wine-outline", "color": "#8E8E93"},
    {"name": "Attic", "key": "attic", "icon": "triangle-outline", "color": "#A2845E"},
    # Loft (June 2026, "Solaio") — non-habitable storage attic. Shares
    # preset behavior with attic (ventilation + dust). Named separately
    # because in Italian usage the two are distinct.
    {"name": "Loft", "key": "loft", "icon": "triangle-outline", "color": "#8E6E4E"},
    {"name": "Terrace", "key": "terrace", "icon": "sunny-outline", "color": "#FFCC00"},
    {"name": "Storage", "key": "storage", "icon": "cube-outline", "color": "#78716C"},
    {"name": "Entryway", "key": "entryway", "icon": "walk-outline", "color": "#059669"},
    {"name": "Dining Room", "key": "dining", "icon": "restaurant-outline", "color": "#DC2626"},
    # Pool (Sep 2026 — Home Features → real structure refactor).
    # Physical outdoor space so it belongs alongside garden/terrace/balcony
    # rather than in a separate "features" checklist. When the user checks
    # "pool" in the onboarding features step we now create this room
    # idempotently (see onboarding_apply below).
    {"name": "Pool", "key": "pool", "icon": "water-outline", "color": "#00A2E8"},
]

# Room-key → derived feature. Ties `preferences.home_features` semantics to
# the real "My Home" structure so a garden or a pool declared as a room
# automatically activates any task preset that `requires: [garden|pool]`.
# STRICT semantics (Sep 2026 policy): only inferences that are semantically
# certain. Owning a garage does NOT imply owning a car; having a terrace
# does NOT imply having outdoor furniture; therefore those mappings are
# intentionally OMITTED here.
ROOM_TO_FEATURE: Dict[str, str] = {
    "garden": "garden",
    "pool": "pool",
}

# Room-type-specific task presets. When the user creates a NEW room via
# POST /api/rooms and provides a matching `key`, we auto-generate these
# tasks so the new room doesn't stay empty. Same pattern as onboarding but
# scoped to a single room. Each task uses a preset `key` so labels + checklists
# stay translatable via i18n.
# BLOCCO C — Riclassificazione (June 2026). Il catalog ROOM_TASK_PRESETS è
# stato ridotto radicalmente: TUTTE le pulizie ordinarie (vacuum, mop, dust,
# sweep, wipe, deep-clean, change-towels, air-out, ecc.) sono uscite dal
# dominio "Task auto-generati" e vivono ora nel Suggestions Engine
# (suggestions_engine.py) che le suggerisce contestualmente in base a
# stagione/meteo/cleaning-level/history senza penalizzare la Home Health
# Score se skippate.
#
# In questo dict restano SOLO:
#   • Manutenzioni strutturali della stanza (task_type="maintenance")
#   • Ispezioni periodiche della stanza (task_type="inspection")
#
# Le manutenzioni degli elettrodomestici NON stanno qui — vivono in
# MAINTENANCE_SUGGESTIONS keyed by appliance category.
ROOM_TASK_PRESETS: Dict[str, List[Dict[str, Any]]] = {
    "kitchen": [
        # Nov 2026 · 1.1 — Single high-value routine that prevents real waste.
        # Marked `routine` + `optional` so it never penalises Health Score.
        {"key": "check_pantry_expiry", "name": "Check pantry expiry dates",
         "category": "maintenance", "task_type": "routine",
         "icon": "cube-outline",
         "recurrence": {"frequency": "monthly", "interval": 1},
         "estimated_duration_min": 10, "difficulty": "easy",
         "safety_tips": [
             "Discard anything mouldy — do not taste or smell closely",
             "Seal expired food in a bag before binning to avoid pests",
         ],
         "checklist": [
             {"key": "pantry_rotate_stock", "label": "Bring older items to the front", "mandatory": False},
             {"key": "pantry_discard_expired", "label": "Discard anything past its date", "mandatory": True},
             {"key": "pantry_note_restock", "label": "Note what to restock", "mandatory": False},
         ]},
    ],
    "bathroom": [
        {"key": "descale_shower_head", "name": "Descale shower head & faucets",
         "category": "maintenance", "task_type": "maintenance",
         "icon": "water-outline",
         "recurrence": {"frequency": "monthly", "interval": 1},
         "estimated_duration_min": 20, "difficulty": "medium",
         "tools": ["Adjustable wrench or hand grip", "Old toothbrush or soft brush", "Towel"],
         "products": ["Limescale remover", "White vinegar (alternative)"],
         "safety_tips": [
             "If the shower head is stuck, do not force it — soak the base in warm water first",
             "Wear gloves when handling limescale remover; avoid eye contact",
             "Rinse thoroughly so no descaler is left on the first use",
         ],
         "checklist": [
             {"key": "remove_shower_head", "label": "Detach shower head", "mandatory": True},
             {"key": "soak_descaler", "label": "Soak in descaler", "mandatory": True},
             {"key": "rinse_reinstall", "label": "Rinse & reinstall", "mandatory": True},
         ]},
        {"key": "clean_bath_drain", "name": "Clean shower & sink drain",
         "category": "maintenance", "task_type": "inspection",
         "icon": "swap-vertical-outline",
         "recurrence": {"frequency": "monthly", "interval": 1},
         "estimated_duration_min": 10, "difficulty": "easy",
         "tools": ["Rubber gloves", "Hair catcher or small hook"],
         "products": ["Baking soda", "White vinegar", "Hot (not boiling) water"],
         "safety_tips": [
             "Never mix bleach-based drain cleaners with vinegar or ammonia",
             "If the drain is completely blocked, stop and call a plumber — forcing may crack old pipes",
         ],
         "checklist": [
             {"key": "remove_hair", "label": "Remove hair from strainer", "mandatory": True},
             {"key": "flush_drain", "label": "Flush with hot water & baking soda", "mandatory": True},
         ]},
    ],
    "bedroom": [
        {"key": "rotate_mattress", "name": "Rotate mattress",
         "category": "maintenance", "task_type": "maintenance",
         "icon": "sync-outline",
         "recurrence": {"frequency": "monthly", "interval": 3},
         "estimated_duration_min": 10, "difficulty": "medium",
         "safety_tips": [
             "King/queen mattresses need two people — never lift a heavy mattress alone",
             "Bend from the knees, not the back; wear closed shoes",
             "Clear the floor around the bed first to avoid tripping",
         ],
         "checklist": [
             {"key": "strip_mattress_rotate", "label": "Strip the mattress", "mandatory": True},
             {"key": "rotate_180", "label": "Rotate 180° (or flip if reversible)", "mandatory": True},
             {"key": "remake_bed", "label": "Remake the bed", "mandatory": True},
         ]},
    ],
    "cellar": [
        {"key": "check_cellar_humidity", "name": "Check humidity level",
         "category": "maintenance", "task_type": "inspection",
         "icon": "water-outline",
         "recurrence": {"frequency": "monthly", "interval": 1},
         "estimated_duration_min": 5, "difficulty": "easy",
         "tools": ["Hygrometer", "Flashlight"],
         "safety_tips": [
             "If you smell strong mould or see black spots, wear an FFP2 mask and ventilate before entering",
             "Do NOT dry-dust visible mould — moist cloth only, to avoid spreading spores",
         ],
         "checklist": [
             {"key": "read_hygrometer", "label": "Read the hygrometer", "mandatory": True},
             {"key": "check_dampness", "label": "Check for dampness on walls", "mandatory": True},
             {"key": "ventilate_cellar", "label": "Ventilate if needed", "mandatory": False},
         ]},
        {"key": "check_stored_items", "name": "Inspect stored items",
         "category": "maintenance", "task_type": "inspection",
         "icon": "cube-outline",
         "recurrence": {"frequency": "monthly", "interval": 6},
         "estimated_duration_min": 20, "difficulty": "easy",
         "tools": ["Flashlight", "Work gloves", "Dust mask (if dusty)"],
         "safety_tips": [
             "Rodent droppings → mask and gloves ON before touching anything",
             "Lift heavy boxes with your legs, not your back; stack no higher than shoulder level",
             "If you spot wasp/hornet nests, STOP and call a professional — do not disturb them",
         ],
         "checklist": [
             {"key": "check_moisture_damage", "label": "Check for moisture damage", "mandatory": True},
             {"key": "check_pests", "label": "Look for pest signs", "mandatory": True},
             {"key": "reorganize_boxes", "label": "Reorganize boxes if needed", "mandatory": False},
         ]},
    ],
    "attic": [
        {"key": "check_attic_ventilation", "name": "Check attic ventilation",
         "category": "maintenance", "task_type": "inspection",
         "icon": "cog-outline",
         "recurrence": {"frequency": "monthly", "interval": 6},
         "estimated_duration_min": 15, "difficulty": "medium",
         "tools": ["Flashlight", "Dust mask (FFP2 recommended)", "Stable ladder", "Phone (for photos of any damage)"],
         "safety_tips": [
             "Never go into an attic alone — have someone within earshot in case of a fall",
             "Walk only on joists or marked boards; drywall underneath will NOT support your weight",
             "If you see suspected asbestos insulation (grey crumbly fibres), stop — do not disturb and call a specialist",
             "Watch for wasp nests before using a flashlight close to the roofline",
         ],
         "checklist": [
             {"key": "inspect_vents", "label": "Inspect vents", "mandatory": True},
             {"key": "check_insulation", "label": "Check the insulation", "mandatory": True},
             {"key": "look_for_leaks", "label": "Look for water leaks", "mandatory": True},
         ]},
    ],
    # loft (Solaio, IT usage) — mirrors attic ventilation inspection.
    "loft": [
        {"key": "check_attic_ventilation", "name": "Check loft ventilation",
         "category": "maintenance", "task_type": "inspection",
         "icon": "cog-outline",
         "recurrence": {"frequency": "monthly", "interval": 6},
         "estimated_duration_min": 15, "difficulty": "medium",
         "tools": ["Flashlight", "Dust mask (FFP2 recommended)", "Stable ladder", "Phone (for photos of any damage)"],
         "safety_tips": [
             "Never go into a loft alone — have someone within earshot in case of a fall",
             "Walk only on joists or marked boards; drywall underneath will NOT support your weight",
             "If you see suspected asbestos insulation (grey crumbly fibres), stop — do not disturb and call a specialist",
             "Watch for wasp nests before using a flashlight close to the roofline",
         ],
         "checklist": [
             {"key": "inspect_vents", "label": "Inspect vents", "mandatory": True},
             {"key": "check_insulation", "label": "Check the insulation", "mandatory": True},
             {"key": "look_for_leaks", "label": "Look for water leaks", "mandatory": True},
         ]},
    ],
    # BLOCCO C removals (June 2026):
    #   kitchen, living_room, studio, terrace, laundry, storage, entryway,
    #   dining, garage, garden, balcony  → NO auto-generated Task.
    # Every entry in these rooms was an ordinary cleaning/routine. They are
    # now surfaced by suggestions_engine.py (contextual) or become Tasks
    # only when the user explicitly schedules a Suggestion (BLOCCO E).
    #
    # NB: `clean_washer_gasket` and `clean_detergent_drawer` moved to the
    # appliance catalog (MAINTENANCE_SUGGESTIONS["washer"]) — they are
    # maintenance of the washing MACHINE, not of the laundry ROOM. Room
    # existence must never imply appliance ownership.
}


def _preset_task_type(preset: Dict[str, Any]) -> str:
    """Return the explicit `task_type` declared on the preset.

    BLOCCO C fail-fast contract (June 2026):
    Every preset in ROOM_TASK_PRESETS / MAINTENANCE_SUGGESTIONS / PET_TASKS
    MUST declare `task_type` ∈ {maintenance, routine, inspection}. If a
    preset is missing this field we raise loudly during development so
    the bug is impossible to miss, rather than silently classifying a
    maintenance as a routine (or vice versa) and poisoning the Home
    Health Score.

    Callers that create a Task directly (i.e. NOT via a preset dict) must
    pass `task_type` explicitly on the Task/TaskCreate constructor —
    Pydantic will refuse a missing value.
    """
    explicit = preset.get("task_type")
    if explicit in ("maintenance", "routine", "inspection"):
        return explicit
    raise ValueError(
        f"preset missing explicit task_type: key={preset.get('key')!r} "
        f"name={preset.get('name') or preset.get('default_name')!r}. "
        f"Every preset must declare task_type ∈ maintenance|routine|inspection."
    )


def generate_tasks_for_room(room_id: str, room_key: str, profile: str = "balanced", features: Optional[set] = None) -> List[Dict[str, Any]]:
    """Build (but don't persist) the initial task list for a new room based on
    its type. The caller inserts them into the DB. Frequencies are scaled by
    the current house profile so a brand-new room joins the household rhythm.

    Feature gate (June 2026): presets with a `requires` list are only
    included when ALL required feature keys are present in `features`.
    """
    profile = normalize_house_profile(profile)
    presets = ROOM_TASK_PRESETS.get(room_key, [])
    features = features or set()
    tasks: List[Dict[str, Any]] = []
    today = _schedule_anchor()
    for idx, p in enumerate(presets):
        if not preset_is_active(p, features):
            continue
        # House Style V2: CORE presets keep their catalog frequency, only
        # OPTIONAL presets are modulated by the house profile.
        recurrence = recurrence_for_impact(p["recurrence"], profile, p.get("impact", "core"))
        checklist = [ChecklistItem(**c) for c in p.get("checklist", [])]
        # Day 0 rule: schedule the first occurrence a full recurrence cycle
        # ahead. A tiny idx-based nudge keeps identical-cycle tasks from
        # piling on the same day, but never pulls anything backward.
        base_offset = initial_next_due_offset(recurrence)
        task = Task(
            key=p.get("key"),
            name=p["name"],
            room_id=room_id,
            category=p.get("category", "cleaning"),
            icon=p.get("icon", "sparkles-outline"),
            frequency_label=f"{recurrence['frequency']} x{recurrence['interval']}",
            recurrence=RecurrenceRule(**recurrence),
            estimated_duration_min=p.get("estimated_duration_min", 15),
            difficulty=p.get("difficulty", "easy"),
            # HARDENING PASS 2 (Jun 2026) — persist tools/products/safety_tips
            # on the Task so the mini-SOP has substance in the UI (same fix
            # as for appliance maintenance below). Localization happens on
            # the client via i18n keyed on `task.key`; this list is the
            # fallback that keeps content visible even in untranslated
            # locales.
            products=list(p.get("products") or []),
            tools=list(p.get("tools") or []),
            safety_tips=list(p.get("safety_tips") or []),
            checklist=checklist,
            robot_capability=p.get("robot_capability"),
            execution_mode="manual",
            next_due=today + timedelta(days=base_offset + idx),
            auto_generated=True,
            task_type=_preset_task_type(p),
            impact=p.get("impact", "core"),
            requires=p.get("requires"),
        )
        tasks.append(task.model_dump())
    return tasks

DEFAULT_TASKS = [
    {"key": "vacuum_living_room", "name": "Vacuum Living Room", "room": "Living Room", "category": "cleaning", "icon": "sparkles-outline",
     "robot_capability": "vacuum",
     "frequency_label": "Every 2 days", "recurrence": {"frequency": "custom_days", "interval": 2},
     "estimated_duration_min": 15, "difficulty": "easy",
     "products": [], "tools": ["Vacuum cleaner"],
     "safety_tips": ["Unplug electronics before vacuuming near them"],
     "checklist": [
        {"key": "move_furniture", "label": "Move chairs and small furniture", "mandatory": True},
        {"key": "vacuum_skirting", "label": "Vacuum along skirting boards", "mandatory": True},
        {"key": "vacuum_floor", "label": "Vacuum open floor area", "mandatory": True},
        {"key": "empty_dust", "label": "Empty dust container", "mandatory": False},
     ], "next_due_offset_days": 0},
    {"key": "vacuum_bedroom", "name": "Vacuum Bedroom", "room": "Bedroom", "category": "cleaning", "icon": "bed-outline",
     "robot_capability": "vacuum",
     "frequency_label": "Weekly", "recurrence": {"frequency": "weekly", "interval": 1},
     "estimated_duration_min": 10, "difficulty": "easy",
     "products": [], "tools": ["Vacuum cleaner"],
     "safety_tips": [],
     "checklist": [
        {"key": "clear_floor", "label": "Clear objects from the floor", "mandatory": True},
        {"key": "vacuum_under_bed", "label": "Vacuum under the bed", "mandatory": True},
        {"key": "vacuum_floor", "label": "Vacuum open floor area", "mandatory": True},
     ], "next_due_offset_days": 2},
    {"key": "mop_floors", "name": "Mop Floors", "room": "Kitchen", "category": "cleaning", "icon": "water-outline",
     "robot_capability": "mop",
     "frequency_label": "Twice a week", "recurrence": {"frequency": "custom_days", "interval": 3},
     "estimated_duration_min": 20, "difficulty": "medium",
     "products": ["Neutral floor detergent"], "tools": ["Bucket", "Microfiber mop"],
     "safety_tips": ["Place wet-floor sign", "Rinse mop after use"],
     "checklist": [
        {"key": "move_chairs", "label": "Move chairs", "mandatory": True},
        {"key": "vacuum_first", "label": "Vacuum first", "mandatory": True},
        {"key": "prepare_mop", "label": "Prepare mop with correct detergent", "mandatory": True},
        {"key": "mop_direction", "label": "Mop following floor direction", "mandatory": True},
        {"key": "let_dry", "label": "Let dry fully", "mandatory": True},
        {"key": "store_equipment", "label": "Store equipment", "mandatory": False},
     ], "next_due_offset_days": 1},
    {"key": "deep_clean_bathroom", "name": "Deep Clean Bathroom", "room": "Bathroom", "category": "cleaning", "icon": "sparkles-outline",
     "frequency_label": "Every Sunday", "recurrence": {"frequency": "weekly", "interval": 1},
     "estimated_duration_min": 40, "difficulty": "hard",
     "products": ["Bathroom disinfectant", "Limescale remover"],
     "tools": ["Rubber gloves", "Scrub brush", "Microfiber cloths"],
     "safety_tips": ["Ventilate the room", "Wear gloves", "Never mix bleach and ammonia"],
     "checklist": [
        {"key": "ventilate", "label": "Ventilate the room", "mandatory": True},
        {"key": "clean_toilet", "label": "Clean toilet bowl and seat", "mandatory": True},
        {"key": "scrub_shower", "label": "Scrub shower and tub", "mandatory": True},
        {"key": "clean_sink", "label": "Clean sink and faucet", "mandatory": True},
        {"key": "wipe_mirror", "label": "Wipe mirror", "mandatory": True},
        {"key": "mop_floor", "label": "Mop floor", "mandatory": True},
     ], "next_due_offset_days": 2},
    {"key": "change_bed_sheets", "name": "Change Bed Sheets", "room": "Bedroom", "category": "cleaning", "icon": "bed-outline",
     "frequency_label": "Every 14 days", "recurrence": {"frequency": "custom_days", "interval": 14},
     "estimated_duration_min": 10, "difficulty": "easy",
     "checklist": [
        {"key": "strip_sheets", "label": "Strip old sheets", "mandatory": True},
        {"key": "put_fresh", "label": "Put on fresh sheets", "mandatory": True},
        {"key": "change_pillowcases", "label": "Change pillowcases", "mandatory": True},
     ], "next_due_offset_days": 3},
    {"key": "clean_windows", "name": "Clean Windows", "room": "Living Room", "category": "cleaning", "icon": "browsers-outline",
     "frequency_label": "Every 3 months", "recurrence": {"frequency": "monthly", "interval": 3},
     "estimated_duration_min": 45, "difficulty": "medium",
     "products": ["Glass cleaner"], "tools": ["Squeegee", "Microfiber cloth"],
     "safety_tips": ["Do not lean out of windows"],
     "checklist": [
        {"key": "dust_frames", "label": "Dust window frames", "mandatory": True},
        {"key": "spray_glass", "label": "Spray glass cleaner", "mandatory": True},
        {"key": "squeegee", "label": "Squeegee top to bottom", "mandatory": True},
        {"key": "wipe_edges", "label": "Wipe edges dry", "mandatory": True},
     ], "next_due_offset_days": 10},
    {"key": "replace_hvac_filter", "name": "Replace HVAC Filter", "room": "Living Room", "category": "maintenance", "icon": "cog-outline",
     "frequency_label": "Every 6 months", "recurrence": {"frequency": "monthly", "interval": 6},
     "estimated_duration_min": 15, "difficulty": "medium",
     "products": ["Replacement filter"], "tools": ["Screwdriver"],
     "safety_tips": ["Turn off HVAC before service"],
     "checklist": [
        {"key": "turn_off_hvac", "label": "Turn off HVAC unit", "mandatory": True},
        {"key": "remove_filter", "label": "Remove old filter", "mandatory": True},
        {"key": "insert_filter", "label": "Insert new filter matching airflow arrow", "mandatory": True},
        {"key": "turn_on_hvac", "label": "Turn HVAC back on", "mandatory": True},
     ], "next_due_offset_days": 30},
    {"key": "wipe_kitchen_counters", "name": "Wipe Kitchen Counters", "room": "Kitchen", "category": "cleaning", "icon": "restaurant-outline",
     "frequency_label": "Daily", "recurrence": {"frequency": "daily", "interval": 1},
     "estimated_duration_min": 5, "difficulty": "easy",
     "products": ["Kitchen degreaser"], "tools": ["Microfiber cloth"],
     "checklist": [
        {"key": "clear_counters", "label": "Clear counters", "mandatory": True},
        {"key": "spray_degreaser", "label": "Spray degreaser", "mandatory": True},
        {"key": "wipe_surfaces", "label": "Wipe surfaces", "mandatory": True},
        {"key": "dry_cloth", "label": "Dry with clean cloth", "mandatory": False},
     ], "next_due_offset_days": 0},
]


async def seed_if_empty():
    if await db.rooms.count_documents({}) == 0:
        rooms_by_name: Dict[str, str] = {}
        for r in DEFAULT_ROOMS:
            room = Room(name=r["name"], key=r.get("key"), icon=r["icon"], color=r["color"])
            await db.rooms.insert_one(room.model_dump())
            rooms_by_name[r["name"]] = room.id
        if await db.tasks.count_documents({}) == 0:
            today = _schedule_anchor()
            for idx, t in enumerate(DEFAULT_TASKS):
                data = dict(t)
                # Day 0 rule (June 2026): the legacy preset offsets (0-30 days
                # spread) produced overdue tasks on day 0 for brand-new users.
                # The recurrence-based offset schedules the first occurrence a
                # full cycle ahead, with a tiny idx nudge to avoid pile-ups.
                data.pop("next_due_offset_days", None)
                base_offset = initial_next_due_offset(data["recurrence"])
                offset = base_offset + idx
                room_name = data.pop("room", None)
                room_id = rooms_by_name.get(room_name) if room_name else None
                task = Task(
                    key=data.get("key"),
                    name=data["name"],
                    room_id=room_id,
                    category=data.get("category", "cleaning"),
                    icon=data.get("icon", "sparkles-outline"),
                    frequency_label=data.get("frequency_label", "Weekly"),
                    recurrence=RecurrenceRule(**data["recurrence"]),
                    estimated_duration_min=data.get("estimated_duration_min", 15),
                    difficulty=data.get("difficulty", "easy"),
                    products=data.get("products", []),
                    tools=data.get("tools", []),
                    safety_tips=data.get("safety_tips", []),
                    checklist=[ChecklistItem(**c) for c in data.get("checklist", [])],
                    robot_capability=data.get("robot_capability"),
                    execution_mode="manual",
                    next_due=today + timedelta(days=offset),
                )
                await db.tasks.insert_one(task.model_dump())

    # Indexes (idempotent)
    await db.tasks.create_index("next_due")
    await db.tasks.create_index("room_id")
    await db.tasks.create_index("appliance_id")
    await db.tasks.create_index("task_type")
    await db.completions.create_index([("task_id", 1), ("completed_at", -1)])
    await db.appliances.create_index("room_id")
    await db.appliances.create_index("qr_token", unique=True, sparse=True)
    await db.appliances.create_index("created_at")
    # Suggestions collection (Opzione 2 refactor). Deduplication is enforced
    # in the engine on (source, key, room_id, appliance_id) — a partial
    # unique index would need $type checks for optional fields, so we keep
    # standard non-unique indexes here and rely on engine-level dedup.
    await db.suggestions.create_index([("state", 1), ("created_at", -1)])
    await db.suggestions.create_index("key")
    await db.suggestions.create_index("room_id")
    await db.suggestions.create_index("appliance_id")
    await db.suggestions.create_index("last_shown_at")

    # AI quota/usage collections (Sept 2026).
    try:
        import ai_quota as _aiq_boot
        await _aiq_boot.ensure_indexes(db)
    except Exception:
        logging.exception("ai_quota.ensure_indexes failed (non-fatal)")

    # Home Intelligence insights (Phase 2, Oct 2026 — HomeTPM 1.1).
    # Partial unique index on identity hash in state in {active, snoozed}
    # prevents concurrent duplicates. Secondary index for list queries.
    try:
        await db.home_insights.create_index(
            [("home_id", 1), ("state", 1), ("created_at", -1)],
            name="hi_home_state_created",
        )
        await db.home_insights.create_index(
            [("identity", 1)],
            unique=True,
            partialFilterExpression={"state": {"$in": ["active", "snoozed"]}},
            name="hi_identity_active_unique",
        )
        await db.home_insights.create_index(
            [("expires_at", 1)],
            expireAfterSeconds=0,
            partialFilterExpression={"expires_at": {"$exists": True}},
            name="hi_ttl_expires",
        )
    except Exception:
        logging.exception("home_insights indexes failed (non-fatal)")

    # Home Intelligence state (Phase 3, Nov 2026 — HomeTPM 1.1).
    # Singleton per home. Persists `last_fingerprint`, `last_ai_eval_at`,
    # `ai_calls_date`, `ai_calls_count`, `fingerprint_version` so that the
    # daily hard cap + fingerprint change detection survive backend / app
    # restarts. Everything server-side; the frontend never writes here.
    try:
        await db.intelligence_state.create_index("home_id", unique=True, name="is_home_unique")
    except Exception:
        logging.exception("intelligence_state indexes failed (non-fatal)")

    # B7 — Progressive Home Knowledge (June 2026). One row per (home_id,
    # field_key); the resolver updates `last_asked_at` here and the API
    # writes value/state when the user answers/declines/clears.
    try:
        await db.household_context.create_index(
            [("home_id", 1), ("field_key", 1)],
            unique=True, name="hc_home_field_unique",
        )
    except Exception:
        logging.exception("household_context indexes failed (non-fatal)")


# ---------- Maintenance suggestions catalog ----------
MAINTENANCE_SUGGESTIONS: Dict[str, List[Dict[str, Any]]] = {
    "ac": [
        {"name_key": "clean_ac_filters", "default_name": "Clean AC filters", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 15, "difficulty": "easy",
         "checklist": ["Turn off the unit", "Remove the filters", "Wash and dry", "Reinstall"], "tools": ['Vacuum cleaner', 'Soft cloth', 'Mild soap'], "products": ['Lukewarm water', 'Neutral detergent'], "safety_tips": ['Turn off the AC at the wall before opening', 'Never spray water near electrical parts', 'Let filters dry completely before reinstalling']},
        {"name_key": "sanitize_ac", "default_name": "Sanitize AC coils", "task_type": "maintenance",
         "recurrence": {"frequency": "yearly", "interval": 1}, "duration": 60, "difficulty": "medium",
         "checklist": ["Turn off breaker", "Access coils", "Apply sanitizer", "Rinse & dry"],
         "tools": ['Soft brush', 'Microfiber cloth', 'Protective gloves'],
         "products": ['AC coil sanitizer (no-rinse recommended)'],
         "safety_tips": ['Always cut power at the breaker before opening the unit', 'Never spray cleaner on electrical components', 'Call a certified technician if coils are visibly damaged']},
        {"name_key": "check_ac_drainage", "default_name": "Check AC drainage", "task_type": "inspection",
         "recurrence": {"frequency": "monthly", "interval": 3}, "duration": 10, "difficulty": "easy",
         "checklist": ["Locate drain line", "Flush with warm water", "Check for leaks", "Verify tray is dry"],
         "tools": ['Flashlight', 'Small funnel'],
         "products": ['Warm water'],
         "safety_tips": ['Place a towel under the drain tray to catch spills', 'If water keeps backing up, stop and call a technician']},
    ],
    "washer": [
        {"name_key": "wash_drum_clean", "default_name": "Drum self-clean cycle", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 90, "difficulty": "easy",
         "checklist": ["Empty drum", "Add drum cleaner", "Run hot self-clean cycle"],
         "tools": [],
         "products": ['Washing machine drum cleaner or white vinegar (250 ml)'],
         "safety_tips": ['Run the cycle with the drum empty — never with laundry inside', 'Keep children away while the hot cycle runs']},
        {"name_key": "clean_lint_filter", "default_name": "Clean lint / pump filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "easy",
         "checklist": ["Place towel below", "Unscrew filter", "Rinse and reinstall"],
         "tools": ['Shallow tray or towel', 'Microfiber cloth'],
         "products": ['Warm water'],
         "safety_tips": ['The pump filter holds water — place a towel/tray underneath', 'Reinstall tightly to avoid leaks on the next wash']},
        {"name_key": "check_washer_hoses", "default_name": "Check washer hoses", "task_type": "inspection",
         "recurrence": {"frequency": "monthly", "interval": 6}, "duration": 15, "difficulty": "medium",
         "checklist": ["Turn off water supply", "Inspect hoses for cracks", "Tighten connections", "Turn water back on"], "tools": ['Flashlight', 'Adjustable wrench'], "products": [], "safety_tips": ['Shut off water supply before inspecting', 'If a hose shows cracks or bulges, replace it — do not patch']},
        # Moved from ROOM_TASK_PRESETS["laundry"] in BLOCCO C — these are
        # maintenance of the washing MACHINE, not of the laundry ROOM.
        {"name_key": "clean_washer_gasket", "default_name": "Wipe washer gasket", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Wipe the rubber gasket", "Leave the door open to dry"], "tools": ['Microfiber cloth', 'Soft brush'], "products": ['Warm soapy water', 'White vinegar (optional)'], "safety_tips": ['Avoid harsh bleach near rubber seals', 'Leave the door open after cleaning so it dries fully']},
        {"name_key": "clean_detergent_drawer", "default_name": "Clean detergent drawer", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "easy",
         "checklist": ["Remove the drawer", "Scrub with warm water", "Dry & reinstall"],
         "tools": ['Soft brush', 'Microfiber cloth'],
         "products": ['Warm soapy water'],
         "safety_tips": ['Avoid harsh bleach on painted or plastic parts', 'Dry fully before reinstalling to prevent mold']},
    ],
    "dryer": [
        {"name_key": "clean_lint_dryer", "default_name": "Clean lint trap", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 3, "difficulty": "easy",
         "checklist": ["Remove lint trap", "Clear the lint", "Reinstall"],
         "tools": [],
         "products": [],
         "safety_tips": ['A clogged lint trap is the #1 cause of dryer fires — clean it every load', 'Never run the dryer without the lint trap installed']},
        {"name_key": "clean_dryer_vent", "default_name": "Clean dryer vent", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 6}, "duration": 30, "difficulty": "medium",
         "checklist": ["Unplug the dryer", "Detach vent hose", "Vacuum lint", "Reattach & verify airflow"],
         "tools": ['Vacuum with crevice tool', 'Screwdriver'],
         "products": [],
         "safety_tips": ['Unplug the dryer before pulling it from the wall', 'For gas dryers, do not disconnect the gas line — call a technician', 'Rigid metal duct lasts longer and is safer than foil flex']},
    ],
    "fridge": [
        {"name_key": "clean_fridge_coils", "default_name": "Clean condenser coils", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 6}, "duration": 20, "difficulty": "medium",
         "checklist": ["Unplug fridge", "Vacuum coils", "Wipe down", "Plug back in"],
         "tools": ['Vacuum with brush attachment', 'Microfiber cloth'],
         "products": [],
         "safety_tips": ['Always unplug the fridge before touching the coils', 'Pull the fridge gently — the floor can scratch easily']},
        {"name_key": "clean_fridge_interior", "default_name": "Deep clean interior", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 30, "difficulty": "easy",
         "checklist": ["Empty shelves", "Wash with mild soap", "Dry and restock"],
         "tools": ['Soft sponge', 'Microfiber cloth'],
         "products": ['Warm water + baking soda (1 tbsp per litre)'],
         "safety_tips": ['Keep perishables in a cooler while you clean', 'Avoid bleach near food surfaces — baking soda is safer']},
        {"name_key": "check_fridge_seal", "default_name": "Check door seal", "task_type": "inspection",
         "recurrence": {"frequency": "monthly", "interval": 3}, "duration": 5, "difficulty": "easy",
         "checklist": ["Inspect gasket", "Clean seal with soapy water", "Test seal with paper strip"],
         "tools": ['A sheet of paper'],
         "products": ['Warm soapy water'],
         "safety_tips": ['A failing seal can double energy use — replace if the paper slides out easily', 'Do not stretch the gasket when cleaning']},
        {"name_key": "defrost_freezer", "default_name": "Defrost freezer", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 6}, "duration": 90, "difficulty": "medium",
         "checklist": ["Move food to cooler", "Unplug", "Let ice melt", "Wipe interior", "Restock"],
         "tools": ['Cooler for food', 'Towels', 'Plastic scraper (never metal)'],
         "products": ['Warm water'],
         "safety_tips": ['Never chip ice with a knife — you can puncture the lining', 'Place towels to catch meltwater and avoid floor damage']},
    ],
    "oven": [
        {"name_key": "clean_oven", "default_name": "Clean oven interior", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 45, "difficulty": "medium",
         "checklist": ["Remove racks", "Apply oven cleaner", "Wipe interior", "Reinstall racks"],
         "tools": ['Rubber gloves', 'Soft sponge', 'Microfiber cloth'],
         "products": ['Oven cleaner or baking soda paste (water + bicarbonate)'],
         "safety_tips": ['Oven must be fully cold', 'Open a window — oven cleaners release strong fumes', 'Never spray cleaner on the heating element']},
        {"name_key": "clean_oven_racks", "default_name": "Deep clean oven racks", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 3}, "duration": 30, "difficulty": "medium",
         "checklist": ["Remove racks", "Soak in warm water & degreaser", "Scrub", "Rinse and dry"],
         "tools": ['Bathtub or large tub', 'Old towels (protect bath)', 'Scrubbing pad'],
         "products": ['Dish soap', 'Baking soda', 'White vinegar (optional)'],
         "safety_tips": ['Line the tub with old towels to avoid scratches', 'Dry fully before putting racks back — wet racks can rust']},
        {"name_key": "check_oven_seal", "default_name": "Check oven door seal", "task_type": "inspection",
         "recurrence": {"frequency": "monthly", "interval": 6}, "duration": 5, "difficulty": "easy",
         "checklist": ["Inspect gasket for damage", "Wipe seal", "Test door closure"],
         "tools": ['Microfiber cloth'],
         "products": ['Warm soapy water'],
         "safety_tips": ['Oven must be fully cold', 'Replace a torn gasket — a bad seal wastes energy and overheats the oven']},
    ],
    "dishwasher": [
        {"name_key": "clean_dishwasher_filter", "default_name": "Clean dishwasher filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "easy",
         "checklist": ["Remove bottom rack", "Unscrew filter", "Rinse", "Reinstall"], "tools": ['Soft brush', 'Microfiber cloth'], "products": ['Warm soapy water'], "safety_tips": ['Dishwasher must be cool and empty', 'Reinstall the filter firmly — a loose filter causes leaks']},
        {"name_key": "descale_dishwasher", "default_name": "Descale dishwasher", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 90, "difficulty": "easy",
         "checklist": ["Empty dishwasher", "Add descaler / white vinegar", "Run hot cycle"],
         "tools": [],
         "products": ['Dishwasher descaler or 500 ml white vinegar'],
         "safety_tips": ['Run the descale cycle with the dishwasher empty', 'Avoid mixing vinegar with bleach-based cleaners']},
        {"name_key": "clean_spray_arms", "default_name": "Clean spray arms", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 3}, "duration": 15, "difficulty": "medium",
         "checklist": ["Detach spray arms", "Rinse nozzles under tap", "Reinstall firmly"],
         "tools": ['Thin pin or toothpick', 'Soft brush'],
         "products": ['Warm soapy water'],
         "safety_tips": ['Dishwasher must be cool and empty', 'Reinstall arms firmly — a loose arm will not rotate and dishes will come out dirty']},
    ],
    "coffee": [
        {"name_key": "descale_coffee", "default_name": "Descale coffee machine", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 30, "difficulty": "easy",
         "checklist": ["Add descaler", "Run descale cycle", "Rinse twice"],
         "tools": [],
         "products": ['Descaler compatible with your machine (see manual)'],
         "safety_tips": ['Follow the descaler ratio on the bottle — stronger is NOT better', 'Rinse at least twice before brewing']},
        {"name_key": "clean_milk_frother", "default_name": "Clean milk frother", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Detach frother", "Wash with warm soapy water", "Rinse & reattach"],
         "tools": ['Small brush'],
         "products": ['Warm soapy water'],
         "safety_tips": ['Dairy residue in a dirty frother is a food-safety risk — clean after every use']},
    ],
    "robot_vacuum": [
        {"name_key": "clean_robot_brushes", "default_name": "Clean brushes and rollers", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 2}, "duration": 10, "difficulty": "easy",
         "checklist": ["Turn off", "Remove main brush", "Clear hair", "Reinstall"],
         "tools": ['Seam ripper or small scissors', 'Microfiber cloth'],
         "products": [],
         "safety_tips": ['Turn the robot off before removing the brush', 'Be gentle with the sensors around the brush area']},
        {"name_key": "replace_hepa", "default_name": "Replace HEPA filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 5, "difficulty": "easy",
         "checklist": ["Open filter compartment", "Replace filter", "Close"],
         "tools": [],
         "products": ['Compatible replacement HEPA filter'],
         "safety_tips": ['HEPA filters are NOT washable in most robots — always replace with the correct model number']},
        {"name_key": "empty_robot_bin", "default_name": "Empty & wash dust bin", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Remove dust bin", "Empty", "Rinse & dry", "Reinstall"],
         "tools": ['Microfiber cloth'],
         "products": ['Warm water (NO soap near the filter)'],
         "safety_tips": ['Keep the filter DRY — only rinse the plastic bin', 'Reinstall only once the bin is completely dry']},
        # Nov 2026 · 1.1 — Aggregated monthly full-maintenance so we don't spawn
        # 5-6 separate weekly cards. Bundles all the small checks (side brush,
        # sensors, wheels, contacts, bumper) in a single durable ritual.
        {"name_key": "robot_full_maintenance", "default_name": "Robot vacuum full maintenance", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 15, "difficulty": "easy",
         "checklist": [
             "Clean side brush and cut tangled hair",
             "Wipe drop / bumper / cliff sensors with dry cloth",
             "Free the drive wheels from wound-up hair",
             "Polish the charging contacts on the robot and dock",
             "Give the main brush a final visual check",
         ],
         "tools": ['Soft dry microfiber cloth', 'Seam ripper or small scissors', 'Cotton bud (sensors only)'],
         "products": [],
         "safety_tips": ['Turn the robot off before any disassembly', 'Keep sensors DRY — never spray cleaner on optical lenses', 'If a wheel feels stuck even after hair removal, stop and consult the manufacturer\u2019s service page']},
    ],
    "tv": [
        {"name_key": "clean_tv_screen", "default_name": "Clean TV screen", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Turn off TV", "Use microfiber cloth", "Wipe gently"],
         "tools": ['Dry microfiber cloth (clean, lint-free)'],
         "products": ['Distilled water on the cloth only — never spray the screen', 'Dedicated TV-screen cleaner for stubborn marks'],
         "safety_tips": ['TV must be OFF and cool before cleaning', 'Never use glass cleaner, alcohol, ammonia or paper towels on a TV panel', 'Spray the cloth, never the screen itself']},
        {"name_key": "dust_tv_ports", "default_name": "Dust ports & back", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 3}, "duration": 5, "difficulty": "easy",
         "checklist": ["Unplug TV", "Dust ports with soft brush", "Wipe back"],
         "tools": ['Soft dry brush', 'Microfiber cloth', 'Can of compressed air (optional, short bursts only)'],
         "products": [],
         "safety_tips": ['Always UNPLUG the TV before cleaning any port', 'Hold compressed air upright, in short bursts, to avoid liquid propellant', 'Never insert metal tools into HDMI or USB ports']},
    ],
    "boiler": [
        {"name_key": "boiler_service", "default_name": "Annual boiler service", "task_type": "maintenance",
         "recurrence": {"frequency": "yearly", "interval": 1}, "duration": 90, "difficulty": "hard",
         "checklist": ["Book qualified technician", "Perform service", "Store certificate"],
         "tools": [],
         "products": [],
         "safety_tips": ['Boiler service MUST be done by a certified technician — never DIY', 'Keep the service certificate; some insurances require it']},
        {"name_key": "check_boiler_pressure", "default_name": "Check boiler pressure", "task_type": "inspection",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Read pressure gauge", "Top up if below 1 bar", "Verify no leaks"], "tools": ['Nothing — visual check only'], "products": [], "safety_tips": ['Never bleed radiators while the boiler is on', 'If pressure drops repeatedly, call a certified technician']},
    ],
    "hood": [
        {"name_key": "clean_hood_filter", "default_name": "Wash range hood filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 15, "difficulty": "easy",
         "checklist": ["Detach filter", "Soak in degreaser", "Rinse & dry thoroughly", "Reinstall"], "tools": ['Rubber gloves'], "products": ['Degreaser or hot water + dish soap'], "safety_tips": ['Hood lamps must be cold before touching', 'Make sure the filter is 100% dry before reinstalling']},
        {"name_key": "degrease_hood", "default_name": "Degrease hood surface", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 2}, "duration": 10, "difficulty": "easy",
         "checklist": ["Spray degreaser", "Wipe with microfiber", "Buff dry"],
         "tools": ['Microfiber cloth', 'Rubber gloves'],
         "products": ['Kitchen degreaser spray'],
         "safety_tips": ['Hood lamps must be cold', 'Avoid harsh chemicals on brushed-steel surfaces — test on a hidden spot first']},
        {"name_key": "replace_hood_carbon", "default_name": "Replace carbon filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 6}, "duration": 10, "difficulty": "medium",
         "checklist": ["Remove old carbon filter", "Insert new one", "Reset filter indicator"],
         "tools": [],
         "products": ['Compatible replacement carbon filter'],
         "safety_tips": ['Turn hood power off before changing the filter', 'Carbon filters are NOT washable — always replace, never clean']},
    ],
    "microwave": [
        {"name_key": "clean_microwave", "default_name": "Clean microwave interior", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 2}, "duration": 10, "difficulty": "easy",
         "checklist": ["Heat a bowl of lemon water for 3 min", "Wipe interior with cloth", "Clean turntable"],
         "tools": ['Microwave-safe bowl', 'Microfiber cloth'],
         "products": ['Water', 'Half a lemon or 2 tbsp white vinegar'],
         "safety_tips": ['Open the door carefully — the steam is hot', 'Never use metal pads inside the microwave']},
    ],
    "kettle": [
        {"name_key": "descale_kettle", "default_name": "Descale kettle", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 15, "difficulty": "easy",
         "checklist": ["Fill halfway with water + descaler", "Boil", "Let sit 20 min", "Rinse twice"],
         "tools": [],
         "products": ['Kettle descaler OR 1:1 water and white vinegar'],
         "safety_tips": ['Unplug before pouring', 'Rinse at least twice — the first cup after descaling should be discarded']},
    ],
    "steam_iron": [
        {"name_key": "clean_iron_soleplate", "default_name": "Clean iron soleplate", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "easy",
         "checklist": ["Unplug & cool", "Wipe with baking soda paste", "Rinse & dry"],
         "tools": ['Microfiber cloth'],
         "products": ['Baking soda + water paste'],
         "safety_tips": ['Iron must be fully cold and unplugged', 'Avoid abrasive pads — they scratch the non-stick coating']},
        {"name_key": "descale_iron", "default_name": "Descale steam iron", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 15, "difficulty": "easy",
         "checklist": ["Fill tank with descaling solution", "Run self-clean cycle", "Rinse tank"],
         "tools": ['Old towel for self-clean discharge'],
         "products": ['Iron descaling solution OR 1:1 water + white vinegar'],
         "safety_tips": ['Point the iron into a sink or old towel during self-clean — hot limescale water comes out', 'Never use pure vinegar long-term — it can damage internal seals']},
    ],
    "vacuum_cleaner": [
        {"name_key": "empty_vacuum_bag", "default_name": "Empty vacuum bag / bin", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Detach dust container", "Empty into bin", "Wipe container", "Reattach"],
         "tools": ['Microfiber cloth'],
         "products": [],
         "safety_tips": ['Empty into a lined bin to avoid dust clouds', 'If allergy-sensitive, wear a mask when emptying bagless vacuums']},
        {"name_key": "clean_vacuum_filter", "default_name": "Wash vacuum filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 15, "difficulty": "easy",
         "checklist": ["Remove filter", "Rinse under water", "Let fully dry (24h)", "Reinstall"],
         "tools": [],
         "products": ['Cold water'],
         "safety_tips": ['Only rinse filters labeled as washable (check the manual)', 'A wet filter can damage the motor — let dry at least 24h']},
        {"name_key": "clean_vacuum_brush", "default_name": "Clean vacuum brush roll", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "medium",
         "checklist": ["Unplug", "Remove brush roll", "Cut away tangled hair", "Reinstall"],
         "tools": ['Scissors', 'Seam ripper (optional, safer than scissors)'],
         "products": [],
         "safety_tips": ['Always unplug the vacuum first', 'Cut carefully — avoid damaging the brush bristles']},
    ],
    # Nov 2026 · 1.1 — Coverage expansion for previously dead asset categories.
    # Kept intentionally minimal (one or two tasks each) and conservative on
    # frequency. Optional impact for anything that isn't safety-critical.
    "air_purifier": [
        {"name_key": "clean_air_purifier_prefilter", "default_name": "Vacuum air purifier pre-filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Turn off and unplug", "Remove pre-filter", "Vacuum both sides", "Reinstall"],
         "tools": ['Vacuum with brush attachment'],
         "products": [],
         "safety_tips": ['Unplug before opening the unit', 'Never wash the HEPA filter — pre-filter only']},
        {"name_key": "replace_air_purifier_hepa", "default_name": "Replace HEPA / carbon filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 12}, "duration": 10, "difficulty": "easy",
         "checklist": ["Order matching replacement", "Swap old filter for new", "Reset filter indicator"],
         "tools": [],
         "products": ['Compatible HEPA/carbon replacement set'],
         "safety_tips": ['Use the exact model number — generic filters often don\'t seal properly', 'Dispose of the old filter sealed in a bag to avoid releasing collected particles']},
    ],
    "humidifier": [
        {"name_key": "clean_humidifier_tank", "default_name": "Clean humidifier tank", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 8, "difficulty": "easy",
         "checklist": ["Empty tank", "Wash with warm soapy water", "Rinse thoroughly", "Refill with fresh water"],
         "tools": ['Soft brush'],
         "products": ['Warm soapy water'],
         "safety_tips": ['A dirty tank sprays bacteria into the air — clean weekly', 'Do not add essential oils unless the unit explicitly supports them']},
        {"name_key": "descale_humidifier", "default_name": "Descale humidifier", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 20, "difficulty": "easy",
         "checklist": ["Fill with 50/50 water and white vinegar", "Let sit 30 min", "Scrub gently", "Rinse twice"],
         "tools": ['Soft brush'],
         "products": ['White vinegar', 'Water'],
         "safety_tips": ['Unplug before cleaning', 'Rinse twice to avoid vinegar smell in the room']},
    ],
    "dehumidifier": [
        {"name_key": "empty_dehumidifier_tank", "default_name": "Empty dehumidifier tank", "task_type": "routine",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 3, "difficulty": "easy",
         "checklist": ["Slide tank out", "Empty into drain", "Wipe rim", "Reinsert until it clicks"],
         "tools": ['Microfiber cloth'],
         "products": [],
         "safety_tips": ['Empty daily in humid rooms — a full tank will shut the unit off']},
        {"name_key": "clean_dehumidifier_filter", "default_name": "Clean dehumidifier filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 8, "difficulty": "easy",
         "checklist": ["Remove filter", "Rinse under lukewarm water", "Let air-dry", "Reinstall"],
         "tools": [],
         "products": ['Lukewarm water'],
         "safety_tips": ['Unplug before opening the panel', 'Make sure the filter is 100% dry before reinstalling']},
    ],
    "heat_pump": [
        {"name_key": "clean_heat_pump_filter", "default_name": "Clean heat pump filter", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "easy",
         "checklist": ["Open front panel", "Slide filter out", "Rinse and dry", "Reinstall"],
         "tools": ['Soft brush'],
         "products": ['Lukewarm water'],
         "safety_tips": ['Turn the unit off at the remote and wall before opening', 'Reinstall only once the filter is bone dry']},
        {"name_key": "heat_pump_pro_service", "default_name": "Annual heat pump service", "task_type": "maintenance",
         "recurrence": {"frequency": "yearly", "interval": 1}, "duration": 90, "difficulty": "hard",
         "checklist": ["Book certified technician", "Confirm refrigerant charge", "Store service report"],
         "tools": [],
         "products": [],
         "safety_tips": ['Refrigerant handling is regulated — this is a certified-technician job only', 'Keep the annual service report with your home documents']},
    ],
    "water_softener": [
        {"name_key": "refill_water_softener_salt", "default_name": "Refill softener salt", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 10, "difficulty": "easy",
         "checklist": ["Check salt level in the brine tank", "Add pellets up to the fill line", "Break up any salt bridge"],
         "tools": ['Measuring scoop or small shovel', 'Flashlight (to see salt level)', 'Broom handle (gentle salt-bridge break)'],
         "products": ['Softener salt pellets compatible with your unit (do NOT use rock or table salt)'],
         "safety_tips": ['Lift bags with your legs, not your back — salt bags are heavy', 'Never add anything other than the correct softener salt into the brine tank', 'If the softener keeps running out of salt faster than normal, call the installer for a check']},
    ],
    "photovoltaic": [
        {"name_key": "check_photovoltaic_output", "default_name": "Check PV monthly output", "task_type": "inspection",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Open installer app or inverter display", "Note total kWh for the month", "Compare with the same month last year"],
         "tools": ['Smartphone with installer / inverter app', 'Previous year\u2019s production notes for comparison'],
         "products": [],
         "safety_tips": ['Monthly check is a REMOTE/visual activity only — never go on the roof yourself', 'If output drops more than 15% vs the same month last year, book a technician for a panel/inverter inspection', 'Never attempt to clean panels, open the inverter or touch DC cabling — all of this is qualified-electrician work']},
    ],
    "robot_mop": [
        # Only true for robots that ARE mops. Standalone category so we don't
        # infer this capability on a dry-only robot_vacuum.
        {"name_key": "clean_robot_mop_pad", "default_name": "Clean robot mop pad", "task_type": "maintenance",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Detach used pad", "Rinse or wash", "Air dry", "Reattach when fully dry"],
         "tools": ['Spare pad (optional, so you can rotate while one dries)'],
         "products": ['Warm water', 'Mild detergent if the pad is heavily soiled'],
         "safety_tips": ['Air-dry completely — a damp pad on carpet transitions can leave water marks', 'Replace a pad that is frayed, discoloured or still smells after washing']},
        {"name_key": "descale_robot_water_tank", "default_name": "Descale mop water tank", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "easy",
         "checklist": ["Empty tank", "Fill with descaling solution", "Let sit 15 min", "Rinse twice"],
         "tools": [],
         "products": ['Water + 1:1 white vinegar OR a dedicated appliance descaler', 'Only distilled or filtered water for daily use — tap water accelerates scaling'],
         "safety_tips": ['Rinse at least twice so no vinegar/descaler reaches your floors on the next run', 'Never put the water tank in the dishwasher — most are not dishwasher-safe']},
    ],
    "lawn_mower": [
        {"name_key": "sharpen_mower_blade", "default_name": "Sharpen mower blade", "task_type": "maintenance",
         "recurrence": {"frequency": "yearly", "interval": 1}, "duration": 30, "difficulty": "medium",
         "checklist": ["Disconnect power/spark plug", "Remove blade safely", "Sharpen or replace", "Reinstall and torque"],
         "tools": ['Thick work gloves', 'Socket wrench', 'Blade balancer (optional but recommended)', 'Metal file or sharpening stone'],
         "products": ['Replacement blade (if sharpening past the service limit)'],
         "safety_tips": ['Petrol mowers: disconnect the spark plug cap BEFORE touching the blade', 'Electric/battery mowers: remove the battery / unplug fully', 'Always wear thick gloves — the blade stays sharp even when damaged', 'If the blade is bent, cracked or deeply nicked, REPLACE it instead of sharpening', 'If you are not confident balancing a mower blade, take it to a qualified technician — an unbalanced blade can damage the mower']},
        {"name_key": "clean_mower_deck", "default_name": "Clean mower deck", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 15, "difficulty": "easy",
         "checklist": ["Tip the mower safely (fuel side up)", "Scrape dried grass from underside", "Wipe and let dry"],
         "tools": ['Thick work gloves', 'Plastic or wooden scraper', 'Stiff brush'],
         "products": ['Water (never pressurised near electrical/engine parts)'],
         "safety_tips": ['Disconnect spark plug cap (petrol) or remove the battery (electric) first', 'Tip petrol mowers with the fuel cap UP and air filter UP to avoid leaks', 'Never put your hand under the deck without securing the blade first']},
    ],
    "hedge_trimmer": [
        {"name_key": "oil_trimmer_blade", "default_name": "Oil hedge trimmer blade", "task_type": "maintenance",
         "recurrence": {"frequency": "monthly", "interval": 3}, "duration": 5, "difficulty": "easy",
         "checklist": ["Wipe blade clean", "Apply light machine oil", "Wipe off excess"],
         "tools": ['Thick work gloves', 'Clean rag'],
         "products": ['Light machine oil or dedicated hedge-trimmer blade oil (NOT vegetable oil)'],
         "safety_tips": ['Unplug corded trimmers / remove battery before touching the blades', 'Keep hands behind the blade line even when applying oil', 'Store the trimmer with a blade cover to protect children and pets']},
    ],
    "other": [],
}


# ---------- Endpoints ----------
@api_router.get("/")
async def root():
    return {"message": "HomeTPM API"}


# Rooms
@api_router.get("/rooms")
async def list_rooms():
    docs = await db.rooms.find({}, {"_id": 0}).to_list(500)
    return [serialize_room(d) for d in docs]


@api_router.post("/rooms")
async def create_room(payload: RoomCreate):
    room = Room(**payload.model_dump())
    await db.rooms.insert_one(room.model_dump())
    # Auto-generate default tasks based on the room type. If the user provided
    # a preset `key` (e.g. "garage", "cellar") we spin up 2-3 relevant tasks
    # so the room isn't empty on first open. If no key was provided, or the
    # key isn't in our catalog, the room stays task-free (user can add them).
    created_task_ids: List[str] = []
    if payload.key:
        prefs = await get_prefs()
        profile = normalize_house_profile(prefs.get("house_profile", "balanced"))
        # Compute effective features from prefs + already-registered appliances
        appliances_docs = await db.appliances.find({}, {"_id": 0, "category_key": 1}).to_list(500)
        appliance_cats = [a.get("category_key") for a in appliances_docs if a.get("category_key")]
        # Sep 2026 refactor: pass real room keys so feature-gated presets
        # (garden/pool) are correctly activated when the room itself is
        # the source of the feature. `room.key` of the newly-created room
        # is included so the room can activate its own feature-gated tasks.
        room_docs = await db.rooms.find({}, {"_id": 0, "key": 1}).to_list(500)
        room_keys = [r.get("key") for r in room_docs if r.get("key")]
        effective_features = compute_effective_features(prefs.get("home_features") or [], appliance_cats, room_keys)
        tasks = generate_tasks_for_room(room.id, payload.key, profile, effective_features)
        for t in tasks:
            await db.tasks.insert_one(t)
            created_task_ids.append(t["id"])
    result = serialize_room(room.model_dump())
    result["generated_task_ids"] = created_task_ids
    return result


@api_router.patch("/rooms/{room_id}")
async def update_room(room_id: str, payload: RoomUpdate):
    updates = {k: v for k, v in payload.model_dump(exclude_none=True).items()}
    if not updates:
        raise HTTPException(status_code=400, detail="No updates provided")
    # Rename semantics (June 2026): instead of dropping the i18n `key` (which
    # made the room name leak in English on other locales), we PRESERVE `key`
    # and store the user-authored name in `custom_name`. The frontend picks
    # `custom_name` when present, otherwise localises via `key`.
    if "name" in updates:
        # Detect whether the new name is just the localized preset name in
        # any supported language. If so, do NOT set custom_name — that way
        # the room stays fully i18n-driven. Otherwise persist the override.
        new_name = str(updates["name"]).strip()
        doc = await db.rooms.find_one({"id": room_id}, {"_id": 0})
        if not doc:
            raise HTTPException(status_code=404, detail="Room not found")
        room_key = doc.get("key")
        if room_key and new_name and new_name.lower() != (doc.get("name") or "").lower():
            updates["custom_name"] = new_name
    await db.rooms.update_one({"id": room_id}, {"$set": updates})
    doc = await db.rooms.find_one({"id": room_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Room not found")
    return serialize_room(doc)


@api_router.delete("/rooms/{room_id}")
async def delete_room(room_id: str):
    await db.rooms.delete_one({"id": room_id})
    await db.tasks.update_many({"room_id": room_id}, {"$set": {"room_id": None}})
    await db.appliances.update_many({"room_id": room_id}, {"$set": {"room_id": None}})
    # Also remove the room's placement from the persisted house-layout so
    # subsequent reloads never resurrect the ghost placement. IMPORTANT:
    # remaining placements MUST stay untouched — never re-index/normalize
    # them (any auto-layout must be an EXPLICIT user action, never a side
    # effect of add/delete). This is enforced by the surgical $pull below.
    await db.preferences.update_one(
        {"id": PREFS_ID},
        {"$pull": {"house_layout.placements": {"room_id": room_id}}},
    )
    return {"ok": True}


# Tasks
@api_router.get("/tasks")
async def list_tasks(room_id: Optional[str] = None, appliance_id: Optional[str] = None, category: Optional[str] = None):
    q: Dict[str, Any] = {}
    if room_id:
        q["room_id"] = room_id
    if appliance_id:
        q["appliance_id"] = appliance_id
    if category:
        q["category"] = category
    docs = await db.tasks.find(q, {"_id": 0}).to_list(1000)
    return [serialize_task(d) for d in docs]


@api_router.post("/tasks")
async def create_task(payload: TaskCreate):
    data = payload.model_dump()
    if not data.get("next_due"):
        data["next_due"] = now_utc()
    # Manually-authored tasks: always preserved by plan regeneration.
    data["auto_generated"] = False
    task = Task(**data)
    doc = task.model_dump()
    await db.tasks.insert_one(doc)
    return serialize_task(doc)


@api_router.get("/tasks/{task_id}")
async def get_task(task_id: str):
    doc = await db.tasks.find_one({"id": task_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Task not found")
    return serialize_task(doc)


@api_router.patch("/tasks/{task_id}")
async def update_task(task_id: str, payload: TaskUpdate):
    updates = {k: v for k, v in payload.model_dump(exclude_none=True).items()}
    if not updates:
        raise HTTPException(status_code=400, detail="No updates provided")
    await db.tasks.update_one({"id": task_id}, {"$set": updates})
    doc = await db.tasks.find_one({"id": task_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Task not found")
    return serialize_task(doc)


class PostponePayload(BaseModel):
    """Body for POST /api/tasks/{id}/postpone.

    Accept EITHER `days` (integer offset from current next_due, min 1) OR
    `until` (explicit ISO datetime). If both are provided, `until` wins.
    """
    days: Optional[int] = None
    until: Optional[datetime] = None


@api_router.post("/tasks/{task_id}/postpone")
async def postpone_task(task_id: str, payload: PostponePayload):
    """Reschedule a task's `next_due` WITHOUT creating a completion.

    Postponing does not touch the recurrence rule or the health score — it is
    a soft rescheduling operation that lets the user push a task forward when
    life gets in the way. The count of postpones is tracked on the task doc
    for analytics/UX (e.g. to show "postponed twice" as a nudge).
    """
    task = await db.tasks.find_one({"id": task_id}, {"_id": 0})
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    now = now_utc()
    prev_nd = parse_dt(task.get("next_due")) or now

    if payload.until is not None:
        new_nd = payload.until
        if new_nd.tzinfo is None:
            new_nd = new_nd.replace(tzinfo=timezone.utc)
    elif payload.days is not None:
        days = max(1, int(payload.days))
        # Anchor from the LATER of `now` and current `next_due` so users can't
        # accidentally push a future task INTO the past by choosing a small
        # positive delta relative to `now`.
        base = max(now, prev_nd)
        new_nd = base + timedelta(days=days)
    else:
        raise HTTPException(status_code=400, detail="Provide either `days` or `until`")

    if new_nd <= now:
        raise HTTPException(status_code=400, detail="Postpone target must be in the future")

    postpone_count = int(task.get("postpone_count") or 0) + 1
    await db.tasks.update_one(
        {"id": task_id},
        {"$set": {
            "next_due": new_nd,
            "postpone_count": postpone_count,
            "last_postponed_at": now,
        }},
    )
    doc = await db.tasks.find_one({"id": task_id}, {"_id": 0})
    return serialize_task(doc)


@api_router.delete("/tasks/{task_id}")
async def delete_task(task_id: str):
    await db.tasks.delete_one({"id": task_id})
    await db.completions.delete_many({"task_id": task_id})
    return {"ok": True}


# Appliances
@api_router.get("/appliances")
async def list_appliances(room_id: Optional[str] = None):
    q: Dict[str, Any] = {}
    if room_id:
        q["room_id"] = room_id
    docs = await db.appliances.find(q, {"_id": 0}).to_list(500)
    return [serialize_appliance(d) for d in docs]


@api_router.post("/appliances")
async def create_appliance(payload: ApplianceCreate):
    app_ = Appliance(**payload.model_dump())
    await db.appliances.insert_one(app_.model_dump())
    return serialize_appliance(app_.model_dump())


# Static routes must come BEFORE parametric ones
@api_router.get("/appliances/by-qr/{token}")
async def appliance_by_qr(token: str):
    doc = await db.appliances.find_one({"qr_token": token}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Appliance not found")
    return serialize_appliance(doc)


@api_router.get("/appliances/{app_id}")
async def get_appliance(app_id: str):
    doc = await db.appliances.find_one({"id": app_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Appliance not found")
    return serialize_appliance(doc)


@api_router.patch("/appliances/{app_id}")
async def update_appliance(app_id: str, payload: ApplianceUpdate):
    updates = {k: v for k, v in payload.model_dump(exclude_none=True).items()}
    if not updates:
        raise HTTPException(status_code=400, detail="No updates provided")
    # Statistics V2 (Nov 2026): bump `last_enriched_at` only when at least
    # one of the enrichment-tracked fields is touched. Updates that only
    # change name/room_id/notes/photos/qr_token do NOT bump the timestamp
    # (they're not semantic enrichment events).
    _ENRICHMENT_FIELDS_MANUAL = {"brand", "model", "serial", "purchase_date", "warranty_expiry"}
    if any(k in _ENRICHMENT_FIELDS_MANUAL for k in updates.keys()):
        updates["last_enriched_at"] = now_utc()
    await db.appliances.update_one({"id": app_id}, {"$set": updates})
    doc = await db.appliances.find_one({"id": app_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Appliance not found")
    return serialize_appliance(doc)


@api_router.delete("/appliances/{app_id}")
async def delete_appliance(app_id: str):
    await db.appliances.delete_one({"id": app_id})
    # Detach linked maintenance tasks (keep the tasks by default)
    await db.tasks.update_many({"appliance_id": app_id}, {"$set": {"appliance_id": None}})
    return {"ok": True}


@api_router.get("/maintenance-suggestions/{category_key}")
async def maintenance_suggestions(category_key: str):
    suggestions = MAINTENANCE_SUGGESTIONS.get(category_key, [])
    return {"category_key": category_key, "suggestions": suggestions}


# ---------- Appliance smart input catalog (Block 6 — June 2026) ----------
# A curated, per-category list of popular brands + best-selling models. Fully
# static — no external API. Users can always type a custom brand/model.
APPLIANCE_BRANDS: Dict[str, List[str]] = {
    "washer": ["Samsung", "LG", "Bosch", "Siemens", "Whirlpool", "Miele", "Electrolux", "Beko", "Indesit", "Hotpoint", "Candy", "AEG", "Haier"],
    "dryer": ["Samsung", "LG", "Bosch", "Siemens", "Whirlpool", "Miele", "Electrolux", "Beko", "Indesit", "Hotpoint", "Candy", "AEG"],
    "fridge": ["Samsung", "LG", "Bosch", "Siemens", "Whirlpool", "Miele", "Electrolux", "Beko", "Smeg", "Liebherr", "Haier", "Hisense"],
    "oven": ["Bosch", "Siemens", "Miele", "Whirlpool", "Electrolux", "Smeg", "AEG", "De'Longhi", "Samsung", "LG"],
    "dishwasher": ["Bosch", "Siemens", "Miele", "Whirlpool", "Electrolux", "Beko", "Smeg", "AEG", "Samsung", "LG"],
    "coffee": ["De'Longhi", "Nespresso", "Lavazza", "Bialetti", "Philips", "Krups", "Jura", "Saeco", "Illy", "Nescafé Dolce Gusto"],
    "ac": ["Daikin", "Mitsubishi", "Samsung", "LG", "Panasonic", "Toshiba", "Hitachi", "Fujitsu", "Hisense", "Ariston"],
    "tv": ["Samsung", "LG", "Sony", "Philips", "Panasonic", "TCL", "Hisense", "Xiaomi", "Sharp"],
    "robot_vacuum": ["iRobot", "Roborock", "Ecovacs", "Xiaomi", "Dreame", "Dyson", "Samsung", "LG", "Rowenta", "Cecotec"],
    "boiler": ["Vaillant", "Bosch", "Ariston", "Baxi", "Ferroli", "Immergas", "Beretta", "Riello", "Junkers", "Viessmann"],
    "other": [],
}

# For a handful of "high-model-recognition" categories we also keep a short
# list of common model names per brand. It's intentionally not exhaustive —
# just enough to save typing for the most popular products.
APPLIANCE_MODELS: Dict[str, Dict[str, List[str]]] = {
    "robot_vacuum": {
        "iRobot": ["Roomba j7+", "Roomba j9+", "Roomba i7+", "Roomba Combo j9+", "Roomba i5", "Roomba 692"],
        "Roborock": ["S8 Pro Ultra", "S8+", "S7 MaxV Ultra", "Q7 Max+", "Q5 Pro", "Qrevo"],
        "Ecovacs": ["Deebot X2 Omni", "Deebot X1 Omni", "Deebot T20 Omni", "Deebot N10+", "Deebot N8 Pro"],
        "Xiaomi": ["Robot Vacuum X10+", "Robot Vacuum X20+", "Mi Robot Vacuum-Mop 2 Pro", "Robot Vacuum S12"],
        "Dreame": ["L20 Ultra", "L10s Ultra", "L10 Prime", "D10s Pro"],
        "Dyson": ["360 Vis Nav", "360 Heurist"],
        "Rowenta": ["X-Plorer Serie 40", "X-Plorer Serie 75"],
    },
    "washer": {
        "Samsung": ["EcoBubble 8 kg", "EcoBubble 9 kg", "AI Ecobubble WW11", "QuickDrive"],
        "LG": ["F4WV710P2E", "F4WV709P1E", "AI DD 9kg", "TurboWash"],
        "Bosch": ["Serie 4 WAN24268II", "Serie 6 WAU28T64IT", "Serie 8 WAX32EH0IT"],
        "Miele": ["W1 WCG370", "WSA023 WCS", "WEG365"],
    },
    "fridge": {
        "Samsung": ["RB38T775CB1", "RS68A8842S9", "Family Hub"],
        "LG": ["GBB92MCB1P", "InstaView Door-in-Door", "GBP62DSNCN1"],
        "Bosch": ["Serie 4 KGN36VLEB", "Serie 6 KGN39AIDR"],
        "Miele": ["KFN 4795 CD", "KFN 4795 DD"],
    },
    "coffee": {
        "De'Longhi": ["Magnifica S ECAM 22.110", "Magnifica Evo", "Dinamica Plus", "Dedica EC685", "PrimaDonna Elite"],
        "Nespresso": ["Vertuo Next", "Vertuo Pop", "Essenza Mini", "Creatista Plus"],
        "Philips": ["3200 Series LatteGo", "4300 Series", "5400 Series"],
        "Jura": ["E8", "S8", "Z8", "ENA 8"],
    },
    "dishwasher": {
        "Bosch": ["Serie 4 SMS4HAI48E", "Serie 6 SMS6ZDW48E", "Serie 8"],
        "Miele": ["G 5210 SC", "G 7000"],
        "Siemens": ["iQ300 SN23HW00KE", "iQ500"],
    },
    "ac": {
        "Daikin": ["Perfera 9000 BTU", "Perfera 12000 BTU", "Emura FTXJ", "Stylish"],
        "Mitsubishi": ["MSZ-LN25VG", "MSZ-EF35VG"],
        "Samsung": ["WindFree Comfort", "WindFree Pure"],
        "LG": ["Dualcool Deluxe", "Artcool Mirror"],
    },
    "boiler": {
        "Vaillant": ["ecoTEC pro", "ecoTEC plus", "ecoTEC exclusive"],
        "Ariston": ["Cares X 24 FF", "Alteas ONE", "Genus One"],
        "Baxi": ["Duo-tec Compact E", "Luna Duo-tec"],
    },
}


@api_router.get("/appliance-brands/{category_key}")
async def list_appliance_brands(category_key: str):
    """Return a curated list of common brands for the given appliance category.
    Frontend uses this to populate a picker with a search field + "Other…".
    An empty list means the picker should immediately fall back to free-text."""
    return {"category_key": category_key, "brands": APPLIANCE_BRANDS.get(category_key, [])}


# Extended appliance category catalog. `shortcut` categories are the ones the
# wizard shows as visual tiles on step 1. The rest are proposed as chip
# suggestions when the user picks the "Other" tile — but the field is free-
# text so anything the user types is accepted. A future admin UI can extend
# this list without releasing a new app build.
APPLIANCE_CATEGORY_CATALOG: List[Dict[str, Any]] = [
    # ── 12 SHORTCUTS (matching the visual grid in the wizard) ──
    {"key": "ac",           "shortcut": True, "group": "climate"},
    {"key": "washer",       "shortcut": True, "group": "laundry"},
    {"key": "dryer",        "shortcut": True, "group": "laundry"},
    {"key": "fridge",       "shortcut": True, "group": "kitchen"},
    {"key": "oven",         "shortcut": True, "group": "kitchen"},
    {"key": "dishwasher",   "shortcut": True, "group": "kitchen"},
    {"key": "coffee",       "shortcut": True, "group": "kitchen"},
    {"key": "robot_vacuum", "shortcut": True, "group": "cleaning"},
    {"key": "tv",           "shortcut": True, "group": "living"},
    {"key": "boiler",       "shortcut": True, "group": "climate"},
    {"key": "microwave",    "shortcut": True, "group": "kitchen"},
    {"key": "hood",         "shortcut": True, "group": "kitchen"},
    # ── EXTENDED CATEGORIES (surface as chip suggestions in the "Other" flow) ──
    {"key": "air_purifier", "shortcut": False, "group": "climate"},
    {"key": "humidifier",   "shortcut": False, "group": "climate"},
    {"key": "dehumidifier", "shortcut": False, "group": "climate"},
    {"key": "fan",          "shortcut": False, "group": "climate"},
    {"key": "heat_pump",    "shortcut": False, "group": "climate"},
    {"key": "water_softener","shortcut": False, "group": "utility"},
    {"key": "photovoltaic", "shortcut": False, "group": "utility"},
    {"key": "induction_hob","shortcut": False, "group": "kitchen"},
    {"key": "wine_cellar",  "shortcut": False, "group": "kitchen"},
    {"key": "kettle",       "shortcut": False, "group": "kitchen"},
    {"key": "toaster",      "shortcut": False, "group": "kitchen"},
    {"key": "blender",      "shortcut": False, "group": "kitchen"},
    {"key": "robot_mop",    "shortcut": False, "group": "cleaning"},
    {"key": "window_bot",   "shortcut": False, "group": "cleaning"},
    {"key": "steam_iron",   "shortcut": False, "group": "laundry"},
    {"key": "vacuum_cleaner","shortcut": False, "group": "cleaning"},
    {"key": "sound_system", "shortcut": False, "group": "living"},
    {"key": "gaming_console","shortcut": False, "group": "living"},
    {"key": "smart_speaker","shortcut": False, "group": "living"},
    {"key": "router",       "shortcut": False, "group": "utility"},
    {"key": "security_camera","shortcut": False, "group": "security"},
    {"key": "alarm_system", "shortcut": False, "group": "security"},
    {"key": "doorbell",     "shortcut": False, "group": "security"},
    {"key": "smart_lock",   "shortcut": False, "group": "security"},
    {"key": "thermostat",   "shortcut": False, "group": "climate"},
    {"key": "electric_bike","shortcut": False, "group": "mobility"},
    {"key": "e_scooter",    "shortcut": False, "group": "mobility"},
    {"key": "lawn_mower",   "shortcut": False, "group": "garden"},
    {"key": "hedge_trimmer","shortcut": False, "group": "garden"},
    {"key": "pressure_washer","shortcut": False, "group": "garden"},
    {"key": "irrigation",   "shortcut": False, "group": "garden"},
    {"key": "pool_pump",    "shortcut": False, "group": "garden"},
    {"key": "water_heater", "shortcut": False, "group": "utility"},
    {"key": "solar_water_heater","shortcut": False, "group": "utility"},
]


@api_router.get("/appliance-categories")
async def list_appliance_categories():
    """Return the full catalog of appliance categories.

    Frontend uses `shortcut=true` entries to render the visual tile grid,
    and `shortcut=false` entries as suggestion chips in the "Other" flow.
    A local fallback exists in the app for offline resilience.
    """
    return {"categories": APPLIANCE_CATEGORY_CATALOG}


@api_router.get("/appliance-models/{category_key}")
async def list_appliance_models(category_key: str, brand: Optional[str] = None):
    """Return known model names for a (category, brand) pair. If we don't have
    curated data for that pair, an empty list is returned — the frontend then
    switches to free-text-only input for the model."""
    catalog = APPLIANCE_MODELS.get(category_key, {})
    if brand and brand in catalog:
        return {"category_key": category_key, "brand": brand, "models": catalog[brand]}
    return {"category_key": category_key, "brand": brand, "models": []}


class ApplySuggestionsPayload(BaseModel):
    indices: List[int]  # indices into MAINTENANCE_SUGGESTIONS[category_key]
    # Opzione 2 refactor (June 2026): the user optionally tells us when they
    # last performed each suggested maintenance. Map is keyed by str(index)
    # → ISO datetime. When present, next_due = last_done + interval. When
    # absent, next_due is scheduled from today with the standard ramp-up.
    # NB: the legacy `is_suggestion=True` shortcut has been removed — every
    # entry created here is now a first-class maintenance Task.
    last_done: Optional[Dict[str, Optional[datetime]]] = None


# =====================================================================
# Consumables tracking — Block 12 (August 2026)
#
# Filters, detergents, batteries, cartridges, bags... everything you buy
# in packs and slowly deplete. Design goals:
#   • Not a task — a running inventory with quantity + low-stock alerts.
#   • Optional link to an appliance (e.g. water filter → fridge).
#   • Optional recurring cadence: some consumables (HVAC filter) auto-decrement
#     over time; others (detergent) decrement on manual action.
#   • Runs against a dedicated Mongo collection so the existing task/appliance
#     schemas stay untouched.
# =====================================================================

CONSUMABLE_CATEGORIES = {
    "filter", "detergent", "battery", "cartridge", "bag",
    "bulb", "cleaner", "descaler", "cloth", "sponge", "other",
}
CONSUMABLE_UNITS = {"piece", "pack", "bottle", "roll", "kg", "g", "l", "ml"}


class ConsumableCreate(BaseModel):
    name: str
    category: str = "other"
    appliance_id: Optional[str] = None
    room_id: Optional[str] = None
    quantity: int = 1
    unit: str = "piece"
    threshold_low: int = 1
    refill_frequency_days: Optional[int] = None
    notes: Optional[str] = None


class ConsumableUpdate(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    appliance_id: Optional[str] = None
    room_id: Optional[str] = None
    quantity: Optional[int] = None
    unit: Optional[str] = None
    threshold_low: Optional[int] = None
    refill_frequency_days: Optional[int] = None
    notes: Optional[str] = None


def _next_due(freq_days: Optional[int], from_dt: Optional[datetime] = None) -> Optional[datetime]:
    if not freq_days or freq_days <= 0:
        return None
    return (from_dt or now_utc()) + timedelta(days=int(freq_days))


def _consumable_view(doc: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": doc["id"],
        "name": doc.get("name", ""),
        "category": doc.get("category", "other"),
        "appliance_id": doc.get("appliance_id"),
        "room_id": doc.get("room_id"),
        "quantity": int(doc.get("quantity", 0)),
        "unit": doc.get("unit", "piece"),
        "threshold_low": int(doc.get("threshold_low", 1)),
        "refill_frequency_days": doc.get("refill_frequency_days"),
        "notes": doc.get("notes"),
        "low_stock": int(doc.get("quantity", 0)) <= int(doc.get("threshold_low", 1)),
        "last_refilled_at": iso(parse_dt(doc.get("last_refilled_at"))) if doc.get("last_refilled_at") else None,
        "next_due_at": iso(parse_dt(doc.get("next_due_at"))) if doc.get("next_due_at") else None,
        "created_at": iso(parse_dt(doc.get("created_at"))) if doc.get("created_at") else None,
        "updated_at": iso(parse_dt(doc.get("updated_at"))) if doc.get("updated_at") else None,
    }


@api_router.get("/consumables")
async def list_consumables(appliance_id: Optional[str] = None, low_only: bool = False):
    q: Dict[str, Any] = {}
    if appliance_id: q["appliance_id"] = appliance_id
    docs = await db.consumables.find(q, {"_id": 0}).sort("updated_at", -1).to_list(500)
    out = [_consumable_view(d) for d in docs]
    if low_only:
        out = [d for d in out if d["low_stock"]]
    return out


@api_router.post("/consumables")
async def create_consumable(payload: ConsumableCreate):
    category = payload.category if payload.category in CONSUMABLE_CATEGORIES else "other"
    unit = payload.unit if payload.unit in CONSUMABLE_UNITS else "piece"
    now = now_utc()
    doc = {
        "id": str(uuid.uuid4()),
        "name": payload.name.strip()[:120],
        "category": category,
        "appliance_id": payload.appliance_id,
        "room_id": payload.room_id,
        "quantity": max(0, int(payload.quantity or 0)),
        "unit": unit,
        "threshold_low": max(0, int(payload.threshold_low or 1)),
        "refill_frequency_days": payload.refill_frequency_days,
        "notes": (payload.notes or "").strip()[:500],
        "last_refilled_at": now,
        "next_due_at": _next_due(payload.refill_frequency_days, now),
        "created_at": now,
        "updated_at": now,
    }
    await db.consumables.insert_one(doc)
    return _consumable_view(doc)


@api_router.patch("/consumables/{cid}")
async def update_consumable(cid: str, payload: ConsumableUpdate):
    current = await db.consumables.find_one({"id": cid}, {"_id": 0})
    if not current:
        raise HTTPException(status_code=404, detail="consumable_not_found")
    update: Dict[str, Any] = {"updated_at": now_utc()}
    for field in ["name", "category", "appliance_id", "room_id", "quantity",
                  "unit", "threshold_low", "refill_frequency_days", "notes"]:
        val = getattr(payload, field, None)
        if val is not None:
            if field == "category" and val not in CONSUMABLE_CATEGORIES:
                val = "other"
            if field == "unit" and val not in CONSUMABLE_UNITS:
                val = "piece"
            if field in ("quantity", "threshold_low"):
                val = max(0, int(val))
            update[field] = val
    # Recompute next_due when the cadence changes.
    if "refill_frequency_days" in update:
        update["next_due_at"] = _next_due(update["refill_frequency_days"], parse_dt(current.get("last_refilled_at")))
    await db.consumables.update_one({"id": cid}, {"$set": update})
    current.update(update)
    return _consumable_view(current)


@api_router.delete("/consumables/{cid}")
async def delete_consumable(cid: str):
    result = await db.consumables.delete_one({"id": cid})
    if not result.deleted_count:
        raise HTTPException(status_code=404, detail="consumable_not_found")
    return {"ok": True}


@api_router.post("/consumables/{cid}/refill")
async def refill_consumable(cid: str, payload: Dict[str, Any] = Body(default={})):
    """Bump the quantity by `add` (default: reset to a "full" of 1 pack)."""
    current = await db.consumables.find_one({"id": cid}, {"_id": 0})
    if not current:
        raise HTTPException(status_code=404, detail="consumable_not_found")
    add = int(payload.get("add") or 1)
    now = now_utc()
    new_qty = max(0, int(current.get("quantity", 0)) + add)
    freq = current.get("refill_frequency_days")
    upd = {
        "quantity": new_qty,
        "last_refilled_at": now,
        "next_due_at": _next_due(freq, now),
        "updated_at": now,
    }
    await db.consumables.update_one({"id": cid}, {"$set": upd})
    current.update(upd)
    return _consumable_view(current)


@api_router.post("/consumables/{cid}/consume")
async def consume_consumable(cid: str, payload: Dict[str, Any] = Body(default={})):
    """Decrement quantity by `n` (default 1). Useful when you use one filter."""
    current = await db.consumables.find_one({"id": cid}, {"_id": 0})
    if not current:
        raise HTTPException(status_code=404, detail="consumable_not_found")
    n = int(payload.get("n") or 1)
    new_qty = max(0, int(current.get("quantity", 0)) - n)
    now = now_utc()
    await db.consumables.update_one({"id": cid}, {"$set": {
        "quantity": new_qty, "updated_at": now,
    }})
    current["quantity"] = new_qty
    current["updated_at"] = now
    return _consumable_view(current)


@api_router.post("/appliances/{app_id}/apply-suggestions")
async def apply_suggestions(app_id: str, payload: ApplySuggestionsPayload):
    appliance = await db.appliances.find_one({"id": app_id}, {"_id": 0})
    if not appliance:
        raise HTTPException(status_code=404, detail="Appliance not found")
    catalog = MAINTENANCE_SUGGESTIONS.get(appliance["category_key"], [])
    created_ids: List[str] = []
    now = now_utc()
    last_done_map = payload.last_done or {}
    for idx in payload.indices:
        if idx < 0 or idx >= len(catalog):
            continue
        s = catalog[idx]
        rule = RecurrenceRule(**s["recurrence"])
        preset_key = s.get("name_key")

        # Opzione 2 refactor: if the user told us WHEN they last performed
        # this maintenance, schedule next_due = last_done + interval.
        # Otherwise start the ramp-up from today. Every entry is now a
        # first-class maintenance Task (no more is_suggestion split).
        raw_last = last_done_map.get(str(idx))
        last_done_at: Optional[datetime] = None
        if raw_last is not None:
            if isinstance(raw_last, datetime):
                last_done_at = raw_last if raw_last.tzinfo else raw_last.replace(tzinfo=timezone.utc)
            else:
                try:
                    parsed = datetime.fromisoformat(str(raw_last).replace("Z", "+00:00"))
                    last_done_at = parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
                except Exception:
                    last_done_at = None

        if last_done_at is not None:
            first_due = advance_next_due(now, rule, from_date=last_done_at)
            # If the resulting next_due is in the past (user hasn't done it in
            # a long time), schedule it to run TODAY + 1d so it lands cleanly
            # in the upcoming queue instead of showing up as ancient overdue.
            if first_due < now:
                first_due = now + timedelta(days=1)
        else:
            first_due = advance_next_due(now, rule, from_date=now)

        task = Task(
            key=f"maintenance.{preset_key}" if preset_key else None,
            name=s["default_name"],
            room_id=appliance.get("room_id"),
            appliance_id=app_id,
            category="maintenance",
            icon="cog-outline",
            frequency_label=s["default_name"],
            recurrence=rule,
            estimated_duration_min=s.get("duration", 15),
            difficulty=s.get("difficulty", "easy"),
            # HARDENING PASS 2 (Jun 2026) — persist tools/products/safety_tips
            # on the Task so the mini-SOP has substance in the UI. Before
            # this fix these fields stayed empty on the Task doc, so the
            # Task Detail screen could only show the checklist — the user
            # correctly observed the preset was reduced to a 2-line stub.
            # The strings are English in the DB and translated at render
            # time via i18n `presets.maintenance.<preset>.<field>` keys;
            # the English list is used as a fallback for locales that
            # haven't translated the field yet.
            products=list(s.get("products") or []),
            tools=list(s.get("tools") or []),
            safety_tips=list(s.get("safety_tips") or []),
            checklist=[ChecklistItem(key=f"maintenance.{preset_key}.step_{i}" if preset_key else None, label=c, mandatory=True)
                       for i, c in enumerate(s.get("checklist", []))],
            next_due=first_due,
            last_completed_at=last_done_at,
            task_type=_preset_task_type(s),
            impact=s.get("impact", "core"),
        )
        await db.tasks.insert_one(task.model_dump())
        created_ids.append(task.id)
    return {"created_task_ids": created_ids, "count": len(created_ids)}


@api_router.post("/appliances/{app_id}/qr/regenerate")
async def regenerate_qr(app_id: str):
    new_token = uuid.uuid4().hex
    result = await db.appliances.update_one({"id": app_id}, {"$set": {"qr_token": new_token}})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Appliance not found")
    return {"qr_token": new_token}


# =============================================================================
# PHASE 4 — AI VISION ENRICHMENT ON EXISTING APPLIANCE (Nov 2026, HomeTPM 1.1)
# =============================================================================
# These two endpoints let the user improve an EXISTING appliance using AI
# Vision without ever creating a new record. The flow is strictly:
#
#   client → POST /ai-vision/preview   (image → returns suggested diff)
#   user confirms the fields           (frontend sheet, per-field toggles)
#   client → POST /ai-vision/apply     (only confirmed fields are written)
#
# Invariants:
#   1. SAME appliance.id, SAME qr_token, SAME room_id, SAME created_at
#   2. Tasks / Completions / Timeline NEVER touched by this flow
#   3. maintenance baseline NEVER touched by this flow
#   4. No field is overwritten with an empty/null/less-reliable value
#   5. Mismatches between existing and detected values are flagged as
#      `conflict` in the preview — the frontend MUST ask the user to
#      explicitly accept the override
#   6. Preview endpoint NEVER writes (idempotent for the user)
# =============================================================================

# Fields we allow Vision to populate. category_key is included but requires
# explicit user override when there's an existing one — never auto-change.
_VISION_FILLABLE_FIELDS = ("brand", "model", "category_key", "name")
# Minimum model/brand confidence to show as a non-conflict "fillable".
# Low confidence results are still shown but tagged `low_confidence` so the
# frontend can gate them behind an extra tap.
_VISION_MIN_CONFIDENCE_FILL = 0.55
_VISION_MIN_CONFIDENCE_CONFLICT = 0.70


def _vision_normalise(v: Any) -> str:
    """Trim + collapse whitespace. Used both to decide 'empty' and to compare."""
    return " ".join(str(v or "").split()).strip()


def _vision_build_preview(appliance: Dict[str, Any], detected: Dict[str, Any]) -> Dict[str, Any]:
    """Build a per-field diff between existing appliance and detected AI output.

    For each field we emit:
      - action: "fill"        → appliance field is empty, detected is non-empty
                "conflict"    → both are non-empty and differ meaningfully
                "match"       → identical (idempotent)
                "skip"        → detected is empty / confidence too low
      - existing_value, detected_value, confidence
    """
    # Map the preview field name → the key the AI returns in its JSON output.
    # Keep BOTH forms so an older AI response still slots in cleanly.
    _AI_KEY_BY_FIELD = {
        "brand": ("brand",),
        "model": ("model",),
        "category_key": ("category_key", "category"),
        "name": ("name", "name_suggestion"),
    }
    confidence = float(detected.get("confidence") or 0.0)
    fields_out: Dict[str, Dict[str, Any]] = {}
    for key in _VISION_FILLABLE_FIELDS:
        existing_raw = appliance.get(key)
        detected_raw = None
        for ai_key in _AI_KEY_BY_FIELD.get(key, (key,)):
            if detected.get(ai_key):
                detected_raw = detected.get(ai_key)
                break
        existing = _vision_normalise(existing_raw)
        new = _vision_normalise(detected_raw)
        if not new:
            fields_out[key] = {"action": "skip", "existing_value": existing_raw, "detected_value": None, "confidence": confidence}
            continue
        if not existing:
            # Null-protection pass: don't offer "fill" with a <low confidence>
            # value — frontend can still show it but marked low_confidence.
            action = "fill" if confidence >= _VISION_MIN_CONFIDENCE_FILL else "fill_low_confidence"
            fields_out[key] = {"action": action, "existing_value": None, "detected_value": new, "confidence": confidence}
            continue
        if existing.casefold() == new.casefold():
            fields_out[key] = {"action": "match", "existing_value": existing_raw, "detected_value": new, "confidence": confidence}
            continue
        # Both non-empty and they differ → conflict.
        action = "conflict" if confidence >= _VISION_MIN_CONFIDENCE_CONFLICT else "conflict_low_confidence"
        fields_out[key] = {"action": action, "existing_value": existing_raw, "detected_value": new, "confidence": confidence}
    return fields_out


@api_router.post("/appliances/{app_id}/ai-vision/preview")
async def appliance_ai_vision_preview(app_id: str, payload: Dict[str, Any] = Body(...), request: Request = None):
    """Generate a per-field DIFF preview for an existing appliance using AI
    Vision. Does NOT persist anything. User confirms selected fields and
    then calls /apply with the whitelist.
    """
    # Tenant-scoped: db.appliances is auto-scoped by home_id.
    appliance = await db.appliances.find_one({"id": app_id}, {"_id": 0})
    if not appliance:
        raise HTTPException(status_code=404, detail="appliance_not_found")

    # Delegate to the existing vision analyser so we don't duplicate pipeline
    # logic (quota reservation, HEIC guard, idempotency are already there).
    detected = await ai_vision_analyze_appliance(payload=payload, request=request)
    if not isinstance(detected, dict) or not detected.get("detected"):
        return {
            "appliance_id": app_id,
            "detected": False,
            "fields": {},
            "confidence": 0.0,
            "hints": (detected.get("hints") if isinstance(detected, dict) else []) or [],
            "preserves": {
                "id": app_id,
                "qr_token": appliance.get("qr_token"),
                "room_id": appliance.get("room_id"),
                "created_at": appliance.get("created_at"),
            },
        }

    diff = _vision_build_preview(appliance, detected)
    return {
        "appliance_id": app_id,
        "detected": True,
        "confidence": float(detected.get("confidence") or 0.0),
        "fields": diff,
        "hints": detected.get("hints") or [],
        # Explicit contract: these are preserved by the apply step.
        "preserves": {
            "id": app_id,
            "qr_token": appliance.get("qr_token"),
            "room_id": appliance.get("room_id"),
            "created_at": appliance.get("created_at"),
        },
    }


@api_router.post("/appliances/{app_id}/ai-vision/apply")
async def appliance_ai_vision_apply(app_id: str, payload: Dict[str, Any] = Body(...)):
    """Apply a user-confirmed subset of the AI Vision preview to the SAME
    appliance record. Preserves id, qr_token, room_id and any field the
    client did not explicitly include. Null-protected server-side.

    Expected payload shape:
      {
        "fields": {
          "brand":        "Bosch",     // optional
          "model":        "WAN28281",  // optional
          "category_key": "washer",    // optional
          "name":         "Lavatrice"  // optional
        },
        "accept_conflicts": ["brand"]   // optional; keys the user ACK'd
      }

    Server-side protection:
      - unknown keys ignored
      - empty / whitespace-only values ignored (null protection)
      - values that differ from the existing non-empty value WITHOUT the
        key being in `accept_conflicts` are REJECTED (409)
      - id, qr_token, room_id, created_at, user attachments, serial,
        warranty, purchase_date are never touched by this endpoint
    """
    appliance = await db.appliances.find_one({"id": app_id}, {"_id": 0})
    if not appliance:
        raise HTTPException(status_code=404, detail="appliance_not_found")

    fields_in = (payload or {}).get("fields") or {}
    if not isinstance(fields_in, dict):
        raise HTTPException(status_code=422, detail="invalid_fields")
    accept_conflicts = set((payload or {}).get("accept_conflicts") or [])

    to_set: Dict[str, Any] = {}
    rejected: Dict[str, str] = {}
    for key, raw_val in fields_in.items():
        if key not in _VISION_FILLABLE_FIELDS:
            # Silently ignore unknown keys so the whitelist is airtight.
            continue
        new_val = _vision_normalise(raw_val)
        if not new_val:
            # Null-protection — never set a non-null field to empty.
            rejected[key] = "empty_value"
            continue
        existing = _vision_normalise(appliance.get(key))
        if existing and existing.casefold() != new_val.casefold() and key not in accept_conflicts:
            rejected[key] = "conflict_not_accepted"
            continue
        to_set[key] = new_val

    if not to_set:
        return {
            "applied": False,
            "appliance_id": app_id,
            "updated_fields": [],
            "rejected": rejected,
            # Reassurance: nothing was persisted.
            "preserved": {k: appliance.get(k) for k in ("id", "qr_token", "room_id", "created_at")},
        }

    to_set["updated_at"] = now_utc()
    # Statistics V2 (Nov 2026): bump `last_enriched_at` ONLY when at least
    # one of the enrichment-tracked fields is actually being written. The
    # AI Vision apply endpoint already filters to `_VISION_FILLABLE_FIELDS`
    # which overlaps with ENRICHMENT_FIELDS below, but we assert the
    # overlap explicitly to be semantically correct going forward.
    _ENRICHMENT_FIELDS_VISION = {"brand", "model", "serial", "purchase_date", "warranty_expiry", "category_key"}
    if any(k in _ENRICHMENT_FIELDS_VISION for k in to_set.keys()):
        to_set["last_enriched_at"] = to_set["updated_at"]
    result = await db.appliances.update_one({"id": app_id}, {"$set": to_set})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="appliance_not_found")

    refreshed = await db.appliances.find_one({"id": app_id}, {"_id": 0})
    return {
        "applied": True,
        "appliance_id": app_id,
        "updated_fields": [k for k in to_set.keys() if k != "updated_at"],
        "rejected": rejected,
        "preserved": {k: refreshed.get(k) for k in ("id", "qr_token", "room_id", "created_at")},
        "appliance": refreshed,
    }



# Completions
@api_router.post("/completions")
async def create_completion(payload: CompletionCreate):
    task = await db.tasks.find_one({"id": payload.task_id}, {"_id": 0})
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    completion = Completion(**payload.model_dump())
    await db.completions.insert_one(completion.model_dump())
    rule = RecurrenceRule(**task["recurrence"])
    # Advance from the LATER of `now` and the previously scheduled next_due.
    # This preserves rhythm when a user completes a task early (a daily task
    # done today doesn't move its next occurrence *before* the originally
    # scheduled tomorrow).
    now = now_utc()
    prev_nd = parse_dt(task.get("next_due")) or now
    base = max(now, prev_nd)
    next_due = advance_next_due(now, rule, from_date=base)
    await db.tasks.update_one(
        {"id": payload.task_id},
        {"$set": {"last_completed_at": completion.completed_at, "next_due": next_due}},
    )
    return serialize_completion(completion.model_dump())


@api_router.get("/completions")
async def list_completions(task_id: Optional[str] = None, limit: int = 100):
    q: Dict[str, Any] = {}
    if task_id:
        q["task_id"] = task_id
    docs = await db.completions.find(q, {"_id": 0}).sort("completed_at", -1).to_list(limit)
    return [serialize_completion(d) for d in docs]


# Dashboard
@api_router.get("/dashboard")
async def dashboard():
    tasks = await db.tasks.find({}, {"_id": 0}).to_list(1000)
    now = now_utc()
    today_end = now.replace(hour=23, minute=59, second=59, microsecond=0)
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_end = today_start + timedelta(days=7)

    today: List[Dict[str, Any]] = []
    upcoming: List[Dict[str, Any]] = []
    overdue: List[Dict[str, Any]] = []
    for t in tasks:
        nd = parse_dt(t.get("next_due"))
        if not nd:
            continue
        s = serialize_task(t)
        if nd < today_start:
            overdue.append(s)
        elif nd <= today_end:
            today.append(s)
        elif nd <= week_end:
            upcoming.append(s)
    today.sort(key=lambda x: x["next_due"])
    upcoming.sort(key=lambda x: x["next_due"])
    overdue.sort(key=lambda x: x["next_due"])

    last_7 = now - timedelta(days=7)
    completed_recent = await db.completions.count_documents({"completed_at": {"$gte": last_7}})

    health = await compute_health_score()
    today_completed = await db.completions.count_documents({"completed_at": {"$gte": today_start, "$lte": today_end}})
    # scheduled_today = tasks currently due today + tasks already completed today (which had advanced past today)
    scheduled_today = len(today) + today_completed
    completion_pct = int(round((today_completed / scheduled_today) * 100)) if scheduled_today > 0 else 100

    return {
        "today": today,
        "upcoming": upcoming,
        "overdue": overdue,
        "counts": {
            "today": len(today),
            "upcoming": len(upcoming),
            "overdue": len(overdue),
            "total_tasks": len(tasks),
            "completed_last_7_days": completed_recent,
        },
        "health_score": health["score"],
        "health_score_null": bool(health.get("score_null", False)),
        "health_status": health.get("status", "healthy"),
        "is_new_user": health.get("is_new_user", False),
        "completion_pct": completion_pct,
    }


# ---------- Home Health Score v5 (Oct 2026) ----------
#
# Operational-only score. Describes the state of the KNOWN part of the home.
# NOT engagement, NOT profile completeness, NOT gamification.
#
# INPUTS (only these):
#   • CORE overdue tasks (dominant signal).
#   • `home_insights` state=active that are TRULY operational (whitelist).
#
# EXPLICITLY EXCLUDED:
#   • streak / consistency / completion counts
#   • optional tasks (any state)
#   • appliance enrichment %
#   • household_context coverage
#   • `suggestions` collection
#   • warranty_expiry alone
#   • subscription tier / engagement
#
# LEARNING RULE (unambiguous):
#   core_tasks_count == 0  →  score=None, status="learning"
#   otherwise              →  numeric score, status ∈ {healthy|attention|critical}
#   The old "100 by default for an empty home" is GONE.
#
# No bonuses. No floor. clamp(0, 100) is the only guard.

# Operational insight whitelist — verified against intelligence_engine.py.
# Only `type` values here contribute penalty; everything else (enrichment,
# missing_information, frequency_review, home_observation welcome/aqi) is
# ignored by Health.
HEALTH_OPERATIONAL_INSIGHT_TYPES: Set[str] = {
    "maintenance_question",
    "seasonal_preparation",
    "schedule_suggestion",   # only penalised when priority=high (see below)
}

# Thresholds (0..100). Calibrated so that:
#   - 1 CORE 1d late  → 98 healthy
#   - 1 CORE 20d late → ~72 attention
#   - 2 CORE 4d + insight HIGH → ~66 attention
#   - 7 CORE 15+d → ~15 critical
HEALTH_THRESHOLDS = {"critical_lt": 40, "attention_lt": 75}

# Overdue penalty curve (per task, days late ≥ 1).
def _overdue_penalty_v5(days: int) -> float:
    if days <= 0:
        return 0.0
    if days == 1:
        return 2.0
    if days == 2:
        return 4.0
    if days == 3:
        return 6.0
    if days == 4:
        return 8.0
    if days <= 7:
        return 8.0 + (days - 4) * 2.0            # 5d→10, 6d→12, 7d→14
    if days <= 14:
        return 14.0 + (days - 7) * 1.0           # 8d→15 … 14d→21 (step +1)
    if days <= 30:
        return min(34.0, 21.0 + (days - 14) * 0.9)  # 15d→21.9 … 20d→26.4 … 30d→35.4→cap 34
    return 35.0  # 30+d plateau


def _classify_health_status(score: Optional[int]) -> str:
    if score is None:
        return "learning"
    if score < HEALTH_THRESHOLDS["critical_lt"]:
        return "critical"
    if score < HEALTH_THRESHOLDS["attention_lt"]:
        return "attention"
    return "healthy"


async def _fetch_operational_insights(home_id: Optional[str]) -> List[Dict[str, Any]]:
    """Return active home_insights that match the operational whitelist."""
    if not home_id:
        return []
    try:
        q = {"home_id": home_id, "state": "active"}
        rows = await _raw_db.home_insights.find(q, {"_id": 0}).to_list(100)
        out: List[Dict[str, Any]] = []
        for r in rows:
            t = str(r.get("type") or "")
            prio = str(r.get("priority") or "medium")
            if t == "schedule_suggestion":
                if prio == "high":
                    out.append(r)
            elif t in HEALTH_OPERATIONAL_INSIGHT_TYPES:
                out.append(r)
        return out
    except Exception:
        logging.exception("_fetch_operational_insights failed (continuing with []")
        return []


async def compute_health_score() -> Dict[str, Any]:
    """Operational-only Health Score (v5, Oct 2026). See block header above.

    Nov 2026 security hardening: Health Score MUST read ONLY the current
    home's tasks. We now:
      1. Fail-closed when no home scope is active (HTTP 403).
      2. Pass `{"home_id": home_id}` EXPLICITLY to the task query, in
         addition to the scoped-proxy's own auto-injection. Double belt.
    """
    home_id = _current_home_id.get() if _current_home_id else None
    if not home_id:
        raise HTTPException(status_code=403, detail="home scope required")
    tasks = await db.tasks.find({"home_id": home_id}, {"_id": 0}).to_list(2000)
    now = now_utc()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)

    # --------- "Currently operational" filter -----------------------------
    # A task counts towards Health only when it represents a real, current
    # commitment. We exclude:
    #   • Legacy `is_suggestion=True` docs (removed from the write path
    #     months ago but may still exist in older databases).
    #   • Docs flagged as archived/deleted/disabled via any of the common
    #     boolean/status fields (defensive — nothing writes them today).
    #   • Soft-deleted docs with a `deleted_at` timestamp.
    # Nothing else is filtered: a legitimate CORE task with no completion
    # history is a real overdue and MUST stay in the score.
    _INACTIVE_STATUS = {"archived", "deleted", "disabled", "paused", "removed", "trash", "trashed"}

    def _is_operational(t: Dict[str, Any]) -> bool:
        if t.get("is_suggestion") is True:
            return False
        if t.get("archived") is True or t.get("deleted") is True:
            return False
        if t.get("deleted_at") is not None:
            return False
        if t.get("is_active") is False or t.get("active") is False:
            return False
        if isinstance(t.get("status"), str) and t["status"].lower() in _INACTIVE_STATUS:
            return False
        if isinstance(t.get("state"), str) and t["state"].lower() in _INACTIVE_STATUS:
            return False
        return True

    tasks = [t for t in tasks if _is_operational(t)]

    # --------- Dedupe stale duplicates ------------------------------------
    # If plan/regenerate was ever interrupted mid-run (or if an older build
    # created a duplicate for the same semantic slot) the database can hold
    # multiple CORE tasks that share the same `(appliance_id, key)` for the
    # same home. For Health purposes we keep ONLY the most recently created
    # one — the older orphans are not currently operational commitments.
    # Tasks without both `appliance_id` and `key` cannot be deduped and are
    # always kept (so user-authored tasks are never collapsed by accident).
    from collections import defaultdict as _dd
    _dup_bucket: Dict[Tuple[Any, Any], List[Dict[str, Any]]] = _dd(list)
    _kept: List[Dict[str, Any]] = []
    duplicates_dropped = 0
    for t in tasks:
        aid = t.get("appliance_id")
        key = t.get("key")
        if aid and key:
            _dup_bucket[(aid, key)].append(t)
        else:
            _kept.append(t)
    for pair, bucket in _dup_bucket.items():
        if len(bucket) == 1:
            _kept.append(bucket[0])
            continue
        # Prefer the one with the most recent `created_at`; break ties on
        # the most recent `last_completed_at` (a real commitment that has
        # been worked on wins over a stale template).
        bucket.sort(
            key=lambda t: (
                parse_dt(t.get("last_completed_at")) or datetime.min.replace(tzinfo=timezone.utc),
                parse_dt(t.get("created_at")) or datetime.min.replace(tzinfo=timezone.utc),
            ),
            reverse=True,
        )
        _kept.append(bucket[0])
        duplicates_dropped += len(bucket) - 1
    tasks = _kept

    core_tasks = [t for t in tasks if t.get("impact", "core") != "optional"]
    optional_tasks = [t for t in tasks if t.get("impact") == "optional"]

    # ---- LEARNING guard (unambiguous): zero CORE → null score ------------
    if len(core_tasks) == 0:
        appliance_count = await db.appliances.count_documents({})
        room_count = await db.rooms.count_documents({})
        return {
            "score": None,
            "score_null": True,
            "status": "learning",
            "is_new_user": True,
            "version": "v5",
            # Legacy weights kept as None for backward-compat of consumers that
            # still read the key; they are informational only.
            "weights": {"cleaning": None, "maintenance": None, "consistency": None},
            "breakdown": {
                "overdue": {
                    "penalty": 0.0, "cap": 85.0, "deep_neglect_bump": 0,
                    "count": 0,
                    "by_severity": {"1d": 0, "2_4d": 0, "5_7d": 0, "8_14d": 0, "15plus": 0},
                },
                "insights": {
                    "penalty": 0.0, "cap": 30.0, "count": 0,
                    "by_priority": {"high": 0, "medium": 0, "low": 0},
                    "suppressed_by_overdue": 0,
                },
                "excluded": {
                    "optional_tasks_count": len(optional_tasks),
                    "appliance_count": appliance_count,
                    "room_count": room_count,
                    "duplicates_dropped": duplicates_dropped,
                },
                # Legacy keys retained but drained — consumers must switch to
                # the new fields above. Health detail v5 ignores these.
                "cleaning": {"score": 0, "overdue": 0, "count": 0},
                "maintenance": {"score": 0, "overdue": 0, "count": 0, "defined": False},
                "consistency": {"score": 0, "streak": 0, "completions_30d": 0, "completions_7d": 0, "days_active_7": 0, "bonus": 0.0},
                "optional": {"count": len(optional_tasks), "excluded_from_score": True},
                "core": {"total": 0, "overdue": 0, "penalty": 0.0, "by_severity": {"1d": 0, "2_4d": 0, "5_7d": 0, "8_14d": 0, "15plus": 0}},
            },
            "reasons_up": [],
            "reasons_down": [],
            "tips": ["learning"],
        }

    # ---- Overdue penalty -------------------------------------------------
    overdue_penalty_total = 0.0
    overdue_count = 0
    overdue_task_ids: Set[str] = set()
    stale_next_due_dropped = 0
    by_severity = {"1d": 0, "2_4d": 0, "5_7d": 0, "8_14d": 0, "15plus": 0}

    for t in core_tasks:
        nd = parse_dt(t.get("next_due"))
        if not nd or nd >= today_start:
            continue
        # Stale-completed guard: if a completion was logged AFTER next_due
        # but the write-path (older code or interrupted flow) failed to
        # advance next_due, the task is NOT a current overdue — the user
        # has already done it. Treat it as "pending next advance", not debt.
        lc = parse_dt(t.get("last_completed_at"))
        if lc and lc >= nd:
            stale_next_due_dropped += 1
            continue
        days = (today_start - nd).days
        overdue_count += 1
        overdue_task_ids.add(str(t.get("id") or ""))
        overdue_penalty_total += _overdue_penalty_v5(days)
        if days == 1:
            by_severity["1d"] += 1
        elif days <= 4:
            by_severity["2_4d"] += 1
        elif days <= 7:
            by_severity["5_7d"] += 1
        elif days <= 14:
            by_severity["8_14d"] += 1
        else:
            by_severity["15plus"] += 1

    # Deep-neglect bump: 3+ tasks stuck ≥15 days signals systemic neglect.
    deep_neglect_bump = 10.0 if by_severity["15plus"] >= 3 else 0.0
    overdue_penalty_total += deep_neglect_bump
    overdue_penalty_total = min(overdue_penalty_total, 85.0)

    # ---- Operational insight penalty ------------------------------------
    home_id = _current_home_id.get() if _current_home_id else None
    insights = await _fetch_operational_insights(home_id)

    insight_penalty_total = 0.0
    insight_count = 0
    by_priority = {"high": 0, "medium": 0, "low": 0}
    suppressed_by_overdue = 0

    for ins in insights:
        prio = str(ins.get("priority") or "medium")
        # Collision rule: insight pointing to an already-overdue task is
        # suppressed to avoid double penalty. Only reliable link we have.
        tid = str(ins.get("task_id") or "")
        if tid and tid in overdue_task_ids:
            suppressed_by_overdue += 1
            continue
        if prio == "high":
            insight_penalty_total += 18.0
            by_priority["high"] += 1
            insight_count += 1
        elif prio == "medium":
            insight_penalty_total += 6.0
            by_priority["medium"] += 1
            insight_count += 1
        else:
            by_priority["low"] += 1  # counted, zero penalty
    insight_penalty_total = min(insight_penalty_total, 30.0)

    # ---- Final score -----------------------------------------------------
    raw_score = 100.0 - overdue_penalty_total - insight_penalty_total
    final_score = int(max(0, min(100, round(raw_score))))
    status = _classify_health_status(final_score)

    # ---- Reasons / tips (localisation keys only, no English literals) ----
    reasons_down: List[Dict[str, Any]] = []
    reasons_up: List[Dict[str, Any]] = []
    tips: List[str] = []

    if overdue_count == 0 and insight_count == 0:
        reasons_up.append({"key": "all_clear"})
    if overdue_count == 1:
        reasons_down.append({"key": "overdue_core_one"})
    elif overdue_count >= 2:
        reasons_down.append({"key": "overdue_core_some", "n": overdue_count})
    if by_priority["high"] > 0:
        reasons_down.append({"key": "insight_operational_high", "n": by_priority["high"]})
    elif by_priority["medium"] > 0:
        reasons_down.append({"key": "insight_operational_medium", "n": by_priority["medium"]})
    if by_severity["15plus"] >= 3:
        reasons_down.append({"key": "deep_neglect"})

    if overdue_count > 0:
        tips.append("clear_overdue")
    if by_priority["high"] > 0 or by_priority["medium"] > 0:
        tips.append("resolve_attentions")

    return {
        "score": final_score,
        "score_null": False,
        "status": status,
        "is_new_user": False,
        "version": "v5",
        "weights": {"cleaning": None, "maintenance": None, "consistency": None},
        "breakdown": {
            "overdue": {
                "penalty": round(overdue_penalty_total, 1),
                "cap": 85.0,
                "deep_neglect_bump": int(deep_neglect_bump),
                "count": overdue_count,
                "by_severity": by_severity,
            },
            "insights": {
                "penalty": round(insight_penalty_total, 1),
                "cap": 30.0,
                "count": insight_count,
                "by_priority": by_priority,
                "suppressed_by_overdue": suppressed_by_overdue,
            },
            "excluded": {
                "optional_tasks_count": len(optional_tasks),
                "non_operational_insights_count": max(0, len(insights) - insight_count - suppressed_by_overdue),
                "duplicates_dropped": duplicates_dropped,
                "stale_next_due_dropped": stale_next_due_dropped,
            },
            # Legacy keys retained as drained placeholders for any consumer
            # that still reads them. Health Detail v5 ignores these entirely.
            "cleaning": {"score": final_score, "overdue": overdue_count, "count": sum(1 for t in core_tasks if t.get("category", "cleaning") == "cleaning")},
            "maintenance": {"score": final_score, "overdue": 0, "count": sum(1 for t in core_tasks if t.get("category") == "maintenance"), "defined": any(t.get("category") == "maintenance" for t in core_tasks)},
            "consistency": {"score": 0, "streak": 0, "completions_30d": 0, "completions_7d": 0, "days_active_7": 0, "bonus": 0.0},
            "optional": {"count": len(optional_tasks), "excluded_from_score": True},
            "core": {"total": len(core_tasks), "overdue": overdue_count, "penalty": round(overdue_penalty_total, 1), "by_severity": by_severity},
        },
        "reasons_up": reasons_up,
        "reasons_down": reasons_down,
        "tips": tips,
    }


@api_router.get("/health-score")
async def health_score_endpoint():
    return await compute_health_score()


# ──────────────────────────────────────────────────────────────────────────
# Debug / diagnostic endpoint — scoped to the caller's own home via the
# standard auth middleware. Returns an aggregated breakdown of overdue CORE
# tasks so support can distinguish "real operational debt" from "legacy /
# duplicates / stale next_due / orphans" WITHOUT exposing the raw task
# payload (names, notes, bodies are intentionally omitted).
# ──────────────────────────────────────────────────────────────────────────
@api_router.get("/debug/overdue-breakdown")
async def debug_overdue_breakdown(request: Request):
    """
    Pure diagnostic endpoint — STRICTLY scoped on the caller's current home.

    Nov 2026 security hardening:
      • Fail-closed when no home scope is active (HTTP 403).
      • The explicit `{"home_id": home_id}` query mirrors Health V5.
      • Cross-tenant / cross-home reads have been removed:
          - no listing of tasks for OTHER homes of the same account
          - no global `tasks_without_home_id` / `tasks_with_null_home_id`
            scans against _raw_db (they bypassed the scope).
      • The account's membership list is still returned (membership
        docs belong to the account, not to a home) so the caller can
        still detect the "multi-home ghost" root cause for THEIR account.
    """
    home_id = _current_home_id.get() if _current_home_id else None
    if not home_id:
        raise HTTPException(status_code=403, detail="home scope required")

    now = now_utc()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    tasks = await db.tasks.find({"home_id": home_id}, {"_id": 0}).to_list(5000)

    appl_ids = {a["id"] async for a in db.appliances.find({"home_id": home_id}, {"id": 1, "_id": 0})}
    room_ids = {r["id"] async for r in db.rooms.find({"home_id": home_id}, {"id": 1, "_id": 0})}

    _INACTIVE = {"archived", "deleted", "disabled", "paused", "removed", "trash", "trashed"}

    total = len(tasks)
    optional_count = 0
    legacy_is_suggestion = 0
    archived_or_deleted = 0
    status_inactive = 0
    core_total = 0
    overdue_raw = 0
    overdue_after_filter = 0
    stale_next_due = 0
    orphan_appliance = 0
    orphan_room = 0
    missing_impact_field = 0

    # Added Nov 2026 — diagnostic surface for the ghost-overdue investigation.
    auto_generated_true = 0
    auto_generated_false_or_missing = 0
    appliance_id_null = 0
    room_id_null = 0
    by_task_type: Dict[str, int] = {}
    by_category: Dict[str, int] = {}
    by_impact: Dict[str, int] = {}
    created_at_by_day: Dict[str, int] = {}
    oldest_created_at: Optional[datetime] = None
    newest_created_at: Optional[datetime] = None
    oldest_next_due: Optional[datetime] = None
    newest_next_due: Optional[datetime] = None

    from collections import defaultdict as _dd
    dup_by_appliance_key: Dict[Tuple[Any, Any], int] = _dd(int)
    dup_by_room_key: Dict[Tuple[Any, Any], int] = _dd(int)
    overdue_sample: List[Dict[str, Any]] = []

    for t in tasks:
        if "impact" not in t:
            missing_impact_field += 1
        if t.get("impact") == "optional":
            optional_count += 1
            continue
        if t.get("is_suggestion") is True:
            legacy_is_suggestion += 1
            continue
        if t.get("archived") is True or t.get("deleted") is True or t.get("deleted_at") is not None:
            archived_or_deleted += 1
            continue
        if isinstance(t.get("status"), str) and t["status"].lower() in _INACTIVE:
            status_inactive += 1
            continue
        if isinstance(t.get("state"), str) and t["state"].lower() in _INACTIVE:
            status_inactive += 1
            continue
        core_total += 1
        nd = parse_dt(t.get("next_due"))
        if not nd or nd >= today_start:
            continue
        overdue_raw += 1
        lc = parse_dt(t.get("last_completed_at"))
        if lc and lc >= nd:
            stale_next_due += 1
            continue
        aid = t.get("appliance_id"); rid = t.get("room_id")
        if aid and aid not in appl_ids:
            orphan_appliance += 1
        if rid and rid not in room_ids:
            orphan_room += 1
        key = t.get("key")
        if aid and key:
            dup_by_appliance_key[(aid, key)] += 1
        if (not aid) and rid and key:
            dup_by_room_key[(rid, key)] += 1

        # Aggregate on the OPERATIONAL overdue set only.
        if t.get("auto_generated") is True:
            auto_generated_true += 1
        else:
            auto_generated_false_or_missing += 1
        if not aid:
            appliance_id_null += 1
        if not rid:
            room_id_null += 1
        tt = str(t.get("task_type") or "unknown")
        by_task_type[tt] = by_task_type.get(tt, 0) + 1
        cat = str(t.get("category") or "unknown")
        by_category[cat] = by_category.get(cat, 0) + 1
        imp = str(t.get("impact") or "core")
        by_impact[imp] = by_impact.get(imp, 0) + 1
        ca = parse_dt(t.get("created_at"))
        if ca:
            day_key = ca.strftime("%Y-%m-%d")
            created_at_by_day[day_key] = created_at_by_day.get(day_key, 0) + 1
            if oldest_created_at is None or ca < oldest_created_at: oldest_created_at = ca
            if newest_created_at is None or ca > newest_created_at: newest_created_at = ca
        if oldest_next_due is None or nd < oldest_next_due: oldest_next_due = nd
        if newest_next_due is None or nd > newest_next_due: newest_next_due = nd

        overdue_after_filter += 1
        if len(overdue_sample) < 20:
            overdue_sample.append({
                "id": t.get("id"),
                "key": key,
                "task_type": t.get("task_type"),
                "category": t.get("category"),
                "appliance_id": aid,
                "room_id": rid,
                "next_due": nd.isoformat() if nd else None,
                "last_completed_at": (lc.isoformat() if lc else None),
                "days_overdue": (today_start - nd).days if nd else None,
                "created_at": (parse_dt(t.get("created_at")) or now).isoformat(),
                "auto_generated": bool(t.get("auto_generated")),
                "appliance_orphan": bool(aid and aid not in appl_ids),
                "room_orphan": bool(rid and rid not in room_ids),
            })

    duplicate_slots_appliance = sum(1 for v in dup_by_appliance_key.values() if v > 1)
    duplicate_tasks_appliance = sum(v - 1 for v in dup_by_appliance_key.values() if v > 1)
    duplicate_slots_room = sum(1 for v in dup_by_room_key.values() if v > 1)
    duplicate_tasks_room = sum(v - 1 for v in dup_by_room_key.values() if v > 1)
    top_dup_appliance = sorted(
        [{"appliance_id": a, "key": k, "count": v} for (a, k), v in dup_by_appliance_key.items() if v > 1],
        key=lambda x: x["count"], reverse=True)[:10]
    top_dup_room = sorted(
        [{"room_id": r, "key": k, "count": v} for (r, k), v in dup_by_room_key.items() if v > 1],
        key=lambda x: x["count"], reverse=True)[:10]

    # Nov 2026 — expose membership state for the AUTH account so the caller
    # can confirm/deny the "ghost home" hypothesis for themselves. We do NOT
    # count tasks on OTHER homes (that would still be a cross-tenant read).
    active_home_id = _current_home_id.get() if _current_home_id else None
    account_memberships: List[Dict[str, Any]] = []
    try:
        from auth_module import _current_account as _ca_fn
        payload = await _ca_fn(request)
        account_id = payload.get("sub")
        async for m in _raw_db.home_memberships.find({"account_id": account_id}, {"_id": 0}):
            account_memberships.append({
                "home_id": m.get("home_id"),
                "role": m.get("role"),
                "joined_at": (parse_dt(m.get("joined_at")) or now).isoformat() if m.get("joined_at") else None,
                "is_active": m.get("home_id") == active_home_id,
            })
    except Exception as exc:
        logging.warning("debug_overdue_breakdown: membership enum failed: %s", exc)

    return {
        "scope": {
            "active_home_id": active_home_id,
            "account_memberships": account_memberships,
            "account_has_multiple_homes": len(account_memberships) > 1,
        },
        "home": {
            "total_tasks": total,
            "optional_excluded": optional_count,
            "legacy_is_suggestion_excluded": legacy_is_suggestion,
            "archived_or_deleted_excluded": archived_or_deleted,
            "status_inactive_excluded": status_inactive,
            "core_total_operational": core_total,
            "appliances": len(appl_ids),
            "rooms": len(room_ids),
        },
        "overdue": {
            "raw_count": overdue_raw,
            "stale_next_due_dropped": stale_next_due,
            "operational_count": overdue_after_filter,
            "orphan_appliance": orphan_appliance,
            "orphan_room": orphan_room,
            "duplicate_slots_appliance_key": duplicate_slots_appliance,
            "duplicate_tasks_appliance_key_total": duplicate_tasks_appliance,
            "duplicate_slots_room_key": duplicate_slots_room,
            "duplicate_tasks_room_key_total": duplicate_tasks_room,
            "missing_impact_field_global": missing_impact_field,
            "auto_generated_true": auto_generated_true,
            "auto_generated_false_or_missing": auto_generated_false_or_missing,
            "appliance_id_null": appliance_id_null,
            "room_id_null": room_id_null,
            "by_task_type": by_task_type,
            "by_category": by_category,
            "by_impact": by_impact,
            "created_at_by_day": created_at_by_day,
            "oldest_created_at": oldest_created_at.isoformat() if oldest_created_at else None,
            "newest_created_at": newest_created_at.isoformat() if newest_created_at else None,
            "oldest_next_due": oldest_next_due.isoformat() if oldest_next_due else None,
            "newest_next_due": newest_next_due.isoformat() if newest_next_due else None,
        },
        "top_duplicates": {
            "by_appliance_key": top_dup_appliance,
            "by_room_key_appliance_null": top_dup_room,
        },
        "selection_criteria": {
            "included_when": "impact!=optional AND not is_suggestion AND not archived/deleted AND status not in {archived,deleted,disabled,paused,removed,trash,trashed} AND next_due<today_start AND (last_completed_at is None OR last_completed_at<next_due)",
            "deduped_by": "(appliance_id, key) — keeps the most recently completed, then most recently created",
        },
        "sample_up_to_20": overdue_sample,
    }


# Statistics
@api_router.get("/stats")
async def stats():
    now = now_utc()
    last_30 = now - timedelta(days=30)
    last_7 = now - timedelta(days=7)

    completions_30 = await db.completions.count_documents({"completed_at": {"$gte": last_30}})
    completions_7 = await db.completions.count_documents({"completed_at": {"$gte": last_7}})

    hs = await compute_health_score()

    return {
        "completed_last_30_days": completions_30,
        "completed_last_7_days": completions_7,
        "home_health_score": hs["score"],
        "home_health_score_null": bool(hs.get("score_null", False)),
        "home_health_status": hs.get("status", "healthy"),
        "is_new_user": hs.get("is_new_user", False),
    }


# ---------- Pet-specific task templates ----------
# BLOCCO C refactor (June 2026):
# - `clean_litter_box` (cat, ogni 2g core) è stato RIMOSSO. Il "scoop"
#   routine è coperto dalla Smart Suggestion `cat_litter_scoop`
#   (cooldown 2g, priority high, nessun overdue). Sostituito da un unico
#   Task maintenance completo `cat_litter_full_maintenance` (svuota +
#   igienizza vaschetta + sostituisci lettiera) con default 14 giorni,
#   personalizzabile.
# - `clean_dog_bed` e `wash_pet_bowls` sono usciti dai Task auto-generati.
#   Sono candidati Smart Suggestions per un'iterazione futura (basata su
#   preset activity/context) e potranno diventare Task via
#   "Programma attività" (BLOCCO E).
PET_TASKS: Dict[str, List[Dict[str, Any]]] = {
    "cat": [
        {"key": "cat_litter_full_maintenance",
         "default_name": "Litter box full maintenance",
         "icon": "paw-outline",
         "task_type": "maintenance",
         "recurrence": {"frequency": "custom_days", "interval": 14},
         "duration": 15, "difficulty": "easy",
         "room_key": "bathroom",
         "tools": ["Disposable gloves", "Scoop", "Rubbish bag (sealable)", "Microfiber cloth"],
         "products": ["Mild dish soap", "Warm water", "Pet-safe sanitiser spray (no bleach)"],
         "safety_tips": [
             "Always wear disposable gloves — cat litter can carry Toxoplasma gondii, especially risky for pregnant women",
             "Never use bleach or ammonia on the litter box — mixed with cat urine they release toxic fumes",
             "Wash hands thoroughly after the task, even if you wore gloves",
         ],
         "checklist_keys": [
             "litter_empty_all",
             "litter_wash_box",
             "litter_sanitize_box",
             "litter_refill_fresh",
         ]},
    ],
    "dog": [
        # Empty for now — see BLOCCO C notes above.
    ],
    "shared": [
        # Empty for now — see BLOCCO C notes above.
    ],
}


# ---------- Preferences (single-user MVP) ----------
PREFS_ID = "singleton"


def _prefs_defaults() -> Dict[str, Any]:
    return Preferences().model_dump()


async def get_prefs() -> Dict[str, Any]:
    doc = await db.preferences.find_one({"id": PREFS_ID}, {"_id": 0})
    if not doc:
        doc = _prefs_defaults()
        doc["id"] = PREFS_ID
        await db.preferences.insert_one(doc)
    # Ensure defaults are present for older docs.
    for k, v in _prefs_defaults().items():
        doc.setdefault(k, v)
    return doc


def _serialize_prefs(d: Dict[str, Any]) -> Dict[str, Any]:
    d = strip_id(dict(d))
    if isinstance(d.get("updated_at"), datetime):
        d["updated_at"] = iso(d["updated_at"])
    d.pop("id", None)
    return d


# House-profile → recurrence multiplier applied when we (re)generate frequencies.
# 4 elegant levels (v2 — Aug 2026):
#   minimalist  = only the essentials    (×2.0 — very sparse)
#   relaxed     = light rhythm           (×1.5)
#   balanced    = as-designed default    (×1.0)
#   impeccable  = thorough & polished    (×0.5 — clearly more frequent)
# Legacy `relax` / `premium` are mapped to the closest new level.
HOUSE_PROFILE_MULTIPLIER: Dict[str, float] = {
    "minimalist": 2.0,
    "relaxed": 1.5,
    "balanced": 1.0,
    "impeccable": 0.5,
    # Legacy aliases (kept so older DBs still work)
    "relax": 1.5,
    "premium": 0.5,
}


# Sanity bounds per recurrence unit. After applying the profile multiplier we
# clamp the resulting interval (in the SAME unit as the base) so:
#   • Daily tasks never become "3× a day" or "once every 2 weeks"
#   • Weekly tasks stay between "every 2 days" and "every 4 weeks"
#   • Monthly tasks (windows, deep maintenance) stay between ~3 weeks and 12
#     months so `impeccable` yields meaningfully more frequent — but not
#     absurd — reminders and `minimalist` still shows something within a
#     reasonable horizon.
# Values are (min_interval, max_interval) in the RULE'S native unit.
PROFILE_INTERVAL_BOUNDS: Dict[str, Tuple[int, int]] = {
    "daily":        (1, 3),
    "custom_days":  (1, 21),
    "weekly":       (1, 8),
    "monthly":      (1, 12),
    "yearly":       (1, 3),
}


def scaled_recurrence(base: Dict[str, Any], profile: str) -> Dict[str, Any]:
    profile = normalize_house_profile(profile)
    mult = HOUSE_PROFILE_MULTIPLIER.get(profile, 1.0)
    freq = base.get("frequency", "weekly")
    raw = base.get("interval", 1) * mult
    interval = max(1, int(round(raw)))
    lo, hi = PROFILE_INTERVAL_BOUNDS.get(freq, (1, 365))
    interval = max(lo, min(hi, interval))
    return {"frequency": freq, "interval": interval}


# ---------------------------------------------------------------------------
# House Style V2 (Nov 2026) — "preferenza non vincolante"
# ---------------------------------------------------------------------------
# Per HomeTPM 1.1 the house_profile MUST NOT alter CORE task frequencies nor
# appliance maintenance intervals. Those are either catalog-driven (CORE) or
# device-driven (maintenance). The profile is a modulation signal only for
# OPTIONAL tasks and for the Suggestions engine priority.
#
# Call sites that previously went through `scaled_recurrence` MUST now go
# through this helper and pass the preset's `impact` so we can decide whether
# to apply the multiplier. The underlying `scaled_recurrence` is preserved
# so the mathematical implementation stays in a single place and callers
# that explicitly want the OPTIONAL behaviour can rely on it directly.
def recurrence_for_impact(base: Dict[str, Any], profile: str, impact: str) -> Dict[str, Any]:
    """Return the recurrence dict a new task should be seeded with.

    * CORE tasks and maintenance: NEVER scaled by the house profile — we
      only normalize the shape ({frequency, interval}) so Mongo documents
      are consistent.
    * OPTIONAL tasks: scaled by the profile multiplier (clamped by
      ``PROFILE_INTERVAL_BOUNDS``) so new OPTIONAL tasks reflect the
      user's selected rhythm at creation time.
    """
    freq = base.get("frequency", "weekly")
    interval = max(1, int(base.get("interval", 1)))
    if impact == "optional":
        return scaled_recurrence(base, profile)
    return {"frequency": freq, "interval": interval}


# ---------------------------------------------------------------------------
# Feature-flag helpers (June 2026 — "Racconta la tua casa").
# ---------------------------------------------------------------------------
# A preset can declare:
#   - requires: List[str]  — feature keys that MUST all be present
#   - impact:   "core" | "optional"
# The effective set of features includes any appliance categories the user has
# already registered, because a physical device is a stronger signal than the
# feature toggle (e.g. registering a "barbecue" appliance implies barbecue).
APPLIANCE_TO_FEATURE: Dict[str, str] = {
    "barbecue": "barbecue",
    "fireplace": "fireplace",
    "wood_stove": "fireplace",   # stufa a legna → considera camino
    "pool_pump": "pool",
}


def compute_effective_features(
    declared: Optional[List[str]],
    appliance_category_keys: Optional[List[str]] = None,
    room_keys: Optional[List[str]] = None,
) -> set:
    """Union of user-declared features + features implied by registered
    appliances + features implied by real rooms present in "My Home".

    Sep 2026 refactor: "My Home" is now the source of truth for the real
    structure of the house. A feature is considered active if ANY of the
    following holds:
      1. It's explicitly present in `preferences.home_features` (legacy /
         retro-compat for users who set it before the refactor);
      2. An appliance of a category implying that feature exists
         (see APPLIANCE_TO_FEATURE — e.g. `barbecue`, `fireplace`,
         `pool_pump`);
      3. A room of a type implying that feature exists (see ROOM_TO_FEATURE
         — e.g. a `garden` room implies the `garden` feature; a `pool`
         room implies the `pool` feature).

    STRICT policy: only semantically-certain inferences (no garden→hedges,
    no garage→car). Callers that don't have the new `room_keys` argument
    (backward-compatible signature) still work — the room-derived branch
    is simply skipped.
    """
    features = set([f for f in (declared or []) if isinstance(f, str)])
    for cat in (appliance_category_keys or []):
        implied = APPLIANCE_TO_FEATURE.get(cat)
        if implied:
            features.add(implied)
    for rk in (room_keys or []):
        implied = ROOM_TO_FEATURE.get(rk)
        if implied:
            features.add(implied)
    return features


def preset_is_active(preset: Dict[str, Any], features: set) -> bool:
    """True if all `requires` of the preset are satisfied by `features`."""
    reqs = preset.get("requires") or []
    if not reqs:
        return True
    return all(r in features for r in reqs)


@api_router.get("/preferences")
async def read_preferences():
    return _serialize_prefs(await get_prefs())


@api_router.put("/preferences")
async def update_preferences(payload: PreferencesUpdate):
    current = await get_prefs()
    update = payload.model_dump(exclude_unset=True)
    if not update:
        return _serialize_prefs(current)
    # Normalise legacy profile identifiers on the way in so the DB always
    # stores one of the 4 canonical values.
    if "house_profile" in update and update["house_profile"]:
        update["house_profile"] = normalize_house_profile(update["house_profile"])
    # Normalise house_type to a supported slug.
    if "house_type" in update and update["house_type"]:
        v = str(update["house_type"]).lower().strip()
        allowed = {"monolocale","bilocale","trilocale","quadrilocale","casa","villa","villa_giardino","villa_piscina"}
        update["house_type"] = v if v in allowed else None
    # If the caller passed a legacy daily_time_budget_min without a pace,
    # auto-derive the pace so both fields stay in sync.
    if "daily_time_budget_min" in update and "daily_pace" not in update:
        update["daily_pace"] = minutes_to_pace(update["daily_time_budget_min"])
    # And vice versa: passing a pace also updates the derived minutes for
    # legacy consumers (dashboard distribution logic).
    if "daily_pace" in update and "daily_time_budget_min" not in update:
        update["daily_time_budget_min"] = pace_to_minutes(update["daily_pace"])
    update["updated_at"] = now_utc()
    await db.preferences.update_one({"id": PREFS_ID}, {"$set": update}, upsert=True)
    current.update(update)
    return _serialize_prefs(current)


# ---------- House type (2026 pivot from Digital Twin) ----------
# A single string on the user's preferences document. Drives the Hero
# image on the "La tua casa" tab. Has NO relation to real rooms.
@api_router.get("/user/house-type")
async def read_house_type():
    prefs = await get_prefs()
    return {"house_type": prefs.get("house_type")}


@api_router.put("/user/house-type")
async def update_house_type(payload: HouseTypeUpdate):
    v = str(payload.house_type or "").lower().strip()
    allowed = {"monolocale","bilocale","trilocale","quadrilocale","casa","villa","villa_giardino","villa_piscina"}
    if v not in allowed:
        raise HTTPException(status_code=422, detail=f"invalid house_type: {payload.house_type}")
    await db.preferences.update_one(
        {"id": PREFS_ID},
        {"$set": {"house_type": v, "updated_at": now_utc()}},
        upsert=True,
    )
    return {"house_type": v}


# ---------- Digital Twin — house layout (Twin Editor v1, June 2026) ----------
# The frontend Twin Editor lets the user drag & drop existing rooms onto an
# isometric grid to build a 2.5D floorplan. This endpoint just persists the
# grid coordinates; the actual room metadata (name, key, icon, color) stays
# in the rooms collection so the layout auto-updates when rooms are added or
# removed. If a placement references a room that no longer exists it is
# silently dropped on read.

@api_router.get("/house-layout")
async def read_house_layout():
    prefs = await get_prefs()
    layout = prefs.get("house_layout") or {}
    placements = layout.get("placements") or []
    # Filter out placements whose room was deleted.
    room_ids = {r["id"] async for r in db.rooms.find({}, {"id": 1})}
    kept = [p for p in placements if p.get("room_id") in room_ids]
    # Compute dynamic bounding box for the canvas.
    if kept:
        min_x = min(p.get("gx", 0) for p in kept)
        min_y = min(p.get("gy", 0) for p in kept)
        max_x = max(p.get("gx", 0) + p.get("w", 1) for p in kept)
        max_y = max(p.get("gy", 0) + p.get("h", 1) for p in kept)
        bbox = {"min_x": min_x, "min_y": min_y, "max_x": max_x, "max_y": max_y}
    else:
        bbox = {"min_x": 0, "min_y": 0, "max_x": 0, "max_y": 0}
    return {
        "placements": kept,
        "bbox": bbox,
        "updated_at": (
            iso(layout.get("updated_at")) if isinstance(layout.get("updated_at"), datetime)
            else layout.get("updated_at")
        ),
    }


@api_router.put("/house-layout")
async def update_house_layout(payload: HouseLayoutPayload):
    # Validate room ids exist so we don't persist stale references.
    known_ids = {r["id"] async for r in db.rooms.find({}, {"id": 1})}
    placements: List[Dict[str, Any]] = []
    seen: set = set()
    for p in payload.placements:
        if p.room_id not in known_ids:
            continue
        if p.room_id in seen:
            # Each room appears at most once in the layout.
            continue
        seen.add(p.room_id)
        placements.append({
            "room_id": p.room_id,
            "gx": int(p.gx),
            "gy": int(p.gy),
            "w": max(1, min(6, int(p.w))),
            "h": max(1, min(6, int(p.h))),
            "rotation": int(p.rotation) % 360,
        })
    layout_doc = {
        "placements": placements,
        "updated_at": now_utc(),
    }
    await db.preferences.update_one(
        {"id": PREFS_ID},
        {"$set": {"house_layout": layout_doc, "updated_at": now_utc()}},
        upsert=True,
    )
    return await read_house_layout()


# =====================================================================
# GDPR — data export & account deletion (Block 10, August 2026)
#
# App Store review policy 5.1.1(v) and GDPR art. 15+17 require every app
# that holds user data to expose an in-app data export AND account
# deletion path. These endpoints implement both for the single-user MVP.
# When multi-user auth lands, the same handlers key off `current_user`.
# =====================================================================

# User-scoped collections that are safe to include in a per-user data export
# or per-user account deletion. All of these are tenant-scoped (home_id) and
# will be auto-filtered by the ScopedCollection proxy at query time.
#
# iter 53 · SEC-005 fix — previously this list also contained non-scoped
# collections (`timeline`, `ai_chat_messages`, `ai_daily_advice`, `rc_events`)
# which caused `/api/user/export` to leak all tenants' data and
# `/api/user/account` to `delete_many({})` on shared caches / webhook audit
# logs globally. Only tenant-scoped collections are listed here now; shared
# caches regenerate on their own and the RC webhook idempotency log is
# operational data that must not be wiped by a single user's account-delete.
USER_COLLECTIONS = [
    "preferences", "rooms", "appliances", "tasks", "completions",
    "ai_tip_states", "subscriptions", "consumables",
]


@api_router.get("/user/export")
async def user_export_data():
    """Return a JSON snapshot of everything HomeTPM stores about this device.
    Streamed to the client which triggers a native `Share` / file save."""
    out: Dict[str, Any] = {
        "exported_at": iso(now_utc()),
        "app": "HomeTPM",
        "notice": "This is a full export of the data associated with this device.",
    }
    for coll in USER_COLLECTIONS:
        try:
            docs = await db[coll].find({}, {"_id": 0}).to_list(10000)
            # Normalise datetimes so the JSON serialiser doesn't choke.
            for d in docs:
                for k, v in list(d.items()):
                    if isinstance(v, datetime):
                        d[k] = iso(v)
            out[coll] = docs
        except Exception as exc:
            out[coll] = {"error": str(exc)}
    return out


@api_router.delete("/user/account")
async def user_delete_account(payload: Dict[str, Any] = Body(default={})):
    """Wipe every collection listed in USER_COLLECTIONS. Requires an explicit
    confirm flag so it isn't triggered by a mis-tapped fetch."""
    if not bool(payload.get("confirm")):
        raise HTTPException(status_code=400, detail="confirmation_required")
    deleted: Dict[str, int] = {}
    for coll in USER_COLLECTIONS:
        try:
            result = await db[coll].delete_many({})
            deleted[coll] = int(result.deleted_count or 0)
        except Exception as exc:
            deleted[coll] = -1
            logging.warning("user_delete_account: failed to wipe %s: %s", coll, exc)
    # Rebuild the empty preferences singleton so the app boots cleanly next
    # launch (goes back to onboarding).
    try:
        await db.preferences.insert_one({
            "id": PREFS_ID,
            "language": "en",
            "onboarding_completed": False,
            "updated_at": now_utc(),
        })
    except Exception:
        pass
    return {"ok": True, "deleted": deleted}



# ---------- Onboarding ----------
# Preset room/appliance keys are those used in DEFAULT_ROOMS and MAINTENANCE_SUGGESTIONS.
DEFAULT_ROOMS_BY_KEY = {r["key"]: r for r in DEFAULT_ROOMS}


def _distribute_next_due(tasks_with_duration: List[Dict[str, Any]], daily_budget_min: int) -> List[int]:
    """Distribute the first `next_due` for a freshly-generated task set so the
    user is NOT drowned on day 1.

    Rules (Aug 2026 — "gentle ramp-up"):
      1. Every task starts at least at its natural recurrence offset
         (`initial_next_due_offset`). Daily tasks start tomorrow.
      2. Rare tasks (monthly+ / yearly / long custom_days) get a soft
         RAMP-UP: their initial offset is at LEAST 30 days for monthly
         (interval=1), scaling linearly with the interval so a "windows every
         3 months" won't dump on the same first month as monthly checks.
      3. Multiple tasks landing the same day get pushed forward one day at
         a time until the daily-budget fits. We never move BACKWARDS so we
         never make anything overdue.
      4. A soft cap of 3-5 tasks/day is enforced for the first 14 days so
         the Home screen never shows more than a handful of items.

    Returns a list of offset-days (integer >= 1) parallel to the input.
    """
    days_load: Dict[int, int] = {}
    days_count: Dict[int, int] = {}
    offsets: List[int] = []
    max_day = 365 * 3  # cap at ~3 years for very sparse yearly tasks
    # Soft cap of tasks per day for the first two weeks so the Home page is
    # never overloaded. After day 14 we relax the cap (density is dominated
    # by the natural cadence of the tasks themselves).
    def per_day_cap(day: int) -> int:
        if day <= 7:
            return 3
        if day <= 14:
            return 4
        return 6

    def rare_offset_floor(rule: Dict[str, Any]) -> int:
        """For rare/long tasks, spread the first occurrence further out so a
        brand-new user isn't hit by them all in month 1."""
        freq = (rule or {}).get("frequency")
        interval = max(1, int((rule or {}).get("interval", 1)))
        if freq == "monthly":
            # 1m→30d, 2m→45d, 3m→60d, 6m→90d, 12m→180d (capped)
            return min(365, 30 + 15 * max(0, interval - 1))
        if freq == "yearly":
            return min(365, 120 * interval)
        if freq == "custom_days" and interval >= 21:
            return interval + 7
        if freq == "weekly" and interval >= 4:
            return min(60, interval * 7)
        return 0

    # Sort tasks so short-cadence (daily/weekly) get placed FIRST — they
    # anchor the first two weeks. Rare tasks then get slotted around them.
    order = sorted(
        range(len(tasks_with_duration)),
        key=lambda i: _recurrence_interval_days(tasks_with_duration[i].get("recurrence", {})),
    )
    tmp: Dict[int, int] = {}

    for i in order:
        t = tasks_with_duration[i]
        dur = max(1, int(t.get("estimated_duration_min", 15)))
        rule = t.get("recurrence", {}) or {}
        base = max(1, initial_next_due_offset(rule))
        # Bump rare tasks further out — this is what prevents "10 monthly
        # tasks all landing in the same week".
        base = max(base, rare_offset_floor(rule))
        budget = max(daily_budget_min, dur)
        chosen = base
        for d in range(base, max_day):
            fits_time = days_load.get(d, 0) + dur <= budget
            fits_count = days_count.get(d, 0) < per_day_cap(d)
            if fits_time and fits_count:
                chosen = d
                break
            chosen = d
        days_load[chosen] = days_load.get(chosen, 0) + dur
        days_count[chosen] = days_count.get(chosen, 0) + 1
        tmp[i] = chosen

    # Rebuild offsets in the ORIGINAL order.
    offsets = [tmp[i] for i in range(len(tasks_with_duration))]
    return offsets


@api_router.post("/onboarding/apply")
async def onboarding_apply(payload: OnboardingApply):
    """Wipe-and-rebuild the home from the wizard answers.

    The wizard sends per-room counts (e.g. {"bedroom":2,"bathroom":2}) so we can
    create multiple physical rooms of the same category, and per-pet counts to
    trigger pet-specific maintenance and adjust vacuum/mop frequencies.
    """
    # 1. Wipe existing content (but preserve completions history if any).
    await db.tasks.delete_many({})
    await db.appliances.delete_many({})
    await db.rooms.delete_many({})

    # 2. Normalise inputs (support both new and legacy payloads).
    room_counts_in = payload.room_counts or {}
    if not room_counts_in and payload.room_keys:
        room_counts_in = {k: 1 for k in payload.room_keys}
    if not room_counts_in:
        room_counts_in = {"kitchen": 1, "bathroom": 1, "bedroom": 1, "living_room": 1}

    pet_counts = payload.pet_counts or ({"cats": 0, "dogs": 1} if payload.has_pets else {"cats": 0, "dogs": 0})
    cats = max(0, int(pet_counts.get("cats", 0)))
    dogs = max(0, int(pet_counts.get("dogs", 0)))
    total_pets = cats + dogs

    # Normalise new-format fields
    profile = normalize_house_profile(payload.house_profile)
    daily_budget = pace_to_minutes(payload.daily_pace, payload.daily_time_budget_min)
    robot_type = payload.robot_type or "none"

    # Home features — union with implicit ones from appliance list.
    home_features = list({
        *(payload.home_features or []),
    })
    # Sep 2026 refactor — "My Home" as source of truth:
    # if the user declared a `pool` feature during onboarding, promote it to
    # a real room (idempotently). This ensures the pool is visible and
    # editable from "La mia casa" instead of being a hidden flag.
    if "pool" in home_features:
        room_counts_in["pool"] = max(1, int(room_counts_in.get("pool", 0)))

    # NOTE: effective_features is computed LATER (after rooms + appliances
    # are actually created), so any room-derived or appliance-derived
    # feature is picked up by the ROOM_TASK_PRESETS `requires:` gate.

    # 3. Persist preferences.
    await db.preferences.update_one(
        {"id": PREFS_ID},
        {"$set": {
            "id": PREFS_ID,
            "house_profile": profile,
            "daily_time_budget_min": daily_budget,
            "daily_pace": payload.daily_pace or minutes_to_pace(daily_budget),
            "robot_type": robot_type,
            "onboarding_completed": True,
            "location": payload.location,
            "updated_at": now_utc(),
            # HomeTPM 1.1 — household_size is derived from adults+children when
            # the new fields are provided; otherwise we fall back to the legacy
            # single-integer field so existing clients keep working.
            "household_size": (
                max(1, int(payload.adults_count or 0) + int(payload.children_count or 0))
                if payload.adults_count is not None or payload.children_count is not None
                else max(1, int(payload.household_size))
            ),
            "adults_count": payload.adults_count,
            "children_count": payload.children_count,
            "children_age_bands": payload.children_age_bands or None,
            "has_pets": total_pets > 0,
            "pet_counts": {"cats": cats, "dogs": dogs},
            "room_counts": {k: max(0, int(v)) for k, v in room_counts_in.items()},
            "home_features": home_features,
        }},
        upsert=True,
    )

    # 4. Create rooms. For each key with count>=1, create N rooms named "Base" or
    #    "Base 1"/"Base 2" etc. Kitchen is guaranteed even if the user didn't select it.
    if room_counts_in.get("kitchen", 0) < 1:
        room_counts_in["kitchen"] = 1
    # We keep a mapping key → list of room_ids, so we can spread tasks over the
    # physical rooms of that category.
    rooms_by_key: Dict[str, List[str]] = {}
    for key, count in room_counts_in.items():
        seed = DEFAULT_ROOMS_BY_KEY.get(key)
        if not seed:
            continue
        for i in range(max(0, int(count))):
            suffix = f" {i + 1}" if count > 1 else ""
            room = Room(
                name=f"{seed['name']}{suffix}",
                key=seed["key"],
                icon=seed["icon"],
                color=seed["color"],
            )
            await db.rooms.insert_one(room.model_dump())
            rooms_by_key.setdefault(key, []).append(room.id)

    # 4b. Auto-create real appliances for feature flags that map to a
    # concrete maintainable device (Sep 2026 refactor):
    #   `barbecue`  → appliance category "barbecue"
    #   `fireplace` → appliance category "fireplace"
    # Idempotent: skip if an appliance of that category already exists.
    # These appliances then show up in "La mia casa" → Appliances and can
    # be edited / deleted like any other device.
    FEATURE_TO_APPLIANCE_SEED = {
        "barbecue": {"category_key": "barbecue", "name": "Barbecue"},
        "fireplace": {"category_key": "fireplace", "name": "Fireplace"},
    }
    for feat, seed in FEATURE_TO_APPLIANCE_SEED.items():
        if feat in home_features:
            existing = await db.appliances.find_one(
                {"category_key": seed["category_key"]}, {"_id": 0, "id": 1}
            )
            if not existing:
                app_doc = Appliance(
                    name=seed["name"],
                    category_key=seed["category_key"],
                )
                await db.appliances.insert_one(app_doc.model_dump())

    # 4c. Now that rooms and appliances are in DB, compute the effective
    # feature set from the REAL structure (not the UI-declared flags only).
    # This is what drives the ROOM_TASK_PRESETS `requires:` gate below.
    all_appliances_after = await db.appliances.find(
        {}, {"_id": 0, "category_key": 1}
    ).to_list(500)
    all_rooms_after = await db.rooms.find({}, {"_id": 0, "key": 1}).to_list(500)
    effective_features = compute_effective_features(
        home_features,
        [a.get("category_key") for a in all_appliances_after if a.get("category_key")],
        [r.get("key") for r in all_rooms_after if r.get("key")],
    )

    # 5. Compute duration & frequency bumps from household + pets.
    hh_bump = 1.0 + 0.15 * max(0, payload.household_size - 1)
    if total_pets > 0:
        hh_bump += 0.10 * min(3, total_pets)  # cap so 5 pets don't triple the time
    # Pets → more frequent floor cleaning. Reduce interval on vacuum/mop by factor.
    pet_freq_factor = 1.0 if total_pets == 0 else max(0.55, 1.0 - 0.15 * total_pets)

    # 6. Create cleaning tasks. Use the room-keyed ROOM_TASK_PRESETS catalog
    # (which is the canonical, i18n-backed source of truth). For every ROOM
    # INSTANCE the user has, we spin up EVERY preset defined for its key —
    # this is what makes HomeTPM feel like it "knows" household maintenance.
    # The legacy `DEFAULT_TASKS` list is kept for the seed-if-empty fallback
    # only (no longer used by the onboarding path).
    filtered_tasks: List[Dict[str, Any]] = []
    for room_key, room_ids in rooms_by_key.items():
        presets = ROOM_TASK_PRESETS.get(room_key, [])
        for room_id in room_ids:
            for p in presets:
                # FEATURE GATE (June 2026): skip presets whose `requires`
                # are not satisfied by the user's declared features.
                if not preset_is_active(p, effective_features):
                    continue
                clone = dict(p)
                clone["_room_id"] = room_id
                clone["_room_key"] = room_key
                clone["estimated_duration_min"] = int(round(clone.get("estimated_duration_min", 15) * hh_bump))
                base_rec = dict(clone.get("recurrence", {}))
                # Apply pet freq factor to vacuum + mop tasks.
                if p.get("robot_capability") in ("vacuum", "mop") or (p.get("key") or "").startswith(("vacuum_", "mop_")):
                    base_rec["interval"] = max(1, int(round(base_rec.get("interval", 1) * pet_freq_factor)))
                # House Style V2: CORE presets keep catalog frequency,
                # only OPTIONAL presets are modulated by the house profile.
                clone["recurrence"] = recurrence_for_impact(base_rec, profile, p.get("impact", "core"))
                # Robot Mode integration.
                capability = p.get("robot_capability")
                if capability == "vacuum" and robot_type in ("vacuum", "vacuum_mop"):
                    clone["_execution_mode"] = "both"
                elif capability == "mop" and robot_type == "vacuum_mop":
                    clone["_execution_mode"] = "both"
                else:
                    clone["_execution_mode"] = "manual"
                filtered_tasks.append(clone)

    # 7. Add pet-specific tasks (once per relevant pet category — not per animal).
    if cats > 0:
        for tpl in PET_TASKS["cat"]:
            _push_pet_task(tpl, rooms_by_key, profile, hh_bump, cats, filtered_tasks, quantity_multiplier=cats)
    if dogs > 0:
        for tpl in PET_TASKS["dog"]:
            _push_pet_task(tpl, rooms_by_key, profile, hh_bump, dogs, filtered_tasks)
    if cats > 0 or dogs > 0:
        for tpl in PET_TASKS["shared"]:
            _push_pet_task(tpl, rooms_by_key, profile, hh_bump, total_pets, filtered_tasks)

    # 8. Distribute across days respecting the daily budget.
    offsets = _distribute_next_due(filtered_tasks, daily_budget)
    today = _schedule_anchor()
    for i, t in enumerate(filtered_tasks):
        checklist_items: List[ChecklistItem] = []
        # Preset cleaning checklists carry {key,label,mandatory}
        for c in t.get("checklist", []):
            checklist_items.append(ChecklistItem(**c))
        # Pet-task checklists are declared as `checklist_keys`
        if t.get("checklist_keys"):
            checklist_items = [
                ChecklistItem(
                    key=ck,
                    label=ck.replace("_", " ").capitalize(),
                    mandatory=True,
                )
                for ck in t["checklist_keys"]
            ]
        rec = t["recurrence"]
        # Uniform i18n-friendly label the frontend can translate via
        # localizedFrequencyLabel(recurrence, frequency_label). We always
        # store a machine-readable string as fallback.
        auto_label = t.get("frequency_label") or f"{rec['frequency']} x{rec['interval']}"
        task = Task(
            key=t.get("key"),
            name=t["name"],
            room_id=t.get("_room_id"),
            category=t.get("category", "cleaning"),
            icon=t.get("icon", "sparkles-outline"),
            frequency_label=auto_label,
            recurrence=RecurrenceRule(**rec),
            estimated_duration_min=t["estimated_duration_min"],
            difficulty=t.get("difficulty", "easy"),
            products=t.get("products", []),
            tools=t.get("tools", []),
            safety_tips=t.get("safety_tips", []),
            checklist=checklist_items,
            robot_capability=t.get("robot_capability"),
            execution_mode=t.get("_execution_mode", "manual"),
            next_due=today + timedelta(days=offsets[i]),
            auto_generated=True,
            task_type=_preset_task_type(t),
            impact=t.get("impact", "core"),
            requires=t.get("requires"),
        )
        await db.tasks.insert_one(task.model_dump())

    # 9. Create appliances + maintenance tasks (all suggestions, profile-scaled).
    #
    # NEO iter 44 (June 2026) — multi-instance appliance model:
    #   - Legacy `appliance_keys=[...]` → 1 instance per category.
    #   - New `appliance_counts={cat: N}` → N instances per category
    #     (overrides `appliance_keys` when present).
    #   - `appliance_instances=[{category_key, index, room_key?, last_maint?}]`
    #     carries per-instance metadata (room + baseline). Missing entries
    #     fall back to the shared `appliance_rooms` map (BLOCCO F, one
    #     room per whole category) or the heuristic below.
    DEFAULT_APPLIANCE_ROOM = {
        "washer": "laundry", "dryer": "laundry", "steam_iron": "laundry",
        "fridge": "kitchen", "oven": "kitchen", "dishwasher": "kitchen",
        "coffee": "kitchen", "hood": "kitchen", "microwave": "kitchen",
        "kettle": "kitchen", "induction_hob": "kitchen", "toaster": "kitchen",
        "blender": "kitchen", "wine_cellar": "kitchen",
        "robot_vacuum": "living_room", "robot_mop": "living_room",
        "vacuum_cleaner": "storage", "window_bot": "storage",
        "ac": "living_room", "tv": "living_room", "boiler": "laundry",
        "air_purifier": "living_room", "humidifier": "living_room",
        "dehumidifier": "living_room", "fan": "living_room", "heat_pump": "laundry",
        "sound_system": "living_room", "gaming_console": "living_room",
    }

    # Build the effective count map (category_key → N instances).
    effective_counts: Dict[str, int] = {}
    if payload.appliance_counts:
        for k, n in payload.appliance_counts.items():
            try:
                v = int(n)
                if v >= 1:
                    effective_counts[k] = v
            except Exception:
                continue
    else:
        for cat in (payload.appliance_keys or []):
            effective_counts[cat] = effective_counts.get(cat, 0) + 1

    # Index the instance metadata by (category_key, index) for fast lookup.
    instances_meta: Dict[tuple, Dict[str, Any]] = {}
    for entry in (payload.appliance_instances or []):
        if not isinstance(entry, dict):
            continue
        ck = entry.get("category_key")
        try:
            idx = int(entry.get("index", 0))
        except Exception:
            idx = 0
        if ck:
            instances_meta[(ck, idx)] = entry

    explicit_appliance_rooms: Dict[str, Optional[str]] = payload.appliance_rooms or {}

    def _resolve_room_id(cat_key: str, per_instance_room_key: Optional[str]) -> Optional[str]:
        # 1. per-instance override wins
        if per_instance_room_key is not None:
            if per_instance_room_key == "":
                return None  # explicit unspecified
            if rooms_by_key.get(per_instance_room_key):
                return rooms_by_key[per_instance_room_key][0]
            # invalid key — fall through to shared map / heuristic
        # 2. shared (BLOCCO F) category-wide mapping
        if cat_key in explicit_appliance_rooms:
            uc = explicit_appliance_rooms.get(cat_key)
            if uc and rooms_by_key.get(uc):
                return rooms_by_key[uc][0]
            if uc == "":
                return None
        # 3. heuristic
        default_room_key = DEFAULT_APPLIANCE_ROOM.get(cat_key)
        room_ids_for_cat = rooms_by_key.get(default_room_key, []) if default_room_key else []
        return room_ids_for_cat[0] if room_ids_for_cat else None

    def _resolve_baseline(meta: Optional[Dict[str, Any]]) -> Optional[datetime]:
        """Convert an onboarding baseline entry into a datetime, or None
        when the user chose 'never' / 'skip' / didn't respond. Choices:
          - 'recent'     → today - 7d (rough anchor; recurrence still
                            applies so a monthly task lands ~23 days out)
          - 'never'      → None (use standard ramp-up)
          - 'skip'       → None
          - 'date' + iso → parse the iso date, clamped between 5 years
                            ago and today (defensive against user typos)
        """
        if not meta or not isinstance(meta, dict):
            return None
        choice = (meta.get("last_maintenance_choice") or "").strip().lower()
        if choice in ("", "never", "skip", "dont_remember", "dont-remember", "none"):
            return None
        if choice == "recent":
            return today - timedelta(days=7)
        if choice == "date":
            raw = meta.get("last_maintenance_date")
            if not raw:
                return None
            dt = parse_dt(raw) if isinstance(raw, str) else raw
            if not dt:
                return None
            floor = today - timedelta(days=365 * 5)
            if dt < floor:
                return floor
            if dt > today:
                return today
            return dt
        return None

    for cat_key, count in effective_counts.items():
        for i in range(count):
            meta = instances_meta.get((cat_key, i)) or {}
            per_inst_room = meta.get("room_key")
            room_id = _resolve_room_id(cat_key, per_inst_room)
            baseline_dt = _resolve_baseline(meta)
            display_suffix = f" {i + 1}" if count > 1 else ""
            appliance = Appliance(
                name=f"{cat_key}{display_suffix}",
                category_key=cat_key,
                room_id=room_id,
            )
            await db.appliances.insert_one(appliance.model_dump())
            for s in MAINTENANCE_SUGGESTIONS.get(cat_key, []):
                # House Style V2: appliance maintenance is device-driven, NOT
                # modulated by the house profile. We just normalize the shape.
                recurrence = recurrence_for_impact(s.get("recurrence", {}), profile, "core")
                checklist_items = [
                    ChecklistItem(key=f"maintenance.{s['name_key']}.step_{i}", label=str(x), mandatory=True)
                    for i, x in enumerate(s.get("checklist", []))
                ]
                # Baseline-aware first `next_due`:
                #   - if we have a baseline, first_due = baseline + one full
                #     recurrence interval (clamped to at least tomorrow).
                #   - else keep the standard ramp-up.
                interval = max(1, int(recurrence.get("interval", 1)))
                freq = recurrence.get("frequency")
                if baseline_dt is not None:
                    if freq == "yearly":
                        first_due = baseline_dt + timedelta(days=365 * interval)
                    elif freq == "monthly":
                        first_due = baseline_dt + timedelta(days=30 * interval)
                    elif freq == "weekly":
                        first_due = baseline_dt + timedelta(weeks=interval)
                    else:
                        first_due = baseline_dt + timedelta(days=interval)
                    if first_due <= today:
                        # Baseline older than the interval → task is due tomorrow.
                        first_due = today + timedelta(days=1)
                else:
                    base_offset = initial_next_due_offset(recurrence)
                    if freq == "monthly":
                        base_offset = max(base_offset, min(365, 30 + 15 * max(0, interval - 1)))
                    elif freq == "yearly":
                        base_offset = max(base_offset, min(365, 120 * interval))
                    offset_days = base_offset + (hash(s["name_key"]) % 5)
                    first_due = today + timedelta(days=offset_days)
                task = Task(
                    key=f"maintenance.{s['name_key']}",
                    name=s["default_name"],
                    room_id=room_id,
                    appliance_id=appliance.id,
                    category="maintenance",
                    icon="cog-outline",
                    frequency_label=f"{recurrence['frequency']} x{recurrence['interval']}",
                    recurrence=RecurrenceRule(**recurrence),
                    estimated_duration_min=int(s.get("duration", 15)),
                    difficulty=s.get("difficulty", "easy"),
                    checklist=checklist_items,
                    next_due=first_due,
                    auto_generated=True,
                    task_type=_preset_task_type(s),
                    impact=s.get("impact", "core"),
                    baseline_last_maintenance_at=baseline_dt,
                )
                await db.tasks.insert_one(task.model_dump())

    # 10. Return final snapshot for the client.
    prefs = await get_prefs()
    return {
        "ok": True,
        "preferences": _serialize_prefs(prefs),
        "rooms": [serialize_room(d) for d in await db.rooms.find({}, {"_id": 0}).to_list(500)],
        "tasks_count": await db.tasks.count_documents({}),
        "appliances_count": await db.appliances.count_documents({}),
    }


def _push_pet_task(
    tpl: Dict[str, Any],
    rooms_by_key: Dict[str, List[str]],
    profile: str,
    hh_bump: float,
    animal_count: int,
    filtered_tasks: List[Dict[str, Any]],
    quantity_multiplier: int = 1,
) -> None:
    """Adds a pet task to the queue, scaled by quantity and profile."""
    room_ids = rooms_by_key.get(tpl.get("room_key") or "", [])
    room_id = room_ids[0] if room_ids else None
    # More cats = more frequent litter cleaning. We divide interval by count for `cat` tasks.
    base_rec = dict(tpl["recurrence"])
    if quantity_multiplier > 1:
        base_rec["interval"] = max(1, int(round(base_rec["interval"] / quantity_multiplier)))
    # BLOCCO C fail-fast: every pet template must declare task_type.
    if tpl.get("task_type") not in ("maintenance", "routine", "inspection"):
        raise ValueError(
            f"PET_TASKS template missing explicit task_type: {tpl.get('key')!r}. "
            f"Declare task_type ∈ maintenance|routine|inspection."
        )
    clone = {
        "key": f"pet_{tpl['key']}",
        "name": tpl["default_name"],
        "category": "cleaning",
        "task_type": tpl["task_type"],
        "icon": tpl.get("icon", "paw-outline"),
        # House Style V2: pet tasks are CORE-grade (safety/animal welfare)
        # and are NOT modulated by the house profile.
        "recurrence": recurrence_for_impact(base_rec, profile, tpl.get("impact", "core")),
        "estimated_duration_min": max(3, int(round(tpl["duration"] * hh_bump))),
        "difficulty": tpl.get("difficulty", "easy"),
        "checklist_keys": tpl["checklist_keys"],
        # HARDENING PASS 2 (Jun 2026) — propagate the mini-SOP fields so pet
        # tasks render tools/products/safety_tips like every other preset.
        # The downstream creator reads these keys when building the Task.
        "tools": list(tpl.get("tools") or []),
        "products": list(tpl.get("products") or []),
        "safety_tips": list(tpl.get("safety_tips") or []),
        "_room_id": room_id,
        "_room_key": tpl.get("room_key"),
    }
    filtered_tasks.append(clone)


@api_router.post("/onboarding/skip")
async def onboarding_skip():
    """Marks onboarding as done without touching the seeded demo content.
    The client can use this from a 'Skip for now' button in the wizard."""
    await db.preferences.update_one(
        {"id": PREFS_ID},
        {"$set": {"id": PREFS_ID, "onboarding_completed": True, "updated_at": now_utc()}},
        upsert=True,
    )
    return {"ok": True}


@api_router.post("/preferences/rescale-recurrence")
async def rescale_recurrence(payload: PreferencesUpdate):
    """House Style V2 (Nov 2026) — persist-only, NON-destructive.

    Historical behaviour (<=1.0): this endpoint multiplied the ``interval``
    of every auto-generated task to match the newly selected profile.
    HomeTPM 1.1 makes the house profile a *non-binding preference* used
    only to modulate NEW optional tasks and the Suggestions engine, so
    this endpoint no longer touches any existing task. We keep the route
    and the response shape for backward compatibility with older clients
    that may still POST to it, but ``changed`` is always ``0`` because
    nothing is rescaled.
    """
    if not payload.house_profile:
        raise HTTPException(status_code=400, detail="house_profile is required")
    new_profile = normalize_house_profile(payload.house_profile)
    await db.preferences.update_one(
        {"id": PREFS_ID},
        {"$set": {"house_profile": new_profile, "updated_at": now_utc()}},
        upsert=True,
    )
    return {"ok": True, "changed": 0}


# ---------------------------------------------------------------------
# POST /api/plan/regenerate — full plan rebuild (Aug 2026)
# ---------------------------------------------------------------------
# Deletes every AUTO-GENERATED task (auto_generated == True) and rebuilds
# the plan from scratch using the CURRENT rooms + appliances + preferences.
# Manually-created tasks (auto_generated=False) are PRESERVED — the user's
# custom entries are never touched. Also preserves completions history.
#
# This is the "Rigenera piano casa" button the Settings screen calls.
# =====================================================================
@api_router.post("/plan/regenerate")
async def regenerate_plan():
    prefs = await get_prefs()
    profile = normalize_house_profile(prefs.get("house_profile", "balanced"))
    daily_budget = int(prefs.get("daily_time_budget_min") or pace_to_minutes(prefs.get("daily_pace")))
    robot_type = prefs.get("robot_type") or "none"
    pet_counts = prefs.get("pet_counts") or {"cats": 0, "dogs": 0}
    cats = max(0, int(pet_counts.get("cats", 0)))
    dogs = max(0, int(pet_counts.get("dogs", 0)))
    total_pets = cats + dogs
    household_size = max(1, int(prefs.get("household_size", 1)))
    home_features = prefs.get("home_features") or []

    # 1. Delete only AUTO-generated tasks; keep manual ones untouched.
    deleted_manual_backup = await db.tasks.count_documents({"auto_generated": False})
    delete_result = await db.tasks.delete_many({
        "$or": [
            {"auto_generated": True},
            {"auto_generated": {"$exists": False}},  # legacy docs
        ]
    })

    # 2. Group current rooms and appliances by key/category.
    rooms_docs = await db.rooms.find({}, {"_id": 0}).to_list(500)
    appliances_docs = await db.appliances.find({}, {"_id": 0}).to_list(500)
    rooms_by_key: Dict[str, List[str]] = {}
    for r in rooms_docs:
        rk = r.get("key")
        if rk:
            rooms_by_key.setdefault(rk, []).append(r["id"])

    # Effective features = declared + implied by registered appliances +
    # implied by real rooms (Sep 2026 refactor).
    appliance_cats = [a.get("category_key") for a in appliances_docs if a.get("category_key")]
    all_room_keys = [r.get("key") for r in rooms_docs if r.get("key")]
    effective_features = compute_effective_features(home_features, appliance_cats, all_room_keys)

    # 3. Duration & frequency bumps (same math as onboarding).
    hh_bump = 1.0 + 0.15 * max(0, household_size - 1)
    if total_pets > 0:
        hh_bump += 0.10 * min(3, total_pets)
    pet_freq_factor = 1.0 if total_pets == 0 else max(0.55, 1.0 - 0.15 * total_pets)

    # 4. Build the room-based task queue from ROOM_TASK_PRESETS.
    filtered_tasks: List[Dict[str, Any]] = []
    for room_key, room_ids in rooms_by_key.items():
        presets = ROOM_TASK_PRESETS.get(room_key, [])
        for room_id in room_ids:
            for p in presets:
                # FEATURE GATE — same rule as onboarding.
                if not preset_is_active(p, effective_features):
                    continue
                clone = dict(p)
                clone["_room_id"] = room_id
                clone["_room_key"] = room_key
                clone["estimated_duration_min"] = int(round(clone.get("estimated_duration_min", 15) * hh_bump))
                base_rec = dict(clone.get("recurrence", {}))
                if p.get("robot_capability") in ("vacuum", "mop") or (p.get("key") or "").startswith(("vacuum_", "mop_")):
                    base_rec["interval"] = max(1, int(round(base_rec.get("interval", 1) * pet_freq_factor)))
                # House Style V2: CORE presets keep catalog frequency,
                # only OPTIONAL presets are modulated by the house profile.
                clone["recurrence"] = recurrence_for_impact(base_rec, profile, p.get("impact", "core"))
                capability = p.get("robot_capability")
                if capability == "vacuum" and robot_type in ("vacuum", "vacuum_mop"):
                    clone["_execution_mode"] = "both"
                elif capability == "mop" and robot_type == "vacuum_mop":
                    clone["_execution_mode"] = "both"
                else:
                    clone["_execution_mode"] = "manual"
                filtered_tasks.append(clone)

    # 5. Pet tasks.
    if cats > 0:
        for tpl in PET_TASKS["cat"]:
            _push_pet_task(tpl, rooms_by_key, profile, hh_bump, cats, filtered_tasks, quantity_multiplier=cats)
    if dogs > 0:
        for tpl in PET_TASKS["dog"]:
            _push_pet_task(tpl, rooms_by_key, profile, hh_bump, dogs, filtered_tasks)
    if cats > 0 or dogs > 0:
        for tpl in PET_TASKS["shared"]:
            _push_pet_task(tpl, rooms_by_key, profile, hh_bump, total_pets, filtered_tasks)

    # 6. Distribute across days with ramp-up.
    offsets = _distribute_next_due(filtered_tasks, daily_budget)
    today = _schedule_anchor()
    room_task_count = 0
    for i, t in enumerate(filtered_tasks):
        checklist_items: List[ChecklistItem] = []
        for c in t.get("checklist", []):
            checklist_items.append(ChecklistItem(**c))
        if t.get("checklist_keys"):
            checklist_items = [
                ChecklistItem(key=ck, label=ck.replace("_", " ").capitalize(), mandatory=True)
                for ck in t["checklist_keys"]
            ]
        rec = t["recurrence"]
        auto_label = t.get("frequency_label") or f"{rec['frequency']} x{rec['interval']}"
        task = Task(
            key=t.get("key"),
            name=t["name"],
            room_id=t.get("_room_id"),
            category=t.get("category", "cleaning"),
            icon=t.get("icon", "sparkles-outline"),
            frequency_label=auto_label,
            recurrence=RecurrenceRule(**rec),
            estimated_duration_min=t["estimated_duration_min"],
            difficulty=t.get("difficulty", "easy"),
            products=t.get("products", []),
            tools=t.get("tools", []),
            safety_tips=t.get("safety_tips", []),
            checklist=checklist_items,
            robot_capability=t.get("robot_capability"),
            execution_mode=t.get("_execution_mode", "manual"),
            next_due=today + timedelta(days=offsets[i]),
            auto_generated=True,
            task_type=_preset_task_type(t),
            impact=t.get("impact", "core"),
            requires=t.get("requires"),
        )
        await db.tasks.insert_one(task.model_dump())
        room_task_count += 1

    # 7. Appliance maintenance tasks (reuse the SAME logic as onboarding).
    appliance_task_count = 0
    for app in appliances_docs:
        cat_key = app.get("category_key") or app.get("name") or ""
        for s in MAINTENANCE_SUGGESTIONS.get(cat_key, []):
            # House Style V2: appliance maintenance is device-driven, NOT
            # modulated by the house profile.
            recurrence = recurrence_for_impact(s.get("recurrence", {}), profile, "core")
            checklist_items = [
                ChecklistItem(key=f"maintenance.{s['name_key']}.step_{i}", label=str(x), mandatory=True)
                for i, x in enumerate(s.get("checklist", []))
            ]
            base_offset = initial_next_due_offset(recurrence)
            freq = recurrence.get("frequency")
            interval = max(1, int(recurrence.get("interval", 1)))
            if freq == "monthly":
                base_offset = max(base_offset, min(365, 30 + 15 * max(0, interval - 1)))
            elif freq == "yearly":
                base_offset = max(base_offset, min(365, 120 * interval))
            offset_days = base_offset + (hash(s["name_key"]) % 5)
            task = Task(
                key=f"maintenance.{s['name_key']}",
                name=s["default_name"],
                room_id=app.get("room_id"),
                appliance_id=app["id"],
                category="maintenance",
                icon="cog-outline",
                frequency_label=f"{recurrence['frequency']} x{recurrence['interval']}",
                recurrence=RecurrenceRule(**recurrence),
                estimated_duration_min=int(s.get("duration", 15)),
                difficulty=s.get("difficulty", "easy"),
                checklist=checklist_items,
                next_due=today + timedelta(days=offset_days),
                auto_generated=True,
                task_type=_preset_task_type(s),
                impact=s.get("impact", "core"),
            )
            await db.tasks.insert_one(task.model_dump())
            appliance_task_count += 1

    return {
        "ok": True,
        "deleted_auto": int(delete_result.deleted_count or 0),
        "preserved_manual": deleted_manual_backup,
        "room_tasks_created": room_task_count,
        "appliance_tasks_created": appliance_task_count,
        "total_tasks_created": room_task_count + appliance_task_count,
    }


# AI Assistant
class AiTipsRequest(BaseModel):
    task_id: Optional[str] = None
    task_name: Optional[str] = None
    context: Optional[str] = None
    floor_type: Optional[str] = None
    language: Optional[str] = "en"  # 'en','it','de','fr','es','pt'


LANG_NAMES = {"en": "English", "it": "Italian", "de": "German", "fr": "French", "es": "Spanish", "pt": "Portuguese"}


# ─────────────────────────────────────────────────────────────────────
# AI Gate (Sept 2026) — unified auth + quota + logging for every AI flow.
# See /app/backend/ai_provider.py and /app/backend/ai_quota.py.
# ─────────────────────────────────────────────────────────────────────
import ai_provider as _aip  # noqa: E402
import ai_quota as _aiq     # noqa: E402


async def _ai_gate_reserve(
    request: Request, flow: str, *, idempotency_key: Optional[str] = None,
) -> Dict[str, Any]:
    """Auth + quota reserve. Runs BEFORE calling the provider.

    - Requires a valid SIWA-authenticated home scope (blocks anonymous).
    - Reads the account's current tier from `subscriptions`.
    - Reserves `weight_for(flow)` credits atomically.
    - Raises 401 if unauthenticated, 402 if abuse_rate, 429 if quota_exceeded.
    - Returns a context dict the caller passes to _ai_gate_log().
    """
    from auth_module import require_home_scope as _rhs
    scope = await _rhs(request)  # 401 if missing/expired
    account_id = str(scope.get("account_id") or "").strip()
    if not account_id:
        raise HTTPException(status_code=401, detail="unauthenticated")
    sub = await get_subscription()
    tier = str(sub.get("tier") or sub.get("plan") or "free").lower()
    res = await _aiq.reserve(
        db, account_id=account_id, tier=tier, flow=flow,
        idempotency_key=idempotency_key,
    )
    if not res.ok:
        snap = res.snapshot
        if res.reason == "abuse_rate":
            raise HTTPException(status_code=429, detail={
                "code": "abuse_rate_limited",
                "message": "Too many AI calls in a short window.",
            })
        # quota_exceeded → HTTP 429 with structured payload.
        # Distinguish free quota exhaustion (marketing-visible) from premium
        # internal fair-use ceiling (must NOT expose the numeric limit).
        premium_tier = tier not in ("free", "")
        code = "premium_fair_use_exhausted" if premium_tier else "free_quota_exhausted"
        payload: Dict[str, Any] = {
            "code": code,
            "reset_at": snap.reset_at.isoformat(),
            "period": snap.period,
        }
        if not premium_tier:
            payload["used"] = snap.used
            payload["limit"] = snap.limit
            payload["remaining"] = snap.remaining
        # Keep legacy `quota_exceeded` alias for older clients (before 1.1).
        payload.setdefault("legacy_code", "quota_exceeded")
        raise HTTPException(status_code=429, detail=payload)
    return {
        "account_id": account_id, "tier": tier, "flow": flow,
        "idempotency_key": idempotency_key,
        "idempotent_hit": res.idempotent_hit,
        "prior_event": res.prior_event,
        "snapshot": res.snapshot,
        "started_at": datetime.now(timezone.utc),
    }


async def _ai_gate_log(
    ctx: Dict[str, Any], resp: Optional["_aip.AIResponse"] = None,
    *, status: str = "ok", error: Optional[str] = None,
) -> None:
    """Log a completed (or failed-with-cost) AI call. Idempotent-safe."""
    if not ctx:
        return
    if resp is not None:
        await _aiq.log_event(
            db, account_id=ctx["account_id"], tier=ctx["tier"],
            flow=ctx["flow"], model=resp.model, provider=resp.provider,
            input_tokens=resp.usage.input_tokens,
            output_tokens=resp.usage.output_tokens,
            total_tokens=resp.usage.total_tokens,
            cost_usd=resp.cost_usd, latency_ms=resp.latency_ms,
            status=status, idempotency_key=ctx.get("idempotency_key"),
            extra={"error": error} if error else None,
        )
    else:
        # No response object (pre-provider failure). Log a bare event so we
        # keep audit trace.
        await _aiq.log_event(
            db, account_id=ctx["account_id"], tier=ctx["tier"],
            flow=ctx["flow"], model="?", provider="?",
            input_tokens=0, output_tokens=0, total_tokens=0,
            cost_usd=0.0, latency_ms=0,
            status=status, idempotency_key=ctx.get("idempotency_key"),
            extra={"error": error} if error else None,
        )


async def _ai_gate_rollback(ctx: Dict[str, Any]) -> None:
    """Refund the reserved credits — ONLY safe when the provider was
    never invoked or failed with no upstream cost (network error /
    kill switch / auth 401). Never call this after a 200 response."""
    if not ctx:
        return
    try:
        await _aiq.rollback(db, account_id=ctx["account_id"], flow=ctx["flow"])
    except Exception:
        logging.exception("ai_quota rollback failed for %s", ctx.get("flow"))


@api_router.get("/ai/quota")
async def ai_quota_snapshot(request: Request):
    """Return the caller's current monthly AI quota snapshot.

    Nov 2026 · 1.1 policy: for Free users the (used, limit) pair drives a
    visible progress indicator (X/10). For Premium users the numeric limit
    (300) is an INTERNAL fair-use ceiling — we still return the shape but
    flip `visible=false` so the UI hides the counter. If the ceiling is
    hit, the exhausted flag lets the UI show a neutral fair-use message
    without exposing the number.
    """
    from auth_module import require_home_scope as _rhs
    scope = await _rhs(request)
    account_id = str(scope.get("account_id") or "").strip()
    if not account_id:
        raise HTTPException(status_code=401, detail="unauthenticated")
    sub = await get_subscription()
    tier = str(sub.get("tier") or sub.get("plan") or "free").lower()
    snap = await _aiq.get_snapshot(db, account_id, tier)
    is_premium = tier != "free"
    return {
        "tier": snap.tier,
        "used": snap.used,
        "limit": snap.limit,
        "remaining": snap.remaining,
        "reset_at": snap.reset_at.isoformat(),
        "period": snap.period,
        # 1.1 additions
        "visible": (not is_premium),         # UI: show progress bar only for Free
        "exhausted": snap.remaining <= 0,
        "policy": "premium_fair_use" if is_premium else "free_quota",
    }


@api_router.post("/ai/tips")
async def ai_tips(payload: AiTipsRequest, request: Request):
    # AUTH + QUOTA (Sept 2026): every AI call goes through the gate. This
    # endpoint was previously anonymous — now requires a valid SIWA session
    # so Free/Premium quota is correctly attributed and abuse is blocked.
    idem = request.headers.get("Idempotency-Key")
    ctx = await _ai_gate_reserve(request, "tips", idempotency_key=idem)
    if ctx.get("idempotent_hit") and ctx.get("prior_event"):
        # Replayed within 15 min — return an empty stub result (client
        # already has the previous answer). Never re-hit the provider.
        return {"detergent": "", "equipment": "", "estimated_time": "",
                "tips": [], "mistakes": [], "idempotent": True}

    task_desc = payload.task_name or "a household cleaning task"
    if payload.task_id:
        t = await db.tasks.find_one({"id": payload.task_id}, {"_id": 0})
        if t:
            task_desc = t["name"]

    lang_name = LANG_NAMES.get((payload.language or "en").lower(), "English")

    system = (
        f"You are HomeTPM, an expert home maintenance assistant. Reply in {lang_name}. "
        "Give concise, practical, professional advice. "
        "Return JSON with keys: detergent, equipment, estimated_time, tips (array of short strings), mistakes (array of short strings). "
        "Keep each string under 100 characters. Do not include markdown fences."
    )
    user_text = f"Task: {task_desc}."
    if payload.floor_type:
        user_text += f" Floor type: {payload.floor_type}."
    if payload.context:
        user_text += f" Context: {payload.context}."
    user_text += " Provide the JSON only."

    try:
        resp = await _aip.chat_json(
            flow="tips", system=system, user=user_text,
            max_tokens=500, timeout_s=25.0,
        )
        await _ai_gate_log(ctx, resp, status="ok")
        data = resp.parsed if isinstance(resp.parsed, dict) else {}
        if not data:
            data = {"detergent": "", "equipment": "", "estimated_time": "",
                    "tips": [resp.text[:200]] if resp.text else [], "mistakes": []}
        return {
            "detergent": str(data.get("detergent", "")),
            "equipment": str(data.get("equipment", "")),
            "estimated_time": str(data.get("estimated_time", "")),
            "tips": [str(x) for x in (data.get("tips") or [])][:6],
            "mistakes": [str(x) for x in (data.get("mistakes") or [])][:6],
        }
    except _aip.AIDisabledError:
        await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=503, detail="ai_disabled")
    except _aip.AIBudgetExhaustedError:
        await _ai_gate_rollback(ctx)  # never billed for a rejected call
        await _ai_gate_log(ctx, status="budget", error="key_budget_exhausted")
        raise HTTPException(status_code=503, detail={"code": "ai_temporarily_unavailable"})
    except _aip.AIRateLimitedError:
        await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=429, detail="ai_rate_limited")
    except (_aip.AITimeoutError, _aip.AIProviderError) as e:
        # Timeouts/network errors: no cost incurred → refund. Log for observability.
        await _ai_gate_rollback(ctx)
        await _ai_gate_log(ctx, status="provider_error", error=str(e)[:200])
        raise HTTPException(status_code=503, detail="ai_unavailable")


# Floor recommendations
FLOOR_RECOMMENDATIONS = {
    "ceramic": {"detergent": "Neutral pH cleaner", "water_amount": "Standard bucket, warm", "mop_type": "Microfiber mop", "robot_vacuum_compatible": True},
    "marble": {"detergent": "pH-neutral stone cleaner (no vinegar)", "water_amount": "Damp mop only", "mop_type": "Soft microfiber", "robot_vacuum_compatible": True},
    "wood": {"detergent": "Wood-specific cleaner", "water_amount": "Barely damp", "mop_type": "Flat microfiber", "robot_vacuum_compatible": True},
    "vinyl": {"detergent": "Mild soap or vinyl cleaner", "water_amount": "Damp mop", "mop_type": "Sponge or microfiber", "robot_vacuum_compatible": True},
    "parquet": {"detergent": "Parquet-safe cleaner", "water_amount": "Very lightly damp", "mop_type": "Microfiber flat mop", "robot_vacuum_compatible": True},
    "stone": {"detergent": "Neutral stone cleaner (no acid)", "water_amount": "Damp mop", "mop_type": "Microfiber", "robot_vacuum_compatible": True},
}


@api_router.get("/floor-recommendations/{floor_type}")
async def floor_rec(floor_type: str):
    key = floor_type.lower()
    if key not in FLOOR_RECOMMENDATIONS:
        raise HTTPException(status_code=404, detail="Unknown floor type")
    return FLOOR_RECOMMENDATIONS[key]


@api_router.get("/floor-recommendations")
async def floor_rec_all():
    return FLOOR_RECOMMENDATIONS


# Reset demo data — DEV-ONLY tenant-scoped reset (iter 53 · SEC-001 fix).
#
# Prior to iter 53 this endpoint was:
#   • whitelisted in LEGACY_UNAUTHENTICATED_PREFIXES (no auth required)
#   • unscoped (delete_many({})) → wiped EVERY tenant's data globally
#
# SEC-001 fix:
#   1. Removed from LEGACY_UNAUTHENTICATED_PREFIXES → requires bearer JWT
#   2. Gated by IS_DEV_ENV (HOMEFLOW_ENV == "development" explicit)
#   3. Requires role=admin on the authenticated user's home membership
#   4. DB operations are scoped to the caller's home_id (never {} filter)
#
# NOTE: `require_home_scope` is imported near the bottom of this file, so we
# reference it lazily via `_ah.require_home_scope(request)` (same pattern as
# the middleware in `scope_middleware`).
@api_router.post("/admin/reset-demo")
async def reset_demo(request: Request):
    """Wipe all home-scoped data for the current home and re-seed demo starter
    content. Available to the home OWNER/ADMIN (QA, support, personal use).

    Semantics (June 2026, QA fix): the previous implementation only cleared
    4 collections (tasks/completions/rooms/appliances). That left suggestions,
    insights, intelligence_state and household_context dangling, which the
    user perceived as "ghost overdue maintenance" after reset. We now wipe
    EVERY home-scoped collection returned by `_wipe_home_scoped_data` so a
    reset leaves nothing stale behind.
    """
    # Enforce auth + home membership via the standard dependency.
    from auth_module import require_home_scope as _rhs  # local import — see NOTE
    scope = await _rhs(request)
    role = (scope.get("role") or "").lower()
    # SIWA / self-provisioned homes persist the first member as "owner";
    # we accept both so this endpoint actually works for the real user.
    if role not in ("owner", "admin"):
        raise HTTPException(status_code=403, detail="not_owner")
    home_id = scope.get("home_id")
    if not home_id:
        raise HTTPException(status_code=400, detail="home_id required")
    # Tenant-scope every delete. NEVER use {} as a filter on tenant data.
    deleted = await _wipe_home_scoped_data(home_id)
    await seed_if_empty()
    return {"ok": True, "scope": home_id, "deleted": deleted, "reseeded": True}


# ---------------------------------------------------------------------------
# "Start over" — destructive but tenant-safe home-scoped data wipe.
# Unlike reset-demo this does NOT re-seed starter content; the user is
# expected to re-run the onboarding wizard afterwards.
# NEVER touches: accounts, sessions, subscriptions, home_memberships, homes,
# preferences — those belong to the account, not the home-scoped data.
# ---------------------------------------------------------------------------
# Collections that are explicitly home-scoped (every doc carries a
# `home_id` field). We iterate this list from both /admin/reset-demo and
# /account/reset-home to guarantee parity — if a new home-scoped collection
# is added later, add it HERE and both reset paths pick it up.
HOME_SCOPED_COLLECTIONS: tuple = (
    "tasks",
    "completions",
    "rooms",
    "appliances",
    "suggestions",
    "home_insights",
    "intelligence_state",
    "household_context",
    "consumables",
    "home_configurations",
    "ai_chats",
    "ai_daily_advice",
    "ai_tip_states",
)


async def _wipe_home_scoped_data(home_id: str) -> Dict[str, int]:
    """Delete every home-scoped document for `home_id`.

    Returns a dict {collection_name: deleted_count} for observability.
    Pure best-effort — a missing collection or a permission error on one
    collection does NOT abort the others.
    """
    out: Dict[str, int] = {}
    tenant = {"home_id": home_id}
    for coll in HOME_SCOPED_COLLECTIONS:
        try:
            res = await db[coll].delete_many(tenant)
            out[coll] = int(getattr(res, "deleted_count", 0) or 0)
        except Exception:
            # Best-effort: skip broken collection but keep going.
            out[coll] = -1
    return out


@api_router.post("/account/reset-home")
async def account_reset_home(request: Request):
    """Destructive but tenant-safe reset: wipe all home-scoped data WITHOUT
    re-seeding starter content.

    Explicit user action triggered from Settings → "Riparti da zero".
    After this call:
      - The user keeps their account, auth session, subscription,
        preferences (language/theme/notifications toggle) and home record.
      - All rooms, appliances, tasks, completions, suggestions, insights,
        intelligence state, household context and derived state is gone.
      - The client is expected to re-run the onboarding wizard.
    """
    from auth_module import require_home_scope as _rhs
    scope = await _rhs(request)
    role = (scope.get("role") or "").lower()
    if role not in ("owner", "admin"):
        raise HTTPException(status_code=403, detail="not_owner")
    home_id = scope.get("home_id")
    if not home_id:
        raise HTTPException(status_code=400, detail="home_id required")
    deleted = await _wipe_home_scoped_data(home_id)
    return {"ok": True, "scope": home_id, "deleted": deleted, "reseeded": False}


# ---------- Insights timeseries (Block 6 — June 2026) ----------
# Aggregates completion data over a rolling window so the Insights tab can
# render line/bar charts showing progress over time. Fully computed from
# completions + tasks — no historical health-score snapshot is kept in the DB.
@api_router.get("/room-presets/{room_key}")
async def get_room_presets(room_key: str):
    """Return the raw preset templates for a given room type. Used by the
    Room Detail screen to show "Suggested activities" the user can add with
    one tap. The response is a lightweight projection — no ids, no next_due
    — just enough to let the frontend render an add-list.
    """
    presets = ROOM_TASK_PRESETS.get(room_key, [])
    out = []
    for p in presets:
        out.append({
            "key": p.get("key"),
            "name": p.get("name"),
            "category": p.get("category", "cleaning"),
            "icon": p.get("icon", "sparkles-outline"),
            "recurrence": p.get("recurrence"),
            "estimated_duration_min": p.get("estimated_duration_min", 15),
            "difficulty": p.get("difficulty", "easy"),
            "robot_capability": p.get("robot_capability"),
            "checklist": p.get("checklist", []),
        })
    return {"room_key": room_key, "presets": out}


@api_router.post("/rooms/{room_id}/add-preset")
async def add_preset_to_room(room_id: str, payload: Dict[str, Any] = Body(...)):
    """Add one preset task (by its preset `key`) to an existing room. Frontend
    uses this from the "Suggested" section in Room Detail. Frequencies are
    scaled by the current house profile so the new task joins the rhythm.
    """
    preset_key = (payload or {}).get("key")
    if not preset_key:
        raise HTTPException(status_code=400, detail="key is required")
    room = await db.rooms.find_one({"id": room_id}, {"_id": 0})
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    # Find the preset in any of the room-type buckets so users can also cross-
    # apply presets (e.g. add "clean windows" style task to a custom room).
    preset = None
    for _room_key, presets in ROOM_TASK_PRESETS.items():
        for p in presets:
            if p.get("key") == preset_key:
                preset = p
                break
        if preset:
            break
    if not preset:
        raise HTTPException(status_code=404, detail=f"Preset {preset_key} not found")
    prefs = await get_prefs()
    profile = normalize_house_profile(prefs.get("house_profile", "balanced"))
    # House Style V2: respect preset impact — CORE catalog presets keep
    # their published frequency, only OPTIONAL ones are modulated.
    rec = recurrence_for_impact(preset["recurrence"], profile, preset.get("impact", "core"))
    checklist = [ChecklistItem(**c) for c in preset.get("checklist", [])]
    task = Task(
        key=preset.get("key"),
        name=preset["name"],
        room_id=room_id,
        category=preset.get("category", "cleaning"),
        icon=preset.get("icon", "sparkles-outline"),
        frequency_label=f"{rec['frequency']} x{rec['interval']}",
        recurrence=RecurrenceRule(**rec),
        estimated_duration_min=preset.get("estimated_duration_min", 15),
        difficulty=preset.get("difficulty", "easy"),
        checklist=checklist,
        robot_capability=preset.get("robot_capability"),
        execution_mode="manual",
        next_due=now_utc() + timedelta(days=initial_next_due_offset(rec)),
        task_type=_preset_task_type(preset),
        impact=preset.get("impact", "core"),
    )
    await db.tasks.insert_one(task.model_dump())
    return task.model_dump()


# ============================================================================
# SMART SUGGESTIONS · Opzione 2 refactor · BLOCCO B (June 2026)
#
# Endpoints and helpers for the deterministic Smart Suggestions engine.
#
# CRITICAL:
# - This code MUST NEVER call any LLM (Claude / OpenAI / Emergent LLM).
#   Every string served here is a controlled English fallback; the
#   frontend translates by `key` via the i18n resource `suggestions.<key>`.
# - No Task is ever created from these endpoints. Suggestion → Task
#   conversion is the responsibility of a separate future endpoint
#   (BLOCCO E), triggered exclusively by an explicit user action.
# ============================================================================

from suggestions_engine import (  # noqa: E402 (import placed after models)
    RuleContext, SuggestionDraft, run_engine, compute_season,
    rule_count as suggestions_rule_count,
    rule_keys as suggestions_rule_keys,
)


def _extract_weather_signals(raw: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Reduce the fat weather payload to the fields the engine actually uses."""
    if not raw:
        return None
    cur = (raw.get("current") or {})
    air = (raw.get("air") or {})
    daily = raw.get("daily") or []
    # Precipitation over the next 24h — sum of today's and tomorrow's
    # forecast rain (falls back to today's amount alone if only one day
    # is present).
    precip_next24h: Optional[float] = None
    if daily:
        vals = [d.get("precip_mm") for d in daily[:2] if d.get("precip_mm") is not None]
        precip_next24h = float(sum(vals)) if vals else None
    return {
        "temp": cur.get("temp"),
        "code": cur.get("code"),
        "humidity": cur.get("humidity"),
        "precip_next24h_mm": precip_next24h,
        "aqi_us": air.get("aqi_us"),
        "aqi_eu": air.get("aqi_eu"),
        "pm2_5": air.get("pm2_5"),
    }


def _pref_cleaning_level(prefs: Dict[str, Any]) -> str:
    """Map the various preference shapes to essential | balanced | accurate.

    House Style V2 mapping (Nov 2026) — explicit, documented 4→3 projection
    (the Suggestions engine only supports three levels; we deliberately do
    NOT introduce a fourth level there):

        minimalist → essential   (fewest/sparsest optional suggestions)
        relaxed    → essential   (gentle rhythm, keep suggestions soft)
        balanced   → balanced    (default equilibrium)
        impeccable → accurate    (more thorough optional suggestions)
    """
    # New shape (June 2026): `cleaning_level` explicit key wins when set.
    level = prefs.get("cleaning_level")
    if isinstance(level, str) and level in ("essential", "balanced", "accurate"):
        return level
    # House Style V2: explicit 4→3 mapping for the four canonical profiles.
    profile = normalize_house_profile(prefs.get("house_profile", "balanced"))
    HOUSE_PROFILE_TO_CLEANING_LEVEL: Dict[str, str] = {
        "minimalist": "essential",
        "relaxed":    "essential",
        "balanced":   "balanced",
        "impeccable": "accurate",
    }
    if profile in HOUSE_PROFILE_TO_CLEANING_LEVEL:
        return HOUSE_PROFILE_TO_CLEANING_LEVEL[profile]
    # Fallback: infer from daily_pace / minutes (legacy prefs with no
    # recognisable profile value).
    pace = prefs.get("daily_pace") or minutes_to_pace(prefs.get("daily_time_budget_min", 20))
    if pace == "quick":
        return "essential"
    if pace == "thorough":
        return "accurate"
    return "balanced"


async def _build_suggestions_context() -> RuleContext:
    """Aggregate every signal the rule engine consumes.

    Purely read-only: this function does NOT mutate any collection.
    Weather fetch is best-effort — a failure just yields `weather=None`
    and rules that depend on weather quietly skip.
    """
    now = now_utc()
    prefs = await get_prefs()
    rooms = await db.rooms.find({}, {"_id": 0}).to_list(200)
    appliances = await db.appliances.find({}, {"_id": 0}).to_list(200)
    tasks = await db.tasks.find({}, {"_id": 0}).to_list(500)
    existing_suggestions = await db.suggestions.find({}, {"_id": 0}).to_list(500)

    # Location → best-effort weather. We reuse the same fetch_weather()
    # cached at the HTTP layer, so refreshing suggestions doesn't spam
    # the provider.
    weather_signals: Optional[Dict[str, Any]] = None
    loc = (prefs or {}).get("location") or {}
    lat, lon = loc.get("lat"), loc.get("lon")
    if lat is not None and lon is not None:
        try:
            lang = str((prefs or {}).get("locale") or "en")[:2] or "en"
            raw = await fetch_weather(float(lat), float(lon), lang=lang)
            weather_signals = _extract_weather_signals(raw)
        except Exception as _we:
            logger.warning("suggestions: weather fetch skipped: %s", _we)

    room_keys = {r.get("room_key") for r in rooms if r.get("room_key")}
    appliance_cats = {a.get("category_key") for a in appliances if a.get("category_key")}
    features = compute_effective_features(
        (prefs or {}).get("home_features") or [],
        list(appliance_cats),
        list(room_keys),
    )
    pet_counts = (prefs or {}).get("pet_counts") or {"cats": 0, "dogs": 0}

    # B7 Rules Consumer Wiring (Jun 2026) — collect only ANSWERED values.
    hc_rows: Dict[str, Dict[str, Any]] = {}
    try:
        current_home = _current_home_id.get() or "_default_"
        async for r in _raw_db.household_context.find({"home_id": current_home}, {"_id": 0}):
            fk = r.get("field_key")
            if fk:
                hc_rows[fk] = r
    except Exception:
        hc_rows = {}
    hc_answered = _hc.answered_values_only(hc_rows)

    return RuleContext(
        now=now,
        season=compute_season(now),
        weather=weather_signals,
        rooms=rooms,
        appliances=appliances,
        room_keys=set(k for k in room_keys if k),
        appliance_categories=set(k for k in appliance_cats if k),
        features=set(features),
        pet_counts={
            "cats": int(pet_counts.get("cats") or 0),
            "dogs": int(pet_counts.get("dogs") or 0),
        },
        cleaning_level=_pref_cleaning_level(prefs or {}),
        household_size=int((prefs or {}).get("household_size") or 1),
        adults_count=(prefs or {}).get("adults_count"),
        children_count=(prefs or {}).get("children_count"),
        children_age_bands=(prefs or {}).get("children_age_bands") or [],
        robot_type=str((prefs or {}).get("robot_type") or "none"),
        daily_pace=str((prefs or {}).get("daily_pace") or "steady"),
        tasks=tasks,
        existing_suggestions=existing_suggestions,
        household_context_answered=hc_answered,
    )


def _draft_matches_task(draft: SuggestionDraft, tasks: List[Dict[str, Any]]) -> bool:
    """Semantic collision: does the user already track a task equivalent
    to this suggestion? Uses `task_dedup_keys` list on the draft (never
    string-matches on names to avoid locale drift).
    """
    if not draft.task_dedup_keys:
        return False
    dedup = set(draft.task_dedup_keys)
    for t in tasks:
        k = t.get("key")
        if k and k in dedup:
            return True
    return False


async def _persist_drafts(drafts: List[SuggestionDraft]) -> Dict[str, int]:
    """Apply dedup + cooldown and upsert into `db.suggestions`.

    NEO iter 44 (June 2026) — Duplicate root-cause fix:
    Previous implementation was `find → decide → insert`, non-atomic. Two
    concurrent `POST /suggestions/refresh` requests could both fall into
    the "no match" branch and both create a new doc — producing the
    "same suggestion shown twice on Home" bug we saw for
    `heating_pre_winter_check`.

    Nov 2026 · 1.1 hardening — scope-aware identity:
    Draft.scope ∈ {"appliance", "room", "house"} controls the identity
    tuple used for both the cooldown lookup and the DB unique. When a
    draft is house-scoped, we ALSO retire any legacy active/scheduled
    records for the same key whose (room_id, appliance_id) is different
    — those were emitted by a previous version of the rule and are
    semantically the same suggestion. Retirement means moving them to
    `state="superseded"` so history is preserved and Health Score
    counters don't spike.

    New behaviour:
      1. Serialise refreshes per-home via an in-process asyncio.Lock
         (`_SUGGESTIONS_REFRESH_LOCKS`). Multiple processes still race,
         so we also …
      2. Enforce a compound unique index at the DB level on
         (home_id, key, room_id, appliance_id) filtered to
         state ∈ {active, scheduled} — see startup handler. A duplicate
         insert now raises `DuplicateKeyError` which we swallow (it
         means another request just persisted the same suggestion).
      3. On startup, one-shot cleanup pass removes any pre-existing
         duplicates keeping the earliest doc per identity tuple.

    Returns a counters dict:
      {"created": N, "refreshed": N, "skipped_active": N,
       "skipped_dismissed": N, "skipped_scheduled": N,
       "skipped_task_dup": N, "skipped_dup_race": N,
       "retired_legacy": N}
    """
    now = now_utc()
    tasks = await db.tasks.find({}, {"_id": 0, "id": 1, "key": 1}).to_list(500)
    counters = {
        "created": 0, "refreshed": 0,
        "skipped_active": 0, "skipped_dismissed": 0,
        "skipped_scheduled": 0, "skipped_task_dup": 0,
        "skipped_dup_race": 0,
        "retired_legacy": 0,
    }

    for d in drafts:
        # 1. Semantic collision with existing tasks
        if _draft_matches_task(d, tasks):
            counters["skipped_task_dup"] += 1
            continue

        # 1b. Scope-based identity normalisation (Nov 2026).
        # For house-scope, force room_id/appliance_id to None on this draft
        # so both the lookup and the eventual insert use the canonical
        # identity tuple.
        scope = getattr(d, "scope", "appliance") or "appliance"
        if scope == "house":
            d.room_id = None
            d.appliance_id = None
        elif scope == "room":
            d.appliance_id = None

        # 1c. Legacy retirement: for house/room-scoped drafts, mark any
        # active/scheduled record with the same key but a DIFFERENT identity
        # as `state="superseded"` so it stops being served. This clears
        # the duplicate rows that were created by earlier versions of the
        # rule which attached the suggestion to a specific appliance.
        if scope in ("house", "room"):
            legacy_filter: Dict[str, Any] = {"key": d.key, "state": {"$in": ["active"]}}
            if scope == "house":
                legacy_filter["$or"] = [
                    {"room_id": {"$ne": None}},
                    {"appliance_id": {"$ne": None}},
                ]
            else:  # room
                legacy_filter["appliance_id"] = {"$ne": None}
            retired = await db.suggestions.update_many(
                legacy_filter,
                {"$set": {"state": "superseded", "superseded_at": now}},
            )
            if retired.modified_count:
                counters["retired_legacy"] += retired.modified_count

        # 2. Look up any existing suggestion with the same identity
        query: Dict[str, Any] = {"key": d.key}
        # Include ALL identity fields even when None so `room_id=None` docs
        # don't match `room_id="abc"` docs. Previous version used
        # `if is not None` which skipped None and caused cross-contamination.
        query["room_id"] = d.room_id
        query["appliance_id"] = d.appliance_id
        # Find the most recent match (any state) for cooldown decision
        matches = await db.suggestions.find(query, {"_id": 0}).sort("created_at", -1).to_list(5)

        active = next((m for m in matches if m.get("state") == "active"), None)
        scheduled = next((m for m in matches if m.get("state") == "scheduled"), None)
        dismissed = next((m for m in matches if m.get("state") == "dismissed"), None)

        if scheduled:
            # User already converted this into a Task — never re-suggest.
            counters["skipped_scheduled"] += 1
            continue

        if active:
            # Same key already active. Respect cooldown_days from
            # last_shown_at.
            #
            # BLOCCO B FIX #C (June 2026) — Write amplification:
            # if the cooldown has NOT expired, we DO NOTHING here. No
            # DB update, no timestamp bump.
            last_shown = parse_dt(active.get("last_shown_at") or active.get("created_at"))
            if last_shown and (now - last_shown) < timedelta(days=d.cooldown_days):
                counters["skipped_active"] += 1
                continue
            # Cooldown expired: refresh title/body/priority/context so
            # template updates propagate.
            await db.suggestions.update_one(
                {"id": active["id"]},
                {"$set": {
                    "last_shown_at": now,
                    "title": d.title_en,
                    "body": d.body_en,
                    "priority": d.priority,
                    "context": d.context_snapshot,
                }},
            )
            counters["refreshed"] += 1
            continue

        if dismissed:
            dismissed_at = parse_dt(dismissed.get("dismissed_at") or dismissed.get("created_at"))
            if dismissed_at and (now - dismissed_at) < timedelta(days=d.dismiss_cooldown_days):
                counters["skipped_dismissed"] += 1
                continue
            # Dismiss cooldown expired — allow creation of a fresh
            # suggestion. The old dismissed record stays for history.

        # 3. Create a brand-new Suggestion. DuplicateKeyError = another
        # process/coroutine raced us to the same identity; treat as a
        # skip instead of a hard error.
        doc = Suggestion(
            source="algorithm",
            key=d.key,
            title=d.title_en,
            body=d.body_en,
            category=d.category,
            icon=d.icon,
            priority=d.priority,
            room_id=d.room_id,
            appliance_id=d.appliance_id,
            suggested_task_type=d.suggested_task_type,
            suggested_impact=d.suggested_impact,
            context=d.context_snapshot,
            scheduling_hint=RecurrenceRule(**d.scheduling_hint) if d.scheduling_hint else None,
            schedulable=d.schedulable,
            state="active",
            last_shown_at=now,
        ).model_dump()
        try:
            await db.suggestions.insert_one(doc)
            counters["created"] += 1
        except DuplicateKeyError:
            counters["skipped_dup_race"] += 1

    return counters


_PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}


# NEO iter 44 — In-process per-home mutex so two concurrent
# `POST /api/suggestions/refresh` requests from the same home cannot
# race on the find+insert path. Different homes still refresh in
# parallel. Combined with the DB-level partial unique index
# `sug_identity_active_unique_v1`, this eliminates the duplicate-
# Suggestion regression.
_SUGGESTIONS_REFRESH_LOCKS: Dict[str, asyncio.Lock] = {}


async def _dedupe_active_suggestions(raw_db) -> int:
    """One-shot cleanup: for any (home_id, key, room_id, appliance_id)
    tuple that has multiple active/scheduled docs, keep the earliest
    (by created_at) and drop the rest. Called from startup when the
    partial-unique index build fails because pre-existing duplicates
    violate it, and also usable as a manual admin operation.

    Returns the number of duplicate rows removed. Non-destructive to
    dismissed docs and to unique docs.
    """
    pipeline = [
        {"$match": {"state": {"$in": ["active", "scheduled"]}}},
        {"$sort": {"created_at": 1}},
        {"$group": {
            "_id": {
                "home_id": "$home_id",
                "key": "$key",
                "room_id": "$room_id",
                "appliance_id": "$appliance_id",
            },
            "ids": {"$push": "$id"},
            "count": {"$sum": 1},
        }},
        {"$match": {"count": {"$gt": 1}}},
    ]
    removed = 0
    async for grp in raw_db.suggestions.aggregate(pipeline):
        ids = grp["ids"][1:]  # keep the first (earliest) doc
        if not ids:
            continue
        r = await raw_db.suggestions.delete_many({"id": {"$in": ids}})
        removed += r.deleted_count
    if removed:
        logger.info("dedupe_active_suggestions: removed %d duplicate rows", removed)
    return removed


def _sort_suggestions_for_display(
    docs: List[Dict[str, Any]],
    *,
    most_used_room_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Deterministic display sort for Smart Suggestions.

    BLOCCO F hardening — the previous naive `last_shown_at DESC` sort
    hid genuinely-relevant high-priority suggestions behind less-urgent
    ones that just happened to be regenerated later. New ranking:

      1. priority: high > medium > low
      2. schedulable=True over schedulable=False (actionable first)
      3. B7 (Jun 2026) tie-breaker — ONLY within the SAME priority+schedulable
         bucket, a suggestion whose room_id matches the user's declared
         "most-lived-in room" ranks before an equally-prioritised one.
         By construction this NEVER lets a low-priority item overtake
         a medium/high one — the first key still dominates.
      4. freshness: last_shown_at DESC as tie-breaker

    Pure function, no I/O. Stable — ties preserve insertion order.
    """
    def _key(d: Dict[str, Any]):
        pr = _PRIORITY_RANK.get(d.get("priority") or "low", 2)
        sched = 0 if d.get("schedulable", True) else 1
        # B7 — tie-breaker inside the same (pr, sched) bucket. 0 wins over 1.
        favored = 0 if (most_used_room_id and d.get("room_id") == most_used_room_id) else 1
        ts_raw = d.get("last_shown_at") or d.get("created_at")
        if isinstance(ts_raw, datetime):
            ts_neg = -ts_raw.timestamp()
        elif isinstance(ts_raw, str):
            try:
                ts_neg = -datetime.fromisoformat(ts_raw.replace("Z", "+00:00")).timestamp()
            except Exception:
                ts_neg = 0.0
        else:
            ts_neg = 0.0
        return (pr, sched, favored, ts_neg)
    return sorted(docs, key=_key)


@api_router.post("/suggestions/refresh")
async def suggestions_refresh():
    """Run the deterministic rule engine and persist the resulting drafts.

    Available to every authenticated user (Free + Premium). The engine
    NEVER calls an LLM.

    NEO iter 44: refresh is serialised per-home via an in-process
    asyncio.Lock. Two concurrent refreshes for the same home now execute
    sequentially — combined with the DB-level partial unique index, this
    fully eliminates the duplicate-Suggestion regression we saw for
    `heating_pre_winter_check` on Home. Refreshes across different homes
    still run in parallel.
    """
    hid = _current_home_id.get() or "_default_"
    lock = _SUGGESTIONS_REFRESH_LOCKS.setdefault(hid, asyncio.Lock())
    async with lock:
        ctx = await _build_suggestions_context()
        drafts = run_engine(ctx)
        counters = await _persist_drafts(drafts)
        active = await db.suggestions.find(
            {"state": "active"}, {"_id": 0}
        ).to_list(200)
    active = _sort_suggestions_for_display(active)[:50]
    return {
        "engine": {
            "rules_evaluated": suggestions_rule_count(),
            "drafts_emitted": len(drafts),
            **counters,
        },
        "suggestions": active,
    }


# =============================================================================
# HOME INTELLIGENCE (Phase 3, Nov 2026 — HomeTPM 1.1)
# =============================================================================
# Deterministic-first engine with carefully gated AI reasoning.
#
#   HOME SIGNALS
#        │
#        ▼
#   DETERMINISTIC CANDIDATES   (zero-cost rules)
#        │
#        ▼
#   FINGERPRINT CHECK          (persisted state; unchanged → no AI call)
#        │
#        ▼
#   AI GATE                    (premium + 20h min + 1/day hard cap + has candidates)
#        │
#        ▼
#   AI REASONING               (gpt-5.4-mini, strict JSON, ≤5 candidates in context)
#        │
#        ▼
#   STRUCTURED-OUTPUT VALIDATE (invalid → DISCARD; fallback to deterministic only)
#        │
#        ▼
#   PERSIST                    (home_insights; partial unique index prevents dupes)
#        │
#        ▼
#   STATE UPDATE               (intelligence_state; survives restart)
#        │
#        ▼
#   AI USAGE EVENT             (ai_usage_events flow="home_intelligence")
#
# Guardrails are centralised in `intelligence_engine.INTELLIGENCE_CONFIG`.
# "1 AI call/home/day" is a HARD CAP, not a frequency: with a stable
# fingerprint the engine makes ZERO AI calls regardless of elapsed time.
# =============================================================================
import intelligence_engine as _ie  # noqa: E402
import household_context as _hc  # noqa: E402 — B7 progressive knowledge
import ai_provider as _aip  # noqa: E402
import ai_quota as _aiq  # noqa: E402
import notification_gate as _ngate  # noqa: E402 — FASE 5 relevance policy
import push_relay as _push  # noqa: E402 — FASE 5 Emergent push wrapper
import proactive_scheduler as _psched  # noqa: E402 — FASE 5 orchestration


def _derive_weather_bucket(w: Optional[Dict[str, Any]]) -> str:
    """Collapse the raw weather snapshot into a stable semantic bucket.

    Only transitions between buckets invalidate the fingerprint — minor
    numeric fluctuations within the same bucket DO NOT.
    """
    if not w or not isinstance(w, dict):
        return "unknown"
    try:
        aqi = w.get("aqi") or w.get("air_quality_index")
        if aqi is not None and float(aqi) >= 100:
            return "aqi_bad"
    except Exception:
        pass
    try:
        humidity = w.get("humidity") or w.get("relative_humidity")
        if humidity is not None and float(humidity) >= 80:
            return "humid"
    except Exception:
        pass
    try:
        temp = w.get("temperature_c") or w.get("current_temp") or w.get("temperature")
        if temp is None:
            return "mild"
        temp_f = float(temp)
        if temp_f >= 28:
            return "hot"
        if temp_f <= 2:
            return "cold"
        return "mild"
    except Exception:
        return "mild"


async def _get_home_doc(home_id: str) -> Dict[str, Any]:
    """Fetch the homes doc (unscoped collection) for home_created_at tracking."""
    try:
        return (await _raw_db.homes.find_one({"id": home_id}, {"_id": 0})) or {}
    except Exception:
        return {}


async def _get_intelligence_state(home_id: str) -> Dict[str, Any]:
    try:
        doc = await _raw_db.intelligence_state.find_one({"home_id": home_id}, {"_id": 0})
        return doc or {}
    except Exception:
        return {}


async def _save_intelligence_state(home_id: str, patch: Dict[str, Any]) -> None:
    """Atomic upsert of the per-home intelligence state."""
    patch = {**patch, "updated_at": now_utc()}
    try:
        await _raw_db.intelligence_state.update_one(
            {"home_id": home_id},
            {"$set": patch, "$setOnInsert": {"home_id": home_id, "created_at": now_utc()}},
            upsert=True,
        )
    except Exception:
        logging.exception("intelligence_state upsert failed (continuing)")


def _utc_date_key(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%d")


async def _dismissed_identity_set(home_id: str) -> set:
    """Set of insight identities currently in dismissed-cooldown.

    An identity is in cooldown when there is a `state == 'dismissed'` row
    whose dismissed_at is within `insight_dismissed_cooldown_days`.
    """
    try:
        cutoff = now_utc() - timedelta(days=_ie.INTELLIGENCE_CONFIG["insight_dismissed_cooldown_days"])
        ids = set()
        async for d in _raw_db.home_insights.find(
            {"home_id": home_id, "state": "dismissed", "dismissed_at": {"$gte": cutoff}},
            {"_id": 0, "identity": 1},
        ):
            if d.get("identity"):
                ids.add(d["identity"])
        return ids
    except Exception:
        return set()


async def _build_insight_context(home_id, home_doc, prefs, appliances, rooms, tasks, recent_answered, account):
    now = now_utc()
    m = now.month
    season = "winter" if m in (12, 1, 2) else "spring" if m in (3, 4, 5) else "summer" if m in (6, 7, 8) else "autumn"
    pets_count = int((prefs.get("pet_counts") or {}).get("cats", 0)) + int((prefs.get("pet_counts") or {}).get("dogs", 0))
    # Weather bucket — resilient: on failure we land on "unknown" and the
    # engine won't gate anything on it. We use the already-cached last_known_good
    # fallback inside weather.fetch_weather.
    bucket = "unknown"
    try:
        loc = prefs.get("location") or {}
        lat, lon = loc.get("latitude"), loc.get("longitude")
        if lat is not None and lon is not None:
            w = await fetch_weather(float(lat), float(lon))
            bucket = _derive_weather_bucket(w)
    except Exception:
        bucket = "unknown"

    dismissed_set = await _dismissed_identity_set(home_id)

    # B7 Progressive Knowledge — load rows and the home-level last_asked_at.
    hc_rows: Dict[str, Dict[str, Any]] = {}
    last_prog_asked: Optional[datetime] = None
    try:
        async for r in _raw_db.household_context.find({"home_id": home_id}, {"_id": 0}):
            fk = r.get("field_key")
            if fk:
                hc_rows[fk] = r
                la = r.get("last_asked_at")
                if isinstance(la, datetime):
                    if last_prog_asked is None or la > last_prog_asked:
                        last_prog_asked = la
    except Exception:
        hc_rows = {}
        last_prog_asked = None

    # Premium = the SAME authoritative entitlement used by /subscription/status
    # (scoped `subscriptions` singleton, expiry-aware via `_effective_tier`).
    # Read-only lookup: never creates a default doc from the scheduler.
    sub_doc = await db.subscriptions.find_one({"id": SUB_ID}, {"_id": 0}) or {}
    is_premium = _effective_tier(sub_doc) != "free"

    return _ie.InsightContext(
        now=now,
        home_id=str(home_id or ""),
        user_id=str(account.get("id", "") if isinstance(account, dict) else ""),
        is_premium=is_premium,
        season=season,
        weather_bucket=bucket,
        appliances=appliances or [],
        rooms=rooms or [],
        tasks=tasks or [],
        recent_answered_insights=recent_answered or [],
        adults_count=prefs.get("adults_count"),
        children_count=prefs.get("children_count"),
        children_age_bands=prefs.get("children_age_bands") or [],
        pets_count=pets_count,
        daily_pace=str(prefs.get("daily_pace") or "steady"),
        home_created_at=home_doc.get("created_at") if isinstance(home_doc, dict) else None,
        recent_dismissed_identities=dismissed_set,
        robot_type=prefs.get("robot_type"),
        home_features=list(prefs.get("home_features") or []),
        household_context_rows=hc_rows,
        last_progressive_asked_at=last_prog_asked,
    )


async def _persist_insight_drafts(home_id, user_id, drafts):
    """Upsert deterministic + AI drafts. Returns a tuple:

        (counters, created_docs)

    - counters: {"created": int, "refreshed": int, "skipped": int}
    - created_docs: list of newly inserted Insight documents (NOT the
      refreshed ones). The scheduler uses this list to feed the push
      relevance gate — only fresh insights can trigger a notification.
    """
    counters = {"created": 0, "refreshed": 0, "skipped": 0}
    created_docs: List[Dict[str, Any]] = []
    now = now_utc()
    for d in drafts:
        identity = _ie.dedup_identity(home_id, d)
        try:
            existing = await _raw_db.home_insights.find_one({
                "home_id": home_id, "identity": identity,
                "state": {"$in": ["active", "snoozed"]},
            })
            if existing:
                await _raw_db.home_insights.update_one(
                    {"id": existing["id"]},
                    {"$set": {"body_vars": d.body_vars, "recommended_action": d.recommended_action, "updated_at": now}},
                )
                counters["refreshed"] += 1
                continue
            doc = {
                "id": uuid.uuid4().hex, "home_id": home_id, "user_id": user_id, "identity": identity,
                "type": d.type, "reason_code": d.reason_code, "priority": d.priority,
                "title_key": d.title_key, "body_key": d.body_key, "body_vars": d.body_vars,
                "source": d.source, "room_id": d.room_id, "appliance_id": d.appliance_id,
                "task_id": d.task_id, "suggestion_id": d.suggestion_id,
                "recommended_action": d.recommended_action, "context_snapshot": d.context_snapshot,
                "state": "active", "cooldown_days": d.cooldown_days,
                "created_at": now, "updated_at": now,
                "expires_at": (now + timedelta(days=d.expires_days)) if d.expires_days else None,
            }
            await _raw_db.home_insights.insert_one(doc)
            counters["created"] += 1
            # Strip the internal `_id` (not present on insert_one — but keep
            # consistent for callers) before appending.
            doc.pop("_id", None)
            created_docs.append(doc)
        except Exception as e:
            if "duplicate key" in str(e).lower() or "E11000" in str(e):
                counters["skipped"] += 1
            else:
                logging.exception("insight persist failure (continuing)")
                counters["skipped"] += 1
    return counters, created_docs


async def _log_home_intelligence_event(
    *, account_id: str, tier: str, outcome: str,
    cost_usd: float = 0.0, latency_ms: int = 0,
    input_tokens: int = 0, output_tokens: int = 0, total_tokens: int = 0,
    model: str = "", provider: str = "", gate_reason: Optional[str] = None,
    error_type: Optional[str] = None,
) -> None:
    """Observability — register one row in `ai_usage_events` for every
    Home Intelligence decision (including gated-off decisions).

    We DO NOT charge the ai_quota bucket for Home Intelligence (it has
    its own hard cap). This event stream is purely for cost measurement
    and debugging.
    """
    try:
        await _aiq.log_event(
            _raw_db,
            account_id=account_id or "_system_",
            tier=tier or "unknown",
            flow="home_intelligence",
            model=model,
            provider=provider,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            total_tokens=total_tokens,
            cost_usd=cost_usd,
            latency_ms=latency_ms,
            status=outcome,
            extra={
                "gate_reason": gate_reason,
                "error_type": error_type,
            },
        )
    except Exception:
        logging.exception("home_intelligence usage event log failed (non-fatal)")


@api_router.get("/home/today")
async def home_today():
    """HARDENING PASS 3 (Jun 2026) — "Casa Oggi" / Daily Home Action.

    Returns at most ONE Daily Action selected via the deterministic priority
    resolver in `intelligence_engine.select_daily_action()`. The resolver
    REUSES the deterministic drafts produced by the existing rules engine
    (so weather / seasonal / observation insights are not duplicated) plus
    raw task context from the user's home. AI is never called by this
    endpoint — if a Premium `discover`-type insight already exists in the
    draft list it is picked up at rank 8, otherwise the resolver falls
    through to "nothing" cleanly.

    Response:
      {
        "family": "safety" | "important_maintenance" | ... | "nothing",
        "priority_rank": 1..9,
        "reason_code": "daily.*",
        "title": str,             # already localized
        "subtitle": str,          # already localized
        "cta_label": str,         # contextual: Inizia · ~5 min / Rispondi / Controlla / Vedi…
        "cta_action": { "type": str, "target_id": str|None },
        "duration_min": int|None,
        "source_task_id": str|None,
        "source_insight_id": str|None,
        "source_appliance_id": str|None,
      }
    """
    try:
        account_id = _current_account_id.get()
        home_id = _current_home_id.get() or "_default_"
        prefs_doc = await _raw_db.preferences.find_one({"account_id": account_id}) or {}
        lang = (prefs_doc.get("language") or "it").split("-")[0].lower()

        # Build context the SAME way the /insights/refresh endpoint does so
        # the resolver sees identical signals (zero divergence between
        # Casa Oggi and the Insight pipeline).
        prefs = prefs_doc
        appliances = [a async for a in _raw_db.appliances.find({"home_id": home_id})]
        for a in appliances: a.pop("_id", None)
        rooms = [r async for r in _raw_db.rooms.find({"home_id": home_id})]
        for r in rooms: r.pop("_id", None)
        tasks = [t async for t in _raw_db.tasks.find({"home_id": home_id})]
        for t in tasks: t.pop("_id", None)
        recent_cursor = _raw_db.home_insights.find(
            {"home_id": home_id, "state": {"$in": ["active", "snoozed", "answered"]}},
        ).sort("updated_at", -1).limit(20)
        recent = [i async for i in recent_cursor]
        for i in recent: i.pop("_id", None)
        home_doc = await _get_home_doc(home_id)
        ctx = await _build_insight_context(
            home_id, home_doc, prefs, appliances, rooms, tasks, recent, {"id": account_id},
        )
        drafts = _ie.generate_candidates(ctx)
        drafts = _ie.filter_dismissed(home_id, drafts, ctx.recent_dismissed_identities)

        action = _ie.select_daily_action(ctx, drafts, lang=lang)

        # B7 — if the resolver picked a progressive-knowledge question,
        # record last_asked_at on the row so the per-field cooldown kicks
        # in even if the user never answers. The home-wide cooldown is
        # derived from the max(last_asked_at) across all rows (see
        # _build_insight_context).
        if action.family == "progressive_knowledge":
            fk = (action.cta_action or {}).get("target_id")
            if fk:
                try:
                    await _raw_db.household_context.update_one(
                        {"home_id": home_id, "field_key": fk},
                        {
                            "$set": {"last_asked_at": now_utc(), "updated_at": now_utc()},
                            "$setOnInsert": {
                                "home_id": home_id,
                                "account_id": account_id,
                                "field_key": fk,
                                "value": None,
                                "state": _hc.STATE_UNKNOWN,
                                "dismissed_count": 0,
                                "last_answered_at": None,
                                "updated_by": None,
                                "created_at": now_utc(),
                            },
                        },
                        upsert=True,
                    )
                except Exception:
                    logging.exception("household_context last_asked_at update failed (continuing)")

        return {
            "family": action.family,
            "priority_rank": action.priority_rank,
            "reason_code": action.reason_code,
            "title": action.title,
            "subtitle": action.subtitle,
            "cta_label": action.cta_label,
            "cta_action": action.cta_action,
            "duration_min": action.duration_min,
            "source_task_id": action.source_task_id,
            "source_task_key": action.source_task_key,
            "source_insight_id": action.source_insight_id,
            "source_appliance_id": action.source_appliance_id,
        }
    except Exception:
        logging.exception("home_today failed")
        # Graceful degradation — Home never breaks because Casa Oggi failed.
        return {
            "family": "nothing",
            "priority_rank": 9,
            "reason_code": "daily.resolver_error",
            "title": "Casa tranquilla oggi",
            "subtitle": "Non c'è niente di urgente. Goditi la casa.",
            "cta_label": "Vedi cosa c'è oggi",
            "cta_action": {"type": "open_intelligence", "target_id": None},
            "duration_min": None,
            "source_task_id": None,
            "source_insight_id": None,
            "source_appliance_id": None,
        }


# ---------------------------------------------------------------------------
# B7 — Progressive Home Knowledge endpoints (June 2026)
# ---------------------------------------------------------------------------
# Six home-level context fields the user may fill progressively, one at a
# time, when the Daily Action resolver has nothing more urgent to show. See
# /app/memory/B7_FINAL_DESIGN.md for the full spec and
# /app/backend/household_context.py for the canonical taxonomies.

@api_router.get("/household-context")
async def household_context_list():
    """Return all 6 field rows (filling in UNKNOWN placeholders for missing
    ones). Used by Settings → Casa to render the "Quello che HomeTPM sa
    della tua casa" screen with human copy.
    """
    try:
        account_id = _current_account_id.get()
        home_id = _current_home_id.get() or "_default_"
        # LANGUAGE RESOLUTION FIX (Oct 2026, v5):
        # ---------------------------------------------------------------
        # Preferences are stored with `{id: "singleton"}` and auto-scoped
        # by `home_id` via SCOPED_COLLECTIONS. The previous query filtered
        # by `account_id` (which is not an indexed field on preferences)
        # and therefore ALWAYS returned None, forcing a hard-coded "it"
        # fallback. English users were effectively served Italian copy
        # from `human_label_for_value` / `field_display_name`. We now
        # match the canonical pattern used elsewhere in server.py.
        prefs_doc = (await _raw_db.preferences.find_one(
            {"home_id": home_id, "id": PREFS_ID},
        )) or {}
        lang = (prefs_doc.get("language") or "it").split("-")[0].lower()

        existing: Dict[str, Dict[str, Any]] = {}
        async for r in _raw_db.household_context.find({"home_id": home_id}, {"_id": 0}):
            existing[r.get("field_key", "")] = r

        # Resolve most_used_room_id to a human-readable room name when answered.
        rooms_cursor = _raw_db.rooms.find({"home_id": home_id}, {"_id": 0, "id": 1, "name": 1, "key": 1})
        rooms = [r async for r in rooms_cursor]
        rooms_by_id: Dict[str, Dict[str, Any]] = {str(r.get("id")): r for r in rooms}

        fields: List[Dict[str, Any]] = []
        for fk in _hc.FIELD_KEYS:
            row = existing.get(fk) or {}
            state = row.get("state") or _hc.STATE_UNKNOWN
            value = row.get("value")
            display_value = ""
            if state == _hc.STATE_ANSWERED and value is not None:
                if fk == "most_used_room_id":
                    r = rooms_by_id.get(str(value))
                    display_value = str(r.get("name") or "") if r else _hc.human_label_for_value(fk, value, lang)
                else:
                    display_value = _hc.human_label_for_value(fk, value, lang)
            fields.append({
                "field_key": fk,
                "display_name": _hc.field_display_name(fk, lang),
                "value": value,
                "display_value": display_value,
                "state": state,
                "last_answered_at": (row.get("last_answered_at").isoformat()
                                     if isinstance(row.get("last_answered_at"), datetime) else None),
            })

        return {"fields": fields}
    except Exception:
        logging.exception("household_context_list failed")
        raise HTTPException(status_code=500, detail="household_context_list_failed")


@api_router.post("/household-context/{field_key}")
async def household_context_set(field_key: str, payload: Dict[str, Any] = Body(default_factory=dict)):
    """Answer or decline a knowledge question.

    Body:
      { "action": "answer" | "decline", "value": <value> }

    - action="answer" → value required and validated; state → "answered".
    - action="decline" → value ignored; state → "declined"; dismissed_count++.
    """
    if field_key not in _hc.FIELD_KEYS:
        raise HTTPException(status_code=404, detail="unknown_field_key")

    action = str(payload.get("action") or "").lower()
    if action not in ("answer", "decline"):
        raise HTTPException(status_code=400, detail="invalid_action")

    account_id = _current_account_id.get()
    home_id = _current_home_id.get() or "_default_"

    update: Dict[str, Any] = {"updated_at": now_utc(), "updated_by": "user"}
    inc: Dict[str, int] = {}

    if action == "answer":
        value = payload.get("value")
        ok, canonical_or_err = _hc.validate_value(field_key, value)
        if not ok:
            raise HTTPException(status_code=400, detail=str(canonical_or_err))
        # If answering most_used_room_id, verify the room belongs to this home.
        if field_key == "most_used_room_id":
            room = await _raw_db.rooms.find_one({"home_id": home_id, "id": canonical_or_err}, {"_id": 0, "id": 1})
            if not room:
                raise HTTPException(status_code=400, detail="room_not_found")
        update["value"] = canonical_or_err
        update["state"] = _hc.STATE_ANSWERED
        update["last_answered_at"] = now_utc()
    else:  # decline
        update["state"] = _hc.STATE_DECLINED
        inc["dismissed_count"] = 1

    # PERSISTENCE ROOT-CAUSE FIX (Oct 2026, v5):
    # ---------------------------------------------------------------
    # MongoDB rejects an upsert that targets the SAME path from both
    # `$set` and `$setOnInsert` (error code 40, "would create a
    # conflict"). The previous version listed `last_answered_at` in
    # BOTH clauses when `action == "answer"`, which caused every FIRST
    # save of a knowledge field to fail with `household_context_write_failed`
    # — the user saw an error alert and the value was never persisted.
    # We now compute `$setOnInsert` dynamically, excluding any key
    # already present in `$set`, so new rows get sane defaults for
    # fields the current action doesn't touch, and existing rows are
    # updated normally. The $set clause remains the single authority
    # over any key it writes.
    set_on_insert_defaults: Dict[str, Any] = {
        "home_id": home_id,
        "account_id": account_id,
        "field_key": field_key,
        "created_at": now_utc(),
        "dismissed_count": 0,
        "last_asked_at": None,
        "last_answered_at": None,
    }
    set_on_insert = {k: v for k, v in set_on_insert_defaults.items() if k not in update}

    mongo_update: Dict[str, Any] = {
        "$set": update,
        "$setOnInsert": set_on_insert,
    }
    if inc:
        mongo_update["$inc"] = inc

    try:
        await _raw_db.household_context.update_one(
            {"home_id": home_id, "field_key": field_key},
            mongo_update,
            upsert=True,
        )
    except Exception:
        logging.exception("household_context upsert failed")
        raise HTTPException(status_code=500, detail="household_context_write_failed")

    # KNOWLEDGE GAP RESOLUTION (Oct 2026 polish v4) — immediately close
    # any active insight whose question references this field. Users on
    # real devices reported seeing the equivalent question card still
    # present AFTER answering it (the card only disappeared on the next
    # engine refresh, which can be minutes later). We now auto-close
    # by STRUCTURAL identity, not by text comparison:
    #   • `missing_information` whose `reason_code` family maps to this field
    #   • `appliance_enrichment` whose `reason_code` family maps to this field
    # The reason_code naming convention used by the engine encodes the
    # field as a suffix (e.g. "household_context.most_used_room_id").
    try:
        await _raw_db.home_insights.update_many(
            {
                "home_id": home_id,
                "state": "active",
                "type": {"$in": ["missing_information", "appliance_enrichment", "maintenance_question"]},
                "$or": [
                    {"reason_code": {"$regex": f"\\.{field_key}$"}},
                    {"reason_code": {"$regex": f"^household_context\\.{field_key}$"}},
                    {"reason_code": field_key},
                ],
            },
            {"$set": {"state": "answered", "answered_at": now_utc()}},
        )
    except Exception:
        logging.exception("auto-close knowledge-gap insights failed (non-fatal)")

    row = await _raw_db.household_context.find_one(
        {"home_id": home_id, "field_key": field_key}, {"_id": 0},
    )
    return row or {"field_key": field_key, "state": update.get("state")}


@api_router.delete("/household-context/{field_key}")
async def household_context_clear(field_key: str):
    """Remove an answer. Sets state=cleared, value=null. HomeTPM stops
    consuming the field and will not re-ask it for `cooldown_after_clear`
    days.
    """
    if field_key not in _hc.FIELD_KEYS:
        raise HTTPException(status_code=404, detail="unknown_field_key")

    account_id = _current_account_id.get()
    home_id = _current_home_id.get() or "_default_"

    try:
        await _raw_db.household_context.update_one(
            {"home_id": home_id, "field_key": field_key},
            {
                "$set": {
                    "value": None,
                    "state": _hc.STATE_CLEARED,
                    "updated_at": now_utc(),
                    "updated_by": "settings_clear",
                },
                "$setOnInsert": {
                    "home_id": home_id,
                    "account_id": account_id,
                    "field_key": field_key,
                    "created_at": now_utc(),
                    "dismissed_count": 0,
                    "last_asked_at": None,
                    "last_answered_at": None,
                },
            },
            upsert=True,
        )
    except Exception:
        logging.exception("household_context clear failed")
        raise HTTPException(status_code=500, detail="household_context_clear_failed")

    return {"field_key": field_key, "state": _hc.STATE_CLEARED}


@api_router.get("/intelligence/insights")
async def intelligence_insights_list(state: str = "active", limit: int = 20):
    """Return insights for the current home + presentation policy helpers.

    Response shape:
      {
        "insights": [...],       # full list filtered by `state`
        "primary":  {...}|None,  # Hero-ready insight (state=active only)
        "secondary":[...],       # up to 3 for the Insights section
        "hero_state": "calm" | "maintenance" | "attention" | "observation" | "question",
        "state": "active"
      }
    """
    try:
        home_id = _current_home_id.get() or "_default_"
        cursor = _raw_db.home_insights.find(
            {"home_id": home_id, "state": state},
        ).sort("created_at", -1).limit(max(1, min(int(limit), 50)))
        items = []
        async for d in cursor:
            d.pop("_id", None)
            items.append(d)
        # STRUCTURAL DEDUP (Oct 2026 polish v5) — safety net at response
        # time. Insert-time dedup via `dedup_identity` prevents concurrent
        # duplicates, but legacy rows persisted by earlier engine versions
        # can linger with the SAME structural identity. We collapse by:
        #     (type, appliance_id|room_id, reason_code)
        # using the FULL reason_code — NOT a derived family prefix.
        # The previous "family" heuristic was too aggressive: it would
        # collapse e.g. `daily.quick_action` with `daily.core_imminent`
        # (both start with "daily.") into a single row even though they
        # are different insights. The current key matches the engine's
        # own `dedup_identity` hash components exactly, so a response-
        # time collision implies a true legacy duplicate.
        _seen: dict = {}
        _deduped: list = []
        for it in items:  # already newest-first
            key = (
                str(it.get("type") or ""),
                str(it.get("appliance_id") or it.get("room_id") or ""),
                str(it.get("reason_code") or ""),
            )
            if key in _seen:
                continue
            _seen[key] = True
            _deduped.append(it)
        items = _deduped
        primary, secondary = (None, [])
        hero_state = "calm"
        if state == "active":
            primary, secondary = _ie.pick_primary_and_secondary(items, max_secondary=3)
            # Quick overdue/upcoming peek for Hero fallback when no insight.
            try:
                overdue = await _raw_db.tasks.count_documents({
                    "home_id": home_id,
                    "next_due": {"$lt": now_utc()},
                    "last_completed_at": None,
                })
            except Exception:
                overdue = 0
            try:
                upcoming = await _raw_db.tasks.count_documents({
                    "home_id": home_id,
                    "next_due": {"$gte": now_utc(), "$lte": now_utc() + timedelta(days=7)},
                    "last_completed_at": None,
                })
            except Exception:
                upcoming = 0
            hero_state = _ie.hero_state_from_insight(primary, has_overdue=overdue > 0, has_upcoming=upcoming > 0)
        return {
            "insights": items,
            "primary": primary,
            "secondary": secondary,
            "hero_state": hero_state,
            "state": state,
        }
    except Exception:
        logging.exception("intelligence_insights_list failed")
        return {"insights": [], "primary": None, "secondary": [], "hero_state": "calm", "state": state}


@api_router.post("/intelligence/insights/refresh")
async def intelligence_insights_refresh():
    """Full pipeline: deterministic → fingerprint → gate → AI → persist."""
    try:
        home_id = _current_home_id.get() or "_default_"
        account_id = _current_account_id.get() or "_system_"
        prefs = (await db.preferences.find_one({"id": PREFS_ID})) or {}
        appliances = [a async for a in db.appliances.find({})]
        rooms = [r async for r in db.rooms.find({})]
        tasks = [t async for t in db.tasks.find({})]
        for a in appliances + rooms + tasks:
            a.pop("_id", None)
        recent = [i async for i in _raw_db.home_insights.find({
            "home_id": home_id,
            "state": {"$in": ["answered", "dismissed"]},
        }).sort("updated_at", -1).limit(20)]
        for i in recent:
            i.pop("_id", None)
        home_doc = await _get_home_doc(home_id)
        ctx = await _build_insight_context(home_id, home_doc, prefs, appliances, rooms, tasks, recent, {"id": account_id})
        # Deterministic drafts
        drafts = _ie.generate_candidates(ctx)
        drafts = _ie.filter_dismissed(home_id, drafts, ctx.recent_dismissed_identities)

        # Fingerprint + state
        fp = _ie.home_fingerprint(ctx)
        state = await _get_intelligence_state(home_id)
        last_fp = state.get("last_fingerprint")
        last_eval = state.get("last_ai_eval_at")
        date_key = _utc_date_key(ctx.now)
        if state.get("ai_calls_date") != date_key:
            calls_today = 0
        else:
            calls_today = int(state.get("ai_calls_count") or 0)
        fp_version = state.get("fingerprint_version") or ""
        current_fp_version = _ie.INTELLIGENCE_CONFIG["fingerprint_version"]

        allowed, reason = _ie.should_call_ai(
            is_premium=ctx.is_premium,
            last_ai_eval_at=last_eval,
            last_fingerprint=(
            last_fp if (fp_version == current_fp_version
                        and state.get("last_gate_reason") not in _AI_NEVER_EVALUATED_REASONS)
            else None
        ),
            current_fingerprint=fp,
            ai_calls_today=calls_today,
            now=ctx.now,
        )
        # Extra sanity gate: only call AI when there's at least ONE deterministic
        # candidate — the AI reasons OVER the deterministic layer, it doesn't
        # replace it. Prevents calls on genuinely empty homes.
        if allowed and not drafts:
            allowed, reason = False, "no_candidates"
        # Phase 3.1 gate — relevance check. A deterministic candidate alone
        # is NOT enough to justify an AI call: missing_brand, welcome,
        # postpone_count, bad_air etc. are already fully handled by rules.
        # We only call the AI when either (a) a draft is explicitly marked
        # `ai_eligible=True`, or (b) the home context has a real correlation
        # opportunity (multi-signal stacking). This is enforced after the
        # `should_call_ai` check so Premium/cap/fingerprint still gate first.
        if allowed:
            ai_elig, ai_elig_reason = _ie.is_ai_eligible_batch(drafts, ctx)
            if not ai_elig:
                allowed, reason = False, f"no_ai_opportunity:{ai_elig_reason}"

        ai_payload = None
        ai_outcome = "gated"
        ai_cost = 0.0
        ai_latency = 0
        ai_model = ""
        ai_provider_name = ""
        ai_input_tokens = 0
        ai_output_tokens = 0
        ai_total_tokens = 0

        if allowed:
            try:
                system = _ie._AI_SYSTEM_PROMPT
                user = _ie.build_ai_user_prompt(ctx, drafts)
                resp = await _aip.chat_json(
                    flow="advice",   # routed via AI_MODEL_ADVICE (gpt-5.4-mini by default)
                    system=system,
                    user=user,
                    max_tokens=400,
                    timeout_s=20.0,
                    force_json_mode=True,
                )
                ai_cost = float(resp.cost_usd or 0.0)
                ai_latency = int(resp.latency_ms or 0)
                ai_model = resp.model
                ai_provider_name = resp.provider
                ai_input_tokens = resp.usage.input_tokens
                ai_output_tokens = resp.usage.output_tokens
                ai_total_tokens = resp.usage.total_tokens
                parsed = resp.parsed
                if isinstance(parsed, dict) and parsed.get("skip") is True:
                    ai_outcome = "skipped"
                else:
                    validated = _ie.validate_ai_insight_payload(parsed)
                    if validated:
                        ai_payload = validated
                        ai_outcome = "ok"
                    else:
                        ai_outcome = "invalid_output"
            except _aip.AIDisabledError:
                allowed, reason, ai_outcome = False, "ai_disabled", "ai_disabled"
            except _aip.AITimeoutError:
                ai_outcome = "timeout"
            except _aip.AIRateLimitedError:
                ai_outcome = "rate_limited"
            except _aip.AIBudgetExhaustedError:
                ai_outcome = "budget"
            except _aip.AIProviderError:
                ai_outcome = "provider_error"
            except Exception:
                logging.exception("home_intelligence AI call failed")
                ai_outcome = "provider_error"

            # Register the AI event (also for failures). Observability.
            await _log_home_intelligence_event(
                account_id=account_id,
                tier=("premium" if ctx.is_premium else "free"),
                outcome=ai_outcome,
                cost_usd=ai_cost, latency_ms=ai_latency,
                input_tokens=ai_input_tokens,
                output_tokens=ai_output_tokens,
                total_tokens=ai_total_tokens,
                model=ai_model, provider=ai_provider_name,
                gate_reason=None,
            )

            # Update the state ONLY when we actually called the AI (regardless
            # of outcome). "Called" here means we attempted the provider call,
            # which uses one slot of the daily budget.
            calls_today += 1
            await _save_intelligence_state(home_id, {
                "last_fingerprint": fp,
                "fingerprint_version": current_fp_version,
                "last_ai_eval_at": ctx.now,
                "ai_calls_date": date_key,
                "ai_calls_count": calls_today,
                "last_ai_outcome": ai_outcome,
                "last_gate_reason": None,
            })

            if ai_payload:
                try:
                    drafts.append(_ie.ai_payload_to_draft(ai_payload))
                except Exception:
                    logging.exception("ai_payload_to_draft failed")
        else:
            # No AI call — still log a gated event so we can measure how
            # often we're saving calls (and WHY).
            await _log_home_intelligence_event(
                account_id=account_id,
                tier=("premium" if ctx.is_premium else "free"),
                outcome="gated",
                gate_reason=reason,
            )
            # Still update fingerprint snapshot so a later refresh with no
            # changes stays "no_change". But only update the fingerprint
            # itself, not the eval timestamp (we didn't eval).
            await _save_intelligence_state(home_id, _gated_state_patch(fp, current_fp_version, reason))

        counters, _created_docs = await _persist_insight_drafts(home_id, ctx.user_id, drafts)
        return {
            "counters": counters,
            "candidates": len(drafts),
            "fingerprint": fp,
            "gate": {"allowed": allowed, "reason": reason, "ai_outcome": ai_outcome},
            "ai_calls_today": calls_today,
        }
    except Exception:
        logging.exception("intelligence_insights_refresh failed")
        return {"counters": {"created": 0, "refreshed": 0, "skipped": 0}, "error": True}


@api_router.post("/intelligence/insights/{insight_id}/answer")
async def intelligence_insight_answer(insight_id: str, payload: Dict[str, Any]):
    """Record the user's answer to an interactive insight.

    Answer semantics (Phase 3):
      - yes            → mark answered, store `followup` (when-approx), caller
                         may update baselines but we NEVER create a fake
                         completion.
      - no             → mark answered. Caller may offer "schedule a task"
                         via the existing Suggestion→Task flow.
      - dont_remember  → mark answered. Treated as progressive-knowledge
                         loss (we won't re-prompt immediately).
      - later / snooze → state=snoozed, snoozed_until=+3d.
      - ok             → simple acknowledgment (home_observation).
    """
    home_id = _current_home_id.get() or "_default_"
    answer = str((payload or {}).get("choice") or "").strip()
    if answer not in ("yes", "no", "dont_remember", "later", "ok"):
        raise HTTPException(status_code=422, detail="invalid_choice")
    now = now_utc()
    res = await _raw_db.home_insights.find_one_and_update(
        {"id": insight_id, "home_id": home_id, "state": "active"},
        {"$set": {
            "state": "answered" if answer != "later" else "snoozed",
            "answer": {"choice": answer, "followup": (payload or {}).get("followup")},
            "answered_at": now, "updated_at": now,
            "snoozed_until": (now + timedelta(days=3)) if answer == "later" else None,
        }},
        return_document=True,
    )
    if not res:
        raise HTTPException(status_code=404, detail="not_found")
    res.pop("_id", None)
    return {"insight": res}


@api_router.post("/intelligence/insights/{insight_id}/dismiss")
async def intelligence_insight_dismiss(insight_id: str):
    home_id = _current_home_id.get() or "_default_"
    res = await _raw_db.home_insights.find_one_and_update(
        {"id": insight_id, "home_id": home_id, "state": {"$in": ["active", "snoozed"]}},
        {"$set": {"state": "dismissed", "dismissed_at": now_utc(), "updated_at": now_utc()}},
        return_document=True,
    )
    if not res:
        raise HTTPException(status_code=404, detail="not_found")
    res.pop("_id", None)
    return {"insight": res}


@api_router.get("/intelligence/config")
async def intelligence_config():
    return {
        "enabled": _ie.INTELLIGENCE_CONFIG["enabled"],
        "max_ai_insights_per_home_per_day": _ie.INTELLIGENCE_CONFIG["max_ai_insights_per_home_per_day"],
        "min_hours_between_ai_evaluations": _ie.INTELLIGENCE_CONFIG["min_hours_between_ai_evaluations"],
        "max_candidates_per_ai_call": _ie.INTELLIGENCE_CONFIG["max_candidates_per_ai_call"],
        "max_active_insights_per_home": _ie.INTELLIGENCE_CONFIG["max_active_insights_per_home"],
        "fingerprint_version": _ie.INTELLIGENCE_CONFIG["fingerprint_version"],
    }


@api_router.get("/intelligence/state")
async def intelligence_state_get():
    """Returns the persisted intelligence state for the current home.
    Used by the frontend to show "last analyzed" and remaining AI budget."""
    home_id = _current_home_id.get() or "_default_"
    doc = await _get_intelligence_state(home_id)
    doc.pop("_id", None)
    today_key = _utc_date_key(now_utc())
    calls_today = int(doc.get("ai_calls_count") or 0) if doc.get("ai_calls_date") == today_key else 0
    return {
        "last_fingerprint": doc.get("last_fingerprint"),
        "last_ai_eval_at": doc.get("last_ai_eval_at"),
        "last_ai_outcome": doc.get("last_ai_outcome"),
        "last_gate_reason": doc.get("last_gate_reason"),
        "fingerprint_version": doc.get("fingerprint_version"),
        "ai_calls_today": calls_today,
        "ai_cap_per_day": _ie.INTELLIGENCE_CONFIG["max_ai_insights_per_home_per_day"],
    }


# ---------------------------------------------------------------------------
# FASE 5 · Proactive Home Intelligence
# ---------------------------------------------------------------------------
# The pipeline below is the SAME engine used by `/intelligence/insights/refresh`
# but exposed as a reusable helper so the background scheduler can invoke it
# without duplicating gating logic. We honour the four distinct FASE 5 gates:
#
#     scheduled_evaluation ≠ AI call ≠ Insight ≠ push
#
# Each gate is observable (log event), independently fail-degraded, and never
# produces a side-effect in the next gate without explicit traversal.
# ---------------------------------------------------------------------------


# Gate reasons where the AI never looked at the home. A fingerprint seen
# under these gates must NOT count as "already evaluated", otherwise a
# Free → Premium upgrade (or a kill-switch release) would be blocked by
# `no_change` until the home happens to change.
_AI_NEVER_EVALUATED_REASONS = frozenset({"not_premium", "kill_switch", "ai_disabled"})


def _gated_state_patch(fp: str, fp_version: str, reason: str) -> Dict[str, Any]:
    patch: Dict[str, Any] = {"last_gate_reason": reason}
    if reason not in _AI_NEVER_EVALUATED_REASONS:
        patch["last_fingerprint"] = fp
        patch["fingerprint_version"] = fp_version
    return patch


async def _evaluate_home_pipeline(
    *,
    home_id: str,
    account_id: str,
    actor: str = "scheduler",
) -> Dict[str, Any]:
    """Run the full Intelligence Engine pipeline for one home.

    Scoped-collection access is driven by ContextVars (`_current_home_id`,
    `_current_account_id`); the caller MUST set them before invoking this
    helper. The HTTP endpoints do this via the auth middleware, the
    scheduler endpoint does it manually inside the loop.

    Returns a dict with:
        counters: {created, refreshed, skipped}
        candidates: int
        fingerprint: str
        gate: {allowed, reason, ai_outcome}
        ai_calls_today: int
        new_insights: List[InsightDoc]        # for push gate
    """
    prefs = (await db.preferences.find_one({"id": PREFS_ID})) or {}
    appliances = [a async for a in db.appliances.find({})]
    rooms = [r async for r in db.rooms.find({})]
    tasks = [t async for t in db.tasks.find({})]
    for a in appliances + rooms + tasks:
        a.pop("_id", None)
    recent = [i async for i in _raw_db.home_insights.find({
        "home_id": home_id,
        "state": {"$in": ["answered", "dismissed"]},
    }).sort("updated_at", -1).limit(20)]
    for i in recent:
        i.pop("_id", None)
    home_doc = await _get_home_doc(home_id)
    ctx = await _build_insight_context(
        home_id, home_doc, prefs, appliances, rooms, tasks, recent, {"id": account_id}
    )

    drafts = _ie.generate_candidates(ctx)
    drafts = _ie.filter_dismissed(home_id, drafts, ctx.recent_dismissed_identities)

    fp = _ie.home_fingerprint(ctx)
    state = await _get_intelligence_state(home_id)
    last_fp = state.get("last_fingerprint")
    last_eval = state.get("last_ai_eval_at")
    date_key = _utc_date_key(ctx.now)
    calls_today = int(state.get("ai_calls_count") or 0) if state.get("ai_calls_date") == date_key else 0
    fp_version = state.get("fingerprint_version") or ""
    current_fp_version = _ie.INTELLIGENCE_CONFIG["fingerprint_version"]

    allowed, reason = _ie.should_call_ai(
        is_premium=ctx.is_premium,
        last_ai_eval_at=last_eval,
        last_fingerprint=(
            last_fp if (fp_version == current_fp_version
                        and state.get("last_gate_reason") not in _AI_NEVER_EVALUATED_REASONS)
            else None
        ),
        current_fingerprint=fp,
        ai_calls_today=calls_today,
        now=ctx.now,
    )
    if allowed and not drafts:
        allowed, reason = False, "no_candidates"
    if allowed:
        ai_elig, ai_elig_reason = _ie.is_ai_eligible_batch(drafts, ctx)
        if not ai_elig:
            allowed, reason = False, f"no_ai_opportunity:{ai_elig_reason}"

    ai_outcome = "gated"
    ai_payload = None
    ai_cost = 0.0
    ai_latency = 0
    ai_model = ""
    ai_provider_name = ""
    ai_input_tokens = 0
    ai_output_tokens = 0
    ai_total_tokens = 0

    if allowed:
        try:
            system = _ie._AI_SYSTEM_PROMPT
            user = _ie.build_ai_user_prompt(ctx, drafts)
            resp = await _aip.chat_json(
                flow="advice",
                system=system,
                user=user,
                max_tokens=400,
                timeout_s=20.0,
                force_json_mode=True,
            )
            ai_cost = float(resp.cost_usd or 0.0)
            ai_latency = int(resp.latency_ms or 0)
            ai_model = resp.model
            ai_provider_name = resp.provider
            ai_input_tokens = resp.usage.input_tokens
            ai_output_tokens = resp.usage.output_tokens
            ai_total_tokens = resp.usage.total_tokens
            parsed = resp.parsed
            if isinstance(parsed, dict) and parsed.get("skip") is True:
                ai_outcome = "skipped"
            else:
                validated = _ie.validate_ai_insight_payload(parsed)
                if validated:
                    ai_payload = validated
                    ai_outcome = "ok"
                else:
                    ai_outcome = "invalid_output"
        except _aip.AIDisabledError:
            allowed, reason, ai_outcome = False, "ai_disabled", "ai_disabled"
        except _aip.AITimeoutError:
            ai_outcome = "timeout"
        except _aip.AIRateLimitedError:
            ai_outcome = "rate_limited"
        except _aip.AIBudgetExhaustedError:
            ai_outcome = "budget"
        except _aip.AIProviderError:
            ai_outcome = "provider_error"
        except Exception:
            logging.exception("home_intelligence AI call failed")
            ai_outcome = "provider_error"

        await _log_home_intelligence_event(
            account_id=account_id,
            tier=("premium" if ctx.is_premium else "free"),
            outcome=ai_outcome,
            cost_usd=ai_cost, latency_ms=ai_latency,
            input_tokens=ai_input_tokens,
            output_tokens=ai_output_tokens,
            total_tokens=ai_total_tokens,
            model=ai_model, provider=ai_provider_name,
            gate_reason=None,
        )
        calls_today += 1
        await _save_intelligence_state(home_id, {
            "last_fingerprint": fp,
            "fingerprint_version": current_fp_version,
            "last_ai_eval_at": ctx.now,
            "ai_calls_date": date_key,
            "ai_calls_count": calls_today,
            "last_ai_outcome": ai_outcome,
            "last_gate_reason": None,
        })
        if ai_payload:
            try:
                drafts.append(_ie.ai_payload_to_draft(ai_payload))
            except Exception:
                logging.exception("ai_payload_to_draft failed")
    else:
        await _log_home_intelligence_event(
            account_id=account_id,
            tier=("premium" if ctx.is_premium else "free"),
            outcome="gated",
            gate_reason=reason,
        )
        await _save_intelligence_state(home_id, _gated_state_patch(fp, current_fp_version, reason))

    counters, created_docs = await _persist_insight_drafts(home_id, ctx.user_id, drafts)
    return {
        "counters": counters,
        "candidates": len(drafts),
        "fingerprint": fp,
        "gate": {"allowed": allowed, "reason": reason, "ai_outcome": ai_outcome},
        "ai_calls_today": calls_today,
        "new_insights": created_docs,
        "actor": actor,
    }


async def _dispatch_push_for_new_insights(
    *,
    home_id: str,
    account_id: str,
    new_insights: List[Dict[str, Any]],
    now: datetime,
    push_sender=None,
) -> Dict[str, Any]:
    """Apply the notification relevance gate and deliver pushes.

    `push_sender` is an optional override primarily used by tests (install
    a captured sender via `push_relay.install_test_sender` instead, which
    is the recommended pattern). Keeping the parameter here lets a caller
    short-circuit delivery entirely by passing `push_sender=False`.

    Returns a summary: {evaluated, sent, gated, failed, decisions:[...]}.
    """
    summary = {"evaluated": 0, "sent": 0, "gated": 0, "failed": 0, "decisions": []}
    if not new_insights:
        return summary

    last_home_sent = await _psched.last_notification_at(_raw_db, home_id=home_id)

    # Evaluate each new insight through the relevance gate, then rank by
    # priority so a burst delivers the highest-priority one first (and the
    # home-cooldown gate silences the rest).
    gated_results: List[Tuple[Dict[str, Any], _ngate.NotificationDecision]] = []
    for ins in new_insights:
        identity = _ngate.make_insight_identity(ins)
        last_identity_sent = await _psched.last_notification_at(
            _raw_db, home_id=home_id, insight_identity=identity,
        )
        decision = _ngate.evaluate_insight(
            ins,
            now=now,
            last_insight_notification_at=last_identity_sent,
            last_home_notification_at=last_home_sent,
            is_newly_created=True,
        )
        gated_results.append((ins, decision))

    for ins, decision in gated_results:
        summary["evaluated"] += 1
        iid = str(ins.get("id") or "")
        identity = decision.insight_identity or _ngate.make_insight_identity(ins)
        deeplink = _ngate.build_deep_link(ins)

        if not decision.should_notify:
            summary["gated"] += 1
            summary["decisions"].append({"insight_id": iid, "status": "gated", "reason": decision.reason})
            await _psched.record_notification_event(
                _raw_db,
                home_id=home_id, account_id=account_id, insight_id=iid,
                insight_identity=identity,
                status="gated", reason=decision.reason, priority=decision.priority,
                deeplink=deeplink, now=now,
            )
            _psched.log_event(
                "notification_gated",
                home_id=home_id, account_id=account_id,
                insight_id=iid, reason=decision.reason,
            )
            continue

        # Build the push payload. Localisation keys are forwarded in `data`
        # so the frontend can translate at render time if desired (the
        # relay also uses the raw `title`/`message` as fallback).
        title_key = str(ins.get("title_key") or "home_intelligence.push.default_title")
        body_key = str(ins.get("body_key") or "home_intelligence.push.default_body")
        push_data: Dict[str, Any] = {
            # Human-readable fallback — delivered as-is when the client
            # does not yet have localisation for the key.
            "title": "HomeTPM",
            "message": "Nuova osservazione sulla tua casa",
            # Metadata for the frontend layout handler.
            "deeplink": deeplink,
            "action_url": deeplink,
            "insight_id": iid,
            "insight_identity": identity,
            "priority": decision.priority,
            "title_key": title_key,
            "body_key": body_key,
            "body_vars": ins.get("body_vars") or {},
        }
        idem_key = f"insight.{iid}"
        provider_run_id: Optional[str] = idem_key

        if push_sender is False:
            # Delivery short-circuited by caller — do not even log as sent.
            summary["gated"] += 1
            summary["decisions"].append({"insight_id": iid, "status": "gated", "reason": "delivery_disabled"})
            await _psched.record_notification_event(
                _raw_db,
                home_id=home_id, account_id=account_id, insight_id=iid,
                insight_identity=identity,
                status="gated", reason="delivery_disabled",
                priority=decision.priority, deeplink=deeplink, now=now,
            )
            _psched.log_event(
                "notification_gated",
                home_id=home_id, account_id=account_id,
                insight_id=iid, reason="delivery_disabled",
            )
            continue

        try:
            if callable(push_sender):
                maybe = push_sender(recipients=[account_id], data=push_data, idempotency_key=idem_key)
                result = await maybe if asyncio.iscoroutine(maybe) else maybe
            else:
                result = await _push.send_push(
                    recipients=[account_id],
                    data=push_data,
                    idempotency_key=idem_key,
                )
        except Exception as e:
            logging.exception("push dispatch raised")
            result = _push.RelayResult("failed", error=str(e)[:200])

        if result.status == "sent":
            summary["sent"] += 1
            summary["decisions"].append({"insight_id": iid, "status": "sent"})
            await _psched.record_notification_event(
                _raw_db,
                home_id=home_id, account_id=account_id, insight_id=iid,
                insight_identity=identity,
                status="sent", reason="ok", priority=decision.priority,
                deeplink=deeplink, http_status=result.http_status,
                provider_run_id=provider_run_id, now=now,
            )
            _psched.log_event(
                "notification_sent",
                home_id=home_id, account_id=account_id, insight_id=iid,
                extras={"candidates": 1},
            )
            # Advance the home-level clock so the burst gate silences
            # the remaining medium/low-priority insights in this batch.
            last_home_sent = now
        else:
            # not_configured / failed / skipped — count as failure for the
            # observability event but DO NOT crash the pipeline.
            summary["failed" if result.status == "failed" else "gated"] += 1
            status_label = "failed" if result.status == "failed" else "gated"
            summary["decisions"].append({
                "insight_id": iid, "status": status_label,
                "reason": result.error or result.status,
            })
            await _psched.record_notification_event(
                _raw_db,
                home_id=home_id, account_id=account_id, insight_id=iid,
                insight_identity=identity,
                status=status_label, reason=(result.error or result.status),
                priority=decision.priority, deeplink=deeplink,
                http_status=result.http_status, provider_run_id=provider_run_id,
                now=now,
            )
            _psched.log_event(
                "notification_failed" if status_label == "failed" else "notification_gated",
                home_id=home_id, account_id=account_id, insight_id=iid,
                reason=(result.error or result.status),
            )
    return summary


# ---------------------------------------------------------------------------
# Push registration (frontend-facing, user-authenticated)
# ---------------------------------------------------------------------------
class _RegisterPushBody(BaseModel):
    user_id: Optional[str] = None  # ignored — we derive from auth context
    platform: str
    device_token: str


@api_router.post("/register-push", status_code=201)
async def register_push_token(payload: _RegisterPushBody):
    """Register (or refresh) the current user's native push token.

    The authenticated account_id is sourced from the auth middleware; the
    body-level `user_id` is accepted for frontend compatibility but
    ignored to prevent token hijacking from the client.
    """
    account_id = _current_account_id.get()
    if not account_id:
        raise HTTPException(status_code=401, detail="authentication_required")
    platform = (payload.platform or "").strip().lower()
    token = (payload.device_token or "").strip()
    if platform not in {"ios", "android"}:
        raise HTTPException(status_code=400, detail="invalid_platform")
    if not token:
        raise HTTPException(status_code=400, detail="invalid_token")
    result = await _push.register_token(
        user_id=account_id, platform=platform, device_token=token,
    )
    registered = result.status in ("sent", "mocked")
    # Minimal diagnostics of the LAST registration attempt per account +
    # platform. The token itself is NEVER stored — only a short sha256
    # fingerprint, enough to tell "same device" from "token rotated".
    now = now_utc()
    diag_set: Dict[str, Any] = {
        "account_id": account_id,
        "platform": platform,
        "last_status": result.status,
        "last_http_status": result.http_status,
        "last_error": (result.error or None) and str(result.error)[:200],
        "token_fingerprint": _hashlib.sha256(token.encode()).hexdigest()[:12],
        "last_attempt_at": now,
    }
    if registered:
        diag_set["last_success_at"] = now
    try:
        await _raw_db.push_registrations.update_one(
            {"account_id": account_id, "platform": platform},
            {"$set": diag_set}, upsert=True,
        )
    except Exception:
        logging.exception("push registration diagnostics write failed")
    # HTTP stays 201 so old clients don't retry in a loop, but the body
    # tells the truth: `registered` is True ONLY when the relay accepted
    # the token. Clients MUST check it (not the HTTP status).
    return {
        "registered": registered,
        "status": "registered" if registered else result.status,
        "relay": {
            "status": result.status,
            "http_status": result.http_status,
            "error": result.error,
        },
    }


# ---------------------------------------------------------------------------
# Internal scheduler endpoint
# ---------------------------------------------------------------------------
# Called by the Emergent webhook-cron dispatcher on a schedule (configured
# post-deploy via /app/.emergent/crons.yml). Authenticated with the shared
# secret `WEBHOOK_CRON_SECRET` sent as `Authorization: Bearer <secret>`.
#
# The endpoint is ADDED TO the auth middleware's legacy allow-list so it
# bypasses JWT-scope enforcement. Internal auth is validated inside the
# handler before any work is done.
# ---------------------------------------------------------------------------
async def _run_scheduler_batch(now: datetime) -> None:
    """Execute the proactive evaluation for every home DUE in the current
    Europe/Rome cycle (00:15 / 12:15), batch after batch.

    Invariants:
      * Per-home atomic claim lock (`_psched.claim_home`) stays the
        idempotency primitive — overlapping fires never double-evaluate.
      * A home is evaluated at most once per cycle (cycle-start comparison
        in `select_due_homes`, robust to cron jitter).
      * Every home is attempted at most once per fire (`attempted` set):
        failing/locked homes are retried by the NEXT fire, never looped.
      * Load ceiling: batch_max_homes() * max_batches_per_run() homes/fire.
      * AI gates, daily cap, fingerprint dedup and notification gates are
        untouched (they live in the pipeline / push dispatcher).
    """
    cycle_id, _cycle_start = _psched.current_cycle(now)
    batch_cap = _psched.batch_max_homes()
    attempted: Set[str] = set()
    stats = {"evaluated": 0, "locked": 0, "failed": 0, "push_sent": 0, "batches": 0}
    run_started = now_utc()
    error: Optional[str] = None
    for _ in range(_psched.max_batches_per_run()):
        try:
            due = await _psched.select_due_homes(
                _raw_db, now=now, limit=batch_cap, exclude=attempted,
            )
        except Exception:
            logging.exception("scheduler batch: failed to select due homes")
            _psched.log_event(
                "scheduled_evaluation_background_error",
                home_id="*", reason="select_due_homes_failed",
            )
            error = "select_due_homes_failed"
            break
        due = [e for e in due if e.get("home_id") and e.get("account_id") and e["home_id"] not in attempted]
        if stats["batches"] == 0 or due:
            _psched.log_event(
                "scheduled_evaluation",
                home_id="*", reason=None,
                extras={"scheduled_count": len(due)},
            )
        if not due:
            break
        stats["batches"] += 1
        for entry in due:
            attempted.add(entry["home_id"])
            outcome, sent = await _evaluate_scheduled_home(
                home_id=entry["home_id"], account_id=entry["account_id"],
                now=now, cycle_id=cycle_id,
            )
            stats[outcome] += 1
            stats["push_sent"] += sent
    await _psched.record_scheduler_run(_raw_db, {
        "cycle_id": cycle_id,
        "fired_at": now,
        "started_at": run_started,
        "finished_at": now_utc(),
        "error": error,
        **stats,
    })


async def _evaluate_scheduled_home(
    *, home_id: str, account_id: str, now: datetime, cycle_id: str,
) -> Tuple[str, int]:
    """Claim → pipeline → push gate → mark complete → release for ONE home.

    Returns `(outcome, push_sent)` where outcome is "evaluated" | "locked" |
    "failed". Never raises (per-home isolation primitive)."""
    try:
        lock = await _psched.claim_home(_raw_db, home_id=home_id, now=now)
    except Exception:
        logging.exception("scheduler batch: claim_home crashed for %s", home_id)
        return "failed", 0
    if lock is None:
        # Another worker is already evaluating this home — the lock
        # IS the idempotency guard, so skipping here is correct.
        return "locked", 0
    # Re-check UNDER the lock: a concurrent fire may have completed this
    # home for the current cycle between our select and our claim.
    try:
        _, cycle_start = _psched.current_cycle(now)
        st = await _raw_db.intelligence_state.find_one(
            {"home_id": home_id}, {"_id": 0, "last_scheduled_eval_at": 1},
        ) or {}
        last = st.get("last_scheduled_eval_at")
        if isinstance(last, datetime):
            last = last if last.tzinfo else last.replace(tzinfo=timezone.utc)
            if last >= cycle_start:
                await _psched.release_home(_raw_db, lock=lock)
                return "locked", 0
    except Exception:
        logging.exception("scheduler batch: post-claim recheck failed for %s", home_id)
    outcome, sent = "failed", 0
    try:
        tok_h = _current_home_id.set(home_id)
        tok_a = _current_account_id.set(account_id)
        try:
            pipeline_out = await _evaluate_home_pipeline(
                home_id=home_id, account_id=account_id, actor="scheduler",
            )
        finally:
            _current_home_id.reset(tok_h)
            _current_account_id.reset(tok_a)

        new_count = len(pipeline_out.get("new_insights") or [])
        gate_reason = (pipeline_out.get("gate") or {}).get("reason")
        allowed = (pipeline_out.get("gate") or {}).get("allowed")
        ai_outcome = (pipeline_out.get("gate") or {}).get("ai_outcome")

        if allowed and ai_outcome == "ok":
            _psched.log_event("ai_called", home_id=home_id, account_id=account_id)
        elif allowed:
            _psched.log_event(
                "ai_called", home_id=home_id, account_id=account_id,
                outcome=ai_outcome,
            )
        elif gate_reason and gate_reason.startswith("no_ai_opportunity"):
            _psched.log_event(
                "no_ai_opportunity", home_id=home_id, account_id=account_id,
                reason=gate_reason,
            )
        elif gate_reason == "no_candidates":
            _psched.log_event("no_candidates", home_id=home_id, account_id=account_id)
        elif gate_reason == "no_change":
            _psched.log_event("fingerprint_unchanged", home_id=home_id, account_id=account_id)
        else:
            _psched.log_event(
                "ai_gated", home_id=home_id, account_id=account_id,
                reason=gate_reason or "unknown",
            )
        if not pipeline_out.get("gate", {}).get("allowed") and new_count == 0:
            _psched.log_event("deterministic_only", home_id=home_id, account_id=account_id)

        for ins in pipeline_out.get("new_insights") or []:
            _psched.log_event(
                "insight_created",
                home_id=home_id, account_id=account_id,
                insight_id=str(ins.get("id") or ""),
            )

        push_summary = await _dispatch_push_for_new_insights(
            home_id=home_id, account_id=account_id,
            new_insights=pipeline_out.get("new_insights") or [],
            now=now,
        )
        await _psched.mark_scheduled_eval_complete(
            _raw_db, home_id=home_id, now=now,
            outcome=f"new={new_count}/sent={push_summary['sent']}",
            cycle_id=cycle_id,
        )
        outcome, sent = "evaluated", int(push_summary.get("sent") or 0)
    except Exception as e:
        logging.exception("scheduler evaluation failed for home %s", home_id)
        try:
            _psched.log_event(
                "scheduled_evaluation_background_error",
                home_id=home_id, account_id=account_id,
                reason=str(e)[:200],
            )
        except Exception:
            pass
    finally:
        try:
            await _psched.release_home(_raw_db, lock=lock)
        except Exception:
            logging.exception("scheduler batch: release_home crashed for %s", home_id)
    return outcome, sent


async def _background_evaluate_due(now: datetime) -> None:
    """Top-level BackgroundTask dispatcher that *cannot* leak exceptions.

    Why this wrapper exists:
      * FastAPI's BackgroundTasks execute the coroutine via Starlette's
        task runner after the HTTP response is sent. If the coroutine
        raises, Starlette logs it but we want a stable, observable event
        in the scheduler audit log so operators notice. We therefore
        swallow EVERY exception here and translate it into a
        `scheduled_evaluation_background_error` observability event.
      * Prevents the dreaded "Future exception was never retrieved"
        warning class flagged in the brief, by making this function
        total (no raising path).
    """
    try:
        await _run_scheduler_batch(now)
    except Exception as e:
        logging.exception("scheduler background task crashed")
        try:
            _psched.log_event(
                "scheduled_evaluation_background_error",
                home_id="*", reason=f"top_level: {str(e)[:200]}",
            )
        except Exception:
            pass


def _require_cron_secret(request: Request) -> None:
    """Validate `Authorization: Bearer <WEBHOOK_CRON_SECRET>` (503 if the
    secret is not configured, 401 on mismatch)."""
    expected = (os.environ.get("WEBHOOK_CRON_SECRET") or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="webhook_cron_not_configured")
    auth_h = (request.headers.get("authorization") or "").strip()
    presented = auth_h.split(" ", 1)[1].strip() if auth_h.lower().startswith("bearer ") else ""
    if not _hmac.compare_digest(presented, expected):
        raise HTTPException(status_code=401, detail="invalid_webhook_secret")


@api_router.post("/internal/intelligence/evaluate-due")
async def internal_evaluate_due(request: Request, background_tasks: BackgroundTasks):
    """Scheduler-triggered proactive evaluation pass.

    Jun 2026 P0 CRON FIX — the Emergent scheduler enforces a short HTTP
    timeout and does NOT retry failed invocations. The old synchronous
    per-home loop could easily exceed that timeout under a cold weather
    cache or a slow AI call, leaving the batch in an unknown state. The
    handler now:

      1. Validates the shared secret FIRST — unauthorized callers never
         touch the DB and never schedule a background task.
      2. Validates kill-switches (scheduler / engine).
      3. Schedules the per-home batch as a FastAPI BackgroundTask,
         which Starlette runs AFTER the HTTP response has been written
         and the connection released.
      4. Returns a 202-equivalent 2xx `{status: "accepted"}` immediately.

    Preserved semantics (ALL still hold inside the background task):
        * Shared-secret auth (401 on mismatch).
        * Engine kill switch → 200 `{skipped: true, reason: ...}`.
        * Scheduler kill switch → 200 `{skipped: true, reason: ...}`.
        * Per-home atomic claim lock → still the primary idempotency
          primitive, so overlapping cron fires are safe.
    """
    # 1. Shared-secret check — happens BEFORE any background task is
    #    scheduled, so an unauthorized caller cannot pay the DB cost.
    _require_cron_secret(request)

    # 2. Kill switches — honoured here synchronously so the response
    #    body still reports `{skipped: true}` as before.
    if not _psched.is_scheduler_enabled():
        return {"skipped": True, "reason": "scheduler_disabled"}
    if not _ie.INTELLIGENCE_CONFIG.get("enabled", True):
        return {"skipped": True, "reason": "engine_disabled"}

    # 3. Hand off the long-running per-home batch to a BackgroundTask.
    #    Starlette will await this AFTER sending the response, so the
    #    Emergent scheduler sees a sub-second 2xx and the batch is NOT
    #    aborted by the scheduler's short HTTP timeout.
    now = now_utc()
    background_tasks.add_task(_background_evaluate_due, now)

    # 4. Semantically-correct ACK — NOT "completed", explicitly "accepted".
    return {
        "status": "accepted",
        "scheduled_at": now.isoformat(),
    }


@api_router.get("/internal/intelligence/status")
async def internal_intelligence_status(request: Request):
    """Read-only operational diagnostics for the proactive pipeline.

    Same shared-secret auth as the scheduler endpoint. Exposes ONLY
    booleans / counters / timestamps — never secrets, tokens or PII — so an
    operator can verify in production that (a) cron fires arrive, (b) homes
    are evaluated every cycle, (c) the push relay is configured and
    (d) device registrations succeed."""
    _require_cron_secret(request)
    now = now_utc()
    cycle_id, cycle_start = _psched.current_cycle(now)
    runs = [r async for r in _raw_db.scheduler_runs.find({}, {"_id": 0, "id": 0}).sort("fired_at", -1).limit(8)]
    for r in runs:
        for k in ("fired_at", "started_at", "finished_at"):
            if isinstance(r.get(k), datetime):
                r[k] = iso(r[k])
    eligible = len(await _psched.select_due_homes(_raw_db, now=now, limit=100000))
    evaluated_this_cycle = await _raw_db.intelligence_state.count_documents(
        {"last_scheduled_eval_at": {"$gte": cycle_start}}
    )
    reg = {
        x["_id"]: x["n"] async for x in _raw_db.push_registrations.aggregate(
            [{"$group": {"_id": "$last_status", "n": {"$sum": 1}}}]
        )
    }
    since = now - timedelta(days=7)
    notif = {
        f'{x["_id"]["s"]}:{x["_id"]["r"]}': x["n"] async for x in _raw_db.notification_events.aggregate([
            {"$match": {"created_at": {"$gte": since}}},
            {"$group": {"_id": {"s": "$status", "r": "$reason"}, "n": {"$sum": 1}}},
        ])
    }
    return {
        "now": iso(now),
        "scheduler_enabled": _psched.is_scheduler_enabled(),
        "engine_enabled": bool(_ie.INTELLIGENCE_CONFIG.get("enabled", True)),
        "push_relay_configured": _push._is_configured(),
        "timezone": "Europe/Rome",
        "current_cycle_id": cycle_id,
        "current_cycle_start_utc": iso(cycle_start),
        "homes_still_due_this_cycle": eligible,
        "homes_evaluated_this_cycle": evaluated_this_cycle,
        "recent_runs": runs,
        "push_registrations_by_status": reg,
        "notification_events_7d": notif,
    }



@api_router.get("/suggestions")
async def suggestions_list(state: str = "active", limit: int = 40):
    """Return persisted suggestions filtered by state.

    Does NOT run the engine. Callers that want fresh suggestions must
    POST /api/suggestions/refresh first.
    > freshness so the UI always surfaces the most relevant nudges first.
    Non-active states keep the simple recency sort — history readers
    don't need the ranking machinery.
    """
    if state not in ("active", "dismissed", "scheduled", "all"):
        raise HTTPException(status_code=400, detail="invalid_state")
    limit = max(1, min(int(limit), 200))
    query: Dict[str, Any] = {} if state == "all" else {"state": state}
    if state == "active":
        docs = await db.suggestions.find(query, {"_id": 0}).to_list(200)
        # B7 Consumer 1 — tie-breaker boost for the user's "most-lived-in room".
        # Reads only the ANSWERED value; absent / declined / cleared → no boost.
        most_used: Optional[str] = None
        try:
            home_id = _current_home_id.get() or "_default_"
            hc_row = await _raw_db.household_context.find_one(
                {"home_id": home_id, "field_key": "most_used_room_id", "state": "answered"},
                {"_id": 0, "value": 1},
            )
            if hc_row and isinstance(hc_row.get("value"), str):
                most_used = hc_row["value"]
        except Exception:
            most_used = None
        docs = _sort_suggestions_for_display(docs, most_used_room_id=most_used)[:limit]
    else:
        docs = await db.suggestions.find(query, {"_id": 0}).sort("last_shown_at", -1).to_list(limit)
    return {"suggestions": docs}


@api_router.post("/suggestions/{suggestion_id}/dismiss")
async def suggestions_dismiss(suggestion_id: str):
    """Dismiss a suggestion. The engine will not re-suggest the same key
    (+ optional room/appliance scope) until `dismiss_cooldown_days` has
    elapsed."""
    doc = await db.suggestions.find_one({"id": suggestion_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="suggestion_not_found")
    if doc.get("state") == "scheduled":
        raise HTTPException(status_code=400, detail="already_scheduled")
    now = now_utc()
    await db.suggestions.update_one(
        {"id": suggestion_id},
        {"$set": {"state": "dismissed", "dismissed_at": now}},
    )
    return {"ok": True, "id": suggestion_id, "state": "dismissed"}


@api_router.post("/suggestions/{suggestion_id}/schedule")
async def suggestions_schedule(suggestion_id: str, payload: Optional[SuggestionScheduleRequest] = None):
    """Convert a Smart Suggestion into a real Task.

    BLOCCO E · June 2026 — Atomicity contract:
      1. Suggestion → Task creation is a two-step DB write. We enforce
         at-most-once semantics by ATOMICALLY claiming the Suggestion
         (active → scheduled) BEFORE inserting the Task. The claim is a
         `find_one_and_update` with a `state=="active"` filter so a
         concurrent second request (double-tap / retry) provably sees
         "no active suggestion to claim" and falls through the
         idempotency path — never creating a duplicate Task.
      2. If the Task insert then fails for any reason, we ROLL BACK the
         Suggestion to its previous state so the user can retry. No
         intermediate state is ever observable to the client where the
         Suggestion is scheduled without a matching Task.

    Explicit user action only — the engine NEVER calls this endpoint.

    Idempotency contract (unchanged from BLOCCO E spec):
      - already-`scheduled` Suggestion → return the pre-linked Task,
        `created=False`. Never create a second Task for the same
        Suggestion, no matter how many times the client retries.
      - Task already tracks this activity (matching key/room/appliance)
        → link Suggestion to it, return that Task, `created=False`.
      - `dismissed` Suggestion → 400 (must be reactivated by the engine
        cooldown before it can be scheduled).

    task_type / impact contract:
      - Always EXPLICIT. Preferred order: user override > suggestion's
        `suggested_task_type` (declared by the rule at generation time)
        > semantic fail-fast default. We do NOT derive from `category`.
    """
    payload = payload or SuggestionScheduleRequest()
    doc = await db.suggestions.find_one({"id": suggestion_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="suggestion_not_found")
    if doc.get("state") == "dismissed":
        raise HTTPException(status_code=400, detail="suggestion_dismissed")
    # BLOCCO F: `schedulable=False` blocks conversion. Ephemeral suggestions
    # (air-out, AQI stay-indoors) live and die as UI nudges — they must
    # never enter the Task lifecycle. Legacy docs without the field are
    # treated as schedulable=True for backward compatibility.
    if doc.get("schedulable") is False:
        raise HTTPException(status_code=400, detail="suggestion_not_schedulable")

    # ── Idempotency short-circuit #1: already-scheduled → return linked Task. ──
    if doc.get("state") == "scheduled" and doc.get("scheduled_task_id"):
        existing = await db.tasks.find_one({"id": doc["scheduled_task_id"]}, {"_id": 0})
        if existing:
            return {"task": serialize_task(existing), "suggestion": doc, "created": False}
        # Linked task missing (extremely rare, e.g. manual DB cleanup):
        # fall through so we create a fresh Task and re-link. The atomic
        # claim below will succeed because we'll match on state=scheduled
        # with the *stale* scheduled_task_id and swap it.

    # Task-side semantic dedup: is the user already tracking an equivalent
    # activity? We namespace the Task key so a "suggestion.cat_litter_scoop"
    # is distinguishable from a hand-crafted preset with the same slug.
    task_key = f"suggestion.{doc['key']}"
    room_id = doc.get("room_id")
    appliance_id = doc.get("appliance_id")
    dedup_query: Dict[str, Any] = {"key": task_key}
    if room_id:
        dedup_query["room_id"] = room_id
    if appliance_id:
        dedup_query["appliance_id"] = appliance_id
    existing_task = await db.tasks.find_one(dedup_query, {"_id": 0})
    if existing_task:
        # Conditional link: only transition the Suggestion if it's still
        # active (not concurrently dismissed). If the claim fails we
        # simply return the existing Task without touching the Suggestion.
        claimed = await db.suggestions.find_one_and_update(
            {"id": suggestion_id, "state": "active"},
            # Statistics V2 (Nov 2026): also persist `scheduled_at` on the
            # link-to-existing-task path. Still idempotent: filter matches
            # ONLY on state=="active", so a repeated call cannot re-stamp.
            {"$set": {"state": "scheduled", "scheduled_task_id": existing_task["id"],
                      "scheduled_at": now_utc()}},
            return_document=ReturnDocument.AFTER,
            projection={"_id": 0},
        )
        return {
            "task": serialize_task(existing_task),
            "suggestion": claimed or {**doc, "state": "scheduled", "scheduled_task_id": existing_task["id"]},
            "created": False,
        }

    # ── Resolve recurrence: user > suggestion hint > weekly default. ──
    rec_dict: Dict[str, Any]
    if payload.recurrence:
        rec_dict = payload.recurrence.model_dump()
    elif doc.get("scheduling_hint"):
        rec_dict = dict(doc["scheduling_hint"])
    else:
        rec_dict = {"frequency": "weekly", "interval": 1}
    rec = RecurrenceRule(**rec_dict)

    # ── Task type / impact: explicit user override > per-rule declaration. ──
    tt = payload.task_type or doc.get("suggested_task_type") or "routine"
    if tt not in ("maintenance", "routine", "inspection"):
        raise HTTPException(status_code=400, detail="invalid_task_type")
    imp = payload.impact or doc.get("suggested_impact") or "optional"
    if imp not in ("core", "optional"):
        raise HTTPException(status_code=400, detail="invalid_impact")

    duration = payload.estimated_duration_min or 15
    today = _schedule_anchor()
    first_due = today + timedelta(days=initial_next_due_offset(rec_dict))

    task = Task(
        key=task_key,
        name=doc.get("title") or doc.get("key"),
        room_id=room_id,
        appliance_id=appliance_id,
        category="maintenance" if tt == "maintenance" else "cleaning",
        icon=doc.get("icon") or "sparkles-outline",
        frequency_label=f"{rec_dict['frequency']} x{rec_dict['interval']}",
        recurrence=rec,
        estimated_duration_min=duration,
        difficulty="easy",
        next_due=first_due,
        auto_generated=False,   # user-scheduled from a Suggestion
        task_type=tt,
        impact=imp,
    )

    # ── STEP 1 (atomic claim): active → scheduled with pre-generated task.id ──
    # This is the concurrency guard. Only one caller can win the claim; every
    # subsequent double-tap sees state != "active" and takes the idempotent
    # path above on re-entry.
    prev_state = doc.get("state")
    prev_scheduled_task_id = doc.get("scheduled_task_id")
    claimed = await db.suggestions.find_one_and_update(
        {"id": suggestion_id, "state": "active"},
        # Statistics V2 (Nov 2026): persist the active→scheduled timestamp
        # exactly ONCE, atomically with the claim. Idempotent by construction:
        # subsequent re-entries match on `state != "active"` and never
        # reach this branch, so `scheduled_at` is never overwritten.
        {"$set": {"state": "scheduled", "scheduled_task_id": task.id,
                  "scheduled_at": now_utc()}},
        return_document=ReturnDocument.AFTER,
        projection={"_id": 0},
    )
    if not claimed:
        # We lost the race — someone else already scheduled this suggestion.
        # Re-read and return the linked Task (idempotent success, created=False).
        fresh = await db.suggestions.find_one({"id": suggestion_id}, {"_id": 0})
        if fresh and fresh.get("state") == "scheduled" and fresh.get("scheduled_task_id"):
            linked = await db.tasks.find_one({"id": fresh["scheduled_task_id"]}, {"_id": 0})
            if linked:
                return {"task": serialize_task(linked), "suggestion": fresh, "created": False}
        # Fell through (dismissed concurrently, or missing linked task): error out.
        raise HTTPException(status_code=409, detail="suggestion_state_conflict")

    # ── STEP 2 (task insert): if this fails we MUST revert the suggestion. ──
    try:
        await db.tasks.insert_one(task.model_dump())
    except Exception:
        # Roll back the claim so the user can retry. We restore the previous
        # state ("active") and scheduled_task_id (usually None) exactly as
        # they were before the failed attempt.
        await db.suggestions.update_one(
            {"id": suggestion_id},
            {"$set": {
                "state": prev_state or "active",
                "scheduled_task_id": prev_scheduled_task_id,
            }},
        )
        raise HTTPException(status_code=500, detail="task_creation_failed")

    return {"task": serialize_task(task.model_dump()), "suggestion": claimed, "created": True}


@api_router.get("/suggestions/_debug/rules")
async def suggestions_debug_rules():
    """Introspection helper: list the registered rule functions.

    Read-only, no side effects. Useful for tests that want to assert the
    engine's registered rule count without triggering a DB write.

    BLOCCO B FIX #D (June 2026) — Production hardening:
    Gated behind the `HOMETPM_DEBUG_ENABLED` env var. In Live/production
    deployments this variable is unset and the endpoint returns 404,
    identical to a nonexistent route. Auth is still enforced by the
    router-level middleware regardless.
    """
    if os.getenv("HOMETPM_DEBUG_ENABLED") != "1":
        raise HTTPException(status_code=404, detail="not_found")
    return {"count": suggestions_rule_count(), "rules": suggestions_rule_keys()}


# ============================================================================
# END · SMART SUGGESTIONS
# ──────────────────────────────────────────────────────────────────────────
# Statistics V2 — Learning signals (Nov 2026).
#
# Returns period-based counters for the "What HomeTPM has learned about
# your home" block + an upcoming snapshot for warranty-near-expiry.
#
# Every counter exposes {count, exact} and, when a counter is not
# recoverable from persisted timestamps, an `unavailable_reason`.
# Nothing is approximated silently.
#
# Scoping: strictly on `_current_home_id`. Fail-closed via the standard
# middleware (Nov 2026 security fix). No cross-tenant reads.
# ──────────────────────────────────────────────────────────────────────────
_PERIOD_DAYS: Dict[str, int] = {"7d": 7, "30d": 30, "1y": 365}


@api_router.get("/insights/learning")
async def insights_learning(period: str = "30d"):
    home_id = _current_home_id.get() if _current_home_id else None
    if not home_id:
        raise HTTPException(status_code=403, detail="home scope required")
    if period not in _PERIOD_DAYS:
        raise HTTPException(status_code=400, detail="invalid_period")

    now = now_utc()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    # [from, to) — half-open UTC interval, no off-by-one on day boundaries.
    to_dt = today_start + timedelta(days=1)
    from_dt = to_dt - timedelta(days=_PERIOD_DAYS[period])

    # ── 1. knowledge_answered — household_context with last_answered_at ∈ [from, to) ──
    # household_context is NOT in SCOPED_COLLECTIONS → we MUST filter home_id
    # explicitly or we would read cross-tenant. Same for home_insights below.
    knowledge_answered = await db.household_context.count_documents({
        "home_id": home_id,
        "state": "answered",
        "last_answered_at": {"$gte": from_dt, "$lt": to_dt},
    })

    # ── 2. insights_answered — home_insights.state=answered, answered_at ∈ period ──
    insights_answered = await db.home_insights.count_documents({
        "home_id": home_id,
        "state": "answered",
        "answered_at": {"$gte": from_dt, "$lt": to_dt},
    })

    # ── 3. insights_dismissed — home_insights.state=dismissed, dismissed_at ∈ period ──
    insights_dismissed = await db.home_insights.count_documents({
        "home_id": home_id,
        "state": "dismissed",
        "dismissed_at": {"$gte": from_dt, "$lt": to_dt},
    })

    # ── 4. suggestions_scheduled — scheduled_at ∈ period (primary) + a
    #       verified fallback via tasks.created_at for legacy rows that
    #       pre-date the scheduled_at persistence. Fallback is counted
    #       ONLY if `scheduled_at` is missing AND `scheduled_task_id`
    #       exists AND the linked task is a real scoped doc — this way
    #       we never double-count a suggestion that already has
    #       scheduled_at in-period.
    suggestions_scheduled_native = await db.suggestions.count_documents({
        "state": "scheduled",
        "scheduled_at": {"$gte": from_dt, "$lt": to_dt},
    })
    # Fallback: suggestions scheduled before we persisted `scheduled_at`.
    legacy_rows = await db.suggestions.find(
        {"state": "scheduled", "scheduled_at": None, "scheduled_task_id": {"$ne": None}},
        {"_id": 0, "scheduled_task_id": 1},
    ).to_list(2000)
    legacy_fallback = 0
    if legacy_rows:
        task_ids = [r["scheduled_task_id"] for r in legacy_rows if r.get("scheduled_task_id")]
        if task_ids:
            legacy_fallback = await db.tasks.count_documents({
                "id": {"$in": task_ids},
                "created_at": {"$gte": from_dt, "$lt": to_dt},
            })
    suggestions_scheduled = suggestions_scheduled_native + legacy_fallback

    # ── 5. appliances_enriched — last_enriched_at ∈ period ──
    # Legacy appliances (pre-Nov-2026) have `last_enriched_at = null` and
    # are intentionally NOT retro-dated. The counter reports zero for
    # those: it's an exact count of enrichment events we have proof of.
    appliances_enriched = await db.appliances.count_documents({
        "last_enriched_at": {"$gte": from_dt, "$lt": to_dt},
    })

    # ── 6. warranty_upcoming_60d — snapshot, period-independent ──
    warranty_window = today_start + timedelta(days=60)
    warranty_upcoming_60d = await db.appliances.count_documents({
        "warranty_expiry": {"$gte": today_start, "$lt": warranty_window},
    })

    return {
        "period": period,
        "from": from_dt.isoformat(),
        "to": to_dt.isoformat(),
        "learning": {
            "knowledge_answered":    {"count": int(knowledge_answered),  "exact": True},
            "insights_answered":     {"count": int(insights_answered),   "exact": True},
            "insights_dismissed":    {"count": int(insights_dismissed),  "exact": True},
            "suggestions_scheduled": {
                "count": int(suggestions_scheduled),
                "exact": True,
                "method": "scheduled_at_plus_legacy_task_created_at_fallback" if legacy_fallback > 0 else "scheduled_at",
            },
            "appliances_enriched": {
                "count": int(appliances_enriched),
                "exact": True,
                "note": "legacy appliances without last_enriched_at are intentionally not back-dated",
            },
        },
        "upcoming": {
            "warranty_upcoming_60d": {
                "count": int(warranty_upcoming_60d),
                "exact": True,
                "scope": "snapshot_not_period",
                "window_days": 60,
            },
        },
    }


@api_router.get("/insights/timeseries")
async def insights_timeseries(period: str = "30d"):
    """Return day-by-day (or week-by-week for `1y`) aggregated stats.

    Query: period=7d | 30d | 1y

    Response shape:
    {
      "period": "30d",
      "buckets": [{"date": iso, "completions": N, "minutes": M}, ...],
      "streak_current": N,
      "streak_best_30d": N,
      "top_rooms": [{room_id, name, completions}, ...],
      "attention_rooms": [{room_id, name, overdue}, ...],
      "totals": {completions, minutes, active_days},
    }
    """
    period = (period or "30d").lower()
    if period == "7d":
        days = 7
        bucket_size_days = 1
    elif period == "1y":
        days = 365
        bucket_size_days = 7  # weekly buckets for the year view
    else:
        period = "30d"
        days = 30
        bucket_size_days = 1

    now = now_utc()
    start = (now - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)

    completions = await db.completions.find(
        {"completed_at": {"$gte": start}}, {"_id": 0}
    ).sort("completed_at", 1).to_list(5000)

    # Build empty bucket skeleton so gaps in activity still show as zeros.
    # We create exactly ceil(days / bucket_size_days) buckets.
    buckets_by_start: Dict[datetime, Dict[str, Any]] = {}
    total_buckets = (days + bucket_size_days - 1) // bucket_size_days
    for i in range(total_buckets):
        b_start = start + timedelta(days=i * bucket_size_days)
        buckets_by_start[b_start] = {"date": iso(b_start), "completions": 0, "minutes": 0}

    def bucket_start_for(dt: datetime) -> datetime:
        elapsed = (dt - start).days
        idx = elapsed // bucket_size_days
        return start + timedelta(days=idx * bucket_size_days)

    total_min = 0
    active_days: set = set()
    per_room: Dict[str, int] = {}
    tasks_by_id: Dict[str, Dict[str, Any]] = {}
    for t in await db.tasks.find({}, {"_id": 0}).to_list(3000):
        tasks_by_id[t["id"]] = t

    for c in completions:
        dt = parse_dt(c.get("completed_at")) or now
        b_start = bucket_start_for(dt)
        b = buckets_by_start.get(b_start)
        if b is not None:
            b["completions"] += 1
            m = int(c.get("time_spent_min") or 0)
            b["minutes"] += m
            total_min += m
        active_days.add(dt.date())
        task = tasks_by_id.get(c.get("task_id") or "")
        if task and task.get("room_id"):
            per_room[task["room_id"]] = per_room.get(task["room_id"], 0) + 1

    # Streak — consecutive days with ≥1 completion, ending today or yesterday.
    day_set = active_days
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    cur = today_start.date()
    if cur not in day_set:
        cur = cur - timedelta(days=1)
    streak = 0
    while cur in day_set:
        streak += 1
        cur -= timedelta(days=1)

    # Best 30d streak (used regardless of period)
    best_streak = 0
    if day_set:
        sorted_days = sorted(day_set)
        run = 1
        for i in range(1, len(sorted_days)):
            if (sorted_days[i] - sorted_days[i - 1]).days == 1:
                run += 1
                best_streak = max(best_streak, run)
            else:
                best_streak = max(best_streak, run)
                run = 1
        best_streak = max(best_streak, run)

    # Top / attention rooms
    all_rooms = await db.rooms.find({}, {"_id": 0}).to_list(200)
    room_name_by_id = {r["id"]: r["name"] for r in all_rooms}
    room_key_by_id = {r["id"]: r.get("key") for r in all_rooms}
    top_rooms = sorted(
        [
            {
                "room_id": rid,
                "name": room_name_by_id.get(rid, "Room"),
                "key": room_key_by_id.get(rid),
                "completions": n,
            }
            for rid, n in per_room.items()
        ],
        key=lambda x: x["completions"],
        reverse=True,
    )[:5]

    # Attention rooms = rooms with the most overdue tasks
    overdue_per_room: Dict[str, int] = {}
    for t in tasks_by_id.values():
        nd = parse_dt(t.get("next_due"))
        if nd and nd < today_start and t.get("room_id"):
            overdue_per_room[t["room_id"]] = overdue_per_room.get(t["room_id"], 0) + 1
    attention_rooms = sorted(
        [
            {
                "room_id": rid,
                "name": room_name_by_id.get(rid, "Room"),
                "key": room_key_by_id.get(rid),
                "overdue": n,
            }
            for rid, n in overdue_per_room.items()
        ],
        key=lambda x: x["overdue"],
        reverse=True,
    )[:5]

    return {
        "period": period,
        "bucket_size_days": bucket_size_days,
        "buckets": list(buckets_by_start.values()),
        "streak_current": streak,
        "streak_best": best_streak,
        "top_rooms": top_rooms,
        "attention_rooms": attention_rooms,
        "totals": {
            "completions": len(completions),
            "minutes": total_min,
            "active_days": len(active_days),
        },
    }


# =====================================================================
# Block 8 — HomeTPM AI Assistant (June 2026)
#
# Adds a real-time weather layer (Open-Meteo) + a Claude-powered advisor
# that ties together weather, tasks, appliances and preferences to give
# the user proactive daily tips and a full ChatGPT-style chat.
# =====================================================================

# --------- Subscription (HomeTPM Premium) — Block 9 (August 2026) ---------
#
# Multi-tier subscription architecture backed by RevenueCat.
#
# Design goals:
#   • RevenueCat is the SINGLE SOURCE OF TRUTH for subscription status.
#   • Extensible: adding "family", "business", "lifetime" tiers = 2 dict edits,
#     no schema migration, no client rewrite.
#   • Backward-compatible: existing `require_premium(feature)` calls keep working.
#   • Dev-only override (HOMEFLOW_ENV=development) so the preview and Expo Go
#     builds — which cannot run the RevenueCat native SDK — can still exercise
#     the paid flow end-to-end.
#
# Data model:
#   subscriptions: singleton document for the single-user MVP. When we add
#     multi-user (Apple Sign-In / Google Sign-In), the same schema receives
#     one document per app_user_id.
#   rc_events: audit log of RevenueCat webhook deliveries, deduplicated by
#     event_id (unique index).

SUB_ID = "singleton"

# Tier hierarchy — LOW numbers = FREE, higher = more entitlements.
# Add new tiers here to unlock them across the whole app.
TIER_HIERARCHY: Dict[str, int] = {
    "free": 0,
    "premium": 1,
    "lifetime": 1,   # same access as premium but never expires
    "family": 2,     # future — includes premium + shared household
    "business": 3,   # future — team/property manager
}

# RevenueCat entitlement identifier → HomeTPM tier.
# The dashboard is now configured with "HomeTPM Pro" (post-rebrand). We keep
# the legacy "HomeFlow Pro" mapping so any pre-existing customer purchases
# tied to that identifier still resolve to Premium, and we accept the
# lowercase alias "premium" as the future-standard identifier.
ENTITLEMENT_TO_TIER: Dict[str, str] = {
    "HomeTPM Pro": "premium",     # ← current dashboard identifier
    "HomeFlow Pro": "premium",    # legacy pre-rebrand purchases
    "premium": "premium",         # alias for future standardisation
    # "HomeTPM Family":  "family",
    # "HomeTPM Business":"business",
    # "HomeTPM Lifetime":"lifetime",
}

# Feature access matrix. Every gated feature lists the MINIMUM tier that
# unlocks it. Never hard-code "premium" in the guards — always go via this map
# so bumping a feature to a higher tier is a one-liner.
FEATURE_MIN_TIER: Dict[str, str] = {
    "ai_chat":   "free",  # Nov 2026 · 1.1 policy: Chat is Free with 10/month; Premium 300/month (internal ceiling)
    "ai_advice": "premium",
    # "ai_vision":  "premium",
    # "family_sync":"family",
    # "team_dash":  "business",
}


def _tier_rank(t: Optional[str]) -> int:
    return TIER_HIERARCHY.get((t or "free").lower(), 0)


def _entitlements_to_tier(entitlement_ids: List[str]) -> str:
    """Given a list of active RC entitlement identifiers, return the highest
    HomeTPM tier they map to. Falls back to 'free' when nothing matches."""
    best = "free"
    for e in entitlement_ids or []:
        mapped = ENTITLEMENT_TO_TIER.get(e.strip())
        if mapped and _tier_rank(mapped) > _tier_rank(best):
            best = mapped
    return best


async def get_subscription() -> Dict[str, Any]:
    """Return the singleton subscription doc, creating a free-tier one if
    missing. Kept singleton for the current single-user MVP."""
    doc = await db.subscriptions.find_one({"id": SUB_ID}, {"_id": 0})
    if not doc:
        doc = {
            "id": SUB_ID,
            "tier": "free",
            "plan": "free",              # legacy alias, kept for old clients
            "entitlement_ids": [],
            "platform": None,             # 'ios' | 'android' | 'manual' | 'dev'
            "store": None,                # 'app_store' | 'play_store' | 'manual'
            "environment": None,          # 'sandbox' | 'production' | 'dev'
            "product_id": None,
            "started_at": None,
            "expires_at": None,
            "transaction_id": None,
            "will_renew": False,
            "source": "default",          # 'revenuecat' | 'dev' | 'default'
            "app_user_id": None,          # device UUID from client (RC App User ID)
            "updated_at": now_utc(),
        }
        await db.subscriptions.insert_one(doc)
    return doc


def is_active_premium(sub: Dict[str, Any]) -> bool:
    """Legacy helper — returns True iff the current tier grants premium-level access."""
    if not sub:
        return False
    tier = sub.get("tier") or sub.get("plan") or "free"
    if _tier_rank(tier) < _tier_rank("premium"):
        return False
    # Lifetime tier is granted forever, everything else respects expires_at.
    if (tier or "").lower() == "lifetime":
        return True
    exp = parse_dt(sub.get("expires_at"))
    return True if exp is None else exp > now_utc()


def _effective_tier(sub: Dict[str, Any]) -> str:
    """Return the tier the user is currently entitled to (respects expiry)."""
    if not sub:
        return "free"
    tier = (sub.get("tier") or sub.get("plan") or "free").lower()
    if tier == "free":
        return "free"
    if tier == "lifetime":
        return "lifetime"
    exp = parse_dt(sub.get("expires_at"))
    if exp is not None and exp <= now_utc():
        return "free"
    return tier if tier in TIER_HIERARCHY else "free"


def _sub_view(sub: Dict[str, Any]) -> Dict[str, Any]:
    """Response shape returned by /subscription/status."""
    tier = _effective_tier(sub)
    active = tier != "free"
    features = {feat: (_tier_rank(tier) >= _tier_rank(min_tier)) for feat, min_tier in FEATURE_MIN_TIER.items()}
    return {
        "tier": tier,
        "plan": "premium" if active else "free",   # legacy alias
        "is_premium": active,                       # legacy alias
        "platform": sub.get("platform"),
        "store": sub.get("store"),
        "environment": sub.get("environment"),
        "product_id": sub.get("product_id"),
        # `auto_renew_product_id` differs from `product_id` when the user
        # has SCHEDULED a plan change (e.g. annual → monthly at renewal).
        # Apple exposes this via CustomerInfo.subscriptions.<pid>.autoRenewProductId
        # or via the App Store server notification. When None (or equal to
        # product_id) the current plan simply renews as-is.
        "auto_renew_product_id": sub.get("auto_renew_product_id"),
        "started_at": iso(parse_dt(sub.get("started_at"))) if sub.get("started_at") else None,
        "expires_at": iso(parse_dt(sub.get("expires_at"))) if sub.get("expires_at") else None,
        "will_renew": bool(sub.get("will_renew", False)),
        "source": sub.get("source", "default"),
        "app_user_id": sub.get("app_user_id"),
        "features": features,
        # Publish these tables so the client can render the paywall
        # comparison dynamically without hard-coding a copy.
        "tier_hierarchy": TIER_HIERARCHY,
        "feature_matrix": FEATURE_MIN_TIER,
    }


async def require_tier(min_tier: str = "premium", *, feature: Optional[str] = None) -> None:
    """Raise 402 payment_required if the current tier is below `min_tier`.
    Prefer passing `feature` so the guard reads from FEATURE_MIN_TIER — this
    means bumping a feature to a higher tier is a single-line change."""
    if feature and feature in FEATURE_MIN_TIER:
        min_tier = FEATURE_MIN_TIER[feature]
    sub = await get_subscription()
    current = _effective_tier(sub)
    if _tier_rank(current) < _tier_rank(min_tier):
        raise HTTPException(status_code=402, detail={
            "error": "insufficient_tier",
            "current_tier": current,
            "required_tier": min_tier,
            "feature": feature,
        })


async def require_premium(feature: str) -> None:
    """Backward-compat shim that delegates to require_tier via FEATURE_MIN_TIER."""
    await require_tier(feature=feature)


@api_router.get("/subscription/status")
async def subscription_status():
    return _sub_view(await get_subscription())


@api_router.post("/subscription/dev-toggle")
async def subscription_dev_toggle(
    request: Request,
    payload: Dict[str, Any] = Body(default={}),
):
    """Dev-only tier toggle (iter 53 · SEC-002 hardening).

    Prior to iter 53 this endpoint was reachable by any authenticated user
    when the container did NOT explicitly set `HOMEFLOW_ENV=production`
    (the default was `development`, i.e. fail-open). A single missing
    environment variable in a production deploy would let every logged-in
    user grant themselves Premium at will.

    Hardened flow:
      1. `IS_DEV_ENV` is fail-closed (see top of file) — unknown/missing
         env → treated as production.
      2. Endpoint is refused unless `HOMEFLOW_ENV == "development"`.
      3. Even in dev, the caller must be an authenticated admin on their
         home membership. This makes accidental production exposure
         (e.g. env leak in staging) impossible to exploit for a random
         signed-in user.
    """
    # Layer 1: env-gated fail-closed.
    if not IS_DEV_ENV:
        raise HTTPException(status_code=403, detail="dev_toggle_disabled_in_production")
    # Layer 2: require valid session + home membership + admin role.
    from auth_module import require_home_scope as _rhs
    scope = await _rhs(request)
    if (scope.get("role") or "").lower() != "admin":
        raise HTTPException(status_code=403, detail="admin_only")

    # Multi-tier form takes precedence when provided.
    requested_tier = str(payload.get("tier") or "").strip().lower()
    if requested_tier:
        if requested_tier not in TIER_HIERARCHY:
            raise HTTPException(status_code=400, detail=f"unknown_tier:{requested_tier}")
    else:
        # Legacy boolean: True → premium, False → free.
        requested_tier = "premium" if bool(payload.get("premium", False)) else "free"

    now = now_utc()
    update: Dict[str, Any] = {"updated_at": now, "source": "dev"}
    if requested_tier != "free":
        expires: Optional[datetime] = None if requested_tier == "lifetime" else now + timedelta(days=365)
        update.update({
            "tier": requested_tier,
            "plan": "premium",             # legacy alias for any old clients
            "entitlement_ids": [requested_tier if requested_tier != "lifetime" else "premium"],
            "platform": "dev",
            "store": "manual",
            "environment": "dev",
            "started_at": now,
            "expires_at": expires,
            "will_renew": False,
            "product_id": f"dev-{requested_tier}",
            "transaction_id": f"dev-{uuid.uuid4()}",
        })
    else:
        update.update({
            "tier": "free",
            "plan": "free",
            "entitlement_ids": [],
            "platform": None,
            "store": None,
            "environment": None,
            "started_at": None,
            "expires_at": None,
            "product_id": None,
            "transaction_id": None,
            "will_renew": False,
        })
    await db.subscriptions.update_one({"id": SUB_ID}, {"$set": update}, upsert=True)
    return _sub_view(await get_subscription())


# In-App Purchase verification stubs — wired at publish time.
@api_router.post("/subscription/verify-ios")
async def subscription_verify_ios(payload: Dict[str, Any] = Body(...)):
    """Placeholder for App Store receipt validation.
    Real implementation validates receipt against Apple's verifyReceipt endpoint,
    parses the latest_receipt_info, extracts expires_date_ms.
    """
    raise HTTPException(status_code=501, detail="ios_iap_not_configured")


@api_router.post("/subscription/verify-android")
async def subscription_verify_android(payload: Dict[str, Any] = Body(...)):
    """Placeholder for Google Play receipt validation.
    Real implementation uses Google Play Developer API with a service account
    to verify purchaseToken + productId → expiryTimeMillis."""
    raise HTTPException(status_code=501, detail="android_iap_not_configured")


# =====================================================================
# RevenueCat webhook — Block 9.1 (October 2026)
#
# RevenueCat has already validated the Apple/Google transaction before
# calling us. This endpoint's job is to:
#   1. Authenticate the delivery (Authorization Bearer + optional HMAC).
#   2. Deduplicate by event.id (delivery is at-least-once).
#   3. Project the event into our `subscriptions` collection so the
#      require_tier() guards return correct answers even offline.
# =====================================================================

import hashlib as _hashlib
import hmac as _hmac


RC_WEBHOOK_AUTH = os.environ.get("REVENUECAT_WEBHOOK_AUTH", "").strip()
RC_WEBHOOK_HMAC = os.environ.get("REVENUECAT_WEBHOOK_HMAC_SECRET", "").strip()

# Event types considered "grant premium"; RevenueCat's set covers signup,
# renewal, un-cancel, subscription-change and one-off purchases.
RC_ACTIVE_EVENTS = {
    "INITIAL_PURCHASE", "RENEWAL", "UNCANCELLATION",
    "NON_RENEWING_PURCHASE", "SUBSCRIPTION_EXTENDED", "PRODUCT_CHANGE",
    "TRIAL_STARTED", "TRIAL_CONVERTED",
}
# "Revoke access" events. NB: CANCELLATION alone is auto-renew off, not expiry.
# REFUND / REFUND_REVERSED: Apple/Google refunded the transaction → strip access.
RC_INACTIVE_EVENTS = {"EXPIRATION", "REFUND", "REFUND_REVERSED"}


def _rc_verify_hmac(raw: bytes, header: str, secret: str) -> bool:
    """Verify the X-RevenueCat-Webhook-Signature header (t=<ts>,v1=<hex>)."""
    try:
        parts = dict(x.strip().split("=", 1) for x in header.split(","))
        ts = parts.get("t")
        supplied = parts.get("v1")
        if not ts or not supplied:
            return False
        if abs(time.time() - int(ts)) > 300:  # 5-minute window
            return False
        message = f"{ts}.".encode() + raw
        expected = _hmac.new(secret.encode(), message, _hashlib.sha256).hexdigest()
        return _hmac.compare_digest(expected, supplied)
    except Exception:
        return False


@api_router.post("/revenuecat/webhook")
async def revenuecat_webhook(request: Request):
    """Consume a RevenueCat webhook and project it into our subscription state."""
    # ---- 1. AuthN --------------------------------------------------------
    if RC_WEBHOOK_AUTH:
        got = (request.headers.get("Authorization") or "").strip()
        # Constant-time compare to avoid trivial timing side-channels.
        if not _hmac.compare_digest(got, RC_WEBHOOK_AUTH):
            raise HTTPException(status_code=401, detail="invalid_webhook_authorization")
    raw = await request.body()
    if RC_WEBHOOK_HMAC:
        sig = request.headers.get("X-RevenueCat-Webhook-Signature") or ""
        if not sig or not _rc_verify_hmac(raw, sig, RC_WEBHOOK_HMAC):
            raise HTTPException(status_code=401, detail="invalid_webhook_signature")

    try:
        payload = json.loads(raw.decode("utf-8") or "{}")
    except Exception:
        raise HTTPException(status_code=400, detail="invalid_json")

    event = payload.get("event") or {}
    event_id = str(event.get("id") or "").strip()
    if not event_id:
        raise HTTPException(status_code=400, detail="missing_event_id")

    # ---- 2. Dedup --------------------------------------------------------
    now = now_utc()
    try:
        await db.rc_events.insert_one({
            "event_id": event_id,
            "type": event.get("type"),
            "received_at": now,
            "payload": payload,
        })
    except Exception as exc:
        # Any duplicate-key error means we've already processed this event.
        if "duplicate" in str(exc).lower() or "E11000" in str(exc):
            return {"ok": True, "duplicate": True}
        # Best-effort: keep going even if the audit log fails.
        logging.warning("rc_events insert failed: %s", exc)

    # ---- 3. Project ------------------------------------------------------
    event_type = str(event.get("type") or "").upper()
    app_user_id = event.get("app_user_id") or event.get("original_app_user_id")
    entitlement_ids = list(event.get("entitlement_ids") or [])
    tier_from_ent = _entitlements_to_tier(entitlement_ids)
    product_id = event.get("product_id")
    store = event.get("store")
    environment = event.get("environment")
    expires_at_ms = event.get("expiration_at_ms")
    expires_at = (
        datetime.fromtimestamp(int(expires_at_ms) / 1000.0, tz=timezone.utc)
        if expires_at_ms else None
    )

    update: Dict[str, Any] = {
        "updated_at": now,
        "source": "revenuecat",
        "app_user_id": app_user_id,
        "entitlement_ids": entitlement_ids,
        "store": store,
        "environment": environment,
        "product_id": product_id,
        "expires_at": expires_at,
    }

    if event_type in RC_ACTIVE_EVENTS and tier_from_ent != "free":
        update.update({
            "tier": tier_from_ent,
            "plan": "premium",   # legacy alias
            "platform": "ios" if (store or "").lower() == "app_store" else (
                        "android" if (store or "").lower() == "play_store" else store),
            "started_at": now,
            "will_renew": True,
        })
        # No pending switch scheduled: renewal will use the same product.
        update["auto_renew_product_id"] = product_id
    elif event_type == "PRODUCT_CHANGE":
        # RC fires PRODUCT_CHANGE when the user schedules a downgrade
        # (e.g. annual → monthly at renewal). Apple keeps the current
        # product active until expires_at, then switches to `new_product_id`.
        new_pid = event.get("new_product_id") or event.get("new_product_identifier")
        if new_pid:
            update["auto_renew_product_id"] = new_pid
            update["will_renew"] = True  # user still wants to renew, just onto a different SKU
    elif event_type == "CANCELLATION":
        # Auto-renew disabled but access continues until expires_at.
        update["will_renew"] = False
        update["auto_renew_product_id"] = None
    elif event_type in RC_INACTIVE_EVENTS:
        update.update({
            "tier": "free",
            "plan": "free",
            "will_renew": False,
        })
    elif event_type in {"BILLING_ISSUE", "SUBSCRIPTION_PAUSED"}:
        update["will_renew"] = False
    # Any other event type: still store the audit trail (already done) but
    # don't mutate the subscription state.

    await db.subscriptions.update_one(
        {"id": SUB_ID}, {"$set": update}, upsert=True,
    )
    return {"ok": True, "type": event_type}


@api_router.on_event("startup")
async def _rc_events_index():
    """Ensure event-id uniqueness so duplicate webhook deliveries are safe."""
    try:
        await db.rc_events.create_index("event_id", unique=True, background=True)
    except Exception as exc:
        logging.warning("rc_events index bootstrap: %s", exc)


# =====================================================================
# Backend RevenueCat sync — Block 9.2 (June 2026)
# ---------------------------------------------------------------------
# The webhook (above) is the eventual source of truth but it can lag a
# few seconds behind an actual purchase, during which `require_premium()`
# would 403 the AI Assistant / Vision / other gated endpoints for a paid
# user. This endpoint is invoked by the client (fire-and-forget) right
# after a successful `purchasePackage()` / `restorePurchases()` to force
# an immediate reconciliation with RevenueCat's server, using a SERVER-
# ONLY Secret API Key (never exposed to the client).
# =====================================================================

import httpx as _httpx  # local alias so we don't collide with any earlier symbol

REVENUECAT_SECRET_KEY = os.environ.get("REVENUECAT_SECRET_KEY", "").strip()
REVENUECAT_PROJECT_ID = os.environ.get("REVENUECAT_PROJECT_ID", "").strip()
_RC_REST_BASE = "https://api.revenuecat.com/v2"

# In-memory cache: RevenueCat entitlement internal id (e.g. "entl9fb6d8df71")
# → lookup_key (e.g. "HomeTPM Pro"). The V2 "active_entitlements" endpoint
# returns only the internal id, but our tier map (`ENTITLEMENT_TO_TIER`) is
# keyed by lookup_key, so we need to translate. The mapping is static per
# project — we refresh it lazily / once per process, with a short TTL fallback
# in case the project's entitlements are edited on the RC dashboard.
_RC_ENT_ID_TO_LOOKUP: Dict[str, str] = {}
_RC_ENT_MAP_FETCHED_AT: Optional[datetime] = None
_RC_ENT_MAP_TTL_SEC: int = 3600  # 1h — well under a normal ops session


async def _rc_load_entitlement_map(force: bool = False) -> Dict[str, str]:
    """Return `{entitlement_id: lookup_key}` for the current RC project,
    caching the result in-process for `_RC_ENT_MAP_TTL_SEC` seconds. On
    network / auth errors we return whatever we have (possibly empty)
    without raising, so the caller can still fall back to the raw id.
    """
    global _RC_ENT_ID_TO_LOOKUP, _RC_ENT_MAP_FETCHED_AT
    if not REVENUECAT_SECRET_KEY or not REVENUECAT_PROJECT_ID:
        return _RC_ENT_ID_TO_LOOKUP
    now = now_utc()
    if (
        not force
        and _RC_ENT_MAP_FETCHED_AT is not None
        and (now - _RC_ENT_MAP_FETCHED_AT).total_seconds() < _RC_ENT_MAP_TTL_SEC
        and _RC_ENT_ID_TO_LOOKUP
    ):
        return _RC_ENT_ID_TO_LOOKUP
    url = f"{_RC_REST_BASE}/projects/{REVENUECAT_PROJECT_ID}/entitlements?limit=100"
    headers = {
        "Authorization": f"Bearer {REVENUECAT_SECRET_KEY}",
        "Accept": "application/json",
    }
    try:
        async with _httpx.AsyncClient(timeout=6.0) as client:
            r = await client.get(url, headers=headers)
        if r.status_code >= 400:
            logging.warning("rc entitlement-map HTTP %s", r.status_code)
            return _RC_ENT_ID_TO_LOOKUP
        items = (r.json() or {}).get("items") or []
        mapping: Dict[str, str] = {}
        for it in items:
            eid = (it.get("id") or "").strip()
            lk = (it.get("lookup_key") or "").strip()
            if eid and lk:
                mapping[eid] = lk
        if mapping:
            _RC_ENT_ID_TO_LOOKUP = mapping
            _RC_ENT_MAP_FETCHED_AT = now
    except _httpx.HTTPError as exc:
        logging.warning("rc entitlement-map network error: %s", exc)
    return _RC_ENT_ID_TO_LOOKUP


class RcSyncPayload(BaseModel):
    app_user_id: str


def _parse_rc_datetime(v: Any) -> Optional[datetime]:
    """RevenueCat REST returns ISO strings *or* epoch ms in different fields."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        try:
            return datetime.fromtimestamp(float(v) / 1000.0, tz=timezone.utc)
        except (OSError, ValueError):
            return None
    if isinstance(v, str):
        try:
            return datetime.fromisoformat(v.replace("Z", "+00:00"))
        except ValueError:
            return None
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    return None


@api_router.post("/subscription/rc-sync")
async def subscription_rc_sync(request: Request, payload: RcSyncPayload):
    """Force immediate reconciliation with RevenueCat's server.

    iter 53 · SEC-003 hardening:
      Prior to this fix, the server TRUSTED any `app_user_id` supplied by
      the client and applied the resulting entitlements to the caller's
      home subscription. This allowed an attacker who guessed a paying
      user's account UUID to inherit their Premium.

      The client is required (see `linkRevenueCatAccount` in
      `src/billing/revenuecat.ts`) to call `Purchases.logIn(accountId)`
      right after Apple Sign-In, which guarantees
      `rc.app_user_id == homeTpm.account.id` for every signed-in user.

      We now:
        1. Require an authenticated session (already enforced by the
           scope middleware — `/api/subscription/*` is not whitelisted).
        2. DERIVE the app_user_id server-side from the authenticated
           account. The client-supplied value is IGNORED for security;
           we only accept a MATCHING value (backward compat) — a
           mismatch is rejected as 403 so it surfaces early during
           dev but never silently escalates entitlements.

      Never exposes the Secret Key. Never trusts the client for the
      entitlement itself — we ONLY use the authenticated account UUID
      to look up the truth at RevenueCat.
    """
    # Layer 1: require authenticated session tied to a home membership.
    from auth_module import require_home_scope as _rhs
    scope = await _rhs(request)
    account_id = (scope.get("account_id") or "").strip()
    if not account_id:
        raise HTTPException(status_code=401, detail="unauthenticated")

    # Layer 2: DERIVE app_user_id from the authenticated account.
    # The client MAY still send its own value for observability; we reject
    # any mismatch so we never operate on someone else's RC identity.
    client_supplied = (payload.app_user_id or "").strip()
    if client_supplied and client_supplied != account_id:
        logging.warning(
            "rc-sync: rejecting mismatched app_user_id (client=%s, session=%s)",
            client_supplied, account_id,
        )
        raise HTTPException(status_code=403, detail="app_user_id_mismatch")
    app_user_id = account_id  # authoritative identity from JWT

    if not REVENUECAT_SECRET_KEY or not REVENUECAT_PROJECT_ID:
        raise HTTPException(status_code=503, detail="rc_sync_not_configured")

    # RC V2 endpoint: list active entitlements for a customer within a project.
    # Non-active entitlements are NOT returned so we don't need to filter by
    # expires_date ourselves — RC does the reconciliation server-side.
    url = (
        f"{_RC_REST_BASE}/projects/{REVENUECAT_PROJECT_ID}"
        f"/customers/{app_user_id}/active_entitlements"
    )
    headers = {
        "Authorization": f"Bearer {REVENUECAT_SECRET_KEY}",
        "Accept": "application/json",
    }
    try:
        async with _httpx.AsyncClient(timeout=6.0) as client:
            r = await client.get(url, headers=headers)
    except _httpx.HTTPError as exc:
        logging.warning("rc-sync network error for %s: %s", app_user_id, exc)
        raise HTTPException(status_code=502, detail="rc_upstream_unreachable")

    if r.status_code == 404:
        # RC has no record of this user — treat as free but do not error.
        return _sub_view(await get_subscription())
    if r.status_code >= 400:
        logging.warning("rc-sync got HTTP %s from RevenueCat", r.status_code)
        raise HTTPException(status_code=502, detail="rc_upstream_error")

    body = r.json() if r.content else {}
    # V2 response shape: { items: [ { entitlement_id, expires_at (ms), ... } ] }
    # `entitlement_id` is RC's INTERNAL id (e.g. "entl9fb6d8df71"). We need
    # the human-friendly `lookup_key` (e.g. "HomeTPM Pro") to look up the tier
    # in `ENTITLEMENT_TO_TIER`. Fetch (and cache) the id→lookup_key map for
    # the project so we can translate every id we see here.
    items = (body or {}).get("items") or []
    ent_map = await _rc_load_entitlement_map() if items else {}

    now = now_utc()
    best_tier = "free"
    best_expires: Optional[datetime] = None
    best_product: Optional[str] = None
    active_ids: List[str] = []
    for ent in items:
        raw_id = (
            ent.get("entitlement_id")
            or ent.get("lookup_key")
            or ent.get("id")
            or ""
        ).strip()
        if not raw_id:
            continue
        # Translate the internal id to its lookup_key when we can; keep the
        # raw id as a fallback so the mapping still works if the customer's
        # lookup_key happens to have been used verbatim.
        lookup_key = ent_map.get(raw_id, raw_id)
        expires = _parse_rc_datetime(ent.get("expires_at"))
        # A lifetime entitlement has expires_at == null → treat as active forever.
        if expires is not None and expires <= now:
            continue
        active_ids.append(lookup_key)
        t = _entitlements_to_tier([lookup_key])
        if TIER_HIERARCHY.get(t, 0) > TIER_HIERARCHY.get(best_tier, 0):
            best_tier = t
            best_expires = expires
            best_product = ent.get("product_identifier") or ent.get("product_id")

    update: Dict[str, Any] = {
        "updated_at": now,
        "source": "rc_sync",
        "app_user_id": app_user_id,
        "entitlement_ids": active_ids,
        "product_id": best_product,
        "expires_at": best_expires,
    }
    if best_tier != "free":
        update.update({
            "tier": best_tier,
            "plan": "premium",
            "platform": "ios",  # rc-sync is invoked from the mobile client
            "started_at": now,
            "will_renew": True,
        })
    else:
        # Only downgrade if the DB was previously in an rc-derived state.
        cur = await get_subscription()
        if cur.get("source") in {"rc_sync", "revenuecat"}:
            update.update({"tier": "free", "plan": "free", "will_renew": False})

    await db.subscriptions.update_one({"id": SUB_ID}, {"$set": update}, upsert=True)
    return _sub_view(await get_subscription())





@api_router.get("/weather/search")
async def weather_search(q: str, lang: str = "en"):
    """City search for the onboarding + settings location picker.
    Powered by Open-Meteo's free geocoding endpoint.
    """
    results = await search_city(q, lang=lang)
    return {"results": results}


@api_router.get("/weather")
async def weather_current(lat: Optional[float] = None, lon: Optional[float] = None, lang: str = "en"):
    """Return current weather + 5-day forecast + air-quality.

    If lat/lon are omitted, we fall back to whatever location the user chose
    at onboarding (stored in preferences.location).
    """
    if lat is None or lon is None:
        prefs = await get_prefs()
        loc = (prefs or {}).get("location") or {}
        lat = loc.get("lat")
        lon = loc.get("lon")
        if lat is None or lon is None:
            raise HTTPException(status_code=400, detail="no_location_configured")
    try:
        data = await fetch_weather(float(lat), float(lon), lang=lang)
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return data


async def _build_home_context() -> Dict[str, Any]:
    """Aggregate the pieces of state the AI Assistant needs on every call."""
    prefs = await get_prefs()
    now = now_utc()
    horizon = now + timedelta(days=7)

    rooms = await db.rooms.find({}, {"_id": 0}).to_list(200)
    appliances_docs = await db.appliances.find({}, {"_id": 0}).to_list(200)
    tasks = await db.tasks.find({}, {"_id": 0}).to_list(500)
    recent = await db.completions.find({}, {"_id": 0}).sort("completed_at", -1).limit(5).to_list(5)

    def _task_light(t: Dict[str, Any]) -> Dict[str, Any]:
        room_name = ""
        for r in rooms:
            if r.get("id") == t.get("room_id"):
                room_name = r.get("name", "")
                break
        return {
            "name": t.get("name"),
            "room": room_name,
            "next_due": t.get("next_due"),
            "category": t.get("category"),
            "difficulty": t.get("difficulty"),
        }

    overdue: List[Dict[str, Any]] = []
    upcoming: List[Dict[str, Any]] = []
    for t in tasks:
        nd = parse_dt(t.get("next_due"))
        if not nd:
            continue
        if nd < now:
            overdue.append(_task_light(t))
        elif nd <= horizon:
            upcoming.append(_task_light(t))
    overdue.sort(key=lambda x: x.get("next_due") or "")
    upcoming.sort(key=lambda x: x.get("next_due") or "")

    return {
        "prefs": {
            "house_profile": normalize_house_profile(prefs.get("house_profile", "balanced")),
            "daily_pace": prefs.get("daily_pace") or minutes_to_pace(prefs.get("daily_time_budget_min", 20)),
            "robot_type": prefs.get("robot_type", "none"),
            "location": prefs.get("location") or None,
            "household_size": prefs.get("household_size", 1),
            "pet_counts": prefs.get("pet_counts", {"cats": 0, "dogs": 0}),
        },
        "counts": {
            "rooms": len(rooms),
            "appliances": len(appliances_docs),
            "tasks": len(tasks),
            "overdue": len(overdue),
        },
        "overdue_tasks": overdue[:8],
        "upcoming_tasks": upcoming[:8],
        "appliances": [
            {
                "name": a.get("name"),
                "category": a.get("category_key"),
                "brand": a.get("brand"),
                "model": a.get("model"),
                "warranty_expiry": a.get("warranty_expiry"),
            }
            for a in appliances_docs[:20]
        ],
        "recent_completions": [
            {"task_name": (c.get("task_name") or c.get("name")), "completed_at": iso(parse_dt(c.get("completed_at")))}
            for c in recent
        ],
    }


def _weather_brief(w: Dict[str, Any]) -> str:
    """Compress the weather payload into a paragraph Claude can read cheaply."""
    cur = (w or {}).get("current") or {}
    air = (w or {}).get("air") or {}
    daily = (w or {}).get("daily") or []
    lines = [
        f"Now: {cur.get('temp')}°C (feels {cur.get('feels_like')}°C), "
        f"humidity {cur.get('humidity')}%, wind {cur.get('wind_kmh')} km/h, "
        f"{describe_code(cur.get('code'))}."
    ]
    if any(air.get(k) is not None for k in ("aqi_eu", "aqi_us", "pm2_5")):
        lines.append(
            f"Air: European AQI {air.get('aqi_eu')}, PM2.5 {air.get('pm2_5')}."
        )
    if daily:
        forecast = ", ".join(
            f"{d.get('date')}: {d.get('tmin')}–{d.get('tmax')}°C, "
            f"{describe_code(d.get('code'))}, precip {d.get('precip_mm')}mm"
            for d in daily[:5]
        )
        lines.append(f"Next days: {forecast}.")
    return " ".join(lines)


@api_router.get("/ai/daily-advice")
async def ai_daily_advice(request: Request, language: str = "en"):
    """Return today's cached advice (or generate + persist if missing).

    QUOTA SEMANTICS: cached reads are FREE (0 credits). Only a genuine
    generation (cache miss OR forced refresh) reserves a credit."""
    await require_premium("ai_advice")
    if not EMERGENT_LLM_KEY:
        raise HTTPException(status_code=500, detail="AI key not configured")
    # Fast-path: try cache first, no quota reserved.
    date_key = now_utc().strftime("%Y-%m-%d")
    cached = await db.ai_daily_advice.find_one(
        {"date_key": date_key, "language": language}, {"_id": 0},
    )
    if cached and cached.get("tips"):
        return await _enrich_advice_doc(cached)
    # Miss → reserve + generate.
    return await _get_or_generate_advice(
        language=language, force_refresh=False, request=request,
    )


@api_router.post("/ai/daily-advice/refresh")
async def ai_daily_advice_refresh(request: Request, payload: Dict[str, Any] = Body(default={})):
    """Manually regenerate today's tips. Rate-limited to 1 refresh per 2 hours."""
    await require_premium("ai_advice")
    if not EMERGENT_LLM_KEY:
        raise HTTPException(status_code=500, detail="AI key not configured")
    language = str(payload.get("language") or "en")
    date_key = now_utc().strftime("%Y-%m-%d")
    existing = await db.ai_daily_advice.find_one(
        {"date_key": date_key, "language": language},
        {"_id": 0, "last_refresh_at": 1, "created_at": 1},
    )
    if existing:
        last = existing.get("last_refresh_at") or existing.get("created_at")
        if last:
            if isinstance(last, datetime) and last.tzinfo is None:
                last = last.replace(tzinfo=timezone.utc)
            elapsed = (now_utc() - last).total_seconds()
            if elapsed < 7200:  # 2 hours
                remaining_min = int((7200 - elapsed) / 60) + 1
                raise HTTPException(status_code=429, detail=f"rate_limited:{remaining_min}")
    return await _get_or_generate_advice(
        language=language, force_refresh=True, request=request,
    )


@api_router.post("/ai/advice/{tip_id}/dismiss")
async def ai_advice_dismiss(tip_id: str):
    """Mark a tip as dismissed. Filtered out of today's list and remembered
    for 30 days so Claude does not propose it again."""
    await require_premium("ai_advice")
    # Fetch title so we can pass it to future prompts as no-repeat context.
    parent = await db.ai_daily_advice.find_one({"tips.tip_id": tip_id}, {"_id": 0, "tips.$": 1})
    title = ""
    if parent and parent.get("tips"):
        title = str((parent["tips"][0] or {}).get("title") or "")
    await db.ai_tip_states.update_one(
        {"tip_id": tip_id},
        {"$set": {
            "tip_id": tip_id,
            "dismissed": True,
            "dismissed_at": now_utc(),
            "title": title,
        }},
        upsert=True,
    )
    return {"ok": True}


@api_router.post("/ai/advice/{tip_id}/save")
async def ai_advice_save(tip_id: str, payload: Dict[str, Any] = Body(default={})):
    """Toggle save-state on a tip. Saved tips appear in a dedicated section."""
    await require_premium("ai_advice")
    saved = bool(payload.get("saved", True))
    parent = await db.ai_daily_advice.find_one({"tips.tip_id": tip_id}, {"_id": 0, "tips.$": 1})
    if not parent or not parent.get("tips"):
        raise HTTPException(status_code=404, detail="tip_not_found")
    tip_data = parent["tips"][0]
    await db.ai_tip_states.update_one(
        {"tip_id": tip_id},
        {"$set": {
            "tip_id": tip_id,
            "saved": saved,
            "saved_at": now_utc() if saved else None,
            "tip_data": tip_data,
        }},
        upsert=True,
    )
    return {"ok": True, "saved": saved}


@api_router.get("/ai/advice/saved")
async def ai_advice_saved_list():
    """Return the user's saved tips, most recent first."""
    await require_premium("ai_advice")
    docs = await db.ai_tip_states.find({"saved": True}, {"_id": 0}).sort("saved_at", -1).to_list(50)
    tips = []
    for d in docs:
        td = d.get("tip_data") or {}
        tips.append({**td, "saved": True, "saved_at": d.get("saved_at")})
    return {"tips": tips}


# =====================================================================
# AI Vision — appliance identification from a photo (Block 11, August 2026)
#
# Central to the frictionless onboarding: instead of typing brand + model,
# the user snaps a photo of the appliance and we return a structured guess
# (category, brand, model, hints). Claude Sonnet 4.5 is multi-modal.
#
# Currently free (this powers the "add appliance" funnel — a paywall here
# would kill the very thing that reduces onboarding drop-off). Rate limit
# is inherited from the Emergent LLM budget.
# =====================================================================

APPLIANCE_CATEGORIES_HINT = (
    "fridge, oven, hob, microwave, dishwasher, washer, dryer, boiler, "
    "hvac, ac, water_heater, vacuum, robot_vacuum, robot_mop, coffee, "
    "kettle, toaster, blender, stand_mixer, food_processor, air_fryer, "
    "range_hood, tv, purifier, humidifier, dehumidifier, water_filter, "
    "iron, garment_steamer, sewing_machine, printer, router, other"
)


@api_router.post("/ai/vision/analyze-appliance")
async def ai_vision_analyze_appliance(payload: Dict[str, Any] = Body(...), request: Request = None):
    """Accept a base64-encoded photo of an appliance and return a structured
    guess: category, brand, model, plus a rough confidence and hints.
    """
    # AUTH + QUOTA (Sept 2026): vision is the most expensive flow — weight 2.
    idem = request.headers.get("Idempotency-Key") if request else None
    ctx = await _ai_gate_reserve(request, "vision", idempotency_key=idem)
    if ctx.get("idempotent_hit"):
        # Replayed within 15 min — return an empty stub. The client already
        # has the previous answer cached.
        return {"detected": False, "category": "other", "brand": "", "model": "",
                "name_suggestion": "", "confidence": 0.0, "hints": [], "idempotent": True}
    b64 = str(payload.get("image_base64") or "").strip()
    if not b64:
        await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=400, detail="missing_image_base64")
    # Strip a possible "data:image/...;base64," prefix.
    if "," in b64 and b64.startswith("data:"):
        b64 = b64.split(",", 1)[1]
    if len(b64) > 12_000_000:  # ~9 MB decoded — enough for a 4K photo
        raise HTTPException(status_code=413, detail="image_too_large")

    # Magic-byte guard — Anthropic Vision ONLY accepts jpeg/png/gif/webp.
    # HEIC/HEIF (iPhone default) triggers the opaque "Could not process image"
    # error. Better to reject up front with a clean message so the client can
    # (a) surface it as UX and (b) log the fact that the frontend didn't
    # re-encode.
    try:
        import base64 as _b64
        head = _b64.b64decode(b64[:64], validate=False)[:24]
    except Exception:
        raise HTTPException(status_code=400, detail="image_decode_failed")

    def _detect_fmt(h: bytes) -> str:
        if h[:3] == b"\xff\xd8\xff":
            return "jpeg"
        if h[:8] == b"\x89PNG\r\n\x1a\n":
            return "png"
        if h[:6] in (b"GIF87a", b"GIF89a"):
            return "gif"
        if h[:4] == b"RIFF" and h[8:12] == b"WEBP":
            return "webp"
        if h[4:12] in (b"ftypheic", b"ftypheix", b"ftyphevc", b"ftypmif1", b"ftypmsf1", b"ftypheim", b"ftypheis", b"ftyphevm"):
            return "heic"
        return "unknown"

    fmt = _detect_fmt(head)
    if fmt == "heic":
        logging.warning("ai_vision: rejected HEIC image (client didn't re-encode)")
        raise HTTPException(status_code=415, detail="image_format_heic")
    if fmt == "unknown":
        logging.warning("ai_vision: unknown image format head=%r", head[:12].hex())
        raise HTTPException(status_code=415, detail="image_format_unsupported")

    language = str(payload.get("language") or "en").lower()
    lang_name = LANG_NAMES.get(language, "English")

    system = (
        f"You are HomeTPM Vision — a home-appliance identification AI. "
        f"You look at a photo of a home appliance and return STRICT JSON. Reply in {lang_name} "
        f"for human-readable text fields. Never invent data — when uncertain, mark low confidence.\n\n"
        f"Return exactly this schema (no prose around it):\n"
        f'{{\n'
        f'  "category": "one of: {APPLIANCE_CATEGORIES_HINT}",\n'
        f'  "brand": "best-guess brand name or empty string",\n'
        f'  "model": "best-guess model name/code or empty string",\n'
        f'  "name_suggestion": "short display name in {lang_name} (e.g. \\"Frigorifero cucina\\")",\n'
        f'  "confidence": 0.0-1.0 float,\n'
        f'  "hints": ["short bullet in {lang_name}", ...max 3],\n'
        f'  "detected": true|false\n'
        f'}}\n'
        f'If the photo is NOT a home appliance (e.g. a person, a random object), set '
        f'"detected": false and leave the other fields empty.'
    )

    try:
        resp = await _aip.vision_json(
            flow="vision", system=system,
            user_text="Identify this home appliance. Return ONLY the JSON.",
            image_b64=b64, max_tokens=500, timeout_s=30.0,
        )
        await _ai_gate_log(ctx, resp, status="ok")
        data = resp.parsed if isinstance(resp.parsed, dict) else {}
        detected = bool(data.get("detected", True))
        return {
            "detected": detected,
            "category": str(data.get("category") or "other")[:40],
            "brand": str(data.get("brand") or "")[:80],
            "model": str(data.get("model") or "")[:120],
            "name_suggestion": str(data.get("name_suggestion") or "")[:80],
            "confidence": float(data.get("confidence") or 0.0),
            "hints": [str(h)[:140] for h in (data.get("hints") or [])[:3]],
        }
    except _aip.AIDisabledError:
        await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=503, detail="ai_disabled")
    except _aip.AIBudgetExhaustedError:
        await _ai_gate_rollback(ctx)
        await _ai_gate_log(ctx, status="budget", error="key_budget_exhausted")
        raise HTTPException(status_code=503, detail={"code": "ai_temporarily_unavailable"})
    except _aip.AIRateLimitedError:
        await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=429, detail="ai_rate_limited")
    except _aip.AITimeoutError as e:
        await _ai_gate_rollback(ctx)
        await _ai_gate_log(ctx, status="timeout", error=str(e)[:200])
        raise HTTPException(status_code=504, detail="ai_timeout")
    except _aip.AIProviderError as e:
        await _ai_gate_rollback(ctx)
        low = str(e).lower()
        if "could not process image" in low or "invalid image" in low or "unsupported image" in low:
            raise HTTPException(status_code=415, detail="image_format_unsupported")
        await _ai_gate_log(ctx, status="provider_error", error=str(e)[:200])
        raise HTTPException(status_code=502, detail="ai_provider_error")


@api_router.post("/ai/vision/lookup-barcode")
async def ai_vision_lookup_barcode(payload: Dict[str, Any] = Body(...), request: Request = None):
    """Given a scanned barcode / QR value, ask the AI to guess the product.
    Cheap + fast — the model has broad knowledge of consumer appliances by
    EAN/UPC prefixes and brand codes. When it doesn't know, returns
    detected=false with a suggestion to fall back to photo."""
    idem = request.headers.get("Idempotency-Key") if request else None
    ctx = await _ai_gate_reserve(request, "barcode", idempotency_key=idem)
    if ctx.get("idempotent_hit"):
        return {"detected": False, "category": "other", "brand": "",
                "model": "", "name_suggestion": "", "confidence": 0.0,
                "hints": [], "code": str(payload.get("code") or ""),
                "symbology": str(payload.get("symbology") or ""),
                "idempotent": True}
    code = str(payload.get("code") or "").strip()
    if not code:
        await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=400, detail="missing_code")
    symbology = str(payload.get("symbology") or "").strip() or "unknown"
    language = str(payload.get("language") or "en").lower()
    lang_name = LANG_NAMES.get(language, "English")

    system = (
        f"You are HomeTPM Vision — appliance identifier via barcode. Reply in {lang_name}. "
        f"Given a barcode value + symbology, guess the product. Return STRICT JSON, no prose:\n"
        f'{{"detected": bool, "category": "one of: {APPLIANCE_CATEGORIES_HINT}", '
        f'"brand": "...", "model": "...", "name_suggestion": "...", "confidence": 0.0-1.0, '
        f'"hints": ["...", ...max 2]}}\n'
        f'When the barcode format is a plain URL / QR text (not an EAN), extract whatever '
        f'product hints you can from the URL. When you have no clue, set detected=false.'
    )
    user_prompt = f"BARCODE: {code}\nSYMBOLOGY: {symbology}\n\nReturn ONLY the JSON."

    try:
        resp = await _aip.chat_json(
            flow="barcode", system=system, user=user_prompt,
            max_tokens=350, timeout_s=20.0,
        )
        await _ai_gate_log(ctx, resp, status="ok")
        data = resp.parsed if isinstance(resp.parsed, dict) else {}
        return {
            "detected": bool(data.get("detected", False)),
            "category": str(data.get("category") or "other")[:40],
            "brand": str(data.get("brand") or "")[:80],
            "model": str(data.get("model") or "")[:120],
            "name_suggestion": str(data.get("name_suggestion") or "")[:80],
            "confidence": float(data.get("confidence") or 0.0),
            "hints": [str(h)[:140] for h in (data.get("hints") or [])[:2]],
            "code": code,
            "symbology": symbology,
        }
    except _aip.AIDisabledError:
        await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=503, detail="ai_disabled")
    except _aip.AIBudgetExhaustedError:
        await _ai_gate_rollback(ctx)
        await _ai_gate_log(ctx, status="budget", error="key_budget_exhausted")
        raise HTTPException(status_code=503, detail={"code": "ai_temporarily_unavailable"})
    except _aip.AIRateLimitedError:
        await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=429, detail="ai_rate_limited")
    except (_aip.AITimeoutError, _aip.AIProviderError) as e:
        await _ai_gate_rollback(ctx)
        await _ai_gate_log(ctx, status="provider_error", error=str(e)[:200])
        raise HTTPException(status_code=503, detail="ai_unavailable")


async def _recently_dismissed_titles(days: int = 30, limit: int = 20) -> List[str]:
    """Titles the user explicitly dismissed. Used to steer Claude away from
    repeating them within `days`."""
    cutoff = now_utc() - timedelta(days=days)
    docs = await db.ai_tip_states.find(
        {"dismissed": True, "dismissed_at": {"$gte": cutoff}},
        {"_id": 0, "title": 1},
    ).sort("dismissed_at", -1).to_list(limit)
    return [d.get("title", "") for d in docs if d.get("title")]


async def _get_or_generate_advice(*, language: str, force_refresh: bool,
                                    request: Optional[Request] = None) -> Dict[str, Any]:
    """Cache-first advice: today's tips are generated once, then read from DB.
    force_refresh=True bypasses the cache (rate-limit is enforced by the caller).

    QUOTA: only a real generation reserves credits. Cached reads are free."""
    date_key = now_utc().strftime("%Y-%m-%d")

    if not force_refresh:
        cached = await db.ai_daily_advice.find_one(
            {"date_key": date_key, "language": language}, {"_id": 0}
        )
        if cached and cached.get("tips"):
            return await _enrich_advice_doc(cached)

    # Reserve quota BEFORE calling the provider — will 429 if over budget.
    ctx = None
    if request is not None:
        ctx = await _ai_gate_reserve(request, "advice")

    # Generate fresh — build home context, weather brief, no-repeat history.
    ctx = await _build_home_context()
    loc = (ctx.get("prefs") or {}).get("location") or {}
    weather_summary = "unavailable"
    weather_raw: Dict[str, Any] = {}
    if loc.get("lat") is not None and loc.get("lon") is not None:
        try:
            weather_raw = await fetch_weather(float(loc["lat"]), float(loc["lon"]), lang=language)
            weather_summary = _weather_brief(weather_raw)
        except Exception:
            weather_summary = "unavailable"

    dismissed = await _recently_dismissed_titles()

    lang_name = LANG_NAMES.get((language or "en").lower(), "English")
    system = (
        f"You are HomeTPM AI, a proactive home-management advisor. Reply in {lang_name}. "
        "Never claim to control devices — you only advise. Ground every tip in the data provided. "
        "Return a STRICT JSON array with exactly 3 items and no prose around it. Each item has: "
        "{title (<=60 chars), body (<=180 chars), category (weather|maintenance|energy|health|safety), "
        "priority (low|medium|high), icon (Ionicons name like 'sunny-outline','water-outline','snow-outline','flame-outline','shield-checkmark-outline','bulb-outline','leaf-outline','thermometer-outline','umbrella-outline','construct-outline')}"
    )
    ov_str = "; ".join(f"{t['name']} (in {t.get('room') or 'room'})" for t in ctx["overdue_tasks"][:4])
    def _fmt_due(v: Any) -> str:
        if not v:
            return ""
        if isinstance(v, datetime):
            return v.strftime("%Y-%m-%d")
        return str(v)[:10]
    up_str = "; ".join(f"{t['name']} on {_fmt_due(t.get('next_due'))}" for t in ctx["upcoming_tasks"][:4])
    app_str = "; ".join(f"{a['name']} ({a.get('category','')})" for a in ctx["appliances"][:10])
    no_repeat = ""
    if dismissed:
        no_repeat = (
            "\n\nRECENTLY DISMISSED BY USER (avoid repeating any of these — pick fresh angles):\n- "
            + "\n- ".join(dismissed[:12])
        )
    user_prompt = (
        f"HOME:\n"
        f"- Profile: {ctx['prefs']['house_profile']} · Pace: {ctx['prefs']['daily_pace']} · Robot: {ctx['prefs']['robot_type']}\n"
        f"- Household: {ctx['prefs']['household_size']} people · Pets: cats {ctx['prefs']['pet_counts'].get('cats',0)}, dogs {ctx['prefs']['pet_counts'].get('dogs',0)}\n"
        f"- Location: {loc.get('label','?')}\n"
        f"- Rooms: {ctx['counts']['rooms']} · Appliances: {ctx['counts']['appliances']} · Overdue tasks: {ctx['counts']['overdue']}\n"
        f"- Overdue: {ov_str or 'none'}\n"
        f"- Upcoming: {up_str or 'none'}\n"
        f"- Appliances: {app_str or 'none'}\n\n"
        f"WEATHER: {weather_summary}"
        f"{no_repeat}\n\n"
        "Produce 3 tips: (1) specific to THIS data (never generic), "
        "(2) actionable within the next 24-48h, (3) ordered by priority. "
        "Return ONLY the JSON array."
    )

    try:
        resp = await _aip.chat_json(
            flow="advice", system=system, user=user_prompt,
            max_tokens=800, timeout_s=30.0,
        )
        arr = resp.parsed if isinstance(resp.parsed, list) else []
        out: List[Dict[str, Any]] = []
        for it in arr[:3]:
            if not isinstance(it, dict):
                continue
            out.append({
                "tip_id": str(uuid.uuid4()),
                "title": str(it.get("title", ""))[:80],
                "body": str(it.get("body", ""))[:220],
                "category": str(it.get("category", "maintenance")),
                "priority": str(it.get("priority", "medium")),
                "icon": str(it.get("icon", "sparkles-outline")),
            })
        now = now_utc()
        doc = {
            "date_key": date_key,
            "language": language,
            "tips": out,
            "weather_available": bool(weather_raw),
            "created_at": now,
            "last_refresh_at": now,
        }
        await db.ai_daily_advice.update_one(
            {"date_key": date_key, "language": language},
            {"$set": doc},
            upsert=True,
        )
        if ctx is not None:
            await _ai_gate_log(ctx, resp, status="ok")
        return await _enrich_advice_doc(doc)
    except _aip.AIDisabledError:
        if ctx is not None:
            await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=503, detail="ai_disabled")
    except _aip.AIBudgetExhaustedError:
        if ctx is not None:
            await _ai_gate_rollback(ctx)
            await _ai_gate_log(ctx, status="budget", error="key_budget_exhausted")
        raise HTTPException(status_code=503, detail={"code": "ai_temporarily_unavailable"})
    except _aip.AIRateLimitedError:
        if ctx is not None:
            await _ai_gate_rollback(ctx)
        raise HTTPException(status_code=429, detail="ai_rate_limited")
    except (_aip.AITimeoutError, _aip.AIProviderError) as e:
        if ctx is not None:
            await _ai_gate_rollback(ctx)
            await _ai_gate_log(ctx, status="provider_error", error=str(e)[:200])
        raise HTTPException(status_code=503, detail="ai_unavailable")


async def _enrich_advice_doc(doc: Dict[str, Any]) -> Dict[str, Any]:
    """Merge per-tip saved/dismissed state into the response and filter out
    tips the user has already dismissed."""
    tips_in = doc.get("tips") or []
    ids = [t.get("tip_id") for t in tips_in if t.get("tip_id")]
    states: Dict[str, Dict[str, Any]] = {}
    if ids:
        rows = await db.ai_tip_states.find(
            {"tip_id": {"$in": ids}}, {"_id": 0, "tip_id": 1, "saved": 1, "dismissed": 1}
        ).to_list(len(ids))
        states = {r["tip_id"]: r for r in rows}
    out = []
    for t in tips_in:
        s = states.get(t.get("tip_id") or "", {})
        if s.get("dismissed"):
            continue
        out.append({**t, "saved": bool(s.get("saved"))})
    generated_at = doc.get("created_at")
    last_refresh = doc.get("last_refresh_at") or generated_at
    return {
        "tips": out,
        "weather_available": bool(doc.get("weather_available")),
        "language": doc.get("language", "en"),
        "generated_at": generated_at.isoformat() if isinstance(generated_at, datetime) else generated_at,
        "last_refresh_at": last_refresh.isoformat() if isinstance(last_refresh, datetime) else last_refresh,
    }


class AiChatMessage(BaseModel):
    message: str
    session_id: Optional[str] = None
    language: Optional[str] = "en"


@api_router.get("/ai/chat/history")
async def ai_chat_history(session_id: Optional[str] = None, limit: int = 40):
    """Return the most recent messages for the given session."""
    # Nov 2026 · 1.1 · Chat AI accessible to Free (10/month quota) — the
    # authoritative gate is _ai_gate_reserve inside /ai/chat itself.
    query: Dict[str, Any] = {}
    if session_id:
        query["session_id"] = session_id
    else:
        last = await db.ai_chats.find({}, {"_id": 0}).sort("created_at", -1).limit(1).to_list(1)
        if last:
            query["session_id"] = last[0]["session_id"]
        else:
            return {"session_id": None, "messages": []}
    messages = await db.ai_chats.find(query, {"_id": 0}).sort("created_at", 1).to_list(limit)
    return {"session_id": query.get("session_id"), "messages": messages}


@api_router.post("/ai/chat/new-session")
async def ai_chat_new_session():
    """Return a fresh session_id."""
    # Nov 2026 · 1.1 · Chat AI accessible to Free (10/month quota) — the
    # authoritative gate is _ai_gate_reserve inside /ai/chat itself.
    return {"session_id": str(uuid.uuid4())}


@api_router.get("/ai/chat/sessions")
async def ai_chat_sessions(limit: int = 40):
    """List past chat sessions with an auto-derived title (first user
    message, truncated) and the last activity time. Newest first."""
    # Nov 2026 · 1.1 · Chat AI accessible to Free (10/month quota) — the
    # authoritative gate is _ai_gate_reserve inside /ai/chat itself.
    # Aggregate: group messages by session_id, take first user message as title.
    pipeline = [
        {"$sort": {"created_at": 1}},
        {"$group": {
            "_id": "$session_id",
            "first_user_msg": {"$first": {"$cond": [{"$eq": ["$role", "user"]}, "$content", None]}},
            "last_content": {"$last": "$content"},
            "first_created_at": {"$first": "$created_at"},
            "last_created_at": {"$last": "$created_at"},
            "message_count": {"$sum": 1},
        }},
        {"$sort": {"last_created_at": -1}},
        {"$limit": max(1, min(200, int(limit)))},
    ]
    rows = await db.ai_chats.aggregate(pipeline).to_list(max(1, min(200, int(limit))))
    sessions: List[Dict[str, Any]] = []
    for r in rows:
        sid = r.get("_id")
        if not sid:
            continue
        raw_title = r.get("first_user_msg") or r.get("last_content") or ""
        title = " ".join(str(raw_title).split())[:72]
        if len(str(raw_title)) > 72:
            title = title.rstrip() + "…"
        sessions.append({
            "session_id": sid,
            "title": title or "…",
            "message_count": int(r.get("message_count") or 0),
            "created_at": iso(r["first_created_at"]) if isinstance(r.get("first_created_at"), datetime) else r.get("first_created_at"),
            "updated_at": iso(r["last_created_at"]) if isinstance(r.get("last_created_at"), datetime) else r.get("last_created_at"),
        })
    return {"sessions": sessions}


@api_router.delete("/ai/chat/sessions/{session_id}")
async def ai_chat_delete_session(session_id: str):
    """Delete an entire conversation."""
    # Nov 2026 · 1.1 · Chat AI accessible to Free (10/month quota) — the
    # authoritative gate is _ai_gate_reserve inside /ai/chat itself.
    result = await db.ai_chats.delete_many({"session_id": session_id})
    return {"ok": True, "deleted": int(result.deleted_count or 0)}


@api_router.post("/ai/chat")
async def ai_chat(payload: AiChatMessage, request: Request):
    """Send a user message. Persists the conversation per session."""
    # Nov 2026 · 1.1 · Chat AI accessible to Free (10/month quota) — the
    # authoritative gate is _ai_gate_reserve inside /ai/chat itself.
    if not EMERGENT_LLM_KEY:
        raise HTTPException(status_code=500, detail="AI key not configured")
    msg = (payload.message or "").strip()
    if not msg:
        raise HTTPException(status_code=400, detail="empty_message")
    session_id = payload.session_id or str(uuid.uuid4())

    # QUOTA gate (Sept 2026). Idempotency-Key optional — client sends a
    # per-message UUID so a network retry doesn't double-consume.
    idem = request.headers.get("Idempotency-Key")
    gate_ctx = await _ai_gate_reserve(request, "chat", idempotency_key=idem)
    if gate_ctx.get("idempotent_hit") and gate_ctx.get("prior_event"):
        # Replayed → look up the assistant reply from the most recent
        # message pair in this session. Never re-hit the provider.
        prior_asst = await db.ai_chats.find_one(
            {"session_id": session_id, "role": "assistant"},
            {"_id": 0, "content": 1},
            sort=[("created_at", -1)],
        )
        return {"session_id": session_id,
                "reply": (prior_asst or {}).get("content", ""),
                "idempotent": True}

    home_ctx = await _build_home_context()
    loc = (home_ctx.get("prefs") or {}).get("location") or {}
    weather_summary = "not configured"
    if loc.get("lat") is not None and loc.get("lon") is not None:
        try:
            wr = await asyncio.wait_for(
                fetch_weather(float(loc["lat"]), float(loc["lon"]), lang=payload.language or "en"),
                timeout=4.0,
            )
            weather_summary = _weather_brief(wr)
        except asyncio.TimeoutError:
            logging.warning("ai_chat: weather fetch >4s, using fallback")
            weather_summary = "unavailable (slow provider)"
        except Exception as exc:
            logging.warning("ai_chat: weather fetch failed: %s", exc)
            weather_summary = "unavailable"

    lang_name = LANG_NAMES.get((payload.language or "en").lower(), "English")
    system = (
        f"You are HomeTPM AI, a warm and practical home-management assistant. Reply in {lang_name}. "
        "You are a CONSULTANT — never claim you can control devices, run automations or push commands. "
        "You always ground your answers in the home data below. Prefer short, structured answers with "
        "bullet points when useful. If the user's question needs data you don't have, ask a clarifying "
        "question instead of guessing. Keep it under 220 words.\n\n"
        "HOME DATA:\n"
        f"- Profile: {home_ctx['prefs']['house_profile']} · Pace: {home_ctx['prefs']['daily_pace']} · Robot: {home_ctx['prefs']['robot_type']}\n"
        f"- Household: {home_ctx['prefs']['household_size']} people · Pets: cats {home_ctx['prefs']['pet_counts'].get('cats',0)}, dogs {home_ctx['prefs']['pet_counts'].get('dogs',0)}\n"
        f"- Rooms: {home_ctx['counts']['rooms']} · Appliances: {home_ctx['counts']['appliances']} · Overdue tasks: {home_ctx['counts']['overdue']}\n"
        f"- Overdue tasks (top 8): {[t['name'] for t in home_ctx['overdue_tasks']]}\n"
        f"- Upcoming tasks (7d): {[t['name'] for t in home_ctx['upcoming_tasks']]}\n"
        f"- Appliances: {[(a['name'], a.get('brand'), a.get('category')) for a in home_ctx['appliances']]}\n"
        f"- Recent completions: {[c['task_name'] for c in home_ctx['recent_completions']]}\n"
        f"WEATHER: {weather_summary}\n"
    )

    try:
        prior = await db.ai_chats.find({"session_id": session_id}, {"_id": 0}).sort("created_at", 1).to_list(24)
        prior_msgs = [{"role": m["role"], "content": m["content"]} for m in prior[-12:]]
        resp = await _aip.chat_text(
            flow="chat", system=system, user=msg,
            prior_messages=prior_msgs, max_tokens=600, timeout_s=45.0,
        )
        reply = resp.text.strip()

        now = now_utc()
        await db.ai_chats.insert_many([
            {"id": str(uuid.uuid4()), "session_id": session_id, "role": "user", "content": msg, "created_at": now},
            {"id": str(uuid.uuid4()), "session_id": session_id, "role": "assistant", "content": reply, "created_at": now + timedelta(milliseconds=1)},
        ])
        await _ai_gate_log(gate_ctx, resp, status="ok")
        return {"session_id": session_id, "reply": reply}
    except _aip.AIDisabledError:
        await _ai_gate_rollback(gate_ctx)
        raise HTTPException(status_code=503, detail="ai_disabled")
    except _aip.AIBudgetExhaustedError:
        await _ai_gate_rollback(gate_ctx)
        await _ai_gate_log(gate_ctx, status="budget", error="key_budget_exhausted")
        raise HTTPException(status_code=503, detail={"code": "ai_temporarily_unavailable"})
    except _aip.AIRateLimitedError:
        await _ai_gate_rollback(gate_ctx)
        raise HTTPException(status_code=429, detail="ai_rate_limited")
    except _aip.AITimeoutError:
        await _ai_gate_rollback(gate_ctx)
        await _ai_gate_log(gate_ctx, status="timeout", error="45s timeout")
        raise HTTPException(status_code=504, detail="ai_timeout")
    except _aip.AIProviderError as e:
        await _ai_gate_rollback(gate_ctx)
        await _ai_gate_log(gate_ctx, status="provider_error", error=str(e)[:200])
        raise HTTPException(status_code=502, detail="ai_provider_error")




# Timeline — unified history of the home
@api_router.get("/timeline")
async def timeline(days_past: int = 60, days_future: int = 30, limit: int = 200):
    now = now_utc()
    past_start = now - timedelta(days=max(0, days_past))
    future_end = now + timedelta(days=max(0, days_future))

    tasks_map: Dict[str, Dict[str, Any]] = {}
    for t in await db.tasks.find({}, {"_id": 0}).to_list(2000):
        tasks_map[t["id"]] = t

    appliances_map: Dict[str, Dict[str, Any]] = {}
    for a in await db.appliances.find({}, {"_id": 0}).to_list(500):
        appliances_map[a["id"]] = a

    entries: List[Dict[str, Any]] = []

    # Past completions
    completions = await db.completions.find(
        {"completed_at": {"$gte": past_start}}, {"_id": 0}
    ).sort("completed_at", -1).to_list(limit * 2)
    for c in completions:
        t = tasks_map.get(c["task_id"])
        entries.append({
            "type": "completion",
            "date": c["completed_at"],
            "task_id": c["task_id"],
            "task_name": t["name"] if t else "Task",
            "task_key": (t or {}).get("key"),
            "task_icon": t.get("icon") if t else "checkmark-done-outline",
            "task_category": t.get("category", "cleaning") if t else "cleaning",
            "appliance_id": t.get("appliance_id") if t else None,
            "appliance_name": appliances_map.get((t or {}).get("appliance_id") or "", {}).get("name"),
            "appliance_category_key": appliances_map.get((t or {}).get("appliance_id") or "", {}).get("category_key"),
            "room_id": t.get("room_id") if t else None,
            "notes": c.get("notes"),
            "time_spent_min": c.get("time_spent_min"),
        })

    # Appliance additions
    for a in appliances_map.values():
        created = parse_dt(a.get("created_at"))
        if created and created >= past_start:
            entries.append({
                "type": "appliance_added",
                "date": a["created_at"],
                "appliance_id": a["id"],
                "appliance_name": a["name"],
                "appliance_category_key": a.get("category_key"),
                "task_icon": "hardware-chip-outline",
                "task_category": "maintenance",
                "room_id": a.get("room_id"),
            })

    # Upcoming scheduled
    for t in tasks_map.values():
        nd = parse_dt(t.get("next_due"))
        if nd and now <= nd <= future_end:
            entries.append({
                "type": "scheduled",
                "date": t["next_due"],
                "task_id": t["id"],
                "task_name": t["name"],
                "task_key": t.get("key"),
                "task_icon": t.get("icon", "sparkles-outline"),
                "task_category": t.get("category", "cleaning"),
                "appliance_id": t.get("appliance_id"),
                "appliance_name": appliances_map.get(t.get("appliance_id") or "", {}).get("name"),
                "appliance_category_key": appliances_map.get(t.get("appliance_id") or "", {}).get("category_key"),
                "room_id": t.get("room_id"),
            })

    entries.sort(key=lambda e: parse_dt(e["date"]) or now, reverse=True)
    entries = entries[:limit]
    return [serialize_timeline_entry(e) for e in entries]


app.include_router(api_router)

# ── Auth + multi-tenant (Nov 2026) ──────────────────────────────────────────
# Mount the SIWA/session module. It uses request.app.state.db so we bind it now.
from auth_module import (
    router as auth_router,
    require_home_scope,
    optional_home_scope,
)
import contextvars as _ctxvars

_current_home_id: _ctxvars.ContextVar = _ctxvars.ContextVar("hometpm_home_id", default=None)
_current_account_id: _ctxvars.ContextVar = _ctxvars.ContextVar("hometpm_account_id", default=None)


# Collections that hold user/home-scoped data. Every read/write MUST be
# implicitly filtered by home_id. Non-scoped collections (accounts, sessions,
# homes, home_memberships, system_config) bypass the proxy.
SCOPED_COLLECTIONS = {
    "tasks", "rooms", "appliances", "completions", "ai_chats",
    "consumables", "ai_tip_states", "preferences", "subscriptions",
    # Digital Twin V2 (Session 3) — singleton per home, still scoped by home_id
    # so each home sees ONLY its own HomeConfiguration.
    "home_configurations",
    # Digital Home V3 (June 2026) — singleton per home. Same scoping model.
    # WITHOUT this entry the _ScopedCollection proxy would NOT auto-inject
    # `home_id` and User B could read/overwrite User A's V3 scene.
    "twin_v3_scenes",
    # Smart Suggestions (Opzione 2 refactor, June 2026) — per-home dedicated
    # recommendations collection. MUST be scoped so User B never sees User A's
    # suggestions and dedup keys don't collide across homes.
    "suggestions",
}


class ScopeMissingError(Exception):
    """Raised when a scoped collection is used without an active home scope.

    This is a FAIL-CLOSED guard: the previous behaviour silently fell back
    to a cross-tenant query, which caused ghost-overdue bleed-through
    between homes (Nov 2026 security fix). The middleware catches this
    and returns HTTP 403, not 500.
    """
    pass


class _ScopedCollection:
    """Motor collection proxy that auto-injects `home_id` filter/value.

    - find/find_one/update_*/delete_*: adds `home_id` to the query filter
    - insert_one/insert_many: adds `home_id` to the payload
    - FAIL-CLOSED: when the current context has no home_id, every
      operation raises `ScopeMissingError`. The old behaviour of silently
      returning the raw filter is GONE (Nov 2026 security fix). This
      prevents cross-tenant data leaks when a scope-less code path (or a
      future bug) touches a scoped collection.
    """
    __slots__ = ("_raw", "_name")

    def __init__(self, raw, name: str):
        self._raw = raw
        self._name = name

    def _hid(self):
        return _current_home_id.get()

    def _require_hid(self):
        hid = self._hid()
        if hid is None:
            raise ScopeMissingError(
                f"scoped collection '{self._name}' accessed without active home scope"
            )
        return hid

    def _scoped_filter(self, filt):
        hid = self._require_hid()
        f = dict(filt or {})
        if "home_id" not in f:
            f["home_id"] = hid
        return f

    def find(self, filt=None, *args, **kwargs):
        return self._raw.find(self._scoped_filter(filt), *args, **kwargs)

    def find_one(self, filt=None, *args, **kwargs):
        return self._raw.find_one(self._scoped_filter(filt), *args, **kwargs)

    def count_documents(self, filt=None, *args, **kwargs):
        return self._raw.count_documents(self._scoped_filter(filt), *args, **kwargs)

    def update_one(self, filt, update, *args, **kwargs):
        return self._raw.update_one(self._scoped_filter(filt), update, *args, **kwargs)

    def update_many(self, filt, update, *args, **kwargs):
        return self._raw.update_many(self._scoped_filter(filt), update, *args, **kwargs)

    def delete_one(self, filt, *args, **kwargs):
        return self._raw.delete_one(self._scoped_filter(filt), *args, **kwargs)

    def delete_many(self, filt, *args, **kwargs):
        return self._raw.delete_many(self._scoped_filter(filt), *args, **kwargs)

    def insert_one(self, doc, *args, **kwargs):
        hid = self._require_hid()
        if isinstance(doc, dict) and "home_id" not in doc:
            doc = {**doc, "home_id": hid}
        return self._raw.insert_one(doc, *args, **kwargs)

    def insert_many(self, docs, *args, **kwargs):
        hid = self._require_hid()
        docs = [({**d, "home_id": hid} if isinstance(d, dict) and "home_id" not in d else d) for d in docs]
        return self._raw.insert_many(docs, *args, **kwargs)

    def aggregate(self, pipeline, *args, **kwargs):
        hid = self._require_hid()
        pipeline = [{"$match": {"home_id": hid}}, *(pipeline or [])]
        return self._raw.aggregate(pipeline, *args, **kwargs)

    def find_one_and_update(self, filt, update, *args, **kwargs):
        return self._raw.find_one_and_update(self._scoped_filter(filt), update, *args, **kwargs)

    def find_one_and_replace(self, filt, replacement, *args, **kwargs):
        return self._raw.find_one_and_replace(self._scoped_filter(filt), replacement, *args, **kwargs)

    def find_one_and_delete(self, filt, *args, **kwargs):
        return self._raw.find_one_and_delete(self._scoped_filter(filt), *args, **kwargs)

    def distinct(self, key, filt=None, *args, **kwargs):
        return self._raw.distinct(key, self._scoped_filter(filt), *args, **kwargs)

    def __getattr__(self, name):
        # Any attribute NOT explicitly implemented above (e.g. `bulk_write`,
        # `watch`, exotic raw accessors) is denied when the scope is
        # missing — fail-closed by default.
        self._require_hid()
        return getattr(self._raw, name)


class _ScopedDB:
    """Wrapper around Motor DB that returns scoped collections transparently."""
    __slots__ = ("_raw",)

    def __init__(self, raw):
        self._raw = raw

    def __getitem__(self, name):
        if name in SCOPED_COLLECTIONS:
            return _ScopedCollection(self._raw[name], name)
        return self._raw[name]

    def __getattr__(self, name):
        if name in SCOPED_COLLECTIONS:
            return _ScopedCollection(self._raw[name], name)
        return getattr(self._raw, name)


# Replace the module-level `db` symbol so all existing routes go through the
# scoped proxy without any refactor. `_raw_db` remains available for
# auth_module + admin endpoints.
_raw_db = db  # type: ignore[has-type]
db = _ScopedDB(_raw_db)  # type: ignore[assignment]
app.state.db = _raw_db  # auth_module uses the raw DB (accounts/sessions live outside scoping)
app.include_router(auth_router, prefix="/api")

# ── Digital Twin V2 (Session 3, June 2026) ─────────────────────────────────
# HomeConfiguration persistence. Mounted UNDER /api so it inherits the auth
# middleware (bearer + home membership) and the scoped-DB proxy above.
# Digital Twin router archived on 2026 pivot — see /app/_archive_digital_twin/.
# from twin_module import router as twin_router  # noqa: E402
# app.include_router(twin_router, prefix="/api")

# Public HTML legal pages served at the root of the production domain
# (homepm-pro.emergent.host). These bypass /api/* and the auth middleware
# so App Store Review 3.1.2(c) can reach a functional Privacy Policy /
# Terms of Use / Support page from any HTTP client. See legal_pages.py.
from legal_pages import legal_router  # noqa: E402
app.include_router(legal_router)

# Digital Home V3 · Canonical Contract downloads (raw file downloads for the
# CANONICAL_ASSET_GENERATION_CONTRACT.md and canonical_template.png so the
# user can pull the exact briefing material to feed Gemini externally).
# DHV3 downloads archived on 2026 pivot — see /app/_archive_digital_twin/.
# from dhv3_downloads import router as dhv3_router  # noqa: E402
# app.include_router(dhv3_router)


# ---------------------------------------------------------------------------
# Public download for the standalone marketing website (2026 pivot).
# The website lives at /app/hometpm-website/ and is packaged as a ZIP so the
# user can grab it without needing filesystem access. NO auth so it works
# even from a browser that can't reach the Expo preview root.
# ---------------------------------------------------------------------------
from fastapi.responses import FileResponse as _FileResponse  # noqa: E402
import os as _os  # noqa: E402

_WEBSITE_ZIP_PATH = "/app/HomeTPM-Website.zip"


@app.get("/api/download/hometpm-website.zip")
async def download_hometpm_website_zip():
    if not _os.path.exists(_WEBSITE_ZIP_PATH):
        raise HTTPException(status_code=404, detail="website zip not found")
    return _FileResponse(
        _WEBSITE_ZIP_PATH,
        media_type="application/zip",
        filename="HomeTPM-Website.zip",
        headers={"Cache-Control": "no-store"},
    )


# NOTE (Aug 2026 iter 36): the migrate-legacy-singleton endpoint was removed
# after user confirmation. Legacy single-tenant data was never migrated and
# is not associated with any SIWA account — see /app/db_backups/pre-siwa-*
# for the historical snapshot. `SCOPED_COLLECTIONS` (defined above) is still
# needed by the _ScopedDB proxy and by the startup index-creation loop, so
# it stays. If a future forensic restore is ever needed, load the backup
# into a scratch database and diff against production.


# Global middleware: enforce bearer + home membership on user-scoped API paths,
# and populate the contextvar so the scoped-DB proxy filters queries.
#
# LEGACY_UNAUTHENTICATED_PREFIXES = paths that MUST work without a valid bearer
# OR without a home_id in the JWT. Includes:
#   • /api/auth       — the auth endpoints themselves (login/refresh/logout/me/homes)
#   • /api/subscription/apple-webhook — Apple → us (no user context)
#   • /api/legal      — public legal pages
#   • /api/health     — liveness probe
#   • /api/weather/search — PUBLIC geocoding proxy. The onboarding location
#     picker calls this BEFORE the user has a Home, so it cannot require a
#     home membership. It contains no user data (only ?q=CityName).
#
# NOTE (iter 53 · SEC-001 fix): `/api/admin` was previously whitelisted here,
# allowing anonymous callers to invoke `reset_demo` and wipe every tenant's
# data via `delete_many({})`. Removed. `reset_demo` now enforces
# Non-authenticated prefixes handled explicitly (webhooks protected by their
# own shared secret; public downloads; auth bootstrap; read-only diagnostics).
# IMPORTANT (Nov 2026 security fix): matching is boundary-aware. The old
# `path.startswith(p)` logic accidentally let `/api/health-score` through
# because the string "/api/health" was a legitimate prefix. We now require
# the path to equal the whitelisted prefix exactly, or to continue with a
# `/` separator so sibling routes like `/api/health-score` are NOT exempted.
# Routes removed from this list on 2026-11:
#   • /api/health  — no non-authenticated handler is registered under this
#                     path today; `/health` + `/healthz` live OUTSIDE /api/.
#   • /api/legal   — currently unused as a non-authenticated group; any legal
#                     endpoint still in use is a sibling of /api/legal/* and
#                     will be re-added here explicitly if required.
LEGACY_UNAUTHENTICATED_PREFIXES = (
    "/api/auth", "/api/subscription/apple-webhook",
    "/api/weather/search",
    "/api/download",  # public downloads (marketing website zip)
    # FASE 5 — scheduler endpoint. The handler validates its own
    # Bearer shared secret (`WEBHOOK_CRON_SECRET`). We bypass the
    # account/home JWT scope here because the scheduler has no user
    # context.
    "/api/internal/",
)


def _is_whitelisted_path(path: str) -> bool:
    """Boundary-aware whitelist match. See LEGACY_UNAUTHENTICATED_PREFIXES."""
    for p in LEGACY_UNAUTHENTICATED_PREFIXES:
        pref = p.rstrip("/")
        if path == pref or path.startswith(pref + "/"):
            return True
    return False


@app.middleware("http")
async def scope_middleware(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/") and not _is_whitelisted_path(path):
        auth_h = request.headers.get("authorization")
        xh = request.headers.get("x-home-id")
        if os.environ.get("HOMETPM_AUTH_DEBUG", "0").strip() == "1":
            logger.info("[SCOPE] %s %s auth=%s x-home-id=%s",
                        request.method, path, bool(auth_h), xh)
        if auth_h and auth_h.lower().startswith("bearer "):
            try:
                # Reuse auth_module.require_home_scope for the JWT + membership check.
                # We pass the RAW db via app.state.db so it looks up accounts/homes.
                scope = await require_home_scope(request)
                token_home = _current_home_id.set(scope["home_id"])
                token_acc = _current_account_id.set(scope["account_id"])
                try:
                    return await call_next(request)
                except ScopeMissingError as se:
                    # Should never happen on a scoped middleware branch (we just
                    # set the home scope), but fail-closed defensively.
                    logger.warning("[SCOPE] ScopeMissingError inside scoped branch: %s", se)
                    return JSONResponse({"detail": "home scope required"}, status_code=403)
                finally:
                    _current_home_id.reset(token_home)
                    _current_account_id.reset(token_acc)
            except HTTPException as e:
                if os.environ.get("HOMETPM_AUTH_DEBUG", "0").strip() == "1":
                    logger.warning("[SCOPE] REJECT %s %s → %s %s",
                                   request.method, path, e.status_code, e.detail)
                return JSONResponse({"detail": e.detail}, status_code=e.status_code)
        return JSONResponse({"detail": "authentication required"}, status_code=401)
    # Non-API or whitelisted path. Still guard scoped collection access so a
    # misconfigured code path can never leak cross-tenant data.
    try:
        return await call_next(request)
    except ScopeMissingError as se:
        logger.warning("[SCOPE] ScopeMissingError on unscoped path %s: %s", path, se)
        return JSONResponse({"detail": "home scope required"}, status_code=403)


app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)


@app.on_event("startup")
async def on_startup():
    # seed_if_empty() removed — the multi-tenant model requires each home
    # to be created via SIWA + onboarding. No global demo dataset can leak
    # across accounts anymore.
    # Create indexes on account/home/session/scoped collections.
    try:
        await _raw_db.accounts.create_index([("provider", 1), ("provider_sub_hash", 1)], unique=True)
        await _raw_db.accounts.create_index("id", unique=True)
        await _raw_db.sessions.create_index("refresh_token_hash", unique=True)
        await _raw_db.sessions.create_index("account_id")
        await _raw_db.sessions.create_index("expires_at", expireAfterSeconds=0)
        await _raw_db.homes.create_index("id", unique=True)
        await _raw_db.home_memberships.create_index([("account_id", 1), ("home_id", 1)], unique=True)
        await _raw_db.home_memberships.create_index("home_id")
        for c in SCOPED_COLLECTIONS:
            await _raw_db[c].create_index("home_id")
        # Suggestions (Opzione 2, June 2026): additional indexes for the
        # deterministic rule engine — state+home lookups, key-based dedup,
        # cooldown queries via last_shown_at.
        try:
            await _raw_db.suggestions.create_index([("home_id", 1), ("state", 1), ("created_at", -1)])
            await _raw_db.suggestions.create_index([("home_id", 1), ("key", 1)])
            await _raw_db.suggestions.create_index("last_shown_at")
            # NEO iter 44 — Partial unique index that prevents two ACTIVE (or
            # SCHEDULED) suggestions from sharing the identity tuple
            # (home_id, key, room_id, appliance_id). Dismissed docs are
            # excluded so historical duplicates from a previous version of
            # the engine never block new inserts.
            #
            # NON-DESTRUCTIVE STARTUP POLICY (pre-release hardening, Oct 2026):
            # we NEVER delete legacy duplicate suggestions during boot. On a
            # fresh production DB the index creation succeeds immediately
            # (no duplicates possible). On a legacy DB with pre-existing
            # duplicates we log a warning and continue WITHOUT running the
            # dedupe — any required cleanup is left to an explicit operator
            # tool (`_dedupe_active_suggestions` function is retained for
            # that purpose but no longer called from startup).
            # The in-process per-home refresh mutex + the engine's own
            # identity check still prevent NEW duplicates from being
            # inserted even without the unique index.
            uniq_name = "sug_identity_active_unique_v1"
            uniq_key = [("home_id", 1), ("key", 1), ("room_id", 1), ("appliance_id", 1)]
            partial = {"state": {"$in": ["active", "scheduled"]}}
            try:
                await _raw_db.suggestions.create_index(
                    uniq_key, unique=True, name=uniq_name,
                    partialFilterExpression=partial,
                )
            except Exception as _dup_err:
                # Most common cause: legacy duplicate rows created before
                # the index/mutex combo landed. We NO LONGER auto-delete
                # them. The engine's refresh path handles new inserts
                # safely without the unique index via the in-process mutex.
                logger.warning(
                    "suggestions unique index not created (likely legacy duplicates — "
                    "run _dedupe_active_suggestions manually if needed): %s",
                    _dup_err,
                )
        except Exception as _es:
            logger.warning("suggestions index setup failed: %s", _es)
        # Twin V2: unique index on home_id for home_configurations
        # (singleton per home). We name it explicitly to avoid conflicting
        # with the plain `home_id_1` index created by the SCOPED_COLLECTIONS
        # loop above.
        try:
            await _raw_db.home_configurations.create_index(
                "home_id", unique=True, name="home_id_unique_1",
                partialFilterExpression={"home_id": {"$type": "string"}},
            )
        except Exception as _e2:
            logger.warning("home_configurations unique index failed: %s", _e2)
        # Digital Home V3 — same singleton-per-home guarantee.
        # NOTE (Sep 2026 pivot): the Digital Twin feature has been archived
        # to /app/_archive_digital_twin. The `twin_v3_scenes` collection is
        # no longer written or read by the active code. The index below is
        # kept purely as an idempotent safety net for any legacy records
        # (create_index is a no-op if the index already exists and never
        # deletes data). NO destructive purge/delete runs at startup —
        # any legacy documents remain untouched and inert.
        try:
            await _raw_db.twin_v3_scenes.create_index(
                "home_id", unique=True, name="home_id_unique_1",
                partialFilterExpression={"home_id": {"$type": "string"}},
            )
        except Exception as _e3:
            logger.warning("twin_v3_scenes unique index failed: %s", _e3)
        # AI quota/usage indexes (Sept 2026 hardening).
        try:
            import ai_quota as _aiq_startup
            await _aiq_startup.ensure_indexes(_raw_db)
        except Exception as _eq:
            logger.warning("ai_quota indexes failed: %s", _eq)
        # FASE 5 — Proactive Intelligence notification events + intelligence_state
        # scheduler-timestamp index. The unique index on home_id is CRITICAL
        # for the atomic scheduler-lock claim: without it two parallel
        # upserts would both create docs and both "win".
        #
        # NON-DESTRUCTIVE STARTUP POLICY (pre-release hardening, Oct 2026):
        # we NEVER delete legacy documents at startup. Instead we try to
        # create the unique index first. On a FRESH production DB this
        # succeeds immediately (no duplicates possible). On a legacy DB with
        # pre-existing duplicates the create_index call raises
        # DuplicateKeyError; we log a warning and continue WITHOUT deleting.
        # The scheduler's atomic claim is still safe in that case because
        # the race window requires both callers to upsert simultaneously,
        # which legacy data cannot cause by itself (it just means the lock
        # may be acquired by the "wrong" of two duplicate docs — a cosmetic
        # non-functional issue). Any required cleanup should be run as a
        # separate, explicit migration script — never automatically on boot.
        try:
            await _psched.ensure_notification_indexes(_raw_db)
            try:
                await _raw_db.push_registrations.create_index(
                    [("account_id", 1), ("platform", 1)], unique=True, name="pr_account_platform_unique",
                )
                await _raw_db.scheduler_runs.create_index([("fired_at", -1)], name="sr_fired_idx")
            except Exception as _ixpr:
                logging.warning("push_registrations/scheduler_runs index: %r", _ixpr)
            try:
                await _raw_db.intelligence_state.create_index(
                    "home_id", unique=True, name="is_home_id_unique",
                )
            except Exception as _ixuq:
                # Most common cause: legacy duplicate home_id docs created
                # before FASE 5 added the uniqueness constraint. We DO NOT
                # auto-remove them — see policy comment above. Scheduler
                # concurrency remains protected by the per-document lock
                # window; cleanup can be done later via explicit admin tool.
                logger.warning(
                    "intelligence_state unique index not created (likely legacy duplicates): %s",
                    _ixuq,
                )
            await _raw_db.intelligence_state.create_index(
                "last_scheduled_eval_at", name="is_sched_eval_idx",
            )
        except Exception as _eph5:
            logger.warning("phase5 indexes failed: %s", _eph5)
    except Exception as _e:
        logger.warning("index setup failed: %s", _e)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

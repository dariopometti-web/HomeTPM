from fastapi import FastAPI, APIRouter, HTTPException
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
import uuid
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any, Literal
from datetime import datetime, timedelta, timezone

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

EMERGENT_LLM_KEY = os.environ.get('EMERGENT_LLM_KEY', '')

app = FastAPI(title="HomePM API")
api_router = APIRouter(prefix="/api")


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
    created_at: datetime = Field(default_factory=now_utc)


class RoomCreate(BaseModel):
    name: str
    icon: Optional[str] = "home-outline"
    color: Optional[str] = "#248A59"
    key: Optional[str] = None


class RecurrenceRule(BaseModel):
    frequency: Literal["daily", "weekly", "monthly", "yearly", "custom_days"]
    interval: int = 1


class ChecklistItem(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    label: str
    mandatory: bool = True
    key: Optional[str] = None  # i18n preset key, e.g. "move_chairs"


TaskCategory = Literal["cleaning", "maintenance"]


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


class CompletionCreate(BaseModel):
    task_id: str
    time_spent_min: Optional[int] = None
    notes: Optional[str] = None
    photo_base64: Optional[str] = None
    completed_steps: List[str] = []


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


def serialize_task(d): return _serialize(d, ["next_due", "last_completed_at", "created_at"])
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
]

DEFAULT_TASKS = [
    {"key": "vacuum_living_room", "name": "Vacuum Living Room", "room": "Living Room", "category": "cleaning", "icon": "sparkles-outline",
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
    {"key": "mop_floors", "name": "Mop Floors", "room": "Kitchen", "category": "cleaning", "icon": "water-outline",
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
            today = now_utc().replace(hour=9, minute=0, second=0, microsecond=0)
            for t in DEFAULT_TASKS:
                data = dict(t)
                offset = data.pop("next_due_offset_days", 0)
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
                    next_due=today + timedelta(days=offset),
                )
                await db.tasks.insert_one(task.model_dump())

    # Indexes (idempotent)
    await db.tasks.create_index("next_due")
    await db.tasks.create_index("room_id")
    await db.tasks.create_index("appliance_id")
    await db.completions.create_index([("task_id", 1), ("completed_at", -1)])
    await db.appliances.create_index("room_id")
    await db.appliances.create_index("qr_token", unique=True, sparse=True)
    await db.appliances.create_index("created_at")


# ---------- Maintenance suggestions catalog ----------
MAINTENANCE_SUGGESTIONS: Dict[str, List[Dict[str, Any]]] = {
    "ac": [
        {"name_key": "clean_ac_filters", "default_name": "Clean AC filters",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 15, "difficulty": "easy",
         "checklist": ["Turn off the unit", "Remove the filters", "Wash and dry", "Reinstall"]},
        {"name_key": "sanitize_ac", "default_name": "Sanitize AC coils",
         "recurrence": {"frequency": "yearly", "interval": 1}, "duration": 60, "difficulty": "medium",
         "checklist": ["Turn off breaker", "Access coils", "Apply sanitizer", "Rinse & dry"]},
    ],
    "washer": [
        {"name_key": "wash_drum_clean", "default_name": "Drum self-clean cycle",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 90, "difficulty": "easy",
         "checklist": ["Empty drum", "Add drum cleaner", "Run hot self-clean cycle"]},
        {"name_key": "clean_lint_filter", "default_name": "Clean lint / pump filter",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "easy",
         "checklist": ["Place towel below", "Unscrew filter", "Rinse and reinstall"]},
    ],
    "dryer": [
        {"name_key": "clean_lint_dryer", "default_name": "Clean lint trap",
         "recurrence": {"frequency": "weekly", "interval": 1}, "duration": 3, "difficulty": "easy",
         "checklist": ["Remove lint trap", "Clear the lint", "Reinstall"]},
    ],
    "fridge": [
        {"name_key": "clean_fridge_coils", "default_name": "Clean condenser coils",
         "recurrence": {"frequency": "monthly", "interval": 6}, "duration": 20, "difficulty": "medium",
         "checklist": ["Unplug fridge", "Vacuum coils", "Wipe down", "Plug back in"]},
        {"name_key": "clean_fridge_interior", "default_name": "Deep clean interior",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 30, "difficulty": "easy",
         "checklist": ["Empty shelves", "Wash with mild soap", "Dry and restock"]},
    ],
    "oven": [
        {"name_key": "clean_oven", "default_name": "Clean oven interior",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 45, "difficulty": "medium",
         "checklist": ["Remove racks", "Apply oven cleaner", "Wipe interior", "Reinstall racks"]},
    ],
    "dishwasher": [
        {"name_key": "clean_dishwasher_filter", "default_name": "Clean dishwasher filter",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 10, "difficulty": "easy",
         "checklist": ["Remove bottom rack", "Unscrew filter", "Rinse", "Reinstall"]},
    ],
    "coffee": [
        {"name_key": "descale_coffee", "default_name": "Descale coffee machine",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 30, "difficulty": "easy",
         "checklist": ["Add descaler", "Run descale cycle", "Rinse twice"]},
    ],
    "robot_vacuum": [
        {"name_key": "clean_robot_brushes", "default_name": "Clean brushes and rollers",
         "recurrence": {"frequency": "weekly", "interval": 2}, "duration": 10, "difficulty": "easy",
         "checklist": ["Turn off", "Remove main brush", "Clear hair", "Reinstall"]},
        {"name_key": "replace_hepa", "default_name": "Replace HEPA filter",
         "recurrence": {"frequency": "monthly", "interval": 2}, "duration": 5, "difficulty": "easy",
         "checklist": ["Open filter compartment", "Replace filter", "Close"]},
    ],
    "tv": [
        {"name_key": "clean_tv_screen", "default_name": "Clean TV screen",
         "recurrence": {"frequency": "monthly", "interval": 1}, "duration": 5, "difficulty": "easy",
         "checklist": ["Turn off TV", "Use microfiber cloth", "Wipe gently"]},
    ],
    "boiler": [
        {"name_key": "boiler_service", "default_name": "Annual boiler service",
         "recurrence": {"frequency": "yearly", "interval": 1}, "duration": 90, "difficulty": "hard",
         "checklist": ["Book qualified technician", "Perform service", "Store certificate"]},
    ],
    "other": [],
}


# ---------- Endpoints ----------
@api_router.get("/")
async def root():
    return {"message": "HomePM API"}


# Rooms
@api_router.get("/rooms")
async def list_rooms():
    docs = await db.rooms.find({}, {"_id": 0}).to_list(500)
    return [serialize_room(d) for d in docs]


@api_router.post("/rooms")
async def create_room(payload: RoomCreate):
    room = Room(**payload.model_dump())
    await db.rooms.insert_one(room.model_dump())
    return serialize_room(room.model_dump())


@api_router.delete("/rooms/{room_id}")
async def delete_room(room_id: str):
    await db.rooms.delete_one({"id": room_id})
    await db.tasks.update_many({"room_id": room_id}, {"$set": {"room_id": None}})
    await db.appliances.update_many({"room_id": room_id}, {"$set": {"room_id": None}})
    return {"ok": True}


# Tasks
@api_router.get("/tasks")
async def list_tasks(room_id: Optional[str] = None, appliance_id: Optional[str] = None, category: Optional[str] = None):
    q: Dict[str, Any] = {}
    if room_id: q["room_id"] = room_id
    if appliance_id: q["appliance_id"] = appliance_id
    if category: q["category"] = category
    docs = await db.tasks.find(q, {"_id": 0}).to_list(1000)
    return [serialize_task(d) for d in docs]


@api_router.post("/tasks")
async def create_task(payload: TaskCreate):
    data = payload.model_dump()
    if not data.get("next_due"):
        data["next_due"] = now_utc()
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


@api_router.delete("/tasks/{task_id}")
async def delete_task(task_id: str):
    await db.tasks.delete_one({"id": task_id})
    await db.completions.delete_many({"task_id": task_id})
    return {"ok": True}


# Appliances
@api_router.get("/appliances")
async def list_appliances(room_id: Optional[str] = None):
    q: Dict[str, Any] = {}
    if room_id: q["room_id"] = room_id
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


class ApplySuggestionsPayload(BaseModel):
    indices: List[int]  # indices into MAINTENANCE_SUGGESTIONS[category_key]


@api_router.post("/appliances/{app_id}/apply-suggestions")
async def apply_suggestions(app_id: str, payload: ApplySuggestionsPayload):
    appliance = await db.appliances.find_one({"id": app_id}, {"_id": 0})
    if not appliance:
        raise HTTPException(status_code=404, detail="Appliance not found")
    catalog = MAINTENANCE_SUGGESTIONS.get(appliance["category_key"], [])
    created_ids: List[str] = []
    now = now_utc()
    for idx in payload.indices:
        if idx < 0 or idx >= len(catalog):
            continue
        s = catalog[idx]
        rule = RecurrenceRule(**s["recurrence"])
        first_due = advance_next_due(now, rule, from_date=now)
        preset_key = s.get("name_key")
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
            checklist=[ChecklistItem(key=f"maintenance.{preset_key}.step_{i}" if preset_key else None, label=c, mandatory=True)
                       for i, c in enumerate(s.get("checklist", []))],
            next_due=first_due,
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


# Completions
@api_router.post("/completions")
async def create_completion(payload: CompletionCreate):
    task = await db.tasks.find_one({"id": payload.task_id}, {"_id": 0})
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    completion = Completion(**payload.model_dump())
    await db.completions.insert_one(completion.model_dump())
    rule = RecurrenceRule(**task["recurrence"])
    next_due = advance_next_due(now_utc(), rule, from_date=now_utc())
    await db.tasks.update_one(
        {"id": payload.task_id},
        {"$set": {"last_completed_at": completion.completed_at, "next_due": next_due}},
    )
    return serialize_completion(completion.model_dump())


@api_router.get("/completions")
async def list_completions(task_id: Optional[str] = None, limit: int = 100):
    q: Dict[str, Any] = {}
    if task_id: q["task_id"] = task_id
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
        if not nd: continue
        s = serialize_task(t)
        if nd < today_start: overdue.append(s)
        elif nd <= today_end: today.append(s)
        elif nd <= week_end: upcoming.append(s)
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
        "completion_pct": completion_pct,
    }


# ---------- Home Health Score v2 ----------
# Weights: cleaning 40 · maintenance 40 · consistency 20
async def compute_health_score() -> Dict[str, Any]:
    tasks = await db.tasks.find({}, {"_id": 0}).to_list(2000)
    now = now_utc()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)

    cleaning = [t for t in tasks if t.get("category", "cleaning") == "cleaning"]
    maintenance = [t for t in tasks if t.get("category") == "maintenance"]

    def sub_score(items: List[Dict[str, Any]]) -> Dict[str, Any]:
        if not items:
            # Different semantics per category: handled by caller
            return {"score": 100, "overdue": 0, "count": 0}
        overdue_total_days = 0
        overdue_count = 0
        for t in items:
            nd = parse_dt(t.get("next_due"))
            if nd and nd < today_start:
                days = (today_start - nd).days
                overdue_total_days += min(days, 30)  # cap penalty per task
                overdue_count += 1
        # Penalty scales with total overdue-days relative to items count.
        # Perfect = 100. Every overdue-day averages 3 points, capped.
        penalty = min(100, (overdue_total_days / max(1, len(items))) * 8 + overdue_count * 3)
        return {"score": int(max(0, 100 - penalty)), "overdue": overdue_count, "count": len(items)}

    cleaning_stats = sub_score(cleaning)
    if maintenance:
        maintenance_stats = sub_score(maintenance)
        maintenance_defined = True
    else:
        # No maintenance yet → treat as neutral 60 (encourages adding appliances)
        maintenance_stats = {"score": 60, "overdue": 0, "count": 0}
        maintenance_defined = False

    # Consistency: last 30 days — completions ratio vs scheduled cadence expectation
    completions = await db.completions.find({"completed_at": {"$gte": now - timedelta(days=30)}}, {"_id": 0}).to_list(2000)
    # Expectation: for each task, expected completions in 30d = 30 / avg_interval_days
    expected = 0.0
    for t in tasks:
        rule = t.get("recurrence", {})
        f = rule.get("frequency", "weekly")
        it = max(1, int(rule.get("interval", 1)))
        avg_days = {"daily": 1, "custom_days": it, "weekly": 7 * it, "monthly": 30 * it, "yearly": 365 * it}.get(f, 7 * it)
        expected += 30.0 / avg_days
    if expected <= 0:
        consistency_score = 100
    else:
        ratio = min(1.0, len(completions) / expected)
        consistency_score = int(round(ratio * 100))

    # Streak calculation (consecutive days with at least one completion, ending today or yesterday)
    day_set = set()
    for c in completions:
        dt = parse_dt(c.get("completed_at"))
        if dt: day_set.add(dt.date())
    streak = 0
    cursor = today_start.date()
    if cursor not in day_set:
        cursor = cursor - timedelta(days=1)
    while cursor in day_set:
        streak += 1
        cursor -= timedelta(days=1)

    weighted = round(cleaning_stats["score"] * 0.4 + maintenance_stats["score"] * 0.4 + consistency_score * 0.2)

    # Reasons (i18n keys → resolved on client)
    reasons_down: List[Dict[str, Any]] = []
    reasons_up: List[Dict[str, Any]] = []
    tips: List[str] = []

    if cleaning_stats["overdue"] == 0 and cleaning_stats["count"] > 0:
        reasons_up.append({"key": "cleaning_good"})
    elif cleaning_stats["overdue"] >= 3:
        reasons_down.append({"key": "cleaning_many_overdue"})
    elif cleaning_stats["overdue"] > 0:
        reasons_down.append({"key": "cleaning_some_overdue", "n": cleaning_stats["overdue"]})

    if not maintenance_defined:
        reasons_down.append({"key": "maintenance_none"})
        tips.append("add_appliance")
    elif maintenance_stats["overdue"] == 0:
        reasons_up.append({"key": "maintenance_good"})
    else:
        reasons_down.append({"key": "maintenance_some_overdue", "n": maintenance_stats["overdue"]})

    if consistency_score >= 70:
        reasons_up.append({"key": "consistency_good"})
    else:
        reasons_down.append({"key": "consistency_low"})
        tips.append("keep_streak")

    if streak > 0:
        reasons_up.append({"key": "streak_days", "n": streak})

    if cleaning_stats["overdue"] + maintenance_stats["overdue"] > 0:
        tips.append("clear_overdue")

    return {
        "score": int(max(0, min(100, weighted))),
        "weights": {"cleaning": 40, "maintenance": 40, "consistency": 20},
        "breakdown": {
            "cleaning": {"score": cleaning_stats["score"], "overdue": cleaning_stats["overdue"], "count": cleaning_stats["count"]},
            "maintenance": {"score": maintenance_stats["score"], "overdue": maintenance_stats["overdue"], "count": maintenance_stats["count"], "defined": maintenance_defined},
            "consistency": {"score": consistency_score, "streak": streak, "completions_30d": len(completions), "expected_30d": round(expected, 1)},
        },
        "reasons_up": reasons_up,
        "reasons_down": reasons_down,
        "tips": tips,
    }


@api_router.get("/health-score")
async def health_score_endpoint():
    return await compute_health_score()


# Statistics
@api_router.get("/stats")
async def stats():
    tasks = await db.tasks.find({}, {"_id": 0}).to_list(1000)
    completions = await db.completions.find({}, {"_id": 0}).to_list(2000)
    now = now_utc()
    last_30 = now - timedelta(days=30)
    last_7 = now - timedelta(days=7)

    completions_30 = [c for c in completions if parse_dt(c.get("completed_at")) and parse_dt(c["completed_at"]) >= last_30]
    completions_7 = [c for c in completions if parse_dt(c.get("completed_at")) and parse_dt(c["completed_at"]) >= last_7]

    missed = 0
    most_delayed = None
    most_delayed_days = -1
    for t in tasks:
        nd = parse_dt(t.get("next_due"))
        lc = parse_dt(t.get("last_completed_at"))
        if nd and nd < now:
            days_over = (now - nd).days
            if days_over > most_delayed_days:
                most_delayed_days = days_over
                most_delayed = serialize_task(t)
            if not lc or lc < nd:
                if (now - nd).days <= 7 and days_over > 0:
                    missed += 1

    consistency = int(round((len(completions_30) / max(1, len(tasks) * 4)) * 100))
    consistency = max(0, min(100, consistency))
    hs = await compute_health_score()

    return {
        "completed_last_30_days": len(completions_30),
        "completed_last_7_days": len(completions_7),
        "missed_last_7_days": missed,
        "most_delayed_task": most_delayed,
        "most_delayed_days": max(0, most_delayed_days),
        "consistency_pct": consistency,
        "home_health_score": hs["score"],
    }


# AI Assistant
class AiTipsRequest(BaseModel):
    task_id: Optional[str] = None
    task_name: Optional[str] = None
    context: Optional[str] = None
    floor_type: Optional[str] = None
    language: Optional[str] = "en"  # 'en','it','de','fr','es','pt'


LANG_NAMES = {"en": "English", "it": "Italian", "de": "German", "fr": "French", "es": "Spanish", "pt": "Portuguese"}


@api_router.post("/ai/tips")
async def ai_tips(payload: AiTipsRequest):
    if not EMERGENT_LLM_KEY:
        raise HTTPException(status_code=500, detail="AI key not configured")

    task_desc = payload.task_name or "a household cleaning task"
    if payload.task_id:
        t = await db.tasks.find_one({"id": payload.task_id}, {"_id": 0})
        if t:
            task_desc = t["name"]

    lang_name = LANG_NAMES.get((payload.language or "en").lower(), "English")

    system = (
        f"You are HomePM, an expert home maintenance assistant. Reply in {lang_name}. "
        "Give concise, practical, professional advice. "
        "Return JSON with keys: detergent, equipment, estimated_time, tips (array of short strings), mistakes (array of short strings). "
        "Keep each string under 100 characters. Do not include markdown fences."
    )
    user_text = f"Task: {task_desc}."
    if payload.floor_type: user_text += f" Floor type: {payload.floor_type}."
    if payload.context: user_text += f" Context: {payload.context}."
    user_text += " Provide the JSON only."

    try:
        from emergentintegrations.llm.chat import LlmChat, UserMessage
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"homepm-{uuid.uuid4()}",
            system_message=system,
        ).with_model("anthropic", "claude-sonnet-4-5-20250929")
        response = await chat.send_message(UserMessage(text=user_text))
        text = str(response).strip()
        import json
        import re
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.MULTILINE)
        try:
            data = json.loads(text)
        except Exception:
            data = {"detergent": "", "equipment": "", "estimated_time": "", "tips": [text[:200]], "mistakes": []}
        return {
            "detergent": str(data.get("detergent", "")),
            "equipment": str(data.get("equipment", "")),
            "estimated_time": str(data.get("estimated_time", "")),
            "tips": [str(x) for x in (data.get("tips") or [])][:6],
            "mistakes": [str(x) for x in (data.get("mistakes") or [])][:6],
        }
    except Exception as e:
        logging.exception("AI tips error")
        msg = str(e)
        low = msg.lower()
        # Detect budget exhaustion from Emergent Universal Key
        if any(x in low for x in ("budget", "insufficient", "quota", "credit")):
            raise HTTPException(status_code=402, detail="budget_exhausted")
        # Detect network/auth issues distinctly
        if "unauthorized" in low or "invalid api key" in low or "api key" in low:
            raise HTTPException(status_code=401, detail="ai_key_invalid")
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


# Reset demo data
@api_router.post("/admin/reset-demo")
async def reset_demo():
    await db.tasks.delete_many({})
    await db.completions.delete_many({})
    await db.rooms.delete_many({})
    await db.appliances.delete_many({})
    await seed_if_empty()
    return {"ok": True}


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
                "room_id": t.get("room_id"),
            })

    entries.sort(key=lambda e: parse_dt(e["date"]) or now, reverse=True)
    entries = entries[:limit]
    return [serialize_timeline_entry(e) for e in entries]


app.include_router(api_router)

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
    await seed_if_empty()


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

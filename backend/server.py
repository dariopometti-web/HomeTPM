from fastapi import FastAPI, APIRouter, HTTPException
from fastapi.responses import JSONResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
import uuid
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any, Literal
from datetime import datetime, timedelta, timezone, date

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

EMERGENT_LLM_KEY = os.environ.get('EMERGENT_LLM_KEY', '')

app = FastAPI(title="HomePM API")
api_router = APIRouter(prefix="/api")


# ---------- Models ----------
def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


class Room(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    icon: str = "home-outline"
    color: str = "#248A59"
    created_at: datetime = Field(default_factory=now_utc)


class RoomCreate(BaseModel):
    name: str
    icon: Optional[str] = "home-outline"
    color: Optional[str] = "#248A59"


class RecurrenceRule(BaseModel):
    # frequency: daily, weekly, monthly, yearly, custom_days
    frequency: Literal["daily", "weekly", "monthly", "yearly", "custom_days"]
    interval: int = 1  # every X units


class ChecklistItem(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    label: str
    mandatory: bool = True


class Task(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    room_id: Optional[str] = None
    icon: str = "sparkles-outline"
    frequency_label: str = "Weekly"  # display label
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


class Completion(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    task_id: str
    completed_at: datetime = Field(default_factory=now_utc)
    time_spent_min: Optional[int] = None
    notes: Optional[str] = None
    photo_base64: Optional[str] = None  # data URI or raw base64
    completed_steps: List[str] = []  # checklist item ids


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
    if rule.frequency == "daily" or rule.frequency == "custom_days":
        return base + timedelta(days=interval)
    if rule.frequency == "weekly":
        return base + timedelta(weeks=interval)
    if rule.frequency == "monthly":
        # naive month add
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


def serialize_task(doc: Dict[str, Any]) -> Dict[str, Any]:
    doc = strip_id(dict(doc))
    for k in ("next_due", "last_completed_at", "created_at"):
        if k in doc and isinstance(doc[k], datetime):
            doc[k] = iso(doc[k])
    return doc


def serialize_completion(doc: Dict[str, Any]) -> Dict[str, Any]:
    doc = strip_id(dict(doc))
    if isinstance(doc.get("completed_at"), datetime):
        doc["completed_at"] = iso(doc["completed_at"])
    return doc


def serialize_room(doc: Dict[str, Any]) -> Dict[str, Any]:
    doc = strip_id(dict(doc))
    if isinstance(doc.get("created_at"), datetime):
        doc["created_at"] = iso(doc["created_at"])
    return doc


# ---------- Seeding ----------
DEFAULT_ROOMS = [
    {"name": "Kitchen", "icon": "restaurant-outline", "color": "#FF9500"},
    {"name": "Bathroom", "icon": "water-outline", "color": "#5AC8FA"},
    {"name": "Bedroom", "icon": "bed-outline", "color": "#AF52DE"},
    {"name": "Living Room", "icon": "tv-outline", "color": "#248A59"},
    {"name": "Laundry", "icon": "shirt-outline", "color": "#FF3B30"},
    {"name": "Garage", "icon": "car-outline", "color": "#8E8E93"},
    {"name": "Garden", "icon": "leaf-outline", "color": "#34C759"},
    {"name": "Balcony", "icon": "sunny-outline", "color": "#FF9F0A"},
]

DEFAULT_TASKS = [
    {
        "name": "Vacuum Living Room",
        "room": "Living Room",
        "icon": "sparkles-outline",
        "frequency_label": "Every 2 days",
        "recurrence": {"frequency": "custom_days", "interval": 2},
        "estimated_duration_min": 15,
        "difficulty": "easy",
        "products": [],
        "tools": ["Vacuum cleaner"],
        "safety_tips": ["Unplug electronics before vacuuming near them"],
        "checklist": [
            {"label": "Move chairs and small furniture", "mandatory": True},
            {"label": "Vacuum along skirting boards", "mandatory": True},
            {"label": "Vacuum open floor area", "mandatory": True},
            {"label": "Empty dust container", "mandatory": False},
        ],
        "next_due_offset_days": 0,
    },
    {
        "name": "Mop Floors",
        "room": "Kitchen",
        "icon": "water-outline",
        "frequency_label": "Twice a week",
        "recurrence": {"frequency": "custom_days", "interval": 3},
        "estimated_duration_min": 20,
        "difficulty": "medium",
        "products": ["Neutral floor detergent"],
        "tools": ["Bucket", "Microfiber mop"],
        "safety_tips": ["Place wet-floor sign", "Rinse mop after use"],
        "checklist": [
            {"label": "Move chairs", "mandatory": True},
            {"label": "Vacuum first", "mandatory": True},
            {"label": "Prepare mop with correct detergent", "mandatory": True},
            {"label": "Mop following floor direction", "mandatory": True},
            {"label": "Let dry fully", "mandatory": True},
            {"label": "Store equipment", "mandatory": False},
        ],
        "next_due_offset_days": 1,
    },
    {
        "name": "Deep Clean Bathroom",
        "room": "Bathroom",
        "icon": "sparkles-outline",
        "frequency_label": "Every Sunday",
        "recurrence": {"frequency": "weekly", "interval": 1},
        "estimated_duration_min": 40,
        "difficulty": "hard",
        "products": ["Bathroom disinfectant", "Limescale remover"],
        "tools": ["Rubber gloves", "Scrub brush", "Microfiber cloths"],
        "safety_tips": ["Ventilate the room", "Wear gloves", "Never mix bleach and ammonia"],
        "checklist": [
            {"label": "Ventilate the room", "mandatory": True},
            {"label": "Clean toilet bowl and seat", "mandatory": True},
            {"label": "Scrub shower and tub", "mandatory": True},
            {"label": "Clean sink and faucet", "mandatory": True},
            {"label": "Wipe mirror", "mandatory": True},
            {"label": "Mop floor", "mandatory": True},
        ],
        "next_due_offset_days": 2,
    },
    {
        "name": "Change Bed Sheets",
        "room": "Bedroom",
        "icon": "bed-outline",
        "frequency_label": "Every 14 days",
        "recurrence": {"frequency": "custom_days", "interval": 14},
        "estimated_duration_min": 10,
        "difficulty": "easy",
        "products": [],
        "tools": [],
        "safety_tips": [],
        "checklist": [
            {"label": "Strip old sheets", "mandatory": True},
            {"label": "Put on fresh sheets", "mandatory": True},
            {"label": "Change pillowcases", "mandatory": True},
        ],
        "next_due_offset_days": 3,
    },
    {
        "name": "Clean Windows",
        "room": "Living Room",
        "icon": "browsers-outline",
        "frequency_label": "Every 3 months",
        "recurrence": {"frequency": "monthly", "interval": 3},
        "estimated_duration_min": 45,
        "difficulty": "medium",
        "products": ["Glass cleaner"],
        "tools": ["Squeegee", "Microfiber cloth"],
        "safety_tips": ["Do not lean out of windows"],
        "checklist": [
            {"label": "Dust window frames", "mandatory": True},
            {"label": "Spray glass cleaner", "mandatory": True},
            {"label": "Squeegee top to bottom", "mandatory": True},
            {"label": "Wipe edges dry", "mandatory": True},
        ],
        "next_due_offset_days": 10,
    },
    {
        "name": "Replace HVAC Filter",
        "room": "Living Room",
        "icon": "cog-outline",
        "frequency_label": "Every 6 months",
        "recurrence": {"frequency": "monthly", "interval": 6},
        "estimated_duration_min": 15,
        "difficulty": "medium",
        "products": ["Replacement filter"],
        "tools": ["Screwdriver"],
        "safety_tips": ["Turn off HVAC before service"],
        "checklist": [
            {"label": "Turn off HVAC unit", "mandatory": True},
            {"label": "Remove old filter", "mandatory": True},
            {"label": "Insert new filter matching airflow arrow", "mandatory": True},
            {"label": "Turn HVAC back on", "mandatory": True},
        ],
        "next_due_offset_days": 30,
    },
    {
        "name": "Wipe Kitchen Counters",
        "room": "Kitchen",
        "icon": "restaurant-outline",
        "frequency_label": "Daily",
        "recurrence": {"frequency": "daily", "interval": 1},
        "estimated_duration_min": 5,
        "difficulty": "easy",
        "products": ["Kitchen degreaser"],
        "tools": ["Microfiber cloth"],
        "safety_tips": [],
        "checklist": [
            {"label": "Clear counters", "mandatory": True},
            {"label": "Spray degreaser", "mandatory": True},
            {"label": "Wipe surfaces", "mandatory": True},
            {"label": "Dry with clean cloth", "mandatory": False},
        ],
        "next_due_offset_days": 0,
    },
]


async def seed_if_empty():
    room_count = await db.rooms.count_documents({})
    if room_count == 0:
        rooms_by_name: Dict[str, str] = {}
        for r in DEFAULT_ROOMS:
            room = Room(name=r["name"], icon=r["icon"], color=r["color"])
            await db.rooms.insert_one(room.model_dump())
            rooms_by_name[r["name"]] = room.id
        task_count = await db.tasks.count_documents({})
        if task_count == 0:
            today = now_utc().replace(hour=9, minute=0, second=0, microsecond=0)
            for t in DEFAULT_TASKS:
                offset = t.pop("next_due_offset_days", 0)
                room_name = t.pop("room", None)
                room_id = rooms_by_name.get(room_name) if room_name else None
                task = Task(
                    name=t["name"],
                    room_id=room_id,
                    icon=t.get("icon", "sparkles-outline"),
                    frequency_label=t.get("frequency_label", "Weekly"),
                    recurrence=RecurrenceRule(**t["recurrence"]),
                    estimated_duration_min=t.get("estimated_duration_min", 15),
                    difficulty=t.get("difficulty", "easy"),
                    products=t.get("products", []),
                    tools=t.get("tools", []),
                    safety_tips=t.get("safety_tips", []),
                    checklist=[ChecklistItem(**c) for c in t.get("checklist", [])],
                    next_due=today + timedelta(days=offset),
                )
                await db.tasks.insert_one(task.model_dump())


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
    return {"ok": True}


# Tasks
@api_router.get("/tasks")
async def list_tasks(room_id: Optional[str] = None):
    q: Dict[str, Any] = {}
    if room_id:
        q["room_id"] = room_id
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


# Completions
@api_router.post("/completions")
async def create_completion(payload: CompletionCreate):
    task = await db.tasks.find_one({"id": payload.task_id}, {"_id": 0})
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    completion = Completion(**payload.model_dump())
    await db.completions.insert_one(completion.model_dump())

    # advance task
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
    if task_id:
        q["task_id"] = task_id
    docs = await db.completions.find(q, {"_id": 0}).sort("completed_at", -1).to_list(limit)
    return [serialize_completion(d) for d in docs]


# Dashboard summary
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

    # completion % for last 7 days
    last_7 = now - timedelta(days=7)
    completed_recent = await db.completions.count_documents({"completed_at": {"$gte": last_7}})

    # Home health score: 100 - overdue penalty - stale penalty
    total_tasks = max(1, len(tasks))
    overdue_ratio = len(overdue) / total_tasks
    health = int(round(max(0.0, min(1.0, 1.0 - overdue_ratio * 0.9)) * 100))

    # completion percentage of today's scheduled vs completed today
    today_completed = await db.completions.count_documents({"completed_at": {"$gte": today_start}})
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
        "health_score": health,
        "completion_pct": completion_pct,
    }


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

    # Missed = tasks with next_due in last 7 days and never completed since then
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

    overdue_count = sum(1 for t in tasks if (parse_dt(t.get("next_due")) or now) < now.replace(hour=0, minute=0, second=0, microsecond=0))
    total_tasks = max(1, len(tasks))
    health = int(round(max(0.0, min(1.0, 1.0 - (overdue_count / total_tasks) * 0.9)) * 100))

    return {
        "completed_last_30_days": len(completions_30),
        "completed_last_7_days": len(completions_7),
        "missed_last_7_days": missed,
        "most_delayed_task": most_delayed,
        "most_delayed_days": max(0, most_delayed_days),
        "consistency_pct": consistency,
        "home_health_score": health,
    }


# AI Assistant
class AiTipsRequest(BaseModel):
    task_id: Optional[str] = None
    task_name: Optional[str] = None
    context: Optional[str] = None
    floor_type: Optional[str] = None  # ceramic, marble, wood, vinyl, parquet, stone


@api_router.post("/ai/tips")
async def ai_tips(payload: AiTipsRequest):
    if not EMERGENT_LLM_KEY:
        raise HTTPException(status_code=500, detail="AI key not configured")

    task_desc = payload.task_name or "a household cleaning task"
    if payload.task_id:
        t = await db.tasks.find_one({"id": payload.task_id}, {"_id": 0})
        if t:
            task_desc = t["name"]

    system = (
        "You are HomePM, an expert home maintenance assistant. "
        "Give concise, practical, professional advice. "
        "Return your answer as JSON with keys: detergent, equipment, estimated_time, tips (array of short strings), mistakes (array of short strings). "
        "Keep each string under 100 characters. Do not include markdown fences."
    )
    user_text = f"Task: {task_desc}."
    if payload.floor_type:
        user_text += f" Floor type: {payload.floor_type}."
    if payload.context:
        user_text += f" Context: {payload.context}."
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
        # Try parse JSON
        import json
        import re
        # Strip code fences if any
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.MULTILINE)
        try:
            data = json.loads(text)
        except Exception:
            data = {"detergent": "", "equipment": "", "estimated_time": "", "tips": [text[:200]], "mistakes": []}
        # Normalize
        result = {
            "detergent": str(data.get("detergent", "")),
            "equipment": str(data.get("equipment", "")),
            "estimated_time": str(data.get("estimated_time", "")),
            "tips": [str(x) for x in (data.get("tips") or [])][:6],
            "mistakes": [str(x) for x in (data.get("mistakes") or [])][:6],
        }
        return result
    except Exception as e:
        logging.exception("AI tips error")
        raise HTTPException(status_code=500, detail=f"AI error: {e}")


# Floor recommendations (static reference data)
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


# Include the router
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

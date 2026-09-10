"""
Digital Twin V2 — HomeConfiguration persistence (Session 3, June 2026).

Endpoints:
  GET  /api/twin/home  → returns the current HomeConfiguration for the caller's home
                        (404 if none exists yet).
  PUT  /api/twin/home  → creates/updates the caller's HomeConfiguration.

Concurrency model (last-write-wins + optimistic revision):
  • The server owns the authoritative `updatedAt` (ISO-8601 UTC) and a
    monotonically incrementing `revision` integer.
  • Clients SHOULD send `baseRevision` (the revision they last saw).
    - If it matches → we accept the write, bump revision by 1.
    - If it differs → we return HTTP 409 with the CURRENT server document so
      the client can preserve a local backup before adopting the server copy
      (main agent's chosen policy: "conflitto rilevato, versione più recente
      vince, backup locale conservato").
  • If `baseRevision` is omitted → last-write-wins unconditionally
    (still safe: user isolation is enforced by the scoped DB proxy).

Auth:
  The global middleware in server.py already enforces:
    • Bearer JWT present + valid  → else 401
    • account_id ↔ home_id membership → else 403
  This router is mounted UNDER that middleware, so every handler runs with a
  home-scoped DB proxy.  All reads/writes to `home_configurations` are
  auto-filtered by `home_id`, so User A can NEVER read/modify User B's data.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError

logger = logging.getLogger("twin_module")

router = APIRouter(prefix="/twin", tags=["twin"])

COLLECTION = "home_configurations"


# ── Pydantic payload schemas ────────────────────────────────────────────
class UserRoomPayload(BaseModel):
    roomId: str
    presetId: str
    displayName: str
    floor: int = Field(ge=0, le=10)
    linkedRoomId: Optional[str] = None


class RoomPlacementPayload(BaseModel):
    roomId: str
    type: Optional[str] = None
    floor: Optional[int] = 0
    x: float
    z: float
    rotationY: float = 0.0
    width: float
    length: float
    height: float = 2.70
    label: Optional[str] = None
    color: Optional[str] = None
    hasCeiling: Optional[bool] = None


class HomeConfigPayload(BaseModel):
    """Client-provided HomeConfiguration snapshot. `revision` and timestamps
    are managed server-side; anything the client sends there is IGNORED."""
    homeName: str = Field(min_length=1, max_length=120)
    floorCount: int = Field(ge=1, le=10)
    floorLabels: Optional[List[str]] = None
    rooms: List[UserRoomPayload] = Field(default_factory=list)
    placements: Optional[List[RoomPlacementPayload]] = None
    schemaVersion: int = 1


class PutHomeBody(BaseModel):
    config: HomeConfigPayload
    baseRevision: Optional[int] = None


# ── Helpers ─────────────────────────────────────────────────────────────
def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_db(request: Request):
    """Returns the SCOPED db (auto-filters by home_id via ScopedCollection)."""
    from server import db as scoped_db  # local import to avoid circular
    return scoped_db


def _serialize(doc: Dict[str, Any]) -> Dict[str, Any]:
    """Strip Mongo internals and normalise types for the JSON response."""
    out = {k: v for k, v in doc.items() if k != "_id"}
    # Client already knows the home from its JWT — no need to leak home_id.
    out.pop("home_id", None)
    return out


# ── Endpoints ───────────────────────────────────────────────────────────
@router.get("/home")
async def get_home_configuration(request: Request):
    """Returns the caller's HomeConfiguration or 404 if none exists."""
    db = _get_db(request)
    doc = await db[COLLECTION].find_one({}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="home_configuration_not_found")
    return {"config": _serialize(doc)}


@router.put("/home")
async def upsert_home_configuration(body: PutHomeBody, request: Request):
    """Upsert the HomeConfiguration for the caller's home.

    Concurrency:
      • If `baseRevision` is provided and does not match the current server
        revision → 409 Conflict + current server config in `body.current`.
      • Otherwise → write, bump revision, return the new document.
    """
    db = _get_db(request)
    now = _now_iso()

    existing = await db[COLLECTION].find_one({}, {"_id": 0})
    if existing:
        current_rev = int(existing.get("revision", 1))
        if body.baseRevision is not None and body.baseRevision != current_rev:
            logger.info(
                "[TWIN] PUT conflict: client_base=%s server_rev=%s",
                body.baseRevision, current_rev,
            )
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "revision_conflict",
                    "serverRevision": current_rev,
                    "current": _serialize(existing),
                },
            )
        new_rev = current_rev + 1
        new_doc = {
            "id": existing.get("id") or str(uuid.uuid4()),
            "homeName": body.config.homeName.strip(),
            "floorCount": body.config.floorCount,
            "floorLabels": body.config.floorLabels or [],
            "rooms": [r.model_dump() for r in body.config.rooms],
            "placements": (
                [p.model_dump() for p in body.config.placements]
                if body.config.placements is not None
                else existing.get("placements")
            ),
            "schemaVersion": body.config.schemaVersion,
            "revision": new_rev,
            "createdAt": existing.get("createdAt") or now,
            "updatedAt": now,
        }
        await db[COLLECTION].update_one({"id": new_doc["id"]}, {"$set": new_doc})
        logger.info("[TWIN] PUT updated: rev=%s rooms=%s", new_rev, len(new_doc["rooms"]))
        return {"config": _serialize(new_doc)}

    # No document yet → first save
    new_doc = {
        "id": str(uuid.uuid4()),
        "homeName": body.config.homeName.strip(),
        "floorCount": body.config.floorCount,
        "floorLabels": body.config.floorLabels or [],
        "rooms": [r.model_dump() for r in body.config.rooms],
        "placements": (
            [p.model_dump() for p in body.config.placements]
            if body.config.placements is not None
            else None
        ),
        "schemaVersion": body.config.schemaVersion,
        "revision": 1,
        "createdAt": now,
        "updatedAt": now,
    }
    await db[COLLECTION].insert_one(new_doc.copy())
    logger.info("[TWIN] PUT created: rev=1 rooms=%s", len(new_doc["rooms"]))
    return {"config": _serialize(new_doc)}


@router.delete("/home")
async def delete_home_configuration(request: Request):
    """Delete the caller's HomeConfiguration (rarely used, but required for
    onboarding reset and account deletion flows)."""
    db = _get_db(request)
    result = await db[COLLECTION].delete_many({})
    return {"deleted": int(getattr(result, "deleted_count", 0) or 0)}


# ═══════════════════════════════════════════════════════════════════════
#  Digital Home V3 · scene persistence (single-source-of-truth for V3).
#  Stores the HybridHome scene produced by the V3 editor. Keeps the same
#  home-scoped access control as the legacy /twin/home endpoint.
# ═══════════════════════════════════════════════════════════════════════
V3_COLLECTION = "twin_v3_scenes"


class V3RoomPayload(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    variantId: str = Field(min_length=1, max_length=64)
    gridX: int = Field(ge=-100, le=100)
    gridY: int = Field(ge=-100, le=100)
    createdAt: int


class V3CameraPayload(BaseModel):
    x: float = 0
    y: float = 0
    zoom: float = Field(default=1.0, ge=0.1, le=4.0)


class V3ScenePayload(BaseModel):
    version: str = "3.1"
    rooms: List[V3RoomPayload] = Field(default_factory=list)
    camera: V3CameraPayload = Field(default_factory=V3CameraPayload)
    updatedAt: int


@router.get("/v3/scene")
async def get_v3_scene(request: Request):
    """Return the caller's V3 HybridHome scene, or 404 if none."""
    db = _get_db(request)
    doc = await db[V3_COLLECTION].find_one({}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="v3_scene_not_found")
    # Strip internals; the client only needs the HybridHome fields.
    out = {k: v for k, v in doc.items() if k not in ("_id", "home_id")}
    return {"scene": out}


@router.put("/v3/scene")
async def put_v3_scene(payload: V3ScenePayload, request: Request):
    """Upsert the caller's V3 HybridHome scene. Last-write-wins.

    The V3 store is authoritative locally (AsyncStorage) and the backend is
    a durability layer; conflict resolution happens on the client — see
    v3/domain/store.ts.
    """
    db = _get_db(request)
    now = _now_iso()
    doc = payload.model_dump()
    doc["serverUpdatedAt"] = now
    existing = await db[V3_COLLECTION].find_one({}, {"_id": 0})
    if existing:
        await db[V3_COLLECTION].update_one({}, {"$set": doc})
    else:
        doc["createdAt_server"] = now
        await db[V3_COLLECTION].insert_one(doc.copy())
    logger.info("[TWIN v3] PUT scene: rooms=%s", len(payload.rooms))
    return {"scene": doc}


@router.delete("/v3/scene")
async def delete_v3_scene(request: Request):
    db = _get_db(request)
    result = await db[V3_COLLECTION].delete_many({})
    return {"deleted": int(getattr(result, "deleted_count", 0) or 0)}

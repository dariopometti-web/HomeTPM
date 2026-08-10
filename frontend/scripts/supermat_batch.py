"""FASE 5 · SuperMat 2× — BATCH runner over all 9 iso room assets.

Reads originals from /app/frontend/assets/rooms/{room}_micro.{png|webp}
(PNG preferred when present — non-compressed source), runs the SuperMat
pipeline (see supermat_v2.py for algorithm rationale) and OVERWRITES
/app/frontend/assets/rooms_iso/{room}_iso.webp.

The pre-batch state is preserved in
/app/frontend/assets/rooms_iso/_previews/originals/ (idempotent — an
existing backup is not overwritten). This lets us re-run or rollback.
"""
from __future__ import annotations
import os
import shutil
import sys
sys.path.insert(0, "/app/frontend/scripts")

# Re-use the exact pipeline logic from supermat_v2.py — no forking.
from supermat_v2 import supermat  # noqa: E402

ROOMS_DIR = "/app/frontend/assets/rooms"
ISO_DIR = "/app/frontend/assets/rooms_iso"
BACKUP_DIR = os.path.join(ISO_DIR, "_previews", "originals")
os.makedirs(BACKUP_DIR, exist_ok=True)


def pick_source(room: str) -> str | None:
    """Prefer the PNG source when available (non-compressed original).
    Fall back to the WebP source. Return None if neither exists."""
    png = os.path.join(ROOMS_DIR, f"{room}_micro.png")
    webp = os.path.join(ROOMS_DIR, f"{room}_micro.webp")
    return png if os.path.exists(png) else (webp if os.path.exists(webp) else None)


def process_one(iso_path: str) -> dict:
    room = os.path.basename(iso_path).replace("_iso.webp", "")
    src = pick_source(room)
    if src is None:
        return {"room": room, "status": "no source", "iso_path": iso_path}

    # One-time backup of the current asset (may be a previous cleanup pass).
    backup = os.path.join(BACKUP_DIR, os.path.basename(iso_path))
    if not os.path.exists(backup):
        shutil.copy2(iso_path, backup)

    stats = supermat(src, iso_path, scale=2)
    stats["room"] = room
    stats["source"] = os.path.basename(src)
    return stats


def main():
    isos = sorted(
        os.path.join(ISO_DIR, f) for f in os.listdir(ISO_DIR)
        if f.endswith("_iso.webp") and os.path.isfile(os.path.join(ISO_DIR, f))
    )
    print(f"Batch SuperMat 2× on {len(isos)} assets")
    print(f"Backups → {BACKUP_DIR}\n")

    total_kb_before = 0.0
    total_kb_after = 0.0
    for iso_path in isos:
        before_kb = os.path.getsize(iso_path) / 1024
        total_kb_before += before_kb
        stats = process_one(iso_path)
        after_kb = os.path.getsize(iso_path) / 1024
        total_kb_after += after_kb
        room = stats["room"]
        modes = stats.get("detected_bg_modes", "?")
        semi = stats.get("final_semi_pct", "?")
        opaque = stats.get("final_opaque_pct", "?")
        print(f"  {room:14s}  src={stats.get('source','?'):26s}  modes={modes}  "
              f"opaque={opaque}%  semi={semi}%  {before_kb:.0f}KB → {after_kb:.0f}KB")

    print(f"\nTotal: {total_kb_before:.0f}KB → {total_kb_after:.0f}KB")
    print(f"Backups stored in: {BACKUP_DIR}")


if __name__ == "__main__":
    main()

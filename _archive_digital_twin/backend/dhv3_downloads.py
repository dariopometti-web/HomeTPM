"""Digital Home V3 · Canonical Contract downloads.

Exposes the two frozen files (`CANONICAL_ASSET_GENERATION_CONTRACT.md` +
`canonical_template.png`) as raw downloads under
`/api/dhv3/download/<name>` so the user can pull them from the client and
use them externally as brief material for Gemini.
"""
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pathlib import Path

router = APIRouter(prefix="/api/dhv3")

PIPELINE_DIR = Path("/app/pipeline")

FILES = {
    "canonical_template.png": {
        "path": PIPELINE_DIR / "canonical_template.png",
        "media_type": "image/png",
    },
    "canonical_generation_contract.md": {
        "path": PIPELINE_DIR / "CANONICAL_ASSET_GENERATION_CONTRACT.md",
        "media_type": "text/markdown",
    },
    # convenience alias with original casing
    "CANONICAL_ASSET_GENERATION_CONTRACT.md": {
        "path": PIPELINE_DIR / "CANONICAL_ASSET_GENERATION_CONTRACT.md",
        "media_type": "text/markdown",
    },
}


@router.get("/download/{name:path}")
async def download(name: str):
    entry = FILES.get(name)
    if entry is None or not entry["path"].exists():
        raise HTTPException(status_code=404, detail=f"unknown file: {name}")
    return FileResponse(
        path=str(entry["path"]),
        media_type=entry["media_type"],
        filename=entry["path"].name,
    )


@router.get("/manifest")
async def manifest():
    return {
        "files": [
            {
                "name": entry["path"].name,
                "size_bytes": entry["path"].stat().st_size if entry["path"].exists() else None,
                "download_url": f"/api/dhv3/download/{key}",
            }
            for key, entry in FILES.items()
            if key != "CANONICAL_ASSET_GENERATION_CONTRACT.md"  # avoid dup
        ]
    }

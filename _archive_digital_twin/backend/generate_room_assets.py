"""
generate_room_assets.py — one-shot generator for HomeTPM room diorama art.

This script calls Gemini "nano banana" (image generation) with a locked
style-prompt and emits PNG assets for every room type at two resolutions:

  • micro  →  ~1:1  (used inside the Home Digital Twin planogram)
  • large  →  ~4:3  (used inside the Room detail hero)

The style prompt is intentionally verbose and rigid so all rooms feel
like the same set: same isometric angle, same warm ivory + sage palette,
same wood/black-countertop material vocabulary, same morning light.

Usage:
    cd /app/backend
    python generate_room_assets.py --room kitchen
    python generate_room_assets.py --all      # generate every room

Assets land in /app/frontend/assets/rooms/{room}_{scale}.png
"""
from __future__ import annotations
import argparse
import asyncio
import base64
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from emergentintegrations.llm.chat import LlmChat, UserMessage

load_dotenv()

API_KEY = os.getenv("EMERGENT_LLM_KEY")
if not API_KEY:
    print("ERROR: EMERGENT_LLM_KEY missing from backend/.env", file=sys.stderr)
    sys.exit(1)

# ---------------------------------------------------------------------------
# STYLE LOCK — this string is prepended to every room prompt so the assets
# share the same visual signature (angle, palette, light, mood).
# ---------------------------------------------------------------------------
STYLE_LOCK = """Isometric 2.5D room diorama, top-down view at 30-degree angle,
rendered in the style of a premium interior-design 3D render for a smart-home
app called HomeTPM. High-end architectural digital illustration, adult and
minimal, absolutely no cartoon look. Materials must feel real: honed wood,
matte-black stone countertops, brushed metal, glass, warm ivory walls with
subtle plaster texture. Global palette locked to warm ivory (#FAF7F2),
soft cream, muted sage green (#248A59) accents only where natural,
walnut / oak wood tones, off-white ceramics, black metal. Natural morning
sunlight enters from one side casting soft realistic shadows on the floor;
gentle ambient occlusion where objects meet the floor. Furniture must be
credible and richly detailed — real cabinets with handles, real appliances,
real fabric on sofas or beds. Empty transparent background. No people,
no text, no logos, no watermarks, no UI, no borders, no floor grid lines,
no floating objects, no shadow gradient on background. The room floats
in empty transparency. Consistent proportions and camera angle with the
rest of the HomeTPM room set."""


# ---------------------------------------------------------------------------
# Per-room prompts (verbs, furniture, atmosphere). Add rooms here as we
# roll out; the current file lights up kitchen only until the style is
# approved by the design lead.
# ---------------------------------------------------------------------------
ROOM_PROMPTS: dict[str, str] = {
    # Special: ambient backdrop for the Home hero. NOT a room detail — this
    # is an atmospheric painting-like scene used behind the Health Score.
    "_hero_ambient": (
        "A minimal atmospheric interior shot. Not a specific room: an "
        "abstract sliver of a modern contemporary home seen from a "
        "storytelling angle — a soft-focus corner where warm morning "
        "sunlight enters through a tall linen curtain, gently illuminating "
        "a plain warm-ivory plaster wall and a small portion of pale oak "
        "wood floor. Perhaps a subtle silhouette of a single tall potted "
        "olive plant on the side or a folded linen throw. VERY negative "
        "space, most of the composition is empty warm glow. Painterly "
        "editorial mood, cinematic soft depth of field, extremely serene. "
        "No people, no text, no furniture centerpiece, no dominant object. "
        "Wide 16:9 composition suitable as a background image with a large "
        "empty area on the right where UI content will overlay."
    ),
    "kitchen": (
        "A modern L-shaped kitchen. Two full walls visible (back and left). "
        "Along the walls: floor-to-ceiling cabinetry in warm oak wood with matte "
        "black handles, an integrated tall fridge, a built-in oven, an induction "
        "cooktop with a slim stainless range hood above it. The countertop is "
        "matte black stone. In the middle of the room a floating central island "
        "with the same black stone top, two elegant walnut bar stools tucked "
        "under it. A large window on the back wall lets warm morning sunlight "
        "spill diagonally across the pale herringbone wood floor. Small details: "
        "wooden cutting board with fresh herbs on the island, a single ceramic "
        "coffee cup, a small potted olive plant. Everything spotless, magazine "
        "editorial mood."
    ),
    "bedroom": (
        "A serene modern bedroom. Two walls visible (back and left). Centered "
        "against the back wall a king-sized bed with soft ivory linen bedding, "
        "a warm oak headboard and two matching nightstands with brass table "
        "lamps. To the left a full-height oak wardrobe with matte black handles. "
        "A soft sage-green throw folded at the foot of the bed. A small "
        "abstract framed art above the headboard. Wide oak plank floor with "
        "a low-pile cream rug under the bed. Morning sunlight from the left."
    ),
    "living_room": (
        "A rich modern minimalist living room, densely furnished so the diorama "
        "reads as VISUALLY FULL from wall to floor (not sparse). Two walls "
        "visible: BACK wall and LEFT wall. Against the BACK wall: a large "
        "L-shaped sofa in warm cream boucle fabric with four plump linen "
        "cushions, a soft sage-green throw draped over one armrest, and above "
        "it a HORIZONTAL diptych of framed abstract art. In front of the sofa "
        "a low walnut coffee table with a stack of hardcover books, a matte "
        "black ceramic vase holding tall olive branches, and a small brass "
        "tray. To the RIGHT of the sofa a tall floor lamp with an ivory linen "
        "shade. Against the LEFT wall: a TALL floor-to-ceiling oak bookcase "
        "with neatly arranged books, small ceramics, and a couple of framed "
        "photos — this piece must extend high up the wall to match the "
        "vertical presence of a kitchen's cabinets or a bedroom's headboard. "
        "Below the bookcase a floating oak sideboard with a slim wall-mounted "
        "TV above it. A single walnut armchair angled towards the sofa. In "
        "the near corner a tall potted fig tree at the same height as the "
        "bookcase. Pale oak flooring with a soft low-pile cream area rug "
        "under the coffee table. Warm morning light from the left. All "
        "furniture must be SUBSTANTIAL and reach up the walls so the room "
        "silhouette fills its diamond FROM FLOOR TO WALL-TOP, matching the "
        "visual density of the bedroom and kitchen tiles in the same set."
    ),
    "bathroom": (
        "A serene modern bathroom. Two walls visible in tadelakt plaster. "
        "A freestanding oval matte-white bathtub against the back wall with a "
        "slim brushed-brass floor tap. To the left a walnut vanity with an "
        "integrated white ceramic sink, a round wall mirror above, brushed "
        "brass sconces. A walk-in shower area suggested by a glass partition. "
        "Micro-mosaic sage stone floor. Fluffy folded towel on the vanity, a "
        "small trailing plant. Soft daylight."
    ),
    "laundry": (
        "A dense modern laundry room. Two walls visible: BACK and LEFT. "
        "Against the BACK wall a stacked front-load washing machine + "
        "dryer set integrated into floor-to-ceiling warm oak cabinetry "
        "with matte black handles. A matte black stone countertop over "
        "the appliances serves as a folding surface. To the LEFT wall a "
        "full-height oak cabinet with linen storage, a woven laundry "
        "basket at floor level, a hanging rail with two linen shirts, a "
        "shelf with folded white towels, an amber glass detergent bottle, "
        "and a small trailing plant. Pale oak plank floor filling the "
        "entire diamond corner-to-corner. Warm morning sunlight from the "
        "left. Furniture must reach up the walls so the silhouette matches "
        "the visual density and wall-height of the bedroom and kitchen "
        "tiles in the same set. Exactly the same isometric camera and "
        "angle."
    ),
    "garage": (
        "A tidy modern residential single garage bay. Two walls visible: "
        "BACK and LEFT. Polished light-grey concrete floor extending "
        "corner-to-corner. Along the LEFT wall floor-to-ceiling matte-"
        "black perforated storage panels with neatly hung tools, a solid "
        "walnut workbench with a small toolbox, hooks with a folded "
        "linen apron. Against the BACK wall a tall oak shelving unit "
        "with labeled storage boxes, folded moving blankets, and a "
        "single stack of tires. A slim window on the back wall lets in "
        "soft daylight. Furniture must reach up the walls so the "
        "silhouette matches the visual density and wall-height of the "
        "bedroom and kitchen tiles in the same set. Exactly the same "
        "isometric camera and angle. Do NOT draw a car or vehicle."
    ),
    "garden": (
        "A calm outdoor garden patio corner. Pale limestone paving. A small "
        "walnut lounge chair with a linen cushion, a low round side table, a "
        "large potted olive tree, mediterranean shrubs, a small brass "
        "watering can. Soft morning sunlight from the left, low warm shadows."
    ),
    "balcony": (
        "A minimalist balcony corner. Warm terracotta tile floor. A slim iron "
        "railing along the back edge suggesting a city skyline gently blurred "
        "beyond. A single walnut bistro chair with a folded linen cushion, "
        "a small round bistro side table with a cup of coffee, two potted "
        "plants (olive and lavender). Warm morning light."
    ),
    "office": (
        "A dense modern home office. Two walls visible: BACK and LEFT. "
        "Composition must be SQUARE (1:1) — the room must fill both "
        "width and height equally, not landscape. Along the BACK wall a "
        "floor-to-ceiling oak bookcase reaching high up the wall with "
        "neatly arranged books, framed photos and small ceramics. Below "
        "the bookcase against the back wall a compact walnut writing desk "
        "with a slim ivory monitor, closed leather notebook, angled brass "
        "task lamp, ceramic mug, small potted olive plant. A tan leather "
        "ergonomic chair. Along the LEFT wall a matching floor-to-ceiling "
        "oak wardrobe/storage cabinet. Pale oak plank floor extending "
        "corner-to-corner over the entire diamond. Small sage-green "
        "area rug under the desk. Warm morning daylight from the left. "
        "Furniture must reach up the walls so the silhouette matches "
        "the visual density and wall-height of the bedroom and kitchen "
        "tiles in the same set. Exactly the same isometric camera and "
        "angle as bedroom.png. Square 1:1 frame — do NOT compose in "
        "landscape."
    ),
}


ASSETS_DIR = Path("/app/frontend/assets/rooms")
ASSETS_DIR.mkdir(parents=True, exist_ok=True)


async def generate_one(room: str, scale: str) -> Path:
    """Generate one PNG asset for a room at a given scale."""
    if room not in ROOM_PROMPTS:
        raise KeyError(f"Unknown room '{room}'")

    scale_hint = {
        "micro": "Top-down isometric FLOORPLAN TILE at pure 30-degree axonometric "
                 "angle. The whole tile IS the FLOOR of this room in warm oak / "
                 "ivory wood or appropriate flooring, extending edge-to-edge of a "
                 "perfect diamond (rhombus) shape that fills the frame corner-to-"
                 "corner. Interior furniture from the room description placed on "
                 "this floor tile. Absolutely NO exterior walls, NO ceiling, NO "
                 "picture frame, NO baseline, NO drop shadow, NO gradient border. "
                 "Interior partition walls only where furniture leans against them "
                 "(a headboard, a kitchen counter back-splash) — kept LOW so they "
                 "don't rise above furniture height. Furniture must never cross "
                 "the diamond edges. The tile must tessellate: multiple such tiles "
                 "placed adjacent must read as one continuous house floor without "
                 "visible seams. Transparent background outside the diamond shape.",
        "large": "Full-detail isometric diorama for the room detail hero. Wide "
                 "4:3 composition with breathing room and complete furniture.",
    }[scale]

    prompt = (
        f"{STYLE_LOCK}\n\n"
        f"ROOM: {ROOM_PROMPTS[room]}\n\n"
        f"SCALE: {scale_hint}"
    )

    chat = LlmChat(
        api_key=API_KEY,
        session_id=f"hometpm-room-{room}-{scale}",
        system_message="You are a premium interior-design 3D renderer.",
    )
    chat.with_model("gemini", "gemini-3.1-flash-image-preview").with_params(modalities=["image", "text"])

    msg = UserMessage(text=prompt)
    text, images = await chat.send_message_multimodal_response(msg)

    if not images:
        raise RuntimeError(f"No image returned for {room}/{scale}. Text: {text[:120]}")

    img = images[0]
    out_path = ASSETS_DIR / f"{room}_{scale}.png"
    with open(out_path, "wb") as fh:
        fh.write(base64.b64decode(img["data"]))
    return out_path


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--room", type=str, default=None, help="single room key")
    parser.add_argument("--all", action="store_true", help="generate every room")
    parser.add_argument("--scales", type=str, default="micro,large")
    args = parser.parse_args()

    scales = [s.strip() for s in args.scales.split(",") if s.strip()]

    if args.all:
        targets = list(ROOM_PROMPTS.keys())
    elif args.room:
        targets = [args.room]
    else:
        parser.error("Pass --room <key> or --all")

    for room in targets:
        for scale in scales:
            print(f"→ generating {room}/{scale} ...", flush=True)
            try:
                path = await generate_one(room, scale)
                size = path.stat().st_size
                print(f"  OK  {path.name}  ({size / 1024:.1f} KB)")
            except Exception as e:  # noqa: BLE001
                print(f"  FAIL {room}/{scale}: {e}")


if __name__ == "__main__":
    asyncio.run(main())

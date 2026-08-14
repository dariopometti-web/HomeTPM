"""Generate the HomeTPM app icon + branded assets.

Style — coherent with the mobile app's palette:
  - Brand green background (#248A59 ± soft gradient)
  - Rounded stylized "H" made of two vertical bars + a house-roof crossbar,
    hinting at both "H(ome)" and a small roof silhouette.
  - No text overlay (iOS home-screen renders the app name below the icon).
  - Cornerless RGBA — iOS/Android apply the platform-specific rounded mask.
"""
from PIL import Image, ImageDraw, ImageFilter
import os
import math

OUT = "/app/frontend/assets/images"
BRAND = (36, 138, 89, 255)         # #248A59 base
BRAND_DK = (25, 100, 63, 255)      # darker green for gradient bottom
BRAND_LT = (56, 175, 116, 255)     # lighter green for gradient top
WHITE = (255, 255, 255, 255)


def gradient_bg(size: int) -> Image.Image:
    """Vertical top-lighter → bottom-darker green gradient."""
    im = Image.new("RGBA", (size, size), BRAND)
    px = im.load()
    for y in range(size):
        t = y / (size - 1)
        r = int(BRAND_LT[0] * (1 - t) + BRAND_DK[0] * t)
        g = int(BRAND_LT[1] * (1 - t) + BRAND_DK[1] * t)
        b = int(BRAND_LT[2] * (1 - t) + BRAND_DK[2] * t)
        for x in range(size):
            px[x, y] = (r, g, b, 255)
    return im


def draw_home_mark(im: Image.Image, size: int) -> None:
    """Draw a minimalist house silhouette + horizontal 'floor line' underneath.
    Centered so the composition reads well on iOS home screen at any size."""
    d = ImageDraw.Draw(im)
    cx = size // 2
    cy = size // 2
    # Overall mark height = roof + body + gap + baseline
    roof_h = int(size * 0.16)
    body_h = int(size * 0.24)
    gap = int(size * 0.05)
    line_w = max(2, size // 96)
    mark_total_h = roof_h + body_h + gap + line_w
    top_y = cy - mark_total_h // 2
    # Roof triangle (wider than body for a friendlier silhouette).
    roof_w = int(size * 0.50)
    d.polygon([
        (cx - roof_w // 2, top_y + roof_h),
        (cx, top_y),
        (cx + roof_w // 2, top_y + roof_h),
    ], fill=WHITE)
    # Body rectangle sits directly below the roof (small overlap).
    body_w = int(size * 0.42)
    body_x = cx - body_w // 2
    body_y = top_y + roof_h - int(size * 0.01)
    d.rectangle([body_x, body_y, body_x + body_w, body_y + body_h], fill=WHITE)
    # Door — cutout in brand color (samples the gradient underneath).
    door_w = int(body_w * 0.30)
    door_h = int(body_h * 0.60)
    door_x = cx - door_w // 2
    door_y = body_y + body_h - door_h
    d.rectangle([door_x, door_y, door_x + door_w, door_y + door_h], fill=BRAND)
    # Baseline — soft underscore.
    line_y = body_y + body_h + gap
    line_len = int(size * 0.32)
    d.rectangle([cx - line_len // 2, line_y, cx + line_len // 2, line_y + line_w], fill=WHITE)


def build_icon(size: int) -> Image.Image:
    """Full square icon (no rounded corners — the OS applies the mask)."""
    im = gradient_bg(size)
    draw_home_mark(im, size)
    return im


def build_adaptive_foreground(size: int) -> Image.Image:
    """Android adaptive-icon foreground layer — transparent bg, mark centered
    with the mandatory 32% safe zone from each edge."""
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    inner = int(size * 0.68)
    inner_im = build_icon(inner)
    off = (size - inner) // 2
    im.paste(inner_im, (off, off), inner_im)
    return im


def build_splash(w: int, h: int) -> Image.Image:
    """Dark splash with a centred HomeTPM mark @ ~40% of the shortest side."""
    im = Image.new("RGBA", (w, h), (0, 0, 0, 255))
    mark_size = int(min(w, h) * 0.40)
    mark = build_icon(mark_size)
    # Round the mark corners softly (approximation).
    mask = Image.new("L", (mark_size, mark_size), 0)
    md = ImageDraw.Draw(mask)
    r = int(mark_size * 0.22)
    md.rounded_rectangle([0, 0, mark_size, mark_size], radius=r, fill=255)
    im.paste(mark, ((w - mark_size) // 2, (h - mark_size) // 2), mask)
    return im


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    # 1024×1024 iOS icon (also used as adaptive foreground base + Android
    # legacy icon.png)
    icon_1024 = build_icon(1024)
    icon_1024.save(f"{OUT}/icon.png")
    # Adaptive icon foreground (1024×1024, transparent bg, 68% safe zone).
    build_adaptive_foreground(1024).save(f"{OUT}/adaptive-icon.png")
    # Favicon (48×48 works fine for browser tabs).
    build_icon(48).save(f"{OUT}/favicon.png")
    # Splash + sign-in art (portrait phone).
    build_splash(1080, 1920).save(f"{OUT}/splash-image.png")
    # Sign-in in-app logo (transparent bg, so the ring behind it shows through).
    build_adaptive_foreground(1024).save(f"{OUT}/app-image.png")
    print("HomeTPM logo assets regenerated:")
    for f in ("icon.png", "adaptive-icon.png", "favicon.png", "splash-image.png", "app-image.png"):
        p = f"{OUT}/{f}"
        print(f"  {f}: {os.path.getsize(p)} bytes")


if __name__ == "__main__":
    main()

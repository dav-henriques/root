"""Generate ROOT app icons (graphite face, machined ring, Akai-red button). Run: python3 scripts/make-icons.py"""
import math
from PIL import Image, ImageDraw, ImageFilter

S = 2048  # supersampled canvas


def icon(full_bleed: bool, maskable: bool = False) -> Image.Image:
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Face: vertical graphite gradient
    face = Image.new("RGBA", (S, S))
    fd = ImageDraw.Draw(face)
    for y in range(S):
        t = y / S
        c = int(30 - 14 * t)
        fd.line([(0, y), (S, y)], fill=(c, c, c + 2, 255))
    mask = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask)
    if full_bleed:
        md.rectangle([0, 0, S, S], fill=255)
    else:
        md.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.225), fill=255)
    img.paste(face, (0, 0), mask)

    cx = cy = S / 2
    scale = 0.78 if maskable else 1.0
    R_ring = S * 0.30 * scale
    R_core = S * 0.205 * scale

    # Drop shadow under the ring
    sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse([cx - R_ring, cy - R_ring + S * 0.03, cx + R_ring, cy + R_ring + S * 0.03], fill=(0, 0, 0, 170))
    sh = sh.filter(ImageFilter.GaussianBlur(S * 0.03))
    img.alpha_composite(sh)

    # Machined ring: conic brushed metal
    ring = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    rp = ring.load()
    x0, x1 = int(cx - R_ring), int(cx + R_ring)
    for y in range(x0, x1):
        for x in range(x0, x1):
            dx, dy = x - cx, y - cy
            r = math.hypot(dx, dy)
            if r <= R_ring:
                a = math.atan2(dy, dx)
                v = 0.5 + 0.5 * math.cos(2 * a + 0.9) * 0.6 + 0.12 * math.cos(6 * a)
                g = int(40 + 70 * v)
                rp[x, y] = (g, g, g + 3, 255)
    img.alpha_composite(ring)
    # Inner well
    R_well = R_ring * 0.84
    d = ImageDraw.Draw(img)
    d.ellipse([cx - R_well, cy - R_well, cx + R_well, cy + R_well], fill=(11, 11, 12, 255))

    # Core glow
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse([cx - R_core * 1.15, cy - R_core * 1.15, cx + R_core * 1.15, cy + R_core * 1.15], fill=(232, 33, 43, 120))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.03))
    img.alpha_composite(glow)

    # Red core: radial gradient (highlight top-left)
    core = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    cp = core.load()
    hx, hy = cx - R_core * 0.3, cy - R_core * 0.5
    for y in range(int(cy - R_core), int(cy + R_core) + 1):
        for x in range(int(cx - R_core), int(cx + R_core) + 1):
            if math.hypot(x - cx, y - cy) <= R_core:
                t = min(1.0, math.hypot(x - hx, y - hy) / (R_core * 1.9))
                r = int(255 * (1 - t) + 160 * t)
                g = int(80 * (1 - t) + 16 * t)
                b = int(86 * (1 - t) + 24 * t)
                cp[x, y] = (r, g, b, 255)
    img.alpha_composite(core)
    return img


def save(img, size, path):
    img.resize((size, size), Image.LANCZOS).save(path, optimize=True)


base_round = icon(full_bleed=False)
base_square = icon(full_bleed=True)
mask_square = icon(full_bleed=True, maskable=True)
save(base_round, 192, "public/icons/icon-192.png")
save(base_round, 512, "public/icons/icon-512.png")
save(mask_square, 512, "public/icons/icon-maskable-512.png")
save(base_square.convert("RGB"), 180, "public/icons/apple-touch-icon.png")
print("icons written")

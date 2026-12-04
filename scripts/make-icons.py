"""Generate flat ROOT app icons: solid dark tile, white ring, solid red button. Run: python3 scripts/make-icons.py"""
from PIL import Image, ImageDraw

S = 2048
BG = (28, 28, 30, 255)
RED = (255, 45, 58, 255)
WHITE = (255, 255, 255, 255)


def icon(rounded: bool, scale: float = 1.0) -> Image.Image:
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.225), fill=BG)
    else:
        d.rectangle([0, 0, S, S], fill=BG)
    c = S / 2
    r_ring = S * 0.30 * scale
    ring_w = S * 0.032 * scale
    r_core = S * 0.235 * scale
    d.ellipse([c - r_ring, c - r_ring, c + r_ring, c + r_ring], fill=WHITE)
    d.ellipse([c - r_ring + ring_w, c - r_ring + ring_w, c + r_ring - ring_w, c + r_ring - ring_w], fill=BG)
    d.ellipse([c - r_core, c - r_core, c + r_core, c + r_core], fill=RED)
    return img


def save(img, size, path):
    img.resize((size, size), Image.LANCZOS).save(path, optimize=True)


save(icon(True), 192, "public/icons/icon-192.png")
save(icon(True), 512, "public/icons/icon-512.png")
save(icon(False, 0.78), 512, "public/icons/icon-maskable-512.png")
save(icon(False).convert("RGB"), 180, "public/icons/apple-touch-icon.png")
print("icons written")

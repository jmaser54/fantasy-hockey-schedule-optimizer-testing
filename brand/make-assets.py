#!/usr/bin/env python3
"""
Builds every Playoff Planner logo asset from the approved source image (brand/playoff-planner-logo-original.jpeg, 1206x1198 JPEG, black artwork on an opaque
white background, kept byte-for-byte as supplied). Nothing is redrawn, traced, recolored or stretched: each asset is the supplied artwork cropped to its ink
box and resampled (Lanczos, always downscaling) onto the canvas the asset needs. Run from the repository root:  python3 brand/make-assets.py

- Header (src/assets/playoff-planner-logo.webp / .png): the artwork alone on a transparent background. Its alpha is the artwork's own darkness
  (alpha = 255 - gray, after the same pure white / pure black snapping). The art is solid black, so on a white page it
  is the same pixels as the source; the site is light-only.
- Icons, Apple touch icon and the social image: the artwork on the source's own white background, centered, with only the padding each use needs.
  (An opaque white square keeps the symbol visible in dark browser tabs and is what iOS requires; the source background is white.)
"""
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'brand' / 'playoff-planner-logo-original.jpeg'
PUB = ROOT / 'public'
ASSETS = ROOT / 'src' / 'assets'

src = Image.open(SRC).convert('L')
gray = np.asarray(src)
ys, xs = np.where(gray < 250)  # the ink box, including its anti-aliased edge
box = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
art = src.crop(box)  # grayscale artwork, 1096 x 990 here
# The JPEG's white is 254 and carries faint noise near the edges; snap values within 6 levels of pure white or black to them (a plain levels clip, no shape
# changes) so the artwork's box does not show as a faint rectangle on a pure white canvas.
art = Image.fromarray(np.clip((np.asarray(art).astype(float) - 6) / (249 - 6) * 255, 0, 255).round().astype(np.uint8))
AW, AH = art.size
print(f'source {src.size}, ink box {box} -> artwork {AW}x{AH} (ratio {AW / AH:.4f})')

def alpha_symbol(width: int) -> Image.Image:
    """The artwork as black on transparent, `width` px wide (height from the artwork's own ratio)."""
    h = round(width * AH / AW)
    g = np.asarray(art.resize((width, h), Image.LANCZOS)).astype(float)
    a = 255 - g
    out = np.zeros((h, width, 4), dtype=np.uint8)
    out[..., 3] = a.round().astype(np.uint8)
    return Image.fromarray(out, 'RGBA')

def on_white(canvas: tuple[int, int], symbol_width: int) -> Image.Image:
    """The artwork, `symbol_width` px wide, centered on a white canvas (the source's background)."""
    h = round(symbol_width * AH / AW)
    sym = art.resize((symbol_width, h), Image.LANCZOS)
    img = Image.new('L', canvas, 255)
    img.paste(sym, ((canvas[0] - symbol_width) // 2, (canvas[1] - h) // 2))
    return img.convert('RGB')

def square(size: int, fraction: float) -> Image.Image:
    return on_white((size, size), max(1, round(size * fraction)))

# Header: 4x the 36px box height (never upscaled: the artwork is 990px tall).
HEADER_H = 144
hw = round(HEADER_H * AW / AH)
header = alpha_symbol(hw)
header.save(ASSETS / 'playoff-planner-logo.png', optimize=True)
header.save(ASSETS / 'playoff-planner-logo.webp', lossless=True, quality=100, method=6)

# Favicons (symbol 92% of the square), ICO with all three sizes.
for s in (16, 32, 48):
    square(s, 0.92).save(PUB / f'favicon-{s}x{s}.png', optimize=True)
# favicon.ico holds each size drawn at that size (PNG-compressed frames, written by hand because Pillow would scale every frame from one image).
import io, struct
frames = []
for s in (16, 32, 48):
    buf = io.BytesIO()
    Image.open(PUB / f'favicon-{s}x{s}.png').save(buf, format='PNG', optimize=True)
    frames.append((s, buf.getvalue()))
ico = struct.pack('<HHH', 0, 1, len(frames))
offset = 6 + 16 * len(frames)
for s, data in frames:
    ico += struct.pack('<BBBBHHII', s, s, 0, 0, 1, 32, len(data), offset)
    offset += len(data)
(PUB / 'favicon.ico').write_bytes(ico + b''.join(d for _, d in frames))

# Apple touch icon (iOS rounds the corners itself and needs an opaque square), web app icons, and a maskable icon
# (the same artwork, small enough to stay inside the 80% safe circle Android masks to: width 0.58 of the square).
square(180, 0.78).save(PUB / 'apple-touch-icon.png', optimize=True)
square(192, 0.84).save(PUB / 'icon-192.png', optimize=True)
square(512, 0.84).save(PUB / 'icon-512.png', optimize=True)
square(512, 0.58).save(PUB / 'icon-maskable-512.png', optimize=True)

# Social sharing image 1200x630 (Open Graph / Twitter large card): the artwork centered on white, 72% of the height.
og_h = round(630 * 0.72)
on_white((1200, 630), round(og_h * AW / AH)).save(PUB / 'og-image.png', optimize=True)
print('done')

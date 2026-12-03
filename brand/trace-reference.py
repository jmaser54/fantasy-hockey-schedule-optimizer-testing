#!/usr/bin/env python3
"""
One-time vectorization of the approved CalendarStick V1 reference (brand/calendarstick-v1-reference.jpg, 614x705 JPEG, kept as supplied) into the canonical
SVG. Run from the repository root:  pip install potracer numpy pillow && python3 brand/trace-reference.py

The reference is upsampled 4x and lightly blurred, thresholded at 50% and traced with potrace (smooth curves, no redrawing), so the silhouette, the
ring gaps, the six date squares, the stick's halo and the blade stripes are the reference's own. The tracer's path is written once (13 closed contours,
even-odd fill, solid black). It also writes two compositions of that same path (only the viewBox differs; the shape is never scaled, stretched or edited):
  brand/calendarstick-v1.svg            canonical: transparent, square, optically centered, with even whitespace (used for the PNGs, icons and social image)
  src/assets/calendarstick-mark.svg     the header mark: the ink box plus 1 unit, nothing else, so it aligns exactly with the wordmark
Optical centering: the artwork is heavier at the lower left (calendar body and blade) than at the upper right (the thin stick), so its center of mass sits
left of and below its bounding-box center. The canvas is centered on the halfway point between the bounding-box center and the center of mass, which
moves the artwork slightly right and up from a purely mathematical centering.
"""
from pathlib import Path
import numpy as np
import potrace
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
S = 4
im = Image.open(ROOT / 'brand' / 'calendarstick-v1-reference.jpg').convert('L')
im = im.resize((im.width * S, im.height * S), Image.LANCZOS).filter(ImageFilter.GaussianBlur(2.2))
ink = np.asarray(im) < 128
ys, xs = np.where(ink)
x0, x1, y0, y1 = xs.min() / S, (xs.max() + 1) / S, ys.min() / S, (ys.max() + 1) / S  # ink box in reference units
cx, cy = xs.mean() / S, ys.mean() / S  # center of mass

pt = lambda p: f'{p.x / S:.1f} {p.y / S:.1f}'
d = []
for c in potrace.Bitmap(~ink).trace(turdsize=200, alphamax=1.0, opticurve=True, opttolerance=0.6):
    d.append('M' + pt(c.start_point))
    for s in c.segments:
        d.append(('L' + pt(s.c) + 'L' + pt(s.end_point)) if s.is_corner else ('C' + pt(s.c1) + ' ' + pt(s.c2) + ' ' + pt(s.end_point)))
    d.append('Z')
path = ''.join(d)

def svg(vb, title):
    x, y, w, h = vb
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.1f}" height="{h:.1f}" viewBox="{x:.1f} {y:.1f} {w:.1f} {h:.1f}" role="img" aria-label="{title}">\n'
            f'<title>{title}</title>\n<path fill="#000" fill-rule="evenodd" d="{path}"/>\n</svg>\n')

# canonical: square, ink's long side = 84% of the canvas, centered on the optical center
ox, oy = ((x0 + x1) / 2 + cx) / 2, ((y0 + y1) / 2 + cy) / 2
side = (x1 - x0) / 0.84
(ROOT / 'brand' / 'calendarstick-v1.svg').write_text(svg((ox - side / 2, oy - side / 2, side, side), 'Playoff Planner logo'))
# header mark: the ink box plus 1 unit
(ROOT / 'src' / 'assets').mkdir(exist_ok=True)
(ROOT / 'src' / 'assets' / 'calendarstick-mark.svg').write_text(svg((x0 - 1, y0 - 1, x1 - x0 + 2, y1 - y0 + 2), 'Playoff Planner logo'))
print(f'ink box {x0:.1f},{y0:.1f} to {x1:.1f},{y1:.1f}; mass center {cx:.1f},{cy:.1f}; optical center {ox:.1f},{oy:.1f}; canvas {side:.1f}')

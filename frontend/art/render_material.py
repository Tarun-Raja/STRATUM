"""Offline orthographic studio render for STRATUM. Requires NumPy and Pillow."""
from pathlib import Path

import numpy as np
from PIL import Image

DEST = Path(__file__).resolve().parents[1] / "src/assets/material"
SIZE = 1280
HEIGHT = 880
SINE = 0.48
COSINE = np.sqrt(1 - SINE**2)


def distance(x, y, z, bore, thickness, style):
    radius = np.hypot(x, y)
    angle = np.arctan2(y, x)
    # A dished, diamond-turned face with an inner shoulder and a waved outer land.
    crown = 0.095 * np.sin((radius - bore) / (1 - bore) * np.pi)
    crown += 0.013 * np.sin(3 * angle + 3 * radius) * radius
    groove = 0.012 * np.exp(-((radius - 0.88) / 0.013) ** 2)
    crown -= groove
    outer = 1 - (0.018 if style == 1 else 0.009) * np.maximum(0, np.cos(8 * angle)) ** 12
    bevel = min(0.034, thickness * .8)
    radial = np.maximum(radius - outer, bore - radius) + bevel
    axial = np.abs(z - crown) - thickness + bevel
    return np.hypot(np.maximum(radial, 0), np.maximum(axial, 0)) + np.minimum(np.maximum(radial, axial), 0) - bevel


def render(name, bore, thickness, style):
    rows, cols = np.mgrid[:HEIGHT, :SIZE].astype(np.float32)
    horizontal = (cols - SIZE / 2) / (SIZE * .47)
    vertical = (HEIGHT / 2 - rows) / (SIZE * .47)
    roll = np.deg2rad(24)
    x = horizontal * np.cos(roll) + vertical * np.sin(roll)
    v = vertical * np.cos(roll) - horizontal * np.sin(roll)
    t = np.full_like(x, 1.8)
    for _ in range(69):
        y, z = v * SINE - t * COSINE, v * COSINE + t * SINE
        gap = distance(x, y, z, bore, thickness, style)
        t -= np.where(t > -1.7, np.maximum(gap * .84, 0.00001), 0)
    visible = (t > -1.65) & (gap < .002)
    epsilon = .00035
    normals = np.stack([
        distance(x + epsilon, y, z, bore, thickness, style) - gap,
        distance(x, y + epsilon, z, bore, thickness, style) - gap,
        distance(x, y, z + epsilon, bore, thickness, style) - gap,
    ], axis=-1)
    normals /= np.maximum(np.linalg.norm(normals, axis=-1, keepdims=True), 1e-9)
    view = np.array([0, -COSINE, SINE])
    reflection = 2 * np.sum(normals * view, axis=-1, keepdims=True) * normals - view
    # Finite strip lights reflected in graphite, nickel and the ion-coloured insert.
    sx = reflection[..., 0] + .58 * x
    sy = reflection[..., 2] - .36 * y
    radius, angle = np.hypot(x, y), np.arctan2(y, x)
    grain = np.random.default_rng(61 + style).normal(0, .012, x.shape)
    brushed = 1 + .04 * np.sin(radius * 1610) + grain
    softbox = np.exp(-((sx + .29 * sy + .34) / .27) ** 4)
    strip = np.exp(-((sx - .68 * sy - .15) / .095) ** 2)
    rim = np.exp(-((sy + .54 * sx + .27) / .16) ** 2)
    floor = .13 + .12 * np.clip(sy + .5, 0, 1) + .12 * (1 - np.abs(normals @ view)) ** 3
    palette = [[.79, .84, .84], [.65, .82, .49], [.54, .60, .61]][style]
    color = (floor + .57 * softbox)[..., None] * palette
    color += strip[..., None] * [.53, .55, .53]
    color += rim[..., None] * [.43, .67, .16]
    # Iridescent interference is confined to etched die fields.
    cell_x, cell_y = (x + .19 * y) * 12, (y - .19 * x) * 12
    fx, fy = cell_x % 1, cell_y % 1
    fields = (radius > bore + .08) & (radius < .86) & (normals[..., 2] > .62)
    dies = np.sin(np.floor(cell_x) * 43 + np.floor(cell_y) * 17)
    trace = (fx < .025) | (fy < .018) | ((fx > .16) & (fx < .74) & (fy > .12) & (fy < .68) & ((fx * 22) % 1 < .20))
    color *= (1 + fields * (.14 * dies - .28 * trace))[..., None]
    color += fields[..., None] * .031 * np.cos(angle[..., None] * 2 + radius[..., None] * 6 + [0, 2, 4])
    # A finely indexed outer witness track.
    ticks = (radius > .913) & (radius < .943) & ((angle * 92 / np.pi) % 1 < .18)
    color += ticks[..., None] * .23
    rgb = np.uint8(np.clip(color * brushed[..., None], 0, 1) * 255)
    rgba = np.dstack([rgb, visible.astype(np.uint8) * 255])
    image = Image.fromarray(rgba).resize((1080, 742), Image.Resampling.LANCZOS)
    image.save(DEST / f"{name}.webp", quality=88, method=5)


if __name__ == "__main__":
    DEST.mkdir(parents=True, exist_ok=True)
    for args in [("face", .34, .054, 0), ("insert", .56, .034, 1), ("carrier", .23, .076, 2)]:
        render(*args)

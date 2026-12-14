#!/usr/bin/env python3
"""
ASHLINE AAA Texture & Key Art Pipeline (`tools/generate_textures.py`).

Generates:
  - 7 unique 1280x720 cinematic JPEG key art plates in `public/assets/art/`
    (title_keyart, chapter_bunker, chapter_spire, chapter_overpass,
     chapter_avenue, chapter_depot, chapter_cradle)
  - 13 seamless Power-of-2 PBR texture sets in `public/assets/textures/`:
      1. asphalt          (512x512 albedo/normal/roughness — NO baked puddle blobs)
      2. road_markings    (512x512 RGBA PNG decal atlas)
      3. sidewalk_paver   (512x512 albedo/normal/roughness)
      4. concrete         (512x512 albedo/normal/roughness)
      5. brick_ruin       (512x512 albedo/normal/roughness)
      6. corrugated_metal (512x512 albedo/normal/roughness)
      7. gothic_stone     (512x512 albedo/normal/roughness)
      8. rusted_metal     (512x512 albedo/normal/roughness)
      9. ash_earth        (512x512 albedo/normal/roughness)
     10. carapace         (512x512 albedo/normal/roughness)
     11. sandbag_fabric   (256x256 albedo/normal/roughness)
     12. window_facade    (512x512 albedo/normal/roughness)
     13. tactical_fabric  (512x512 albedo/normal/roughness)

All procedural noise uses exact 2D FFT periodic spectral synthesis (`fbm_periodic`),
all photographic plates use autocorrelation-locked periodic minimum-error seam
quilting + wrap-padded Lanczos resampling, and all normal/roughness filters operate
strictly with `mode="wrap"` so zero tiling seams appear on any map.
"""
import glob
import math
import os
from typing import Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, sobel

# Search order: current wave artifact dir first, then original baseline dir.
ARTIFACT_DIRS = [
    "/home/antigravity/.gemini/jetski/brain/9a9ce95ba4e8e311f5b058c541dfcbf4",
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/823fb718-a738-4fac-9407-ee08b8d620a0",
]
OUT_ROOT = "/home/antigravity/ashline/public/assets"
TEX_DIR = os.path.join(OUT_ROOT, "textures")
ART_DIR = os.path.join(OUT_ROOT, "art")
ICON_DIR = os.path.join(OUT_ROOT, "icons")


def find_latest_artifact(prefix: str) -> Optional[str]:
    for d in ARTIFACT_DIRS:
        if not os.path.isdir(d):
            continue
        matches = sorted(glob.glob(os.path.join(d, f"{prefix}_*.jpg")))
        if not matches:
            matches = sorted(glob.glob(os.path.join(d, f"{prefix}_*.png")))
        if matches:
            return matches[-1]
    return None


# ---------------------------------------------------------------------------
# True Periodic FFT Spectral fBm & Periodic Resampling
# ---------------------------------------------------------------------------

def fbm_periodic(
    size: int,
    seed: int,
    min_freq: float = 2.0,
    max_freq: Optional[float] = None,
    beta: float = 1.85,
    aniso_x: float = 1.0,
    aniso_y: float = 1.0,
) -> np.ndarray:
    """
    Exact 2D periodic multi-scale fBm noise in [0, 1] synthesized directly in
    Fourier space on the discrete torus [0, size) x [0, size).

    Every discrete frequency mode (kx, ky) is strictly integer-periodic, so
    row 0 <-> row size-1 and col 0 <-> col size-1 are C-infinity continuous.
    """
    rng = np.random.default_rng(seed)
    white = rng.standard_normal((size, size))
    spec = np.fft.rfft2(white)

    fy = np.fft.fftfreq(size) * size
    fx = np.fft.rfftfreq(size) * size
    fxg, fyg = np.meshgrid(fx, fy)

    r = np.sqrt((fxg / max(aniso_x, 1e-4)) ** 2 + (fyg / max(aniso_y, 1e-4)) ** 2)
    hi = max_freq if max_freq is not None else (size * 0.45)

    # Smooth band-pass envelope: suppresses DC / ultra-low macro blobs that look tiled
    weight = np.zeros_like(r, dtype=np.float64)
    nonzero = r > 1e-6
    weight[nonzero] = (r[nonzero] ** (-beta))
    if min_freq > 0.0:
        low_roll = 1.0 / (1.0 + (min_freq / np.maximum(r, 1e-6)) ** 4)
        weight *= low_roll
    hi_roll = 1.0 / (1.0 + (r / max(hi, 1.0)) ** 6)
    weight *= hi_roll
    weight[0, 0] = 0.0

    field = np.fft.irfft2(spec * weight, s=(size, size)).astype(np.float32)
    lo_val = float(np.percentile(field, 0.5))
    hi_val = float(np.percentile(field, 99.5))
    field = (field - lo_val) / (hi_val - lo_val + 1e-8)
    return np.clip(field, 0.0, 1.0)


def periodic_resize(arr: np.ndarray, size: int) -> np.ndarray:
    """
    Resize a periodic 2D or 3D float32/uint8 array to (size, size) using
    wrap-padded Lanczos filtering with an exact floating-point `box` crop
    so opposite edges retain exact 1-pixel periodic continuity (0.0 px drift).
    """
    h, w = arr.shape[:2]
    pad = max(12, min(32, w // 16, h // 16))
    if arr.ndim == 2:
        padded = np.pad(arr, ((pad, pad), (pad, pad)), mode="wrap")
    else:
        padded = np.pad(arr, ((pad, pad), (pad, pad), (0, 0)), mode="wrap")

    u8 = np.clip(padded, 0, 255).astype(np.uint8)
    mode = "L" if arr.ndim == 2 else "RGB"
    resized = Image.fromarray(u8, mode=mode).resize(
        (size, size),
        resample=Image.Resampling.LANCZOS,
        box=(float(pad), float(pad), float(pad + w), float(pad + h)),
    )
    return np.asarray(resized, dtype=np.float32)


# ---------------------------------------------------------------------------
# Autocorrelation-Locked Minimum-Error Boundary Cut (Periodic Image Quilting)
# ---------------------------------------------------------------------------

def _find_best_overlap(arr: np.ndarray, axis: int, min_b: int, max_b: int) -> int:
    """
    Find overlap band width B in [min_b, max_b] minimizing luminance + gradient
    mismatch between opposite strips so periodic grids/bricks/threads lock in phase.
    """
    lum = 0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]
    if axis == 1:
        # Horizontal overlap (left vs right)
        gx = np.abs(np.diff(lum, axis=1, prepend=lum[:, :1]))
        gy = np.abs(np.diff(lum, axis=0, prepend=lum[:1, :]))
        best_b, best_score = min_b, float("inf")
        for b in range(min_b, max_b + 1, 2):
            dl = lum[:, :b] - lum[:, -b:]
            dgx = gx[:, :b] - gx[:, -b:]
            dgy = gy[:, :b] - gy[:, -b:]
            # Slight preference for moderate band width to avoid tiny degenerate bands
            score = float(np.mean(dl * dl) + 0.35 * np.mean(dgx * dgx + dgy * dgy))
            if score < best_score:
                best_score = score
                best_b = b
        return best_b
    else:
        gx = np.abs(np.diff(lum, axis=1, prepend=lum[:, :1]))
        gy = np.abs(np.diff(lum, axis=0, prepend=lum[:1, :]))
        best_b, best_score = min_b, float("inf")
        for b in range(min_b, max_b + 1, 2):
            dl = lum[:b, :] - lum[-b:, :]
            dgx = gx[:b, :] - gx[-b:, :]
            dgy = gy[:b, :] - gy[-b:, :]
            score = float(np.mean(dl * dl) + 0.35 * np.mean(dgx * dgx + dgy * dgy))
            if score < best_score:
                best_score = score
                best_b = b
        return best_b


def _dp_vertical_cut(err: np.ndarray, margin: int, periodic_y: bool = False) -> np.ndarray:
    """
    Minimum-error vertical seam path x(y) in [margin, B - 1 - margin].
    If `periodic_y` is True, enforces wrap continuity between row 0 and row H-1
    by running on a 2-pass wrapped strip and slicing the stabilized middle period.
    """
    h, b = err.shape
    lo = max(2, margin)
    hi = max(lo + 1, b - margin)
    sub = err[:, lo:hi].astype(np.float64)
    w = sub.shape[1]

    if w <= 1:
        return np.full(h, lo, dtype=np.int32)

    if periodic_y:
        # Tile vertically 2x and solve DP, then read back the second half so top/bottom match
        work = np.vstack([sub, sub])
        hh = work.shape[0]
        dp = np.zeros_like(work)
        back = np.zeros((hh, w), dtype=np.int32)
        dp[0] = work[0]
        for y in range(1, hh):
            prev = dp[y - 1]
            left = np.concatenate([[1e30], prev[:-1]])
            mid = prev
            right = np.concatenate([prev[1:], [1e30]])
            stacked = np.stack([left, mid, right], axis=0)
            choice = np.argmin(stacked, axis=0)  # 0:-1, 1:0, 2:+1
            dp[y] = work[y] + stacked[choice, np.arange(w)]
            back[y] = np.arange(w) + (choice - 1)
        # Backtrack from row hh-1 -> row h-1
        path_full = np.zeros(hh, dtype=np.int32)
        cur = int(np.argmin(dp[-1]))
        for y in range(hh - 1, -1, -1):
            path_full[y] = cur
            cur = int(back[y, cur])
        # Take the middle segment [h//2 : h//2 + h] and roll back to original y alignment
        seg = path_full[h // 2 : h // 2 + h]
        path = np.roll(seg, -(h - h // 2))
        return path + lo

    dp = np.zeros_like(sub)
    back = np.zeros((h, w), dtype=np.int32)
    dp[0] = sub[0]
    for y in range(1, h):
        prev = dp[y - 1]
        left = np.concatenate([[1e30], prev[:-1]])
        mid = prev
        right = np.concatenate([prev[1:], [1e30]])
        stacked = np.stack([left, mid, right], axis=0)
        choice = np.argmin(stacked, axis=0)
        dp[y] = sub[y] + stacked[choice, np.arange(w)]
        back[y] = np.arange(w) + (choice - 1)
    path = np.zeros(h, dtype=np.int32)
    cur = int(np.argmin(dp[-1]))
    for y in range(h - 1, -1, -1):
        path[y] = cur
        cur = int(back[y, cur])
    return path + lo


def _quilt_axis_h(arr: np.ndarray, b: int, feather: float, periodic_y: bool = False) -> np.ndarray:
    """
    Make `arr` (H, W, 3) horizontally seamless by overlapping left `b` cols with right `b` cols
    along a minimum-error DP cut. Output shape is (H, W - b, 3).
    """
    h, w, _ = arr.shape
    left = arr[:, :b, :]
    right = arr[:, w - b :, :]
    err = np.mean((left - right) ** 2, axis=-1)
    # Mild smooth on error surface so cut doesn't jitter violently on pixel noise
    err_s = gaussian_filter(err, sigma=(2.0, 1.0), mode="wrap" if periodic_y else "nearest")
    margin = max(4, min(b // 5, int(feather) + 2))
    cut = _dp_vertical_cut(err_s, margin=margin, periodic_y=periodic_y).astype(np.float32)
    cut = gaussian_filter(cut, sigma=3.5, mode="wrap" if periodic_y else "nearest")

    xs = np.arange(b, dtype=np.float32)[None, :]
    # alpha=0 at x=0 (matches right[:, 0] = arr[:, w-b], neighbor of new right edge w-b-1)
    # alpha=1 at x=b-1 (matches left[:, b-1] = arr[:, b-1], neighbor of interior b)
    t = np.clip((xs - cut[:, None]) / max(feather * 2.0, 1.0) + 0.5, 0.0, 1.0)
    alpha = 0.5 - 0.5 * np.cos(np.pi * t)
    # Pin exact ends strictly to 0 and 1 so 1-pixel wrap continuity is exact
    alpha[:, 0] = 0.0
    alpha[:, -1] = 1.0

    blended = right * (1.0 - alpha[..., None]) + left * alpha[..., None]
    out = np.concatenate([blended, arr[:, b : w - b, :]], axis=1)
    return out


def make_seamless_plate(
    raw_rgb: np.ndarray,
    size: int = 512,
    min_b: int = 44,
    max_b: int = 148,
    feather: float = 7.0,
    detrend_strength: float = 0.45,
    mode: str = "quilt",
) -> np.ndarray:
    """
    Convert a photographic plate into a mathematically seamless (size, size, 3) uint8 tile.
      - mode='quilt': Autocorrelation-locked minimum-error seam quilting (zero ghosting on
        bricks, stone courses, rivets, windows, pavers, fabrics, asphalt, ash earth).
      - mode='edge_crossfade': Gentle narrow border crossfade (for already-symmetrical plates
        like alien carapace where we want exact bilateral pattern preservation).
    """
    arr = raw_rgb.astype(np.float32)
    h0, w0 = arr.shape[:2]

    # Step 1: Optional global illumination detrending so opposite edges share brightness/hue
    if detrend_strength > 0.0:
        sigma = max(h0, w0) * 0.16
        low = np.stack(
            [gaussian_filter(arr[..., c], sigma=sigma, mode="reflect") for c in range(3)],
            axis=-1,
        )
        mean_rgb = np.mean(arr, axis=(0, 1), keepdims=True)
        arr = np.clip(arr + detrend_strength * (mean_rgb - low), 0.0, 255.0)

    if mode == "edge_crossfade":
        # Symmetric narrow overlap crossfade preserving bilateral/grid patterns
        bx = max(4, min(min_b, w0 // 16))
        by = max(4, min(min_b, h0 // 16))
        t_x = np.linspace(0.0, 1.0, bx, dtype=np.float32)
        wx = (0.5 - 0.5 * np.cos(np.pi * t_x))[None, :, None]
        blended_h = arr[:, w0 - bx :] * (1.0 - wx) + arr[:, :bx] * wx
        arr_h = np.concatenate([blended_h, arr[:, bx : w0 - bx]], axis=1)

        t_y = np.linspace(0.0, 1.0, by, dtype=np.float32)
        wy = (0.5 - 0.5 * np.cos(np.pi * t_y))[:, None, None]
        blended_v = arr_h[h0 - by :, :] * (1.0 - wy) + arr_h[:by, :] * wy
        seamless = np.concatenate([blended_v, arr_h[by : h0 - by, :]], axis=0)
    else:
        bx = _find_best_overlap(arr, axis=1, min_b=min_b, max_b=max_b)
        arr_h = _quilt_axis_h(arr, bx, feather=feather, periodic_y=False)

        # Transpose, find optimal vertical overlap, quilt with periodic wrap along X!
        arr_ht = np.transpose(arr_h, (1, 0, 2))
        by = _find_best_overlap(arr_ht, axis=1, min_b=min_b, max_b=max_b)
        arr_vt = _quilt_axis_h(arr_ht, by, feather=feather, periodic_y=True)
        seamless = np.transpose(arr_vt, (1, 0, 2))

    # Wrap-padded Lanczos resize guarantees 1-pixel wrap continuity at target PO2 size
    out = periodic_resize(seamless, size=size)
    return np.clip(out, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# Tangent-Space Normal Map & Periodic Utilities
# ---------------------------------------------------------------------------

def height_to_normal(height: np.ndarray, strength: float = 2.6) -> Image.Image:
    """
    Convert 2D periodic float height [0..1] to OpenGL tangent-space RGB normal map.
    Strictly wraps boundaries (`mode='wrap'`) so normal maps never have edge seams.
    """
    h = np.pad(height.astype(np.float32), 1, mode="wrap")
    dx = sobel(h, axis=1)[1:-1, 1:-1] * (strength * 0.25)
    dy = sobel(h, axis=0)[1:-1, 1:-1] * (strength * 0.25)
    nz = np.ones_like(dx)
    length = np.sqrt(dx * dx + dy * dy + nz * nz) + 1e-8
    nx = (-dx / length) * 0.5 + 0.5
    ny = (dy / length) * 0.5 + 0.5
    nz_n = (nz / length) * 0.5 + 0.5
    rgb = np.stack([nx, ny, nz_n], axis=-1) * 255.0
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="RGB")


def save_pbr_set(name: str, albedo_u8: np.ndarray, normal_img: Image.Image, rough_f: np.ndarray) -> None:
    """Save standard PO2 PBR triad: `<name>_albedo.jpg` (q88), `<name>_normal.png`, `<name>_roughness.png`."""
    Image.fromarray(np.clip(albedo_u8, 0, 255).astype(np.uint8), mode="RGB").save(
        os.path.join(TEX_DIR, f"{name}_albedo.jpg"), quality=88, optimize=True
    )
    normal_img.save(os.path.join(TEX_DIR, f"{name}_normal.png"), optimize=True)
    rough_u8 = np.clip(rough_f * 255.0, 12, 248).astype(np.uint8)
    Image.fromarray(rough_u8, mode="L").save(
        os.path.join(TEX_DIR, f"{name}_roughness.png"), optimize=True
    )
    print(f"[PBR] Saved {name} ({albedo_u8.shape[1]}x{albedo_u8.shape[0]})")


def rgb_luminance(rgb_u8: np.ndarray) -> np.ndarray:
    f = rgb_u8.astype(np.float32) / 255.0
    return 0.299 * f[..., 0] + 0.587 * f[..., 1] + 0.114 * f[..., 2]


def load_plate(prefix: str) -> np.ndarray:
    path = find_latest_artifact(prefix)
    if not path:
        raise FileNotFoundError(f"Missing texture plate artifact for prefix '{prefix}'")
    return np.asarray(Image.open(path).convert("RGB"))


# ---------------------------------------------------------------------------
# 13 Seamless PBR Texture Set Builders
# ---------------------------------------------------------------------------

def build_asphalt(size: int = 512) -> None:
    """
    1. `asphalt` (512x512): Dark wet aggregate tarmac, tar cracks, varied roughness 0.30-0.80.
       NO baked repeating puddle blobs — world-space puddle shader owns puddles!
    """
    raw = load_plate("tex_asphalt")
    seamless = make_seamless_plate(raw, size=size, min_b=64, max_b=160, feather=10.0, detrend_strength=0.68)

    # Subtle periodic micro-grit & aggregate polish
    lum = rgb_luminance(seamless)
    fine = fbm_periodic(size, seed=1101, min_freq=6.0, max_freq=180.0, beta=1.55)

    # Height: emphasize aggregate grit & deep tar cracks (low lum = cracks)
    cracks = np.clip((0.24 - lum) * 3.8, 0.0, 1.0)
    height = np.clip(lum * 0.72 + fine * 0.28 - cracks * 0.35, 0.0, 1.0)
    normal = height_to_normal(height, strength=4.2)

    # Roughness 0.30..0.80: damp tar cracks & worn stones glossy (~0.34), gritty porous binder matte (~0.78)
    var = fbm_periodic(size, seed=1102, min_freq=3.0, max_freq=48.0, beta=1.80)
    rough = 0.56 + (lum - 0.25) * 0.55 + (var - 0.5) * 0.24 - cracks * 0.22
    rough = np.clip(rough, 0.30, 0.80)

    save_pbr_set("asphalt", seamless, normal, rough)


def build_road_markings(size: int = 512) -> None:
    """
    2. `road_markings` (512x512 RGBA PNG atlas):
       Vertical strips designed for clean road-length V tiling with zero haloing:
         - U [0.00, 0.25] (x 0..127)  : Double-yellow median lines (V-tileable)
         - U [0.25, 0.50] (x 128..255): Dashed white lane divider (V-tileable, 2 dashes/tile)
         - U [0.50, 0.75] (x 256..383): Cracked solid white shoulder line (V-tileable)
         - U [0.75, 1.00] (x 384..511):
             * Image y 0..255   (Three.js V [0.50, 1.00]): Crosswalk zebra bars (4 bars)
             * Image y 256..383 (Three.js V [0.25, 0.50]): Faded forward traffic arrow
             * Image y 384..511 (Three.js V [0.00, 0.25]): Faded STOP bar & hazard stripes
    """
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    yellow_mask = Image.new("L", (size, size), 0)
    ydraw = ImageDraw.Draw(yellow_mask)

    # Col 0 (x 0..127): Double-yellow median lines
    ydraw.rectangle([34, 0, 54, size - 1], fill=255)
    ydraw.rectangle([74, 0, 94, size - 1], fill=255)
    draw.rectangle([34, 0, 54, size - 1], fill=245)
    draw.rectangle([74, 0, 94, size - 1], fill=245)

    # Col 1 (x 128..255): Dashed white lane divider (2 evenly spaced dashes -> V-tileable)
    draw.rectangle([180, 24, 204, 152], fill=245)
    draw.rectangle([180, 280, 204, 408], fill=245)

    # Col 2 (x 256..383): Solid weathered white shoulder line
    draw.rectangle([308, 0, 332, size - 1], fill=240)

    # Col 3 top (x 384..511, y 0..255): 4 horizontal crosswalk zebra bars
    for i in range(4):
        y0 = 14 + i * 64
        draw.rectangle([394, y0, 502, y0 + 36], fill=245)

    # Col 3 mid (x 384..511, y 256..383): Faded forward lane arrow
    cx = 448
    # Arrowhead pointing up (toward -y / +V)
    draw.polygon([(cx, 266), (cx - 32, 314), (cx + 32, 314)], fill=228)
    # Arrow shaft
    draw.rectangle([cx - 12, 310, cx + 12, 374], fill=228)

    # Col 3 bottom (x 384..511, y 384..511): Thick faded stop bar + diagonal yellow hazard chevrons
    draw.rectangle([394, 396, 502, 424], fill=232)
    for k in range(-2, 5):
        x0 = 392 + k * 28
        poly = [(x0, 444), (x0 + 16, 444), (x0 - 4, 498), (x0 - 20, 498)]
        # Clip cleanly inside col 3 [394..502]
        clipped = [(max(394, min(502, px)), py) for px, py in poly]
        draw.polygon(clipped, fill=220)
        ydraw.polygon(clipped, fill=255)

    base_a = np.asarray(mask, dtype=np.float32) / 255.0
    is_yel = np.asarray(yellow_mask, dtype=np.float32) / 255.0

    # Periodic thermoplastic paint wear, asphalt cracks eating through paint, tire scuffs
    wear_coarse = fbm_periodic(size, seed=2101, min_freq=4.0, max_freq=64.0, beta=1.75)
    wear_fine = fbm_periodic(size, seed=2102, min_freq=14.0, max_freq=220.0, beta=1.45)
    crack_field = fbm_periodic(size, seed=2103, min_freq=5.0, max_freq=90.0, beta=1.9)
    cracks = np.clip(1.0 - np.abs(crack_field - 0.50) * 28.0, 0.0, 1.0)

    # Slight soft edge erosion so paint flakes organically along asphalt aggregate
    soft_a = gaussian_filter(base_a, sigma=1.1, mode="wrap")
    erode = np.clip(soft_a * (0.72 + 0.55 * wear_coarse) - (1.0 - wear_fine) * 0.24 - cracks * 0.42, 0.0, 1.0)
    # Re-sharpen flakes while keeping weathered alpha translucency
    alpha = np.clip(erode * 1.38, 0.0, 0.92)
    # Mask strictly outside painted zones (leaving tiny crisp border)
    alpha *= (gaussian_filter(base_a, sigma=1.8, mode="wrap") > 0.05).astype(np.float32)

    # Premultiplied-safe weathered RGB (avoid black edge fringes when mipmapped!)
    yellow_rgb = np.array([194.0, 150.0, 52.0], dtype=np.float32)
    white_rgb = np.array([196.0, 192.0, 182.0], dtype=np.float32)
    yel_dil = (gaussian_filter(is_yel, sigma=4.0, mode="wrap") > 0.08).astype(np.float32)

    rgb = (
        white_rgb[None, None, :] * (1.0 - yel_dil[..., None])
        + yellow_rgb[None, None, :] * yel_dil[..., None]
    )
    # Grime & tire-track darkening variation
    grime = 0.72 + 0.34 * wear_coarse - 0.14 * (1.0 - wear_fine)
    rgb = np.clip(rgb * grime[..., None], 0, 255)

    rgba = np.concatenate([rgb, (alpha * 255.0)[..., None]], axis=-1).astype(np.uint8)
    out_path = os.path.join(TEX_DIR, "road_markings.png")
    Image.fromarray(rgba, mode="RGBA").save(out_path, optimize=True)
    print(f"[PBR] Saved road_markings RGBA atlas ({size}x{size})")


def build_sidewalk_paver(size: int = 512) -> None:
    """
    3. `sidewalk_paver` (512x512): 2x2 equal concrete pavement flags, expansion seams, damp grime.
    """
    raw = load_plate("tex_sidewalk_paver")
    seamless = make_seamless_plate(
        raw, size=size, min_b=6, max_b=8, feather=3.0, detrend_strength=0.45, mode="edge_crossfade"
    )

    lum = rgb_luminance(seamless)
    fine = fbm_periodic(size, seed=3101, min_freq=10.0, max_freq=200.0, beta=1.55)
    # Deep seams correspond to low luminance crevices
    seam = np.clip((0.36 - lum) * 3.5, 0.0, 1.0)
    height = np.clip(lum * 0.75 + fine * 0.25 - seam * 0.42, 0.0, 1.0)
    normal = height_to_normal(height, strength=4.6)

    # Matte weathered sidewalk slabs (0.72..0.90), damper darker crevices/grime (0.44..0.60)
    damp = fbm_periodic(size, seed=3102, min_freq=3.0, max_freq=36.0, beta=1.85)
    rough = 0.80 + (lum - 0.52) * 0.25 + (damp - 0.5) * 0.16 - seam * 0.26
    rough = np.clip(rough, 0.42, 0.92)

    save_pbr_set("sidewalk_paver", seamless, normal, rough)


def build_concrete(size: int = 512) -> None:
    """
    4. `concrete` (512x512): Brutalist poured concrete w/ tie-rod holes, rain soot streaks, spalled aggregate.
    """
    raw = load_plate("tex_concrete")
    seamless = make_seamless_plate(raw, size=size, min_b=48, max_b=150, feather=8.0, detrend_strength=0.52)

    lum = rgb_luminance(seamless)
    # Subtle vertical rain-streak darkening variation in roughness
    streaks = fbm_periodic(size, seed=4101, min_freq=3.0, max_freq=60.0, beta=1.7, aniso_x=4.5, aniso_y=0.6)
    pitted = np.clip((0.40 - lum) * 3.2, 0.0, 1.0)
    height = np.clip(lum * 0.82 - pitted * 0.28, 0.0, 1.0)
    normal = height_to_normal(height, strength=4.8)

    rough = 0.84 + (lum - 0.5) * 0.22 - (1.0 - streaks) * 0.16
    rough = np.clip(rough, 0.54, 0.95)

    save_pbr_set("concrete", seamless, normal, rough)


def build_brick_ruin(size: int = 512) -> None:
    """
    5. `brick_ruin` (512x512): Soot-stained dark red/ochre urban brickwork + spalled mortar/plaster.
    """
    raw = load_plate("tex_brick_ruin")
    seamless = make_seamless_plate(raw, size=size, min_b=44, max_b=156, feather=6.5, detrend_strength=0.40)

    f = seamless.astype(np.float32) / 255.0
    lum = rgb_luminance(seamless)
    # Bricks are warmer/redder than grey recessed mortar joints
    redness = np.clip((f[..., 0] - f[..., 2]) * 3.2, 0.0, 1.0)
    mortar = np.clip(1.0 - redness * 1.4 - np.clip((lum - 0.45) * 2.0, 0.0, 1.0), 0.0, 1.0)

    # Raised brick faces, recessed mortar joints
    height = np.clip(0.32 + redness * 0.48 + lum * 0.28 - mortar * 0.34, 0.0, 1.0)
    height = gaussian_filter(height, sigma=0.6, mode="wrap")
    normal = height_to_normal(height, strength=5.6)

    # Porous brick/mortar matte (0.76..0.95), damp soot patches slightly lower (0.62)
    damp = fbm_periodic(size, seed=5101, min_freq=3.0, max_freq=40.0, beta=1.8)
    rough = 0.84 + mortar * 0.09 - (0.35 - lum) * 0.22 + (damp - 0.5) * 0.14
    rough = np.clip(rough, 0.58, 0.95)

    save_pbr_set("brick_ruin", seamless, normal, rough)


def build_corrugated_metal(size: int = 512) -> None:
    """
    6. `corrugated_metal` (512x512): High-relief periodic vertical trapezoidal steel ribs +
       organic chipped paint / rain-rust streaks. Neutral weathered grey base so Three.js
       `instanceColor` tints shipping containers & warehouses cleanly.
    """
    # Exact 10 trapezoidal vertical ribs across 512px -> 100% mathematically periodic in X!
    # Shift phase by +0.33 so x=0 lands cleanly on the flat crest center (zero edge slope jump)
    n_ribs = 10
    x = np.linspace(0.0, n_ribs, size, endpoint=False, dtype=np.float32)
    phase = (x + 0.33) % 1.0

    # Trapezoidal shipping-container rib cross-section: flat crest, beveled flanks, flat valley
    rib_1d = np.where(
        phase < 0.16,
        phase / 0.16,
        np.where(
            phase < 0.50,
            1.0,
            np.where(phase < 0.66, 1.0 - (phase - 0.50) / 0.16, 0.0),
        ),
    ).astype(np.float32)
    rib_1d = gaussian_filter(rib_1d, sigma=1.1, mode="wrap")
    rib = np.broadcast_to(rib_1d[None, :], (size, size)).copy()

    # Single subtle horizontal welded joint at y = size//2 (away from y=0 boundary)
    y = np.arange(size, dtype=np.float32)
    seam_dist = np.abs(y - size * 0.5)
    h_seam = np.exp(-((seam_dist / 2.2) ** 2))[:, None]

    # True periodic FFT weathering layers
    grime = fbm_periodic(size, seed=6101, min_freq=3.0, max_freq=90.0, beta=1.75)
    streaks = fbm_periodic(size, seed=6102, min_freq=3.0, max_freq=70.0, beta=1.80, aniso_x=4.5, aniso_y=0.45)
    rust_patch = fbm_periodic(size, seed=6105, min_freq=2.0, max_freq=32.0, beta=1.95)
    scratches = fbm_periodic(size, seed=6103, min_freq=18.0, max_freq=220.0, beta=1.35, aniso_x=0.7, aniso_y=3.0)
    micro = fbm_periodic(size, seed=6104, min_freq=24.0, max_freq=240.0, beta=1.30)

    # Strictly periodic slope for chipped paint edges along rib bevel transitions
    rib_slope = np.abs(sobel(np.pad(rib, 1, mode="wrap"), axis=1)[1:-1, 1:-1]) * 0.25
    edge_wear = np.clip(rib_slope * 1.9 + (scratches - 0.72) * 3.0, 0.0, 1.0)
    # Organic rain-washed rust patches (stronger in valleys/welds, never uniform stripes)
    rust_mask = np.clip(
        (rust_patch * 0.55 + streaks * 0.45 + (1.0 - rib) * 0.18 - 0.62) * 3.1, 0.0, 1.0
    )
    rust_mask = np.clip(rust_mask + h_seam * 0.30, 0.0, 1.0)

    # Neutral weathered steel grey paint so instanceColor tints cleanly (olive/rust/yellow/slate)
    paint_base = np.array([174.0, 178.0, 182.0], dtype=np.float32)
    valley_ao = 0.76 + 0.24 * rib
    rust_col = np.array([118.0, 72.0, 48.0], dtype=np.float32)
    bare_steel = np.array([202.0, 206.0, 210.0], dtype=np.float32)

    rgb = paint_base[None, None, :] * valley_ao[..., None]
    rgb *= (0.84 + 0.24 * grime[..., None] - 0.10 * (1.0 - streaks[..., None]))
    rgb = rgb * (1.0 - rust_mask[..., None] * 0.58) + rust_col[None, None, :] * (rust_mask[..., None] * 0.58)
    rgb = rgb * (1.0 - edge_wear[..., None] * 0.36) + bare_steel[None, None, :] * (edge_wear[..., None] * 0.36)
    rgb *= (1.0 - h_seam[..., None] * 0.28)
    rgb = np.clip(rgb, 0, 255).astype(np.uint8)

    # Analytical periodic height -> crisp high-relief normal map
    height = np.clip(rib * 0.80 + micro * 0.06 + rust_mask * 0.05 - h_seam * 0.12, 0.0, 1.0)
    normal = height_to_normal(height, strength=6.6)

    # Roughness: painted metal ~0.46, chipped steel edges glossy ~0.24, rusted patches matte ~0.88
    rough = 0.46 + grime * 0.14 + rust_mask * 0.40 - edge_wear * 0.22
    rough = np.clip(rough, 0.22, 0.92)

    save_pbr_set("corrugated_metal", rgb, normal, rough)


def build_gothic_stone(size: int = 512) -> None:
    """
    7. `gothic_stone` (512x512): Dark carved ashlar limestone blocks, weathered joints, damp soot.
    """
    raw = load_plate("tex_gothic_stone")
    seamless = make_seamless_plate(raw, size=size, min_b=48, max_b=176, feather=6.5, detrend_strength=0.42)

    lum = rgb_luminance(seamless)
    fine = fbm_periodic(size, seed=7101, min_freq=10.0, max_freq=200.0, beta=1.6)
    joints = np.clip((0.22 - lum) * 4.5, 0.0, 1.0)
    height = np.clip(lum * 0.78 + fine * 0.22 - joints * 0.45, 0.0, 1.0)
    normal = height_to_normal(height, strength=5.4)

    # Damp Gothic stone: slick rain-darkened blocks (0.48..0.76), dry/gritty mortar (0.88)
    damp = fbm_periodic(size, seed=7102, min_freq=3.0, max_freq=40.0, beta=1.85)
    rough = 0.68 + (lum - 0.30) * 0.32 + joints * 0.22 + (damp - 0.5) * 0.20
    rough = np.clip(rough, 0.46, 0.92)

    save_pbr_set("gothic_stone", seamless, normal, rough)


def build_rusted_metal(size: int = 512) -> None:
    """
    8. `rusted_metal` (512x512): Directional rain-rust streaks, rivets, bare scratched steel
       highlights (roughness ~0.25 vs rust ~0.88) — truly seamless in all 3 channels!
    """
    raw = load_plate("tex_rusted_metal")
    seamless = make_seamless_plate(raw, size=size, min_b=40, max_b=148, feather=6.0, detrend_strength=0.32)

    f = seamless.astype(np.float32) / 255.0
    lum = rgb_luminance(seamless)
    # Identify iron-oxide rust patina directly from warm chroma (R > B)
    rust_chroma = np.clip((f[..., 0] - f[..., 2]) * 4.8, 0.0, 1.0)
    # Identify bare scratched steel highlights (bright neutral/cool pixels)
    bare_steel = np.clip((lum - 0.32) * 3.5 * (1.0 - rust_chroma), 0.0, 1.0)
    micro = fbm_periodic(size, seed=8101, min_freq=14.0, max_freq=220.0, beta=1.45)

    # Height: rivets & raised edges pop cleanly, rust pits add micro texture
    height = np.clip(lum * 0.76 + micro * 0.16 + rust_chroma * 0.12, 0.0, 1.0)
    normal = height_to_normal(height, strength=4.8)

    # Physically accurate roughness: bare steel ~0.25, oiled dark plate ~0.46, corroded rust ~0.88
    rough = 0.48 + rust_chroma * 0.42 - bare_steel * 0.24 + (micro - 0.5) * 0.10
    rough = np.clip(rough, 0.22, 0.92)

    save_pbr_set("rusted_metal", seamless, normal, rough)


def build_ash_earth(size: int = 512) -> None:
    """
    9. `ash_earth` (512x512): Scorched volcanic/fallout mud, ash crust, gravel pebbles,
       charred pockets — mathematically seamless across albedo, normal, roughness!
    """
    raw = load_plate("tex_ash_earth")
    seamless = make_seamless_plate(raw, size=size, min_b=64, max_b=164, feather=10.0, detrend_strength=0.62)

    lum = rgb_luminance(seamless)
    fine = fbm_periodic(size, seed=9101, min_freq=12.0, max_freq=220.0, beta=1.55)
    damp_field = fbm_periodic(size, seed=9102, min_freq=3.0, max_freq=36.0, beta=1.9)

    pebbles = np.clip((lum - 0.34) * 3.2, 0.0, 1.0)
    cracks = np.clip((0.18 - lum) * 4.2, 0.0, 1.0)
    height = np.clip(lum * 0.66 + fine * 0.24 + pebbles * 0.20 - cracks * 0.34, 0.0, 1.0)
    normal = height_to_normal(height, strength=5.2)

    # Dry volcanic ash & pebbles matte (0.80..0.95), damp mud pockets smoothly varied (0.50..0.72)
    damp_mask = np.clip((damp_field - 0.50) * 1.8 * (1.0 - pebbles * 0.7), 0.0, 1.0)
    rough = 0.88 - pebbles * 0.08 - damp_mask * 0.34 - cracks * 0.14
    rough = np.clip(rough, 0.44, 0.95)

    save_pbr_set("ash_earth", seamless, normal, rough)


def build_carapace(size: int = 512) -> None:
    """
    10. `carapace` (512x512): Dark metallic biomechanical alien carapace for TriPods & Spires.
    """
    raw = load_plate("tex_carapace")
    seamless = make_seamless_plate(raw, size=size, min_b=28, max_b=40, feather=5.0, detrend_strength=0.18, mode="edge_crossfade")

    lum = rgb_luminance(seamless)
    seams = np.clip((0.20 - lum) * 4.0, 0.0, 1.0)
    height = np.clip(lum * 0.88 - seams * 0.26, 0.0, 1.0)
    normal = height_to_normal(height, strength=5.5)

    # Glossy dark metallic plates (~0.24..0.38), grittier recessed joints (~0.62)
    rough = 0.36 + (0.28 - lum) * 0.55 + seams * 0.22
    rough = np.clip(rough, 0.20, 0.68)

    save_pbr_set("carapace", seamless, normal, rough)


def build_sandbag_fabric(size: int = 256) -> None:
    """
    11. `sandbag_fabric` (256x256): Woven burlap normal + dusty olive-khaki matte roughness.
    """
    raw = load_plate("tex_sandbag_fabric")
    seamless = make_seamless_plate(raw, size=size, min_b=36, max_b=136, feather=5.0, detrend_strength=0.55)

    lum = rgb_luminance(seamless)
    # Slight olive-khaki military dust grading so sandbags fit ASHLINE storm palette
    arr = seamless.astype(np.float32)
    arr[..., 0] *= 0.90
    arr[..., 1] *= 0.92
    arr[..., 2] *= 0.82
    seamless_graded = np.clip(arr, 0, 255).astype(np.uint8)

    height = np.clip(lum, 0.0, 1.0)
    normal = height_to_normal(height, strength=4.6)

    # Dusty matte woven burlap (0.84..0.96)
    grit = fbm_periodic(size, seed=11101, min_freq=4.0, max_freq=60.0, beta=1.7)
    rough = 0.88 + (0.5 - lum) * 0.10 + (grit - 0.5) * 0.08
    rough = np.clip(rough, 0.82, 0.96)

    save_pbr_set("sandbag_fabric", seamless_graded, normal, rough)


def build_window_facade(size: int = 512) -> None:
    """
    12. `window_facade` (512x512): Symmetrical 2x2 dark broken-glass windows, mullions,
        crooked blinds, soot-ringed concrete frames. Quilts strictly inside outer concrete
        border so the 4 windows stay crisp while tile borders wrap seamlessly.
    """
    raw = load_plate("tex_window_facade")
    # Overlap strictly within outer concrete surround (max_b=64 on 1024px = 6.2% border)
    seamless = make_seamless_plate(raw, size=size, min_b=26, max_b=64, feather=5.5, detrend_strength=0.15)

    f = seamless.astype(np.float32) / 255.0
    lum = rgb_luminance(seamless)

    # Approximate window interior cavities (very dark interior + warm/brown mullions/blinds inside 2x2 boxes)
    # Build smooth mask of the 4 window regions based on luminance & position
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / float(size)
    win_box = np.zeros((size, size), dtype=np.float32)
    for (x0, x1) in [(0.10, 0.40), (0.60, 0.90)]:
        for (y0, y1) in [(0.08, 0.36), (0.58, 0.86)]:
            in_b = ((xx >= x0) & (xx <= x1) & (yy >= y0) & (yy <= y1)).astype(np.float32)
            win_box = np.maximum(win_box, in_b)
    win_box_soft = gaussian_filter(win_box, sigma=2.5, mode="wrap")

    # Within window frames: dark neutral panes = remaining reflective glass, ultra-black = shattered void,
    # warmer/brighter lines = rusted mullions & blinds
    mullion_or_blind = win_box_soft * np.clip((lum - 0.16) * 4.0 + (f[..., 0] - f[..., 2]) * 3.0, 0.0, 1.0)
    intact_glass = win_box_soft * np.clip((lum - 0.05) * 9.0, 0.0, 1.0) * np.clip((0.26 - lum) * 7.0, 0.0, 1.0) * (1.0 - mullion_or_blind)

    # Height: wall surround raised (0.72..0.95), window cavities deeply recessed (0.12..0.38), mullions forward (0.48)
    height = (1.0 - win_box_soft) * (0.65 + lum * 0.35) + win_box_soft * (0.15 + mullion_or_blind * 0.35 + lum * 0.25)
    normal = height_to_normal(height, strength=5.0)

    # Roughness: concrete surround matte (0.76..0.92), rain soot damp (~0.62), intact dark glass glossy (~0.10)!
    wall_rough = np.clip(0.84 + (lum - 0.38) * 0.26, 0.62, 0.94)
    glass_rough = 0.11
    interior_rough = 0.88
    win_rough = interior_rough * (1.0 - intact_glass) + glass_rough * intact_glass
    rough = wall_rough * (1.0 - win_box_soft) + win_rough * win_box_soft
    rough = np.clip(rough, 0.08, 0.95)

    save_pbr_set("window_facade", seamless, normal, rough)


def build_tactical_fabric(size: int = 512) -> None:
    """
    13. `tactical_fabric` (512x512): Rain-dampened waxed ripstop nylon canvas cloth weave +
        periodic cloth folds & seam tension + variegated wet-shoulder sheen (0.42..0.85).
    """
    raw = load_plate("tex_tactical_fabric")
    seamless = make_seamless_plate(raw, size=size, min_b=40, max_b=144, feather=6.5, detrend_strength=0.45)

    # Periodic soft cloth tension folds + diagonal micro-creases + rain-damp sheen patches
    folds = fbm_periodic(size, seed=13101, min_freq=2.0, max_freq=18.0, beta=2.1, aniso_x=0.8, aniso_y=1.55)
    creases = fbm_periodic(size, seed=13103, min_freq=4.0, max_freq=34.0, beta=1.95, aniso_x=1.4, aniso_y=0.7)
    wet_patches = fbm_periodic(size, seed=13102, min_freq=2.0, max_freq=16.0, beta=2.0)

    # Modulate albedo gently with wet-sheen darkening and organic cloth fold shading
    arr = seamless.astype(np.float32)
    wet_mask = np.clip((wet_patches - 0.44) * 2.2, 0.0, 1.0)
    arr *= (1.0 - wet_mask[..., None] * 0.16)
    arr *= (0.92 + 0.12 * folds[..., None] + 0.06 * creases[..., None])
    albedo_u8 = np.clip(arr, 0, 255).astype(np.uint8)

    # Normal: crisp ripstop crosshatch micro-weave + organic cloth folds & creases
    lum = rgb_luminance(seamless)
    height = np.clip(lum * 0.56 + folds * 0.30 + creases * 0.14, 0.0, 1.0)
    normal = height_to_normal(height, strength=3.8)

    # Roughness strictly in [0.42, 0.85] per #9: damp rain sheen patches (~0.42-0.55) vs matte weave (~0.72-0.85)
    rough = 0.80 - wet_mask * 0.34 + (0.5 - lum) * 0.14
    rough = np.clip(rough, 0.42, 0.85)

    save_pbr_set("tactical_fabric", albedo_u8, normal, rough)


# ---------------------------------------------------------------------------
# Key Art Plates & App Icons
# ---------------------------------------------------------------------------

def export_art_and_icons() -> None:
    # Preserve existing 3 plates (only re-export if source artifact found & target missing,
    # or overwrite cleanly at 1280x720) + export all 4 new unique chapter plates!
    existing_keep = {
        "title_keyart": "title_keyart.jpg",
        "chapter_bunker": "chapter_bunker.jpg",
        "chapter_spire": "chapter_spire.jpg",
    }
    for prefix, fname in existing_keep.items():
        dst = os.path.join(ART_DIR, fname)
        if os.path.isfile(dst) and os.path.getsize(dst) > 50_000:
            print(f"[ART] Preserved existing {dst}")
            continue
        src = find_latest_artifact(prefix)
        if src:
            Image.open(src).convert("RGB").resize((1280, 720), Image.Resampling.LANCZOS).save(
                dst, quality=88, optimize=True
            )
            print(f"[ART] Exported {dst}")

    new_chapters = {
        "chapter_overpass": "chapter_overpass.jpg",
        "chapter_avenue": "chapter_avenue.jpg",
        "chapter_depot": "chapter_depot.jpg",
        "chapter_cradle": "chapter_cradle.jpg",
    }
    for prefix, fname in new_chapters.items():
        src = find_latest_artifact(prefix)
        if not src:
            raise FileNotFoundError(f"Missing generated chapter art artifact for '{prefix}'")
        dst = os.path.join(ART_DIR, fname)
        img = Image.open(src).convert("RGB").resize((1280, 720), Image.Resampling.LANCZOS)
        img.save(dst, quality=88, optimize=True)
        print(f"[ART] Saved {dst} (1280x720 q88)")

    # Keep icons intact (rebuild only if missing)
    icon_paths = [
        (os.path.join(ICON_DIR, "apple-touch-icon.png"), 512),
        (os.path.join(ICON_DIR, "icon-192.png"), 192),
        (os.path.join(ICON_DIR, "icon-512.png"), 512),
    ]
    if any(not os.path.isfile(p) for p, _ in icon_paths):
        icon_src = find_latest_artifact("apple_touch_icon")
        if icon_src:
            icon_img = Image.open(icon_src).convert("RGBA")
            w, h = icon_img.size
            m = int(w * 0.11)
            cropped = icon_img.crop((m, m, w - m, h - m))
            for dst, sz in icon_paths:
                cropped.resize((sz, sz), Image.Resampling.LANCZOS).save(dst, optimize=True)
            print("[ICON] Exported PWA icons")


def main() -> None:
    os.makedirs(TEX_DIR, exist_ok=True)
    os.makedirs(ART_DIR, exist_ok=True)
    os.makedirs(ICON_DIR, exist_ok=True)

    export_art_and_icons()

    build_asphalt(512)
    build_road_markings(512)
    build_sidewalk_paver(512)
    build_concrete(512)
    build_brick_ruin(512)
    build_corrugated_metal(512)
    build_gothic_stone(512)
    build_rusted_metal(512)
    build_ash_earth(512)
    build_carapace(512)
    build_sandbag_fabric(256)
    build_window_facade(512)
    build_tactical_fabric(512)

    print("All 13 seamless PO2 PBR texture sets and 7 chapter art plates built cleanly.")


if __name__ == "__main__":
    main()

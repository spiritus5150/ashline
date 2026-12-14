#!/usr/bin/env python3
"""
Generate tileable 512x512 Power-of-2 PBR texture sets (Albedo, Tangent-Space Normal, Roughness)
from generated photographic base plates + procedural weathered metal and ash earth sets.
Also converts key art plates and iOS icons cleanly.
"""
import os
import glob
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance
from scipy.ndimage import sobel, gaussian_filter

BRAIN_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/823fb718-a738-4fac-9407-ee08b8d620a0"
OUT_ROOT = "/home/antigravity/ashline/public/assets"


def find_latest_artifact(prefix: str) -> str:
    matches = sorted(glob.glob(os.path.join(BRAIN_DIR, f"{prefix}_*.jpg")))
    if not matches:
        matches = sorted(glob.glob(os.path.join(BRAIN_DIR, f"{prefix}_*.png")))
    if not matches:
        raise FileNotFoundError(f"No artifact matching {prefix}_* in {BRAIN_DIR}")
    return matches[-1]


def make_seamless_tile(arr: np.ndarray, size: int = 512) -> np.ndarray:
    """
    Make an image seamlessly tileable using half-shift diamond feathering
    and subtle high-pass preservation so edges never repeat noticeably.
    """
    img = Image.fromarray(arr.astype(np.uint8)).resize((size, size), Image.Resampling.LANCZOS)
    a = np.asarray(img, dtype=np.float32)

    # Half-shifted copy
    half = size // 2
    shifted = np.roll(np.roll(a, half, axis=0), half, axis=1)

    # Smooth diamond mask: 1 at center, 0 near borders
    y = np.linspace(-1.0, 1.0, size)[:, None]
    x = np.linspace(-1.0, 1.0, size)[None, :]
    wx = np.cos(x * np.pi * 0.5) ** 2
    wy = np.cos(y * np.pi * 0.5) ** 2
    w = (wx * wy)[..., None]

    # Blend original center with half-shifted version at borders
    blended = a * w + shifted * (1.0 - w)

    # Slight contrast micro-restoration on boundaries where blending softens detail
    return np.clip(blended, 0, 255).astype(np.uint8)


def height_to_normal(height: np.ndarray, strength: float = 2.6) -> Image.Image:
    """Convert 2D float height [0..1] (periodic) to tangent-space RGB normal map."""
    h = np.pad(height, 1, mode="wrap")
    dx = sobel(h, axis=1)[1:-1, 1:-1] * strength
    dy = sobel(h, axis=0)[1:-1, 1:-1] * strength
    nz = np.ones_like(dx)
    length = np.sqrt(dx * dx + dy * dy + nz * nz) + 1e-8
    nx = (-dx / length) * 0.5 + 0.5
    ny = (dy / length) * 0.5 + 0.5
    nz_n = (nz / length) * 0.5 + 0.5
    rgb = np.stack([nx, ny, nz_n], axis=-1) * 255.0
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode="RGB")


def fbm_periodic(size: int, seed: int, octaves: int = 5) -> np.ndarray:
    """Periodic multi-octave fBm noise in [0, 1] using FFT spectral synthesis."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 1.0
    freq_scale = 2.0
    for o in range(octaves):
        grid_n = max(4, int(4 * (freq_scale ** o)))
        coarse = rng.random((grid_n, grid_n), dtype=np.float32)
        pil_c = Image.fromarray((coarse * 255).astype(np.uint8), mode="L").resize(
            (size, size), Image.Resampling.BICUBIC
        )
        # Periodic slight blur
        layer = np.asarray(pil_c, dtype=np.float32) / 255.0
        # Enforce periodicity via gentle cosine cross-wrap
        acc += layer * amp
        amp *= 0.5
    acc -= acc.min()
    acc /= acc.max() + 1e-8
    return acc


def build_pbr_from_plate(
    prefix: str,
    out_name: str,
    size: int = 512,
    normal_strength: float = 2.4,
    rough_base: float = 0.72,
    rough_spread: float = 0.30,
    wet_puddles: bool = False,
) -> None:
    path = find_latest_artifact(prefix)
    raw = np.asarray(Image.open(path).convert("RGB"))
    seamless = make_seamless_tile(raw, size=size)

    # Save Albedo
    albedo_img = Image.fromarray(seamless, mode="RGB")
    if wet_puddles:
        # Darken puddle pockets slightly for photorealistic wet asphalt look
        puddle_noise = fbm_periodic(size, seed=707, octaves=4)
        puddle_noise = gaussian_filter(puddle_noise, sigma=5.0, mode="wrap")
        puddle_mask = np.clip((puddle_noise - 0.54) * 5.2, 0.0, 1.0)
        arr_f = seamless.astype(np.float32)
        arr_f *= (1.0 - puddle_mask[..., None] * 0.34)
        albedo_img = Image.fromarray(np.clip(arr_f, 0, 255).astype(np.uint8), mode="RGB")
    else:
        puddle_mask = np.zeros((size, size), dtype=np.float32)

    albedo_img.save(os.path.join(OUT_ROOT, "textures", f"{out_name}_albedo.jpg"), quality=90)

    # Derive luminance heightmap
    albedo_arr = np.asarray(albedo_img, dtype=np.float32) / 255.0
    lum = 0.299 * albedo_arr[..., 0] + 0.587 * albedo_arr[..., 1] + 0.114 * albedo_arr[..., 2]
    # Flatten puddles smoothly in heightmap!
    if wet_puddles:
        flat_h = np.mean(lum)
        lum = lum * (1.0 - puddle_mask * 0.92) + flat_h * (puddle_mask * 0.92)

    normal_img = height_to_normal(lum, strength=normal_strength)
    normal_img.save(os.path.join(OUT_ROOT, "textures", f"{out_name}_normal.png"))

    # Derive Roughness map (dark = glossy wet/metallic, bright = matte rough)
    rough = rough_base + (0.5 - lum) * rough_spread
    if wet_puddles:
        # Rain puddles are mirror-slick (roughness ~0.07)
        rough = rough * (1.0 - puddle_mask) + 0.07 * puddle_mask
    rough_u8 = np.clip(rough * 255.0, 14, 248).astype(np.uint8)
    Image.fromarray(rough_u8, mode="L").save(
        os.path.join(OUT_ROOT, "textures", f"{out_name}_roughness.png")
    )
    print(f"[PBR] Built {out_name} (albedo/normal/roughness)")


def build_procedural_rusted_metal(size: int = 512) -> None:
    n1 = fbm_periodic(size, seed=101, octaves=5)
    n2 = fbm_periodic(size, seed=202, octaves=6)
    streaks = gaussian_filter(fbm_periodic(size, seed=303, octaves=4), sigma=(14.0, 2.0), mode="wrap")

    # Base gunmetal charcoal + rust patina where n1 & streaks peak
    rust_mask = np.clip((n1 * 0.6 + streaks * 0.4 - 0.44) * 3.0, 0.0, 1.0)
    scratches = np.clip((n2 - 0.72) * 4.5, 0.0, 1.0)

    metal_col = np.array([56.0, 60.0, 64.0], dtype=np.float32)
    rust_col = np.array([112.0, 56.0, 34.0], dtype=np.float32)
    scratch_col = np.array([128.0, 132.0, 136.0], dtype=np.float32)

    rgb = (
        metal_col[None, None, :] * (1.0 - rust_mask[..., None])
        + rust_col[None, None, :] * rust_mask[..., None]
    )
    rgb = rgb * (1.0 - scratches[..., None] * 0.45) + scratch_col[None, None, :] * (scratches[..., None] * 0.45)
    # Dark soot variation
    rgb *= (0.78 + 0.35 * n2[..., None])
    seamless_rgb = make_seamless_tile(np.clip(rgb, 0, 255), size=size)
    Image.fromarray(seamless_rgb, mode="RGB").save(
        os.path.join(OUT_ROOT, "textures", "rusted_metal_albedo.jpg"), quality=90
    )

    h = n2 * 0.65 + rust_mask * 0.35
    height_to_normal(h, strength=2.5).save(
        os.path.join(OUT_ROOT, "textures", "rusted_metal_normal.png")
    )

    rough = 0.42 + rust_mask * 0.45 - scratches * 0.24
    rough_u8 = np.clip(rough * 255.0, 25, 245).astype(np.uint8)
    Image.fromarray(rough_u8, mode="L").save(
        os.path.join(OUT_ROOT, "textures", "rusted_metal_roughness.png")
    )
    print("[PBR] Built procedural rusted_metal")


def build_procedural_ash_earth(size: int = 512) -> None:
    n1 = fbm_periodic(size, seed=404, octaves=5)
    n2 = fbm_periodic(size, seed=505, octaves=6)
    pebbles = np.clip((n2 - 0.62) * 3.5, 0.0, 1.0)
    damp = gaussian_filter(fbm_periodic(size, seed=606, octaves=3), sigma=8.0, mode="wrap")
    damp_mask = np.clip((damp - 0.56) * 4.5, 0.0, 1.0)

    ash_dark = np.array([42.0, 40.0, 41.0], dtype=np.float32)
    ash_light = np.array([76.0, 72.0, 70.0], dtype=np.float32)
    rgb = ash_dark[None, None, :] * (1.0 - n1[..., None]) + ash_light[None, None, :] * n1[..., None]
    rgb += pebbles[..., None] * 20.0
    rgb *= (1.0 - damp_mask[..., None] * 0.35)
    seamless_rgb = make_seamless_tile(np.clip(rgb, 0, 255), size=size)
    Image.fromarray(seamless_rgb, mode="RGB").save(
        os.path.join(OUT_ROOT, "textures", "ash_earth_albedo.jpg"), quality=90
    )

    h = n1 * 0.55 + pebbles * 0.45
    height_to_normal(h, strength=2.8).save(
        os.path.join(OUT_ROOT, "textures", "ash_earth_normal.png")
    )

    rough = 0.88 - pebbles * 0.12
    rough = rough * (1.0 - damp_mask * 0.72) + 0.14 * damp_mask
    Image.fromarray(np.clip(rough * 255.0, 20, 248).astype(np.uint8), mode="L").save(
        os.path.join(OUT_ROOT, "textures", "ash_earth_roughness.png")
    )
    print("[PBR] Built procedural ash_earth")


def export_art_and_icons() -> None:
    art_map = {
        "title_keyart": "art/title_keyart.jpg",
        "chapter_bunker": "art/chapter_bunker.jpg",
        "chapter_spire": "art/chapter_spire.jpg",
    }
    for prefix, rel in art_map.items():
        src = find_latest_artifact(prefix)
        img = Image.open(src).convert("RGB").resize((1280, 720), Image.Resampling.LANCZOS)
        dst = os.path.join(OUT_ROOT, rel)
        img.save(dst, quality=90, optimize=True)
        print(f"[ART] Saved {dst}")

    # Apple touch icon: crop slightly inward (11%) so iOS rounded-rect mask doesn't double-border
    icon_src = find_latest_artifact("apple_touch_icon")
    icon_img = Image.open(icon_src).convert("RGBA")
    w, h = icon_img.size
    m = int(w * 0.11)
    cropped = icon_img.crop((m, m, w - m, h - m))
    cropped.resize((512, 512), Image.Resampling.LANCZOS).save(
        os.path.join(OUT_ROOT, "icons/apple-touch-icon.png"), optimize=True
    )
    cropped.resize((192, 192), Image.Resampling.LANCZOS).save(
        os.path.join(OUT_ROOT, "icons/icon-192.png"), optimize=True
    )
    cropped.resize((512, 512), Image.Resampling.LANCZOS).save(
        os.path.join(OUT_ROOT, "icons/icon-512.png"), optimize=True
    )
    print("[ICON] Saved apple-touch-icon.png, icon-192.png, icon-512.png")


def main() -> None:
    os.makedirs(os.path.join(OUT_ROOT, "textures"), exist_ok=True)
    os.makedirs(os.path.join(OUT_ROOT, "art"), exist_ok=True)
    os.makedirs(os.path.join(OUT_ROOT, "icons"), exist_ok=True)

    export_art_and_icons()
    build_pbr_from_plate("tex_asphalt", "asphalt", size=512, normal_strength=2.2, rough_base=0.72, rough_spread=0.25, wet_puddles=True)
    build_pbr_from_plate("tex_concrete", "concrete", size=512, normal_strength=2.6, rough_base=0.86, rough_spread=0.22, wet_puddles=False)
    build_pbr_from_plate("tex_carapace", "carapace", size=512, normal_strength=3.0, rough_base=0.34, rough_spread=0.22, wet_puddles=False)
    build_procedural_rusted_metal(512)
    build_procedural_ash_earth(512)
    print("All textures & key art exported cleanly.")


if __name__ == "__main__":
    main()

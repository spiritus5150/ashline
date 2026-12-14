#!/usr/bin/env python3
"""
Generate all 22 cinematic & tactical SFX for ASHLINE v4.
- tripod_horn.mp3 (~5.55s): Authentic 2005 War of the Worlds colossal contrabass brass roar:
  pressurized air-valve intake swell (0..0.24s), FluidSynth Tuba + Contrabass/Bass Trombone +
  French Horn + Brass Section unison/octave + fifth (D1/A1/D2/A2/D3) pitched down 1.26x into
  tectonic ~29.1-34 Hz fundamental with -38 cent terminal sag, warm asymmetric brass-bell
  saturation, 34 Hz phase-locked sub-bass + 145 Hz chest-cavity formant resonance, and 4.2s
  rolling stereo multi-tap valley slapback + low-passed canyon reverb tail (1900 Hz damp).
- tripod_step.mp3 (~1.65s): Massive dual-layer foot-plant: deep 85 Hz -> 38 Hz tectonic sub-bass
  ground boom (0.9s+ 42 Hz seismic tail audible through 160 Hz low-pass filters at 250m!) +
  crisp close-field concrete/asphalt crush, gravel scatter, and hydraulic triple-claw lock.
- tripod_leg_lift.mp3 (~1.25s): Strained hydraulic leg-lift cylinder groan (118 -> 192 -> 134 Hz
  resonant metallic glide) + whip-like steel suspension cable clatter (4 stochastic 1.6-4.8 kHz
  metallic cable snaps) + falling asphalt grit.
- tripod_house_rattle.mp3 (~1.45s): Sympathetic indoor windowpane glass buzz (112 Hz AM-modulated
  1.8-3.6 kHz rattle) + wall-pipe clatter (410/790 Hz) + low ceiling rafter creak (90-210 Hz).
- Plus all existing combat, weapon, storm, mechanical, and UI SFX rendered cleanly via ffmpeg.
"""
import os
import struct
import subprocess
import wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

SOUNDFONT = "/usr/share/sounds/sf2/MuseScore_General_Full.sf2"
SFX_DIR = "/home/antigravity/ashline/public/assets/sfx"
SCRATCH_DIR = "/home/antigravity/ashline/tools/audio_build"
SR = 44100


def apply_edge_fades(arr: np.ndarray, fade_in_sec: float = 0.003, fade_out_sec: float = 0.04) -> np.ndarray:
    out = arr.copy()
    n = len(out)
    n_in = min(int(SR * fade_in_sec), n // 4)
    n_out = min(int(SR * fade_out_sec), n // 2)
    if n_in > 1:
        w_in = 0.5 - 0.5 * np.cos(np.linspace(0.0, np.pi, n_in, dtype=np.float32))
        out[:n_in] *= w_in[:, None] if out.ndim == 2 else w_in
    if n_out > 1:
        w_out = 0.5 + 0.5 * np.cos(np.linspace(0.0, np.pi, n_out, dtype=np.float32))
        out[-n_out:] *= w_out[:, None] if out.ndim == 2 else w_out
    return out


def save_mp3(
    name: str,
    mono_or_stereo: np.ndarray,
    normalize_peak: float = 0.89,
    fade_out_sec: float = 0.04,
):
    os.makedirs(SFX_DIR, exist_ok=True)
    os.makedirs(SCRATCH_DIR, exist_ok=True)
    arr = mono_or_stereo.astype(np.float32)
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=-1)
    if fade_out_sec > 0.0:
        arr = apply_edge_fades(arr, fade_in_sec=0.002, fade_out_sec=fade_out_sec)
    peak = float(np.max(np.abs(arr))) + 1e-8
    arr = arr * (normalize_peak / peak)
    # Guarantee strict headroom with zero hard digital clipping
    arr = np.clip(arr, -0.96, 0.96)
    pcm = (arr * 32767.0).astype(np.int16)

    wav_p = os.path.join(SCRATCH_DIR, f"sfx_{name}.wav")
    mp3_p = os.path.join(SFX_DIR, f"{name}.mp3")
    with wave.open(wav_p, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())

    subprocess.run(
        ["ffmpeg", "-y", "-i", wav_p, "-codec:a", "libmp3lame", "-b:a", "128k", mp3_p],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    print(f"[SFX] {name}.mp3 ({len(arr)/SR:.2f}s, peak={np.max(np.abs(arr)):.3f})")


def bandpass(x: np.ndarray, lo: float, hi: float, order: int = 3) -> np.ndarray:
    sos = butter(order, [max(12.0, lo), min(hi, SR * 0.48)], btype="bandpass", fs=SR, output="sos")
    return sosfilt(sos, x).astype(np.float32)


def lowpass(x: np.ndarray, cut: float, order: int = 3) -> np.ndarray:
    sos = butter(order, min(max(16.0, cut), SR * 0.48), btype="lowpass", fs=SR, output="sos")
    return sosfilt(sos, x).astype(np.float32)


def highpass(x: np.ndarray, cut: float, order: int = 3) -> np.ndarray:
    sos = butter(order, max(10.0, cut), btype="highpass", fs=SR, output="sos")
    return sosfilt(sos, x).astype(np.float32)


def canyon_reverb(
    sig: np.ndarray,
    sec: float = 3.2,
    wet: float = 0.42,
    damp_hz: float = 2600.0,
    decay_rate: float = 1.45,
    seed: int = 88,
) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(SR * sec)
    t = np.linspace(0, sec, n, dtype=np.float32)
    env = np.exp(-t * decay_rate) * np.minimum(1.0, t / 0.025)
    ir_l = lowpass(rng.standard_normal(n).astype(np.float32), damp_hz) * env
    ir_r = lowpass(rng.standard_normal(n).astype(np.float32), damp_hz) * env
    # Progressive high-frequency air absorption in distant canyon tail
    late_weight = np.clip(t / max(0.4, sec * 0.55), 0.0, 1.0)
    ir_l = ir_l * (1.0 - 0.55 * late_weight) + lowpass(ir_l, min(950.0, damp_hz * 0.5)) * (0.55 * late_weight)
    ir_r = ir_r * (1.0 - 0.55 * late_weight) + lowpass(ir_r, min(950.0, damp_hz * 0.5)) * (0.55 * late_weight)
    ir = np.stack([ir_l, ir_r], axis=-1).astype(np.float32)
    ir /= float(np.sqrt(np.sum(ir ** 2) * 0.5)) + 1e-8
    if sig.ndim == 1:
        sig = np.stack([sig, sig], axis=-1)
    wl = fftconvolve(sig[:, 0], ir[:, 0], mode="full")
    wr = fftconvolve(sig[:, 1], ir[:, 1], mode="full")
    out = np.zeros((len(wl), 2), dtype=np.float32)
    out[: len(sig)] = sig * (1.0 - wet * 0.38)
    out += np.stack([wl, wr], axis=-1) * wet
    return out


# ==============================================================================
# 1. AUTHENTIC 2005 WAR OF THE WORLDS CONTRABASS BRASS WAR-HORN (~5.55s)
# ==============================================================================
def build_tripod_horn():
    """
    Spielberg / Richard King 2005 contrabass orchestral-mechanical War-Horn (#79 3A.1):
    - Stage 1 (0.00-0.24s): Pressurized biomechanical air-valve intake hiss + pneumatic swell
    - Stage 2 (0.24-3.35s): FluidSynth stacked Tuba (D1/D2) + Contrabass/Bass Trombone (D1/A1/D2) +
      French Horn (D2/A2/D3) + Symphonic Brass Ensemble (D2/D3) pitched down 1.26x into ~29.1-34 Hz
      tectonic register with -38 cent terminal sag over final 1.8s, warm asymmetric brass-bell
      waveshaping, 34 Hz phase-locked sub-bass, and 145 Hz chest-cavity formant resonance.
    - Stage 3 (3.25-5.55s): Multi-tap stereo-decorrelated valley slapback (190ms, 370ms, 610ms)
      convolved with a 4.2s low-passed canyon impulse response (1900 Hz damp).
    """
    os.makedirs(SCRATCH_DIR, exist_ok=True)
    mid_p = os.path.join(SCRATCH_DIR, "tripod_horn.mid")
    raw_wav = os.path.join(SCRATCH_DIR, "tripod_horn_raw.wav")
    tpb = 480  # 120 BPM => 1 beat = 0.50s

    def trk_bytes(ch: int, prog: int, pan: int, notes: list, expr_curve: list):
        evs = [
            (0, bytes([0xC0 | ch, prog])),
            (0, bytes([0xB0 | ch, 7, 127])),
            (0, bytes([0xB0 | ch, 10, pan])),
            (0, bytes([0xB0 | ch, 1, 22])),  # Organic symphonic breath modulation
        ]
        for b_cc, val_cc in expr_curve:
            evs.append((int(b_cc * tpb), bytes([0xB0 | ch, 11, int(np.clip(val_cc, 1, 127))])))
        for b0, d, p, v in notes:
            evs.append((int(b0 * tpb), bytes([0x90 | ch, p, v])))
            evs.append((int((b0 + d) * tpb), bytes([0x80 | ch, p, 0])))
        evs.sort(key=lambda x: x[0])
        buf = bytearray()
        prev = 0
        for t_tick, m in evs:
            dt = t_tick - prev
            prev = t_tick
            vlq = [dt & 0x7F]
            dt >>= 7
            while dt > 0:
                vlq.append((dt & 0x7F) | 0x80)
                dt >>= 7
            buf.extend(reversed(vlq))
            buf.extend(m)
        buf.extend(b"\x00\xFF\x2F\x00")
        return b"MTrk" + struct.pack(">I", len(buf)) + bytes(buf)

    # Smooth orchestral brass crescendo -> colossal sustain -> breath exhaustion
    # At 120 BPM (0.5s/beat), 5.6 beats = 2.80s raw -> 2.80 * 1.26 = 3.53s pitched-down brass core
    expr_pts = [
        (0.00, 38),
        (0.18, 76),
        (0.42, 112),
        (0.75, 127),
        (4.10, 125),
        (4.85, 102),
        (5.45, 58),
        (5.85, 18),
    ]

    us_q = 500000  # 120 BPM
    meta = b"\x00\xFF\x51\x03" + us_q.to_bytes(3, "big") + b"\x00\xFF\x2F\x00"
    meta_c = b"MTrk" + struct.pack(">I", len(meta)) + meta

    # Unison / Octave + Open Fifth contrabass brass stack: D1(26), A1(33), D2(38), A2(45), D3(50)
    t_tuba = trk_bytes(
        0, 58, 56,
        [(0.04, 5.75, 26, 127), (0.06, 5.70, 38, 124)],
        expr_pts,
    )
    t_trom = trk_bytes(
        1, 57, 40,
        [(0.05, 5.70, 26, 125), (0.08, 5.65, 33, 121), (0.06, 5.68, 38, 126)],
        expr_pts,
    )
    t_horn = trk_bytes(
        2, 60, 88,
        [(0.10, 5.60, 38, 123), (0.13, 5.52, 45, 116), (0.15, 5.48, 50, 114)],
        expr_pts,
    )
    t_sect = trk_bytes(
        3, 61, 72,
        [(0.09, 5.60, 38, 118), (0.12, 5.50, 50, 110)],
        expr_pts,
    )

    with open(mid_p, "wb") as f:
        f.write(b"MThd" + struct.pack(">IHHH", 6, 1, 5, tpb) + meta_c + t_tuba + t_trom + t_horn + t_sect)

    subprocess.run(
        ["fluidsynth", "-ni", "-g", "0.92", "-R", "0", "-C", "1", "-r", str(SR), "-F", raw_wav, SOUNDFONT, mid_p],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    with wave.open(raw_wav, "rb") as w:
        raw = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    brass = raw.reshape(-1, 2)

    # Time-varying 1.26x pitch-down resample + -38 cent terminal sag over final 1.8s of blast
    dry_dur = 3.85
    n_dry = int(SR * dry_dur)
    t_dry = np.linspace(0.0, dry_dur, n_dry, dtype=np.float32)

    # Pressurized attack bloom (-14 -> 0 cents in first 0.28s) + -38 cent terminal sag (1.80s -> 3.60s)
    attack_cents = -14.0 * np.exp(-np.maximum(0.0, t_dry - 0.12) * 11.0)
    sag_u = np.clip((t_dry - 1.80) / 1.80, 0.0, 1.0)
    sag_smooth = sag_u * sag_u * (3.0 - 2.0 * sag_u)
    cents = attack_cents - 38.0 * sag_smooth
    sag_ratio = np.power(2.0, cents / 1200.0).astype(np.float32)

    # Shift brass entry to t = 0.14s so pressurized air-valve intake (0..0.24s) leads into the blast
    lead_samples = int(0.14 * SR)
    inst_rate = (1.0 / 1.26) * sag_ratio
    src_pos = np.cumsum(inst_rate) - inst_rate[0]
    src_idx = np.clip(src_pos - lead_samples / 1.26, 0.0, len(brass) - 1.001)
    active_mask = (t_dry >= 0.12).astype(np.float32)

    base_idx = np.arange(len(brass), dtype=np.float32)
    l_br = np.interp(src_idx, base_idx, brass[:, 0]).astype(np.float32) * active_mask
    r_br = np.interp(src_idx, base_idx, brass[:, 1]).astype(np.float32) * active_mask

    # Smooth brass body envelope: majestic 0.14..0.46s swell -> massive 0.46..2.85s sustain -> 2.85..3.68s release
    swell_in = np.clip((t_dry - 0.12) / 0.34, 0.0, 1.0) ** 1.35
    swell_out = 1.0 - (np.clip((t_dry - 2.82) / 0.88, 0.0, 1.0) ** 1.45)
    brass_env = swell_in * swell_out

    l_br *= brass_env
    r_br *= brass_env

    # Normalize raw resampled brass prior to warm asymmetric brass-bell saturation
    br_peak = float(np.max(np.abs([l_br, r_br]))) + 1e-8
    l_norm = l_br / br_peak
    r_norm = r_br / br_peak

    # Stage 1 (0.00 - 0.24s): Pressurized biomechanical air-valve intake hiss & bellow thump
    rng = np.random.default_rng(2005)
    intake_env = (
        np.clip(t_dry / 0.15, 0.0, 1.0)
        * np.exp(-np.maximum(0.0, t_dry - 0.19) * 9.5)
    )
    valve_pop = (
        np.sin(2.0 * np.pi * np.cumsum(64.0 - 28.0 * np.clip(t_dry / 0.25, 0.0, 1.0)) / SR)
        * np.exp(-((t_dry - 0.08) ** 2) / 0.0035)
        * 0.24
    )
    air_rush_l = (
        bandpass(rng.standard_normal(n_dry).astype(np.float32), 150.0, 1350.0) * 0.22
        + bandpass(rng.standard_normal(n_dry).astype(np.float32), 1500.0, 3900.0) * 0.11
    ) * intake_env
    air_rush_r = (
        bandpass(rng.standard_normal(n_dry).astype(np.float32), 150.0, 1350.0) * 0.22
        + bandpass(rng.standard_normal(n_dry).astype(np.float32), 1500.0, 3900.0) * 0.11
    ) * intake_env

    # Stage 2 (0.24 - 3.35s): Warm asymmetric brass-bell waveshaping (even + odd brass harmonics, zero thin buzz!)
    def warm_brass_bell(x: np.ndarray) -> np.ndarray:
        shaped = np.tanh(x * 2.6 + 0.18 * (x * x))
        # Remove DC bias introduced by x^2 asymmetry and velvet-roll harsh upper fizz above 3.1 kHz
        return lowpass(highpass(shaped, 22.0), 3100.0)

    sat_l = warm_brass_bell(l_norm)
    sat_r = warm_brass_bell(r_norm)

    # Phase-locked 34 Hz -> 29.1 Hz sub-bass + D1/1.26 = 29.13 Hz tectonic fundamental lock
    sub_34_f = 34.0 * sag_ratio
    sub_29_f = (36.708 / 1.26) * sag_ratio  # Exact D1 / 1.26 = 29.13 Hz fundamental!
    sub_env = (np.clip((t_dry - 0.15) / 0.28, 0.0, 1.0) ** 1.2) * (
        1.0 - np.clip((t_dry - 2.85) / 0.88, 0.0, 1.0) ** 1.3
    )
    sub_layer = (
        0.30 * np.sin(2.0 * np.pi * np.cumsum(sub_34_f) / SR)
        + 0.26 * np.sin(2.0 * np.pi * np.cumsum(sub_29_f) / SR)
    ).astype(np.float32) * sub_env

    # 145 Hz chest-cavity formant resonance (physical thoracic resonance of the 2005 horn)
    chest_formant_l = bandpass(sat_l, 118.0, 176.0, order=2) * 0.52
    chest_formant_r = bandpass(sat_r, 118.0, 176.0, order=2) * 0.52
    chest_harmonic = (
        np.sin(2.0 * np.pi * np.cumsum(145.6 * sag_ratio) / SR).astype(np.float32)
        * sub_env
        * 0.11
    )

    dry_l = l_norm * 0.46 + sat_l * 0.56 + chest_formant_l + chest_harmonic + sub_layer + air_rush_l + valve_pop
    dry_r = r_norm * 0.46 + sat_r * 0.56 + chest_formant_r + chest_harmonic + sub_layer + air_rush_r + valve_pop

    # Stage 3: Multi-tap valley slapback (190ms, 370ms, 610ms L/R stereo-decorrelated reflections)
    total_dur = 5.55
    n_total = int(SR * total_dur)
    slap = np.zeros((n_total, 2), dtype=np.float32)
    slap[:n_dry, 0] = dry_l
    slap[:n_dry, 1] = dry_r

    taps = [
        (0.184, 0.198, 0.34, 1850.0),  # ~190ms valley wall reflection
        (0.378, 0.362, 0.24, 1420.0),  # ~370ms opposite ridge slapback
        (0.602, 0.624, 0.16, 1080.0),  # ~610ms distant horizon bounce
        (0.940, 0.912, 0.09, 820.0),   # ~925ms deep valley roll
    ]
    for d_l, d_r, gain_tap, cut_hz in taps:
        off_l = int(d_l * SR)
        off_r = int(d_r * SR)
        tl = lowpass(dry_r, cut_hz) * gain_tap  # Cross-stereo valley bounce for huge width
        tr = lowpass(dry_l, cut_hz) * gain_tap
        end_l = min(n_total, off_l + n_dry)
        end_r = min(n_total, off_r + n_dry)
        slap[off_l:end_l, 0] += tl[: end_l - off_l]
        slap[off_r:end_r, 1] += tr[: end_r - off_r]

    # Convolve with 4.2s low-passed canyon impulse response (1900 Hz damp)
    verbed = canyon_reverb(slap, sec=4.2, wet=0.46, damp_hz=1900.0, decay_rate=1.08, seed=205)
    final_horn = verbed[:n_total]
    save_mp3("tripod_horn", final_horn, normalize_peak=0.90, fade_out_sec=0.45)


# ==============================================================================
# 2. MASSIVE DUAL-LAYER TRIPOD SEISMIC FOOT-PLANT (~1.65s)
# ==============================================================================
def build_tripod_step(rng: np.random.Generator):
    """
    Dual-layer Harvester foot-plant (#79 3A.2):
    - Layer A: Deep 85 Hz -> 38 Hz tectonic sub-bass ground boom (exp(-t * 3.1)) +
      heavy 42 Hz -> 33 Hz seismic ground-wave tail (0.9s+ decay) so footsteps rumble
      ominously through 160-380 Hz low-pass filters even at 250m!
    - Layer B: Close-field concrete/asphalt crush, scattering gravel grains, and
      hydraulic triple-claw lock (240-2400 Hz + 680 -> 290 Hz piston slam).
    """
    dur = 1.65
    n = int(SR * dur)
    t = np.linspace(0.0, dur, n, dtype=np.float32)

    # Layer A: Tectonic 85 Hz -> 38 Hz primary sub-bass ground boom + 42 Hz 0.9s+ seismic tail
    attack = 1.0 - np.exp(-t / 0.005)
    f_boom = 38.0 + 47.0 * np.exp(-t * 5.8)  # 85 Hz -> 38 Hz sweep over ~0.55s
    sub_boom = np.sin(2.0 * np.pi * np.cumsum(f_boom) / SR) * attack * np.exp(-t * 3.1) * 0.95

    f_seismic = 42.0 - 8.0 * np.clip(t / 1.4, 0.0, 1.0)
    earth_mod = 0.72 + 0.28 * lowpass(rng.standard_normal(n).astype(np.float32), 65.0)
    seismic_tail = (
        np.sin(2.0 * np.pi * np.cumsum(f_seismic) / SR) * 0.56
        + np.sin(2.0 * np.pi * np.cumsum(f_seismic * 1.85) / SR) * 0.24
    ) * np.clip(t / 0.03, 0.0, 1.0) * np.exp(-t * 1.75) * earth_mod

    low_rumble = lowpass(rng.standard_normal(n).astype(np.float32), 145.0) * np.exp(-t * 2.15) * 0.42

    # Layer B: Hydraulic piston slam (680 -> 290 Hz) + pneumatic triple-claw lock + asphalt crush
    f_piston = 290.0 + 390.0 * np.exp(-t * 11.5)
    piston_slam = (
        np.sin(2.0 * np.pi * np.cumsum(f_piston) / SR) * 0.65
        + np.sin(2.0 * np.pi * np.cumsum(f_piston * 1.52) / SR) * 0.35
    ) * np.exp(-t * 12.5) * 0.34

    # 3 articulated biomechanical talons biting into asphalt
    claw_l = np.zeros(n, dtype=np.float32)
    claw_r = np.zeros(n, dtype=np.float32)
    for t_claw, f_c, amp_c, pan_c in [
        (0.012, 820.0, 0.38, -0.25),
        (0.058, 640.0, 0.32, 0.30),
        (0.118, 510.0, 0.27, -0.10),
    ]:
        i0 = int(t_claw * SR)
        sn = min(int(0.16 * SR), n - i0)
        ts = np.linspace(0.0, sn / SR, sn, dtype=np.float32)
        clank = (
            bandpass(rng.standard_normal(sn).astype(np.float32), 260.0, 2350.0) * 0.65
            + np.sin(2.0 * np.pi * (f_c * np.exp(-ts * 14.0) + 240.0) * ts) * 0.45
        ) * np.exp(-ts * 24.0) * amp_c
        claw_l[i0 : i0 + sn] += clank * (1.0 - max(0.0, pan_c))
        claw_r[i0 : i0 + sn] += clank * (1.0 + min(0.0, pan_c))

    # Heavy close-field concrete/asphalt fracture (240 - 2400 Hz)
    crush_l = np.tanh(bandpass(rng.standard_normal(n).astype(np.float32), 240.0, 2400.0) * 1.85) * np.exp(-t * 8.8) * 0.56
    crush_r = np.tanh(bandpass(rng.standard_normal(n).astype(np.float32), 240.0, 2400.0) * 1.85) * np.exp(-t * 8.8) * 0.56

    # Scattering gravel & broken pavement debris (0.08 - 0.95s)
    gravel_l = np.zeros(n, dtype=np.float32)
    gravel_r = np.zeros(n, dtype=np.float32)
    for _ in range(20):
        tg = float(rng.uniform(0.07, 0.88))
        ig = int(tg * SR)
        gn = min(int(0.055 * SR), n - ig)
        if gn <= 8:
            continue
        t_loc = np.linspace(0.0, gn / SR, gn, dtype=np.float32)
        f_g = float(rng.uniform(750.0, 2350.0))
        grain = bandpass(rng.standard_normal(gn).astype(np.float32), f_g * 0.65, min(3800.0, f_g * 1.65)) * np.exp(-t_loc * 55.0)
        amp_g = float(rng.uniform(0.05, 0.16)) * np.exp(-tg * 1.4)
        pan_g = float(rng.uniform(-0.7, 0.7))
        gravel_l[ig : ig + gn] += grain * amp_g * (0.65 - 0.35 * pan_g)
        gravel_r[ig : ig + gn] += grain * amp_g * (0.65 + 0.35 * pan_g)

    core_mono = sub_boom + seismic_tail + low_rumble + piston_slam
    stereo = np.stack(
        [core_mono + crush_l + claw_l + gravel_l, core_mono + crush_r + claw_r + gravel_r],
        axis=-1,
    ).astype(np.float32)

    verbed = canyon_reverb(stereo, sec=1.15, wet=0.22, damp_hz=2100.0, decay_rate=2.1, seed=302)
    save_mp3("tripod_step", verbed[:n], normalize_peak=0.90, fade_out_sec=0.16)


# ==============================================================================
# 3. NEW: TRIPOD HYDRAULIC LEG-LIFT GROAN & CABLE CLATTER (~1.25s)
# ==============================================================================
def build_tripod_leg_lift(rng: np.random.Generator):
    """
    Strained hydraulic leg-lift cylinder groan + whip-like steel suspension cable clatter (#79 3A.3):
    - Strained metallic hydraulic cylinder groan: multi-harmonic sawtooth/formant glide
      118 Hz -> 192 Hz -> 134 Hz filtered through resonant bandpass 160-780 Hz + sub-actuator torque.
    - Whip-like steel suspension cable clatter: 4 stochastic metallic cable snaps at
      t = 0.08, 0.21, 0.37, 0.54s in 1.6-4.8 kHz.
    - Falling asphalt grit trickling off lifted claw.
    """
    dur = 1.25
    n = int(SR * dur)
    t = np.linspace(0.0, dur, n, dtype=np.float32)

    # Smooth strained glide: 118 Hz (t=0) -> 192 Hz (t=0.42s) -> 134 Hz (t=1.08s)
    rise = np.clip(t / 0.42, 0.0, 1.0)
    rise_s = rise * rise * (3.0 - 2.0 * rise)
    fall = np.clip((t - 0.42) / 0.68, 0.0, 1.0)
    fall_s = fall * fall * (3.0 - 2.0 * fall)
    f_glide = 118.0 + (192.0 - 118.0) * rise_s - (192.0 - 134.0) * fall_s
    # Subtle mechanical stick-slip micro-flutter under load
    f_glide += 2.2 * np.sin(2.0 * np.pi * 17.5 * t) * np.exp(-t * 0.9)

    phase = np.cumsum(f_glide) / SR
    # Band-limited multi-harmonic sawtooth alloy groan
    raw_saw = np.zeros(n, dtype=np.float32)
    for k, w_k in [(1.0, 1.0), (1.5, 0.42), (2.0, 0.68), (3.0, 0.46), (4.01, 0.32), (5.03, 0.22), (6.0, 0.14)]:
        raw_saw += (w_k * np.sin(2.0 * np.pi * k * phase)).astype(np.float32)

    groan_env = (
        np.clip(t / 0.09, 0.0, 1.0)
        * (1.0 - np.clip((t - 0.84) / 0.38, 0.0, 1.0) ** 1.4)
    )
    groan_body = bandpass(np.tanh(raw_saw * 1.45), 160.0, 780.0, order=3) * groan_env * 0.72
    # Deep hydraulic actuator pressure undertone (59 -> 96 -> 67 Hz)
    sub_torque = np.sin(2.0 * np.pi * 0.5 * phase).astype(np.float32) * groan_env * 0.32
    pneumatic_unseal = (
        bandpass(rng.standard_normal(n).astype(np.float32), 750.0, 2900.0)
        * np.exp(-((t - 0.11) ** 2) / 0.012)
        * 0.22
    )

    # 4 whip-like steel suspension cable snaps at t = 0.08, 0.21, 0.37, 0.54s (1.6 - 4.8 kHz)
    cable_l = np.zeros(n, dtype=np.float32)
    cable_r = np.zeros(n, dtype=np.float32)
    cable_events = [
        (0.08, 4350.0, 1740.0, 0.48, -0.38),
        (0.21, 4680.0, 1890.0, 0.42, 0.44),
        (0.37, 3980.0, 1640.0, 0.37, -0.22),
        (0.54, 4220.0, 1780.0, 0.31, 0.30),
    ]
    for t_ev, f_hi, f_lo, amp_ev, pan_ev in cable_events:
        i0 = int((t_ev + float(rng.uniform(-0.008, 0.008))) * SR)
        i0 = max(0, min(n - 32, i0))
        sn = min(int(0.19 * SR), n - i0)
        ts = np.linspace(0.0, sn / SR, sn, dtype=np.float32)
        # Dispersion chirp of tensioned steel suspension cable + high metallic ring
        f_whip = f_lo + (f_hi - f_lo) * np.exp(-ts * 42.0)
        whip_chirp = np.sin(2.0 * np.pi * np.cumsum(f_whip) / SR) * np.exp(-ts * 26.0) * 0.55
        cable_modes = (
            np.sin(2.0 * np.pi * f_lo * ts) * np.exp(-ts * 19.0) * 0.35
            + np.sin(2.0 * np.pi * (f_lo * 1.63) * ts) * np.exp(-ts * 24.0) * 0.28
        )
        clatter_noise = bandpass(rng.standard_normal(sn).astype(np.float32), 1600.0, 4800.0) * np.exp(-ts * 36.0) * 0.62
        snap_sig = (whip_chirp + cable_modes + clatter_noise) * amp_ev
        cable_l[i0 : i0 + sn] += snap_sig * (0.72 - 0.28 * pan_ev)
        cable_r[i0 : i0 + sn] += snap_sig * (0.72 + 0.28 * pan_ev)

    # Falling asphalt grit & pebbles trickling from rising claw (0.14 - 1.12s)
    grit_l = np.zeros(n, dtype=np.float32)
    grit_r = np.zeros(n, dtype=np.float32)
    for _ in range(24):
        tg = float(rng.uniform(0.14, 1.08))
        ig = int(tg * SR)
        gn = min(int(0.04 * SR), n - ig)
        if gn <= 8:
            continue
        t_loc = np.linspace(0.0, gn / SR, gn, dtype=np.float32)
        grain = bandpass(rng.standard_normal(gn).astype(np.float32), 1200.0, 4600.0) * np.exp(-t_loc * 70.0)
        amp_g = float(rng.uniform(0.04, 0.13)) * (1.0 - 0.55 * (tg / dur))
        pan_g = float(rng.uniform(-0.65, 0.65))
        grit_l[ig : ig + gn] += grain * amp_g * (0.65 - 0.35 * pan_g)
        grit_r[ig : ig + gn] += grain * amp_g * (0.65 + 0.35 * pan_g)

    core = groan_body + sub_torque + pneumatic_unseal
    stereo = np.stack([core + cable_l + grit_l, core + cable_r + grit_r], axis=-1).astype(np.float32)
    verbed = canyon_reverb(stereo, sec=0.68, wet=0.18, damp_hz=2600.0, decay_rate=3.1, seed=303)
    save_mp3("tripod_leg_lift", verbed[:n], normalize_peak=0.86, fade_out_sec=0.14)


# ==============================================================================
# 4. NEW: INDOOR WINDOWPANE / WALL-PIPE / RAFTER HOUSE RATTLE (~1.45s)
# ==============================================================================
def build_tripod_house_rattle(rng: np.random.Generator):
    """
    Sympathetic indoor house rattle triggered when player.underRoof within 85m of a Harvester step (#79 3A.4):
    - Sympathetic windowpane glass buzz: 112 Hz AM-modulated 1.8-3.6 kHz glass-in-sash rattle burst
    - Wall-pipe metallic clatter: 410 Hz + 790 Hz damped cylindrical pipe modes
    - Low wooden/concrete ceiling rafter creak (90-210 Hz) + muffled room-mode structural thump & dust trickle
    """
    dur = 1.45
    n = int(SR * dur)
    t = np.linspace(0.0, dur, n, dtype=np.float32)

    # Muffled interior structural shockwave thump through foundation/walls
    room_thump = (
        np.sin(2.0 * np.pi * np.cumsum(66.0 - 20.0 * np.clip(t / 0.35, 0.0, 1.0)) / SR)
        * np.clip(t / 0.012, 0.0, 1.0)
        * np.exp(-t * 5.8)
        * 0.42
    )

    # Layer A: Sympathetic windowpane glass buzz (112 Hz AM-modulated 1.8 - 3.6 kHz rattle burst)
    buzz_env = (
        np.clip((t - 0.015) / 0.045, 0.0, 1.0) * np.exp(-np.maximum(0.0, t - 0.05) * 3.2)
        + 0.38 * np.exp(-((t - 0.29) ** 2) / 0.022)
    )
    am_112_l = 0.42 + 0.58 * np.maximum(0.0, np.sin(2.0 * np.pi * 112.0 * t))
    am_112_r = 0.42 + 0.58 * np.maximum(0.0, np.sin(2.0 * np.pi * 114.5 * t + 0.7))

    pane_modes_l = (
        0.24 * np.sin(2.0 * np.pi * 1945.0 * t)
        + 0.20 * np.sin(2.0 * np.pi * 2530.0 * t)
        + 0.14 * np.sin(2.0 * np.pi * 3280.0 * t)
        + 0.52 * bandpass(rng.standard_normal(n).astype(np.float32), 1800.0, 3600.0)
    ) * am_112_l * buzz_env * 0.50

    pane_modes_r = (
        0.22 * np.sin(2.0 * np.pi * 2015.0 * t)
        + 0.21 * np.sin(2.0 * np.pi * 2610.0 * t)
        + 0.13 * np.sin(2.0 * np.pi * 3410.0 * t)
        + 0.52 * bandpass(rng.standard_normal(n).astype(np.float32), 1800.0, 3600.0)
    ) * am_112_r * buzz_env * 0.50

    # Layer B: Wall-pipe & radiator metallic clatter (410 Hz + 790 Hz damped modes)
    pipe_l = np.zeros(n, dtype=np.float32)
    pipe_r = np.zeros(n, dtype=np.float32)
    for t_p, amp_p, pan_p in [(0.028, 0.44, 0.45), (0.105, 0.36, 0.40), (0.215, 0.28, -0.35), (0.375, 0.19, 0.38)]:
        i0 = int(t_p * SR)
        sn = min(int(0.28 * SR), n - i0)
        ts = np.linspace(0.0, sn / SR, sn, dtype=np.float32)
        clank = (
            0.52 * np.sin(2.0 * np.pi * 410.0 * ts) * np.exp(-ts * 13.5)
            + 0.42 * np.sin(2.0 * np.pi * 790.0 * ts) * np.exp(-ts * 16.5)
            + 0.22 * np.sin(2.0 * np.pi * 1235.0 * ts) * np.exp(-ts * 22.0)
            + 0.34 * bandpass(rng.standard_normal(sn).astype(np.float32), 380.0, 1650.0) * np.exp(-ts * 32.0)
        ) * amp_p
        pipe_l[i0 : i0 + sn] += clank * (0.65 - 0.35 * pan_p)
        pipe_r[i0 : i0 + sn] += clank * (0.65 + 0.35 * pan_p)

    # Layer C: Low wooden / concrete ceiling rafter creak (90 - 210 Hz stick-slip groan)
    creak_env = (
        np.clip((t - 0.06) / 0.14, 0.0, 1.0)
        * np.exp(-np.maximum(0.0, t - 0.22) * 2.15)
        * (0.68 + 0.32 * np.sin(2.0 * np.pi * 14.0 * t))
    )
    f_creak = 176.0 - 68.0 * np.clip((t - 0.06) / 1.05, 0.0, 1.0) + 16.0 * np.sin(2.0 * np.pi * 4.2 * t)
    ph_creak = np.cumsum(f_creak) / SR
    raw_creak = (
        np.sin(2.0 * np.pi * ph_creak)
        + 0.58 * np.sin(2.0 * np.pi * 2.0 * ph_creak)
        + 0.30 * np.sin(2.0 * np.pi * 3.0 * ph_creak)
    ).astype(np.float32)
    rafter_creak = bandpass(np.tanh(raw_creak * 1.5), 90.0, 225.0, order=2) * creak_env * 0.56

    # Subtle plaster / ceiling ash dust trickle (0.16 - 1.25s)
    dust_env = np.clip((t - 0.14) / 0.18, 0.0, 1.0) * np.exp(-np.maximum(0.0, t - 0.30) * 2.4)
    dust_l = bandpass(rng.standard_normal(n).astype(np.float32), 1500.0, 4400.0) * dust_env * 0.08
    dust_r = bandpass(rng.standard_normal(n).astype(np.float32), 1500.0, 4400.0) * dust_env * 0.08

    stereo = np.stack(
        [room_thump + rafter_creak + pane_modes_l + pipe_l + dust_l,
         room_thump + rafter_creak + pane_modes_r + pipe_r + dust_r],
        axis=-1,
    ).astype(np.float32)

    # Tight claustrophobic indoor room reflection
    verbed = canyon_reverb(stereo, sec=0.42, wet=0.19, damp_hz=2700.0, decay_rate=5.2, seed=304)
    save_mp3("tripod_house_rattle", verbed[:n], normalize_peak=0.86, fade_out_sec=0.14)


def build_all_sfx():
    rng = np.random.default_rng(1337)

    # 2, 2b, 2c: Upgraded & New TriPod Terror SFX
    build_tripod_step(rng)
    build_tripod_leg_lift(rng)
    build_tripod_house_rattle(rng)

    # 3. tripod_beam: rising thermal plasma charge -> roaring heat-ray
    n = int(SR * 2.4)
    t = np.linspace(0, 2.4, n, dtype=np.float32)
    charge_mask = np.clip(t / 0.85, 0, 1)
    roar_mask = np.clip((t - 0.85) / 0.12, 0, 1) * np.exp(-np.maximum(0, t - 2.0) * 6.0)
    hum_f = 110 + 360 * (charge_mask ** 2)
    charge_sig = np.sin(2 * np.pi * np.cumsum(hum_f) / SR) * (1 - roar_mask * 0.4) * 0.35
    plasma = np.tanh(bandpass(rng.standard_normal(n), 180, 4200) * 4.5) * roar_mask * 0.75
    sizzle = highpass(rng.standard_normal(n), 3200) * roar_mask * 0.35
    save_mp3("tripod_beam", canyon_reverb(charge_sig + plasma + sizzle, sec=1.4, wet=0.3)[: int(SR * 2.5)])

    # 4. Weapons
    def make_gun(name, dur, body_f0, body_f1, decay, crack_lo, crack_hi, punch=1.0):
        n_g = int(SR * dur)
        tg = np.linspace(0, dur, n_g, dtype=np.float32)
        freq = body_f0 * np.exp(-tg * 38.0) + body_f1
        body = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.exp(-tg * decay) * punch
        crack = bandpass(rng.standard_normal(n_g), crack_lo, crack_hi) * np.exp(-tg * (decay * 1.4))
        tail = lowpass(rng.standard_normal(n_g), 1400) * np.exp(-tg * 6.5) * 0.32
        sig = np.tanh((body + crack + tail) * 2.2)
        save_mp3(name, canyon_reverb(sig, sec=0.65, wet=0.18)[: int(SR * (dur + 0.35))])

    make_gun("gun_carbine", 0.38, 220, 62, 22, 650, 6500, 1.1)
    make_gun("gun_pistol", 0.24, 340, 110, 34, 1400, 5000, 0.55)  # Suppressed sharp thwip
    make_gun("gun_shotgun", 0.55, 165, 42, 14, 420, 5200, 1.45)
    make_gun("gun_dmr", 0.50, 260, 55, 17, 900, 7200, 1.25)

    # gun_rail: sharp electromagnetic crack + high resonant ring
    n = int(SR * 0.72)
    t = np.linspace(0, 0.72, n, dtype=np.float32)
    snap = bandpass(rng.standard_normal(n), 500, 8000) * np.exp(-t * 28.0)
    zap = np.sin(2 * np.pi * (1600 * np.exp(-t * 6.0) + 220) * t) * np.exp(-t * 7.5) * 0.65
    sub = np.sin(2 * np.pi * 65 * t) * np.exp(-t * 14.0) * 0.6
    save_mp3("gun_rail", canyon_reverb(np.tanh((snap + zap + sub) * 2.4), sec=0.9, wet=0.25)[: int(SR * 0.9)])

    # 5. reload: metallic mag click + slide rack
    n = int(SR * 0.95)
    sig = np.zeros(n, dtype=np.float32)
    for t_ev, f_ev, w_ev in [(0.05, 1400, 0.45), (0.42, 1850, 0.7), (0.68, 2400, 0.85)]:
        idx = int(t_ev * SR)
        seg_n = min(int(0.11 * SR), n - idx)
        ts = np.linspace(0, seg_n / SR, seg_n, dtype=np.float32)
        click = (
            bandpass(rng.standard_normal(seg_n), f_ev * 0.6, f_ev * 2.4)
            + np.sin(2 * np.pi * f_ev * ts) * 0.3
        ) * np.exp(-ts * 45.0)
        sig[idx : idx + seg_n] += click * w_ev
    save_mp3("reload", sig)

    # 6. hit_flesh & hit_metal
    n = int(SR * 0.2)
    t = np.linspace(0, 0.2, n, dtype=np.float32)
    flesh = lowpass(rng.standard_normal(n), 900) * np.exp(-t * 32.0) + np.sin(2 * np.pi * 115 * t) * np.exp(-t * 28.0) * 0.5
    save_mp3("hit_flesh", flesh, fade_out_sec=0.02)

    metal = (
        np.sin(2 * np.pi * 2450 * t) * np.exp(-t * 18.0) * 0.45
        + np.sin(2 * np.pi * 3870 * t) * np.exp(-t * 24.0) * 0.35
        + bandpass(rng.standard_normal(n), 2000, 7500) * np.exp(-t * 35.0) * 0.6
    )
    save_mp3("hit_metal", metal, fade_out_sec=0.02)

    # 7. bleed_heartbeat
    n = int(SR * 0.85)
    t = np.linspace(0, 0.85, n, dtype=np.float32)
    hb = (
        np.sin(2 * np.pi * 52 * t) * np.exp(-((t - 0.1) ** 2) / 0.0018)
        + 0.7 * np.sin(2 * np.pi * 48 * t) * np.exp(-((t - 0.32) ** 2) / 0.0022)
    )
    save_mp3("bleed_heartbeat", hb)

    # 8. heal (cloth tear + respirator hiss)
    n = int(SR * 0.85)
    t = np.linspace(0, 0.85, n, dtype=np.float32)
    cloth = bandpass(rng.standard_normal(n), 900, 3800) * np.exp(-((t - 0.22) ** 2) / 0.012) * 0.5
    hiss = highpass(rng.standard_normal(n), 2800) * np.exp(-((t - 0.55) ** 2) / 0.018) * 0.4
    save_mp3("heal", cloth + hiss)

    # 9. loot_open
    n = int(SR * 0.45)
    t = np.linspace(0, 0.45, n, dtype=np.float32)
    latch = bandpass(rng.standard_normal(n), 700, 4200) * np.exp(-t * 24.0) + np.sin(2 * np.pi * 620 * t) * np.exp(-t * 22.0) * 0.3
    save_mp3("loot_open", latch)

    # 10. flare_throw (whoosh + ignite fizz)
    n = int(SR * 1.1)
    t = np.linspace(0, 1.1, n, dtype=np.float32)
    whoosh = bandpass(rng.standard_normal(n), 300, 1400) * np.exp(-((t - 0.18) ** 2) / 0.012)
    fizz = bandpass(rng.standard_normal(n), 1800, 6800) * np.clip((t - 0.35) / 0.1, 0, 1) * np.exp(-(t - 0.35) * 1.8) * 0.55
    save_mp3("flare_throw", whoosh + fizz)

    # 11. emp_blast
    n = int(SR * 1.4)
    t = np.linspace(0, 1.4, n, dtype=np.float32)
    drop = np.sin(2 * np.pi * np.cumsum(900 * np.exp(-t * 5.2) + 42) / SR) * np.exp(-t * 2.8)
    arc = bandpass(rng.standard_normal(n), 1500, 7500) * np.exp(-t * 9.0) * 0.65
    save_mp3("emp_blast", canyon_reverb(drop + arc, sec=1.2, wet=0.3)[: int(SR * 1.5)])

    # 12. extract_siren (industrial klaxon double pulse)
    n = int(SR * 2.2)
    t = np.linspace(0, 2.2, n, dtype=np.float32)
    pulse = (np.sin(2 * np.pi * 0.9 * t) > -0.1).astype(np.float32)
    klax = (np.sin(2 * np.pi * 440 * t) + 0.5 * np.sin(2 * np.pi * 660 * t) + 0.3 * np.sin(2 * np.pi * 880 * t)) * np.exp(-t * 0.4) * pulse
    save_mp3("extract_siren", canyon_reverb(np.tanh(klax * 1.4), sec=1.6, wet=0.35)[: int(SR * 2.4)])

    # 13. thunder
    n = int(SR * 3.8)
    t = np.linspace(0, 3.8, n, dtype=np.float32)
    crack = bandpass(rng.standard_normal(n), 220, 2800) * np.exp(-t * 6.0) * 0.7
    rumble = lowpass(rng.standard_normal(n), 170) * (0.6 * np.exp(-t * 0.95) + 0.4 * np.exp(-((t - 0.8) ** 2) / 0.3))
    save_mp3("thunder", canyon_reverb(crack + rumble, sec=2.2, wet=0.3)[: int(SR * 4.0)])

    # 14. ui_click
    n = int(SR * 0.06)
    t = np.linspace(0, 0.06, n, dtype=np.float32)
    click = np.sin(2 * np.pi * 1250 * t) * np.exp(-t * 90.0) * 0.45 + bandpass(rng.standard_normal(n), 1800, 5000) * np.exp(-t * 110.0) * 0.5
    save_mp3("ui_click", click, fade_out_sec=0.008)

    # 15. rain_loop (seamless 11.2s rain + wind bed, zero-click wrap crossfade)
    n = int(SR * 12.0)
    raw_rain = rng.standard_normal(n).astype(np.float32)
    steady = bandpass(raw_rain, 650, 5200) * 0.35 + lowpass(raw_rain, 260) * 0.28
    xf = int(SR * 0.8)
    fade = np.linspace(0, 1, xf, dtype=np.float32)
    loop_sig = steady[:-xf].copy()
    loop_sig[:xf] = loop_sig[:xf] * fade + steady[-xf:] * (1.0 - fade)
    save_mp3("rain_loop", loop_sig, normalize_peak=0.45, fade_out_sec=0.0)


def main():
    build_tripod_horn()
    build_all_sfx()
    print("All 22 SFX generated!")


if __name__ == "__main__":
    main()

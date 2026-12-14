#!/usr/bin/env python3
"""
Generate all cinematic & tactical SFX for ASHLINE.
- tripod_horn.mp3 uses FluidSynth stacked Tuba + Trombone + Horn blast + sub-bass + canyon reverb.
- Combat, storm, mechanical, and UI SFX synthesized in high-resolution DSP + ffmpeg MP3.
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


def save_mp3(name: str, mono_or_stereo: np.ndarray, normalize_peak: float = 0.9):
    os.makedirs(SFX_DIR, exist_ok=True)
    os.makedirs(SCRATCH_DIR, exist_ok=True)
    arr = mono_or_stereo.astype(np.float32)
    if arr.ndim == 1:
        arr = np.stack([arr, arr], axis=-1)
    peak = np.max(np.abs(arr)) + 1e-8
    arr = arr * (normalize_peak / peak)
    pcm = np.clip(arr * 32767.0, -32767.0, 32767.0).astype(np.int16)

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
    print(f"[SFX] {name}.mp3 ({len(arr)/SR:.2f}s)")


def bandpass(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    sos = butter(3, [lo, min(hi, SR * 0.48)], btype="bandpass", fs=SR, output="sos")
    return sosfilt(sos, x)


def lowpass(x: np.ndarray, cut: float) -> np.ndarray:
    sos = butter(3, min(cut, SR * 0.48), btype="lowpass", fs=SR, output="sos")
    return sosfilt(sos, x)


def highpass(x: np.ndarray, cut: float) -> np.ndarray:
    sos = butter(3, cut, btype="highpass", fs=SR, output="sos")
    return sosfilt(sos, x)


def canyon_reverb(sig: np.ndarray, sec: float = 3.2, wet: float = 0.42) -> np.ndarray:
    rng = np.random.default_rng(88)
    n = int(SR * sec)
    t = np.linspace(0, sec, n, dtype=np.float32)
    env = np.exp(-t * 1.45) * np.minimum(1.0, t / 0.025)
    ir = np.stack([rng.standard_normal(n) * env, rng.standard_normal(n) * env], axis=-1).astype(np.float32)
    ir[:, 0] = lowpass(ir[:, 0], 2600)
    ir[:, 1] = lowpass(ir[:, 1], 2600)
    ir /= np.sqrt(np.sum(ir ** 2) * 0.5) + 1e-8
    if sig.ndim == 1:
        sig = np.stack([sig, sig], axis=-1)
    wl = fftconvolve(sig[:, 0], ir[:, 0], mode="full")
    wr = fftconvolve(sig[:, 1], ir[:, 1], mode="full")
    out = np.zeros((len(wl), 2), dtype=np.float32)
    out[: len(sig)] = sig * (1.0 - wet * 0.4)
    out += np.stack([wl, wr], axis=-1) * wet
    return out


# ==============================================================================
# 1. TERRIFYING TRIPOD WAR-HORN (FluidSynth stacked low brass + sub-octave + canyon)
# ==============================================================================
def build_tripod_horn():
    os.makedirs(SCRATCH_DIR, exist_ok=True)
    mid_p = os.path.join(SCRATCH_DIR, "tripod_horn.mid")
    raw_wav = os.path.join(SCRATCH_DIR, "tripod_horn_raw.wav")
    tpb = 480

    def trk_bytes(ch, prog, notes):
        evs = [(0, bytes([0xC0 | ch, prog])), (0, bytes([0xB0 | ch, 7, 127]))]
        for b0, d, p, v in notes:
            evs.append((int(b0 * tpb), bytes([0x90 | ch, p, v])))
            evs.append((int((b0 + d) * tpb), bytes([0x80 | ch, p, 0])))
        evs.sort(key=lambda x: x[0])
        buf = bytearray()
        prev = 0
        for t, m in evs:
            dt = t - prev
            prev = t
            # vlq
            v = [dt & 0x7F]
            dt >>= 7
            while dt > 0:
                v.append((dt & 0x7F) | 0x80)
                dt >>= 7
            buf.extend(reversed(v))
            buf.extend(m)
        buf.extend(b"\x00\xFF\x2F\x00")
        return b"MTrk" + struct.pack(">I", len(buf)) + bytes(buf)

    us_q = 500000
    meta = b"\x00\xFF\x51\x03" + us_q.to_bytes(3, "big") + b"\x00\xFF\x2F\x00"
    meta_c = b"MTrk" + struct.pack(">I", len(meta)) + meta
    t_tuba = trk_bytes(0, 58, [(0, 4.2, 26, 127), (0, 4.2, 27, 125)])       # D1 + Eb1 minor second!
    t_trom = trk_bytes(1, 57, [(0, 4.0, 38, 126), (0.04, 4.0, 39, 122)])    # D2 + Eb2 grinding dissonance
    t_horn = trk_bytes(2, 60, [(0.08, 3.8, 50, 120)])
    with open(mid_p, "wb") as f:
        f.write(b"MThd" + struct.pack(">IHHH", 6, 1, 4, tpb) + meta_c + t_tuba + t_trom + t_horn)

    subprocess.run(
        ["fluidsynth", "-ni", "-g", "1.0", "-R", "0", "-C", "0", "-r", str(SR), "-F", raw_wav, SOUNDFONT, mid_p],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    )
    with wave.open(raw_wav, "rb") as w:
        raw = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    brass = raw.reshape(-1, 2)

    # Pitch drop by 25% via linear resample for colossal mechanical scale
    n_new = int(len(brass) * 1.28)
    idx = np.linspace(0, len(brass) - 1, n_new)
    l_s = np.interp(idx, np.arange(len(brass)), brass[:, 0])
    r_s = np.interp(idx, np.arange(len(brass)), brass[:, 1])
    t = np.linspace(0, n_new / SR, n_new, dtype=np.float32)

    # Add sub-bass 36Hz tectonic sweep + metallic formant growl
    sub_f = 42.0 - 9.0 * (t / t[-1])
    sub = np.sin(2.0 * np.pi * np.cumsum(sub_f) / SR) * np.exp(-t * 0.45) * 0.45
    growl = np.tanh((l_s + r_s) * 2.2) * 0.5
    combined = np.stack([l_s * 0.7 + growl + sub, r_s * 0.7 + growl + sub], axis=-1)
    verbed = canyon_reverb(combined, sec=3.4, wet=0.46)
    save_mp3("tripod_horn", verbed[: int(SR * 4.4)])


def build_all_sfx():
    rng = np.random.default_rng(1337)

    # 2. tripod_step: massive hydraulic seismic stomp
    n = int(SR * 1.1)
    t = np.linspace(0, 1.1, n, dtype=np.float32)
    f_sweep = 95.0 * np.exp(-t * 9.0) + 28.0
    thud = np.sin(2 * np.pi * np.cumsum(f_sweep) / SR) * np.exp(-t * 4.5)
    crunch = lowpass(rng.standard_normal(n), 950) * np.exp(-t * 14.0) * 0.55
    servo = np.sin(2 * np.pi * (380 - 220 * t) * t) * np.exp(-t * 18.0) * 0.16
    save_mp3("tripod_step", canyon_reverb(thud + crunch + servo, sec=1.2, wet=0.25)[: int(SR * 1.35)])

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
    t = np.linspace(0, 0.95, n, dtype=np.float32)
    sig = np.zeros(n, dtype=np.float32)
    for t_ev, f_ev, w_ev in [(0.05, 1400, 0.45), (0.42, 1850, 0.7), (0.68, 2400, 0.85)]:
        idx = int(t_ev * SR)
        seg_n = min(int(0.11 * SR), n - idx)
        ts = np.linspace(0, seg_n / SR, seg_n, dtype=np.float32)
        click = (bandpass(rng.standard_normal(seg_n), f_ev * 0.6, f_ev * 2.4) + np.sin(2 * np.pi * f_ev * ts) * 0.3) * np.exp(-ts * 45.0)
        sig[idx : idx + seg_n] += click * w_ev
    save_mp3("reload", sig)

    # 6. hit_flesh & hit_metal
    n = int(SR * 0.2)
    t = np.linspace(0, 0.2, n, dtype=np.float32)
    flesh = lowpass(rng.standard_normal(n), 900) * np.exp(-t * 32.0) + np.sin(2 * np.pi * 115 * t) * np.exp(-t * 28.0) * 0.5
    save_mp3("hit_flesh", flesh)

    metal = (
        np.sin(2 * np.pi * 2450 * t) * np.exp(-t * 18.0) * 0.45
        + np.sin(2 * np.pi * 3870 * t) * np.exp(-t * 24.0) * 0.35
        + bandpass(rng.standard_normal(n), 2000, 7500) * np.exp(-t * 35.0) * 0.6
    )
    save_mp3("hit_metal", metal)

    # 7. bleed_heartbeat
    n = int(SR * 0.85)
    t = np.linspace(0, 0.85, n, dtype=np.float32)
    hb = np.sin(2 * np.pi * 52 * t) * np.exp(-((t - 0.1) ** 2) / 0.0018) + 0.7 * np.sin(2 * np.pi * 48 * t) * np.exp(-((t - 0.32) ** 2) / 0.0022)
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
    save_mp3("ui_click", click)

    # 15. rain_loop (seamless 12s rain + wind bed)
    n = int(SR * 12.0)
    raw_rain = rng.standard_normal(n).astype(np.float32)
    steady = bandpass(raw_rain, 650, 5200) * 0.35 + lowpass(raw_rain, 260) * 0.28
    # Wrap crossfade for zero click loop
    xf = int(SR * 0.8)
    fade = np.linspace(0, 1, xf, dtype=np.float32)
    loop_sig = steady[:-xf].copy()
    loop_sig[:xf] = loop_sig[:xf] * fade + steady[-xf:] * (1.0 - fade)
    save_mp3("rain_loop", loop_sig, normalize_peak=0.45)


def main():
    build_tripod_horn()
    build_all_sfx()
    print("All SFX generated!")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Compose and master 5 adaptive orchestral + SATB choir loops for ASHLINE
using MuseScore_General_Full.sf2 via FluidSynth + Cathedral Impulse Convolution Reverb.
"""
import os
import struct
import subprocess
import wave
import numpy as np
from scipy.signal import fftconvolve, butter, sosfilt

SOUNDFONT = "/usr/share/sounds/sf2/MuseScore_General_Full.sf2"
MUSIC_DIR = "/home/antigravity/ashline/public/assets/music"
SCRATCH_DIR = "/home/antigravity/ashline/tools/audio_build"

TPB = 480  # ticks per beat


def vlq(n: int) -> bytes:
    out = [n & 0x7F]
    n >>= 7
    while n > 0:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    return bytes(reversed(out))


class MidiTrack:
    def __init__(self, channel: int, program: int | None = None, pan: int = 64, volume: int = 105):
        self.events: list[tuple[int, bytes]] = []
        self.ch = channel
        if program is not None:
            self.events.append((0, bytes([0xC0 | channel, program])))
        self.events.append((0, bytes([0xB0 | channel, 10, pan])))
        self.events.append((0, bytes([0xB0 | channel, 7, volume])))
        # Reverb send (CC 91) and subtle chorus (CC 93)
        self.events.append((0, bytes([0xB0 | channel, 91, 88])))
        self.events.append((0, bytes([0xB0 | channel, 93, 18])))

    def note(self, beat_start: float, dur_beats: float, pitch: int, vel: int = 80):
        t0 = max(0, int(round(beat_start * TPB)))
        t1 = max(t0 + 10, int(round((beat_start + dur_beats) * TPB)))
        pitch = max(12, min(115, int(pitch)))
        vel = max(1, min(127, int(vel)))
        self.events.append((t0, bytes([0x90 | self.ch, pitch, vel])))
        self.events.append((t1, bytes([0x80 | self.ch, pitch, 0])))

    def chord(self, beat_start: float, dur_beats: float, pitches: list[int], vel: int = 75, spread_beats: float = 0.0):
        for i, p in enumerate(pitches):
            self.note(beat_start + i * spread_beats, dur_beats - i * spread_beats, p, vel)

    def cc(self, beat: float, cc_num: int, val: int):
        t = max(0, int(round(beat * TPB)))
        self.events.append((t, bytes([0xB0 | self.ch, cc_num, max(0, min(127, int(val)))])))

    def expression_swell(self, beat_start: float, dur_beats: float, v_start: int, v_peak: int, v_end: int, steps: int = 12):
        for i in range(steps + 1):
            frac = i / steps
            b = beat_start + frac * dur_beats
            if frac < 0.5:
                v = v_start + (v_peak - v_start) * (frac * 2.0)
            else:
                v = v_peak + (v_end - v_peak) * ((frac - 0.5) * 2.0)
            self.cc(b, 11, int(v))

    def to_bytes(self) -> bytes:
        ordered = sorted(self.events, key=lambda x: x[0])
        buf = bytearray()
        prev_t = 0
        for t, msg in ordered:
            dt = max(0, t - prev_t)
            prev_t = t
            buf.extend(vlq(dt))
            buf.extend(msg)
        buf.extend(b"\x00\xFF\x2F\x00")
        return b"MTrk" + struct.pack(">I", len(buf)) + bytes(buf)


def write_midi(path: str, bpm: float, tracks: list[MidiTrack]):
    us_per_q = int(round(60_000_000 / bpm))
    meta = bytearray()
    meta.extend(b"\x00\xFF\x51\x03" + us_per_q.to_bytes(3, "big"))
    meta.extend(b"\x00\xFF\x58\x04\x04\x02\x18\x08")
    meta.extend(b"\x00\xFF\x2F\x00")
    meta_chunk = b"MTrk" + struct.pack(">I", len(meta)) + bytes(meta)
    header = b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks) + 1, TPB)
    with open(path, "wb") as f:
        f.write(header)
        f.write(meta_chunk)
        for tr in tracks:
            f.write(tr.to_bytes())


def make_cathedral_ir(sr: int = 44100, seconds: float = 3.0) -> np.ndarray:
    """Create a rich, dark cinematic stone-cathedral stereo impulse response."""
    rng = np.random.default_rng(4242)
    n = int(sr * seconds)
    t = np.linspace(0.0, seconds, n, dtype=np.float32)

    # Dual exponential decay: lush early body + long dark tail
    env = 0.65 * np.exp(-t * 2.1) + 0.35 * np.exp(-t * 0.95)
    # Smooth attack ramp over first 18ms so early reflections don't smear transients
    attack = np.minimum(1.0, t / 0.018)
    env *= attack

    ir_l = rng.standard_normal(n).astype(np.float32) * env
    ir_r = rng.standard_normal(n).astype(np.float32) * env

    # Distinct early reflections
    for delay_ms, g in [(14, 0.35), (27, -0.28), (43, 0.25), (67, 0.2), (94, -0.16)]:
        idx = int(sr * delay_ms / 1000.0)
        if idx + 2 < n:
            ir_l[idx] += g
            ir_r[idx + 2] -= g * 0.92

    # Warm dark-hall low-pass damping at 3.8 kHz
    sos = butter(3, 3800.0, btype="lowpass", fs=sr, output="sos")
    ir_l = sosfilt(sos, ir_l)
    ir_r = sosfilt(sos, ir_r)
    ir = np.stack([ir_l, ir_r], axis=-1)
    ir /= np.sqrt(np.sum(ir ** 2) * 0.5) + 1e-8
    return ir.astype(np.float32)


def read_wav_stereo(path: str) -> tuple[int, np.ndarray]:
    with wave.open(path, "rb") as w:
        sr = w.getframerate()
        ch = w.getnchannels()
        frames = w.getnframes()
        raw = w.readframes(frames)
    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    arr = arr.reshape(-1, ch)
    if ch == 1:
        arr = np.repeat(arr, 2, axis=1)
    return sr, arr


def write_wav_stereo(path: str, sr: int, data: np.ndarray):
    pcm = np.clip(data * 32767.0, -32767.0, 32767.0).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())


def render_and_master(name: str, bpm: float, loop_beats: float, tracks: list[MidiTrack], wet: float = 0.32, warm_sat: float = 1.18):
    os.makedirs(SCRATCH_DIR, exist_ok=True)
    os.makedirs(MUSIC_DIR, exist_ok=True)
    mid_p = os.path.join(SCRATCH_DIR, f"{name}.mid")
    raw_wav = os.path.join(SCRATCH_DIR, f"{name}_raw.wav")
    mast_wav = os.path.join(SCRATCH_DIR, f"{name}_master.wav")
    out_mp3 = os.path.join(MUSIC_DIR, f"{name}.mp3")

    write_midi(mid_p, bpm, tracks)
    subprocess.run(
        ["fluidsynth", "-ni", "-g", "0.82", "-R", "0", "-C", "0", "-r", "44100", "-F", raw_wav, SOUNDFONT, mid_p],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    sr, dry = read_wav_stereo(raw_wav)
    ir = make_cathedral_ir(sr, seconds=2.8)
    wet_l = fftconvolve(dry[:, 0], ir[:, 0], mode="full")
    wet_r = fftconvolve(dry[:, 1], ir[:, 1], mode="full")
    n_tot = len(wet_l)

    dry_pad = np.zeros((n_tot, 2), dtype=np.float32)
    dry_pad[: len(dry)] = dry
    mixed = dry_pad * (1.0 - wet * 0.45) + np.stack([wet_l, wet_r], axis=-1) * wet

    # Exact musical loop length in samples, wrapping reverb tail seamlessly into loop start!
    loop_samples = int(round((loop_beats / bpm) * 60.0 * sr))
    if len(mixed) < loop_samples:
        out = np.pad(mixed, ((0, loop_samples - len(mixed)), (0, 0)))
    else:
        out = mixed[:loop_samples].copy()
        tail = mixed[loop_samples:]
        wrap_len = min(len(tail), loop_samples)
        fade = np.linspace(1.0, 0.0, wrap_len, dtype=np.float32)[:, None]
        out[:wrap_len] += tail[:wrap_len] * fade

    # Subtle sub-bass shelf warmth (< 110 Hz) + tape soft saturation
    sos_low = butter(2, 110.0, btype="lowpass", fs=sr, output="sos")
    low_l = sosfilt(sos_low, out[:, 0])
    low_r = sosfilt(sos_low, out[:, 1])
    out += np.stack([low_l, low_r], axis=-1) * 0.22
    out = np.tanh(out * warm_sat) / np.tanh(warm_sat)

    # Tiny 12ms boundary zero-crossing guard + normalize to -1.2 dBFS
    edge = min(int(sr * 0.012), loop_samples // 4)
    ramp = np.linspace(0.0, 1.0, edge, dtype=np.float32)[:, None]
    out[:edge] *= ramp
    out[-edge:] *= ramp[::-1]

    peak = np.max(np.abs(out)) + 1e-8
    out *= (0.87 / peak)

    write_wav_stereo(mast_wav, sr, out)
    subprocess.run(
        ["ffmpeg", "-y", "-i", mast_wav, "-codec:a", "libmp3lame", "-b:a", "160k", out_mp3],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    dur_s = loop_samples / sr
    kb = os.path.getsize(out_mp3) / 1024.0
    print(f"[MUSIC] Mastered {name}.mp3 ({dur_s:.1f}s, {kb:.0f} KB)")


# ==============================================================================
# TRACK 1: MAIN THEME — "Requiem for the Surface" (D Minor, 72 BPM, 56 beats)
# ==============================================================================
def compose_main_theme():
    bpm, total_beats = 72.0, 56.0
    strings = MidiTrack(0, 48, pan=54, volume=102)
    tremolo = MidiTrack(1, 44, pan=74, volume=76)
    choir_a = MidiTrack(2, 52, pan=64, volume=108)
    choir_o = MidiTrack(3, 53, pan=60, volume=86)
    horns = MidiTrack(4, 60, pan=44, volume=105)
    brass_low = MidiTrack(5, 58, pan=84, volume=100)  # Tuba
    cello = MidiTrack(6, 42, pan=48, volume=112)
    organ = MidiTrack(7, 19, pan=64, volume=92)
    timpani = MidiTrack(8, 47, pan=64, volume=108)
    bells = MidiTrack(10, 14, pan=88, volume=78)

    # Chord progression in D minor: Dm -> Bb -> Gm -> A7 -> Dm -> C -> Bb -> A7sus4->A
    prog = [
        (0, 8, [38, 50, 57, 62, 65], [38, 50]),       # Dm
        (8, 8, [34, 46, 58, 62, 65], [34, 46]),       # Bb
        (16, 8, [43, 55, 58, 62, 67], [43, 55]),      # Gm
        (24, 8, [45, 52, 57, 61, 64], [45, 57]),      # A7
        (32, 8, [38, 50, 57, 65, 69], [38, 50]),      # Dm high
        (40, 4, [36, 48, 55, 60, 64], [36, 48]),      # C
        (44, 4, [34, 46, 53, 58, 62], [34, 46]),      # Bb
        (48, 8, [33, 45, 52, 57, 61], [33, 45]),      # A
    ]

    for b0, d, ch, bass in prog:
        strings.chord(b0, d - 0.05, ch[1:], vel=78)
        strings.expression_swell(b0, d, 58, 108, 72)
        organ.chord(b0, d - 0.05, [bass[0], ch[1], ch[2]], vel=74)
        brass_low.note(b0, d - 0.1, bass[0], vel=86 if b0 >= 24 else 68)
        tremolo.chord(b0, d - 0.1, [ch[2], ch[3] + 12], vel=54 if b0 < 24 else 72)

        # SATB Requiem Choir enters full at bar 2, peaks bar 5-7
        satb = [ch[0] + 12, ch[2], ch[3], ch[4] + (12 if b0 >= 32 else 0)]
        c_vel = 68 if b0 < 16 else (94 if b0 < 32 else 112)
        choir_a.chord(b0 + 0.05, d - 0.15, satb, vel=c_vel)
        choir_a.expression_swell(b0, d, 50, 120, 68)
        choir_o.chord(b0, d - 0.1, [satb[1], satb[2]], vel=int(c_vel * 0.78))

    # Mournful Solo Cello melody (bars 1-4)
    mel_cello = [
        (0, 3.0, 62, 88), (3, 1.0, 65, 84), (4, 3.5, 64, 92), (7.5, 0.5, 62, 78),
        (8, 3.0, 65, 90), (11, 1.0, 69, 95), (12, 3.5, 67, 88), (15.5, 0.5, 65, 76),
        (16, 3.0, 67, 94), (19, 1.0, 70, 98), (20, 3.0, 69, 92), (23, 1.0, 65, 84),
        (24, 4.0, 64, 96), (28, 3.5, 61, 86),
    ]
    for b, d, p, v in mel_cello:
        cello.note(b, d, p, v)

    # French Horn tragic motif (bars 5-7)
    horn_mel = [
        (32, 2.0, 62, 102), (34, 2.0, 69, 110), (36, 3.5, 70, 114),
        (40, 2.0, 67, 106), (42, 2.0, 65, 100), (44, 3.5, 69, 108),
        (48, 3.0, 64, 104), (51, 4.5, 61, 94),
    ]
    for b, d, p, v in horn_mel:
        horns.note(b, d, p, v)

    # Timpani & Tubular Bells punctuation
    for b in [0, 8, 16, 24, 32, 36, 40, 44, 48, 52]:
        timpani.note(b, 1.5, 38 if b % 16 == 0 else 45, 96 if b >= 32 else 74)
        if b in (0, 16, 32, 48):
            bells.note(b, 4.0, 62 if b != 48 else 57, 86)

    render_and_master("main_theme", bpm, total_beats, [strings, tremolo, choir_a, choir_o, horns, brass_low, cello, organ, timpani, bells], wet=0.38)


# ==============================================================================
# TRACK 2: SHELTER AMBIENT — "Station 14" (D Dorian, 64 BPM, 44 beats)
# ==============================================================================
def compose_shelter_ambient():
    bpm, total_beats = 64.0, 44.0
    piano = MidiTrack(0, 0, pan=58, volume=92)
    cello = MidiTrack(1, 42, pan=44, volume=96)
    choir_o = MidiTrack(2, 53, pan=68, volume=72)
    strings = MidiTrack(3, 49, pan=64, volume=74)
    organ = MidiTrack(4, 19, pan=64, volume=60)

    piano.cc(0, 64, 110)  # sustain pedal

    chords = [
        (0, 8, [50, 57, 62, 65]),
        (8, 8, [48, 55, 60, 64]),
        (16, 8, [46, 53, 58, 62]),
        (24, 8, [45, 52, 57, 62]),
        (32, 12, [50, 57, 64, 65]),
    ]
    for b0, d, ch in chords:
        strings.chord(b0, d - 0.1, ch, vel=52)
        strings.expression_swell(b0, d, 35, 76, 40)
        organ.note(b0, d - 0.1, ch[0] - 12, vel=52)
        choir_o.chord(b0 + 1.0, d - 1.5, [ch[1] + 12, ch[2] + 12], vel=54)
        choir_o.expression_swell(b0 + 1.0, d - 1.5, 25, 72, 30)

        # Sparse fragile piano arpeggios
        for step in range(int(d // 2)):
            bb = b0 + step * 2.0
            piano.note(bb, 1.8, ch[step % len(ch)], vel=60 + (step % 2) * 8)
            piano.note(bb + 1.0, 1.2, ch[(step + 2) % len(ch)] + 12, vel=48)

    cello_lines = [
        (4, 3.5, 62, 74), (8, 4.0, 64, 78), (12, 3.5, 60, 70),
        (20, 3.5, 58, 74), (24, 4.0, 57, 76), (34, 6.0, 62, 72),
    ]
    for b, d, p, v in cello_lines:
        cello.note(b, d, p, v)

    render_and_master("shelter_ambient", bpm, total_beats, [piano, cello, choir_o, strings, organ], wet=0.40, warm_sat=1.08)


# ==============================================================================
# TRACK 3: RAID STEALTH — "Under the Sweeping Beam" (C Phrygian, 76 BPM, 56 beats)
# ==============================================================================
def compose_raid_stealth():
    bpm, total_beats = 76.0, 56.0
    cbass = MidiTrack(0, 43, pan=64, volume=96)
    tremolo = MidiTrack(1, 44, pan=52, volume=78)
    choir_a = MidiTrack(2, 52, pan=72, volume=74)
    bells = MidiTrack(3, 14, pan=84, volume=68)
    timpani = MidiTrack(4, 47, pan=64, volume=86)
    piano = MidiTrack(5, 0, pan=42, volume=68)

    # Phrygian tension pedals: C - Db - C - Gb/C - F - Db - C
    pedals = [(0, 12, 36), (12, 8, 37), (20, 12, 36), (32, 8, 41), (40, 8, 37), (48, 8, 36)]
    for b0, d, root in pedals:
        cbass.note(b0, d - 0.1, root, vel=76)
        tremolo.chord(b0, d - 0.2, [root + 12, root + 19, root + 25], vel=56)
        tremolo.expression_swell(b0, d, 30, 82, 36)
        if b0 in (0, 20, 40):
            choir_a.chord(b0 + 1.0, d - 2.0, [root + 24, root + 31], vel=58)
            choir_a.expression_swell(b0 + 1.0, d - 2.0, 20, 74, 24)

    # Tense clockwork piano & bell ostinato + low heartbeat timpani
    for b in range(0, int(total_beats), 2):
        timpani.note(b, 0.4, 36, 72)
        timpani.note(b + 0.65, 0.4, 36, 52)
        if b % 4 == 0:
            piano.note(b, 1.5, 48 if (b // 8) % 2 == 0 else 49, vel=58)
        if b % 8 == 0:
            bells.note(b + 2.0, 3.0, 60 if (b // 8) % 2 == 0 else 61, 64)

    render_and_master("raid_stealth", bpm, total_beats, [cbass, tremolo, choir_a, bells, timpani, piano], wet=0.36)


# ==============================================================================
# TRACK 4: RAID COMBAT — "Iron & Ash" (D Minor, 128 BPM, 88 beats ~41s)
# ==============================================================================
def compose_raid_combat():
    bpm, total_beats = 128.0, 88.0
    strings = MidiTrack(0, 48, pan=54, volume=106)
    tremolo = MidiTrack(1, 44, pan=74, volume=88)
    choir_a = MidiTrack(2, 52, pan=64, volume=114)
    trombone = MidiTrack(3, 57, pan=42, volume=106)
    tuba = MidiTrack(4, 58, pan=82, volume=108)
    horns = MidiTrack(5, 60, pan=58, volume=104)
    timpani = MidiTrack(6, 47, pan=64, volume=112)
    taiko = MidiTrack(7, 116, pan=64, volume=114)

    # Driving 8th-note spiccato/string ostinato + relentless war drums
    ost_roots = [38, 38, 38, 38, 34, 34, 41, 40]  # Dm -> Bb -> F -> E
    bar_idx = 0
    for b in range(0, int(total_beats), 4):
        root = ost_roots[bar_idx % len(ost_roots)]
        bar_idx += 1
        tuba.note(b, 3.8, root, vel=105)
        trombone.chord(b, 1.8, [root + 12, root + 19], vel=102)
        trombone.chord(b + 2.0, 1.8, [root + 12, root + 20 if root == 38 else root + 19], vel=96)

        # Driving 8th-note rhythmic strings
        for step in range(8):
            sb = b + step * 0.5
            accent = 104 if step in (0, 3, 6) else 76
            strings.note(sb, 0.36, root + 12 + (12 if step in (3, 6) else 0), vel=accent)

        # Thundering war-drum pattern
        taiko.note(b, 0.5, 38, 118)
        taiko.note(b + 1.5, 0.5, 38, 108)
        taiko.note(b + 2.0, 0.5, 45, 98)
        taiko.note(b + 3.0, 0.5, 38, 112)
        timpani.note(b, 0.6, root, 110)
        timpani.note(b + 2.5, 0.6, root + 7, 98)

        # Choir Dies Irae chants on alternating 2-bar blocks
        if bar_idx % 2 == 1:
            choir_a.chord(b, 3.8, [root + 24, root + 31, root + 36 if root == 41 else root + 35], vel=108)
            tremolo.chord(b, 3.8, [root + 24, root + 31], vel=86)
        else:
            horns.note(b, 1.5, root + 24, 110)
            horns.note(b + 1.5, 1.0, root + 26, 106)
            horns.note(b + 2.5, 1.4, root + 27, 114)
            choir_a.chord(b + 2.0, 1.9, [root + 24, root + 31, root + 35], vel=114)

    render_and_master("raid_combat", bpm, total_beats, [strings, tremolo, choir_a, trombone, tuba, horns, timpani, taiko], wet=0.28, warm_sat=1.24)


# ==============================================================================
# TRACK 5: EXTRACTION CLIMAX — "The Siren at Sector Zero" (138 BPM, 80 beats ~35s)
# ==============================================================================
def compose_extraction_climax():
    bpm, total_beats = 138.0, 80.0
    strings = MidiTrack(0, 48, pan=54, volume=110)
    choir_a = MidiTrack(1, 52, pan=64, volume=118)
    choir_o = MidiTrack(2, 53, pan=60, volume=96)
    horns = MidiTrack(3, 60, pan=44, volume=112)
    trombone = MidiTrack(4, 57, pan=82, volume=108)
    tuba = MidiTrack(5, 58, pan=64, volume=110)
    taiko = MidiTrack(6, 116, pan=64, volume=118)
    bells = MidiTrack(7, 14, pan=88, volume=92)

    roots = [38, 41, 43, 45, 38, 46, 45, 43]  # Ascending desperation: Dm -> F -> Gm -> A -> Dm -> Bb -> A -> Gm
    for idx, b in enumerate(range(0, int(total_beats), 4)):
        r = roots[idx % len(roots)]
        tuba.note(b, 3.9, r, 114)
        trombone.chord(b, 3.8, [r + 12, r + 19], 108)
        choir_a.chord(b, 3.85, [r + 24, r + 27, r + 31, r + 36], 116)
        choir_o.chord(b, 3.85, [r + 31, r + 36], 94)

        # Frantic 16th/8th ascending string pulses
        for s in range(8):
            strings.note(b + s * 0.5, 0.32, r + 12 + (s % 4) * 3, vel=88 + (s % 2) * 20)

        # Relentless heroic horn fanfare
        horns.note(b, 1.5, r + 24, 116)
        horns.note(b + 1.5, 1.0, r + 29, 112)
        horns.note(b + 2.5, 1.4, r + 31, 118)

        # Double-time war drums + alarm bells
        for beat in range(4):
            taiko.note(b + beat, 0.35, 38 if beat % 2 == 0 else 43, 120)
            taiko.note(b + beat + 0.5, 0.3, 45, 96)
        if idx % 2 == 0:
            bells.note(b, 2.0, r + 24, 92)
            bells.note(b + 2.0, 2.0, r + 31, 88)

    render_and_master("extraction_climax", bpm, total_beats, [strings, choir_a, choir_o, horns, trombone, tuba, taiko, bells], wet=0.30, warm_sat=1.26)


def main():
    compose_main_theme()
    compose_shelter_ambient()
    compose_raid_stealth()
    compose_raid_combat()
    compose_extraction_climax()
    print("All 5 orchestral + choir tracks composed & mastered!")


if __name__ == "__main__":
    main()

import * as THREE from 'three';
import { MusicMood } from '../types/game';

export type SfxId =
  | 'tripod_horn'
  | 'tripod_step'
  | 'tripod_leg_lift'
  | 'tripod_house_rattle'
  | 'tripod_beam'
  | 'gun_carbine'
  | 'gun_pistol'
  | 'gun_shotgun'
  | 'gun_dmr'
  | 'gun_rail'
  | 'reload'
  | 'hit_flesh'
  | 'hit_metal'
  | 'bleed_heartbeat'
  | 'heal'
  | 'loot_open'
  | 'flare_throw'
  | 'emp_blast'
  | 'extract_siren'
  | 'thunder'
  | 'ui_click'
  | 'rain_loop';

export type SfxKey = SfxId;

export interface SpatialAudioOpts {
  underRoof?: boolean;
  minLowpassHz?: number;
  distanceCurvePow?: number;
  pitchJitter?: number;
}

export type SynthCueKind =
  | 'dry_click'
  | 'armor_break'
  | 'kill_chime'
  | 'footstep'
  | 'shriek'
  | 'charge_whine'
  | 'plate_insert'
  | 'craft_fabricate'
  | 'stealth_alert';

const ALL_PRELOAD_SFX: readonly SfxId[] = [
  'ui_click',
  'gun_carbine',
  'gun_pistol',
  'gun_shotgun',
  'gun_dmr',
  'gun_rail',
  'reload',
  'hit_flesh',
  'hit_metal',
  'tripod_horn',
  'tripod_step',
  'tripod_leg_lift',
  'tripod_house_rattle',
  'tripod_beam',
  'bleed_heartbeat',
  'heal',
  'loot_open',
  'flare_throw',
  'emp_blast',
  'extract_siren',
  'thunder',
  'rain_loop',
];

const MUSIC_TRACKS: Record<Exclude<MusicMood, 'silent'>, string> = {
  menu: 'main_theme',
  shelter: 'shelter_ambient',
  raid_calm: 'raid_stealth',
  raid_alert: 'raid_combat',
  extracting: 'extraction_climax',
};

/**
 * Pure helper computing distance-dependent air + urban occlusion low-pass cutoff (Hz).
 * At maxDist = 270m:
 * -   0-25m : 20.0 kHz (full close-field clarity)
 * -     35m : ~16.5 kHz
 * -     90m : ~2.2 kHz
 * -    180m : ~400 Hz
 * - 220-270m: ~255 -> 160 Hz (deep subterranean seismic boom)
 * When underRoof is true, muffles exterior high frequencies by 0.50x (clamped >= 95 Hz).
 */
export function computeSpatialLowpassHz(
  dist: number,
  maxDist: number,
  minLowpassHz = 160,
  underRoof = false
): number {
  const safeMax = Math.max(1, maxDist);
  const clampedMin = Math.max(80, Math.min(4000, minLowpassHz));
  const u = Math.max(0, Math.min(1, dist / safeMax));
  const us = Math.max(0, Math.min(1, (u - 0.1) / 0.9));
  const kp = 0.25835; // 0.375 ** 1.38
  const up = Math.pow(us, 1.38);
  const g = (up * (1 + kp)) / (up + kp);
  let cutoff = 20000 * Math.pow(clampedMin / 20000, g);
  if (underRoof) {
    cutoff = Math.max(95, cutoff * 0.5);
  }
  return Math.max(80, Math.min(20000, cutoff));
}

class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private suppressionFilter: BiquadFilterNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;

  private sfxBuffers = new Map<string, AudioBuffer>();
  private musicBuffers = new Map<string, AudioBuffer>();
  private musicLoading = new Map<string, Promise<AudioBuffer | null>>();

  private activeMusicSource: AudioBufferSourceNode | null = null;
  private activeMusicGain: GainNode | null = null;
  private activeMusicMood: MusicMood = 'silent';
  private desiredMood: MusicMood = 'silent';
  private musicRequestToken = 0;

  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private rainActive = false;
  private rainRequestToken = 0;

  // Zero-allocation persistent 55 Hz Harvester respirator / searchlight presence drone nodes
  private droneReady = false;
  private droneSubOsc: OscillatorNode | null = null;
  private droneHarmOsc: OscillatorNode | null = null;
  private droneHarmGain: GainNode | null = null;
  private droneSumGain: GainNode | null = null;
  private droneLfoOsc: OscillatorNode | null = null;
  private droneLfoDepth: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private dronePanner: StereoPannerNode | null = null;
  private droneGain: GainNode | null = null;
  private droneActive = false;

  private musicVol = 0.72;
  private sfxVol = 0.88;
  private suppressionLevel = 0;
  private unlocked = false;
  private preloadStarted = false;

  constructor() {
    this.bindPersistentUnlockHandlers();
  }

  private bindPersistentUnlockHandlers(): void {
    if (typeof window === 'undefined') return;
    // P1-6 fix: persistent iOS Safari / mobile audio unlock & interrupted-state recovery
    const resumeIfNeeded = () => {
      if (!this.ctx || (this.ctx.state as string) !== 'running') {
        this.ensureContext();
      }
    };
    window.addEventListener('touchstart', resumeIfNeeded, { passive: true, capture: true });
    window.addEventListener('pointerdown', resumeIfNeeded, { passive: true, capture: true });
    window.addEventListener('keydown', resumeIfNeeded, { passive: true, capture: true });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.ctx && (this.ctx.state as string) !== 'running') {
          this.ensureContext();
        }
      });
    }
  }

  private onContextRunning(): void {
    if (!this.ctx || (this.ctx.state as string) !== 'running') return;
    this.unlocked = true;

    this.ensureHarvesterDroneNodes();

    if (!this.preloadStarted) {
      this.preloadStarted = true;
      this.preloadEssentialSfx().catch(() => {});
    }

    if (
      this.desiredMood !== 'silent' &&
      (!this.activeMusicSource || this.activeMusicMood !== this.desiredMood)
    ) {
      void this.setMusicMood(this.desiredMood);
    }

    if (this.rainActive && !this.rainSource) {
      void this.startRainBed();
    }
  }

  ensureContext(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;

      // Low-pass filter for suppression / concussion muffling
      this.suppressionFilter = this.ctx.createBiquadFilter();
      this.suppressionFilter.type = 'lowpass';
      this.suppressionFilter.frequency.value = 20000;
      this.suppressionFilter.Q.value = 0.7;

      this.masterGain.connect(this.suppressionFilter);
      this.suppressionFilter.connect(this.ctx.destination);

      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = this.musicVol;
      this.musicBus.connect(this.masterGain);

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = this.sfxVol;
      this.sfxBus.connect(this.masterGain);

      this.ambienceBus = this.ctx.createGain();
      this.ambienceBus.gain.value = this.sfxVol * 0.55;
      this.ambienceBus.connect(this.masterGain);

      this.ctx.onstatechange = () => {
        if (!this.ctx) return;
        if ((this.ctx.state as string) === 'running') {
          this.onContextRunning();
        } else {
          this.unlocked = false;
        }
      };

      if (this.suppressionLevel > 0) {
        this.setSuppression(this.suppressionLevel);
      }
    }

    if ((this.ctx.state as string) !== 'running') {
      this.ctx
        .resume()
        .then(() => {
          this.onContextRunning();
        })
        .catch(() => {
          // Will retry on next user gesture
        });
    } else {
      this.onContextRunning();
    }
  }

  /**
   * Lazily pre-allocates the persistent 55 Hz + 110.3 Hz Harvester respirator / searchlight
   * drone graph once on AudioContext unlock (0 per-frame node allocations!).
   */
  private ensureHarvesterDroneNodes(): void {
    if (this.droneReady || !this.ctx || !this.ambienceBus) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(55.0, t);

    const harmOsc = ctx.createOscillator();
    harmOsc.type = 'triangle';
    harmOsc.frequency.setValueAtTime(110.3, t);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.42, t);

    const sumGain = ctx.createGain();
    sumGain.gain.setValueAtTime(0.76, t);

    const lfoOsc = ctx.createOscillator();
    lfoOsc.type = 'sine';
    lfoOsc.frequency.setValueAtTime(3.2, t);

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.setValueAtTime(0.24, t);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(240.0, t);
    filter.Q.setValueAtTime(1.65, t);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(0, t);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(0.0001, t);

    // Dual-oscillator (55 Hz sine + 110.3 Hz triangle) -> 3.2 Hz LFO -> 240 Hz lowpass -> StereoPanner -> droneGain
    subOsc.connect(sumGain);
    harmOsc.connect(harmGain);
    harmGain.connect(sumGain);

    lfoOsc.connect(lfoDepth);
    lfoDepth.connect(sumGain.gain);

    sumGain.connect(filter);
    filter.connect(panner);
    panner.connect(outGain);
    outGain.connect(this.ambienceBus);

    subOsc.start(t);
    harmOsc.start(t);
    lfoOsc.start(t);

    this.droneSubOsc = subOsc;
    this.droneHarmOsc = harmOsc;
    this.droneHarmGain = harmGain;
    this.droneSumGain = sumGain;
    this.droneLfoOsc = lfoOsc;
    this.droneLfoDepth = lfoDepth;
    this.droneFilter = filter;
    this.dronePanner = panner;
    this.droneGain = outGain;
    this.droneReady = true;
    this.droneActive = false;
  }

  /**
   * Zero-allocation per-frame update for the persistent 55 Hz Harvester biomechanical
   * respirator & crimson searchlight presence drone.
   * - Silent (0.0001) at >= 92m.
   * - Ramps smoothly inside 92m and intensifies +45% with an eerie harmonic rise when
   *   coneAlignment > 0.5 (Harvester searchlight sweeping directly over the player/house).
   */
  updateHarvesterPresence(
    nearestDist: number,
    pan = 0,
    coneAlignment = 0,
    underRoof = false
  ): void {
    if (!this.ctx || !this.unlocked || (this.ctx.state as string) !== 'running') return;
    this.ensureHarvesterDroneNodes();
    if (
      !this.droneReady ||
      !this.droneGain ||
      !this.dronePanner ||
      !this.droneFilter ||
      !this.droneSubOsc ||
      !this.droneHarmOsc ||
      !this.droneHarmGain ||
      !this.droneSumGain ||
      !this.droneLfoOsc ||
      !this.droneLfoDepth
    ) {
      return;
    }

    const t = this.ctx.currentTime;
    if (!Number.isFinite(nearestDist) || nearestDist >= 92) {
      if (this.droneActive) {
        this.droneGain.gain.setTargetAtTime(0.0001, t, 0.18);
        this.droneSubOsc.frequency.setTargetAtTime(55.0, t, 0.2);
        this.droneHarmOsc.frequency.setTargetAtTime(110.3, t, 0.2);
        this.droneHarmGain.gain.setTargetAtTime(0.42, t, 0.2);
        this.droneSumGain.gain.setTargetAtTime(0.76, t, 0.2);
        this.droneLfoOsc.frequency.setTargetAtTime(3.2, t, 0.2);
        this.droneLfoDepth.gain.setTargetAtTime(0.24, t, 0.2);
        this.droneFilter.frequency.setTargetAtTime(240.0, t, 0.2);
        this.droneActive = false;
      }
      return;
    }

    this.droneActive = true;
    const d = Math.max(0, nearestDist);
    const prox = Math.max(0, Math.min(1, 1 - d / 92));
    const proxCurve = Math.pow(prox, 1.32);

    // Searchlight cone sweep intensification: +45% gain & eerie harmonic tension rise when coneAlignment > 0.5
    const cone01 = coneAlignment > 0.5 ? Math.min(1, (coneAlignment - 0.5) / 0.5) : 0;
    const coneMult = 1.0 + 0.45 * cone01;
    const roofGainMult = underRoof ? 0.84 : 1.0;

    const targetGain = Math.max(0.0001, Math.min(0.88, proxCurve * 0.52 * coneMult * roofGainMult));
    const clampedPan = Math.max(-0.92, Math.min(0.92, Number.isFinite(pan) ? pan : 0));

    const targetSubHz = 55.0 + 3.2 * cone01;
    const targetHarmHz = 110.3 + 8.6 * cone01;
    const targetHarmGain = 0.42 + 0.48 * cone01;
    const targetLfoHz = 3.2 + 0.95 * cone01;
    const targetLfoDepth = 0.24 + 0.08 * cone01;

    let targetCutoffHz = 240.0 + 150.0 * proxCurve + 260.0 * cone01;
    if (underRoof) {
      targetCutoffHz = Math.max(135.0, targetCutoffHz * 0.62);
    }

    this.droneGain.gain.setTargetAtTime(targetGain, t, 0.08);
    this.dronePanner.pan.setTargetAtTime(clampedPan, t, 0.08);
    this.droneSubOsc.frequency.setTargetAtTime(targetSubHz, t, 0.1);
    this.droneHarmOsc.frequency.setTargetAtTime(targetHarmHz, t, 0.1);
    this.droneHarmGain.gain.setTargetAtTime(targetHarmGain, t, 0.1);
    this.droneSumGain.gain.setTargetAtTime(0.76, t, 0.12);
    this.droneLfoOsc.frequency.setTargetAtTime(targetLfoHz, t, 0.12);
    this.droneLfoDepth.gain.setTargetAtTime(targetLfoDepth, t, 0.12);
    this.droneFilter.frequency.setTargetAtTime(targetCutoffHz, t, 0.09);
  }

  /**
   * Immediately silences the persistent 55 Hz Harvester presence drone (0 allocations).
   * Automatically invoked on stopMusic(), non-raid music moods, and setRainActive(false).
   */
  stopHarvesterPresence(): void {
    this.droneActive = false;
    if (!this.ctx || !this.droneReady || !this.droneGain) return;
    const t = this.ctx.currentTime;
    try {
      this.droneGain.gain.cancelScheduledValues(t);
      this.droneGain.gain.setTargetAtTime(0.0001, t, 0.06);
      this.droneSubOsc?.frequency.setTargetAtTime(55.0, t, 0.1);
      this.droneHarmOsc?.frequency.setTargetAtTime(110.3, t, 0.1);
      this.droneHarmGain?.gain.setTargetAtTime(0.42, t, 0.1);
      this.droneSumGain?.gain.setTargetAtTime(0.76, t, 0.1);
      this.droneLfoOsc?.frequency.setTargetAtTime(3.2, t, 0.1);
      this.droneLfoDepth?.gain.setTargetAtTime(0.24, t, 0.1);
      this.droneFilter?.frequency.setTargetAtTime(240.0, t, 0.1);
    } catch {
      // ignore if context closed
    }
  }

  stopMusic(): void {
    this.stopHarvesterPresence();
    void this.setMusicMood('silent');
  }

  setVolumes(musicVol: number, sfxVol: number): void {
    this.musicVol = musicVol;
    this.sfxVol = sfxVol;
    if (this.ctx && this.musicBus && this.sfxBus && this.ambienceBus) {
      const t = this.ctx.currentTime;
      this.musicBus.gain.setTargetAtTime(musicVol, t, 0.08);
      this.sfxBus.gain.setTargetAtTime(sfxVol, t, 0.08);
      this.ambienceBus.gain.setTargetAtTime(sfxVol * 0.55, t, 0.08);
    }
  }

  /**
   * Muffle high frequencies during combat suppression / concussion (0 = clear, 1 = heavy concussion).
   */
  setSuppression(amount: number): void {
    const s = Math.max(0, Math.min(1, amount));
    this.suppressionLevel = s;
    if (!this.ctx || !this.suppressionFilter) return;
    const t = this.ctx.currentTime;
    const cutoffHz = 20000 * Math.pow(650 / 20000, s);
    this.suppressionFilter.frequency.setTargetAtTime(cutoffHz, t, 0.08);
    this.suppressionFilter.Q.setTargetAtTime(0.7 + s * 1.1, t, 0.08);
  }

  private async fetchDecode(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return await this.ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private preloadPromise: Promise<void> | null = null;

  async preloadEssentialSfx(): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    this.preloadStarted = true;
    this.preloadPromise = Promise.all(
      ALL_PRELOAD_SFX.map(async (k) => {
        if (this.sfxBuffers.has(k)) return;
        const buf = await this.fetchDecode(`./assets/sfx/${k}.mp3`);
        if (buf) this.sfxBuffers.set(k, buf);
      })
    )
      .then(() => {})
      .finally(() => {
        this.preloadPromise = null;
      });
    return this.preloadPromise;
  }

  private async getMusicBuffer(trackName: string): Promise<AudioBuffer | null> {
    const existing = this.musicBuffers.get(trackName);
    if (existing) return existing;
    const inflight = this.musicLoading.get(trackName);
    if (inflight) return inflight;
    const p = this.fetchDecode(`./assets/music/${trackName}.mp3`).then((buf) => {
      if (buf) this.musicBuffers.set(trackName, buf);
      this.musicLoading.delete(trackName);
      return buf;
    });
    this.musicLoading.set(trackName, p);
    return p;
  }

  private fadeOutActiveMusic(): void {
    if (!this.ctx || !this.activeMusicSource || !this.activeMusicGain) return;
    const oldSrc = this.activeMusicSource;
    const oldGain = this.activeMusicGain;
    const t = this.ctx.currentTime;
    oldGain.gain.cancelScheduledValues(t);
    oldGain.gain.setValueAtTime(Math.max(0.0001, oldGain.gain.value), t);
    oldGain.gain.linearRampToValueAtTime(0.0001, t + 1.5);
    setTimeout(() => {
      try {
        oldSrc.stop();
        oldSrc.disconnect();
        oldGain.disconnect();
      } catch {
        // ignore
      }
    }, 1650);
    this.activeMusicSource = null;
    this.activeMusicGain = null;
    this.activeMusicMood = 'silent';
  }

  async setMusicMood(mood: MusicMood): Promise<void> {
    if (mood === 'silent' || mood === 'menu' || mood === 'shelter') {
      this.stopHarvesterPresence();
    }
    if (this.desiredMood === mood && this.activeMusicSource && this.activeMusicMood === mood) {
      return;
    }
    this.desiredMood = mood;
    const token = ++this.musicRequestToken;

    if (!this.ctx || !this.musicBus || !this.unlocked || (this.ctx.state as string) !== 'running') {
      if (mood === 'silent') this.fadeOutActiveMusic();
      return;
    }

    this.fadeOutActiveMusic();

    if (mood === 'silent') return;

    const trackName = MUSIC_TRACKS[mood];
    const buf = await this.getMusicBuffer(trackName);

    // P1-6 fix: monotonic token guarantees stale concurrent decodes NEVER start overlapping loops
    if (
      token !== this.musicRequestToken ||
      !buf ||
      this.desiredMood !== mood ||
      !this.ctx ||
      !this.musicBus ||
      (this.ctx.state as string) !== 'running'
    ) {
      return;
    }

    // Defensive cleanup in case anything started concurrently
    if (this.activeMusicSource) {
      this.fadeOutActiveMusic();
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const gain = this.ctx.createGain();
    const t = this.ctx.currentTime;
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(1.0, t + 1.5);

    src.connect(gain);
    gain.connect(this.musicBus);
    src.start(0);

    this.activeMusicSource = src;
    this.activeMusicGain = gain;
    this.activeMusicMood = mood;
  }

  setRainActive(active: boolean): void {
    this.rainActive = active;
    if (!active) {
      this.stopHarvesterPresence();
    }
    const token = ++this.rainRequestToken;
    if (!this.ctx || !this.unlocked || (this.ctx.state as string) !== 'running') return;

    if (active) {
      void this.startRainBed(token);
    } else if (this.rainSource && this.rainGain) {
      const oldSrc = this.rainSource;
      const oldGain = this.rainGain;
      const t = this.ctx.currentTime;
      oldGain.gain.cancelScheduledValues(t);
      oldGain.gain.setTargetAtTime(0.0001, t, 0.35);
      setTimeout(() => {
        try {
          oldSrc.stop();
          oldSrc.disconnect();
          oldGain.disconnect();
        } catch {
          // ignore
        }
      }, 1200);
      this.rainSource = null;
      this.rainGain = null;
    }
  }

  private async startRainBed(token = ++this.rainRequestToken): Promise<void> {
    if (!this.ctx || !this.ambienceBus || this.rainSource || !this.rainActive) return;
    let buf = this.sfxBuffers.get('rain_loop');
    if (!buf) {
      const fetched = await this.fetchDecode('./assets/sfx/rain_loop.mp3');
      if (!fetched || !this.rainActive || token !== this.rainRequestToken) return;
      buf = fetched;
      this.sfxBuffers.set('rain_loop', buf);
    }
    if (
      token !== this.rainRequestToken ||
      this.rainSource ||
      !this.rainActive ||
      !this.ctx ||
      !this.ambienceBus ||
      (this.ctx.state as string) !== 'running'
    ) {
      return;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.7, t + 1.4);
    src.connect(g);
    g.connect(this.ambienceBus);
    src.start(0);
    this.rainSource = src;
    this.rainGain = g;
  }

  playSfx(key: SfxId, volume = 1.0, pitchJitter = 0.06): void {
    if (!this.ctx || !this.sfxBus || !this.unlocked || (this.ctx.state as string) !== 'running') return;
    const buf = this.sfxBuffers.get(key);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 1.0 + (Math.random() * 2 - 1) * pitchJitter;

    const g = this.ctx.createGain();
    g.gain.value = Math.max(0, Math.min(1.8, volume));
    src.connect(g);
    g.connect(this.sfxBus);
    src.onended = () => {
      try {
        src.disconnect();
        g.disconnect();
      } catch {
        // ignore
      }
    };
    src.start(0);
  }

  /**
   * Distance-filtered spatial SFX player with per-play BiquadFilterNode('lowpass') -> StereoPanner -> Gain.
   *
   * 100% backwards-compatible with BOTH parameter conventions:
   * - Legacy v3 callers: playSpatial(id, sourcePos, listenerPos, listenerYaw, baseVol = 1.0, maxDist = 110, pitchJitter = 0.05)
   * - v4 spatial opts callers: playSpatial(id, sourcePos, listenerPos, listenerYaw, maxDist = 110, baseVol = 1, opts?: SpatialAudioOpts)
   *   (or `(baseVol, maxDist, opts)` — automatically disambiguated since `baseVol <= 5` and `maxDist > 5`).
   */
  playSpatial(
    id: SfxId,
    sourcePos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    listenerYaw: number,
    volOrMaxDist = 1.0,
    maxDistOrVol = 110,
    pitchJitterOrOpts?: number | SpatialAudioOpts
  ): void {
    if (!this.ctx || !this.sfxBus || !this.unlocked || (this.ctx.state as string) !== 'running') return;
    const buf = this.sfxBuffers.get(id);
    if (!buf) return;

    // Auto-normalize (baseVol, maxDist) vs (maxDist, baseVol) so both v3 and v4 callers work identically
    let baseVol = 1.0;
    let maxDist = 110;
    if (volOrMaxDist > 5 && maxDistOrVol <= 5) {
      maxDist = volOrMaxDist;
      baseVol = maxDistOrVol;
    } else if (volOrMaxDist > 5 && arguments.length === 5) {
      maxDist = volOrMaxDist;
      baseVol = 1.0;
    } else {
      baseVol = volOrMaxDist;
      maxDist = maxDistOrVol > 5 ? maxDistOrVol : 110;
    }

    const opts: SpatialAudioOpts | undefined =
      typeof pitchJitterOrOpts === 'object' && pitchJitterOrOpts !== null ? pitchJitterOrOpts : undefined;
    const pitchJitter =
      typeof pitchJitterOrOpts === 'number'
        ? pitchJitterOrOpts
        : opts?.pitchJitter !== undefined
          ? opts.pitchJitter
          : 0.05;

    const dx = sourcePos.x - listenerPos.x;
    const dz = sourcePos.z - listenerPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > maxDist) return;

    const isSeismicTripod =
      id === 'tripod_step' || id === 'tripod_horn' || id === 'tripod_leg_lift' || id === 'tripod_beam';
    const curvePow =
      opts?.distanceCurvePow !== undefined ? opts.distanceCurvePow : isSeismicTripod ? 1.22 : 1.55;
    const minLowpassHz =
      opts?.minLowpassHz !== undefined ? opts.minLowpassHz : isSeismicTripod ? 160 : 240;
    const underRoof = Boolean(opts?.underRoof);

    const atten = Math.pow(Math.max(0, 1 - dist / maxDist), curvePow);
    if (baseVol * atten <= 0.0005) return;

    const rightX = Math.cos(listenerYaw);
    const rightZ = -Math.sin(listenerYaw);
    const pan = dist > 0.5 ? Math.max(-0.92, Math.min(0.92, (dx * rightX + dz * rightZ) / dist)) : 0;

    const cutoffHz = computeSpatialLowpassHz(dist, maxDist, minLowpassHz, underRoof);

    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.max(0.25, 1.0 + (Math.random() * 2 - 1) * pitchJitter);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, t);
    filter.Q.setValueAtTime(isSeismicTripod ? 0.85 : 0.7, t);

    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, t);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.max(0, Math.min(2.2, baseVol * atten)), t);

    // Signal chain: BufferSource -> BiquadFilterNode('lowpass') -> StereoPannerNode -> GainNode -> sfxBus
    src.connect(filter);
    filter.connect(panner);
    panner.connect(g);
    g.connect(this.sfxBus);

    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        panner.disconnect();
        g.disconnect();
      } catch {
        // ignore
      }
    };
    src.start(0);
  }

  /**
   * Explicit alias matching Pillar 3B.1 design blueprint (`playSpatialFiltered`).
   */
  playSpatialFiltered(
    id: SfxId,
    sourcePos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    listenerYaw: number,
    maxDist = 270,
    baseVol = 1.0,
    opts?: SpatialAudioOpts
  ): void {
    this.playSpatial(id, sourcePos, listenerPos, listenerYaw, maxDist, baseVol, opts);
  }

  /**
   * Zero-network procedural WebAudio cues for crisp combat, field-crafting & stealth micro-feedback.
   */
  playSynthCue(kind: SynthCueKind, volume = 0.65): void {
    if (!this.ctx || !this.sfxBus || !this.unlocked || (this.ctx.state as string) !== 'running') return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const gain = ctx.createGain();
    const vol = Math.max(0.01, Math.min(1.4, volume));
    gain.connect(this.sfxBus);

    if (kind === 'craft_fabricate') {
      // Tactile 2-stage field fabrication latch + harmonic confirmation chime
      const latchOsc = ctx.createOscillator();
      latchOsc.type = 'triangle';
      latchOsc.frequency.setValueAtTime(320, t);
      latchOsc.frequency.exponentialRampToValueAtTime(175, t + 0.065);

      const latchGain = ctx.createGain();
      latchGain.gain.setValueAtTime(vol * 0.44, t);
      latchGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      latchOsc.connect(latchGain);
      latchGain.connect(this.sfxBus);
      latchOsc.start(t);
      latchOsc.stop(t + 0.075);

      const chimeOsc = ctx.createOscillator();
      chimeOsc.type = 'sine';
      chimeOsc.frequency.setValueAtTime(520, t + 0.07);
      chimeOsc.frequency.setValueAtTime(780, t + 0.125);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.setValueAtTime(vol * 0.38, t + 0.07);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);

      chimeOsc.connect(gain);
      chimeOsc.start(t + 0.07);
      chimeOsc.stop(t + 0.26);

      latchOsc.onended = () => {
        try {
          latchOsc.disconnect();
          latchGain.disconnect();
        } catch {
          // ignore
        }
      };
      chimeOsc.onended = () => {
        try {
          chimeOsc.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      };
      return;
    }

    if (kind === 'stealth_alert') {
      // Low-register taut biomechanical detection / acoustic warning pulse
      const alertFilter = ctx.createBiquadFilter();
      alertFilter.type = 'lowpass';
      alertFilter.frequency.setValueAtTime(920, t);
      alertFilter.Q.setValueAtTime(1.4, t);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.setValueAtTime(265, t);
      osc1.frequency.exponentialRampToValueAtTime(420, t + 0.13);
      osc1.frequency.exponentialRampToValueAtTime(235, t + 0.31);

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(132.5, t);
      osc2.frequency.exponentialRampToValueAtTime(210, t + 0.13);
      osc2.frequency.exponentialRampToValueAtTime(118, t + 0.31);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(vol * 0.42, t + 0.055);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);

      osc1.connect(alertFilter);
      osc2.connect(alertFilter);
      alertFilter.connect(gain);

      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + 0.33);
      osc2.stop(t + 0.33);

      osc1.onended = () => {
        try {
          osc1.disconnect();
          osc2.disconnect();
          alertFilter.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      };
      return;
    }

    const osc = ctx.createOscillator();
    if (kind === 'dry_click') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(1450, t);
      osc.frequency.exponentialRampToValueAtTime(380, t + 0.045);
      gain.gain.setValueAtTime(vol * 0.45, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      osc.connect(gain);
      osc.start(t);
      osc.stop(t + 0.055);
    } else if (kind === 'armor_break') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(980, t);
      osc.frequency.exponentialRampToValueAtTime(210, t + 0.22);
      gain.gain.setValueAtTime(vol * 0.5, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      osc.connect(gain);
      osc.start(t);
      osc.stop(t + 0.25);
    } else if (kind === 'kill_chime') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620, t);
      osc.frequency.setValueAtTime(930, t + 0.055);
      gain.gain.setValueAtTime(vol * 0.35, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
      osc.connect(gain);
      osc.start(t);
      osc.stop(t + 0.2);
    } else if (kind === 'charge_whine') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340, t);
      osc.frequency.exponentialRampToValueAtTime(1720, t + 0.21);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(vol * 0.42, t + 0.18);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.23);
      osc.connect(gain);
      osc.start(t);
      osc.stop(t + 0.24);
    } else if (kind === 'shriek') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(1480, t + 0.35);
      osc.frequency.exponentialRampToValueAtTime(840, t + 0.65);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(vol * 0.48, t + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.68);
      osc.connect(gain);
      osc.start(t);
      osc.stop(t + 0.7);
    } else if (kind === 'plate_insert') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, t);
      osc.frequency.exponentialRampToValueAtTime(125, t + 0.14);
      gain.gain.setValueAtTime(vol * 0.5, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(gain);
      osc.start(t);
      osc.stop(t + 0.17);
    } else {
      // footstep thud
      osc.type = 'sine';
      osc.frequency.setValueAtTime(125 + Math.random() * 25, t);
      osc.frequency.exponentialRampToValueAtTime(48, t + 0.065);
      gain.gain.setValueAtTime(vol * 0.28, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      osc.connect(gain);
      osc.start(t);
      osc.stop(t + 0.075);
    }

    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
  }
}

export const audioManager = new AudioManager();

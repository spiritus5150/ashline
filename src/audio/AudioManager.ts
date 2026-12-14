import * as THREE from 'three';
import { MusicMood } from '../types/game';

export type SfxKey =
  | 'tripod_horn'
  | 'tripod_step'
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
  | 'ui_click';

export type SynthCueKind =
  | 'dry_click'
  | 'armor_break'
  | 'kill_chime'
  | 'footstep'
  | 'shriek'
  | 'charge_whine'
  | 'plate_insert';

const MUSIC_TRACKS: Record<Exclude<MusicMood, 'silent'>, string> = {
  menu: 'main_theme',
  shelter: 'shelter_ambient',
  raid_calm: 'raid_stealth',
  raid_alert: 'raid_combat',
  extracting: 'extraction_climax',
};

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
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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

  async preloadEssentialSfx(): Promise<void> {
    const keys: SfxKey[] = [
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
      'tripod_beam',
      'bleed_heartbeat',
      'heal',
      'loot_open',
      'flare_throw',
      'emp_blast',
      'extract_siren',
      'thunder',
    ];
    await Promise.all([
      ...keys.map(async (k) => {
        const buf = await this.fetchDecode(`./assets/sfx/${k}.mp3`);
        if (buf) this.sfxBuffers.set(k, buf);
      }),
      this.fetchDecode('./assets/sfx/rain_loop.mp3').then((b) => {
        if (b) this.sfxBuffers.set('rain_loop', b);
      }),
    ]);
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

  playSfx(key: SfxKey, volume = 1.0, pitchJitter = 0.06): void {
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
    src.start(0);
  }

  playSpatial(
    key: SfxKey,
    sourcePos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    listenerYaw: number,
    baseVol = 1.0,
    maxDist = 110,
    pitchJitter = 0.05
  ): void {
    if (!this.ctx || !this.sfxBus || !this.unlocked || (this.ctx.state as string) !== 'running') return;
    const buf = this.sfxBuffers.get(key);
    if (!buf) return;

    const dx = sourcePos.x - listenerPos.x;
    const dz = sourcePos.z - listenerPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > maxDist) return;

    const atten = Math.pow(Math.max(0, 1 - dist / maxDist), 1.65);
    const rightX = Math.cos(listenerYaw);
    const rightZ = -Math.sin(listenerYaw);
    const pan = dist > 0.5 ? Math.max(-0.92, Math.min(0.92, (dx * rightX + dz * rightZ) / dist)) : 0;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 1.0 + (Math.random() * 2 - 1) * pitchJitter;

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = pan;

    const g = this.ctx.createGain();
    g.gain.value = baseVol * atten;

    src.connect(panner);
    panner.connect(g);
    g.connect(this.sfxBus);
    src.start(0);
  }

  /**
   * Zero-network procedural WebAudio cues for crisp combat micro-feedback
   * (dry-fire click, armor break shatter, kill chime, rail charge whine, Stalker shriek, plate clank).
   */
  playSynthCue(kind: SynthCueKind, volume = 0.65): void {
    if (!this.ctx || !this.sfxBus || !this.unlocked || (this.ctx.state as string) !== 'running') return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const gain = ctx.createGain();
    const vol = Math.max(0.01, Math.min(1.4, volume));
    gain.connect(this.sfxBus);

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

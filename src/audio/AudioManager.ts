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
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;

  private sfxBuffers = new Map<string, AudioBuffer>();
  private musicBuffers = new Map<string, AudioBuffer>();
  private musicLoading = new Map<string, Promise<AudioBuffer | null>>();

  private activeMusicSource: AudioBufferSourceNode | null = null;
  private activeMusicGain: GainNode | null = null;
  private currentMood: MusicMood = 'silent';

  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private rainActive = false;

  private musicVol = 0.72;
  private sfxVol = 0.88;
  private unlocked = false;
  private preloadStarted = false;

  ensureContext(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterGain.connect(this.ctx.destination);

      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = this.musicVol;
      this.musicBus.connect(this.masterGain);

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = this.sfxVol;
      this.sfxBus.connect(this.masterGain);

      this.ambienceBus = this.ctx.createGain();
      this.ambienceBus.gain.value = this.sfxVol * 0.55;
      this.ambienceBus.connect(this.masterGain);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.unlocked) {
      this.unlocked = true;
      if (!this.preloadStarted) {
        this.preloadStarted = true;
        this.preloadEssentialSfx().catch(() => {});
      }
      if (this.currentMood !== 'silent' && !this.activeMusicSource) {
        const mood = this.currentMood;
        this.currentMood = 'silent';
        this.setMusicMood(mood);
      }
      if (this.rainActive && !this.rainSource) {
        this.startRainBed();
      }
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
      this.fetchDecode(`./assets/sfx/rain_loop.mp3`).then((b) => {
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

  async setMusicMood(mood: MusicMood): Promise<void> {
    if (this.currentMood === mood && this.activeMusicSource) return;
    this.currentMood = mood;

    if (!this.ctx || !this.musicBus || !this.unlocked) return;

    // Fade out previous track cleanly
    if (this.activeMusicSource && this.activeMusicGain) {
      const oldSrc = this.activeMusicSource;
      const oldGain = this.activeMusicGain;
      const t = this.ctx.currentTime;
      oldGain.gain.cancelScheduledValues(t);
      oldGain.gain.setValueAtTime(oldGain.gain.value, t);
      oldGain.gain.linearRampToValueAtTime(0.0001, t + 1.6);
      setTimeout(() => {
        try {
          oldSrc.stop();
          oldSrc.disconnect();
          oldGain.disconnect();
        } catch {
          // ignore
        }
      }, 1750);
      this.activeMusicSource = null;
      this.activeMusicGain = null;
    }

    if (mood === 'silent') return;

    const trackName = MUSIC_TRACKS[mood];
    const buf = await this.getMusicBuffer(trackName);
    // Abort if mood changed while downloading/decoding
    if (!buf || this.currentMood !== mood || !this.ctx || !this.musicBus) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const gain = this.ctx.createGain();
    const t = this.ctx.currentTime;
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(1.0, t + 1.6);

    src.connect(gain);
    gain.connect(this.musicBus);
    src.start(0);

    this.activeMusicSource = src;
    this.activeMusicGain = gain;
  }

  setRainActive(active: boolean): void {
    this.rainActive = active;
    if (!this.ctx || !this.unlocked) return;
    if (active) {
      this.startRainBed();
    } else if (this.rainSource && this.rainGain) {
      const oldSrc = this.rainSource;
      const oldGain = this.rainGain;
      const t = this.ctx.currentTime;
      oldGain.gain.setTargetAtTime(0.0001, t, 0.35);
      setTimeout(() => {
        try {
          oldSrc.stop();
          oldSrc.disconnect();
        } catch {
          // ignore
        }
      }, 1200);
      this.rainSource = null;
      this.rainGain = null;
    }
  }

  private async startRainBed(): Promise<void> {
    if (!this.ctx || !this.ambienceBus || this.rainSource || !this.rainActive) return;
    let buf = this.sfxBuffers.get('rain_loop');
    if (!buf) {
      const fetched = await this.fetchDecode('./assets/sfx/rain_loop.mp3');
      if (!fetched || !this.rainActive) return;
      buf = fetched;
      this.sfxBuffers.set('rain_loop', buf);
    }
    if (this.rainSource || !this.ctx || !this.ambienceBus) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, this.ctx.currentTime);
    g.gain.linearRampToValueAtTime(0.7, this.ctx.currentTime + 1.4);
    src.connect(g);
    g.connect(this.ambienceBus);
    src.start(0);
    this.rainSource = src;
    this.rainGain = g;
  }

  playSfx(key: SfxKey, volume = 1.0, pitchJitter = 0.06): void {
    if (!this.ctx || !this.sfxBus || !this.unlocked) return;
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
    if (!this.ctx || !this.sfxBus || !this.unlocked) return;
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
}

export const audioManager = new AudioManager();

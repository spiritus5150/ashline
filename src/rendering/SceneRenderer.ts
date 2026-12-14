import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ChapterDef, ChapterId, GraphicsPreset } from '../types/game';
import {
  getSharedWorldUniforms,
  updateWorldShaderUniforms,
  WorldShaderUniforms,
} from './WorldShaders';

const FilmicPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uBlood: { value: 0 },
    uSuppression: { value: 0 },
    uLightning: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uBlood;
    uniform float uSuppression;
    uniform float uLightning;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec4 col = texture2D(tDiffuse, vUv);
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Subtle cinematic cool-shadow / warm-highlight split tone + suppression desaturation
      float lum = dot(col.rgb, vec3(0.299, 0.587, 0.114));
      vec3 coolTint = vec3(lum * 0.90, lum * 0.96, lum * 1.06);
      vec3 warmHigh = col.rgb * vec3(1.03, 1.00, 0.96);
      col.rgb = mix(mix(col.rgb, coolTint, 0.14), warmHigh, smoothstep(0.45, 1.2, lum) * 0.25);
      col.rgb = mix(col.rgb, coolTint, clamp(uSuppression * 0.44, 0.0, 0.52));

      // Optical lens vignette
      float vig = smoothstep(0.72, 0.18, r2);
      col.rgb *= mix(0.64, 1.0, vig);

      // Blood / trauma perimeter pulse
      float edgeMask = smoothstep(0.14, 0.58, r2);
      col.rgb = mix(col.rgb, vec3(0.54, 0.03, 0.02), clamp(uBlood * edgeMask * 0.82, 0.0, 0.78));

      // Lightning sheet flash lift
      col.rgb += vec3(0.13, 0.17, 0.25) * uLightning;

      // Fine 35mm film grain
      float g = (rand(vUv * 460.0 + fract(uTime * 11.7)) - 0.5) * 0.018;
      col.rgb += g;

      gl_FragColor = vec4(max(col.rgb, 0.0), col.a);
    }
  `,
};

const SkyDomeShader = {
  uniforms: {
    uTopColor: { value: new THREE.Color('#141a21') },
    uHorizonColor: { value: new THREE.Color('#47535e') },
    uEmberColor: { value: new THREE.Color('#422014') },
    uGroundBounce: { value: new THREE.Color('#0f1318') },
    uTime: { value: 0 },
    uLightning: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec3 vWorldDir;
    void main() {
      vWorldDir = position;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uTopColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uEmberColor;
    uniform vec3 uGroundBounce;
    uniform float uTime;
    uniform float uLightning;
    varying vec3 vWorldDir;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }
    float fbm(vec2 p) {
      float v = 0.0;
      float a = 0.52;
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = p * 2.07 + vec2(13.1, 7.7);
        a *= 0.48;
      }
      return v;
    }

    void main() {
      vec3 d = normalize(vWorldDir);
      vec3 col;
      if (d.y < -0.06) {
        // Dark wet ground hemisphere for realistic PMREM puddle/metal reflection bounce
        float gMix = clamp((-d.y - 0.06) * 3.8, 0.0, 1.0);
        col = mix(uHorizonColor * 0.82, uGroundBounce, gMix);
      } else {
        float h = clamp((d.y + 0.04) / 1.04, 0.0, 1.0);
        vec3 base = mix(uHorizonColor, uTopColor, pow(h, 0.62));

        // Layer 1: High-altitude luminous silver storm breaks drifting overhead
        vec2 uvHigh = d.xz / (h + 0.24) * 0.90 + vec2(uTime * 0.011, -uTime * 0.006);
        float cHigh = fbm(uvHigh);
        vec3 silverBreak = mix(uHorizonColor * 1.42, vec3(0.45, 0.54, 0.65), 0.28);
        base = mix(base, silverBreak, smoothstep(0.48, 0.84, cHigh) * (0.28 + 0.34 * (1.0 - h)));

        // Layer 2: Brooding rain-cloud nimbus undersides (rich contrast without crushing to black!)
        vec2 uvLow = d.xz / (h + 0.16) * 1.48 + vec2(uTime * 0.018, uTime * 0.008);
        float cLow = fbm(uvLow);
        float rainDeck = smoothstep(0.40, 0.82, cLow) * smoothstep(0.02, 0.22, h);
        vec3 cloudUnder = mix(uTopColor, uHorizonColor, 0.24) * 0.72;
        base = mix(base, cloudUnder, rainDeck * 0.56);

        // Luminous horizon mist band + distant city-fire / volcanic rim glow
        float horizonBand = pow(1.0 - h, 3.8);
        float firePatch = smoothstep(0.15, 0.88, sin(d.x * 2.4 + 0.6) * 0.5 + 0.5) *
                          smoothstep(0.05, 0.9, cos(d.z * 1.8 - 0.5) * 0.5 + 0.5);
        base += uEmberColor * horizonBand * (0.38 + 0.82 * firePatch);

        // Storm sheet lightning blooming behind cloud deck crevices
        float flashMask = smoothstep(0.32, 0.82, cHigh * 0.6 + cLow * 0.4) * smoothstep(0.02, 0.35, h);
        base += vec3(0.56, 0.68, 0.86) * uLightning * (0.28 + 0.95 * flashMask);

        col = base;
      }

      gl_FragColor = vec4(max(col, 0.0), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};

interface ChapterAtmosphereSpec {
  skyTop: string;
  skyHorizon: string;
  fogColorLow: string;
  fogColorHigh: string;
  fogDensityLow: number;
  fogDensityHigh: number;
  fogHeightScale: number;
  fogBaseHeight: number;
  fogMaxOpacity: number;
  wetness: number;
  sunColor: number;
  sunIntensity: number;
  rimColor: number;
  rimIntensity: number;
  hemiSky: number;
  hemiGround: number;
  emberColor: string;
  sunGlowColor: string;
}

const CHAPTER_ATMOSPHERE: Record<ChapterId, ChapterAtmosphereSpec> = {
  // Prologue (380m): Moody rain-soaked twilight Oakridge Suburbs
  prologue: {
    skyTop: '#1e2a38',
    skyHorizon: '#5b6f84',
    fogColorLow: '#232e3a',
    fogColorHigh: '#516579',
    fogDensityLow: 0.0055,
    fogDensityHigh: 0.0023,
    fogHeightScale: 0.135,
    fogBaseHeight: -0.35,
    fogMaxOpacity: 0.84,
    wetness: 0.94,
    sunColor: 0xd6e4f4,
    sunIntensity: 1.74,
    rimColor: 0x82aad0,
    rimIntensity: 0.76,
    hemiSky: 0x90a8c0,
    hemiGround: 0x28231e,
    emberColor: '#4e2516',
    sunGlowColor: '#758ea6',
  },
  // Chapter I (460m): Slate highway storm over Greenway Viaduct & Starlight Motel
  ch1: {
    skyTop: '#192634',
    skyHorizon: '#506478',
    fogColorLow: '#1e2b37',
    fogColorHigh: '#495d70',
    fogDensityLow: 0.0061,
    fogDensityHigh: 0.0026,
    fogHeightScale: 0.14,
    fogBaseHeight: -0.35,
    fogMaxOpacity: 0.86,
    wetness: 0.98,
    sunColor: 0xcde0f2,
    sunIntensity: 1.66,
    rimColor: 0x76a4cc,
    rimIntensity: 0.74,
    hemiSky: 0x849fb8,
    hemiGround: 0x1f2327,
    emberColor: '#4c2419',
    sunGlowColor: '#668098',
  },
  // Chapter II (480m): Rust-amber industrial haze over Ironworks & Milltown Freight
  ch2: {
    skyTop: '#2c2320',
    skyHorizon: '#6e5547',
    fogColorLow: '#2e241f',
    fogColorHigh: '#614c40',
    fogDensityLow: 0.0059,
    fogDensityHigh: 0.0025,
    fogHeightScale: 0.128,
    fogBaseHeight: -0.3,
    fogMaxOpacity: 0.85,
    wetness: 0.81,
    sunColor: 0xe8d8c8,
    sunIntensity: 1.7,
    rimColor: 0xcc905e,
    rimIntensity: 0.72,
    hemiSky: 0xa29284,
    hemiGround: 0x2c2019,
    emberColor: '#783318',
    sunGlowColor: '#916b4e',
  },
  // Chapter III (500m): Bruised downtown twilight around Cathedral of Ash
  ch3: {
    skyTop: '#241d2e',
    skyHorizon: '#634a56',
    fogColorLow: '#271f29',
    fogColorHigh: '#57404c',
    fogDensityLow: 0.0062,
    fogDensityHigh: 0.0027,
    fogHeightScale: 0.122,
    fogBaseHeight: -0.55,
    fogMaxOpacity: 0.86,
    wetness: 0.88,
    sunColor: 0xded0dc,
    sunIntensity: 1.62,
    rimColor: 0xba7684,
    rimIntensity: 0.78,
    hemiSky: 0x93849a,
    hemiGround: 0x251a1f,
    emberColor: '#702428',
    sunGlowColor: '#8a5864',
  },
  // Chapter IV (520m): Smoldering volcanic ash storm at Ground Zero (-8m Tectonic Breach)
  ch4: {
    skyTop: '#241719',
    skyHorizon: '#7c3e2d',
    fogColorLow: '#291a16',
    fogColorHigh: '#693426',
    fogDensityLow: 0.0064,
    fogDensityHigh: 0.0028,
    fogHeightScale: 0.1,
    fogBaseHeight: -5.4,
    fogMaxOpacity: 0.87,
    wetness: 0.74,
    sunColor: 0xefd3c2,
    sunIntensity: 1.68,
    rimColor: 0xe26e3c,
    rimIntensity: 0.84,
    hemiSky: 0xa48278,
    hemiGround: 0x361812,
    emberColor: '#ad3416',
    sunGlowColor: '#b45c3c',
  },
};

interface PooledLightSlot {
  light: THREE.PointLight;
  isPulse: boolean;
  ttl: number;
  maxTtl: number;
  peakIntensity: number;
  pinnedManual: boolean;
}

const POOL_SIZE = 6;
const PULSE_SLOT_END = 3; // slots 0, 1, 2 for combat/flare pulses; slots 3, 4, 5 for persistent map landmarks
const SHADOW_HALF_EXTENT = 54;
const SUN_OFFSET = new THREE.Vector3(46, 58, -38);
const RIM_OFFSET = new THREE.Vector3(-52, 26, 46);

export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunLight: THREE.DirectionalLight;
  readonly rimLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly skyDome: THREE.Mesh;
  readonly isSoftwareRenderer: boolean;
  readonly worldUniforms: WorldShaderUniforms;

  private canvas: HTMLCanvasElement;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloomPass: UnrealBloomPass;
  private filmicPass: ShaderPass;
  private outputPass: OutputPass;
  private pmremGen: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private skyMat: THREE.ShaderMaterial;

  private lightPool: PooledLightSlot[] = [];
  private preset: GraphicsPreset = 'ultra';
  private usePost = true;
  private baseSunIntensity = 1.65;
  private shadowMapSize = 2048;
  private elapsedTime = 0;
  private timeSyncedThisFrame = false;
  private contextLost = false;
  private lastChapter: ChapterDef | null = null;
  private lastBlackout = false;
  private onContextStateChange?: (lost: boolean) => void;

  // Scratch vectors for zero-GC texel snapping
  private readonly _sunDir = new THREE.Vector3();
  private readonly _sunRight = new THREE.Vector3();
  private readonly _sunUp = new THREE.Vector3();
  private readonly _worldUp = new THREE.Vector3(0, 1, 0);
  private readonly _snappedTarget = new THREE.Vector3();

  private readonly _boundResize: () => void;
  private readonly _boundContextLost: (e: Event) => void;
  private readonly _boundContextRestored: () => void;

  constructor(canvas: HTMLCanvasElement, onContextStateChange?: (lost: boolean) => void) {
    this.canvas = canvas;
    this.onContextStateChange = onContextStateChange;
    this.worldUniforms = getSharedWorldUniforms();

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });

    const gl = this.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rStr = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    this.isSoftwareRenderer = /SwiftShader|llvmpipe|Software/i.test(rStr);

    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = !this.isSoftwareRenderer;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    // Standard FogExp2 stays on scene for unpatched translucent particles / CombatVFX / sky blend
    this.scene.fog = new THREE.FogExp2('#1c242d', 0.0042);
    this.scene.environmentIntensity = 1.28;

    const { w, h } = this.measureViewport();
    this.camera = new THREE.PerspectiveCamera(62, w / h, 0.22, 580);

    // Dual-layer procedural storm sky dome (radius 520m for 520x520m Ground Zero vistas!)
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(SkyDomeShader.uniforms),
      vertexShader: SkyDomeShader.vertexShader,
      fragmentShader: SkyDomeShader.fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: true,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(520, 28, 18), this.skyMat);
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -1000;
    this.scene.add(this.skyDome);

    // Overcast storm lighting: Hemisphere + Shadow-casting Key + Backlit Rim
    this.hemiLight = new THREE.HemisphereLight(0x8ea4ba, 0x262320, 0.9);
    this.scene.add(this.hemiLight);

    this.shadowMapSize = this.isSoftwareRenderer ? 512 : 2048;
    this.sunLight = new THREE.DirectionalLight(0xd8e4f2, this.baseSunIntensity);
    this.sunLight.position.copy(SUN_OFFSET);
    this.sunLight.castShadow = !this.isSoftwareRenderer;
    this.sunLight.shadow.mapSize.set(this.shadowMapSize, this.shadowMapSize);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 210;
    this.sunLight.shadow.camera.left = -SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.right = SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.top = SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.bottom = -SHADOW_HALF_EXTENT;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(0x7ea4c8, 0.68);
    this.rimLight.position.copy(RIM_OFFSET);
    this.rimLight.castShadow = false;
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    // Pre-allocate ALL 6 PointLights at startup (intensity = 0) -> ZERO runtime shader recompiles!
    for (let i = 0; i < POOL_SIZE; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 22, 1.7);
      light.castShadow = false;
      light.position.set(0, -100, 0);
      this.scene.add(light);
      this.lightPool.push({
        light,
        isPulse: false,
        ttl: 0,
        maxTtl: 0,
        peakIntensity: 0,
        pinnedManual: false,
      });
    }

    // Post-processing pipeline
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.42, 0.36, 0.9);
    this.filmicPass = new ShaderPass(FilmicPostShader);
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.filmicPass);
    this.composer.addPass(this.outputPass);

    this.pmremGen = new THREE.PMREMGenerator(this.renderer);
    this.pmremGen.compileEquirectangularShader();

    // Bake default storm reflection environment immediately
    this.bakeStormEnvironment();

    // Mobile-safe resize + orientation + WebGL context loss handlers
    this._boundResize = () => this.resize();
    this._boundContextLost = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.onContextStateChange?.(true);
    };
    this._boundContextRestored = () => {
      this.contextLost = false;
      this.pmremGen.dispose();
      this.pmremGen = new THREE.PMREMGenerator(this.renderer);
      this.pmremGen.compileEquirectangularShader();
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      if (this.lastChapter) {
        this.applyChapterAtmosphere(this.lastChapter, this.lastBlackout);
      } else {
        this.bakeStormEnvironment();
      }
      this.applyGraphicsPreset(this.preset);
      this.resize();
      this.onContextStateChange?.(false);
    };

    window.addEventListener('resize', this._boundResize);
    window.addEventListener('orientationchange', this._boundResize);
    window.visualViewport?.addEventListener('resize', this._boundResize);
    this.canvas.addEventListener('webglcontextlost', this._boundContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this._boundContextRestored, false);

    this.applyGraphicsPreset(this.isSoftwareRenderer ? 'performance' : 'ultra');
  }

  private measureViewport(): { w: number; h: number } {
    const parent = this.canvas.parentElement;
    const vv = window.visualViewport;
    const rawW = parent?.clientWidth || vv?.width || window.innerWidth || 852;
    const rawH = parent?.clientHeight || vv?.height || window.innerHeight || 393;
    return {
      w: Math.max(320, Math.round(rawW)),
      h: Math.max(240, Math.round(rawH)),
    };
  }

  private bakeStormEnvironment(): void {
    const envScene = new THREE.Scene();
    const envGeo = new THREE.SphereGeometry(40, 20, 14);
    const skyCopy = new THREE.Mesh(envGeo, this.skyMat);
    envScene.add(skyCopy);

    if (this.envTarget) {
      this.envTarget.dispose();
      this.envTarget = null;
    }
    this.envTarget = this.pmremGen.fromScene(envScene, 0.035);
    this.scene.environment = this.envTarget.texture;

    // Immediately dispose temporary geometry so zero GPU buffers leak on chapter switch (P1-1)
    envScene.remove(skyCopy);
    envGeo.dispose();
  }

  getMaxAnisotropy(): number {
    return Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
  }

  getPointLightCount(): number {
    return this.lightPool.length;
  }

  isContextLost(): boolean {
    return this.contextLost;
  }

  /**
   * Configures one of the 6 pre-allocated PointLights (slots 0-2 dynamic/flare, slots 3-5 map landmarks/extract beacons).
   */
  setPooledLight(
    slot: number,
    pos: THREE.Vector3,
    color: number,
    intensity: number,
    distance: number
  ): void {
    const idx = Math.max(0, Math.min(POOL_SIZE - 1, Math.floor(slot)));
    const entry = this.lightPool[idx];
    entry.light.position.copy(pos);
    entry.light.color.setHex(color);
    entry.light.intensity = Math.max(0, intensity);
    entry.light.distance = Math.max(1, distance);
    entry.isPulse = false;
    entry.ttl = 0;
    entry.maxTtl = 0;
    entry.peakIntensity = entry.light.intensity;
    entry.pinnedManual = intensity > 0.001;
  }

  clearPooledLight(slot: number): void {
    const idx = Math.max(0, Math.min(POOL_SIZE - 1, Math.floor(slot)));
    const entry = this.lightPool[idx];
    entry.light.intensity = 0;
    entry.isPulse = false;
    entry.ttl = 0;
    entry.maxTtl = 0;
    entry.peakIntensity = 0;
    entry.pinnedManual = false;
  }

  /**
   * Fires a decaying combat/muzzle/beam/explosion light pulse using pre-allocated slots 0..2
   * without ever adding or removing PointLights from the Three.js scene.
   */
  pulseLight(
    pos: THREE.Vector3,
    color: number,
    intensity: number,
    distance: number,
    ttl: number
  ): void {
    const safeTtl = Math.max(0.03, ttl);
    let chosenIdx = -1;
    let lowestTtl = Infinity;

    // Prefer an idle slot among 0..2, else preempt the pulse closest to expiring (skipping pinned flare slot if possible)
    for (let i = 0; i < PULSE_SLOT_END; i++) {
      const slot = this.lightPool[i];
      if (!slot.pinnedManual && (!slot.isPulse || slot.ttl <= 0)) {
        chosenIdx = i;
        break;
      }
      if (!slot.pinnedManual && slot.ttl < lowestTtl) {
        lowestTtl = slot.ttl;
        chosenIdx = i;
      }
    }
    if (chosenIdx < 0) chosenIdx = 0;

    const entry = this.lightPool[chosenIdx];
    entry.light.position.copy(pos);
    entry.light.color.setHex(color);
    entry.light.intensity = Math.max(0, intensity);
    entry.light.distance = Math.max(1, distance);
    entry.isPulse = true;
    entry.ttl = safeTtl;
    entry.maxTtl = safeTtl;
    entry.peakIntensity = Math.max(0, intensity);
    entry.pinnedManual = false;
  }

  resetPooledLights(): void {
    for (let i = 0; i < POOL_SIZE; i++) {
      this.clearPooledLight(i);
      this.lightPool[i].light.position.set(0, -100, 0);
    }
  }

  applyChapterAtmosphere(chapter: ChapterDef, blackoutMode = false): void {
    this.lastChapter = chapter;
    this.lastBlackout = blackoutMode;

    const spec = CHAPTER_ATMOSPHERE[chapter.id] ?? CHAPTER_ATMOSPHERE.prologue;
    const fogMult = blackoutMode ? 1.32 : 1.0;
    const lowFogCol = blackoutMode ? '#10151d' : spec.fogColorLow;
    const highFogCol = blackoutMode ? '#222b38' : spec.fogColorHigh;

    // Keep Three.js scene.fog aligned for unpatched particle/VFX materials across 180-280m sightlines
    this.scene.fog = new THREE.FogExp2(lowFogCol, chapter.fogDensity * 0.48 * fogMult);

    this.skyMat.uniforms.uTopColor.value.set(blackoutMode ? '#0e141d' : spec.skyTop);
    this.skyMat.uniforms.uHorizonColor.value.set(blackoutMode ? '#273242' : spec.skyHorizon);
    this.skyMat.uniforms.uEmberColor.value.set(blackoutMode ? '#2f1410' : spec.emberColor);
    this.skyMat.uniforms.uGroundBounce.value.set(blackoutMode ? '#0a0e14' : lowFogCol);

    this.hemiLight.color.setHex(spec.hemiSky);
    this.hemiLight.groundColor.setHex(spec.hemiGround);
    this.hemiLight.intensity = blackoutMode ? chapter.ambientLight * 0.45 : chapter.ambientLight;

    this.baseSunIntensity = blackoutMode ? spec.sunIntensity * 0.44 : spec.sunIntensity;
    this.sunLight.color.setHex(spec.sunColor);
    this.sunLight.intensity = this.baseSunIntensity;

    this.rimLight.color.setHex(spec.rimColor);
    this.rimLight.intensity = blackoutMode ? spec.rimIntensity * 0.55 : spec.rimIntensity;

    this.scene.environmentIntensity = blackoutMode ? 0.68 : 1.22;

    // Update global WorldShaderUniforms (dual-layer height fog + wetness + Mie horizon glow)
    updateWorldShaderUniforms(this.worldUniforms, {
      wetness: blackoutMode ? Math.min(1.0, spec.wetness + 0.08) : spec.wetness,
      fogColorLow: lowFogCol,
      fogColorHigh: highFogCol,
      fogDensityLow: spec.fogDensityLow * fogMult,
      fogDensityHigh: spec.fogDensityHigh * fogMult,
      fogHeightScale: spec.fogHeightScale,
      fogBaseHeight: spec.fogBaseHeight,
      fogMaxOpacity: blackoutMode ? 0.96 : spec.fogMaxOpacity,
      sunDir: SUN_OFFSET.clone().normalize(),
      sunGlowColor: blackoutMode ? '#2b3342' : spec.sunGlowColor,
    });

    this.bakeStormEnvironment();
  }

  applyGraphicsPreset(preset: GraphicsPreset): void {
    this.preset = preset;
    if (this.isSoftwareRenderer) {
      this.usePost = false;
      this.bloomPass.enabled = false;
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      this.shadowMapSize = 512;
    } else if (preset === 'ultra') {
      this.usePost = true;
      this.bloomPass.enabled = true;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.shadowMapSize = 2048;
      this.sunLight.shadow.mapSize.set(2048, 2048);
    } else if (preset === 'balanced') {
      this.usePost = true;
      this.bloomPass.enabled = true;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.shadowMapSize = 1024;
      this.sunLight.shadow.mapSize.set(1024, 1024);
    } else {
      // Keep lightweight FilmicPostShader enabled on hardware 'performance' preset so blood/suppression/lightning still render!
      this.usePost = true;
      this.bloomPass.enabled = false;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.shadowMapSize = 1024;
      this.sunLight.shadow.mapSize.set(1024, 1024);
    }
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
    this.resize();
  }

  resize(): void {
    const { w, h } = this.measureViewport();
    const maxDpr = this.isSoftwareRenderer
      ? 0.75
      : this.preset === 'ultra'
      ? 2.0
      : this.preset === 'balanced'
      ? 1.5
      : 1.0;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  private updateTexelSnappedShadow(anchor: THREE.Vector3): void {
    // Snap shadow camera target onto exact shadow-map texel grid in light-space to eliminate shadow shimmer
    this._sunDir.copy(SUN_OFFSET).normalize();
    this._sunRight.crossVectors(this._worldUp, this._sunDir).normalize();
    this._sunUp.crossVectors(this._sunDir, this._sunRight).normalize();

    const texelWorldSize = (SHADOW_HALF_EXTENT * 2) / Math.max(256, this.shadowMapSize);
    const projR = anchor.dot(this._sunRight);
    const projU = anchor.dot(this._sunUp);
    const projD = anchor.dot(this._sunDir);

    const snappedR = Math.floor(projR / texelWorldSize) * texelWorldSize;
    const snappedU = Math.floor(projU / texelWorldSize) * texelWorldSize;

    this._snappedTarget
      .set(0, 0, 0)
      .addScaledVector(this._sunRight, snappedR)
      .addScaledVector(this._sunUp, snappedU)
      .addScaledVector(this._sunDir, projD);

    this.sunLight.target.position.copy(this._snappedTarget);
    this.sunLight.position.copy(this._snappedTarget).add(SUN_OFFSET);
    this.sunLight.target.updateMatrixWorld();

    this.rimLight.target.position.set(anchor.x, anchor.y, anchor.z);
    this.rimLight.position.set(
      anchor.x + RIM_OFFSET.x,
      anchor.y + RIM_OFFSET.y,
      anchor.z + RIM_OFFSET.z
    );
    this.rimLight.target.updateMatrixWorld();
  }

  private stepPooledLights(dt: number): void {
    if (dt <= 0) return;
    for (let i = 0; i < PULSE_SLOT_END; i++) {
      const slot = this.lightPool[i];
      if (!slot.isPulse) continue;
      slot.ttl -= dt;
      if (slot.ttl <= 0) {
        slot.ttl = 0;
        slot.isPulse = false;
        slot.light.intensity = 0;
      } else {
        const frac = slot.ttl / Math.max(0.001, slot.maxTtl);
        // Snappy quadratic falloff for crisp muzzle flashes & explosions
        slot.light.intensity = slot.peakIntensity * frac * frac;
      }
    }
  }

  updatePostAndLights(
    playerPos: THREE.Vector3,
    timeSec: number,
    bloodLevel: number,
    suppressionLevel: number,
    lightningLevel: number
  ): void {
    this.elapsedTime = timeSec;
    this.timeSyncedThisFrame = true;

    this.skyDome.position.copy(this.camera.position);
    this.skyMat.uniforms.uTime.value = timeSec;
    this.skyMat.uniforms.uLightning.value = lightningLevel;

    this.updateTexelSnappedShadow(playerPos);
    this.sunLight.intensity = this.baseSunIntensity + lightningLevel * 3.6;

    this.worldUniforms.uTime.value = timeSec;
    this.worldUniforms.uLightningFlash.value = lightningLevel;

    this.filmicPass.uniforms.uTime.value = timeSec;
    this.filmicPass.uniforms.uBlood.value = bloodLevel;
    this.filmicPass.uniforms.uSuppression.value = suppressionLevel;
    this.filmicPass.uniforms.uLightning.value = lightningLevel;
  }

  render(dt = 0): void {
    if (this.contextLost) return;

    if (dt > 0) {
      this.stepPooledLights(dt);
      if (!this.timeSyncedThisFrame) {
        this.elapsedTime += dt;
        this.skyMat.uniforms.uTime.value = this.elapsedTime;
        this.worldUniforms.uTime.value = this.elapsedTime;
        this.filmicPass.uniforms.uTime.value = this.elapsedTime;
        this.skyDome.position.copy(this.camera.position);
      }
    }
    this.timeSyncedThisFrame = false;

    if (this.usePost) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    window.removeEventListener('resize', this._boundResize);
    window.removeEventListener('orientationchange', this._boundResize);
    window.visualViewport?.removeEventListener('resize', this._boundResize);
    this.canvas.removeEventListener('webglcontextlost', this._boundContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this._boundContextRestored);

    this.resetPooledLights();
    if (this.envTarget) {
      this.envTarget.dispose();
      this.envTarget = null;
    }
    this.pmremGen.dispose();
    this.skyDome.geometry.dispose();
    this.skyMat.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}

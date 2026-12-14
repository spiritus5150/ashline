import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ChapterDef, GraphicsPreset } from '../types/game';

const FilmicPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uBlood: { value: 0 },
    uSuppression: { value: 0 },
    uLightning: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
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

      // Subtle cold steel grading & suppression desaturation
      float lum = dot(col.rgb, vec3(0.299, 0.587, 0.114));
      col.rgb = mix(col.rgb, vec3(lum * 0.92, lum * 0.96, lum * 1.04), 0.16 + uSuppression * 0.42);

      // Vignette
      float vig = smoothstep(0.68, 0.18, r2);
      col.rgb *= mix(0.62, 1.0, vig);

      // Blood / bleed perimeter pulse
      float edgeMask = smoothstep(0.14, 0.58, r2);
      col.rgb = mix(col.rgb, vec3(0.55, 0.03, 0.02), clamp(uBlood * edgeMask * 0.82, 0.0, 0.78));

      // Lightning flash lift
      col.rgb += vec3(0.14, 0.17, 0.24) * uLightning;

      // Fine 35mm cinematic grain
      float g = (rand(vUv * 420.0 + fract(uTime * 11.0)) - 0.5) * 0.026;
      col.rgb += g;

      gl_FragColor = vec4(max(col.rgb, 0.0), col.a);
    }
  `,
};

const SkyDomeShader = {
  uniforms: {
    uTopColor: { value: new THREE.Color('#141a21') },
    uHorizonColor: { value: new THREE.Color('#3f474e') },
    uTime: { value: 0 },
    uLightning: { value: 0 },
  },
  vertexShader: `
    varying vec3 vWorldDir;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldDir = position;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 uTopColor;
    uniform vec3 uHorizonColor;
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
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p *= 2.05;
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec3 d = normalize(vWorldDir);
      float h = clamp(d.y, 0.0, 1.0);
      vec3 base = mix(uHorizonColor, uTopColor, pow(h, 0.55));

      // Storm cloud layers
      vec2 cloudUv = d.xz / (abs(d.y) + 0.16) * 1.15 + vec2(uTime * 0.012, uTime * 0.006);
      float c = fbm(cloudUv);
      base = mix(base, base * 0.52, smoothstep(0.38, 0.8, c) * (1.0 - h * 0.3));

      // Distant volcanic/fire horizon break
      float emberGlow = pow(1.0 - h, 5.0) * smoothstep(0.2, 0.9, sin(d.x * 2.2 + 0.7) * 0.5 + 0.5);
      base += vec3(0.24, 0.09, 0.04) * emberGlow;

      // Storm lightning cloud illumination
      float flash = uLightning * smoothstep(0.35, 0.85, c);
      base += vec3(0.45, 0.54, 0.68) * flash;

      gl_FragColor = vec4(base, 1.0);
    }
  `,
};

export class SceneRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly skyDome: THREE.Mesh;

  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloomPass: UnrealBloomPass;
  private filmicPass: ShaderPass;
  private pmremGen: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private skyMat: THREE.ShaderMaterial;

  private preset: GraphicsPreset = 'ultra';
  private usePost = true;
  readonly isSoftwareRenderer: boolean;
  private baseSunIntensity = 1.65;

  constructor(canvas: HTMLCanvasElement) {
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
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.shadowMap.enabled = !this.isSoftwareRenderer;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#192026', 0.011);

    const w = window.innerWidth || 852;
    const h = window.innerHeight || 393;
    this.camera = new THREE.PerspectiveCamera(62, w / h, 0.25, 380);

    // Storm sky dome
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(SkyDomeShader.uniforms),
      vertexShader: SkyDomeShader.vertexShader,
      fragmentShader: SkyDomeShader.fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(260, 24, 16), this.skyMat);
    this.scene.add(this.skyDome);

    // Overcast storm lighting
    this.hemiLight = new THREE.HemisphereLight(0x8899aa, 0x26211e, 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xdce6f0, this.baseSunIntensity);
    this.sunLight.position.set(42, 68, -32);
    this.sunLight.castShadow = !this.isSoftwareRenderer;
    const smSize = this.isSoftwareRenderer ? 512 : 2048;
    this.sunLight.shadow.mapSize.set(smSize, smSize);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 185;
    const d = 48;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Post-processing pipeline
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.52, 0.38, 0.86);
    this.filmicPass = new ShaderPass(FilmicPostShader);
    const outPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.filmicPass);
    this.composer.addPass(outPass);

    this.pmremGen = new THREE.PMREMGenerator(this.renderer);
    this.pmremGen.compileEquirectangularShader();

    this.resize();
  }

  getMaxAnisotropy(): number {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  applyChapterAtmosphere(chapter: ChapterDef, blackoutMode: boolean): void {
    const fogMult = blackoutMode ? 1.38 : 1.0;
    const bg = new THREE.Color(blackoutMode ? '#090c10' : chapter.fogColor);
    this.scene.fog = new THREE.FogExp2(bg, chapter.fogDensity * fogMult);

    this.skyMat.uniforms.uTopColor.value.set(blackoutMode ? '#05070a' : chapter.skyTop);
    this.skyMat.uniforms.uHorizonColor.value.set(blackoutMode ? '#1e1c22' : chapter.skyHorizon);

    this.hemiLight.intensity = blackoutMode ? chapter.ambientLight * 0.45 : chapter.ambientLight;
    this.baseSunIntensity = blackoutMode ? 0.72 : 1.65;
    this.sunLight.intensity = this.baseSunIntensity;

    // Bake realistic PMREM reflection environment from storm sky
    const envScene = new THREE.Scene();
    const skyCopy = new THREE.Mesh(new THREE.SphereGeometry(40, 16, 12), this.skyMat);
    envScene.add(skyCopy);
    if (this.envTarget) this.envTarget.dispose();
    this.envTarget = this.pmremGen.fromScene(envScene, 0.04);
    this.scene.environment = this.envTarget.texture;
  }

  applyGraphicsPreset(preset: GraphicsPreset): void {
    this.preset = preset;
    if (this.isSoftwareRenderer) {
      this.usePost = false;
      this.bloomPass.enabled = false;
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
    } else if (preset === 'ultra') {
      this.usePost = true;
      this.bloomPass.enabled = true;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(2048, 2048);
    } else if (preset === 'balanced') {
      this.usePost = true;
      this.bloomPass.enabled = true;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
    } else {
      this.usePost = false;
      this.bloomPass.enabled = false;
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
    }
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
    this.resize();
  }

  resize(): void {
    const w = Math.max(320, window.innerWidth);
    const h = Math.max(240, window.innerHeight);
    const maxDpr = this.isSoftwareRenderer ? 0.75 : this.preset === 'ultra' ? 2.0 : this.preset === 'balanced' ? 1.5 : 1.0;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  updatePostAndLights(
    playerPos: THREE.Vector3,
    timeSec: number,
    bloodLevel: number,
    suppressionLevel: number,
    lightningLevel: number
  ): void {
    this.skyDome.position.set(playerPos.x, 0, playerPos.z);
    this.skyMat.uniforms.uTime.value = timeSec;
    this.skyMat.uniforms.uLightning.value = lightningLevel;

    // Keep shadow frustum locked tightly around player for crisp shadows
    this.sunLight.position.set(playerPos.x + 42, 68, playerPos.z - 32);
    this.sunLight.target.position.set(playerPos.x, 0, playerPos.z);
    this.sunLight.intensity = this.baseSunIntensity + lightningLevel * 3.8;

    this.filmicPass.uniforms.uTime.value = timeSec;
    this.filmicPass.uniforms.uBlood.value = bloodLevel;
    this.filmicPass.uniforms.uSuppression.value = suppressionLevel;
    this.filmicPass.uniforms.uLightning.value = lightningLevel;
  }

  render(): void {
    if (this.usePost) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}

import * as THREE from 'three';
import { WeaponId } from '../types/game';

export type ImpactSurface = 'metal' | 'concrete' | 'flesh' | 'carapace' | 'earth';

export type PulseLightFn = (
  pos: THREE.Vector3,
  color: number,
  intensity: number,
  distance: number,
  ttl: number
) => void;

const MUZZLE_CAP = 24;
const CASING_CAP = 96;
const STREAK_CAP = 220;
const RING_CAP = 56;
const SMOKE_CAP = 220;
const DEBRIS_CAP = 140;
const DECAL_CAP = 84;
const EMP_DOME_CAP = 4;

const UP_VEC = new THREE.Vector3(0, 1, 0);
const FWD_VEC = new THREE.Vector3(0, 0, 1);
const RIGHT_FALLBACK = new THREE.Vector3(1, 0, 0);
const ZERO_MAT = new THREE.Matrix4().makeScale(0, 0, 0);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

interface MuzzleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scaleXY: number;
  scaleZ: number;
}

interface CasingSlot {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  bounces: number;
}

interface StreakSlot {
  active: boolean;
  /** 0 = traveling bullet tracer, 1 = ballistic spark/droplet, 2 = inward thermal vortex mote, 3 = static fading rail core */
  kind: 0 | 1 | 2 | 3;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  endPos: THREE.Vector3;
  vel: THREE.Vector3;
  speed: number;
  length: number;
  thickness: number;
  gravity: number;
}

interface RingSlot {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  startScale: number;
  endScale: number;
  baseAlpha: number;
}

interface SmokeSlot {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  startScale: number;
  endScale: number;
  rot: number;
  rotSpeed: number;
  drag: number;
  riseAcc: number;
  peakAlpha: number;
}

interface DebrisSlot {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  scale: number;
  bounces: number;
}

interface DecalSlot {
  active: boolean;
  life: number;
  maxLife: number;
  coolTime: number;
  mode: number; // 0 = molten scorch trail, 1 = shattered footstep fissure
  pos: THREE.Vector3;
  yaw: number;
  scaleX: number;
  scaleZ: number;
}

interface EmpDomeSlot {
  active: boolean;
  life: number;
  maxLife: number;
  radius: number;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

interface HeatRaySlot {
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  coreMat: THREE.ShaderMaterial;
  sheathMesh: THREE.Mesh;
  sheathMat: THREE.ShaderMaterial;
  laserMesh: THREE.Mesh;
  laserMat: THREE.ShaderMaterial;
  flareMesh: THREE.Mesh;
  flareMat: THREE.ShaderMaterial;
  lastScorchPos: THREE.Vector3;
  hasLastScorch: boolean;
  sparkAccum: number;
  vortexAccum: number;
  fadeLevel: number;
  touchedThisFrame: boolean;
}

function buildMuzzleFlashGeometry(): THREE.BufferGeometry {
  // 3 crossed elongated diamond starburst fins along +Z plus 1 perpendicular sunburst card
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vOff = 0;

  const addQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number]
  ) => {
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(...uv0, ...uv1, ...uv2, ...uv3);
    indices.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
    vOff += 4;
  };

  // 3 axial flame planes at 0, 60, 120 degrees around +Z
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    const ca = Math.cos(a) * 0.34;
    const sa = Math.sin(a) * 0.34;
    addQuad(
      [-ca, -sa, 0.0],
      [ca, sa, 0.0],
      [ca * 0.65, sa * 0.65, 1.0],
      [-ca * 0.65, -sa * 0.65, 1.0],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1]
    );
  }

  // Front-facing perpendicular sunburst star card near muzzle base (z = 0.08)
  const r = 0.44;
  addQuad(
    [-r, -r, 0.08],
    [r, -r, 0.08],
    [r, r, 0.08],
    [-r, r, 0.08],
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function buildDebrisGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(0.11, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const hash = Math.sin(x * 73.1 + y * 119.7 + z * 47.3);
    const s = 0.78 + Math.abs(hash) * 0.48;
    pos.setXYZ(i, x * s * 1.15, y * s * 0.72, z * s * 0.95);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Zero-GC, InstancedMesh-pooled AAA 3D Combat VFX Engine.
 * - 7 GPU-instanced pools (muzzle flashes, spinning brass casings, ballistic tracers/sparks,
 *   3D shock rings, GPU-billboarded smoke/dust/steam/blood plumes, tumbling debris/shrapnel,
 *   and persistent ground fissures + molten cooling heat-ray scorch trails).
 * - Volumetric TriPod Heat-Ray (pre-beam thermal vortex + anamorphic lens flare + targeting laser
 *   + dual-layer incandescent core & scrolling plasma Fresnel sheath).
 * - ZERO runtime PointLight creation (uses optional pulseLight callback injected from SceneRenderer).
 */
export class CombatVFX {
  private readonly scene: THREE.Scene;
  private readonly pulseLight?: PulseLightFn;
  private readonly root = new THREE.Group();
  private timeSec = 0;

  // Pool 1: Muzzle Flashes
  private muzzleMesh: THREE.InstancedMesh;
  private muzzleAlphaAttr: THREE.InstancedBufferAttribute;
  private muzzleSlots: MuzzleSlot[] = [];
  private muzzleCursor = 0;

  // Pool 2: Brass Casings
  private casingMesh: THREE.InstancedMesh;
  private casingSlots: CasingSlot[] = [];
  private casingCursor = 0;

  // Pool 3: Tracers, Sparks & Vortex Motes
  private streakMesh: THREE.InstancedMesh;
  private streakAlphaAttr: THREE.InstancedBufferAttribute;
  private streakSlots: StreakSlot[] = [];
  private streakCursor = 0;

  // Pool 4: Expanding 3D Shockwave / Rail / EMP / Footstep Rings
  private ringMesh: THREE.InstancedMesh;
  private ringAlphaAttr: THREE.InstancedBufferAttribute;
  private ringSlots: RingSlot[] = [];
  private ringCursor = 0;

  // Pool 5: Volumetric Smoke / Dust / Steam / Blood Mist Plumes (GPU view-space billboards)
  private smokeMesh: THREE.InstancedMesh;
  private smokeAlphaAttr: THREE.InstancedBufferAttribute;
  private smokeRotAttr: THREE.InstancedBufferAttribute;
  private smokeSlots: SmokeSlot[] = [];
  private smokeCursor = 0;

  // Pool 6: Spinning Rubble & Carapace Shrapnel
  private debrisMesh: THREE.InstancedMesh;
  private debrisSlots: DebrisSlot[] = [];
  private debrisCursor = 0;

  // Pool 7: Persistent Ground Fissures & Molten Cooling Heat-Ray Scorch Trails
  private decalMesh: THREE.InstancedMesh;
  private decalAlphaAttr: THREE.InstancedBufferAttribute;
  private decalHeatAttr: THREE.InstancedBufferAttribute;
  private decalModeAttr: THREE.InstancedBufferAttribute;
  private decalSlots: DecalSlot[] = [];
  private decalCursor = 0;

  // Pooled EMP Energy Domes
  private empDomes: EmpDomeSlot[] = [];
  private empDomeCursor = 0;
  private empDomeGeo: THREE.BufferGeometry;

  // Reusable Volumetric TriPod Heat-Rays keyed by TriPod ID
  private heatRays = new Map<string, HeatRaySlot>();
  private beamCoreGeo: THREE.BufferGeometry;
  private beamSheathGeo: THREE.BufferGeometry;
  private beamLaserGeo: THREE.BufferGeometry;
  private flareQuadGeo: THREE.BufferGeometry;

  // Track owned geometries/materials/textures for leak-free dispose()
  private ownedGeometries: THREE.BufferGeometry[] = [];
  private ownedMaterials: THREE.Material[] = [];
  private ownedTextures: THREE.Texture[] = [];
  private disposed = false;

  // Pre-allocated zero-GC scratch objects
  private readonly _v0 = new THREE.Vector3();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _v3 = new THREE.Vector3();
  private readonly _v4 = new THREE.Vector3();
  private readonly _v5 = new THREE.Vector3();
  private readonly _q0 = new THREE.Quaternion();
  private readonly _q1 = new THREE.Quaternion();
  private readonly _m0 = new THREE.Matrix4();
  private readonly _c0 = new THREE.Color();

  constructor(scene: THREE.Scene, pulseLight?: PulseLightFn) {
    this.scene = scene;
    this.pulseLight = pulseLight;
    this.root.name = 'CombatVFX_Root';
    this.scene.add(this.root);

    // -------------------------------------------------------------------------
    // POOL 1 — Layered 3D Muzzle Flashes
    // -------------------------------------------------------------------------
    const muzzleGeo = buildMuzzleFlashGeometry();
    const muzzleAlphas = new Float32Array(MUZZLE_CAP);
    this.muzzleAlphaAttr = new THREE.InstancedBufferAttribute(muzzleAlphas, 1);
    muzzleGeo.setAttribute('aAlpha', this.muzzleAlphaAttr);

    const muzzleMat = new THREE.ShaderMaterial({
      vertexShader: `
        attribute float aAlpha;
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          #ifdef USE_INSTANCING_COLOR
            vCol = instanceColor;
          #else
            vCol = vec3(1.0, 0.72, 0.32);
          #endif
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.001) discard;
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float ang = atan(p.y, p.x);
          float star = 0.62 + 0.38 * pow(abs(cos(ang * 3.0)), 2.0);
          float core = exp(-r * r * 5.5);
          float flame = smoothstep(1.0, 0.08, r / star) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
          float intensity = (core * 1.4 + flame * 0.85) * vAlpha;
          if (intensity < 0.015) discard;
          vec3 col = mix(vCol, vec3(1.0, 0.98, 0.90), clamp(core * 1.1, 0.0, 1.0));
          gl_FragColor = vec4(col * intensity * 1.6, intensity);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.muzzleMesh = this.initPoolMesh(muzzleGeo, muzzleMat, MUZZLE_CAP);
    for (let i = 0; i < MUZZLE_CAP; i++) {
      this.muzzleSlots.push({
        active: false,
        life: 0,
        maxLife: 0.05,
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        scaleXY: 1,
        scaleZ: 1,
      });
    }

    // -------------------------------------------------------------------------
    // POOL 2 — Spinning Brass Casings
    // -------------------------------------------------------------------------
    const casingGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.038, 6);
    casingGeo.rotateX(Math.PI * 0.5);
    const casingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.86,
      roughness: 0.26,
    });
    this.casingMesh = this.initPoolMesh(casingGeo, casingMat, CASING_CAP);
    for (let i = 0; i < CASING_CAP; i++) {
      this.casingSlots.push({
        active: false,
        life: 0,
        maxLife: 4.5,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        bounces: 0,
      });
    }

    // -------------------------------------------------------------------------
    // POOL 3 — Bullet Tracers, True-3D Sparks & Pre-Beam Vortex Motes
    // -------------------------------------------------------------------------
    const streakGeo = new THREE.CylinderGeometry(0.016, 0.032, 1.0, 5, 1, false);
    streakGeo.rotateX(Math.PI * 0.5);
    const streakAlphas = new Float32Array(STREAK_CAP);
    this.streakAlphaAttr = new THREE.InstancedBufferAttribute(streakAlphas, 1);
    streakGeo.setAttribute('aAlpha', this.streakAlphaAttr);

    const streakMat = new THREE.ShaderMaterial({
      vertexShader: `
        attribute float aAlpha;
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          #ifdef USE_INSTANCING_COLOR
            vCol = instanceColor;
          #else
            vCol = vec3(1.0, 0.82, 0.45);
          #endif
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.001) discard;
          // Bright leading tip with smooth aerodynamic tail falloff
          float tail = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
          float hot = smoothstep(0.45, 0.88, vUv.y);
          vec3 col = mix(vCol, vec3(1.0, 0.98, 0.94), hot * 0.72);
          float a = tail * vAlpha;
          gl_FragColor = vec4(col * (1.25 + hot * 0.9) * a, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.streakMesh = this.initPoolMesh(streakGeo, streakMat, STREAK_CAP);
    for (let i = 0; i < STREAK_CAP; i++) {
      this.streakSlots.push({
        active: false,
        kind: 0,
        life: 0,
        maxLife: 0.2,
        pos: new THREE.Vector3(),
        endPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        speed: 180,
        length: 6,
        thickness: 1,
        gravity: 0,
      });
    }

    // -------------------------------------------------------------------------
    // POOL 4 — Expanding 3D Shockwave / XR-9 Rail Vapor / EMP / Footstep Rings
    // -------------------------------------------------------------------------
    const ringGeo = new THREE.PlaneGeometry(2.0, 2.0);
    const ringAlphas = new Float32Array(RING_CAP);
    this.ringAlphaAttr = new THREE.InstancedBufferAttribute(ringAlphas, 1);
    ringGeo.setAttribute('aAlpha', this.ringAlphaAttr);

    const ringMat = new THREE.ShaderMaterial({
      vertexShader: `
        attribute float aAlpha;
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          #ifdef USE_INSTANCING_COLOR
            vCol = instanceColor;
          #else
            vCol = vec3(0.45, 0.90, 1.0);
          #endif
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.001) discard;
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float outerRim = smoothstep(0.56, 0.88, r) * (1.0 - smoothstep(0.88, 1.0, r));
          float sharpCore = exp(-pow((r - 0.86) * 14.0, 2.0));
          float alpha = (outerRim * 0.72 + sharpCore * 0.95) * vAlpha;
          if (alpha < 0.01) discard;
          vec3 col = mix(vCol, vec3(1.0, 0.98, 0.96), sharpCore * 0.65);
          gl_FragColor = vec4(col * alpha * 1.4, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.ringMesh = this.initPoolMesh(ringGeo, ringMat, RING_CAP);
    for (let i = 0; i < RING_CAP; i++) {
      this.ringSlots.push({
        active: false,
        life: 0,
        maxLife: 0.45,
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        startScale: 0.2,
        endScale: 3.0,
        baseAlpha: 0.85,
      });
    }

    // -------------------------------------------------------------------------
    // POOL 5 — GPU-Billboarded Volumetric Smoke / Dust / Coolant Steam / Blood Mist
    // -------------------------------------------------------------------------
    const smokeGeo = new THREE.PlaneGeometry(1.0, 1.0);
    const smokeAlphas = new Float32Array(SMOKE_CAP);
    const smokeRots = new Float32Array(SMOKE_CAP);
    this.smokeAlphaAttr = new THREE.InstancedBufferAttribute(smokeAlphas, 1);
    this.smokeRotAttr = new THREE.InstancedBufferAttribute(smokeRots, 1);
    smokeGeo.setAttribute('aAlpha', this.smokeAlphaAttr);
    smokeGeo.setAttribute('aRot', this.smokeRotAttr);

    const smokeMat = new THREE.ShaderMaterial({
      vertexShader: `
        attribute float aAlpha;
        attribute float aRot;
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          #ifdef USE_INSTANCING_COLOR
            vCol = instanceColor;
          #else
            vCol = vec3(0.55);
          #endif
          // GPU view-space billboarding: zero CPU camera-lookAt cost!
          mat4 worldMat = modelMatrix * instanceMatrix;
          float s = length(vec3(worldMat[0][0], worldMat[0][1], worldMat[0][2]));
          vec4 mvCenter = viewMatrix * (worldMat * vec4(0.0, 0.0, 0.0, 1.0));
          float c = cos(aRot);
          float sn = sin(aRot);
          vec2 quadPos = vec2(position.x * c - position.y * sn, position.x * sn + position.y * c) * s;
          mvCenter.xy += quadPos;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vCol;
        varying float vAlpha;

        float hash2(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
            mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          if (vAlpha <= 0.002) discard;
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r >= 1.0) discard;
          float n = vnoise(vUv * 4.5 + vec2(1.7, 3.1)) * 0.65 + vnoise(vUv * 9.5) * 0.35;
          float cloud = smoothstep(1.0, 0.18, r + (n - 0.5) * 0.34);
          float alpha = cloud * vAlpha;
          if (alpha < 0.008) discard;
          // Subtle top-lit volumetric cloud shading
          float shade = mix(0.72, 1.15, clamp(vUv.y * 0.75 + n * 0.35, 0.0, 1.0));
          gl_FragColor = vec4(vCol * shade, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    this.smokeMesh = this.initPoolMesh(smokeGeo, smokeMat, SMOKE_CAP);
    for (let i = 0; i < SMOKE_CAP; i++) {
      this.smokeSlots.push({
        active: false,
        life: 0,
        maxLife: 1.0,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        startScale: 0.4,
        endScale: 2.0,
        rot: 0,
        rotSpeed: 0.5,
        drag: 2.0,
        riseAcc: 0.6,
        peakAlpha: 0.45,
      });
    }

    // -------------------------------------------------------------------------
    // POOL 6 — Spinning Rubble, Concrete Chips & Carapace Shrapnel
    // -------------------------------------------------------------------------
    const debrisGeo = buildDebrisGeometry();
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.74,
      metalness: 0.28,
    });
    this.debrisMesh = this.initPoolMesh(debrisGeo, debrisMat, DEBRIS_CAP);
    for (let i = 0; i < DEBRIS_CAP; i++) {
      this.debrisSlots.push({
        active: false,
        life: 0,
        maxLife: 2.0,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        scale: 1,
        bounces: 0,
      });
    }

    // -------------------------------------------------------------------------
    // POOL 7 — Persistent Ground Fissures & Molten Cooling Heat-Ray Scorch Trails
    // -------------------------------------------------------------------------
    const decalGeo = new THREE.PlaneGeometry(1.0, 1.0);
    decalGeo.rotateX(-Math.PI * 0.5);
    const decalAlphas = new Float32Array(DECAL_CAP);
    const decalHeats = new Float32Array(DECAL_CAP);
    const decalModes = new Float32Array(DECAL_CAP);
    this.decalAlphaAttr = new THREE.InstancedBufferAttribute(decalAlphas, 1);
    this.decalHeatAttr = new THREE.InstancedBufferAttribute(decalHeats, 1);
    this.decalModeAttr = new THREE.InstancedBufferAttribute(decalModes, 1);
    decalGeo.setAttribute('aAlpha', this.decalAlphaAttr);
    decalGeo.setAttribute('aHeat', this.decalHeatAttr);
    decalGeo.setAttribute('aMode', this.decalModeAttr);

    const decalMat = new THREE.ShaderMaterial({
      vertexShader: `
        attribute float aAlpha;
        attribute float aHeat;
        attribute float aMode;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vHeat;
        varying float vMode;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          vHeat = aHeat;
          vMode = aMode;
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying float vAlpha;
        varying float vHeat;
        varying float vMode;

        float hash2(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
            mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          if (vAlpha <= 0.002) discard;
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;

          if (vMode < 0.5) {
            // Molten Heat-Ray Scorch Decal: cools smoothly white-hot -> ember orange -> dark charred slag!
            float n = vnoise(vUv * 8.0) * 0.65 + vnoise(vUv * 18.0) * 0.35;
            float charMask = smoothstep(0.98, 0.25, r + (n - 0.5) * 0.28);
            if (charMask < 0.02) discard;
            float crackVein = smoothstep(0.42, 0.78, n) * smoothstep(0.76, 0.08, r);
            float coreMask = smoothstep(0.58, 0.0, r) * 0.75 + crackVein * 0.85;
            float h = clamp(vHeat * coreMask * 1.45, 0.0, 1.4);

            vec3 slag = vec3(0.05, 0.045, 0.045);
            vec3 ember = vec3(0.92, 0.20, 0.03);
            vec3 molten = vec3(1.0, 0.62, 0.14);
            vec3 whiteHot = vec3(1.0, 0.96, 0.82);

            vec3 col = slag;
            col = mix(col, ember, smoothstep(0.05, 0.42, h));
            col = mix(col, molten, smoothstep(0.38, 0.82, h));
            col = mix(col, whiteHot, smoothstep(0.80, 1.25, h));
            // Boost emissive intensity while hot so UnrealBloom catches molten veins
            col *= (1.0 + smoothstep(0.25, 1.1, h) * 1.35);

            gl_FragColor = vec4(col, charMask * vAlpha * 0.92);
          } else {
            // TriPod Shattered-Asphalt Radial Ground Fissure Decal
            float ang = atan(p.y, p.x);
            float n = vnoise(vUv * 11.0);
            float spokes = abs(sin(ang * 5.0 + n * 2.4));
            float crack = (1.0 - smoothstep(0.0, 0.16, spokes)) * smoothstep(0.96, 0.16, r) * smoothstep(0.05, 0.22, r);
            float centerCrater = smoothstep(0.42, 0.12, r + (n - 0.5) * 0.16);
            float rimDust = smoothstep(0.45, 0.74, r) * (1.0 - smoothstep(0.74, 0.98, r)) * 0.35;
            float mask = clamp(crack * 0.92 + centerCrater * 0.75 + rimDust, 0.0, 1.0);
            if (mask < 0.02) discard;
            vec3 col = mix(vec3(0.26, 0.24, 0.22), vec3(0.035, 0.035, 0.04), clamp(crack + centerCrater, 0.0, 1.0));
            gl_FragColor = vec4(col, mask * vAlpha * 0.86);
          }
        }
      `,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.decalMesh = this.initPoolMesh(decalGeo, decalMat, DECAL_CAP);
    for (let i = 0; i < DECAL_CAP; i++) {
      this.decalSlots.push({
        active: false,
        life: 0,
        maxLife: 12,
        coolTime: 9,
        mode: 0,
        pos: new THREE.Vector3(),
        yaw: 0,
        scaleX: 2,
        scaleZ: 2,
      });
    }

    // -------------------------------------------------------------------------
    // Pre-Allocated Expanding EMP Energy Domes (zero runtime allocation)
    // -------------------------------------------------------------------------
    this.empDomeGeo = new THREE.SphereGeometry(1.0, 22, 16);
    this.ownedGeometries.push(this.empDomeGeo);
    for (let i = 0; i < EMP_DOME_CAP; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uAlpha: { value: 0 },
        },
        vertexShader: `
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          varying vec3 vLocalPos;
          void main() {
            vLocalPos = position;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vViewDir = normalize(-mv.xyz);
            vNormalV = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uAlpha;
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          varying vec3 vLocalPos;
          void main() {
            if (uAlpha <= 0.002) discard;
            float fresnel = pow(1.0 - abs(dot(normalize(vNormalV), normalize(vViewDir))), 2.2);
            float bands = 0.5 + 0.5 * sin(vLocalPos.y * 26.0 - uTime * 28.0);
            float grid = 0.5 + 0.5 * sin(atan(vLocalPos.z, vLocalPos.x) * 14.0 + uTime * 9.0);
            float arc = smoothstep(0.62, 0.98, bands * grid);
            float alpha = (fresnel * 0.85 + arc * 0.45) * uAlpha;
            vec3 col = mix(vec3(0.22, 0.84, 1.0), vec3(0.86, 0.98, 1.0), fresnel * 0.7 + arc * 0.5);
            gl_FragColor = vec4(col * 1.65, alpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      this.ownedMaterials.push(mat);
      const mesh = new THREE.Mesh(this.empDomeGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.empDomes.push({
        active: false,
        life: 0,
        maxLife: 0.65,
        radius: 14,
        mesh,
        mat,
      });
    }

    // -------------------------------------------------------------------------
    // Shared Geometries for Volumetric TriPod Heat-Rays
    // -------------------------------------------------------------------------
    // Tapered open cylinders aligned along +Z from z=0 to z=1
    this.beamCoreGeo = new THREE.CylinderGeometry(0.24, 0.16, 1.0, 10, 1, true);
    this.beamCoreGeo.rotateX(Math.PI * 0.5);
    this.beamCoreGeo.translate(0, 0, 0.5);

    this.beamSheathGeo = new THREE.CylinderGeometry(0.95, 0.52, 1.0, 14, 1, true);
    this.beamSheathGeo.rotateX(Math.PI * 0.5);
    this.beamSheathGeo.translate(0, 0, 0.5);

    this.beamLaserGeo = new THREE.CylinderGeometry(0.055, 0.035, 1.0, 6, 1, true);
    this.beamLaserGeo.rotateX(Math.PI * 0.5);
    this.beamLaserGeo.translate(0, 0, 0.5);

    this.flareQuadGeo = new THREE.PlaneGeometry(1.0, 1.0);

    this.ownedGeometries.push(this.beamCoreGeo, this.beamSheathGeo, this.beamLaserGeo, this.flareQuadGeo);
  }

  private initPoolMesh(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    cap: number
  ): THREE.InstancedMesh {
    this.ownedGeometries.push(geo);
    this.ownedMaterials.push(mat);
    const mesh = new THREE.InstancedMesh(geo, mat, cap);
    mesh.frustumCulled = false;
    this._c0.setHex(0xffffff);
    for (let i = 0; i < cap; i++) {
      mesh.setMatrixAt(i, ZERO_MAT);
      mesh.setColorAt(i, this._c0);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.root.add(mesh);
    return mesh;
  }

  private createHeatRaySlot(): HeatRaySlot {
    const group = new THREE.Group();
    group.visible = false;

    const coreMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          if (uIntensity <= 0.005) discard;
          float pulse = 0.86 + 0.14 * sin(vUv.y * 42.0 - uTime * 68.0);
          vec3 col = mix(vec3(1.0, 0.86, 0.48), vec3(1.0, 0.99, 0.95), pulse);
          gl_FragColor = vec4(col * 2.1 * uIntensity, uIntensity);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const sheathMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewDir = normalize(-mv.xyz);
          vNormalV = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          if (uIntensity <= 0.005) discard;
          float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.15);
          float w1 = 0.5 + 0.5 * sin(vUv.y * 28.0 - uTime * 46.0 + vUv.x * 12.566);
          float w2 = 0.5 + 0.5 * sin(vUv.y * 54.0 - uTime * 74.0 - vUv.x * 18.849);
          float turb = 0.58 + 0.42 * (w1 * 0.65 + w2 * 0.35);
          vec3 outer = vec3(1.0, 0.16, 0.04);
          vec3 hot = vec3(1.0, 0.58, 0.12);
          vec3 col = mix(outer, hot, edge * turb);
          float alpha = edge * turb * uIntensity * 0.88;
          gl_FragColor = vec4(col * 1.7 * alpha, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const laserMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          if (uIntensity <= 0.005) discard;
          float shimmer = 0.65 + 0.35 * sin(vUv.y * 60.0 - uTime * 45.0);
          vec3 col = mix(vec3(1.0, 0.22, 0.06), vec3(1.0, 0.68, 0.25), uIntensity);
          gl_FragColor = vec4(col * 1.45 * shimmer * uIntensity, shimmer * uIntensity * 0.85);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    // GPU view-space billboarded Anamorphic Crimson Lens Flare + Swirling Thermal Vortex
    const flareMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uScale: { value: 1.0 },
      },
      vertexShader: `
        uniform float uScale;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mvCenter.xy += position.xy * vec2(uScale * 2.1, uScale);
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          if (uIntensity <= 0.005) discard;
          vec2 p = vUv * 2.0 - 1.0;
          // Aspect-corrected radial distance for circular core + wide horizontal anamorphic flare
          vec2 pc = vec2(p.x * 2.1, p.y);
          float r = length(pc);
          float ang = atan(pc.y, pc.x);
          float vortex = 0.68 + 0.32 * sin(ang * 6.0 - uTime * 14.0 + r * 7.0);
          float core = exp(-r * r * 7.5);
          float corona = exp(-r * 2.4) * vortex * 0.72;
          // Anamorphic horizontal crimson-amber lens streak
          float streak = exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.2) * 0.92;
          float energy = (core * 1.55 + corona + streak) * uIntensity;
          if (energy < 0.01) discard;
          vec3 crimson = vec3(1.0, 0.16, 0.05);
          vec3 amber = vec3(1.0, 0.56, 0.14);
          vec3 white = vec3(1.0, 0.96, 0.88);
          vec3 col = mix(crimson, amber, clamp(corona + streak * 0.45, 0.0, 1.0));
          col = mix(col, white, clamp(core * 1.1, 0.0, 1.0));
          gl_FragColor = vec4(col * energy * 1.45, clamp(energy, 0.0, 1.0));
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    this.ownedMaterials.push(coreMat, sheathMat, laserMat, flareMat);

    const coreMesh = new THREE.Mesh(this.beamCoreGeo, coreMat);
    const sheathMesh = new THREE.Mesh(this.beamSheathGeo, sheathMat);
    const laserMesh = new THREE.Mesh(this.beamLaserGeo, laserMat);
    const flareMesh = new THREE.Mesh(this.flareQuadGeo, flareMat);
    coreMesh.frustumCulled = false;
    sheathMesh.frustumCulled = false;
    laserMesh.frustumCulled = false;
    flareMesh.frustumCulled = false;

    group.add(coreMesh, sheathMesh, laserMesh, flareMesh);
    this.root.add(group);

    return {
      group,
      coreMesh,
      coreMat,
      sheathMesh,
      sheathMat,
      laserMesh,
      laserMat,
      flareMesh,
      flareMat,
      lastScorchPos: new THREE.Vector3(),
      hasLastScorch: false,
      sparkAccum: 0,
      vortexAccum: 0,
      fadeLevel: 0,
      touchedThisFrame: false,
    };
  }

  /**
   * Updates (or disables) a TriPod's volumetric pre-beam thermal charge & firing Heat-Ray.
   * - chargeProgress in (0..1) while active=false: swirling inward vortex + growing anamorphic lens flare + targeting laser.
   * - active=true: dual-layer incandescent core + crimson plasma outer sheath + molten impact sparks/smoke + cooling scorch decals!
   */
  updateHeatRay(
    key: string,
    muzzlePos: THREE.Vector3,
    impactPos: THREE.Vector3,
    active: boolean,
    dt: number,
    chargeProgress = 0
  ): void {
    let slot = this.heatRays.get(key);
    const charge = clamp(chargeProgress, 0, 1);

    if (!slot) {
      if (!active && charge <= 0.001) return;
      slot = this.createHeatRaySlot();
      this.heatRays.set(key, slot);
    }
    slot.touchedThisFrame = true;

    const targetLevel = active ? 1.0 : charge > 0.001 ? charge * 0.85 : 0.0;
    if (active || charge > 0.001) {
      slot.fadeLevel = Math.min(1, slot.fadeLevel + dt * 10);
    } else {
      slot.fadeLevel = Math.max(0, slot.fadeLevel - dt * 7);
    }

    if (slot.fadeLevel <= 0.005 && !active && charge <= 0.001) {
      slot.group.visible = false;
      slot.hasLastScorch = false;
      return;
    }

    slot.group.visible = true;

    // Direction & length from muzzlePos to impactPos
    this._v0.subVectors(impactPos, muzzlePos);
    const dist = Math.max(0.25, this._v0.length());
    this._v0.multiplyScalar(1 / dist);
    this._q0.setFromUnitVectors(FWD_VEC, this._v0);

    // Position anamorphic flare at muzzlePos
    slot.flareMesh.position.copy(muzzlePos);
    slot.flareMat.uniforms.uTime.value = this.timeSec;
    const flareScale = active ? 5.2 + Math.sin(this.timeSec * 36) * 0.45 : 0.55 + charge * 4.2;
    slot.flareMat.uniforms.uScale.value = flareScale;
    slot.flareMat.uniforms.uIntensity.value = (active ? 1.0 : 0.25 + charge * 0.85) * slot.fadeLevel;

    // Pre-beam targeting shimmer laser & inward plasma vortex motes
    if (!active && charge > 0.001) {
      slot.coreMesh.visible = false;
      slot.sheathMesh.visible = false;
      slot.laserMesh.visible = true;
      slot.laserMesh.position.copy(muzzlePos);
      slot.laserMesh.quaternion.copy(this._q0);
      slot.laserMesh.scale.set(1 + charge * 1.4, 1 + charge * 1.4, dist);
      slot.laserMat.uniforms.uTime.value = this.timeSec;
      slot.laserMat.uniforms.uIntensity.value = (0.28 + charge * 0.72) * slot.fadeLevel;
      slot.hasLastScorch = false;

      // Suck glowing plasma motes inward into muzzlePos
      slot.vortexAccum += dt * (10 + charge * 26);
      while (slot.vortexAccum >= 1) {
        slot.vortexAccum -= 1;
        this.spawnVortexMote(muzzlePos, 1.8 + (1 - charge) * 2.4, charge);
      }

      if (charge > 0.15) {
        this.pulseLight?.(muzzlePos, 0xff4616, 4 + charge * 11, 14 + charge * 8, 0.08);
      }
      return;
    }

    // Active volumetric Heat-Ray firing!
    slot.laserMesh.visible = false;
    slot.coreMesh.visible = active || slot.fadeLevel > 0.01;
    slot.sheathMesh.visible = active || slot.fadeLevel > 0.01;

    const beamIntensity = (active ? 1.0 : targetLevel) * slot.fadeLevel;
    const pulseW = 1.0 + Math.sin(this.timeSec * 48) * 0.12;

    slot.coreMesh.position.copy(muzzlePos);
    slot.coreMesh.quaternion.copy(this._q0);
    slot.coreMesh.scale.set(pulseW, pulseW, dist);
    slot.coreMat.uniforms.uTime.value = this.timeSec;
    slot.coreMat.uniforms.uIntensity.value = beamIntensity;

    slot.sheathMesh.position.copy(muzzlePos);
    slot.sheathMesh.quaternion.copy(this._q0);
    slot.sheathMesh.scale.set(pulseW, pulseW, dist);
    slot.sheathMat.uniforms.uTime.value = this.timeSec;
    slot.sheathMat.uniforms.uIntensity.value = beamIntensity;

    if (active) {
      // Dynamic light pulses at impact point & emitter muzzle (uses SceneRenderer 6-light pool!)
      this.pulseLight?.(impactPos, 0xff5a18, 17, 24, 0.08);
      this.pulseLight?.(muzzlePos, 0xff3b10, 12, 18, 0.08);

      // Continuous molten impact sparks, slag smoke & flying lava chunks
      slot.sparkAccum += dt * 42;
      while (slot.sparkAccum >= 1) {
        slot.sparkAccum -= 1;
        this.spawnSingleSpark(
          impactPos,
          UP_VEC,
          Math.random() < 0.45 ? 0xfff0aa : 0xff5a16,
          6 + Math.random() * 11,
          0.35 + Math.random() * 0.45,
          1.35,
          14
        );
        if (Math.random() < 0.35) {
          this.spawnSmokePuff(
            impactPos,
            (Math.random() - 0.5) * 2.2,
            1.6 + Math.random() * 2.5,
            (Math.random() - 0.5) * 2.2,
            Math.random() < 0.4 ? 0xff6b24 : 0x2a2422,
            0.55,
            2.4,
            0.75 + Math.random() * 0.6,
            0.52
          );
        }
        if (Math.random() < 0.22) {
          this.spawnDebrisChunk(impactPos, UP_VEC, Math.random() < 0.5 ? 0xff5a18 : 0x262220, 4 + Math.random() * 6, 0.7 + Math.random() * 0.7);
        }
      }

      // Stamp cooling molten scorch trail decals every ~1.05m along the sweeping beam path!
      if (!slot.hasLastScorch || slot.lastScorchPos.distanceToSquared(impactPos) >= 1.1) {
        const yaw = slot.hasLastScorch
          ? Math.atan2(impactPos.x - slot.lastScorchPos.x, impactPos.z - slot.lastScorchPos.z)
          : Math.random() * Math.PI * 2;
        this.spawnGroundDecal(impactPos, 0, 1.9 + Math.random() * 0.5, 2.5 + Math.random() * 0.7, yaw, 12.0, 9.5);
        slot.lastScorchPos.copy(impactPos);
        slot.hasLastScorch = true;
      }
    }
  }

  /**
   * Spawns a weapon-tuned layered 3D muzzle flash + rising barrel smoke wisp + pooled light pulse.
   */
  spawnMuzzleFlash(pos: THREE.Vector3, dir: THREE.Vector3, weaponId: WeaponId): void {
    const idx = this.muzzleCursor;
    this.muzzleCursor = (this.muzzleCursor + 1) % MUZZLE_CAP;
    const s = this.muzzleSlots[idx];

    this._v0.copy(dir);
    if (this._v0.lengthSq() < 1e-6) this._v0.copy(FWD_VEC);
    else this._v0.normalize();

    this._q0.setFromUnitVectors(FWD_VEC, this._v0);
    this._q1.setFromAxisAngle(FWD_VEC, Math.random() * Math.PI * 2);
    this._q0.multiply(this._q1);

    let colorHex = 0xffb648;
    let sXY = 0.44;
    let sZ = 0.52;
    let ttl = 0.048;
    let lightInt = 11.0;
    let lightDist = 10.0;
    let smokeCount = 2;

    switch (weaponId) {
      case 'm9s':
        // Suppressed sidearm: muted compact spark + smoky pop
        colorHex = 0xffc078;
        sXY = 0.22;
        sZ = 0.26;
        ttl = 0.038;
        lightInt = 3.5;
        lightDist = 5.0;
        smokeCount = 2;
        break;
      case 'k47':
        colorHex = 0xffb448;
        sXY = 0.44;
        sZ = 0.54;
        ttl = 0.048;
        lightInt = 11.5;
        lightDist = 10.5;
        smokeCount = 2;
        break;
      case 'viper12':
        colorHex = 0xff7824;
        sXY = 0.72;
        sZ = 0.76;
        ttl = 0.064;
        lightInt = 15.5;
        lightDist = 12.5;
        smokeCount = 3;
        break;
      case 'm24':
        colorHex = 0xffd268;
        sXY = 0.54;
        sZ = 0.68;
        ttl = 0.052;
        lightInt = 13.5;
        lightDist = 11.5;
        smokeCount = 2;
        break;
      case 'xr9':
        colorHex = 0x5ef0ff;
        sXY = 0.70;
        sZ = 0.92;
        ttl = 0.075;
        lightInt = 17.0;
        lightDist = 14.5;
        smokeCount = 3;
        break;
    }

    const jitter = 0.88 + Math.random() * 0.26;
    s.active = true;
    s.life = ttl;
    s.maxLife = ttl;
    s.pos.copy(pos);
    s.quat.copy(this._q0);
    s.scaleXY = sXY * jitter;
    s.scaleZ = sZ * jitter;

    this._c0.setHex(colorHex);
    this.muzzleMesh.setColorAt(idx, this._c0);
    if (this.muzzleMesh.instanceColor) this.muzzleMesh.instanceColor.needsUpdate = true;

    // Immediate first-frame matrix write so flash renders on the shot frame itself
    this._v1.set(s.scaleXY, s.scaleXY, s.scaleZ);
    this._m0.compose(s.pos, s.quat, this._v1);
    this.muzzleMesh.setMatrixAt(idx, this._m0);
    this.muzzleAlphaAttr.setX(idx, 1.0);
    this.muzzleMesh.instanceMatrix.needsUpdate = true;
    this.muzzleAlphaAttr.needsUpdate = true;

    // Barrel smoke wisps
    const smokeCol = weaponId === 'xr9' ? 0x8beeff : 0x9aa2a8;
    for (let i = 0; i < smokeCount; i++) {
      this._v2.copy(pos).addScaledVector(this._v0, 0.12 + i * 0.08);
      this.spawnSmokePuff(
        this._v2,
        this._v0.x * (0.9 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.45,
        0.55 + Math.random() * 0.65,
        this._v0.z * (0.9 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.45,
        smokeCol,
        0.14,
        0.58 + Math.random() * 0.25,
        0.42 + Math.random() * 0.3,
        weaponId === 'm9s' ? 0.28 : 0.22
      );
    }

    this.pulseLight?.(pos, colorHex, lightInt, lightDist, ttl + 0.015);
  }

  /**
   * Ejects a tumbling brass casing (or red shotgun hull / cyan rail sleeve) from Eject_Port.
   */
  spawnBrassCasing(
    ejectPos: THREE.Vector3,
    rightDir: THREE.Vector3,
    upDir: THREE.Vector3,
    weaponId?: WeaponId
  ): void {
    const idx = this.casingCursor;
    this.casingCursor = (this.casingCursor + 1) % CASING_CAP;
    const c = this.casingSlots[idx];

    c.active = true;
    c.maxLife = 4.2 + Math.random() * 1.4;
    c.life = c.maxLife;
    c.pos.copy(ejectPos);
    c.bounces = 0;

    const rSpd = 2.1 + Math.random() * 1.4;
    const uSpd = 1.6 + Math.random() * 1.2;
    // Small random backward/forward scatter perpendicular to right & up
    this._v0.crossVectors(upDir, rightDir);
    const fSpd = (Math.random() - 0.65) * 1.1;

    c.vel.set(
      rightDir.x * rSpd + upDir.x * uSpd + this._v0.x * fSpd,
      rightDir.y * rSpd + upDir.y * uSpd + this._v0.y * fSpd,
      rightDir.z * rSpd + upDir.z * uSpd + this._v0.z * fSpd
    );
    c.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    c.angVel.set(
      (Math.random() - 0.5) * 34,
      (Math.random() - 0.5) * 34,
      (Math.random() - 0.5) * 34
    );

    const colHex = weaponId === 'viper12' ? 0xb42420 : weaponId === 'xr9' ? 0x4ee6ff : 0xdcb04c;
    this._c0.setHex(colHex);
    this.casingMesh.setColorAt(idx, this._c0);
    if (this.casingMesh.instanceColor) this.casingMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Spawns a high-speed traveling ballistic tracer from -> to.
   * For XR-9 railgun shots (isRail=true), also spawns a full-length blazing cyan core + expanding
   * cyan shockwave vapor rings spaced every 4.5m along the trajectory!
   */
  spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color?: number, isRail = false): void {
    this._v0.subVectors(to, from);
    const dist = this._v0.length();
    if (dist < 0.25) return;
    this._v0.multiplyScalar(1 / dist); // unit dir

    const colHex = color ?? (isRail ? 0x5eeeff : 0xffd27a);

    if (isRail) {
      // Full-length ionized cyan beam core that fades sharply over 0.24s
      const idx = this.nextStreakSlot();
      const s = this.streakSlots[idx];
      s.active = true;
      s.kind = 3;
      s.maxLife = 0.24;
      s.life = s.maxLife;
      s.pos.copy(from);
      s.endPos.copy(to);
      s.vel.copy(this._v0);
      s.length = dist;
      s.thickness = 2.6;
      s.gravity = 0;
      this.setStreakColor(idx, colHex);

      // Expanding cyan vapor shockwave rings spaced every 4.5m along the rail path!
      const ringCount = Math.min(14, Math.max(2, Math.floor(dist / 4.5)));
      for (let i = 1; i <= ringCount; i++) {
        const d = (i / (ringCount + 0.5)) * Math.min(dist, 68);
        this._v1.copy(from).addScaledVector(this._v0, d);
        this.spawnShockRing(this._v1, this._v0, 0x62f2ff, 0.85 + (i % 3) * 0.14, 0.34);
      }
      return;
    }

    // High-speed traveling tracer projectile (185 m/s)
    const idx = this.nextStreakSlot();
    const s = this.streakSlots[idx];
    const speed = 185;
    const travelTime = clamp(dist / speed, 0.045, 0.55);

    s.active = true;
    s.kind = 0;
    s.maxLife = travelTime;
    s.life = travelTime;
    s.pos.copy(from);
    s.endPos.copy(to);
    s.vel.copy(this._v0).multiplyScalar(speed);
    s.speed = speed;
    s.length = Math.min(dist, 9.5);
    s.thickness = 1.05;
    s.gravity = 0;
    this.setStreakColor(idx, colHex);
  }

  /**
   * Spawns surface-specific TRUE-3D impact bursts at the exact 3D hit point along hitNormal
   * (fixes v1's y=0.08 ground-locked impact bug!).
   */
  spawnImpact(pos: THREE.Vector3, normal: THREE.Vector3, surface: ImpactSurface): void {
    this._v4.copy(normal);
    if (this._v4.lengthSq() < 1e-5) this._v4.copy(UP_VEC);
    else this._v4.normalize();

    switch (surface) {
      case 'metal': {
        for (let i = 0; i < 14; i++) {
          this.spawnSingleSpark(
            pos,
            this._v4,
            i < 5 ? 0xfff0b8 : 0xff9b32,
            4.5 + Math.random() * 8.5,
            0.22 + Math.random() * 0.28,
            0.85,
            13
          );
        }
        this.spawnShockRing(pos, this._v4, 0xffaa42, 0.55, 0.14);
        for (let i = 0; i < 2; i++) {
          this.spawnSmokePuff(
            pos,
            this._v4.x * 1.1 + (Math.random() - 0.5) * 0.8,
            this._v4.y * 1.1 + 0.4,
            this._v4.z * 1.1 + (Math.random() - 0.5) * 0.8,
            0x787e84,
            0.16,
            0.72,
            0.48,
            0.34
          );
        }
        this.pulseLight?.(pos, 0xffa63c, 4.2, 4.5, 0.055);
        break;
      }

      case 'carapace': {
        // Alien armored hull / weakpoint: blazing cyan-gold arc sparks + charred carapace chips
        for (let i = 0; i < 18; i++) {
          const isCyan = i % 2 === 0;
          this.spawnSingleSpark(
            pos,
            this._v4,
            isCyan ? 0x58ecff : 0xffb84a,
            5.5 + Math.random() * 10.0,
            0.26 + Math.random() * 0.34,
            1.1,
            12
          );
        }
        this.spawnShockRing(pos, this._v4, 0x5cecff, 1.05, 0.19);
        for (let i = 0; i < 4; i++) {
          this.spawnDebrisChunk(pos, this._v4, i === 0 ? 0x4ae2ff : 0x24282e, 3.5 + Math.random() * 5.0, 0.75);
        }
        this.spawnSmokePuff(pos, this._v4.x * 1.2, this._v4.y * 1.2 + 0.5, this._v4.z * 1.2, 0x72d8e8, 0.28, 1.25, 0.55, 0.36);
        this.pulseLight?.(pos, 0x62ecff, 7.0, 6.5, 0.075);
        break;
      }

      case 'concrete': {
        for (let i = 0; i < 6; i++) {
          this.spawnSmokePuff(
            pos,
            this._v4.x * (1.2 + Math.random() * 1.5) + (Math.random() - 0.5) * 1.1,
            this._v4.y * (1.1 + Math.random() * 1.4) + 0.25,
            this._v4.z * (1.2 + Math.random() * 1.5) + (Math.random() - 0.5) * 1.1,
            0x9e9a92,
            0.22,
            1.15 + Math.random() * 0.45,
            0.58 + Math.random() * 0.35,
            0.46,
            2.5,
            -0.22
          );
        }
        for (let i = 0; i < 7; i++) {
          this.spawnDebrisChunk(pos, this._v4, 0x86847e, 2.8 + Math.random() * 4.2, 0.55 + Math.random() * 0.45);
        }
        for (let i = 0; i < 5; i++) {
          this.spawnSingleSpark(pos, this._v4, 0xffaa52, 3.2 + Math.random() * 4.5, 0.18 + Math.random() * 0.16, 0.65, 13);
        }
        break;
      }

      case 'earth': {
        for (let i = 0; i < 6; i++) {
          this.spawnSmokePuff(
            pos,
            this._v4.x * (1.0 + Math.random() * 1.4) + (Math.random() - 0.5) * 1.2,
            this._v4.y * (1.3 + Math.random() * 1.5) + 0.35,
            this._v4.z * (1.0 + Math.random() * 1.4) + (Math.random() - 0.5) * 1.2,
            0x58524a,
            0.26,
            1.35 + Math.random() * 0.45,
            0.64 + Math.random() * 0.35,
            0.50,
            2.6,
            -0.28
          );
        }
        for (let i = 0; i < 8; i++) {
          this.spawnDebrisChunk(pos, this._v4, 0x403830, 3.0 + Math.random() * 4.5, 0.6 + Math.random() * 0.5);
        }
        break;
      }

      case 'flesh': {
        // Directional dark crimson blood mist puffs + fine spray droplets
        for (let i = 0; i < 6; i++) {
          this.spawnSmokePuff(
            pos,
            this._v4.x * (1.1 + Math.random() * 1.6) + (Math.random() - 0.5) * 0.9,
            this._v4.y * (1.0 + Math.random() * 1.2) + 0.25,
            this._v4.z * (1.1 + Math.random() * 1.6) + (Math.random() - 0.5) * 0.9,
            i < 2 ? 0x6c0a0a : 0x4c0707,
            0.16,
            0.74 + Math.random() * 0.3,
            0.36 + Math.random() * 0.24,
            0.62,
            2.4,
            -0.35
          );
        }
        for (let i = 0; i < 7; i++) {
          this.spawnSingleSpark(pos, this._v4, 0x9c1212, 2.4 + Math.random() * 3.8, 0.20 + Math.random() * 0.18, 0.72, 13);
        }
        break;
      }
    }
  }

  /**
   * Spawns a heavy TriPod footstep dust burst, shockwave ring, rubble chips, and persistent asphalt fissure decal.
   */
  spawnFootstepDust(pos: THREE.Vector3, scale = 1.0): void {
    const s = clamp(scale, 0.1, 2.5);

    // Persistent shattered-asphalt fissure decal for Stalkers & Harvesters
    if (s >= 0.32) {
      const fSize = 3.2 * s;
      this.spawnGroundDecal(pos, 1, fSize, fSize, Math.random() * Math.PI * 2, 18.0, 0.0);
    }

    // Ground shockwave dust ring
    this.spawnShockRing(pos, UP_VEC, 0xa8a49c, 6.4 * s, 0.46 + s * 0.18);

    // Radially billowing low-hugging ash/dust clouds
    const plumeCount = Math.max(4, Math.min(18, Math.round(14 * s)));
    for (let i = 0; i < plumeCount; i++) {
      const a = (i / plumeCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = (2.2 + Math.random() * 3.4) * s;
      this._v0.set(pos.x + Math.cos(a) * 0.6 * s, pos.y + 0.18, pos.z + Math.sin(a) * 0.6 * s);
      this.spawnSmokePuff(
        this._v0,
        Math.cos(a) * spd,
        (0.75 + Math.random() * 1.25) * s,
        Math.sin(a) * spd,
        i % 3 === 0 ? 0x6e6a62 : 0x4e4a44,
        0.55 * s,
        (2.4 + Math.random() * 1.3) * s,
        1.0 + Math.random() * 0.68,
        0.48,
        2.35,
        0.16
      );
    }

    // Flying asphalt & concrete chunks
    const chunkCount = Math.max(2, Math.min(12, Math.round(9 * s)));
    for (let i = 0; i < chunkCount; i++) {
      this.spawnDebrisChunk(pos, UP_VEC, 0x44423e, (3.2 + Math.random() * 4.8) * s, (0.65 + Math.random() * 0.7) * s);
    }
  }

  /**
   * Shakes drifting plaster/ash motes and dust wisps down from indoor ceiling rafters (y + 2.6..3.3m)
   * around the player when a Harvester stomps near a building the player is hiding inside (underRoof).
   * Uses the existing zero-GC smoke/dust InstancedMesh pool (0 extra draw calls, 0 new textures, 0 allocations).
   */
  spawnCeilingDust(playerPos: THREE.Vector3, intensity = 1.0): void {
    const k = clamp(intensity, 0.15, 2.0);

    // 1. Drifting ceiling dust & ash wisps detaching from rafters (y + 2.65..3.30m)
    const wispCount = Math.max(4, Math.min(16, Math.round(10 * k)));
    for (let i = 0; i < wispCount; i++) {
      const ang = (i / wispCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const rad = 0.35 + Math.sqrt(Math.random()) * 3.45;
      const ceilY = playerPos.y + 2.65 + Math.random() * 0.65;
      this._v0.set(
        playerPos.x + Math.cos(ang) * rad,
        ceilY,
        playerPos.z + Math.sin(ang) * rad
      );

      const col = i % 3 === 0 ? 0xc2bcb0 : i % 2 === 0 ? 0xa49e93 : 0x868077;
      this.spawnSmokePuff(
        this._v0,
        (Math.random() - 0.5) * 0.65,
        -(0.42 + Math.random() * 0.68) * (0.75 + 0.25 * k),
        (Math.random() - 0.5) * 0.65,
        col,
        0.26 + Math.random() * 0.20,
        1.30 + Math.random() * 0.85,
        1.55 + Math.random() * 0.85,
        clamp((0.18 + Math.random() * 0.12) * (0.65 + 0.35 * k), 0.10, 0.42),
        1.55,
        -0.62
      );
    }

    // 2. Compact falling dry-plaster / soot motes showering briskly through room air (y + 2.60..3.25m)
    const moteCount = Math.max(4, Math.min(14, Math.round(9 * k)));
    for (let i = 0; i < moteCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.25 + Math.random() * 3.1;
      const ceilY = playerPos.y + 2.60 + Math.random() * 0.65;
      this._v0.set(
        playerPos.x + Math.cos(ang) * rad,
        ceilY,
        playerPos.z + Math.sin(ang) * rad
      );

      const moteCol = i % 2 === 0 ? 0xd6d0c4 : 0x9e988d;
      this.spawnSmokePuff(
        this._v0,
        (Math.random() - 0.5) * 0.38,
        -(0.85 + Math.random() * 0.95) * (0.8 + 0.2 * k),
        (Math.random() - 0.5) * 0.38,
        moteCol,
        0.07 + Math.random() * 0.05,
        0.19 + Math.random() * 0.14,
        1.05 + Math.random() * 0.65,
        clamp((0.32 + Math.random() * 0.16) * (0.7 + 0.3 * k), 0.16, 0.52),
        0.85,
        -2.15
      );
    }
  }

  /**
   * Emits pressurized white-cyan coolant steam from blown TriPod dorsal vents or crippled hydraulic knees.
   */
  spawnVentSteam(pos: THREE.Vector3, dir: THREE.Vector3): void {
    this._v4.copy(dir);
    if (this._v4.lengthSq() < 1e-5) this._v4.copy(UP_VEC);
    else this._v4.normalize();

    for (let i = 0; i < 4; i++) {
      const spd = 4.5 + Math.random() * 4.5;
      this.spawnSmokePuff(
        pos,
        this._v4.x * spd + (Math.random() - 0.5) * 1.6,
        this._v4.y * spd + (Math.random() - 0.5) * 1.6,
        this._v4.z * spd + (Math.random() - 0.5) * 1.6,
        i === 0 ? 0xaaf4ff : 0xdbeeff,
        0.45,
        2.3 + Math.random() * 1.1,
        0.85 + Math.random() * 0.55,
        0.46
      );
    }
    for (let i = 0; i < 2; i++) {
      this.spawnSingleSpark(pos, this._v4, 0x6eeeff, 5 + Math.random() * 6, 0.25 + Math.random() * 0.2, 0.9, 6);
    }
  }

  /**
   * Triggers a volumetric EMP blast: expanding electric-cyan energy dome, ground shockwave ring,
   * rising cyan electric arc sparks, ionized mist, and dynamic cyan flash light.
   */
  spawnEmpBlast(center: THREE.Vector3, radius: number): void {
    const r = Math.max(2, radius);

    // Expanding electric-cyan Fresnel energy dome
    const dIdx = this.empDomeCursor;
    this.empDomeCursor = (this.empDomeCursor + 1) % EMP_DOME_CAP;
    const dome = this.empDomes[dIdx];
    dome.active = true;
    dome.maxLife = 0.62;
    dome.life = dome.maxLife;
    dome.radius = r;
    dome.mesh.position.copy(center);
    dome.mesh.scale.setScalar(0.3);
    dome.mesh.visible = true;

    // Ground expanding shock ring + tilted secondary arc ring
    this.spawnShockRing(center, UP_VEC, 0x4ceeff, r * 1.05, 0.72);
    this._v4.set(0.28, 0.92, -0.26).normalize();
    this.spawnShockRing(center, this._v4, 0x92f6ff, r * 0.78, 0.54);

    // Rising electric cyan arc sparks
    for (let i = 0; i < 28; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = Math.random() * r * 0.45;
      this._v0.set(center.x + Math.cos(a) * dist, center.y + 0.35 + Math.random() * 1.2, center.z + Math.sin(a) * dist);
      this.spawnSingleSpark(this._v0, UP_VEC, i % 3 === 0 ? 0xffffff : 0x4ae8ff, 5 + Math.random() * 11, 0.32 + Math.random() * 0.38, 1.3, 6);
    }

    // Ionized pale-cyan vapor plumes
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.spawnSmokePuff(
        center,
        Math.cos(a) * 4.5,
        1.2 + Math.random() * 2.2,
        Math.sin(a) * 4.5,
        0x72e6ff,
        0.7,
        3.2,
        0.85,
        0.34
      );
    }

    this.pulseLight?.(center, 0x4ae8ff, 20, r * 1.4, 0.45);
  }

  /**
   * 3-Stage Escalating TriPod Collapse Explosion:
   * - stage 1: Core overload aerial burst (cyan/orange arcs + shock ring + smoke)
   * - stage 2: Hydraulic leg snap & secondary hull ruptures (steam + fiery chunks)
   * - stage 3: Catastrophic ground impact (22m seismic shockwave + 18m fireball + ash wall + scorch crater!)
   */
  spawnTriPodCollapseExplosion(pos: THREE.Vector3, stage: 1 | 2 | 3): void {
    if (stage === 1) {
      this.spawnShockRing(pos, UP_VEC, 0xff9832, 12.5, 0.65);
      this._v4.set(0.35, 0.85, 0.4).normalize();
      this.spawnShockRing(pos, this._v4, 0x58ecff, 9.5, 0.52);

      for (let i = 0; i < 30; i++) {
        this.spawnSingleSpark(
          pos,
          UP_VEC,
          i % 3 === 0 ? 0x5ceeff : i % 2 === 0 ? 0xffe49a : 0xff6218,
          8 + Math.random() * 16,
          0.45 + Math.random() * 0.55,
          1.6,
          11
        );
      }
      for (let i = 0; i < 14; i++) {
        const isFire = i < 6;
        this.spawnSmokePuff(
          pos,
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.2) * 7,
          (Math.random() - 0.5) * 9,
          isFire ? 0xff7824 : 0x222020,
          1.2,
          5.2 + Math.random() * 2.4,
          1.2 + Math.random() * 0.9,
          isFire ? 0.68 : 0.56
        );
      }
      for (let i = 0; i < 14; i++) {
        this.spawnDebrisChunk(pos, UP_VEC, i < 4 ? 0xff7020 : 0x282a30, 7 + Math.random() * 10, 1.3 + Math.random() * 0.9);
      }
      this.pulseLight?.(pos, 0xff8a2a, 24, 38, 0.38);
      return;
    }

    if (stage === 2) {
      this.spawnShockRing(pos, UP_VEC, 0xff5a1a, 9.5, 0.55);
      for (let i = 0; i < 24; i++) {
        this.spawnSingleSpark(
          pos,
          UP_VEC,
          i % 4 === 0 ? 0x68f0ff : 0xff741e,
          7 + Math.random() * 13,
          0.4 + Math.random() * 0.5,
          1.45,
          13
        );
      }
      for (let i = 0; i < 14; i++) {
        const col = i < 4 ? 0xb4f2ff : i < 8 ? 0xff681e : 0x252220;
        this.spawnSmokePuff(
          pos,
          (Math.random() - 0.5) * 8,
          1.0 + Math.random() * 6,
          (Math.random() - 0.5) * 8,
          col,
          1.0,
          4.8 + Math.random() * 2.2,
          1.2 + Math.random() * 0.8,
          0.56
        );
      }
      for (let i = 0; i < 18; i++) {
        this.spawnDebrisChunk(pos, UP_VEC, i < 5 ? 0xff6418 : 0x2a2c32, 6 + Math.random() * 11, 1.2 + Math.random() * 1.1);
      }
      this.pulseLight?.(pos, 0xff5618, 20, 32, 0.32);
      return;
    }

    // Stage 3: Catastrophic Ground Impact Fireball + Radially Expanding Ash Wall + Huge Scorch Crater
    this.spawnShockRing(pos, UP_VEC, 0xff8c28, 22.0, 0.92);
    this.spawnShockRing(pos, UP_VEC, 0xffe4a0, 13.5, 0.58);
    this.spawnGroundDecal(pos, 0, 9.5, 9.5, Math.random() * Math.PI * 2, 22.0, 14.0);
    this.spawnGroundDecal(pos, 1, 11.5, 11.5, Math.random() * Math.PI * 2, 26.0, 0.0);

    for (let i = 0; i < 46; i++) {
      this.spawnSingleSpark(
        pos,
        UP_VEC,
        i % 3 === 0 ? 0xfff0b2 : 0xff5a14,
        10 + Math.random() * 22,
        0.55 + Math.random() * 0.75,
        1.85,
        14
      );
    }

    // 18m Fireball core + radially rolling dark ash & smoke wall
    for (let i = 0; i < 34; i++) {
      const a = (i / 34) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const isFire = i < 12;
      const radial = isFire ? 2 + Math.random() * 5 : 6 + Math.random() * 9;
      const upV = isFire ? 4.5 + Math.random() * 7.5 : 1.5 + Math.random() * 4.5;
      this.spawnSmokePuff(
        pos,
        Math.cos(a) * radial,
        upV,
        Math.sin(a) * radial,
        isFire ? (i < 5 ? 0xffb848 : 0xff5a16) : 0x201e1c,
        isFire ? 1.8 : 1.4,
        isFire ? 7.8 + Math.random() * 3.0 : 8.5 + Math.random() * 4.0,
        isFire ? 1.15 + Math.random() * 0.55 : 2.1 + Math.random() * 1.3,
        isFire ? 0.78 : 0.62
      );
    }

    // 36 spinning carapace & asphalt shrapnel chunks
    for (let i = 0; i < 36; i++) {
      this.spawnDebrisChunk(
        pos,
        UP_VEC,
        i < 10 ? 0xff6218 : i < 24 ? 0x26282e : 0x48443e,
        8 + Math.random() * 16,
        1.3 + Math.random() * 1.5
      );
    }

    this.pulseLight?.(pos, 0xff6a1c, 30, 48, 0.62);
  }

  /**
   * Spawns a freely-oriented 3D expanding shockwave ring (useful for Stalker telemetry shrieks, blasts, etc.).
   */
  spawnShockRing(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    color = 0x9aa2a8,
    endScale = 5.5,
    maxLife = 0.5
  ): void {
    const idx = this.ringCursor;
    this.ringCursor = (this.ringCursor + 1) % RING_CAP;
    const r = this.ringSlots[idx];

    this._v5.copy(normal);
    if (this._v5.lengthSq() < 1e-6) this._v5.copy(UP_VEC);
    else this._v5.normalize();

    r.active = true;
    r.life = maxLife;
    r.maxLife = maxLife;
    r.pos.copy(pos).addScaledVector(this._v5, 0.04);
    r.quat.setFromUnitVectors(FWD_VEC, this._v5);
    r.startScale = Math.max(0.12, endScale * 0.08);
    r.endScale = endScale;
    r.baseAlpha = 0.88;

    this._c0.setHex(color);
    this.ringMesh.setColorAt(idx, this._c0);
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
  }

  private nextStreakSlot(): number {
    const idx = this.streakCursor;
    this.streakCursor = (this.streakCursor + 1) % STREAK_CAP;
    return idx;
  }

  private setStreakColor(idx: number, hex: number): void {
    this._c0.setHex(hex);
    this.streakMesh.setColorAt(idx, this._c0);
    if (this.streakMesh.instanceColor) this.streakMesh.instanceColor.needsUpdate = true;
  }

  private spawnSingleSpark(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    colorHex: number,
    speed: number,
    maxLife: number,
    thickness: number,
    gravity: number
  ): void {
    const idx = this.nextStreakSlot();
    const s = this.streakSlots[idx];

    // Build hemisphere cone scatter around normal without allocations
    this._v0.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
    if (this._v0.lengthSq() < 1e-5) this._v0.copy(RIGHT_FALLBACK);
    this._v0.normalize();
    if (this._v0.dot(normal) < 0) this._v0.negate();
    this._v0.lerp(normal, 0.28 + Math.random() * 0.42).normalize();

    s.active = true;
    s.kind = 1;
    s.maxLife = maxLife;
    s.life = maxLife;
    s.pos.copy(pos);
    s.vel.copy(this._v0).multiplyScalar(speed);
    s.speed = speed;
    s.length = 0.25;
    s.thickness = thickness;
    s.gravity = gravity;
    this.setStreakColor(idx, colorHex);
  }

  private spawnVortexMote(center: THREE.Vector3, radius: number, charge: number): void {
    const idx = this.nextStreakSlot();
    const s = this.streakSlots[idx];

    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const sinPhi = Math.sin(phi);
    this._v0.set(sinPhi * Math.cos(theta), Math.cos(phi), sinPhi * Math.sin(theta));

    s.active = true;
    s.kind = 2;
    s.maxLife = 0.26 + Math.random() * 0.14;
    s.life = s.maxLife;
    s.pos.copy(center).addScaledVector(this._v0, radius);
    s.endPos.copy(center);
    s.vel.copy(this._v0).multiplyScalar(-(radius / s.maxLife));
    s.speed = radius / s.maxLife;
    s.length = 0.55 + charge * 0.65;
    s.thickness = 1.45;
    s.gravity = 0;
    this.setStreakColor(idx, Math.random() < 0.4 ? 0xffe49c : 0xff4616);
  }

  private spawnSmokePuff(
    pos: THREE.Vector3,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    startScale: number,
    endScale: number,
    maxLife: number,
    peakAlpha: number,
    drag = 2.2,
    riseAcc = 0.75
  ): void {
    const idx = this.smokeCursor;
    this.smokeCursor = (this.smokeCursor + 1) % SMOKE_CAP;
    const sm = this.smokeSlots[idx];

    sm.active = true;
    sm.maxLife = maxLife;
    sm.life = maxLife;
    sm.pos.copy(pos);
    sm.vel.set(vx, vy, vz);
    sm.startScale = startScale;
    sm.endScale = endScale;
    sm.rot = Math.random() * Math.PI * 2;
    sm.rotSpeed = (Math.random() - 0.5) * 1.6;
    sm.drag = drag;
    sm.riseAcc = riseAcc;
    sm.peakAlpha = peakAlpha;

    this._c0.setHex(colorHex);
    this.smokeMesh.setColorAt(idx, this._c0);
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
  }

  private spawnDebrisChunk(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    colorHex: number,
    speed: number,
    scale: number
  ): void {
    const idx = this.debrisCursor;
    this.debrisCursor = (this.debrisCursor + 1) % DEBRIS_CAP;
    const d = this.debrisSlots[idx];

    this._v0.set(Math.random() - 0.5, Math.random() * 0.8 + 0.2, Math.random() - 0.5).normalize();
    this._v0.lerp(normal, 0.35).normalize();

    d.active = true;
    d.maxLife = 1.4 + Math.random() * 1.1;
    d.life = d.maxLife;
    d.pos.copy(pos).addScaledVector(normal, 0.08);
    d.vel.copy(this._v0).multiplyScalar(speed);
    d.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    d.angVel.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
    d.scale = scale;
    d.bounces = 0;

    this._c0.setHex(colorHex);
    this.debrisMesh.setColorAt(idx, this._c0);
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
  }

  private spawnGroundDecal(
    pos: THREE.Vector3,
    mode: 0 | 1,
    scaleX: number,
    scaleZ: number,
    yaw: number,
    maxLife: number,
    coolTime: number
  ): void {
    const idx = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % DECAL_CAP;
    const dc = this.decalSlots[idx];

    dc.active = true;
    dc.maxLife = maxLife;
    dc.life = maxLife;
    dc.coolTime = coolTime;
    dc.mode = mode;
    dc.pos.set(pos.x, pos.y + 0.025, pos.z);
    dc.yaw = yaw;
    dc.scaleX = scaleX;
    dc.scaleZ = scaleZ;

    this.decalModeAttr.setX(idx, mode);
    this.decalModeAttr.needsUpdate = true;
  }

  /**
   * Steps all 7 InstancedMesh pools, EMP energy domes, and heat-ray fadeout with zero heap allocations.
   */
  update(dt: number, getHeightAt?: (x: number, z: number) => number): void {
    const stepDt = clamp(dt, 0.0001, 0.05);
    this.timeSec += stepDt;

    // 1. Muzzle Flashes
    let muzzleDirty = false;
    for (let i = 0; i < MUZZLE_CAP; i++) {
      const s = this.muzzleSlots[i];
      if (!s.active) continue;
      muzzleDirty = true;
      s.life -= stepDt;
      if (s.life <= 0) {
        s.active = false;
        this.muzzleMesh.setMatrixAt(i, ZERO_MAT);
        this.muzzleAlphaAttr.setX(i, 0);
      } else {
        const u = s.life / s.maxLife;
        const sc = 0.72 + u * 0.42;
        this._v0.set(s.scaleXY * sc, s.scaleXY * sc, s.scaleZ * sc);
        this._m0.compose(s.pos, s.quat, this._v0);
        this.muzzleMesh.setMatrixAt(i, this._m0);
        this.muzzleAlphaAttr.setX(i, u * u);
      }
    }
    if (muzzleDirty) {
      this.muzzleMesh.instanceMatrix.needsUpdate = true;
      this.muzzleAlphaAttr.needsUpdate = true;
    }

    // 2. Brass Casings
    let casingDirty = false;
    for (let i = 0; i < CASING_CAP; i++) {
      const c = this.casingSlots[i];
      if (!c.active) continue;
      casingDirty = true;
      c.life -= stepDt;
      if (c.life <= 0) {
        c.active = false;
        this.casingMesh.setMatrixAt(i, ZERO_MAT);
        continue;
      }

      const groundY = (getHeightAt ? getHeightAt(c.pos.x, c.pos.z) : 0) + 0.012;
      if (c.pos.y > groundY || c.vel.y > 0) {
        c.vel.y -= 14.5 * stepDt;
        c.pos.addScaledVector(c.vel, stepDt);
        c.rot.x += c.angVel.x * stepDt;
        c.rot.y += c.angVel.y * stepDt;
        c.rot.z += c.angVel.z * stepDt;

        if (c.pos.y <= groundY) {
          c.pos.y = groundY;
          if (c.bounces < 3 && Math.abs(c.vel.y) > 0.65) {
            c.vel.y = -c.vel.y * 0.42;
            c.vel.x *= 0.62;
            c.vel.z *= 0.62;
            c.angVel.multiplyScalar(0.55);
            c.bounces++;
          } else {
            c.vel.set(0, 0, 0);
            c.angVel.set(0, 0, 0);
            c.rot.x = 0; // Lay casing flat on asphalt
          }
        }
      }

      const fadeScale = c.life < 0.4 ? c.life / 0.4 : 1.0;
      this._q0.setFromEuler(c.rot);
      this._v0.setScalar(fadeScale);
      this._m0.compose(c.pos, this._q0, this._v0);
      this.casingMesh.setMatrixAt(i, this._m0);
    }
    if (casingDirty) {
      this.casingMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Bullet Tracers, Sparks & Vortex Motes
    let streakDirty = false;
    for (let i = 0; i < STREAK_CAP; i++) {
      const s = this.streakSlots[i];
      if (!s.active) continue;
      streakDirty = true;
      s.life -= stepDt;
      if (s.life <= 0) {
        s.active = false;
        this.streakMesh.setMatrixAt(i, ZERO_MAT);
        this.streakAlphaAttr.setX(i, 0);
        continue;
      }

      const u = s.life / s.maxLife;

      if (s.kind === 3) {
        // Static fading full-length XR-9 rail core beam
        this._v0.copy(s.pos).lerp(s.endPos, 0.5);
        this._q0.setFromUnitVectors(FWD_VEC, s.vel);
        const w = s.thickness * (0.45 + 0.55 * u);
        this._v1.set(w, w, s.length);
        this._m0.compose(this._v0, this._q0, this._v1);
        this.streakMesh.setMatrixAt(i, this._m0);
        this.streakAlphaAttr.setX(i, u * u);
      } else if (s.kind === 0) {
        // High-speed traveling ballistic tracer (never overshoots endPos)
        s.pos.addScaledVector(s.vel, stepDt);
        this._v0.subVectors(s.endPos, s.pos);
        const rem = this._v0.length();
        const dirLen = s.vel.length();
        if (dirLen > 1e-4) {
          this._v1.copy(s.vel).multiplyScalar(1 / dirLen);
        } else {
          this._v1.copy(FWD_VEC);
        }
        const segLen = Math.min(s.length, Math.max(0.4, rem));
        // Center streak slightly behind leading tip
        this._v2.copy(s.pos).addScaledVector(this._v1, -segLen * 0.5);
        this._q0.setFromUnitVectors(FWD_VEC, this._v1);
        this._v3.set(s.thickness, s.thickness, segLen);
        this._m0.compose(this._v2, this._q0, this._v3);
        this.streakMesh.setMatrixAt(i, this._m0);
        this.streakAlphaAttr.setX(i, Math.min(1, u * 2.2));
      } else if (s.kind === 2) {
        // Inward-sucked pre-beam plasma vortex mote
        s.pos.addScaledVector(s.vel, stepDt);
        const spd = s.vel.length();
        if (spd > 1e-4) this._v1.copy(s.vel).multiplyScalar(1 / spd);
        else this._v1.copy(FWD_VEC);
        this._q0.setFromUnitVectors(FWD_VEC, this._v1);
        this._v3.set(s.thickness, s.thickness, s.length * (0.5 + 0.5 * u));
        this._m0.compose(s.pos, this._q0, this._v3);
        this.streakMesh.setMatrixAt(i, this._m0);
        this.streakAlphaAttr.setX(i, Math.sin(u * Math.PI));
      } else {
        // True-3D ballistic ricochet spark / blood droplet / EMP arc
        s.vel.y -= s.gravity * stepDt;
        s.vel.multiplyScalar(Math.max(0, 1 - 1.2 * stepDt));
        s.pos.addScaledVector(s.vel, stepDt);

        const groundY = (getHeightAt ? getHeightAt(s.pos.x, s.pos.z) : 0) + 0.02;
        if (s.pos.y < groundY && s.vel.y < 0) {
          s.pos.y = groundY;
          s.vel.y = -s.vel.y * 0.45;
          s.vel.x *= 0.72;
          s.vel.z *= 0.72;
        }

        const spd = s.vel.length();
        if (spd > 0.05) {
          this._v1.copy(s.vel).multiplyScalar(1 / spd);
        } else {
          this._v1.copy(UP_VEC);
        }
        const stretch = clamp(spd * 0.042, 0.14, 0.95);
        this._q0.setFromUnitVectors(FWD_VEC, this._v1);
        this._v3.set(s.thickness, s.thickness, stretch);
        this._m0.compose(s.pos, this._q0, this._v3);
        this.streakMesh.setMatrixAt(i, this._m0);
        this.streakAlphaAttr.setX(i, u);
      }
    }
    if (streakDirty) {
      this.streakMesh.instanceMatrix.needsUpdate = true;
      this.streakAlphaAttr.needsUpdate = true;
    }

    // 4. Expanding 3D Shockwave Rings
    let ringDirty = false;
    for (let i = 0; i < RING_CAP; i++) {
      const r = this.ringSlots[i];
      if (!r.active) continue;
      ringDirty = true;
      r.life -= stepDt;
      if (r.life <= 0) {
        r.active = false;
        this.ringMesh.setMatrixAt(i, ZERO_MAT);
        this.ringAlphaAttr.setX(i, 0);
        continue;
      }
      const p = 1 - r.life / r.maxLife;
      const easeOut = 1 - (1 - p) * (1 - p);
      const sc = r.startScale + (r.endScale - r.startScale) * easeOut;
      this._v0.set(sc, sc, 1);
      this._m0.compose(r.pos, r.quat, this._v0);
      this.ringMesh.setMatrixAt(i, this._m0);
      this.ringAlphaAttr.setX(i, (1 - p) * (1 - p) * r.baseAlpha);
    }
    if (ringDirty) {
      this.ringMesh.instanceMatrix.needsUpdate = true;
      this.ringAlphaAttr.needsUpdate = true;
    }

    // 5. Volumetric GPU-Billboarded Smoke / Dust / Steam / Blood Mist
    let smokeDirty = false;
    for (let i = 0; i < SMOKE_CAP; i++) {
      const sm = this.smokeSlots[i];
      if (!sm.active) continue;
      smokeDirty = true;
      sm.life -= stepDt;
      if (sm.life <= 0) {
        sm.active = false;
        this.smokeMesh.setMatrixAt(i, ZERO_MAT);
        this.smokeAlphaAttr.setX(i, 0);
        continue;
      }

      const p = 1 - sm.life / sm.maxLife;
      const dragFactor = Math.exp(-sm.drag * stepDt);
      sm.vel.multiplyScalar(dragFactor);
      sm.vel.y += sm.riseAcc * stepDt;
      sm.pos.addScaledVector(sm.vel, stepDt);
      sm.rot += sm.rotSpeed * stepDt;

      const sc = sm.startScale + (sm.endScale - sm.startScale) * Math.sqrt(p);
      // Smooth quick fade-in (0..0.15) then graceful cloud dissipation (0.15..1.0)
      const alphaEnv = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
      this._q0.identity();
      this._v0.set(sc, sc, sc);
      this._m0.compose(sm.pos, this._q0, this._v0);
      this.smokeMesh.setMatrixAt(i, this._m0);
      this.smokeAlphaAttr.setX(i, alphaEnv * alphaEnv * sm.peakAlpha);
      this.smokeRotAttr.setX(i, sm.rot);
    }
    if (smokeDirty) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      this.smokeAlphaAttr.needsUpdate = true;
      this.smokeRotAttr.needsUpdate = true;
    }

    // 6. Spinning Debris & Carapace Shrapnel
    let debrisDirty = false;
    for (let i = 0; i < DEBRIS_CAP; i++) {
      const d = this.debrisSlots[i];
      if (!d.active) continue;
      debrisDirty = true;
      d.life -= stepDt;
      if (d.life <= 0) {
        d.active = false;
        this.debrisMesh.setMatrixAt(i, ZERO_MAT);
        continue;
      }

      const groundY = (getHeightAt ? getHeightAt(d.pos.x, d.pos.z) : 0) + 0.05 * d.scale;
      if (d.pos.y > groundY || d.vel.y > 0) {
        d.vel.y -= 16.0 * stepDt;
        d.pos.addScaledVector(d.vel, stepDt);
        d.rot.x += d.angVel.x * stepDt;
        d.rot.y += d.angVel.y * stepDt;
        d.rot.z += d.angVel.z * stepDt;

        if (d.pos.y <= groundY) {
          d.pos.y = groundY;
          if (d.bounces < 2 && Math.abs(d.vel.y) > 1.2) {
            d.vel.y = -d.vel.y * 0.36;
            d.vel.x *= 0.58;
            d.vel.z *= 0.58;
            d.angVel.multiplyScalar(0.5);
            d.bounces++;
          } else {
            d.vel.set(0, 0, 0);
            d.angVel.set(0, 0, 0);
          }
        }
      }

      const shrink = d.life < 0.35 ? d.life / 0.35 : 1.0;
      this._q0.setFromEuler(d.rot);
      this._v0.setScalar(d.scale * shrink);
      this._m0.compose(d.pos, this._q0, this._v0);
      this.debrisMesh.setMatrixAt(i, this._m0);
    }
    if (debrisDirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }

    // 7. Persistent Ground Fissures & Cooling Molten Heat-Ray Scorch Decals
    let decalDirty = false;
    for (let i = 0; i < DECAL_CAP; i++) {
      const dc = this.decalSlots[i];
      if (!dc.active) continue;
      decalDirty = true;
      dc.life -= stepDt;
      if (dc.life <= 0) {
        dc.active = false;
        this.decalMesh.setMatrixAt(i, ZERO_MAT);
        this.decalAlphaAttr.setX(i, 0);
        this.decalHeatAttr.setX(i, 0);
        continue;
      }

      const age = dc.maxLife - dc.life;
      const heat = dc.coolTime > 0 ? Math.pow(clamp(1 - age / dc.coolTime, 0, 1), 1.35) : 0;
      const fadeOut = dc.life < 2.2 ? dc.life / 2.2 : 1.0;

      if (getHeightAt) {
        dc.pos.y = getHeightAt(dc.pos.x, dc.pos.z) + 0.028;
      }
      this._q0.setFromAxisAngle(UP_VEC, dc.yaw);
      this._v0.set(dc.scaleX, 1, dc.scaleZ);
      this._m0.compose(dc.pos, this._q0, this._v0);
      this.decalMesh.setMatrixAt(i, this._m0);
      this.decalAlphaAttr.setX(i, fadeOut);
      this.decalHeatAttr.setX(i, heat);
    }
    if (decalDirty) {
      this.decalMesh.instanceMatrix.needsUpdate = true;
      this.decalAlphaAttr.needsUpdate = true;
      this.decalHeatAttr.needsUpdate = true;
    }

    // 8. Expanding EMP Energy Domes
    for (let i = 0; i < EMP_DOME_CAP; i++) {
      const d = this.empDomes[i];
      if (!d.active) continue;
      d.life -= stepDt;
      if (d.life <= 0) {
        d.active = false;
        d.mesh.visible = false;
      } else {
        const p = 1 - d.life / d.maxLife;
        const ease = 1 - Math.pow(1 - p, 2.5);
        d.mesh.scale.setScalar(Math.max(0.2, d.radius * ease));
        d.mat.uniforms.uTime.value = this.timeSec;
        d.mat.uniforms.uAlpha.value = (1 - p) * 0.92;
      }
    }

    // 9. Auto-fade any heat-rays whose TriPod stopped calling updateHeatRay (e.g. TriPod died/stunned)
    this.heatRays.forEach((slot) => {
      if (!slot.touchedThisFrame && slot.group.visible) {
        slot.fadeLevel = Math.max(0, slot.fadeLevel - stepDt * 7);
        slot.coreMat.uniforms.uIntensity.value = slot.fadeLevel;
        slot.sheathMat.uniforms.uIntensity.value = slot.fadeLevel;
        slot.laserMat.uniforms.uIntensity.value = slot.fadeLevel;
        slot.flareMat.uniforms.uIntensity.value = slot.fadeLevel;
        if (slot.fadeLevel <= 0.005) {
          slot.group.visible = false;
          slot.hasLastScorch = false;
        }
      }
      slot.touchedThisFrame = false;
    });
  }

  /**
   * Hides and resets all active pooled instances, EMP domes, and heat-rays cleanly between raids.
   */
  clear(): void {
    for (let i = 0; i < MUZZLE_CAP; i++) {
      this.muzzleSlots[i].active = false;
      this.muzzleMesh.setMatrixAt(i, ZERO_MAT);
      this.muzzleAlphaAttr.setX(i, 0);
    }
    this.muzzleMesh.instanceMatrix.needsUpdate = true;
    this.muzzleAlphaAttr.needsUpdate = true;

    for (let i = 0; i < CASING_CAP; i++) {
      this.casingSlots[i].active = false;
      this.casingMesh.setMatrixAt(i, ZERO_MAT);
    }
    this.casingMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < STREAK_CAP; i++) {
      this.streakSlots[i].active = false;
      this.streakMesh.setMatrixAt(i, ZERO_MAT);
      this.streakAlphaAttr.setX(i, 0);
    }
    this.streakMesh.instanceMatrix.needsUpdate = true;
    this.streakAlphaAttr.needsUpdate = true;

    for (let i = 0; i < RING_CAP; i++) {
      this.ringSlots[i].active = false;
      this.ringMesh.setMatrixAt(i, ZERO_MAT);
      this.ringAlphaAttr.setX(i, 0);
    }
    this.ringMesh.instanceMatrix.needsUpdate = true;
    this.ringAlphaAttr.needsUpdate = true;

    for (let i = 0; i < SMOKE_CAP; i++) {
      this.smokeSlots[i].active = false;
      this.smokeMesh.setMatrixAt(i, ZERO_MAT);
      this.smokeAlphaAttr.setX(i, 0);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.smokeAlphaAttr.needsUpdate = true;

    for (let i = 0; i < DEBRIS_CAP; i++) {
      this.debrisSlots[i].active = false;
      this.debrisMesh.setMatrixAt(i, ZERO_MAT);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < DECAL_CAP; i++) {
      this.decalSlots[i].active = false;
      this.decalMesh.setMatrixAt(i, ZERO_MAT);
      this.decalAlphaAttr.setX(i, 0);
      this.decalHeatAttr.setX(i, 0);
    }
    this.decalMesh.instanceMatrix.needsUpdate = true;
    this.decalAlphaAttr.needsUpdate = true;
    this.decalHeatAttr.needsUpdate = true;

    for (let i = 0; i < EMP_DOME_CAP; i++) {
      this.empDomes[i].active = false;
      this.empDomes[i].mesh.visible = false;
    }

    this.heatRays.forEach((slot) => {
      slot.group.visible = false;
      slot.fadeLevel = 0;
      slot.hasLastScorch = false;
      slot.touchedThisFrame = false;
    });
  }

  /**
   * Disposes every geometry, material, texture, and InstancedMesh buffer and removes
   * the VFX root cleanly from the scene (zero GPU texture or buffer leaks).
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.clear();
    this.scene.remove(this.root);
    this.root.clear();

    this.muzzleMesh.dispose();
    this.casingMesh.dispose();
    this.streakMesh.dispose();
    this.ringMesh.dispose();
    this.smokeMesh.dispose();
    this.debrisMesh.dispose();
    this.decalMesh.dispose();

    const disposedTex = new Set<THREE.Texture>();
    const disposeTex = (tex: unknown) => {
      if (tex && (tex as THREE.Texture).isTexture && !disposedTex.has(tex as THREE.Texture)) {
        disposedTex.add(tex as THREE.Texture);
        (tex as THREE.Texture).dispose();
      }
    };

    for (const t of this.ownedTextures) disposeTex(t);
    for (const m of this.ownedMaterials) {
      const std = m as THREE.MeshStandardMaterial;
      disposeTex(std.map);
      disposeTex(std.normalMap);
      disposeTex(std.roughnessMap);
      disposeTex(std.metalnessMap);
      disposeTex(std.emissiveMap);
      disposeTex(std.alphaMap);
      disposeTex(std.aoMap);
      const shader = m as THREE.ShaderMaterial;
      if (shader.isShaderMaterial && shader.uniforms) {
        for (const u of Object.values(shader.uniforms)) {
          if (u && u.value) disposeTex(u.value);
        }
      }
      m.dispose();
    }
    for (const g of this.ownedGeometries) g.dispose();

    this.ownedTextures.length = 0;
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;
    this.empDomes.length = 0;
    this.heatRays.clear();
  }
}

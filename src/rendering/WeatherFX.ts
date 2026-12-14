import * as THREE from 'three';
import { WorldCollider } from '../gameplay/PhysicsHelper';
import { GraphicsPreset } from '../types/game';
import { MapFireSite, MapShelterZone } from './MapBuilder';
import { SceneRenderer } from './SceneRenderer';
import { getSharedWorldUniforms, WorldShaderUniforms } from './WorldShaders';

export interface ActiveFlare {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  grounded: boolean;
  mesh: THREE.Group;
}

interface SplashParticle {
  x: number;
  z: number;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface FireParticle {
  siteIdx: number;
  offsetX: number;
  offsetZ: number;
  phase: number;
  speed: number;
  size: number;
}

interface SmokeParticle {
  siteIdx: number;
  phase: number;
  speed: number;
  driftX: number;
  driftZ: number;
  baseScale: number;
}

interface LegacyEffect {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  ownGeo: boolean;
  life: number;
  maxLife: number;
  endScale: number;
  isTracer?: boolean;
}

const MAX_RAIN_STREAKS = 840;
const MAX_SPLASHES = 88;
const MAX_ASH_EMBERS = 180;
const MAX_FIRE_TONGUES = 144;
const MAX_FIRE_SMOKE = 160;
const EXTRACT_SMOKE_COUNT = 14;
const FLARE_LIGHT_SLOT = 2;
const PRIMARY_FIRE_LIGHT_SLOT = 3;

const RainLineShader = {
  vertexShader: /* glsl */ `
    attribute float aAlpha;
    varying float vAlpha;
    varying float vCamDist;
    void main() {
      vAlpha = aAlpha;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vCamDist = length(wp.xyz - cameraPosition);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uColor;
    uniform float uOpacity;
    uniform float uLightning;
    varying float vAlpha;
    varying float vCamDist;
    void main() {
      float nearFade = smoothstep(1.8, 4.8, vCamDist);
      float farFade = smoothstep(32.0, 12.0, vCamDist);
      float alpha = vAlpha * uOpacity * nearFade * farFade;
      if (alpha < 0.01) discard;
      vec3 col = uColor + vec3(0.32, 0.38, 0.48) * uLightning;
      gl_FragColor = vec4(col, alpha);
    }
  `,
};

const SoftPuffShader = {
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vColor;
    void main() {
      vUv = uv;
      #ifdef USE_INSTANCING_COLOR
        vColor = instanceColor;
      #else
        vColor = vec3(1.0);
      #endif
      vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPos;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uOpacity;
    varying vec2 vUv;
    varying vec3 vColor;
    void main() {
      vec2 d = vUv * 2.0 - 1.0;
      float r2 = dot(d, d);
      if (r2 > 1.0) discard;
      float soft = pow(1.0 - r2, 1.85);
      gl_FragColor = vec4(vColor, soft * uOpacity);
    }
  `,
};

export class WeatherFX {
  private scene: THREE.Scene;
  private sceneRenderer: SceneRenderer | null = null;
  private worldUniforms: WorldShaderUniforms = getSharedWorldUniforms();
  private onThunder?: (pos: THREE.Vector3) => void;

  // 1. Thin soft rain streaks (LineSegments — 1 draw call)
  private rainLines: THREE.LineSegments;
  private rainGeo: THREE.BufferGeometry;
  private rainMat: THREE.ShaderMaterial;
  private rainLinePos: Float32Array;
  private rainOffsets: Float32Array;
  private rainSpeeds: Float32Array;
  private rainLengths: Float32Array;
  private activeRainCount = MAX_RAIN_STREAKS;

  // 2. Instanced animated ground rain-splash rings (1 draw call)
  private splashMesh: THREE.InstancedMesh;
  private splashGeo: THREE.RingGeometry;
  private splashMat: THREE.MeshBasicMaterial;
  private splashes: SplashParticle[] = [];
  private activeSplashCount = MAX_SPLASHES;

  // 3. Drifting glowing ash embers (1 draw call)
  private ashMesh: THREE.InstancedMesh;
  private ashGeo: THREE.OctahedronGeometry;
  private ashMat: THREE.MeshBasicMaterial;
  private ashOffsets: Float32Array;

  // 4. Instanced animated fire tongues + rising dark ash smoke plumes (2 draw calls)
  private fireSites: MapFireSite[] = [];
  private shelterZones: MapShelterZone[] = [];
  private fireMesh: THREE.InstancedMesh;
  private fireGeo: THREE.PlaneGeometry;
  private fireMat: THREE.ShaderMaterial;
  private fireParticles: FireParticle[] = [];

  private smokeMesh: THREE.InstancedMesh;
  private smokeGeo: THREE.PlaneGeometry;
  private smokeMat: THREE.ShaderMaterial;
  private smokeParticles: SmokeParticle[] = [];

  // 5. Instanced extraction beacon smoke (1 draw call, hidden until activated)
  private extractSmokeMesh: THREE.InstancedMesh;
  private extractSmokeGeo: THREE.PlaneGeometry;
  private extractSmokeMat: THREE.ShaderMaterial;
  private extractSmokeOrigin: THREE.Vector3 | null = null;

  // 6. Pooled Flares (reusable shared geometry/materials + SceneRenderer pooled PointLight slot 2)
  readonly activeFlares: ActiveFlare[] = [];
  private flareBodyGeo: THREE.CylinderGeometry;
  private flareBodyMat: THREE.MeshBasicMaterial;
  private flareHaloGeo: THREE.SphereGeometry;
  private flareHaloMat: THREE.MeshBasicMaterial;

  // 7. Elapsed-time lightning & thunder accumulator (ZERO setTimeouts!)
  lightningIntensity = 0;
  private nextLightningTimer = 13.5;
  private lightningRestrikeTimer = -1;
  private pendingThunderTimer = -1;
  private pendingThunderPos = new THREE.Vector3();

  // Primary fire site cached for subtle slot-3 pooled light flicker
  private primaryFirePos: THREE.Vector3 | null = null;
  private primaryFireBaseIntensity = 7.0;

  // Lightweight backwards-compat VFX list (all properly disposed in dispose())
  private legacyFx: LegacyEffect[] = [];
  private compatTracerGeo: THREE.CylinderGeometry;
  private compatRingGeo: THREE.RingGeometry;

  // Reusable zero-GC scratch objects
  private readonly _dummy = new THREE.Object3D();
  private readonly _camPos = new THREE.Vector3();
  private readonly _color = new THREE.Color();
  private readonly _tmpPos = new THREE.Vector3();
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    sceneRendererOrOnThunder?: SceneRenderer | ((pos: THREE.Vector3) => void),
    onThunder?: (pos: THREE.Vector3) => void
  ) {
    this.scene = scene;
    if (sceneRendererOrOnThunder instanceof SceneRenderer) {
      this.sceneRenderer = sceneRendererOrOnThunder;
      this.onThunder = onThunder;
    } else {
      this.sceneRenderer = null;
      this.onThunder = sceneRendererOrOnThunder ?? onThunder;
    }

    // --- 1. Soft feathered LineSegments rain streaks ---
    this.rainLinePos = new Float32Array(MAX_RAIN_STREAKS * 2 * 3);
    const rainAlpha = new Float32Array(MAX_RAIN_STREAKS * 2);
    this.rainOffsets = new Float32Array(MAX_RAIN_STREAKS * 3);
    this.rainSpeeds = new Float32Array(MAX_RAIN_STREAKS);
    this.rainLengths = new Float32Array(MAX_RAIN_STREAKS);

    for (let i = 0; i < MAX_RAIN_STREAKS; i++) {
      this.rainOffsets[i * 3] = (Math.random() - 0.5) * 46;
      this.rainOffsets[i * 3 + 1] = Math.random() * 24;
      this.rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 46;
      this.rainSpeeds[i] = 24 + Math.random() * 11;
      this.rainLengths[i] = 0.85 + Math.random() * 0.55;
      rainAlpha[i * 2] = 0.0; // feathered upper tail
      rainAlpha[i * 2 + 1] = 0.92; // bright leading droplet
    }

    this.rainGeo = new THREE.BufferGeometry();
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainLinePos, 3));
    this.rainGeo.setAttribute('aAlpha', new THREE.BufferAttribute(rainAlpha, 1));
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0x9fb4c8) },
        uOpacity: { value: 0.34 },
        uLightning: { value: 0 },
      },
      vertexShader: RainLineShader.vertexShader,
      fragmentShader: RainLineShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.rainLines = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.scene.add(this.rainLines);

    // --- 2. Instanced animated ground rain-splash rings ---
    this.splashGeo = new THREE.RingGeometry(0.06, 0.14, 12);
    this.splashGeo.rotateX(-Math.PI / 2);
    this.splashMat = new THREE.MeshBasicMaterial({
      color: 0xaec4d8,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.splashMesh = new THREE.InstancedMesh(this.splashGeo, this.splashMat, MAX_SPLASHES);
    this.splashMesh.frustumCulled = false;
    for (let i = 0; i < MAX_SPLASHES; i++) {
      this.splashes.push({
        x: (Math.random() - 0.5) * 34,
        z: (Math.random() - 0.5) * 34,
        age: Math.random() * 0.38,
        maxAge: 0.28 + Math.random() * 0.22,
        maxScale: 0.8 + Math.random() * 1.15,
      });
    }
    this.scene.add(this.splashMesh);

    // --- 3. Drifting glowing ash embers ---
    this.ashGeo = new THREE.OctahedronGeometry(0.032, 0);
    this.ashMat = new THREE.MeshBasicMaterial({
      color: 0xff8a3c,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.ashMesh = new THREE.InstancedMesh(this.ashGeo, this.ashMat, MAX_ASH_EMBERS);
    this.ashMesh.frustumCulled = false;
    this.ashOffsets = new Float32Array(MAX_ASH_EMBERS * 3);
    for (let i = 0; i < MAX_ASH_EMBERS; i++) {
      this.ashOffsets[i * 3] = (Math.random() - 0.5) * 44;
      this.ashOffsets[i * 3 + 1] = Math.random() * 14;
      this.ashOffsets[i * 3 + 2] = (Math.random() - 0.5) * 44;
    }
    this.scene.add(this.ashMesh);

    // --- 4. Instanced animated fire tongues & rising dark ash smoke plumes ---
    this.fireGeo = new THREE.PlaneGeometry(1.0, 1.45);
    this.fireGeo.translate(0, 0.55, 0);
    this.fireMat = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0.88 } },
      vertexShader: SoftPuffShader.vertexShader,
      fragmentShader: SoftPuffShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.fireMesh = new THREE.InstancedMesh(this.fireGeo, this.fireMat, MAX_FIRE_TONGUES);
    this.fireMesh.count = 0;
    this.fireMesh.frustumCulled = false;
    this.scene.add(this.fireMesh);

    this.smokeGeo = new THREE.PlaneGeometry(1.6, 1.6);
    this.smokeMat = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0.36 } },
      vertexShader: SoftPuffShader.vertexShader,
      fragmentShader: SoftPuffShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.smokeMesh = new THREE.InstancedMesh(this.smokeGeo, this.smokeMat, MAX_FIRE_SMOKE);
    this.smokeMesh.count = 0;
    this.smokeMesh.frustumCulled = false;
    this.scene.add(this.smokeMesh);

    // --- 5. Instanced extraction beacon smoke ---
    this.extractSmokeGeo = new THREE.PlaneGeometry(1.8, 1.8);
    this.extractSmokeMat = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0.42 } },
      vertexShader: SoftPuffShader.vertexShader,
      fragmentShader: SoftPuffShader.fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.extractSmokeMesh = new THREE.InstancedMesh(
      this.extractSmokeGeo,
      this.extractSmokeMat,
      EXTRACT_SMOKE_COUNT
    );
    this.extractSmokeMesh.count = 0;
    this.extractSmokeMesh.frustumCulled = false;
    this.scene.add(this.extractSmokeMesh);

    // --- 6. Shared flare assets (ZERO per-flare geometry/material leaks, ZERO PointLight creation!) ---
    this.flareBodyGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.28, 8);
    this.flareBodyMat = new THREE.MeshBasicMaterial({ color: 0xff461a });
    this.flareHaloGeo = new THREE.SphereGeometry(0.18, 8, 6);
    this.flareHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff8238,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Backwards-compat shared geometries
    this.compatTracerGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.0, 5);
    this.compatTracerGeo.rotateX(Math.PI / 2);
    this.compatRingGeo = new THREE.RingGeometry(0.55, 1.0, 24);
    this.compatRingGeo.rotateX(-Math.PI / 2);
  }

  setSceneRenderer(renderer: SceneRenderer): void {
    this.sceneRenderer = renderer;
  }

  /**
   * Registers map fire sites (burning vehicles, burn barrels, volcanic crater vents)
   * and sheltered zones (to suppress rain splashes under solid roofs/overpasses).
   */
  setFireSites(sites: MapFireSite[], shelterZones: MapShelterZone[] = []): void {
    this.fireSites = sites;
    this.shelterZones = shelterZones;
    this.fireParticles = [];
    this.smokeParticles = [];
    this.primaryFirePos = null;

    if (sites.length > 0) {
      const primary = sites.find((s) => s.kind === 'vehicle') ?? sites[0];
      this.primaryFirePos = primary.pos.clone();
      this.primaryFireBaseIntensity = primary.kind === 'crater' ? 11.5 : 7.2;
    }

    for (let s = 0; s < sites.length; s++) {
      const site = sites[s];
      const tongues = site.kind === 'barrel' ? 3 : 5;
      for (let k = 0; k < tongues && this.fireParticles.length < MAX_FIRE_TONGUES; k++) {
        const ang = (k / tongues) * Math.PI * 2;
        const rad = site.kind === 'barrel' ? 0.14 : 0.42 * site.scale;
        this.fireParticles.push({
          siteIdx: s,
          offsetX: Math.cos(ang) * rad,
          offsetZ: Math.sin(ang) * rad,
          phase: Math.random() * Math.PI * 2,
          speed: 5.5 + Math.random() * 4.5,
          size: (0.48 + Math.random() * 0.42) * site.scale,
        });
      }

      const puffs = site.kind === 'barrel' ? 4 : 6;
      for (let k = 0; k < puffs && this.smokeParticles.length < MAX_FIRE_SMOKE; k++) {
        this.smokeParticles.push({
          siteIdx: s,
          phase: (k / puffs) + Math.random() * 0.12,
          speed: 0.22 + Math.random() * 0.14,
          driftX: -0.65 - Math.random() * 0.55,
          driftZ: (Math.random() - 0.5) * 0.55,
          baseScale: (0.65 + Math.random() * 0.45) * site.scale,
        });
      }
    }

    this.fireMesh.count = this.fireParticles.length;
    this.smokeMesh.count = this.smokeParticles.length;

    // Seed warm fire color palette & dark ash smoke palette
    for (let i = 0; i < this.fireParticles.length; i++) {
      const hot = i % 3 === 0;
      this._color.setHex(hot ? 0xffc852 : i % 2 === 0 ? 0xff6b1c : 0xff4210);
      this.fireMesh.setColorAt(i, this._color);
    }
    if (this.fireMesh.instanceColor) this.fireMesh.instanceColor.needsUpdate = true;

    for (let i = 0; i < this.smokeParticles.length; i++) {
      const shade = 0.1 + (i % 4) * 0.03;
      this._color.setRGB(shade, shade * 0.98, shade * 1.02);
      this.smokeMesh.setColorAt(i, this._color);
    }
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
  }

  setGraphicsPreset(preset: GraphicsPreset): void {
    this.activeRainCount =
      preset === 'ultra' ? MAX_RAIN_STREAKS : preset === 'balanced' ? 540 : 280;
    this.rainGeo.setDrawRange(0, this.activeRainCount * 2);

    this.activeSplashCount =
      preset === 'ultra' ? MAX_SPLASHES : preset === 'balanced' ? 56 : 24;
    this.splashMesh.count = this.activeSplashCount;

    this.ashMesh.count = preset === 'performance' ? 85 : MAX_ASH_EMBERS;
  }

  /**
   * Triggers a manual storm lightning flash + delayed thunder via elapsed-time accumulator.
   */
  triggerLightning(playerPos: THREE.Vector3): void {
    this.lightningIntensity = 1.0;
    this.lightningRestrikeTimer = 0.14;
    this.pendingThunderTimer = 0.52 + Math.random() * 0.35;
    this.pendingThunderPos.set(
      playerPos.x + (Math.random() - 0.5) * 65,
      24,
      playerPos.z - 45 + (Math.random() - 0.5) * 35
    );
  }

  spawnFlare(origin: THREE.Vector3, dir: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(origin);
    const body = new THREE.Mesh(this.flareBodyGeo, this.flareBodyMat);
    const halo = new THREE.Mesh(this.flareHaloGeo, this.flareHaloMat);
    halo.position.y = 0.14;
    group.add(body);
    group.add(halo);
    this.scene.add(group);

    const vel = dir.clone().normalize().multiplyScalar(15.5);
    vel.y = Math.max(4.5, vel.y * 10 + 5.5);

    this.activeFlares.push({
      pos: group.position,
      vel,
      life: 13.5,
      maxLife: 13.5,
      grounded: false,
      mesh: group,
    });
  }

  spawnExtractionBeaconSmoke(pos: THREE.Vector3): void {
    this.extractSmokeOrigin = pos.clone();
    this.extractSmokeMesh.count = EXTRACT_SMOKE_COUNT;
    for (let i = 0; i < EXTRACT_SMOKE_COUNT; i++) {
      const f = i / EXTRACT_SMOKE_COUNT;
      if (f < 0.35) {
        this._color.setHex(0x2ef082);
      } else {
        const g = 0.52 - f * 0.25;
        this._color.setRGB(g * 0.85, g * 1.06, g * 0.92);
      }
      this.extractSmokeMesh.setColorAt(i, this._color);
    }
    if (this.extractSmokeMesh.instanceColor) {
      this.extractSmokeMesh.instanceColor.needsUpdate = true;
    }
  }

  clearExtractionSmoke(): void {
    this.extractSmokeOrigin = null;
    this.extractSmokeMesh.count = 0;
  }

  // --- Backwards-compat helpers (all true-3D positioned & cleanly disposed) ---
  spawnTracer(start: THREE.Vector3, end: THREE.Vector3, isRail = false): void {
    const dist = start.distanceTo(end);
    if (dist < 0.2) return;
    const mat = new THREE.MeshBasicMaterial({
      color: isRail ? 0x6ce8ff : 0xffd27a,
      transparent: true,
      opacity: isRail ? 0.96 : 0.9,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.compatTracerGeo, mat);
    mesh.position.copy(start).lerp(end, 0.5);
    mesh.lookAt(end);
    mesh.scale.set(isRail ? 2.2 : 1.0, isRail ? 2.2 : 1.0, dist);
    this.scene.add(mesh);
    this.legacyFx.push({
      mesh,
      mat,
      ownGeo: false,
      life: isRail ? 0.22 : 0.1,
      maxLife: isRail ? 0.22 : 0.1,
      endScale: 1,
      isTracer: true,
    });
  }

  spawnShockRing(pos: THREE.Vector3, color = 0x9aa2a8, endScale = 6.5, maxLife = 0.55): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.compatRingGeo, mat);
    // True 3D Y positioning (fixes v1 hardcoded y=0.08 bug!)
    mesh.position.set(pos.x, pos.y + 0.06, pos.z);
    this.scene.add(mesh);
    this.legacyFx.push({
      mesh,
      mat,
      ownGeo: false,
      life: maxLife,
      maxLife,
      endScale,
    });
  }

  spawnImpactSparks(pos: THREE.Vector3, isMetal: boolean): void {
    this.spawnShockRing(pos, isMetal ? 0xffae42 : 0x9b1a14, isMetal ? 0.75 : 0.5, 0.18);
  }

  spawnEmpBlast(pos: THREE.Vector3): void {
    const geo = new THREE.SphereGeometry(1, 16, 12);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x52dcff,
      transparent: true,
      opacity: 0.65,
      wireframe: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.legacyFx.push({
      mesh,
      mat,
      ownGeo: true,
      life: 0.55,
      maxLife: 0.55,
      endScale: 16,
    });
    this.spawnShockRing(pos, 0x52dcff, 16, 0.7);
    this.sceneRenderer?.pulseLight(pos, 0x4ae0ff, 14.0, 32, 0.45);
  }

  private isInsideShelter(x: number, z: number): boolean {
    for (let i = 0; i < this.shelterZones.length; i++) {
      const s = this.shelterZones[i];
      if (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) {
        return true;
      }
    }
    return false;
  }

  update(
    dt: number,
    timeSec: number,
    playerPos: THREE.Vector3,
    getHeightAt?: (x: number, z: number) => number,
    colliders?: WorldCollider[],
    cameraPos?: THREE.Vector3
  ): void {
    if (this.disposed) return;

    const sampleY = getHeightAt ?? (() => 0);
    if (cameraPos) {
      this._camPos.copy(cameraPos);
    } else if (this.sceneRenderer) {
      this._camPos.copy(this.sceneRenderer.camera.position);
    } else {
      this._camPos.set(playerPos.x, playerPos.y + 3, playerPos.z + 5);
    }

    // --- 1. Update thin wind-slanted rain streaks anchored to playerPos ---
    const rc = this.activeRainCount;
    const baseY = playerPos.y - 1.5;
    for (let i = 0; i < rc; i++) {
      let rx = this.rainOffsets[i * 3];
      let ry = this.rainOffsets[i * 3 + 1];
      let rz = this.rainOffsets[i * 3 + 2];

      ry -= this.rainSpeeds[i] * dt;
      rx -= 3.6 * dt;

      if (rx < -23) rx += 46;
      if (ry < 0) {
        ry = 20 + Math.random() * 5;
        rx = (Math.random() - 0.5) * 46;
        rz = (Math.random() - 0.5) * 46;
      }

      this.rainOffsets[i * 3] = rx;
      this.rainOffsets[i * 3 + 1] = ry;
      this.rainOffsets[i * 3 + 2] = rz;

      const wx = playerPos.x + rx;
      const wy = baseY + ry;
      const wz = playerPos.z + rz;
      const len = this.rainLengths[i];

      const vIdx = i * 6;
      // Top tail vertex (alpha = 0)
      this.rainLinePos[vIdx] = wx + len * 0.14;
      this.rainLinePos[vIdx + 1] = wy + len;
      this.rainLinePos[vIdx + 2] = wz;
      // Leading rain droplet vertex (alpha = 0.92)
      this.rainLinePos[vIdx + 3] = wx;
      this.rainLinePos[vIdx + 4] = wy;
      this.rainLinePos[vIdx + 5] = wz;
    }
    const rainPosAttr = this.rainGeo.attributes.position as THREE.BufferAttribute;
    rainPosAttr.needsUpdate = true;

    // --- 2. Update instanced ground rain-splash rings ---
    const sc = this.activeSplashCount;
    for (let i = 0; i < sc; i++) {
      const sp = this.splashes[i];
      sp.age += dt;
      const outOfRange =
        Math.abs(sp.x - playerPos.x) > 22 || Math.abs(sp.z - playerPos.z) > 22;
      if (sp.age >= sp.maxAge || outOfRange) {
        sp.age = outOfRange ? Math.random() * sp.maxAge * 0.6 : 0;
        sp.maxAge = 0.24 + Math.random() * 0.2;
        sp.x = playerPos.x + (Math.random() - 0.5) * 32;
        sp.z = playerPos.z + (Math.random() - 0.5) * 32;
        sp.maxScale = 0.75 + Math.random() * 1.15;
      }

      if (this.isInsideShelter(sp.x, sp.z)) {
        this._dummy.scale.setScalar(0);
      } else {
        const p = sp.age / sp.maxAge;
        const gy = sampleY(sp.x, sp.z);
        const s = (0.25 + p * sp.maxScale) * (1 - p * 0.35);
        this._dummy.position.set(sp.x, gy + 0.035, sp.z);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(s, 1, s);
      }
      this._dummy.updateMatrix();
      this.splashMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.splashMesh.instanceMatrix.needsUpdate = true;

    // --- 3. Update drifting glowing ash embers ---
    const ac = this.ashMesh.count;
    for (let i = 0; i < ac; i++) {
      let ax = this.ashOffsets[i * 3] + Math.sin(timeSec * 0.85 + i) * 1.15 * dt;
      let ay = this.ashOffsets[i * 3 + 1] + (0.6 + (i % 5) * 0.14) * dt;
      let az = this.ashOffsets[i * 3 + 2] + Math.cos(timeSec * 0.72 + i) * 0.9 * dt;
      if (ax > 22) ax -= 44;
      else if (ax < -22) ax += 44;
      if (az > 22) az -= 44;
      else if (az < -22) az += 44;
      if (ay > 14) {
        ay = 0.15;
        ax = (Math.random() - 0.5) * 44;
        az = (Math.random() - 0.5) * 44;
      }
      this.ashOffsets[i * 3] = ax;
      this.ashOffsets[i * 3 + 1] = ay;
      this.ashOffsets[i * 3 + 2] = az;

      this._dummy.position.set(playerPos.x + ax, playerPos.y + ay, playerPos.z + az);
      this._dummy.rotation.set(timeSec + i, timeSec * 0.7 + i, 0);
      this._dummy.scale.setScalar(0.75 + 0.35 * Math.sin(timeSec * 4 + i));
      this._dummy.updateMatrix();
      this.ashMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.ashMesh.instanceMatrix.needsUpdate = true;

    // --- 4. Update instanced fire tongues & rising dark ash smoke plumes (2 draw calls total) ---
    const fireMaxDistSq = 320 * 320;
    if (this.fireParticles.length > 0) {
      for (let i = 0; i < this.fireParticles.length; i++) {
        const fp = this.fireParticles[i];
        const site = this.fireSites[fp.siteIdx];
        const ddx = site.pos.x - playerPos.x;
        const ddz = site.pos.z - playerPos.z;
        if (ddx * ddx + ddz * ddz > fireMaxDistSq) {
          this._dummy.position.copy(site.pos);
          this._dummy.scale.setScalar(0);
          this._dummy.updateMatrix();
          this.fireMesh.setMatrixAt(i, this._dummy.matrix);
          continue;
        }
        const wave = Math.sin(timeSec * fp.speed + fp.phase);
        const wave2 = Math.cos(timeSec * (fp.speed * 1.43) + fp.phase * 1.7);
        const fx = site.pos.x + fp.offsetX + wave * 0.08;
        const fy = site.pos.y + Math.max(0, wave2) * 0.14;
        const fz = site.pos.z + fp.offsetZ + wave2 * 0.08;

        this._dummy.position.set(fx, fy, fz);
        const yaw = Math.atan2(this._camPos.x - fx, this._camPos.z - fz);
        this._dummy.rotation.set(0, yaw, wave * 0.14);
        const sx = fp.size * (0.82 + 0.26 * wave);
        const sy = fp.size * (0.9 + 0.45 * (0.5 + 0.5 * wave2));
        this._dummy.scale.set(sx, sy, 1);
        this._dummy.updateMatrix();
        this.fireMesh.setMatrixAt(i, this._dummy.matrix);
      }
      this.fireMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.smokeParticles.length > 0) {
      for (let i = 0; i < this.smokeParticles.length; i++) {
        const sp = this.smokeParticles[i];
        const site = this.fireSites[sp.siteIdx];
        const ddx = site.pos.x - playerPos.x;
        const ddz = site.pos.z - playerPos.z;
        if (ddx * ddx + ddz * ddz > fireMaxDistSq) {
          this._dummy.position.copy(site.pos);
          this._dummy.scale.setScalar(0);
          this._dummy.updateMatrix();
          this.smokeMesh.setMatrixAt(i, this._dummy.matrix);
          continue;
        }
        const cyc = (timeSec * sp.speed + sp.phase) % 1.0;
        const rise = cyc * (6.5 * site.scale);
        const sx = site.pos.x + sp.driftX * cyc * 3.0 + Math.sin(timeSec + i) * 0.35 * cyc;
        const sy = site.pos.y + 0.65 + rise;
        const sz = site.pos.z + sp.driftZ * cyc * 3.0 + Math.cos(timeSec * 0.8 + i) * 0.35 * cyc;

        this._dummy.position.set(sx, sy, sz);
        const yaw = Math.atan2(this._camPos.x - sx, this._camPos.z - sz);
        this._dummy.rotation.set(0, yaw, cyc * 1.8);
        // Grow smoothly as plume rises, then shrink gently at crest
        const envelope = Math.sin(cyc * Math.PI);
        const scale = sp.baseScale * (0.55 + cyc * 2.1) * Math.max(0.01, envelope);
        this._dummy.scale.set(scale, scale, 1);
        this._dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, this._dummy.matrix);
      }
      this.smokeMesh.instanceMatrix.needsUpdate = true;
    }

    // Track nearest fire site across 480m world on pre-allocated pooled light slot 3 (ZERO new PointLights!)
    if (this.sceneRenderer && this.fireSites.length > 0) {
      let bestSite = this.fireSites[0];
      let bestDistSq = Infinity;
      for (let i = 0; i < this.fireSites.length; i++) {
        const s = this.fireSites[i];
        const dx = s.pos.x - playerPos.x;
        const dz = s.pos.z - playerPos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestSite = s;
        }
      }
      if (!this.primaryFirePos) this.primaryFirePos = bestSite.pos.clone();
      else this.primaryFirePos.copy(bestSite.pos);
      this.primaryFireBaseIntensity =
        bestSite.kind === 'crater' ? 11.5 : bestSite.kind === 'vehicle' ? 7.4 : 5.4;

      const flicker =
        this.primaryFireBaseIntensity +
        Math.sin(timeSec * 13.5) * 0.95 +
        Math.cos(timeSec * 22.7) * 0.55;
      this.sceneRenderer.setPooledLight(
        PRIMARY_FIRE_LIGHT_SLOT,
        this.primaryFirePos,
        0xff621a,
        Math.max(2.0, flicker),
        bestSite.kind === 'crater' ? 32 : 26
      );
    }

    // --- 5. Extraction beacon rising smoke column ---
    if (this.extractSmokeOrigin) {
      const orig = this.extractSmokeOrigin;
      for (let i = 0; i < EXTRACT_SMOKE_COUNT; i++) {
        const cyc = (timeSec * 0.24 + i / EXTRACT_SMOKE_COUNT) % 1.0;
        const sx = orig.x - cyc * 2.8 + Math.sin(timeSec * 1.5 + i) * (0.25 + cyc * 0.6);
        const sy = orig.y + 0.6 + cyc * 14.5;
        const sz = orig.z + Math.cos(timeSec * 1.3 + i) * (0.25 + cyc * 0.6);

        this._dummy.position.set(sx, sy, sz);
        const yaw = Math.atan2(this._camPos.x - sx, this._camPos.z - sz);
        this._dummy.rotation.set(0, yaw, cyc * 2.2);
        const env = Math.sin(cyc * Math.PI);
        const scale = (0.75 + cyc * 2.4) * Math.max(0.01, env);
        this._dummy.scale.set(scale, scale, 1);
        this._dummy.updateMatrix();
        this.extractSmokeMesh.setMatrixAt(i, this._dummy.matrix);
      }
      this.extractSmokeMesh.instanceMatrix.needsUpdate = true;
    }

    // --- 6. Sheet Lightning Flash + Elapsed-Time Thunder Accumulator (ZERO setTimeouts!) ---
    this.nextLightningTimer -= dt;
    if (this.nextLightningTimer <= 0) {
      this.triggerLightning(playerPos);
      this.nextLightningTimer = 14 + Math.random() * 19;
    }

    if (this.lightningRestrikeTimer > 0) {
      this.lightningRestrikeTimer -= dt;
      if (this.lightningRestrikeTimer <= 0) {
        this.lightningIntensity = Math.max(this.lightningIntensity, 0.72);
        this.lightningRestrikeTimer = -1;
      }
    }

    if (this.pendingThunderTimer > 0) {
      this.pendingThunderTimer -= dt;
      if (this.pendingThunderTimer <= 0) {
        this.pendingThunderTimer = -1;
        this.onThunder?.(this.pendingThunderPos.clone());
      }
    }

    this.lightningIntensity = Math.max(0, this.lightningIntensity - dt * 3.6);
    this.rainMat.uniforms.uLightning.value = this.lightningIntensity;
    this.worldUniforms.uLightningFlash.value = this.lightningIntensity;

    // --- 7. Pooled Flares with terrain & collider bounce physics (using SceneRenderer slot 2!) ---
    for (let i = this.activeFlares.length - 1; i >= 0; i--) {
      const f = this.activeFlares[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.scene.remove(f.mesh);
        this.activeFlares.splice(i, 1);
        continue;
      }

      if (!f.grounded) {
        f.vel.y -= 18.5 * dt;
        const prevX = f.pos.x;
        const prevZ = f.pos.z;
        f.pos.addScaledVector(f.vel, dt);

        // Bounce horizontally off solid walls / cover colliders so flares never pass through buildings
        if (colliders) {
          const r = 0.22;
          for (let cIdx = 0; cIdx < colliders.length; cIdx++) {
            const c = colliders[cIdx];
            const cMinY = c.minY ?? 0;
            const cMaxY = c.maxY ?? c.height;
            if (f.pos.y + 0.15 < cMinY || f.pos.y - 0.15 > cMaxY) continue;
            if (
              f.pos.x + r > c.minX &&
              f.pos.x - r < c.maxX &&
              f.pos.z + r > c.minZ &&
              f.pos.z - r < c.maxZ
            ) {
              const hitX = prevX + r <= c.minX || prevX - r >= c.maxX;
              if (hitX) {
                f.pos.x = prevX;
                f.vel.x *= -0.45;
              } else {
                f.pos.z = prevZ;
                f.vel.z *= -0.45;
              }
              f.vel.multiplyScalar(0.8);
              break;
            }
          }
        }

        const groundY = sampleY(f.pos.x, f.pos.z) + 0.14;
        if (f.pos.y <= groundY) {
          f.pos.y = groundY;
          if (Math.abs(f.vel.y) > 2.4) {
            f.vel.y = -f.vel.y * 0.36;
            f.vel.x *= 0.62;
            f.vel.z *= 0.62;
          } else {
            f.vel.y = 0;
            f.vel.x *= Math.max(0, 1 - dt * 5.5);
            f.vel.z *= Math.max(0, 1 - dt * 5.5);
            if (Math.hypot(f.vel.x, f.vel.z) < 0.25) {
              f.vel.set(0, 0, 0);
              f.grounded = true;
            }
          }
        }
        f.mesh.rotation.x += dt * 7.5;
        f.mesh.rotation.z += dt * 4.2;
      } else {
        f.pos.y = sampleY(f.pos.x, f.pos.z) + 0.14;
      }

      // Pulse flare halo
      const halo = f.mesh.children[1];
      if (halo) {
        const pulse = 0.85 + Math.sin(timeSec * 28 + i) * 0.3;
        halo.scale.setScalar(pulse * Math.min(1, f.life * 0.6));
      }
    }

    if (this.sceneRenderer) {
      if (this.activeFlares.length > 0) {
        const f0 = this.activeFlares[0];
        const fade = Math.min(1, f0.life * 0.5);
        this._tmpPos.set(f0.pos.x, f0.pos.y + 0.45, f0.pos.z);
        this.sceneRenderer.setPooledLight(
          FLARE_LIGHT_SLOT,
          this._tmpPos,
          0xff3e16,
          (8.5 + Math.sin(timeSec * 26) * 2.4) * fade,
          24
        );
      } else {
        this.sceneRenderer.clearPooledLight(FLARE_LIGHT_SLOT);
      }
    }

    // --- 8. Update legacy backwards-compat VFX ---
    for (let i = this.legacyFx.length - 1; i >= 0; i--) {
      const fx = this.legacyFx[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        this.scene.remove(fx.mesh);
        if (fx.ownGeo) fx.mesh.geometry.dispose();
        fx.mat.dispose();
        this.legacyFx.splice(i, 1);
      } else {
        const p = 1 - fx.life / fx.maxLife;
        if (fx.isTracer) {
          fx.mat.opacity = 1 - p;
        } else {
          const s = 0.4 + p * fx.endScale;
          fx.mesh.scale.setScalar(s);
          fx.mat.opacity = (1 - p) * 0.68;
        }
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    // Cancel pending thunder & reset lightning uniform
    this.pendingThunderTimer = -1;
    this.lightningRestrikeTimer = -1;
    this.lightningIntensity = 0;
    this.worldUniforms.uLightningFlash.value = 0;

    // Clear pooled flare light slot (never added any PointLight to scene!)
    this.sceneRenderer?.clearPooledLight(FLARE_LIGHT_SLOT);

    this.scene.remove(this.rainLines);
    this.rainGeo.dispose();
    this.rainMat.dispose();

    this.scene.remove(this.splashMesh);
    this.splashGeo.dispose();
    this.splashMat.dispose();
    this.splashMesh.dispose();

    this.scene.remove(this.ashMesh);
    this.ashGeo.dispose();
    this.ashMat.dispose();
    this.ashMesh.dispose();

    this.scene.remove(this.fireMesh);
    this.fireGeo.dispose();
    this.fireMat.dispose();
    this.fireMesh.dispose();

    this.scene.remove(this.smokeMesh);
    this.smokeGeo.dispose();
    this.smokeMat.dispose();
    this.smokeMesh.dispose();

    this.scene.remove(this.extractSmokeMesh);
    this.extractSmokeGeo.dispose();
    this.extractSmokeMat.dispose();
    this.extractSmokeMesh.dispose();

    for (const f of this.activeFlares) {
      this.scene.remove(f.mesh);
    }
    this.activeFlares.length = 0;
    this.flareBodyGeo.dispose();
    this.flareBodyMat.dispose();
    this.flareHaloGeo.dispose();
    this.flareHaloMat.dispose();

    for (const fx of this.legacyFx) {
      this.scene.remove(fx.mesh);
      if (fx.ownGeo) fx.mesh.geometry.dispose();
      fx.mat.dispose();
    }
    this.legacyFx.length = 0;
    this.compatTracerGeo.dispose();
    this.compatRingGeo.dispose();

    this.fireSites = [];
    this.shelterZones = [];
    this.fireParticles = [];
    this.smokeParticles = [];
    this.extractSmokeOrigin = null;
  }
}

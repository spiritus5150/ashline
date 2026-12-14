import * as THREE from 'three';
import {
  assetLoader,
  disposeMaterialAndOwnedTextures,
  ModelKey,
  PbrMaterialName,
} from '../core/AssetLoader';
import { rebuildColliderGrid, WorldCollider } from '../gameplay/PhysicsHelper';
import {
  ChapterDef,
  ItemStack,
  MapBuildingDef,
  MapLayoutData,
  MapRoadDef,
  MapWaterZoneDef,
  MapZoneLabelDef,
  PatrolGraphNode,
  PoiCategory,
} from '../types/game';
import { SceneRenderer } from './SceneRenderer';
import { applyHeightFog, applyInstancedEmissiveHeightFog } from './WorldShaders';

export type { WorldCollider } from '../gameplay/PhysicsHelper';

export interface MapLootCrate {
  id: string;
  name: string;
  pos: THREE.Vector3;
  items: ItemStack[];
  opened: boolean;
  searched?: boolean;
  isObjective: boolean;
  rarity?: 'common' | 'military' | 'medical' | 'objective';
  logId?: string;
  mesh: THREE.Group;
  lidMesh?: THREE.Object3D | null;
  ledMat?: THREE.MeshStandardMaterial;
}

export type LootContainer = MapLootCrate;

export interface MapTerminal {
  id: string;
  name: string;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  screenMat?: THREE.MeshStandardMaterial;
  ledMat?: THREE.MeshStandardMaterial;
  hacked: boolean;
  hackDuration: number;
  unlocksVaultId?: string;
  revealsMap: boolean;
}

export interface MapVault {
  id: string;
  name: string;
  pos: THREE.Vector3;
  items: ItemStack[];
  locked: boolean;
  opened: boolean;
  breachDuration: number;
  requiresKeycard: boolean;
  linkedTerminalId?: string;
  logId?: string;
  mesh: THREE.Group;
  lidMesh: THREE.Object3D | null;
  ledMat?: THREE.MeshStandardMaterial;
}

export interface MapStoryLogNode {
  id: string;
  logId: string;
  name: string;
  pos: THREE.Vector3;
  collected: boolean;
  mesh: THREE.Group;
  ledMat?: THREE.MeshStandardMaterial;
}

export interface MapExtractPoint {
  id: string;
  name: string;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  valveMesh: THREE.Object3D | null;
  beaconPos: THREE.Vector3;
  pooledLightSlot?: number;
  isConduit: boolean;
  active: boolean;
  timer: number;
}

export type ExtractPoint = MapExtractPoint;

export interface MapFireSite {
  pos: THREE.Vector3;
  scale: number;
  kind: 'vehicle' | 'barrel' | 'crater';
}

export interface MapShelterZone {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  ceilingY: number;
  center: THREE.Vector3;
}

export interface MapRivalSpawn {
  pos: THREE.Vector3;
  faction: 'ash_runner' | 'iron_choir';
}

export interface DistressCacheSpot {
  pos: THREE.Vector3;
  poiId: string;
  poiName: string;
}

export interface BuiltMap {
  root: THREE.Group;
  size: number;
  colliders: WorldCollider[];
  getHeightAt: (x: number, z: number) => number;
  mapLayout: MapLayoutData;
  crates: MapLootCrate[];
  terminals: MapTerminal[];
  vaults: MapVault[];
  storyLogNodes: MapStoryLogNode[];
  extractPoints: MapExtractPoint[];
  fireSites: MapFireSite[];
  shelterZones: MapShelterZone[];
  playerSpawn: THREE.Vector3;
  harvesterSpawns: THREE.Vector3[][];
  stalkerSpawns: THREE.Vector3[];
  rivalSpawns: MapRivalSpawn[];
  supplyDropLandingZones: THREE.Vector3[];
  objectivePos: THREE.Vector3;
  patrolGraph: PatrolGraphNode[];
  distressCacheSpots: DistressCacheSpot[];
  dispose: () => void;
}

interface WalkableRamp {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  z0: number;
  z1: number;
  y0: number;
  y1: number;
}

interface BatchEntry {
  matrix: THREE.Matrix4;
  tint?: THREE.Color;
}

interface OccupiedCircle {
  x: number;
  z: number;
  r: number;
}

interface InstancedLootProxy {
  rootGroup: THREE.Group;
  lidProxy: THREE.Object3D;
  ledProxyMat: THREE.MeshStandardMaterial;
  lastRotX: number;
  lastEmissiveHex: number;
  lastEmissiveIntensity: number;
}

interface InstancedTerminalProxy {
  rootGroup: THREE.Group;
  screenProxyMat: THREE.MeshStandardMaterial;
  ledProxyMat: THREE.MeshStandardMaterial;
  lastScreenHex: number;
  lastScreenIntensity: number;
  lastLedHex: number;
  lastLedIntensity: number;
}

interface InstancedExtractValveProxy {
  rootGroup: THREE.Group;
  valveProxy: THREE.Object3D;
  lastRotY: number;
}

interface InstancedLogOrbProxy {
  rootGroup: THREE.Group;
  ledProxyMat: THREE.MeshStandardMaterial;
  lastEmissiveHex: number;
  lastEmissiveIntensity: number;
}

function makeRng(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function addWhiteVertexColors(geo: THREE.BufferGeometry): void {
  if (geo.attributes.color) return;
  const pos = geo.attributes.position;
  if (!pos) return;
  const cols = new Float32Array(pos.count * 3);
  cols.fill(1.0);
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
}

function localToWorld(
  ox: number,
  oz: number,
  rotY: number,
  lx: number,
  lz: number
): [number, number] {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return [ox + lx * c + lz * s, oz - lx * s + lz * c];
}

/**
 * Deterministic 128x128 sculpted terrain heightfield with bilinear interpolation
 * and optional walkable ramp overlays for 320m-480m open-world chapters.
 */
class TerrainHeightfield {
  readonly segs = 128;
  readonly extent: number;
  readonly heights: Float32Array;
  readonly ramps: WalkableRamp[] = [];

  constructor(extent: number, heightFn: (x: number, z: number) => number) {
    this.extent = extent;
    const n = this.segs + 1;
    this.heights = new Float32Array(n * n);
    for (let iz = 0; iz < n; iz++) {
      const fz = iz / this.segs;
      const wz = -extent + fz * extent * 2;
      for (let ix = 0; ix < n; ix++) {
        const fx = ix / this.segs;
        const wx = -extent + fx * extent * 2;
        this.heights[iz * n + ix] = heightFn(wx, wz);
      }
    }
  }

  addRamp(ramp: WalkableRamp): void {
    this.ramps.push(ramp);
  }

  sampleTerrainOnly(x: number, z: number): number {
    const n = this.segs + 1;
    const u = clamp(((x + this.extent) / (this.extent * 2)) * this.segs, 0, this.segs);
    const v = clamp(((z + this.extent) / (this.extent * 2)) * this.segs, 0, this.segs);
    const ix0 = Math.min(this.segs - 1, Math.floor(u));
    const iz0 = Math.min(this.segs - 1, Math.floor(v));
    const tx = u - ix0;
    const tz = v - iz0;

    const h00 = this.heights[iz0 * n + ix0];
    const h10 = this.heights[iz0 * n + (ix0 + 1)];
    const h01 = this.heights[(iz0 + 1) * n + ix0];
    const h11 = this.heights[(iz0 + 1) * n + (ix0 + 1)];

    const hx0 = h00 + (h10 - h00) * tx;
    const hx1 = h01 + (h11 - h01) * tx;
    return hx0 + (hx1 - hx0) * tz;
  }

  getHeightAt = (x: number, z: number): number => {
    let h = this.sampleTerrainOnly(x, z);
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
        const t = clamp((z - r.z0) / (r.z1 - r.z0), 0, 1);
        const rh = r.y0 + (r.y1 - r.y0) * t;
        if (rh > h) h = rh;
      }
    }
    return h;
  };

  buildMesh(
    material: THREE.MeshStandardMaterial,
    uvScale: number,
    colorFn: (x: number, z: number, y: number, out: THREE.Color) => void
  ): { mesh: THREE.Mesh; geometry: THREE.BufferGeometry } {
    const n = this.segs + 1;
    const vertCount = n * n;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);
    const col = new THREE.Color();

    for (let iz = 0; iz < n; iz++) {
      const fz = iz / this.segs;
      const wz = -this.extent + fz * this.extent * 2;
      for (let ix = 0; ix < n; ix++) {
        const fx = ix / this.segs;
        const wx = -this.extent + fx * this.extent * 2;
        const idx = iz * n + ix;
        const wy = this.heights[idx];

        positions[idx * 3] = wx;
        positions[idx * 3 + 1] = wy;
        positions[idx * 3 + 2] = wz;

        uvs[idx * 2] = wx * uvScale;
        uvs[idx * 2 + 1] = wz * uvScale;

        colorFn(wx, wz, wy, col);
        colors[idx * 3] = col.r;
        colors[idx * 3 + 1] = col.g;
        colors[idx * 3 + 2] = col.b;
      }
    }

    const indices = new Uint32Array(this.segs * this.segs * 6);
    let ptr = 0;
    for (let iz = 0; iz < this.segs; iz++) {
      for (let ix = 0; ix < this.segs; ix++) {
        const a = iz * n + ix;
        const b = a + 1;
        const c = (iz + 1) * n + ix;
        const d = c + 1;
        // Counter-clockwise upward-facing triangles (+Y normal)
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeVertexNormals();

    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    return { mesh, geometry };
  }
}

function mergeTransformedGeometries(
  parts: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; tint?: THREE.Color }[]
): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;

  for (let p = 0; p < parts.length; p++) {
    const g = parts[p].geometry;
    const pos = g.attributes.position;
    if (!pos) continue;
    totalVerts += pos.count;
    totalIndices += g.index ? g.index.count : pos.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIndices);

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  let vOffset = 0;
  let iOffset = 0;

  for (let p = 0; p < parts.length; p++) {
    const { geometry: g, matrix, tint } = parts[p];
    const pos = g.attributes.position;
    if (!pos) continue;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    const col = g.attributes.color;
    const count = pos.count;
    const tr = tint ? tint.r : 1;
    const tg = tint ? tint.g : 1;
    const tb = tint ? tint.b : 1;

    normalMat.getNormalMatrix(matrix);

    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      const o3 = (vOffset + i) * 3;
      positions[o3] = v.x;
      positions[o3 + 1] = v.y;
      positions[o3 + 2] = v.z;

      if (norm) {
        n.fromBufferAttribute(norm, i).applyMatrix3(normalMat).normalize();
        normals[o3] = n.x;
        normals[o3 + 1] = n.y;
        normals[o3 + 2] = n.z;
      } else {
        normals[o3 + 1] = 1;
      }

      const o2 = (vOffset + i) * 2;
      if (uv) {
        uvs[o2] = uv.getX(i);
        uvs[o2 + 1] = uv.getY(i);
      }

      if (col) {
        colors[o3] = col.getX(i) * tr;
        colors[o3 + 1] = col.getY(i) * tg;
        colors[o3 + 2] = col.getZ(i) * tb;
      } else {
        colors[o3] = tr;
        colors[o3 + 1] = tg;
        colors[o3 + 2] = tb;
      }
    }

    if (g.index) {
      const idxArr = g.index.array;
      for (let i = 0; i < idxArr.length; i++) {
        indices[iOffset++] = idxArr[i] + vOffset;
      }
    } else {
      for (let i = 0; i < count; i++) {
        indices[iOffset++] = vOffset + i;
      }
    }

    vOffset += count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Merges ALL static architecture, props, fences, road sign gantries, tinted vehicles/containers
 * (via baked linear vertex-color tinting) & interactive prop bodies by shared PBR material
 * (1 draw call per unique shared material across the entire 320m-480m city!).
 */
class InstancedPropBatcher {
  private buckets = new Map<ModelKey, BatchEntry[]>();
  private extraStaticParts = new Map<
    THREE.Material,
    { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; tint?: THREE.Color }[]
  >();
  readonly createdMeshes: THREE.InstancedMesh[] = [];
  readonly createdGeometries: THREE.BufferGeometry[] = [];

  add(
    key: ModelKey,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    scale: number | [number, number, number] = 1,
    tintHex?: number,
    rotX = 0,
    rotZ = 0
  ): void {
    const pos = new THREE.Vector3(x, y, z);
    const euler = new THREE.Euler(rotX, rotY, rotZ, 'YXZ');
    const quat = new THREE.Quaternion().setFromEuler(euler);
    const scl = Array.isArray(scale)
      ? new THREE.Vector3(scale[0], scale[1], scale[2])
      : new THREE.Vector3(scale, scale, scale);
    const matrix = new THREE.Matrix4().compose(pos, quat, scl);

    let list = this.buckets.get(key);
    if (!list) {
      list = [];
      this.buckets.set(key, list);
    }
    list.push({
      matrix,
      tint: tintHex !== undefined ? new THREE.Color(tintHex) : undefined,
    });
  }

  addStaticPart(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    matrix: THREE.Matrix4,
    tint?: THREE.Color
  ): void {
    let list = this.extraStaticParts.get(material);
    if (!list) {
      list = [];
      this.extraStaticParts.set(material, list);
    }
    list.push({ geometry, matrix: matrix.clone(), tint });
  }

  /**
   * Moves non-animated static meshes from an interactive prop (e.g. Terminal_Body, Hatch_Base, Log base)
   * into the world's shared per-material merged geometry (0 extra draw calls!).
   */
  extractStaticFromGroup(
    propRoot: THREE.Object3D,
    shouldKeep: (obj: THREE.Object3D) => boolean
  ): void {
    propRoot.updateMatrixWorld(true);
    const toRemove: THREE.Mesh[] = [];

    const isKeptInAncestry = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== propRoot) {
        if (shouldKeep(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };

    propRoot.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      if (isKeptInAncestry(obj)) return;
      const m = obj as THREE.Mesh;
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      if (!mat || !m.geometry) return;
      let sharedMat: THREE.Material = mat;
      const matName = (mat.name || '').replace(/\.\d+$/, '');
      if (matName.startsWith('pbr_')) {
        try {
          sharedMat = assetLoader.getSharedMaterial(matName);
        } catch {
          sharedMat = mat;
        }
      }
      this.addStaticPart(m.geometry, sharedMat, m.matrixWorld);
      toRemove.push(m);
    });

    for (let i = 0; i < toRemove.length; i++) {
      toRemove[i].parent?.remove(toRemove[i]);
    }
  }

  finalize(parent: THREE.Group): void {
    const mergeByMat = new Map<
      THREE.Material,
      { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; tint?: THREE.Color }[]
    >();

    for (const [mat, parts] of this.extraStaticParts.entries()) {
      mergeByMat.set(mat, [...parts]);
    }

    for (const [key, entries] of this.buckets.entries()) {
      if (entries.length === 0) continue;
      const template = assetLoader.getTemplate(key);
      template.updateMatrixWorld(true);
      const invRoot = new THREE.Matrix4().copy(template.matrixWorld).invert();

      const subMeshes: { mesh: THREE.Mesh; localMatrix: THREE.Matrix4 }[] = [];
      template.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const lm = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
          subMeshes.push({ mesh: m, localMatrix: lm });
        }
      });

      for (const { mesh, localMatrix } of subMeshes) {
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (!mat) continue;
        const matName = (mat.name ?? '').replace(/\.\d+$/, '');
        const tintable = matName === 'pbr_painted_chassis' || matName === 'pbr_corrugated';

        let list = mergeByMat.get(mat);
        if (!list) {
          list = [];
          mergeByMat.set(mat, list);
        }
        for (let i = 0; i < entries.length; i++) {
          list.push({
            geometry: mesh.geometry,
            matrix: new THREE.Matrix4().multiplyMatrices(entries[i].matrix, localMatrix),
            tint: tintable ? entries[i].tint : undefined,
          });
        }
      }
    }

    for (const [mat, parts] of mergeByMat.entries()) {
      if (parts.length === 0) continue;
      const mergedGeo = mergeTransformedGeometries(parts);
      this.createdGeometries.push(mergedGeo);
      const mergedMesh = new THREE.Mesh(mergedGeo, mat);
      mergedMesh.castShadow = true;
      mergedMesh.receiveShadow = true;
      parent.add(mergedMesh);
    }
  }
}

/**
 * Lightweight merged geometry builder for road markings decals, raised sidewalks, rail beds, and water sheets.
 */
class MergedQuadBuilder {
  private pos: number[] = [];
  private norm: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  addQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number],
    normal: [number, number, number] = [0, 1, 0],
    color: [number, number, number] = [1, 1, 1]
  ): void {
    const base = this.pos.length / 3;
    const pts = [p0, p1, p2, p3];
    const uvs = [uv0, uv1, uv2, uv3];
    for (let i = 0; i < 4; i++) {
      this.pos.push(pts[i][0], pts[i][1], pts[i][2]);
      this.norm.push(normal[0], normal[1], normal[2]);
      this.uv.push(uvs[i][0], uvs[i][1]);
      this.col.push(color[0], color[1], color[2]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  addFlatRect(
    cx: number,
    cz: number,
    w: number,
    d: number,
    y: number,
    uvScale = 0.1
  ): void {
    const hx = w * 0.5;
    const hz = d * 0.5;
    this.addQuad(
      [cx - hx, y, cz - hz],
      [cx - hx, y, cz + hz],
      [cx + hx, y, cz + hz],
      [cx + hx, y, cz - hz],
      [0, 0],
      [0, d * uvScale],
      [w * uvScale, d * uvScale],
      [w * uvScale, 0]
    );
  }

  addTerrainStrip(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    width: number,
    uMin: number,
    uMax: number,
    vRepeatPerMeter: number,
    yOffset: number,
    getHeightAt: (x: number, z: number) => number,
    segments = 16,
    vFixed?: [number, number]
  ): void {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) return;
    const rx = (-dz / len) * (width * 0.5);
    const rz = (dx / len) * (width * 0.5);
    const steps = Math.max(1, segments);

    for (let i = 0; i < steps; i++) {
      const f0 = i / steps;
      const f1 = (i + 1) / steps;
      const cx0 = x0 + dx * f0;
      const cz0 = z0 + dz * f0;
      const cx1 = x0 + dx * f1;
      const cz1 = z0 + dz * f1;

      const ax0 = cx0 - rx;
      const az0 = cz0 - rz;
      const bx0 = cx0 + rx;
      const bz0 = cz0 + rz;
      const ax1 = cx1 - rx;
      const az1 = cz1 - rz;
      const bx1 = cx1 + rx;
      const bz1 = cz1 + rz;

      const v0 = vFixed ? vFixed[0] + (vFixed[1] - vFixed[0]) * f0 : f0 * len * vRepeatPerMeter;
      const v1 = vFixed ? vFixed[0] + (vFixed[1] - vFixed[0]) * f1 : f1 * len * vRepeatPerMeter;

      this.addQuad(
        [ax0, getHeightAt(ax0, az0) + yOffset, az0],
        [ax1, getHeightAt(ax1, az1) + yOffset, az1],
        [bx1, getHeightAt(bx1, bz1) + yOffset, bz1],
        [bx0, getHeightAt(bx0, bz0) + yOffset, bz0],
        [uMin, v0],
        [uMin, v1],
        [uMax, v1],
        [uMax, v0]
      );
    }
  }

  addSlab(
    cx: number,
    cz: number,
    w: number,
    d: number,
    slabHeight: number,
    uvScale: number,
    getHeightAt: (x: number, z: number) => number,
    color: [number, number, number] = [0.92, 0.93, 0.95]
  ): void {
    const hx = w * 0.5;
    const hz = d * 0.5;
    const segX = Math.max(1, Math.round(w / 10));
    const segZ = Math.max(1, Math.round(d / 10));
    const dx = w / segX;
    const dz = d / segZ;

    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const x0 = cx - hx + ix * dx;
        const x1 = x0 + dx;
        const z0 = cz - hz + iz * dz;
        const z1 = z0 + dz;
        this.addQuad(
          [x0, getHeightAt(x0, z0) + slabHeight, z0],
          [x0, getHeightAt(x0, z1) + slabHeight, z1],
          [x1, getHeightAt(x1, z1) + slabHeight, z1],
          [x1, getHeightAt(x1, z0) + slabHeight, z0],
          [x0 * uvScale, z0 * uvScale],
          [x0 * uvScale, z1 * uvScale],
          [x1 * uvScale, z1 * uvScale],
          [x1 * uvScale, z0 * uvScale],
          [0, 1, 0],
          color
        );
      }
    }

    const curbColor: [number, number, number] = [color[0] * 0.72, color[1] * 0.72, color[2] * 0.72];
    const addEdge = (
      ax: number,
      az: number,
      bx: number,
      bz: number,
      n: [number, number, number],
      steps: number
    ) => {
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        const px0 = ax + (bx - ax) * t0;
        const pz0 = az + (bz - az) * t0;
        const px1 = ax + (bx - ax) * t1;
        const pz1 = az + (bz - az) * t1;
        const y0 = getHeightAt(px0, pz0);
        const y1 = getHeightAt(px1, pz1);
        this.addQuad(
          [px0, y0 - 0.14, pz0],
          [px1, y1 - 0.14, pz1],
          [px1, y1 + slabHeight, pz1],
          [px0, y0 + slabHeight, pz0],
          [t0 * 2, 0],
          [t1 * 2, 0],
          [t1 * 2, 0.25],
          [t0 * 2, 0.25],
          n,
          curbColor
        );
      }
    };
    addEdge(cx - hx, cz + hz, cx + hx, cz + hz, [0, 0, 1], segX);
    addEdge(cx + hx, cz - hz, cx - hx, cz - hz, [0, 0, -1], segX);
    addEdge(cx + hx, cz + hz, cx + hx, cz - hz, [1, 0, 0], segZ);
    addEdge(cx - hx, cz - hz, cx - hx, cz + hz, [-1, 0, 0], segZ);
  }

  build(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    return geo;
  }
}

const CAR_TINTS = [0x4c5966, 0x6b3a32, 0x3b483d, 0x69645a, 0x2f353d, 0x5c4f3d];
const CONTAINER_TINTS = [0x2a526e, 0x7c3a28, 0x45563b, 0x8a6d2e, 0x515862];

function buildDistantSkylineRing(
  half: number,
  rng: () => number,
  theme: ChapterDef['theme']
): { mesh: THREE.InstancedMesh; geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } {
  const count = 96;
  const geo = new THREE.BoxGeometry(1, 1, 1, 1, 2, 1);
  geo.translate(0, 0.5, 0);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ao = 0.22 + y * 0.46;
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao * 1.03;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const texSet = assetLoader.getTextureSet(theme === 'cathedral' ? 'gothic_stone' : 'window_facade');
  const tintColor =
    theme === 'cradle'
      ? 0x160f0f
      : theme === 'cathedral'
      ? 0x15131a
      : theme === 'depot'
      ? 0x171412
      : 0x121820;

  const material = new THREE.MeshStandardMaterial({
    color: tintColor,
    map: texSet.albedo,
    roughness: 0.96,
    metalness: 0.04,
    vertexColors: true,
    envMapIntensity: 0.22,
  });
  applyHeightFog(material, assetLoader.getWorldUniforms());

  const inst = new THREE.InstancedMesh(geo, material, count);
  inst.castShadow = false;
  inst.receiveShadow = false;

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.06;
    const distFrac = rng();
    const dist = half + 40 + distFrac * 120;
    const tx = Math.cos(angle) * dist;
    const tz = Math.sin(angle) * dist;
    const w = 14 + rng() * 22;
    const d = 14 + rng() * 22;
    const aboveGround =
      theme === 'cradle'
        ? 18 + rng() * 32 + distFrac * 16
        : theme === 'cathedral'
        ? 22 + rng() * 36 + distFrac * 18
        : 24 + rng() * 40 + distFrac * 20;
    const h = 18 + aboveGround;

    dummy.position.set(tx, -18, tz);
    dummy.rotation.set(0, rng() * Math.PI * 0.5, (rng() - 0.5) * 0.03);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);

    const shade = 0.52 + rng() * 0.34;
    c.setRGB(shade, shade * 0.98, shade * 1.02);
    inst.setColorAt(i, c);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();

  return { mesh: inst, geometry: geo, material };
}

function isPositionBlockedByColliders(
  x: number,
  y: number,
  z: number,
  radius: number,
  colliders: WorldCollider[],
  limit: number
): boolean {
  if (Math.abs(x) > limit || Math.abs(z) > limit) return true;
  const actorHeight = 1.85;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const cMinY = c.minY ?? 0;
    const cMaxY = c.maxY ?? c.height;
    // Overhead roofs/decks/arches do NOT block ground placement!
    if (cMinY >= y + actorHeight) continue;
    if (cMaxY <= y + 0.32) continue;

    const closestX = clamp(x, c.minX, c.maxX);
    const closestZ = clamp(z, c.minZ, c.maxZ);
    const dx = x - closestX;
    const dz = z - closestZ;
    if (dx * dx + dz * dz < radius * radius) {
      return true;
    }
  }
  return false;
}

function validateAndGroundPosition(
  pos: THREE.Vector3,
  radius: number,
  colliders: WorldCollider[],
  half: number,
  getHeightAt: (x: number, z: number) => number
): THREE.Vector3 {
  const limit = half - 5.5;
  pos.x = clamp(pos.x, -limit, limit);
  pos.z = clamp(pos.z, -limit, limit);
  pos.y = getHeightAt(pos.x, pos.z);

  if (!isPositionBlockedByColliders(pos.x, pos.y, pos.z, radius, colliders, limit)) {
    return pos;
  }

  for (let ring = 1; ring <= 18; ring++) {
    const r = ring * 0.95;
    const dirs = 16;
    for (let k = 0; k < dirs; k++) {
      const ang = (k / dirs) * Math.PI * 2;
      const cx = clamp(pos.x + Math.cos(ang) * r, -limit, limit);
      const cz = clamp(pos.z + Math.sin(ang) * r, -limit, limit);
      const cy = getHeightAt(cx, cz);
      if (!isPositionBlockedByColliders(cx, cy, cz, radius, colliders, limit)) {
        pos.set(cx, cy, cz);
        return pos;
      }
    }
  }
  return pos;
}

function buildConnectedPatrolGraph(
  nodesSpec: Array<{
    id: string;
    x: number;
    z: number;
    isIntersection?: boolean;
    isPlaza?: boolean;
    districtId?: string;
  }>,
  edges: Array<[string, string]>,
  colliders: WorldCollider[],
  half: number,
  getHeightAt: (x: number, z: number) => number
): PatrolGraphNode[] {
  const map = new Map<string, PatrolGraphNode>();
  const nodes: PatrolGraphNode[] = [];
  const tmp = new THREE.Vector3();

  for (const spec of nodesSpec) {
    tmp.set(spec.x, getHeightAt(spec.x, spec.z), spec.z);
    // Keep patrol waypoints cleanly clear of walls/props for 34m Harvesters & 7m Stalkers
    validateAndGroundPosition(tmp, 2.2, colliders, half, getHeightAt);
    const node: PatrolGraphNode = {
      id: spec.id,
      x: Number(tmp.x.toFixed(2)),
      z: Number(tmp.z.toFixed(2)),
      neighbors: [],
      isIntersection: spec.isIntersection,
      isPlaza: spec.isPlaza,
      districtId: spec.districtId,
    };
    map.set(node.id, node);
    nodes.push(node);
  }

  for (const [aId, bId] of edges) {
    const a = map.get(aId);
    const b = map.get(bId);
    if (!a || !b || a === b) continue;
    if (!a.neighbors.includes(bId)) a.neighbors.push(bId);
    if (!b.neighbors.includes(aId)) b.neighbors.push(aId);
  }

  return nodes;
}

/**
 * Extracts static Crate_Body submeshes, hinged Crate_Lid merged geometry, and Crate_LED geometry
 * ONCE from `loot_crate.glb` so ALL 20-45+ crates & vaults render in ONLY 2 InstancedMesh draw calls!
 */
function extractLootCrateTemplateData(ownedGeometries: THREE.BufferGeometry[]): {
  bodyParts: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; localMatrix: THREE.Matrix4 }>;
  lidPos: THREE.Vector3;
  lidGeo: THREE.BufferGeometry;
  ledGeo: THREE.BufferGeometry;
  ledLocalMatrix: THREE.Matrix4;
} {
  const template = assetLoader.getTemplate('loot_crate');
  template.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(template.matrixWorld).invert();

  const bodyParts: Array<{
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
    localMatrix: THREE.Matrix4;
  }> = [];
  const lidParts: Array<{ geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }> = [];
  let lidPos = new THREE.Vector3(0, 0.38, -0.32);
  let ledGeo: THREE.BufferGeometry | null = null;
  let ledLocalMatrix = new THREE.Matrix4();

  const lidNode = template.getObjectByName('Crate_Lid');
  let invLid = new THREE.Matrix4();
  if (lidNode) {
    lidPos.copy(lidNode.position);
    invLid.copy(lidNode.matrixWorld).invert();
  }

  const isDescendantOf = (obj: THREE.Object3D, ancestor: THREE.Object3D | undefined): boolean => {
    if (!ancestor) return false;
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parent;
    }
    return false;
  };

  template.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    if (!m.geometry) return;

    if (isDescendantOf(obj, lidNode) || obj.name.includes('Crate_Lid')) {
      const lm = lidNode
        ? new THREE.Matrix4().multiplyMatrices(invLid, m.matrixWorld)
        : new THREE.Matrix4();
      lidParts.push({ geometry: m.geometry, matrix: lm });
    } else if (obj.name.includes('Crate_LED')) {
      ledGeo = m.geometry;
      ledLocalMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
    } else {
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      if (mat) {
        let sharedMat: THREE.Material = mat;
        const matName = (mat.name || '').replace(/\.\d+$/, '');
        if (matName.startsWith('pbr_')) {
          try {
            sharedMat = assetLoader.getSharedMaterial(matName);
          } catch {
            sharedMat = mat;
          }
        }
        bodyParts.push({
          geometry: m.geometry,
          material: sharedMat,
          localMatrix: new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld),
        });
      }
    }
  });

  const lidGeo =
    lidParts.length > 0
      ? mergeTransformedGeometries(lidParts)
      : new THREE.BoxGeometry(1.12, 0.12, 0.68);
  ownedGeometries.push(lidGeo);

  if (!ledGeo) {
    const fallbackLed = new THREE.BoxGeometry(0.18, 0.05, 0.04);
    fallbackLed.translate(0, 0.34, 0.35);
    ownedGeometries.push(fallbackLed);
    ledGeo = fallbackLed;
  }

  return { bodyParts, lidPos, lidGeo, ledGeo, ledLocalMatrix };
}

/**
 * Extracts static Terminal_Body submeshes plus Terminal_Screen & Terminal_LED geometries ONCE
 * from `field_terminal.glb` so ALL terminals render in 2 shared InstancedMesh draw calls (0 material clones!).
 */
function extractFieldTerminalTemplateData(ownedGeometries: THREE.BufferGeometry[]): {
  bodyParts: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; localMatrix: THREE.Matrix4 }>;
  screenGeo: THREE.BufferGeometry;
  screenLocalMatrix: THREE.Matrix4;
  ledGeo: THREE.BufferGeometry;
  ledLocalMatrix: THREE.Matrix4;
} {
  const template = assetLoader.getTemplate('field_terminal');
  template.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(template.matrixWorld).invert();

  const bodyParts: Array<{
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
    localMatrix: THREE.Matrix4;
  }> = [];
  let screenGeo: THREE.BufferGeometry | null = null;
  let screenLocalMatrix = new THREE.Matrix4();
  let ledGeo: THREE.BufferGeometry | null = null;
  let ledLocalMatrix = new THREE.Matrix4();

  template.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    if (!m.geometry) return;

    if (obj.name.includes('Terminal_Screen')) {
      screenGeo = m.geometry;
      screenLocalMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
    } else if (obj.name.includes('Terminal_LED')) {
      ledGeo = m.geometry;
      ledLocalMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
    } else {
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      if (mat) {
        let sharedMat: THREE.Material = mat;
        const matName = (mat.name || '').replace(/\.\d+$/, '');
        if (matName.startsWith('pbr_')) {
          try {
            sharedMat = assetLoader.getSharedMaterial(matName);
          } catch {
            sharedMat = mat;
          }
        }
        bodyParts.push({
          geometry: m.geometry,
          material: sharedMat,
          localMatrix: new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld),
        });
      }
    }
  });

  if (!screenGeo) {
    const fallbackScreen = new THREE.BoxGeometry(0.46, 0.32, 0.04);
    fallbackScreen.translate(0, 1.24, 0.16);
    ownedGeometries.push(fallbackScreen);
    screenGeo = fallbackScreen;
  }
  if (!ledGeo) {
    const fallbackLed = new THREE.BoxGeometry(0.14, 0.05, 0.04);
    fallbackLed.translate(0, 1.48, 0.16);
    ownedGeometries.push(fallbackLed);
    ledGeo = fallbackLed;
  }

  return { bodyParts, screenGeo, screenLocalMatrix, ledGeo, ledLocalMatrix };
}

/**
 * Extracts static Hatch_Base/Hatch_Hazard/Beacon_Light submeshes plus rotating Valve_Wheel geometry ONCE
 * from `extraction_hatch.glb` so ALL extraction valves render in ONE InstancedMesh draw call!
 */
function extractExtractionHatchTemplateData(ownedGeometries: THREE.BufferGeometry[]): {
  bodyParts: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; localMatrix: THREE.Matrix4 }>;
  valvePos: THREE.Vector3;
  valveGeo: THREE.BufferGeometry;
} {
  const template = assetLoader.getTemplate('extraction_hatch');
  template.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(template.matrixWorld).invert();

  const bodyParts: Array<{
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
    localMatrix: THREE.Matrix4;
  }> = [];
  const valveParts: Array<{ geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }> = [];
  const valvePos = new THREE.Vector3(0, 0.58, 0);

  const valveNode = template.getObjectByName('Valve_Wheel');
  const invValve = new THREE.Matrix4();
  if (valveNode) {
    valvePos.copy(valveNode.position);
    invValve.copy(valveNode.matrixWorld).invert();
  }

  const isDescendantOf = (obj: THREE.Object3D, ancestor: THREE.Object3D | undefined): boolean => {
    if (!ancestor) return false;
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parent;
    }
    return false;
  };

  template.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    if (!m.geometry) return;

    if (isDescendantOf(obj, valveNode) || obj.name.includes('Valve_Wheel')) {
      const lm = valveNode
        ? new THREE.Matrix4().multiplyMatrices(invValve, m.matrixWorld)
        : new THREE.Matrix4();
      valveParts.push({ geometry: m.geometry, matrix: lm });
    } else {
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      if (mat) {
        let sharedMat: THREE.Material = mat;
        const matName = (mat.name || '').replace(/\.\d+$/, '');
        if (matName.startsWith('pbr_')) {
          try {
            sharedMat = assetLoader.getSharedMaterial(matName);
          } catch {
            sharedMat = mat;
          }
        }
        bodyParts.push({
          geometry: m.geometry,
          material: sharedMat,
          localMatrix: new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld),
        });
      }
    }
  });

  const valveGeo =
    valveParts.length > 0
      ? mergeTransformedGeometries(valveParts)
      : new THREE.CylinderGeometry(0.42, 0.42, 0.08, 12);
  addWhiteVertexColors(valveGeo);
  ownedGeometries.push(valveGeo);

  return { bodyParts, valvePos, valveGeo };
}

export class MapBuilder {
  static build(chapter: ChapterDef, sceneRenderer?: SceneRenderer | unknown): BuiltMap {
    const renderer = sceneRenderer instanceof SceneRenderer ? sceneRenderer : undefined;
    const root = new THREE.Group();
    const size = chapter.mapSize;
    const half = size * 0.5;
    const terrainExtent = half + 48;

    const colliders: WorldCollider[] = [];
    const crates: MapLootCrate[] = [];
    const terminals: MapTerminal[] = [];
    const vaults: MapVault[] = [];
    const storyLogNodes: MapStoryLogNode[] = [];
    const extractPoints: MapExtractPoint[] = [];
    const fireSites: MapFireSite[] = [];
    const shelterZones: MapShelterZone[] = [];
    const supplyDropLandingZones: THREE.Vector3[] = [];
    const distressCacheSpots: DistressCacheSpot[] = [];
    const occupied: OccupiedCircle[] = [];
    const instancedLootProxies: InstancedLootProxy[] = [];
    const instancedTerminalProxies: InstancedTerminalProxy[] = [];
    const instancedExtractValveProxies: InstancedExtractValveProxy[] = [];
    const instancedLogOrbProxies: InstancedLogOrbProxy[] = [];

    const roads: MapRoadDef[] = [];
    const buildings: MapBuildingDef[] = [];
    const waterZones: MapWaterZoneDef[] = [];
    const zoneLabels: MapZoneLabelDef[] = chapter.pois.map((p) => ({
      x: p.x,
      z: p.z,
      name: p.name,
      category: p.category,
    }));

    const ownedGeometries: THREE.BufferGeometry[] = [];
    const ownedMaterials: THREE.Material[] = [];
    const batcher = new InstancedPropBatcher();
    const crateTpl = extractLootCrateTemplateData(ownedGeometries);
    const terminalTpl = extractFieldTerminalTemplateData(ownedGeometries);
    const hatchTpl = extractExtractionHatchTemplateData(ownedGeometries);

    const seedMap: Record<ChapterDef['id'], number> = {
      prologue: 1019,
      ch1: 2029,
      ch2: 3037,
      ch3: 4049,
      ch4: 5059,
    };
    const rng = makeRng(seedMap[chapter.id]);

    // =========================================================================
    // 1. SCULPTED 128x128 OPEN-WORLD TERRAIN HEIGHTFIELD PER CHAPTER
    //    Neighborhood plateaus are gently graded so zero building doors float/sink!
    // =========================================================================
    const buildTerrainFn = (): {
      heightFn: (x: number, z: number) => number;
      colorFn: (x: number, z: number, y: number, out: THREE.Color) => void;
      groundMatName: PbrMaterialName;
    } => {
      if (chapter.theme === 'overpass') {
        return {
          groundMatName: 'pbr_asphalt',
          heightFn: (x, z) => {
            const absX = Math.abs(x);
            let h = 0;
            if (absX < 15.0) {
              // 4-lane highway subtle crown
              h = 0.06 * (1 - absX / 15.0);
            } else if (x < -15.0) {
              // West Cedar Row Suburb gentle raised terrace (+0.75m flat suburban plateau!)
              const rise = smoothstep(-22, -36, x);
              const subZ = 1 - smoothstep(104, 128, Math.abs(z - 12));
              h = 0.75 * rise * subZ;
            } else {
              // East storm drainage swale between highway & Strip Blvd (x in [18, 30])
              const ditch =
                (1 - smoothstep(2, 7.5, Math.abs(x - 24))) *
                (1 - smoothstep(55, 85, Math.abs(z)));
              h = -0.95 * ditch;
              // East Highway Strip & Clinic level +0.45m terrace beyond x > 34
              const eastRise = smoothstep(29, 34.5, x);
              h += 0.45 * eastRise;
            }
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 4, half + 24, edge) * 1.6;
            return h;
          },
          colorFn: (x, z, y, out) => {
            const absX = Math.abs(x);
            if (absX < 14.5) {
              const shoulder = smoothstep(10.0, 14.5, absX);
              out.setRGB(0.84 - shoulder * 0.14, 0.86 - shoulder * 0.13, 0.89 - shoulder * 0.12);
            } else if (y < -0.15) {
              const mud = smoothstep(-0.15, -0.9, y);
              out.setRGB(0.72 - mud * 0.24, 0.68 - mud * 0.24, 0.62 - mud * 0.22);
            } else if (x < -30) {
              // Damp suburban grass-ash & driveway grit
              out.setRGB(0.68, 0.71, 0.66);
            } else {
              out.setRGB(0.78, 0.79, 0.82);
            }
            const wreckD = Math.hypot(x, z + 4);
            if (wreckD < 16) {
              const s = 1 - smoothstep(2, 16, wreckD);
              out.multiplyScalar(1 - s * 0.22);
            }
          },
        };
      }

      if (chapter.theme === 'avenue') {
        return {
          groundMatName: 'pbr_asphalt',
          heightFn: (x, z) => {
            // Flooded Central Boulevard basin (-0.48m beneath y=-0.18m water sheet)
            const blvdMask =
              (1 - smoothstep(13.0, 18.0, Math.abs(x))) *
              (1 - smoothstep(115, 142, Math.abs(z)));
            let h = -0.48 * blvdMask;
            // Flooded West Canal channel along x = -156 for z in [-140, 110]
            const canalMask =
              (1 - smoothstep(5.5, 11.0, Math.abs(x + 156))) *
              (1 - smoothstep(105, 130, Math.abs(z + 15)));
            h = Math.min(h, -0.44 * canalMask);
            // Dry raised urban district terraces beyond central boulevard
            const urbanRaise = smoothstep(18.0, 26.0, Math.abs(x)) * 0.28;
            h += urbanRaise * (1 - canalMask * 0.9);
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 4, half + 26, edge) * 1.8;
            return h;
          },
          colorFn: (x, z, y, out) => {
            if (y < -0.18) {
              out.setRGB(0.54, 0.6, 0.66);
            } else if (x > 46 && z > -24 && z < 126) {
              // Mercer Residential Quarter slightly warmer wet masonry/lawn tones
              out.setRGB(0.76, 0.78, 0.76);
            } else if (Math.abs(x) > 20) {
              out.setRGB(0.82, 0.84, 0.86);
            } else {
              out.setRGB(0.75, 0.78, 0.82);
            }
          },
        };
      }

      if (chapter.theme === 'depot') {
        return {
          groundMatName: 'pbr_ash_earth',
          heightFn: (x, z) => {
            // Twin sunken freight rail beds at x = -24 and x = +24
            const railL = 1 - smoothstep(2.6, 6.2, Math.abs(x + 24));
            const railR = 1 - smoothstep(2.6, 6.2, Math.abs(x - 24));
            const railZ = 1 - smoothstep(155, 178, Math.abs(z + 10));
            let h = -0.42 * Math.max(railL, railR) * railZ;
            // Millworkers' Housing gentle western hill terrace (+0.85m)
            const millHill = smoothstep(-52, -70, x) * (1 - smoothstep(95, 132, Math.abs(z - 45)));
            h += 0.85 * millHill;
            // Elevated North Freight Foundry pad (+0.65m)
            const foundryPad =
              smoothstep(-46, -64, x) * smoothstep(-42, -58, -z) * (1 - smoothstep(145, 170, Math.abs(z + 115)));
            h += 0.65 * foundryPad;
            // Outer industrial gravel embankments
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 6, half + 26, edge) * 2.1;
            return h;
          },
          colorFn: (x, z, y, out) => {
            const onRail = Math.min(Math.abs(x + 24), Math.abs(x - 24)) < 4.5 && Math.abs(z) < 175;
            if (onRail) {
              out.setRGB(0.58, 0.53, 0.49);
            } else if (x < -60 && z > -25) {
              out.setRGB(0.72, 0.7, 0.64);
            } else if (y > 0.35 && z < -45) {
              out.setRGB(0.81, 0.78, 0.75);
            } else {
              out.setRGB(0.76, 0.72, 0.68);
            }
          },
        };
      }

      if (chapter.theme === 'cathedral') {
        return {
          groundMatName: 'pbr_ash_earth',
          heightFn: (x, z) => {
            // Grand terraced Gothic Basilica podium (+0.90m, smooth wide steps on all 4 sides)
            const naveX = 1 - smoothstep(20, 30, Math.abs(x));
            const naveZ = 1 - smoothstep(42, 54, Math.abs(z - 10));
            let h = 0.9 * naveX * naveZ;
            // Twin Obsidian Spire Blast Craters at (-44, -6) and (+44, -6)
            const dW = Math.hypot(x + 44, z + 6);
            h -= 2.0 * (1 - smoothstep(4, 15.5, dW));
            h += 0.6 * Math.exp(-Math.pow((dW - 17) / 4.5, 2));
            const dE = Math.hypot(x - 44, z + 6);
            h -= 2.0 * (1 - smoothstep(4, 15.5, dE));
            h += 0.6 * Math.exp(-Math.pow((dE - 17) / 4.5, 2));
            // Gentle elevated Old University Precinct NE terrace (+0.65m)
            const uniRise = smoothstep(82, 102, x) * smoothstep(-32, -52, z);
            h += 0.65 * uniRise;
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 6, half + 26, edge) * 2.0;
            return h;
          },
          colorFn: (x, z, y, out) => {
            const dW = Math.hypot(x + 44, z + 6);
            const dE = Math.hypot(x - 44, z + 6);
            const crater = Math.max(1 - smoothstep(3, 18, dW), 1 - smoothstep(3, 18, dE));
            if (crater > 0.1) {
              out.setRGB(0.54 + crater * 0.16, 0.42 - crater * 0.14, 0.44 - crater * 0.16);
            } else if (y > 0.5 && Math.abs(x) < 32 && Math.abs(z - 10) < 56) {
              out.setRGB(0.84, 0.83, 0.86);
            } else {
              out.setRGB(0.73, 0.71, 0.74);
            }
          },
        };
      }

      // CHAPTER 4 FINALE (480m): THE CRADLE & QUARANTINE RING
      // Deep -8.0m Tectonic Breach Crater centered at (0, 0) + 4 wide radial access roads
      // + surrounding flat neighborhood terraces (Ashen Heights, Refinery, FOB Vanguard, Relay Ridge)!
      return {
        groundMatName: 'pbr_ash_earth',
        heightFn: (x, z) => {
          const dist = Math.hypot(x, z);

          // Deep tectonic bowl plunging cleanly to -8.0m across central crater floor (r < 26m)
          const bowlDepth = -8.0 * (1 - smoothstep(24, 68, dist));
          // Sculpted volcanic crater rim peaking around r = 72..82m (+1.4m)
          const rimLift = 1.4 * Math.exp(-Math.pow((dist - 76) / 14, 2));

          let h = bowlDepth + rimLift;

          // Carve 4 broad walkable radial access roads (N, S, E, W, width ~16m) gently down into the crater
          const rampBand = Math.exp(-Math.pow((dist - 48) / 22, 2));
          const nsRoad = 1 - smoothstep(6.5, 14.5, Math.abs(x));
          const ewRoad = 1 - smoothstep(6.5, 14.5, Math.abs(z));
          const rampMask = Math.max(nsRoad, ewRoad) * rampBand * smoothstep(20, 32, dist);
          const smoothSlope = -8.0 * (1 - clamp((dist - 22) / 50, 0, 1));
          h = h * (1 - rampMask * 0.82) + smoothSlope * (rampMask * 0.82);

          // Surrounding neighborhood plateaus (broad flat pads beyond r > 94m so buildings sit dead-level!)
          const outerMask = smoothstep(86, 108, dist);
          // South Overlook Convoy ridge (+2.2m)
          const southPlateau = smoothstep(148, 170, z) * (1 - smoothstep(56, 86, Math.abs(x)));
          // Ashen Heights Suburb (SW: +1.1m)
          const swPlateau = smoothstep(-98, -118, x) * smoothstep(18, 34, z);
          // East Refinery Outskirts (SE: +0.65m)
          const sePlateau = smoothstep(98, 118, x) * smoothstep(18, 34, z);
          // FOB Vanguard Compound (NW: +1.6m)
          const nwPlateau = smoothstep(-98, -118, x) * smoothstep(-28, -46, z);
          // Northeast Relay Ridge (NE: +1.8m)
          const nePlateau = smoothstep(98, 118, x) * smoothstep(-28, -46, z);
          // North Quarantine Gate (+0.8m)
          const northPlateau = smoothstep(-152, -172, z) * (1 - smoothstep(56, 86, Math.abs(x)));

          const outerHeight =
            2.2 * southPlateau +
            1.1 * swPlateau +
            0.65 * sePlateau +
            1.6 * nwPlateau +
            1.8 * nePlateau +
            0.8 * northPlateau;

          h = h * (1 - outerMask) + (h * 0.15 + outerHeight) * outerMask;

          // Smooth level foundation pads for the West & East Crater Rim Command Bunkers
          const rimPadW = 1 - smoothstep(11, 20, Math.hypot(x + 86, z + 22));
          const rimPadE = 1 - smoothstep(11, 20, Math.hypot(x - 86, z + 22));
          const rimPad = Math.max(rimPadW, rimPadE);
          h = h * (1 - rimPad) + 0.95 * rimPad;

          const edge = Math.max(Math.abs(x), Math.abs(z));
          h += smoothstep(half - 6, half + 28, edge) * 2.4;
          return h;
        },
        colorFn: (x, z, y, out) => {
          const dist = Math.hypot(x, z);
          if (dist < 34) {
            const heat = 1 - smoothstep(6, 32, dist);
            out.setRGB(0.42 + heat * 0.38, 0.34 + heat * 0.05, 0.33 - heat * 0.12);
          } else if (dist < 84) {
            out.setRGB(0.6, 0.55, 0.53);
          } else if (y > 1.2) {
            out.setRGB(0.76, 0.72, 0.7);
          } else {
            out.setRGB(0.66, 0.63, 0.61);
          }
        },
      };
    };

    const terrainSpec = buildTerrainFn();
    const terrain = new TerrainHeightfield(terrainExtent, terrainSpec.heightFn);
    const getHeightAt = terrain.getHeightAt;

    const baseTerrainMat = assetLoader.getSharedMaterial(terrainSpec.groundMatName);
    const { mesh: terrainMesh, geometry: terrainGeo } = terrain.buildMesh(
      baseTerrainMat,
      0.25,
      terrainSpec.colorFn
    );
    ownedGeometries.push(terrainGeo);
    root.add(terrainMesh);

    // =========================================================================
    // 2. COLLIDER, ARCHITECTURE, PROP & INTERACTIVE PLACEMENT HELPERS
    // =========================================================================
    const addBoxCollider = (
      cx: number,
      cz: number,
      w: number,
      d: number,
      minY: number,
      maxY: number,
      isLowCover: boolean,
      blocksOverhead = false
    ) => {
      colliders.push({
        minX: cx - w * 0.5,
        maxX: cx + w * 0.5,
        minY,
        maxY,
        minZ: cz - d * 0.5,
        maxZ: cz + d * 0.5,
        height: maxY,
        isLowCover,
        blocksOverhead,
      });
    };

    const addLocalBox = (
      ox: number,
      oy: number,
      oz: number,
      rotY: number,
      lx0: number,
      lx1: number,
      ly0: number,
      ly1: number,
      lz0: number,
      lz1: number,
      isLowCover: boolean,
      blocksOverhead = false,
      shrinkDiagonal = false
    ) => {
      const c = Math.cos(rotY);
      const s = Math.sin(rotY);
      const corners: [number, number][] = [
        [lx0, lz0],
        [lx1, lz0],
        [lx0, lz1],
        [lx1, lz1],
      ];
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [lx, lz] of corners) {
        const wx = ox + lx * c + lz * s;
        const wz = oz - lx * s + lz * c;
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
      if (shrinkDiagonal && Math.abs(Math.sin(rotY * 2)) > 0.25) {
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        const hx = (maxX - minX) * 0.43;
        const hz = (maxZ - minZ) * 0.43;
        minX = cx - hx;
        maxX = cx + hx;
        minZ = cz - hz;
        maxZ = cz + hz;
      }
      colliders.push({
        minX,
        maxX,
        minY: oy + ly0,
        maxY: oy + ly1,
        minZ,
        maxZ,
        height: oy + ly1,
        isLowCover,
        blocksOverhead,
      });
    };

    const addLocalShelter = (
      prefix: string,
      name: string,
      ox: number,
      oy: number,
      oz: number,
      rotY: number,
      lx0: number,
      lx1: number,
      lz0: number,
      lz1: number,
      ceilingRelY: number
    ) => {
      const pts = [
        localToWorld(ox, oz, rotY, lx0, lz0),
        localToWorld(ox, oz, rotY, lx1, lz0),
        localToWorld(ox, oz, rotY, lx0, lz1),
        localToWorld(ox, oz, rotY, lx1, lz1),
      ];
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [px, pz] of pts) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      shelterZones.push({
        id: `${prefix}_${shelterZones.length}`,
        name,
        minX,
        maxX,
        minZ,
        maxZ,
        ceilingY: oy + ceilingRelY,
        center: new THREE.Vector3((minX + maxX) * 0.5, oy, (minZ + maxZ) * 0.5),
      });
    };

    const reserveZone = (x: number, z: number, r: number) => {
      occupied.push({ x, z, r });
    };

    const isSpaceFree = (x: number, z: number, r: number): boolean => {
      if (Math.abs(x) > half - 7 || Math.abs(z) > half - 7) return false;
      for (let i = 0; i < occupied.length; i++) {
        const o = occupied[i];
        const minDist = o.r + r;
        const dx = x - o.x;
        const dz = z - o.z;
        if (dx * dx + dz * dz < minDist * minDist) return false;
      }
      return true;
    };

    // -------------------------------------------------------------------------
    // NEW OPEN-WORLD NEIGHBORHOOD ENTERABLE BUILDINGS (Exact #48 Bounds!)
    // -------------------------------------------------------------------------

    // 1. Suburban House (building_house_enterable: 10.55 x 7.60 x 9.68m, front porch +Z, rear exit -Z)
    const placeHouse = (
      x: number,
      z: number,
      rotY: number,
      label = 'Suburban House',
      lootCategory: PoiCategory = 'salvage'
    ) => {
      const y = getHeightAt(x, z);
      batcher.add('building_house_enterable', x, y, z, rotY);
      reserveZone(x, z, 7.6);

      // Front +Z wall (Z=[2.75, 3.20]): open doorway X=[-1.40, +1.40] (2.80m W x 2.80m H)
      // Left front wall split around shattered window X=[-3.95, -2.15], Y=[0.98, 2.56]
      addLocalBox(x, y, z, rotY, -4.8, -3.95, 0, 3.4, 2.75, 3.2, false, false);
      addLocalBox(x, y, z, rotY, -3.95, -2.15, 0, 1.0, 2.75, 3.2, true, false);
      addLocalBox(x, y, z, rotY, -3.95, -2.15, 2.55, 3.4, 2.75, 3.2, false, true);
      addLocalBox(x, y, z, rotY, -2.15, -1.4, 0, 3.4, 2.75, 3.2, false, false);
      // Right front wall & front door lintel
      addLocalBox(x, y, z, rotY, 1.4, 4.8, 0, 3.4, 2.75, 3.2, false, false);
      addLocalBox(x, y, z, rotY, -1.45, 1.45, 2.9, 3.4, 2.75, 3.2, false, true);
      // Front porch posts (X=±4.55, ±1.65) + flanking low rails (3.02m clear center gap!)
      for (const px of [-4.55, -1.65, 1.65, 4.55]) {
        addLocalBox(x, y, z, rotY, px - 0.16, px + 0.16, 0, 3.1, 4.47, 4.77, false, false);
      }
      addLocalBox(x, y, z, rotY, -4.4, -1.8, 0, 0.98, 4.52, 4.78, true, false);
      addLocalBox(x, y, z, rotY, 1.8, 4.4, 0, 0.98, 4.52, 4.78, true, false);
      // Rear -Z wall (Z=[-4.60, -4.15]): open backyard exit X=[-1.30, +1.30]
      addLocalBox(x, y, z, rotY, -4.8, -1.3, 0, 3.4, -4.6, -4.15, false, false);
      addLocalBox(x, y, z, rotY, 1.3, 4.8, 0, 3.4, -4.6, -4.15, false, false);
      addLocalBox(x, y, z, rotY, -1.35, 1.35, 2.85, 3.4, -4.6, -4.15, false, true);
      // Solid side walls (-X, +X) & chimney
      addLocalBox(x, y, z, rotY, -4.8, -4.35, 0, 3.4, -4.6, 3.2, false, false);
      addLocalBox(x, y, z, rotY, 4.35, 4.8, 0, 3.4, -4.6, 3.2, false, false);
      addLocalBox(x, y, z, rotY, 4.8, 5.26, 0, 7.2, -1.72, -0.38, false, false);
      // Interior L-shaped kitchen counter (lowCover)
      addLocalBox(x, y, z, rotY, 0.56, 4.35, 0, 1.1, -1.44, -0.72, true, false);
      addLocalBox(x, y, z, rotY, 0.6, 1.25, 0, 1.1, -2.45, -1.44, true, false);
      // Solid ceiling slab & 2nd floor shelter (blocksOverhead: true)
      addLocalBox(x, y, z, rotY, -4.96, 4.96, 3.35, 7.6, -4.74, 3.34, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 9.7 : 10.6,
        d: swap ? 10.6 : 9.7,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_hs', label, x, y, z, rotY, -4.4, 4.4, -4.2, 2.8, 3.35);
    };

    // 2. Triage Clinic (building_clinic_enterable: 13.80 x 8.60 x 11.20m, front lobby +Z, ambulance bay -X)
    const placeClinic = (
      x: number,
      z: number,
      rotY: number,
      label = 'Triage Clinic',
      lootCategory: PoiCategory = 'med'
    ) => {
      const y = getHeightAt(x, z);
      batcher.add('building_clinic_enterable', x, y, z, rotY);
      reserveZone(x, z, 9.2);

      // Front +Z wall (Z=[4.50, 5.00]): open double-glass lobby X=[-1.90, +1.90] (3.80m W x 3.14m H)
      addLocalBox(x, y, z, rotY, -6.4, -5.6, 0, 3.55, 4.5, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -5.6, -2.5, 0, 1.02, 4.5, 5.0, true, false);
      addLocalBox(x, y, z, rotY, -2.5, -1.9, 0, 3.55, 4.5, 5.0, false, false);
      addLocalBox(x, y, z, rotY, 1.9, 2.5, 0, 3.55, 4.5, 5.0, false, false);
      addLocalBox(x, y, z, rotY, 2.5, 5.6, 0, 1.02, 4.5, 5.0, true, false);
      addLocalBox(x, y, z, rotY, 5.6, 6.4, 0, 3.55, 4.5, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -5.65, 5.65, 3.22, 3.55, 4.5, 5.0, false, true);
      // Left -X wall (X=[-6.40, -5.90]): open side ambulance bay Z=[-1.40, +1.40]
      addLocalBox(x, y, z, rotY, -6.4, -5.9, 0, 3.55, -5.0, -1.4, false, false);
      addLocalBox(x, y, z, rotY, -6.4, -5.9, 0, 3.55, 1.4, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -6.4, -5.9, 3.22, 3.55, -1.45, 1.45, false, true);
      // Solid Rear -Z & Right +X walls
      addLocalBox(x, y, z, rotY, -6.4, 6.4, 0, 3.55, -5.0, -4.5, false, false);
      addLocalBox(x, y, z, rotY, 5.9, 6.4, 0, 3.55, -5.0, 5.0, false, false);
      // Interior reception desk (lowCover) & 2 exam bay partitions
      addLocalBox(x, y, z, rotY, -1.65, 1.65, 0, 1.12, 0.18, 0.92, true, false);
      addLocalBox(x, y, z, rotY, 0.95, 1.6, 0, 1.12, -0.4, 0.18, true, false);
      addLocalBox(x, y, z, rotY, -3.2, -2.5, 0, 3.55, -4.5, -3.1, false, false);
      addLocalBox(x, y, z, rotY, 2.5, 3.2, 0, 3.55, -4.5, -3.1, false, false);
      // Solid ceiling slab & 2nd floor shelter (blocksOverhead: true)
      addLocalBox(x, y, z, rotY, -6.62, 6.62, 3.55, 8.6, -5.18, 5.18, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 11.2 : 13.8,
        d: swap ? 13.8 : 11.2,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_cl', label, x, y, z, rotY, -6.0, 6.0, -4.6, 4.6, 3.55);
    };

    // 3. Gas Station & Convenience Store (building_gas_station: 16.40 x 6.40 x 13.40m)
    const placeGasStation = (
      x: number,
      z: number,
      rotY: number,
      label = 'Gas Station',
      lootCategory: PoiCategory = 'salvage'
    ) => {
      const y = getHeightAt(x, z);
      batcher.add('building_gas_station', x, y, z, rotY);
      reserveZone(x, z, 11.0);

      // Front Half (+Z): Drive-Under Canopy roof shelter (blocksOverhead: true) + 2 pump islands + 4 columns
      addLocalBox(x, y, z, rotY, -8.2, 8.2, 4.54, 5.65, -0.3, 6.7, false, true);
      addLocalBox(x, y, z, rotY, -4.45, -3.15, 0, 1.35, 1.2, 5.2, true, false);
      addLocalBox(x, y, z, rotY, 3.15, 4.45, 0, 1.35, 1.2, 5.2, true, false);
      for (const cx of [-3.8, 3.8]) {
        for (const cz of [1.65, 4.75]) {
          addLocalBox(x, y, z, rotY, cx - 0.36, cx + 0.36, 0, 4.54, cz - 0.36, cz + 0.36, false, false);
        }
      }
      // Rear Half (-Z): Enterable Convenience Store Kiosk (X=[-5.50, +5.50], Z=[-6.70, -1.20])
      // Front entrance X=[-1.60, +1.60] (3.20m W x 3.05m H)
      addLocalBox(x, y, z, rotY, -5.5, -4.95, 0, 3.5, -1.6, -1.2, false, false);
      addLocalBox(x, y, z, rotY, -4.95, -2.05, 0, 1.0, -1.6, -1.2, true, false);
      addLocalBox(x, y, z, rotY, -2.05, -1.6, 0, 3.5, -1.6, -1.2, false, false);
      addLocalBox(x, y, z, rotY, 1.6, 2.05, 0, 3.5, -1.6, -1.2, false, false);
      addLocalBox(x, y, z, rotY, 2.05, 4.95, 0, 1.0, -1.6, -1.2, true, false);
      addLocalBox(x, y, z, rotY, 4.95, 5.5, 0, 3.5, -1.6, -1.2, false, false);
      addLocalBox(x, y, z, rotY, -5.0, 5.0, 3.05, 3.5, -1.6, -1.2, false, true);
      // Solid Left, Right, Rear kiosk walls
      addLocalBox(x, y, z, rotY, -5.5, -5.1, 0, 3.5, -6.7, -1.2, false, false);
      addLocalBox(x, y, z, rotY, 5.1, 5.5, 0, 3.5, -6.7, -1.2, false, false);
      addLocalBox(x, y, z, rotY, -5.5, 5.5, 0, 3.5, -6.7, -6.3, false, false);
      // Interior checkout counter, right shelf & exterior ice chest (lowCover)
      addLocalBox(x, y, z, rotY, -4.15, -1.15, 0, 1.12, -4.52, -3.74, true, false);
      addLocalBox(x, y, z, rotY, 2.4, 4.7, 0, 1.2, -4.48, -3.86, true, false);
      addLocalBox(x, y, z, rotY, 5.5, 6.22, 0, 1.12, -3.5, -1.65, true, false);
      // Kiosk overhead shelter (blocksOverhead: true)
      addLocalBox(x, y, z, rotY, -5.72, 5.72, 3.48, 4.3, -6.7, -1.02, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 13.4 : 16.4,
        d: swap ? 16.4 : 13.4,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_gas_c', `${label} Canopy`, x, y, z, rotY, -7.8, 7.8, 0.0, 6.4, 4.54);
      addLocalShelter('sh_gas_k', `${label} Kiosk`, x, y, z, rotY, -5.2, 5.2, -6.4, -1.4, 3.48);
    };

    // 4. Auto Garage (building_garage_enterable: 11.61 x 5.63 x 9.40m, twin +Z bays, +X side exit)
    const placeGarage = (
      x: number,
      z: number,
      rotY: number,
      label = 'Auto Garage',
      lootCategory: PoiCategory = 'armory'
    ) => {
      const y = getHeightAt(x, z);
      batcher.add('building_garage_enterable', x, y, z, rotY);
      reserveZone(x, z, 8.2);

      // Front +Z wall (Z=[3.95, 4.40]): Twin 3.60m open bays [-4.20, -0.60] & [+0.60, +4.20]
      addLocalBox(x, y, z, rotY, -5.5, -4.2, 0, 4.15, 3.95, 4.4, false, false);
      addLocalBox(x, y, z, rotY, -0.6, 0.6, 0, 4.15, 3.95, 4.4, false, false);
      addLocalBox(x, y, z, rotY, 4.2, 5.5, 0, 4.15, 3.95, 4.4, false, false);
      addLocalBox(x, y, z, rotY, -4.25, 4.25, 3.15, 4.15, 3.95, 4.4, false, true);
      // Right +X wall (X=[5.05, 5.50]): open 2.40m side exit Z=[-1.20, +1.20]
      addLocalBox(x, y, z, rotY, 5.05, 5.5, 0, 4.15, -4.4, -1.2, false, false);
      addLocalBox(x, y, z, rotY, 5.05, 5.5, 0, 4.15, 1.2, 4.4, false, false);
      addLocalBox(x, y, z, rotY, 5.05, 5.5, 2.85, 4.15, -1.25, 1.25, false, true);
      // Solid Left -X & Rear -Z walls
      addLocalBox(x, y, z, rotY, -5.5, -5.05, 0, 4.15, -4.4, 4.4, false, false);
      addLocalBox(x, y, z, rotY, -5.5, 5.5, 0, 4.15, -4.4, -3.95, false, false);
      // Interior workbench (-X) & freestanding steel parts rack (lowCover)
      addLocalBox(x, y, z, rotY, -5.0, -4.15, 0, 1.05, -3.4, 0.6, true, false);
      addLocalBox(x, y, z, rotY, -0.4, 2.2, 0, 1.15, -2.0, -1.25, true, false);
      // Pitched corrugated roof shelter (blocksOverhead: true)
      addLocalBox(x, y, z, rotY, -5.8, 5.8, 4.15, 5.63, -4.7, 4.7, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 9.4 : 11.6,
        d: swap ? 11.6 : 9.4,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_gar', label, x, y, z, rotY, -5.2, 5.2, -4.1, 4.1, 4.15);
    };

    // 5. Suburban Yard Fence Segment (yard_fence_segment: 6.00 x 1.85 x 0.35m)
    const placeYardFence = (x: number, z: number, rotY: number) => {
      const y = getHeightAt(x, z);
      batcher.add('yard_fence_segment', x, y, z, rotY);
      addLocalBox(x, y, z, rotY, -3.0, 3.0, 0, 1.85, -0.18, 0.18, false, false);
    };

    const placeFenceRun = (
      x0: number,
      z0: number,
      count: number,
      rotY: number,
      skipSet?: Set<number>
    ) => {
      const step = 6.0;
      const dx = Math.cos(rotY) * step;
      const dz = -Math.sin(rotY) * step;
      for (let i = 0; i < count; i++) {
        if (skipSet?.has(i)) continue;
        placeYardFence(x0 + dx * i, z0 + dz * i, rotY);
      }
    };

    // 6. Overhead Road Sign Gantry (road_sign_gantry: 16.00 x 8.20 x 1.80m, clear drive span 14.4m W x 6.2m H)
    const placeRoadSignGantry = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('road_sign_gantry', x, y, z, rotY);
      addLocalBox(x, y, z, rotY, -8.0, -7.2, 0, 7.55, -0.9, 0.9, false, false);
      addLocalBox(x, y, z, rotY, 7.2, 8.0, 0, 7.55, -0.9, 0.9, false, false);
      addLocalBox(x, y, z, rotY, -8.0, 8.0, 6.2, 8.2, -0.9, 0.9, false, true);
    };

    // Existing Enterable Storefront (14x10m)
    const placeStorefrontEnterable = (
      x: number,
      z: number,
      rotY: number,
      label = 'Storefront',
      lootCategory: PoiCategory = 'salvage'
    ) => {
      const y = getHeightAt(x, z);
      batcher.add('building_storefront_enterable', x, y, z, rotY);
      reserveZone(x, z, 9.2);

      addLocalBox(x, y, z, rotY, -7.0, -2.15, 0, 1.05, 4.4, 5.0, true, false);
      addLocalBox(x, y, z, rotY, 2.15, 7.0, 0, 1.05, 4.4, 5.0, true, false);
      addLocalBox(x, y, z, rotY, -2.85, -2.15, 0, 3.65, 4.3, 5.0, false, false);
      addLocalBox(x, y, z, rotY, 2.15, 2.85, 0, 3.65, 4.3, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -7.05, -6.1, 0, 3.65, 4.1, 5.05, false, false);
      addLocalBox(x, y, z, rotY, 6.1, 7.05, 0, 3.65, 4.1, 5.05, false, false);
      addLocalBox(x, y, z, rotY, -7.0, -1.25, 0, 3.65, -5.0, -4.4, false, false);
      addLocalBox(x, y, z, rotY, 1.25, 7.0, 0, 3.65, -5.0, -4.4, false, false);
      addLocalBox(x, y, z, rotY, -7.0, -6.4, 0, 3.65, -5.0, -1.45, false, false);
      addLocalBox(x, y, z, rotY, -7.0, -6.4, 0, 3.65, 1.45, 5.0, false, false);
      addLocalBox(x, y, z, rotY, 6.4, 7.0, 0, 3.65, -5.0, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -3.75, -3.05, 0, 3.65, -0.55, 0.15, false, false);
      addLocalBox(x, y, z, rotY, 3.05, 3.75, 0, 3.65, 0.05, 0.75, false, false);
      addLocalBox(x, y, z, rotY, 1.4, 5.0, 0, 1.15, -2.6, -1.8, true, false);
      addLocalBox(x, y, z, rotY, -7.15, 7.15, 3.55, 14.2, -5.15, 5.15, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      const bw = swap ? 10.2 : 14.2;
      const bd = swap ? 14.2 : 10.2;
      buildings.push({ x, z, w: bw, d: bd, rotY, enterable: true, lootCategory, label });
      addLocalShelter('sh_sf', label, x, y, z, rotY, -6.4, 6.4, -4.5, 4.5, 3.65);
    };

    const placeApartmentShell = (x: number, z: number, rotY: number, scaleY = 1.0) => {
      const y = getHeightAt(x, z);
      batcher.add('building_apartment_shell', x, y, z, rotY, [1, scaleY, 1]);
      reserveZone(x, z, 9.5);

      addLocalBox(x, y, z, rotY, -7.0, 7.0, 0, 22 * scaleY, -6.0, 3.0, false, true);
      for (const cx of [-6.4, -2.15, 2.15, 6.4]) {
        addLocalBox(x, y, z, rotY, cx - 0.5, cx + 0.5, 0, 4.2 * scaleY, 5.0, 6.0, false, false);
      }
      addLocalBox(x, y, z, rotY, -7.1, 7.1, 3.95 * scaleY, 22 * scaleY, 3.0, 6.15, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({ x, z, w: swap ? 12.4 : 14.4, d: swap ? 14.4 : 12.4, rotY, enterable: false });
    };

    const placeWarehouseEnterable = (
      x: number,
      z: number,
      rotY: number,
      label = 'Warehouse',
      lootCategory: PoiCategory = 'armory'
    ) => {
      const y = getHeightAt(x, z);
      batcher.add('building_warehouse_enterable', x, y, z, rotY);
      reserveZone(x, z, 12.2);

      for (const sz of [-6.75, 6.75]) {
        addLocalBox(x, y, z, rotY, -10.0, -2.55, 0, 6.0, sz - 0.3, sz + 0.3, false, false);
        addLocalBox(x, y, z, rotY, 2.55, 10.0, 0, 6.0, sz - 0.3, sz + 0.3, false, false);
        addLocalBox(x, y, z, rotY, -2.6, 2.6, 4.35, 6.1, sz - 0.3, sz + 0.3, false, true);
      }
      addLocalBox(x, y, z, rotY, -10.0, -9.4, 0, 6.0, -7.0, -1.35, false, false);
      addLocalBox(x, y, z, rotY, -10.0, -9.4, 0, 6.0, 1.35, 7.0, false, false);
      addLocalBox(x, y, z, rotY, -10.0, -9.4, 2.85, 6.0, -1.4, 1.4, false, true);
      addLocalBox(x, y, z, rotY, 9.4, 10.0, 0, 6.0, -7.0, 7.0, false, false);
      addLocalBox(x, y, z, rotY, 5.1, 7.7, 0, 1.18, -3.85, -2.55, true, false);
      addLocalBox(x, y, z, rotY, -7.4, -5.8, 0, 1.18, 1.7, 3.9, true, false);
      addLocalBox(x, y, z, rotY, -10.2, 10.2, 5.8, 9.1, -7.2, 7.2, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      const bw = swap ? 14.4 : 20.4;
      const bd = swap ? 20.4 : 14.4;
      buildings.push({ x, z, w: bw, d: bd, rotY, enterable: true, lootCategory, label });
      addLocalShelter('sh_wh', label, x, y, z, rotY, -9.5, 9.5, -6.5, 6.5, 5.8);
    };

    const placeOverpassSegment = (
      x: number,
      z: number,
      rotY: number,
      collapsedRamp = false
    ) => {
      const y = getHeightAt(x, z);
      if (!collapsedRamp) {
        batcher.add('overpass_deck_segment', x, y, z, rotY);
        addLocalBox(x, y, z, rotY, 3.3, 5.9, 0, 6.5, -4.95, -2.35, false, false);
        addLocalBox(x, y, z, rotY, 3.3, 5.9, 0, 6.5, 2.35, 4.95, false, false);
        addLocalBox(x, y, z, rotY, -9.2, 9.2, 6.4, 9.8, -7.0, 7.0, false, true);
        addLocalShelter('sh_ovp', 'Viaduct Overhang', x, y, z, rotY, -8.8, 8.8, -6.6, 6.6, 6.4);
      } else {
        const pitchRad = 0.27;
        batcher.add('overpass_deck_segment', x, y - 5.9, z, rotY, 1, undefined, 0, -pitchRad);
        addLocalBox(x, y, z, rotY, -8.5, 8.5, 0, 5.6, -7.0, -6.1, false, false);
        addLocalBox(x, y, z, rotY, -8.5, 8.5, 0, 5.6, 6.1, 7.0, false, false);
        terrain.addRamp({
          minX: x - 6.0,
          maxX: x + 6.0,
          minZ: z - 8.5,
          maxZ: z + 8.5,
          z0: z - 8.5,
          z1: z + 8.5,
          y0: y + 0.12,
          y1: y + 4.75,
        });
      }
    };

    const placeCathedralArchBay = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('cathedral_arch_bay', x, y, z, rotY);
      for (const sx of [-5.4, 5.4]) {
        for (const sz of [-3.7, 3.7]) {
          addLocalBox(x, y, z, rotY, sx - 1.05, sx + 1.05, 0, 18.0, sz - 1.05, sz + 1.05, false, false);
        }
      }
      for (const sx of [-8.6, 8.6]) {
        for (const sz of [-3.7, 3.7]) {
          addLocalBox(x, y, z, rotY, sx - 1.0, sx + 1.0, 0, 15.0, sz - 0.85, sz + 0.85, false, false);
        }
      }
      addLocalBox(x, y, z, rotY, -5.8, 5.8, 11.4, 18.0, -4.1, 4.1, false, true);
      addLocalShelter('sh_cath', 'Basilica Nave Vault', x, y, z, rotY, -5.2, 5.2, -4.2, 4.2, 11.4);
    };

    const placeCathedralFacade = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('cathedral_facade_west', x, y, z, rotY);
      addLocalBox(x, y, z, rotY, -12.1, -3.05, 0, 28.5, -3.2, 3.2, false, true);
      addLocalBox(x, y, z, rotY, 3.05, 12.1, 0, 22.5, -3.2, 3.2, false, true);
      addLocalBox(x, y, z, rotY, -3.2, 3.2, 6.4, 22.8, -3.1, 3.1, false, true);
      buildings.push({
        x,
        z,
        w: 24.0,
        d: 6.4,
        rotY,
        enterable: true,
        lootCategory: 'objective',
        label: 'Cathedral Westwork',
      });
    };

    // Instanced / Batched Props
    const placeCar = (x: number, z: number, rotY: number, burning = false) => {
      const y = getHeightAt(x, z);
      const tint = CAR_TINTS[Math.floor(rng() * CAR_TINTS.length)];
      batcher.add('ruined_car', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 3.0);
      addLocalBox(x, y, z, rotY, -1.02, 1.02, 0, 1.42, -2.25, 2.25, true, false, true);
      if (burning) {
        fireSites.push({ pos: new THREE.Vector3(x, y + 0.95, z), scale: 1.25, kind: 'vehicle' });
      }
    };

    const placeBus = (x: number, z: number, rotY: number, burning = false) => {
      const y = getHeightAt(x, z);
      const tint = rng() < 0.5 ? 0x3b4d5e : 0x5c5342;
      batcher.add('abandoned_bus', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 6.2);
      addLocalBox(x, y, z, rotY, -1.35, 1.35, 0, 3.15, -5.85, 5.85, false, false, true);
      if (burning) {
        fireSites.push({ pos: new THREE.Vector3(x, y + 1.5, z), scale: 1.55, kind: 'vehicle' });
      }
    };

    const placeContainer = (x: number, z: number, rotY: number, stacked = false, tintIdx?: number) => {
      const y = getHeightAt(x, z);
      const tint = CONTAINER_TINTS[tintIdx ?? Math.floor(rng() * CONTAINER_TINTS.length)];
      batcher.add('shipping_container', x, y, z, rotY, 1, tint);
      if (stacked) {
        const tint2 =
          CONTAINER_TINTS[
            (tintIdx !== undefined ? tintIdx + 2 : Math.floor(rng() * CONTAINER_TINTS.length)) %
              CONTAINER_TINTS.length
          ];
        batcher.add('shipping_container', x, y + 2.6, z, rotY + 0.04, 1, tint2);
      }
      reserveZone(x, z, 3.8);
      addLocalBox(x, y, z, rotY, -1.25, 1.25, 0, stacked ? 5.25 : 2.62, -3.08, 3.08, false, true);
    };

    const placeOpenContainer = (x: number, z: number, rotY: number, tintIdx?: number) => {
      const y = getHeightAt(x, z);
      const tint = CONTAINER_TINTS[tintIdx ?? Math.floor(rng() * CONTAINER_TINTS.length)];
      batcher.add('shipping_container_open', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 3.8);
      addLocalBox(x, y, z, rotY, -1.3, -1.06, 0, 2.62, -3.08, 3.08, false, false);
      addLocalBox(x, y, z, rotY, 1.06, 1.3, 0, 2.62, -3.08, 3.08, false, false);
      addLocalBox(x, y, z, rotY, -1.25, 1.25, 0, 2.62, -3.1, -2.85, false, false);
      addLocalBox(x, y, z, rotY, -1.25, 1.25, 2.42, 2.65, -3.08, 3.08, false, true);
      addLocalShelter('sh_cont', 'Freight Container', x, y, z, rotY, -1.1, 1.1, -2.8, 2.8, 2.45);
    };

    const placeSandbagBunker = (x: number, z: number, rotY: number) => {
      const y = getHeightAt(x, z);
      batcher.add('sandbag_bunker', x, y, z, rotY);
      reserveZone(x, z, 3.0);
      addLocalBox(x, y, z, rotY, -2.2, 2.2, 0, 1.18, -0.35, 0.85, true, false, true);
      addLocalBox(x, y, z, rotY, -2.1, 2.1, 2.0, 2.38, -1.3, 0.55, false, true, true);
    };

    const placeBarricade = (x: number, z: number, rotY: number) => {
      const y = getHeightAt(x, z);
      batcher.add('concrete_barricade', x, y, z, rotY);
      reserveZone(x, z, 2.0);
      addLocalBox(x, y, z, rotY, -1.58, 1.58, 0, 1.2, -0.45, 0.45, true, false, true);
    };

    const placeGantryCrane = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('gantry_crane_frame', x, y, z, rotY);
      addLocalBox(x, y, z, rotY, -10.8, -8.8, 0, 14.0, -3.6, 3.6, false, false);
      addLocalBox(x, y, z, rotY, 8.8, 10.8, 0, 14.0, -3.6, 3.6, false, false);
      addLocalBox(x, y, z, rotY, -10.8, 10.8, 9.8, 14.0, -2.8, 2.8, false, true);
    };

    const placeSpire = (x: number, z: number, scale = 1.0) => {
      const y = getHeightAt(x, z);
      batcher.add('alien_spire', x, y - 0.15, z, rng() * Math.PI * 2, scale);
      reserveZone(x, z, 5.5 * scale);
      addBoxCollider(x, z, 5.4 * scale, 5.4 * scale, y, y + 22 * scale, false, false);
    };

    const placeStreetlight = (x: number, z: number, rotY: number, bent = false) => {
      const y = getHeightAt(x, z);
      batcher.add('streetlight_pole', x, y, z, rotY, 1, undefined, bent ? 0.24 : 0, bent ? 0.15 : 0);
      addBoxCollider(x, z, 0.55, 0.55, y, y + 8.4, false, false);
    };

    const placeTrafficPole = (x: number, z: number, rotY: number) => {
      const y = getHeightAt(x, z);
      batcher.add('traffic_pole', x, y, z, rotY);
      addBoxCollider(x, z, 0.58, 0.58, y, y + 6.7, false, false);
    };

    const placeBurnBarrel = (x: number, z: number) => {
      const y = getHeightAt(x, z);
      batcher.add('burn_barrel', x, y, z, rng() * Math.PI * 2);
      addBoxCollider(x, z, 0.72, 0.72, y, y + 1.0, true, false);
      fireSites.push({ pos: new THREE.Vector3(x, y + 0.92, z), scale: 0.72, kind: 'barrel' });
    };

    const placeRubble = (x: number, z: number, scale = 1.0, withCollider = false) => {
      const y = getHeightAt(x, z);
      batcher.add('rubble_pile', x, y - 0.05, z, rng() * Math.PI * 2, scale);
      if (withCollider) {
        addBoxCollider(x, z, 2.8 * scale, 2.4 * scale, y, y + 1.0 * scale, true, false);
      }
    };

    const placeDeadTree = (x: number, z: number, scale = 1.0) => {
      const y = getHeightAt(x, z);
      batcher.add('dead_tree', x, y - 0.05, z, rng() * Math.PI * 2, scale);
      addBoxCollider(x, z, 0.75 * scale, 0.75 * scale, y, y + 6.0 * scale, false, false);
    };

    // Instanced Crate & Vault Builder (ZERO per-crate Meshes — ALL bodies merge into static world,
    // ALL lids render in 1 InstancedMesh, ALL LEDs render in 1 InstancedMesh = 2 draw calls TOTAL!)
    const placeCrate = (
      id: string,
      name: string,
      x: number,
      z: number,
      items: ItemStack[],
      opts?: {
        isObjective?: boolean;
        rarity?: MapLootCrate['rarity'];
        logId?: string;
        rotY?: number;
      }
    ): MapLootCrate => {
      const isObjective = Boolean(opts?.isObjective);
      const rarity: MapLootCrate['rarity'] =
        opts?.rarity ?? (isObjective ? 'objective' : 'common');

      const cr = new THREE.Group();
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      cr.position.copy(pos);
      cr.rotation.y = opts?.rotY ?? rng() * Math.PI * 2;
      root.add(cr);

      const lidProxy = new THREE.Object3D();
      lidProxy.name = 'Crate_Lid';
      lidProxy.position.copy(crateTpl.lidPos);
      cr.add(lidProxy);

      // Lightweight proxy material (never bound to a rendered Mesh -> 0 WebGL shader compiles!)
      // Read by crateLedInst.onBeforeRender so RaidManager's ledMat mutations sync automatically.
      const ledMat = new THREE.MeshStandardMaterial({
        color: isObjective
          ? 0x6af2ff
          : rarity === 'medical'
          ? 0x7bffb8
          : rarity === 'military'
          ? 0xffbe5c
          : 0xffb347,
        emissive: isObjective
          ? 0x28e6ff
          : rarity === 'medical'
          ? 0x2ef28a
          : rarity === 'military'
          ? 0xff9226
          : 0xff7b1c,
        emissiveIntensity: isObjective ? 4.5 : rarity === 'common' ? 2.7 : 3.2,
      });
      ownedMaterials.push(ledMat);

      instancedLootProxies.push({
        rootGroup: cr,
        lidProxy,
        ledProxyMat: ledMat,
        lastRotX: Number.NaN,
        lastEmissiveHex: -1,
        lastEmissiveIntensity: -1,
      });

      const crate: MapLootCrate = {
        id,
        name,
        pos,
        items,
        opened: false,
        searched: false,
        isObjective,
        rarity,
        logId: opts?.logId,
        mesh: cr,
        lidMesh: lidProxy,
        ledMat,
      };
      crates.push(crate);
      return crate;
    };

    const placeInteriorCrate = (
      bx: number,
      bz: number,
      bRotY: number,
      lx: number,
      lz: number,
      id: string,
      name: string,
      items: ItemStack[],
      opts?: {
        isObjective?: boolean;
        rarity?: MapLootCrate['rarity'];
        logId?: string;
        localRotY?: number;
      }
    ): MapLootCrate => {
      const [wx, wz] = localToWorld(bx, bz, bRotY, lx, lz);
      return placeCrate(id, name, wx, wz, items, {
        ...opts,
        rotY: bRotY + (opts?.localRotY ?? 0),
      });
    };

    const placeTerminal = (
      id: string,
      name: string,
      x: number,
      z: number,
      rotY: number,
      opts?: { unlocksVaultId?: string; hackDuration?: number; revealsMap?: boolean }
    ): MapTerminal => {
      const tm = new THREE.Group();
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      tm.position.copy(pos);
      tm.rotation.y = rotY;
      root.add(tm);

      // Lightweight proxy materials (never bound to a rendered Mesh -> 0 WebGL shader compiles!)
      // Synced by termScreenInst / termLedInst onBeforeRender when RaidManager hacks the terminal.
      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x56f0ff,
        emissive: 0x1ed8ff,
        emissiveIntensity: 3.2,
      });
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xffb347,
        emissive: 0xff7b1c,
        emissiveIntensity: 2.7,
      });
      ownedMaterials.push(screenMat, ledMat);

      instancedTerminalProxies.push({
        rootGroup: tm,
        screenProxyMat: screenMat,
        ledProxyMat: ledMat,
        lastScreenHex: -1,
        lastScreenIntensity: -1,
        lastLedHex: -1,
        lastLedIntensity: -1,
      });

      const term: MapTerminal = {
        id,
        name,
        pos,
        mesh: tm,
        screenMat,
        ledMat,
        hacked: false,
        hackDuration: opts?.hackDuration ?? 3.6,
        unlocksVaultId: opts?.unlocksVaultId,
        revealsMap: opts?.revealsMap ?? true,
      };
      terminals.push(term);
      return term;
    };

    const placeVault = (
      id: string,
      name: string,
      x: number,
      z: number,
      items: ItemStack[],
      opts?: {
        linkedTerminalId?: string;
        requiresKeycard?: boolean;
        breachDuration?: number;
        logId?: string;
        rotY?: number;
      }
    ): MapVault => {
      const vt = new THREE.Group();
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      vt.position.copy(pos);
      vt.rotation.y = opts?.rotY ?? 0;
      vt.scale.set(1.38, 1.32, 1.38);
      root.add(vt);

      const lidProxy = new THREE.Object3D();
      lidProxy.name = 'Crate_Lid';
      lidProxy.position.copy(crateTpl.lidPos);
      vt.add(lidProxy);

      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xff5a45,
        emissive: 0xff2b1c,
        emissiveIntensity: 4.2,
      });
      ownedMaterials.push(ledMat);

      instancedLootProxies.push({
        rootGroup: vt,
        lidProxy,
        ledProxyMat: ledMat,
        lastRotX: Number.NaN,
        lastEmissiveHex: -1,
        lastEmissiveIntensity: -1,
      });

      const vault: MapVault = {
        id,
        name,
        pos,
        items,
        locked: true,
        opened: false,
        breachDuration: opts?.breachDuration ?? 4.5,
        requiresKeycard: opts?.requiresKeycard ?? false,
        linkedTerminalId: opts?.linkedTerminalId,
        logId: opts?.logId,
        mesh: vt,
        lidMesh: lidProxy,
        ledMat,
      };
      vaults.push(vault);
      return vault;
    };

    const placeStoryLogNode = (
      logId: string,
      name: string,
      x: number,
      z: number
    ): MapStoryLogNode => {
      const grp = new THREE.Group();
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      grp.position.copy(pos);
      root.add(grp);

      const ledMat = new THREE.MeshStandardMaterial({
        color: 0x62f2ff,
        emissive: 0x22dcff,
        emissiveIntensity: 3.8,
      });
      ownedMaterials.push(ledMat);

      instancedLogOrbProxies.push({
        rootGroup: grp,
        ledProxyMat: ledMat,
        lastEmissiveHex: -1,
        lastEmissiveIntensity: -1,
      });

      const node: MapStoryLogNode = {
        id: `node_${logId}`,
        logId,
        name,
        pos,
        collected: false,
        mesh: grp,
        ledMat,
      };
      storyLogNodes.push(node);
      return node;
    };

    const placeExtract = (
      id: string,
      name: string,
      x: number,
      z: number,
      rotY = 0,
      isConduit = false,
      withSubwayCanopy = true
    ): MapExtractPoint => {
      const y = getHeightAt(x, z);
      if (withSubwayCanopy) {
        const sx = x - Math.sin(rotY) * 5.2;
        const sz = z - Math.cos(rotY) * 5.2;
        const sy = getHeightAt(sx, sz);
        batcher.add('subway_entrance', sx, sy, sz, rotY);
        addLocalBox(sx, sy, sz, rotY, -3.1, -2.55, 0, 1.3, -4.5, 4.5, true, false);
        addLocalBox(sx, sy, sz, rotY, 2.55, 3.1, 0, 1.3, -4.5, 4.5, true, false);
        addLocalBox(sx, sy, sz, rotY, -3.1, 3.1, 0, 3.2, -4.5, -3.8, false, false);
        addLocalBox(sx, sy, sz, rotY, -3.1, 3.1, 3.1, 4.0, -4.6, 4.6, false, true);
        reserveZone(sx, sz, 5.2);
      }

      const ex = new THREE.Group();
      const pos = new THREE.Vector3(x, y, z);
      ex.position.copy(pos);
      ex.rotation.y = rotY;
      root.add(ex);
      reserveZone(x, z, 4.0);

      const valveProxy = new THREE.Object3D();
      valveProxy.name = 'Valve_Wheel';
      valveProxy.position.copy(hatchTpl.valvePos);
      ex.add(valveProxy);

      instancedExtractValveProxies.push({
        rootGroup: ex,
        valveProxy,
        lastRotY: Number.NaN,
      });

      const localBeacon = new THREE.Vector3(1.55, 2.48, 1.1);
      localBeacon.applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY).add(pos);

      const pooledLightSlot = extractPoints.length === 0 ? 5 : undefined;
      if (pooledLightSlot !== undefined && renderer) {
        renderer.setPooledLight(
          pooledLightSlot,
          localBeacon,
          isConduit ? 0x2de0ff : 0x2ef586,
          6.0,
          24
        );
      }

      const ep: MapExtractPoint = {
        id,
        name,
        pos,
        mesh: ex,
        valveMesh: valveProxy,
        beaconPos: localBeacon,
        pooledLightSlot,
        isConduit,
        active: false,
        timer: chapter.extractDelaySec,
      };
      extractPoints.push(ep);
      return ep;
    };

    const addDistressSpot = (x: number, z: number, poiId: string) => {
      const poi = chapter.pois.find((p) => p.id === poiId) ?? chapter.pois[0];
      distressCacheSpots.push({
        pos: new THREE.Vector3(x, getHeightAt(x, z), z),
        poiId: poi?.id ?? poiId,
        poiName: poi?.name ?? poiId,
      });
    };

    const randomLoot = (tier: 'common' | 'military' | 'medical'): ItemStack[] => {
      if (tier === 'medical') {
        const items: ItemStack[] = [{ itemId: 'suture_kit', qty: 1 }];
        if (rng() < 0.72) items.push({ itemId: 'water_filter', qty: 1 });
        if (chapter.id !== 'prologue' && rng() < 0.25) items.push({ itemId: 'conduit_keycard', qty: 1 });
        return items;
      }
      if (tier === 'military') {
        const items: ItemStack[] = [
          { itemId: 'ammo_tin', qty: 1 },
          { itemId: rng() < 0.65 ? 'armor_plate' : 'scrap_alloy', qty: 1 },
        ];
        if (chapter.id !== 'prologue' && rng() < 0.22) items.push({ itemId: 'conduit_keycard', qty: 1 });
        return items;
      }
      const pool = ['scrap_alloy', 'water_filter', 'ammo_tin', 'suture_kit', 'armor_plate'];
      const picks: ItemStack[] = [];
      const count = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < count; i++) {
        const id = pool[Math.floor(rng() * (chapter.id === 'prologue' ? 3 : pool.length))];
        picks.push({ itemId: id, qty: 1 });
      }
      if (chapter.id !== 'prologue' && rng() < 0.18) {
        picks.push({ itemId: 'harmonic_core', qty: 1 });
      }
      return picks;
    };

    // =========================================================================
    // 3. QUARANTINE WALL PERIMETER (Batched quarantine_wall_segment.glb)
    // =========================================================================
    const wallSpan = 12.0;
    const wallCountPerSide = Math.ceil(size / wallSpan);
    const perimeterOffset = half - 1.5;
    for (let i = 0; i < wallCountPerSide; i++) {
      const offset = -half + wallSpan * 0.5 + i * wallSpan;
      if (Math.abs(offset) > half - 2.5) continue;
      batcher.add('quarantine_wall_segment', offset, getHeightAt(offset, -perimeterOffset), -perimeterOffset, 0);
      batcher.add('quarantine_wall_segment', offset, getHeightAt(offset, perimeterOffset), perimeterOffset, Math.PI);
      batcher.add('quarantine_wall_segment', -perimeterOffset, getHeightAt(-perimeterOffset, offset), offset, Math.PI / 2);
      batcher.add('quarantine_wall_segment', perimeterOffset, getHeightAt(perimeterOffset, offset), offset, -Math.PI / 2);
    }

    const decalBuilder = new MergedQuadBuilder();
    const sidewalkBuilder = new MergedQuadBuilder();
    const railBuilder = new MergedQuadBuilder();
    const waterBuilder = new MergedQuadBuilder();

    // =========================================================================
    // 4. ALL 5 MASSIVE MULTI-NEIGHBORHOOD OPEN-WORLD CHAPTERS (320m - 480m!)
    // =========================================================================
    let playerSpawn = new THREE.Vector3(0, 0, half - 36);
    let objectivePos = new THREE.Vector3(0, 0, 0);
    const harvesterSpawns: THREE.Vector3[][] = [];
    const stalkerSpawns: THREE.Vector3[] = [];
    const rivalSpawns: MapRivalSpawn[] = [];
    let patrolNodesSpec: Array<{
      id: string;
      x: number;
      z: number;
      isIntersection?: boolean;
      isPlaza?: boolean;
      districtId?: string;
    }> = [];
    let patrolEdges: Array<[string, string]> = [];

    if (chapter.theme === 'overpass') {
      // =======================================================================
      // PROLOGUE (320m) — SECTOR 04: HIGHWAY VIADUCT, CEDAR SUBURBS & CLINIC STRIP
      // POIs: pro_south_entry(0,120), pro_cedar_suburb(-88,36), pro_strip_clinic(88,24),
      //       pro_viaduct(0,-8), pro_north_toll(-6,-102), pro_metro_hatch(84,-108)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 124), 124);
      reserveZone(0, 124, 9.0);
      objectivePos = new THREE.Vector3(-4.5, getHeightAt(-4.5, -2), -2);

      // Multi-Neighborhood Road Network
      roads.push({ x: 0, z: 0, w: 24, d: 292, kind: 'highway' });
      roads.push({ x: -64, z: 10, w: 14, d: 224, kind: 'street' });
      roads.push({ x: -114, z: 10, w: 12, d: 196, kind: 'street' });
      roads.push({ x: 64, z: 10, w: 14, d: 224, kind: 'street' });
      roads.push({ x: 114, z: 10, w: 12, d: 196, kind: 'street' });
      roads.push({ x: 0, z: 80, w: 256, d: 14, kind: 'street' });
      roads.push({ x: 0, z: -60, w: 256, d: 14, kind: 'street' });
      roads.push({ x: 0, z: -110, w: 244, d: 14, kind: 'street' });

      // Highway Markings & Crosswalks
      decalBuilder.addTerrainStrip(0, -142, 0, 142, 0.72, 0.0, 0.25, 0.28, 0.035, getHeightAt, 48);
      decalBuilder.addTerrainStrip(-5.6, -142, -5.6, 142, 0.45, 0.25, 0.5, 0.16, 0.035, getHeightAt, 40);
      decalBuilder.addTerrainStrip(5.6, -142, 5.6, 142, 0.45, 0.25, 0.5, 0.16, 0.035, getHeightAt, 40);
      decalBuilder.addTerrainStrip(-11.2, -142, -11.2, 142, 0.48, 0.5, 0.75, 0.22, 0.035, getHeightAt, 40);
      decalBuilder.addTerrainStrip(11.2, -142, 11.2, 142, 0.48, 0.5, 0.75, 0.22, 0.035, getHeightAt, 40);
      decalBuilder.addTerrainStrip(-114, 80, 114, 80, 0.55, 0.0, 0.25, 0.24, 0.035, getHeightAt, 32);
      decalBuilder.addTerrainStrip(-114, -60, 114, -60, 0.55, 0.0, 0.25, 0.24, 0.035, getHeightAt, 32);
      decalBuilder.addTerrainStrip(-10, 96, 10, 96, 3.2, 0.75, 1.0, 0.1, 0.04, getHeightAt, 6, [0.5, 1.0]);
      decalBuilder.addTerrainStrip(-10, -86, 10, -86, 2.4, 0.75, 1.0, 0.1, 0.04, getHeightAt, 6, [0.0, 0.25]);

      // Raised Highway Sidewalks & Suburb Curbs
      sidewalkBuilder.addSlab(-14.2, 0, 3.8, 280, 0.18, 0.25, getHeightAt);
      sidewalkBuilder.addSlab(14.2, 0, 3.8, 280, 0.18, 0.25, getHeightAt);
      sidewalkBuilder.addSlab(-64, 18, 2.4, 120, 0.14, 0.25, getHeightAt);
      sidewalkBuilder.addSlab(64, 18, 2.4, 120, 0.14, 0.25, getHeightAt);

      // Central Highway Collapsed Viaduct + Overhead Sign Gantries
      placeRoadSignGantry(0, 94, 0);
      placeOverpassSegment(0, 34, Math.PI / 2, false);
      placeOverpassSegment(0, -4, Math.PI / 2, true);
      placeOverpassSegment(0, -40, Math.PI / 2, false);
      placeRoadSignGantry(0, -76, 0);

      // --- WEST NEIGHBORHOOD: CEDAR ROW SUBURB (8 Enterable Buildings!) ---
      const cedarHouses: Array<[number, number, number, string]> = [
        [-44, 58, -Math.PI / 2, 'Cedar Row #102'],
        [-44, 24, -Math.PI / 2, 'Cedar Row #104'],
        [-44, -12, -Math.PI / 2, 'Cedar Row #106'],
        [-86, 58, Math.PI / 2, 'Cedar Row #103'],
        [-86, 24, Math.PI / 2, 'Cedar Row #105'],
        [-86, -12, Math.PI / 2, 'Cedar Row #107'],
        [-134, 36, Math.PI / 2, 'Elm Lane Corner House'],
      ];
      cedarHouses.forEach(([hx, hz, hr, hName], idx) => {
        placeHouse(hx, hz, hr, hName, 'salvage');
        placeInteriorCrate(
          hx,
          hz,
          hr,
          -2.4,
          -2.0,
          `pro_cedar_${idx}`,
          `${hName} Stash`,
          idx === 4
            ? [{ itemId: 'conduit_keycard', qty: 1 }, { itemId: 'suture_kit', qty: 1 }]
            : randomLoot(idx % 3 === 0 ? 'medical' : 'common'),
          { rarity: idx % 3 === 0 ? 'medical' : 'common' }
        );
      });
      placeGarage(-86, -42, 0, 'Cedar Row Workshop', 'armory');
      placeInteriorCrate(-86, -42, 0, -2.4, -2.4, 'pro_cedar_gar', 'Workshop Tool Locker', randomLoot('military'), {
        rarity: 'military',
      });

      // Fenced Suburban Backyards & Alleys (open gates for flanking!)
      placeFenceRun(-34, 42, 2, Math.PI / 2);
      placeFenceRun(-34, 6, 2, Math.PI / 2);
      placeFenceRun(-96, 42, 2, Math.PI / 2);
      placeFenceRun(-96, 6, 2, Math.PI / 2);
      placeFenceRun(-124, 58, 3, 0, new Set([1]));
      placeFenceRun(-124, 14, 3, 0, new Set([1]));

      // --- EAST NEIGHBORHOOD: HIGHWAY STRIP & TRIAGE CLINIC (6 Enterable Buildings!) ---
      placeClinic(94, 24, -Math.PI / 2, 'Highway Triage Clinic', 'med');
      placeInteriorCrate(
        94,
        24,
        -Math.PI / 2,
        0.0,
        -3.2,
        'pro_clinic_med',
        'Triage Trauma Cabinet',
        [
          { itemId: 'suture_kit', qty: 2 },
          { itemId: 'water_filter', qty: 1 },
        ],
        { rarity: 'medical', logId: 'log_01' }
      );
      placeInteriorCrate(94, 24, -Math.PI / 2, -4.4, -3.2, 'pro_clinic_aid', 'Exam Room Supply Case', randomLoot('medical'), {
        rarity: 'medical',
      });

      placeGasStation(42, 50, Math.PI / 2, 'Route 4 Service Station', 'salvage');
      placeInteriorCrate(42, 50, Math.PI / 2, 0.3, -5.2, 'pro_gas_kiosk', 'Fuel Kiosk Register Box', randomLoot('common'), {
        rarity: 'common',
      });

      placeStorefrontEnterable(94, 58, -Math.PI / 2, 'Roadside Pharmacy', 'med');
      placeInteriorCrate(94, 58, -Math.PI / 2, -2.2, -2.2, 'pro_pharm', 'Pharmacy Counter Case', randomLoot('medical'), {
        rarity: 'medical',
      });

      placeStorefrontEnterable(94, -12, -Math.PI / 2, 'Strip Hardware Mart', 'salvage');
      placeInteriorCrate(94, -12, -Math.PI / 2, -2.2, -2.2, 'pro_hw', 'Hardware Salvage Crate', randomLoot('common'), {
        rarity: 'common',
      });

      placeGarage(42, 6, Math.PI / 2, 'Highway Auto Garage', 'armory');
      placeInteriorCrate(42, 6, Math.PI / 2, -2.4, -2.4, 'pro_east_gar', 'Mechanic Parts Cache', randomLoot('military'), {
        rarity: 'military',
      });

      placeHouse(134, 24, -Math.PI / 2, 'Clinic Caretaker House', 'med');
      placeInteriorCrate(134, 24, -Math.PI / 2, -2.4, -2.0, 'pro_care_hs', 'Caretaker Emergency Bag', randomLoot('medical'), {
        rarity: 'medical',
      });

      // --- NORTH TOLL CHECKPOINT & SUBURB CONDUIT (3 Enterable Buildings!) ---
      placeWarehouseEnterable(-42, -92, Math.PI / 2, 'North Toll Maintenance Depot', 'armory');
      placeInteriorCrate(-42, -92, Math.PI / 2, -4.5, -3.2, 'pro_toll_mil', 'Toll Armory Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeGarage(42, -92, -Math.PI / 2, 'Metro Tool Bay', 'armory');
      placeInteriorCrate(42, -92, -Math.PI / 2, -2.4, -2.4, 'pro_metro_bay', 'Transit Maintenance Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeHouse(-114, -84, 0, 'West Conduit Watchhouse', 'salvage');
      placeInteriorCrate(-114, -84, 0, -2.4, -2.0, 'pro_watch_hs', 'Watchhouse Stash', randomLoot('common'), {
        rarity: 'common',
      });

      // Outer Perimeter Apartment Shells framing the metropolitan horizon
      placeApartmentShell(-138, -130, 0, 0.95);
      placeApartmentShell(138, -130, 0, 1.0);
      placeApartmentShell(-138, 126, Math.PI, 0.9);
      placeApartmentShell(138, 126, Math.PI, 1.05);
      placeApartmentShell(-140, -34, Math.PI / 2, 0.92);
      placeApartmentShell(140, -34, -Math.PI / 2, 0.98);

      // Highway Convoy Pileup, Sandbag QZ Blockade, North Toll Checkpoint & Suburb Parked Cars
      placeSandbagBunker(-5.5, 102, 0);
      placeSandbagBunker(5.5, 102, 0);
      placeBarricade(-10.5, 104, 0.15);
      placeBarricade(10.5, 104, -0.15);
      placeBurnBarrel(-9.0, 108);
      placeBurnBarrel(9.0, 100);

      placeBus(4.0, 52, 0.25, true);
      placeBus(-4.2, -28, -0.22, false);
      placeCar(-7.2, 86, 0.2, false);
      placeCar(7.4, 70, -0.28, false);
      placeCar(-7.8, 22, 0.16, true);
      placeCar(8.0, 12, -0.35, false);
      placeCar(-7.4, -18, -0.2, false);
      placeCar(7.2, -50, 0.3, true);
      // Suburban & Strip parked cars
      placeCar(-54, 48, 0.05, false);
      placeCar(-74, 12, -0.1, false);
      placeCar(-104, 42, 0.12, false);
      placeCar(54, 34, -0.08, false);
      placeCar(76, 18, 0.14, true);
      placeCar(74, -24, -0.2, false);
      placeCar(-20, -104, 0.35, false);
      placeCar(22, -100, -0.3, true);

      placeBarricade(-4.5, 62, 0.1);
      placeBarricade(4.5, 18, -0.15);
      placeBarricade(-10, -96, 0.12);
      placeBarricade(10, -96, -0.12);
      placeSandbagBunker(-14, -106, 0);
      placeSandbagBunker(14, -106, 0);
      placeOpenContainer(-22, -118, 0, 1);
      placeOpenContainer(22, -118, Math.PI, 0);
      placeContainer(30, -124, Math.PI / 2, false, 2);

      for (const lz of [-124, -84, -44, -4, 36, 76, 116]) {
        placeStreetlight(-13.4, lz, Math.PI / 2, lz === -4);
        placeStreetlight(13.4, lz, -Math.PI / 2, lz === 36);
      }
      placeTrafficPole(-13, 86, 0);
      placeTrafficPole(13, 86, Math.PI);
      placeTrafficPole(-13, -54, 0);
      placeTrafficPole(13, -54, Math.PI);

      for (const [bx, bz] of [
        [-64, 72],
        [64, 72],
        [-18, -104],
        [18, -104],
        [78, -104],
        [-108, -112],
      ]) {
        placeBurnBarrel(bx, bz);
      }

      for (const [tx, tz] of [
        [-54, 72], [-74, 40], [-102, 2], [-128, 60], [-126, -12],
        [52, 72], [122, 48], [122, -2], [28, 22], [28, -28],
        [-28, -50], [28, -74], [-72, -122], [116, -84],
      ]) {
        placeDeadTree(tx, tz, 0.92 + rng() * 0.25);
      }
      for (let i = 0; i < 24; i++) {
        const rx = (rng() - 0.5) * 260;
        const rz = (rng() - 0.5) * 260;
        if (isSpaceFree(rx, rz, 3.5)) placeRubble(rx, rz, 0.9 + rng() * 0.35, false);
      }

      // Objective + Exterior Crates (total 22 crates: 16 indoors + 6 exterior!)
      placeCrate(
        'obj_bb',
        'Vanguard Two Fallen Pack',
        -4.5,
        -2,
        [
          { itemId: 'blackbox_01', qty: 1 },
          { itemId: 'scrap_alloy', qty: 2 },
          { itemId: 'ammo_tin', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_02', rotY: 0.4 }
      );
      placeCrate('pro_qz_mil', 'South QZ Checkpoint Munitions', 9.5, 98, randomLoot('military'), { rarity: 'military' });
      placeCrate('pro_ditch_salv', 'Highway Ditch Salvage Crate', 26, 16, randomLoot('common'), { rarity: 'common' });
      placeCrate('pro_toll_cont_w', 'North Toll Container Cache', -22, -118, randomLoot('military'), { rarity: 'military' });
      placeCrate('pro_toll_cont_e', 'East Siding Supply Box', 22, -118, randomLoot('common'), { rarity: 'common' });
      placeCrate('pro_backyard', 'Cedar Backyard Stash', -102, 24, randomLoot('common'), { rarity: 'common' });

      // 1 Field Terminal + 1 Locked Vault (inside North Toll Maintenance Depot!)
      placeTerminal('term_pro', 'Viaduct Telemetry Terminal', -20, 44, Math.PI / 2, {
        unlocksVaultId: 'vault_pro',
        hackDuration: 3.2,
      });
      const [vpx, vpz] = localToWorld(-42, -92, Math.PI / 2, 3.0, 2.2);
      placeVault(
        'vault_pro',
        'North Toll Armory Vault',
        vpx,
        vpz,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 1 },
          { itemId: 'scrap_alloy', qty: 2 },
        ],
        { linkedTerminalId: 'term_pro', breachDuration: 3.8, rotY: Math.PI / 2 }
      );

      // 2 Story Log Nodes matching storyLogs.ts district hints!
      const [l1x, l1z] = localToWorld(94, 24, -Math.PI / 2, 3.8, 2.2);
      placeStoryLogNode('log_01', 'NORAD Relay Recorder [log_01]', l1x, l1z);
      placeStoryLogNode('log_02', 'Vanguard Acoustic Tape [log_02]', 5.5, -6);

      // 2 Extraction Points (Metro Hatch 14 + West Suburb Conduit)
      placeExtract('ext_overpass', 'Metro Hatch 14', 84, -108, 0, false, true);
      placeExtract('ext_pro_west', 'West Suburb Conduit', -114, -124, Math.PI / 2, true, true);

      // Distress Cache Spots (6 distinct neighborhood pockets)
      addDistressSpot(-114, 52, 'pro_cedar_suburb');
      addDistressSpot(-64, -26, 'pro_cedar_suburb');
      addDistressSpot(114, 52, 'pro_strip_clinic');
      addDistressSpot(114, -30, 'pro_strip_clinic');
      addDistressSpot(-18, -76, 'pro_north_toll');
      addDistressSpot(64, -76, 'pro_metro_hatch');

      // Spawns: 1H / 2S / 4AR / 0IC — calm south insertion (Harvester > 220m north!)
      harvesterSpawns.push([
        new THREE.Vector3(0, getHeightAt(0, -110), -110),
        new THREE.Vector3(-64, getHeightAt(-64, -110), -110),
        new THREE.Vector3(-64, getHeightAt(-64, -60), -60),
        new THREE.Vector3(64, getHeightAt(64, -60), -60),
      ]);
      stalkerSpawns.push(
        new THREE.Vector3(-64, getHeightAt(-64, -60), -60),
        new THREE.Vector3(64, getHeightAt(64, -60), -60)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-64, getHeightAt(-64, 40), 40), faction: 'ash_runner' },
        { pos: new THREE.Vector3(64, getHeightAt(64, 40), 40), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-114, getHeightAt(-114, -16), -16), faction: 'ash_runner' },
        { pos: new THREE.Vector3(114, getHeightAt(114, -16), -16), faction: 'ash_runner' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(-64, getHeightAt(-64, 80), 80),
        new THREE.Vector3(64, getHeightAt(64, -60), -60)
      );

      // 17-Node Connected Street/Highway Patrol Graph (100% orthogonal street corridors)
      patrolNodesSpec = [
        { id: 'pro_s_hw', x: 0, z: 80, isIntersection: true, districtId: 'pro_south_entry' },
        { id: 'pro_s_w1', x: -64, z: 80, isIntersection: true, districtId: 'pro_cedar_suburb' },
        { id: 'pro_s_w2', x: -114, z: 80, districtId: 'pro_cedar_suburb' },
        { id: 'pro_s_e1', x: 64, z: 80, isIntersection: true, districtId: 'pro_strip_clinic' },
        { id: 'pro_s_e2', x: 114, z: 80, districtId: 'pro_strip_clinic' },
        { id: 'pro_m_w2', x: -114, z: 12, districtId: 'pro_cedar_suburb' },
        { id: 'pro_m_w1', x: -64, z: 12, isPlaza: true, districtId: 'pro_cedar_suburb' },
        { id: 'pro_m_hw', x: 0, z: 16, districtId: 'pro_viaduct' },
        { id: 'pro_m_e1', x: 64, z: 12, isPlaza: true, districtId: 'pro_strip_clinic' },
        { id: 'pro_m_e2', x: 114, z: 12, districtId: 'pro_strip_clinic' },
        { id: 'pro_n_w2', x: -114, z: -60, districtId: 'pro_cedar_suburb' },
        { id: 'pro_n_w1', x: -64, z: -60, isIntersection: true, districtId: 'pro_north_toll' },
        { id: 'pro_n_hw', x: 0, z: -60, isIntersection: true, districtId: 'pro_viaduct' },
        { id: 'pro_n_e1', x: 64, z: -60, isIntersection: true, districtId: 'pro_strip_clinic' },
        { id: 'pro_n_e2', x: 114, z: -60, districtId: 'pro_metro_hatch' },
        { id: 'pro_t_hw', x: 0, z: -110, isPlaza: true, districtId: 'pro_north_toll' },
        { id: 'pro_t_e1', x: 64, z: -110, isIntersection: true, districtId: 'pro_metro_hatch' },
      ];
      patrolEdges = [
        ['pro_s_w2', 'pro_s_w1'], ['pro_s_w1', 'pro_s_hw'], ['pro_s_hw', 'pro_s_e1'], ['pro_s_e1', 'pro_s_e2'],
        ['pro_s_w2', 'pro_m_w2'], ['pro_s_w1', 'pro_m_w1'], ['pro_s_hw', 'pro_m_hw'], ['pro_s_e1', 'pro_m_e1'], ['pro_s_e2', 'pro_m_e2'],
        ['pro_m_w2', 'pro_n_w2'], ['pro_m_w1', 'pro_n_w1'], ['pro_m_hw', 'pro_n_hw'], ['pro_m_e1', 'pro_n_e1'], ['pro_m_e2', 'pro_n_e2'],
        ['pro_n_w2', 'pro_n_w1'], ['pro_n_w1', 'pro_n_hw'], ['pro_n_hw', 'pro_n_e1'], ['pro_n_e1', 'pro_n_e2'],
        ['pro_n_hw', 'pro_t_hw'], ['pro_n_w1', 'pro_t_hw'], ['pro_t_hw', 'pro_t_e1'], ['pro_n_e1', 'pro_t_e1'],
      ];
    } else if (chapter.theme === 'avenue') {
      // =======================================================================
      // CHAPTER I (420m) — THE DROWNED DISTRICT
      // POIs: ch1_south_promenade(0,162), ch1_st_jude(-124,54), ch1_mercer_quarter(124,58),
      //       ch1_drowned_ave(0,4), ch1_precinct(126,-96), ch1_harbor_depot(-116,-104), ch1_north_metro(-8,-168)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 166), 166);
      reserveZone(0, 166, 9.5);
      objectivePos = new THREE.Vector3(-42, getHeightAt(-42, 14), 14);

      // Multi-Neighborhood Street Grid
      roads.push({ x: 0, z: 0, w: 30, d: 384, kind: 'highway' });
      roads.push({ x: -92, z: 0, w: 16, d: 320, kind: 'street' });
      roads.push({ x: -156, z: 0, w: 14, d: 296, kind: 'street' });
      roads.push({ x: 92, z: 0, w: 16, d: 320, kind: 'street' });
      roads.push({ x: 156, z: 0, w: 14, d: 296, kind: 'street' });
      roads.push({ x: 0, z: 126, w: 348, d: 16, kind: 'street' });
      roads.push({ x: 0, z: 0, w: 348, d: 16, kind: 'street' });
      roads.push({ x: 0, z: -126, w: 348, d: 16, kind: 'street' });

      // Flooded Central Boulevard & West Canal Water Sheet (merged into 1 draw call!)
      waterZones.push({ x: 0, z: 0, w: 28, d: 256 });
      waterZones.push({ x: -156, z: -15, w: 14, d: 220 });
      waterBuilder.addFlatRect(0, 0, 29, 260, -0.18, 0.08);
      waterBuilder.addFlatRect(-156, -15, 13, 224, -0.2, 0.08);

      // Road Markings Atlas + Overhead Sign Gantries
      decalBuilder.addTerrainStrip(0, -184, 0, 184, 0.75, 0.0, 0.25, 0.25, 0.04, getHeightAt, 52);
      decalBuilder.addTerrainStrip(-7.5, -184, -7.5, 184, 0.45, 0.25, 0.5, 0.16, 0.04, getHeightAt, 44);
      decalBuilder.addTerrainStrip(7.5, -184, 7.5, 184, 0.45, 0.25, 0.5, 0.16, 0.04, getHeightAt, 44);
      decalBuilder.addTerrainStrip(-156, 126, 156, 126, 0.6, 0.0, 0.25, 0.24, 0.04, getHeightAt, 36);
      decalBuilder.addTerrainStrip(-156, 0, 156, 0, 0.6, 0.0, 0.25, 0.24, 0.04, getHeightAt, 36);
      decalBuilder.addTerrainStrip(-156, -126, 156, -126, 0.6, 0.0, 0.25, 0.24, 0.04, getHeightAt, 36);
      decalBuilder.addTerrainStrip(-12, 114, 12, 114, 3.4, 0.75, 1.0, 0.1, 0.04, getHeightAt, 6, [0.5, 1.0]);
      decalBuilder.addTerrainStrip(-12, -114, 12, -114, 3.4, 0.75, 1.0, 0.1, 0.04, getHeightAt, 6, [0.5, 1.0]);

      sidewalkBuilder.addSlab(-20.0, 0, 8.0, 364, 0.18, 0.25, getHeightAt);
      sidewalkBuilder.addSlab(20.0, 0, 8.0, 364, 0.18, 0.25, getHeightAt);

      placeRoadSignGantry(0, 112, 0);
      placeOverpassSegment(0, -24, 0, false);
      placeRoadSignGantry(0, -112, 0);
      placeRoadSignGantry(-92, 0, Math.PI / 2);
      placeRoadSignGantry(92, 0, Math.PI / 2);

      // --- 1. ST. JUDE MEDICAL ROW (West, 7 Enterable Buildings) ---
      placeClinic(-124, 72, 0, 'St. Jude Urgent Care', 'med');
      placeInteriorCrate(-124, 72, 0, 0.0, -3.2, 'ch1_med_1', 'Urgent Care Trauma Locker', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeInteriorCrate(-124, 72, 0, -4.4, -3.2, 'ch1_med_2', 'St. Jude Triage Box', [
        { itemId: 'suture_kit', qty: 2 },
        { itemId: 'water_filter', qty: 1 },
      ], { rarity: 'medical', logId: 'log_03' });

      placeClinic(-124, 34, Math.PI, 'St. Jude Surgical Wing', 'med');
      placeInteriorCrate(-124, 34, Math.PI, 0.0, -3.2, 'ch1_med_3', 'Surgical Supply Case', randomLoot('medical'), {
        rarity: 'medical',
      });

      placeStorefrontEnterable(-62, 86, -Math.PI / 2, 'Canal Pharmacy', 'med');
      placeInteriorCrate(-62, 86, -Math.PI / 2, -2.2, -2.2, 'ch1_pharm_1', 'Pharmacy Stock Crate', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeStorefrontEnterable(-62, 42, -Math.PI / 2, 'Midtown Apothecary', 'med');
      placeInteriorCrate(-62, 42, -Math.PI / 2, -2.2, -2.2, 'ch1_pharm_2', 'Apothecary Med Case', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeStorefrontEnterable(-180, 56, Math.PI / 2, 'West Triage Annex', 'med');
      placeInteriorCrate(-180, 56, Math.PI / 2, -2.2, -2.2, 'ch1_pharm_3', 'Canal Triage Case', randomLoot('medical'), {
        rarity: 'medical',
      });

      placeHouse(-124, 102, 0, 'Doctors Row Residence', 'med');
      placeInteriorCrate(-124, 102, 0, -2.4, -2.0, 'ch1_doc_hs', 'Physician Home Kit', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'suture_kit', qty: 1 },
      ], { rarity: 'medical' });
      placeHouse(-62, 108, -Math.PI / 2, 'Promenade Corner House', 'salvage');
      placeInteriorCrate(-62, 108, -Math.PI / 2, -2.4, -2.0, 'ch1_prom_hs', 'Corner House Stash', randomLoot('common'));

      // --- 2. MERCER RESIDENTIAL QUARTER (East, 11 Enterable Buildings) ---
      const mercerHouses: Array<[number, number, number, string]> = [
        [62, 96, Math.PI / 2, 'Mercer Townhouse #12'],
        [62, 62, Math.PI / 2, 'Mercer Townhouse #14'],
        [62, 28, Math.PI / 2, 'Mercer Townhouse #16'],
        [124, 96, -Math.PI / 2, 'Mercer Townhouse #21'],
        [124, 62, -Math.PI / 2, 'Mercer Townhouse #23'],
        [124, 28, -Math.PI / 2, 'Mercer Townhouse #25'],
        [182, 86, -Math.PI / 2, 'East Alley House #31'],
        [182, 46, -Math.PI / 2, 'East Alley House #33'],
      ];
      mercerHouses.forEach(([hx, hz, hr, hName], idx) => {
        placeHouse(hx, hz, hr, hName, 'salvage');
        placeInteriorCrate(
          hx,
          hz,
          hr,
          -2.4,
          -2.0,
          `ch1_mercer_${idx}`,
          `${hName} Cache`,
          idx === 3
            ? [{ itemId: 'conduit_keycard', qty: 1 }, { itemId: 'ammo_tin', qty: 1 }]
            : randomLoot(idx % 4 === 0 ? 'medical' : 'common'),
          { rarity: idx % 4 === 0 ? 'medical' : 'common' }
        );
      });
      placeGarage(124, 152, 0, 'Mercer Auto Bay', 'armory');
      placeInteriorCrate(124, 152, 0, -2.4, -2.4, 'ch1_mgar_1', 'Mercer Garage Locker', randomLoot('military'), {
        rarity: 'military',
      });
      placeGarage(182, 16, -Math.PI / 2, 'East Alley Garage', 'salvage');
      placeInteriorCrate(182, 16, -Math.PI / 2, -2.4, -2.4, 'ch1_mgar_2', 'Alley Mechanic Crate', randomLoot('common'));
      placeStorefrontEnterable(62, -26, Math.PI / 2, 'Mercer Corner Market', 'salvage');
      placeInteriorCrate(62, -26, Math.PI / 2, -2.2, -2.2, 'ch1_mkt', 'Corner Market Pantry', randomLoot('common'));

      // Mercer Suburban Yard Fences
      placeFenceRun(50, 78, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(134, 78, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(134, 44, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(170, 66, 2, 0);

      // --- 3. 4TH PRECINCT & GAS DEPOT (NE, 5 Enterable Buildings) ---
      placeGasStation(124, -62, 0, '4th Precinct Fuel Depot', 'salvage');
      placeInteriorCrate(124, -62, 0, 0.3, -5.2, 'ch1_gas', 'Depot Kiosk Stash', randomLoot('common'));
      placeWarehouseEnterable(126, -100, Math.PI, '4th Precinct Armory Hall', 'armory');
      placeInteriorCrate(126, -100, Math.PI, -4.5, -3.0, 'ch1_prec_mil', 'Precinct Riot Locker', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(62, -64, Math.PI / 2, 'Precinct Evidence Annex', 'armory');
      placeInteriorCrate(62, -64, Math.PI / 2, -2.2, -2.2, 'ch1_evid', 'Evidence Room Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(62, -102, Math.PI / 2, 'Municipal Dispatch Shop', 'salvage');
      placeInteriorCrate(62, -102, Math.PI / 2, -2.2, -2.2, 'ch1_disp', 'Dispatch Equipment Crate', randomLoot('common'));
      placeGarage(182, -96, -Math.PI / 2, 'Patrol Motor Pool', 'armory');
      placeInteriorCrate(182, -96, -Math.PI / 2, -2.4, -2.4, 'ch1_mpool', 'Patrol Trunk Armory', randomLoot('military'), {
        rarity: 'military',
      });

      // --- 4. HARBORFRONT WAREHOUSE & NW (5 Enterable Buildings) ---
      placeWarehouseEnterable(-124, -64, 0, 'Harbor Freight Shed A', 'salvage');
      placeInteriorCrate(-124, -64, 0, 4.0, 2.2, 'ch1_harb_a', 'Dockside Cargo Crate', randomLoot('common'));
      placeWarehouseEnterable(-124, -102, Math.PI, 'Harbor Freight Shed B', 'armory');
      placeInteriorCrate(-124, -102, Math.PI, 4.0, 2.2, 'ch1_harb_b', 'Harbor Contraband Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(-62, -56, -Math.PI / 2, 'Dockside Customs Office', 'salvage');
      placeInteriorCrate(-62, -56, -Math.PI / 2, -2.2, -2.2, 'ch1_cust', 'Customs Seizure Box', randomLoot('common'));
      placeStorefrontEnterable(-62, -98, -Math.PI / 2, 'Scrubber Control Annex', 'objective');
      placeInteriorCrate(-62, -98, -Math.PI / 2, -2.2, -2.2, 'ch1_scrub_aux', 'Municipal Relay Parts', randomLoot('military'), {
        rarity: 'military',
      });
      placeGarage(-182, -88, Math.PI / 2, 'Pier Maintenance Garage', 'salvage');
      placeInteriorCrate(-182, -88, Math.PI / 2, -2.4, -2.4, 'ch1_pier_gar', 'Pier Tool Locker', randomLoot('common'));

      // --- 5. DROWNED CENTRAL AVENUE ARCADE (2 Enterable Buildings — Objective Relays!) ---
      placeStorefrontEnterable(-42, 14, Math.PI / 2, 'Flooded Arcade West', 'objective');
      placeStorefrontEnterable(42, -26, -Math.PI / 2, 'Civic Relay Office', 'objective');

      // Objective Crates (2 Atmos Scrubber Relays inside Central Avenue buildings!)
      placeInteriorCrate(
        -42,
        14,
        Math.PI / 2,
        -2.0,
        -2.2,
        'relay_1',
        'Municipal Scrubber Vault A',
        [
          { itemId: 'scrubber_relay', qty: 1 },
          { itemId: 'scrap_alloy', qty: 2 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_03' }
      );
      placeInteriorCrate(
        42,
        -26,
        -Math.PI / 2,
        -2.0,
        -2.2,
        'relay_2',
        'Municipal Scrubber Vault B',
        [
          { itemId: 'scrubber_relay', qty: 1 },
          { itemId: 'armor_plate', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_04' }
      );

      // Exterior Crates (total = 34 crates: 29 indoors + 5 exterior!)
      placeCrate('ch1_ext_convoy', 'Flooded Bus Supply Case', -9, 32, randomLoot('common'));
      placeCrate('ch1_ext_prom', 'South Canal Staging Crate', 18, 144, randomLoot('military'), { rarity: 'military' });
      placeCrate('ch1_ext_amb', 'St. Jude Ambulance Crate', -106, 54, randomLoot('medical'), { rarity: 'medical' });
      placeCrate('ch1_ext_prec', '4th Precinct Barricade Box', 102, -82, randomLoot('military'), { rarity: 'military' });
      placeCrate('ch1_ext_harb', 'Harbor Dock Container Cache', -102, -148, randomLoot('common'));

      // Outer City Skyline Apartment Shells
      for (const [ax, az, ar, sy] of [
        [-184, 152, 0, 1.0], [184, 152, 0, 1.05], [-184, -156, Math.PI, 1.08], [184, -156, Math.PI, 0.96],
        [-64, 168, Math.PI, 0.92], [64, 168, Math.PI, 0.95], [-64, -168, 0, 1.0], [64, -168, 0, 1.04],
        [-184, 108, Math.PI / 2, 0.9], [184, -142, -Math.PI / 2, 0.98],
      ]) {
        placeApartmentShell(ax, az, ar, sy);
      }

      // Vehicles, Buses, Sandbags, Barricades, Streetlights, Burn Barrels, Trees
      placeBus(-5, 42, 0.18, true);
      placeBus(6, -42, -0.22, false);
      placeBus(-92, 62, 0.14, false);
      placeBus(92, -38, -0.18, true);
      for (const [cx, cz, cr, burn] of [
        [-9, 98, 0.2, false], [9, 76, -0.28, true], [8, 16, 0.12, false],
        [-8, -8, -0.24, false], [-9, -66, 0.3, true], [9, -86, -0.18, false],
        [-78, 126, 1.48, false], [78, 126, 1.62, false], [-108, 42, 0.25, false],
        [108, 76, -0.3, false], [142, 42, 0.15, true], [-142, -42, -0.2, false],
        [142, -42, 0.22, false], [-78, -126, 1.5, true], [78, -126, 1.6, false],
        [44, 142, -0.35, false], [-44, 142, 0.32, false], [108, -144, 0.2, false],
      ] as [number, number, number, boolean][]) {
        placeCar(cx, cz, cr, burn);
      }

      placeSandbagBunker(-18, 146, 0);
      placeSandbagBunker(18, 146, 0);
      placeSandbagBunker(104, -76, -Math.PI / 2);
      placeSandbagBunker(-104, -84, Math.PI / 2);
      for (const [bx, bz, br] of [
        [-12, 138, 0], [12, 138, 0], [-14, 58, Math.PI / 2], [14, 58, Math.PI / 2],
        [-14, -58, Math.PI / 2], [14, -58, Math.PI / 2], [104, -92, 0], [-104, 52, 0],
        [-28, -148, 0.2], [28, -148, -0.2],
      ]) {
        placeBarricade(bx, bz, br);
      }
      placeOpenContainer(-102, -148, 0, 0);
      placeContainer(-92, -152, Math.PI / 2, true, 1);

      for (const lz of [-160, -108, -56, -12, 40, 92, 144]) {
        placeStreetlight(-17.0, lz, Math.PI / 2, lz === -56);
        placeStreetlight(17.0, lz, -Math.PI / 2, lz === 40);
      }
      for (const [tx, tz] of [[-16, 118], [16, 118], [-16, -8], [16, -8], [-16, -118], [16, -118]]) {
        placeTrafficPole(tx, tz, tx < 0 ? 0 : Math.PI);
      }
      for (const [bx, bz] of [
        [-22, 148], [22, 148], [-106, 62], [106, 62], [108, -86], [-108, -86], [-16, -162], [16, -162],
      ]) {
        placeBurnBarrel(bx, bz);
      }
      for (const [tx, tz] of [
        [-142, 86], [-142, 22], [142, 112], [142, 12], [142, -26],
        [-42, 72], [42, 72], [-42, -72], [42, -72], [-142, -142], [142, -142],
      ]) {
        placeDeadTree(tx, tz, 0.9 + rng() * 0.28);
      }
      for (let i = 0; i < 30; i++) {
        const rx = (rng() - 0.5) * 350;
        const rz = (rng() - 0.5) * 350;
        if (isSpaceFree(rx, rz, 3.6)) placeRubble(rx, rz, 0.9 + rng() * 0.4, false);
      }

      // 2 Field Terminals & 2 Locked Vaults
      const [t1x, t1z] = localToWorld(-124, -64, 0, -4.5, -2.5);
      placeTerminal('term_ch1_harbor', 'Harborfront Telemetry Terminal', t1x, t1z, 0, {
        unlocksVaultId: 'vault_ch1_precinct',
        hackDuration: 3.6,
      });
      const [t2x, t2z] = localToWorld(-124, 72, 0, 4.2, -2.8);
      placeTerminal('term_ch1_med', 'St. Jude Security Console', t2x, t2z, 0, {
        unlocksVaultId: 'vault_ch1_harbor',
        hackDuration: 3.4,
      });

      const [v1x, v1z] = localToWorld(126, -100, Math.PI, 4.5, -2.5);
      placeVault(
        'vault_ch1_precinct',
        '4th Precinct Armory Vault',
        v1x,
        v1z,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch1_harbor', requiresKeycard: true, breachDuration: 4.5, rotY: Math.PI }
      );
      const [v2x, v2z] = localToWorld(-124, -102, Math.PI, -4.5, -2.5);
      placeVault(
        'vault_ch1_harbor',
        'Harborfront Manifest Vault',
        v2x,
        v2z,
        [
          { itemId: 'suture_kit', qty: 2 },
          { itemId: 'armor_plate', qty: 1 },
          { itemId: 'scrap_alloy', qty: 3 },
        ],
        { linkedTerminalId: 'term_ch1_med', requiresKeycard: false, breachDuration: 4.2, rotY: Math.PI }
      );

      // 2 Story Logs matching storyLogs.ts
      placeStoryLogNode('log_03', 'Scavenger Arcade Log [log_03]', -112, 54);
      placeStoryLogNode('log_04', 'Station 14 Atmospheric Log [log_04]', 18, 12);

      // 3 Extraction Points (North Metro Conduit + West Canal Hatch + East Alley Conduit)
      placeExtract('ext_ch1_north', 'Flooded Metro Conduit', -8, -168, 0, false, true);
      placeExtract('ext_ch1_west', 'West Canal Hatch', -182, -22, Math.PI / 2, true, true);
      placeExtract('ext_ch1_east', 'East Alley Conduit', 182, -26, -Math.PI / 2, true, true);

      // 8 Distress Cache Spots across all 7 districts
      addDistressSpot(-156, 86, 'ch1_st_jude');
      addDistressSpot(-92, 32, 'ch1_st_jude');
      addDistressSpot(156, 108, 'ch1_mercer_quarter');
      addDistressSpot(92, 32, 'ch1_mercer_quarter');
      addDistressSpot(0, -64, 'ch1_drowned_ave');
      addDistressSpot(156, -64, 'ch1_precinct');
      addDistressSpot(-156, -126, 'ch1_harbor_depot');
      addDistressSpot(44, -164, 'ch1_north_metro');

      // Spawns: 1H / 4S / 8AR / 0IC — all pairwise >= 44m, player >= 75m!
      harvesterSpawns.push([
        new THREE.Vector3(0, getHeightAt(0, -64), -64),
        new THREE.Vector3(-92, getHeightAt(-92, -64), -64),
        new THREE.Vector3(-92, getHeightAt(-92, 0), 0),
        new THREE.Vector3(92, getHeightAt(92, 0), 0),
      ]);
      stalkerSpawns.push(
        new THREE.Vector3(-92, getHeightAt(-92, 0), 0),
        new THREE.Vector3(92, getHeightAt(92, 0), 0),
        new THREE.Vector3(-92, getHeightAt(-92, -126), -126),
        new THREE.Vector3(92, getHeightAt(92, -126), -126)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-92, getHeightAt(-92, 126), 126), faction: 'ash_runner' },
        { pos: new THREE.Vector3(92, getHeightAt(92, 126), 126), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-156, getHeightAt(-156, 62), 62), faction: 'ash_runner' },
        { pos: new THREE.Vector3(156, getHeightAt(156, 62), 62), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-156, getHeightAt(-156, -64), -64), faction: 'ash_runner' },
        { pos: new THREE.Vector3(156, getHeightAt(156, -64), -64), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-42, getHeightAt(-42, -126), -126), faction: 'ash_runner' },
        { pos: new THREE.Vector3(42, getHeightAt(42, -126), -126), faction: 'ash_runner' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(0, getHeightAt(0, 62), 62),
        new THREE.Vector3(92, getHeightAt(92, -64), -64),
        new THREE.Vector3(-92, getHeightAt(-92, 62), 62)
      );

      // 20-Node Connected 5x4 Street & Avenue Patrol Graph
      const xs = [-156, -92, 0, 92, 156];
      const zs = [126, 0, -64, -126];
      const distName = (ix: number, iz: number): string => {
        if (iz === 0) return ix === 2 ? 'ch1_south_promenade' : ix < 2 ? 'ch1_st_jude' : 'ch1_mercer_quarter';
        if (iz === 1) return ix === 2 ? 'ch1_drowned_ave' : ix < 2 ? 'ch1_st_jude' : 'ch1_mercer_quarter';
        if (iz === 2) return ix === 2 ? 'ch1_drowned_ave' : ix < 2 ? 'ch1_harbor_depot' : 'ch1_precinct';
        return ix === 2 ? 'ch1_north_metro' : ix < 2 ? 'ch1_harbor_depot' : 'ch1_precinct';
      };
      for (let iz = 0; iz < zs.length; iz++) {
        for (let ix = 0; ix < xs.length; ix++) {
          const id = `ch1_n_${ix}_${iz}`;
          patrolNodesSpec.push({
            id,
            x: xs[ix],
            z: zs[iz],
            isIntersection: ix === 1 || ix === 2 || ix === 3,
            isPlaza: ix === 2 && (iz === 1 || iz === 3),
            districtId: distName(ix, iz),
          });
          if (ix > 0 && iz !== 2) patrolEdges.push([`ch1_n_${ix - 1}_${iz}`, id]);
          if (iz > 0) patrolEdges.push([`ch1_n_${ix}_${iz - 1}`, id]);
        }
      }
    } else if (chapter.theme === 'depot') {
      // =======================================================================
      // CHAPTER II (440m) — RUSTYARD & MILLTOWN
      // POIs: ch2_south_gate(0,174), ch2_milltown(-138,48), ch2_container_yard(0,6),
      //       ch2_scrap_basin(142,42), ch2_foundry(-86,-128), ch2_signal_tower(126,-116), ch2_rail_conduit(8,-178)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 178), 178);
      reserveZone(0, 178, 9.5);
      objectivePos = new THREE.Vector3(-68, getHeightAt(-68, -118), -118);

      // Rail Yard & Surrounding Neighborhood Road Grid
      roads.push({ x: -24, z: -10, w: 8, d: 336, kind: 'rail' });
      roads.push({ x: 24, z: -10, w: 8, d: 336, kind: 'rail' });
      roads.push({ x: 0, z: 0, w: 14, d: 384, kind: 'street' });
      roads.push({ x: -102, z: 0, w: 16, d: 344, kind: 'street' });
      roads.push({ x: -162, z: 0, w: 14, d: 312, kind: 'street' });
      roads.push({ x: 102, z: 0, w: 16, d: 344, kind: 'street' });
      roads.push({ x: 162, z: 0, w: 14, d: 312, kind: 'street' });
      roads.push({ x: 0, z: 136, w: 368, d: 16, kind: 'street' });
      roads.push({ x: 0, z: 64, w: 368, d: 14, kind: 'street' });
      roads.push({ x: 0, z: -16, w: 368, d: 14, kind: 'street' });
      roads.push({ x: 0, z: -86, w: 368, d: 16, kind: 'street' });
      roads.push({ x: 0, z: -154, w: 368, d: 16, kind: 'street' });

      // Twin Merged Steel Railroad Tracks & Timber Sleepers (0 extra draw calls — merges into pbr_rusted_metal!)
      for (const railX of [-24, 24]) {
        railBuilder.addTerrainStrip(railX - 0.85, -172, railX - 0.85, 148, 0.18, 0, 1, 0.5, 0.08, getHeightAt, 48);
        railBuilder.addTerrainStrip(railX + 0.85, -172, railX + 0.85, 148, 0.18, 0, 1, 0.5, 0.08, getHeightAt, 48);
        for (let rz = -170; rz <= 146; rz += 2.2) {
          railBuilder.addTerrainStrip(railX - 1.38, rz, railX + 1.38, rz, 0.24, 0, 1, 1, 0.04, getHeightAt, 1);
        }
      }
      decalBuilder.addTerrainStrip(-162, 136, 162, 136, 0.55, 0.0, 0.25, 0.24, 0.04, getHeightAt, 32);
      decalBuilder.addTerrainStrip(-162, -86, 162, -86, 0.55, 0.0, 0.25, 0.24, 0.04, getHeightAt, 32);
      placeRoadSignGantry(0, 128, 0);
      placeRoadSignGantry(0, -148, 0);

      // 3 Towering Freight Gantry Cranes straddling the twin rail beds!
      placeGantryCrane(-24, 54, 0);
      placeGantryCrane(24, 4, 0);
      placeGantryCrane(-24, -46, 0);

      // --- 1. MILLWORKERS' HOUSING (West, 11 Enterable Buildings) ---
      const millHouses: Array<[number, number, number, string]> = [
        [-74, 108, -Math.PI / 2, 'Mill Row #1'],
        [-74, 82, -Math.PI / 2, 'Mill Row #3'],
        [-74, 34, -Math.PI / 2, 'Mill Row #5'],
        [-74, 6, -Math.PI / 2, 'Mill Row #7'],
        [-132, 108, Math.PI / 2, 'Mill Row #2'],
        [-132, 82, Math.PI / 2, 'Mill Row #4'],
        [-132, 34, Math.PI / 2, 'Mill Row #6'],
        [-132, 6, Math.PI / 2, 'Mill Row #8'],
        [-192, 48, Math.PI / 2, 'West Mill Foreman House'],
      ];
      millHouses.forEach(([hx, hz, hr, hName], idx) => {
        placeHouse(hx, hz, hr, hName, 'salvage');
        placeInteriorCrate(
          hx,
          hz,
          hr,
          -2.4,
          -2.0,
          `ch2_mill_${idx}`,
          `${hName} Cache`,
          idx === 2
            ? [{ itemId: 'conduit_keycard', qty: 1 }, { itemId: 'suture_kit', qty: 1 }]
            : randomLoot(idx % 3 === 0 ? 'medical' : 'common'),
          { rarity: idx % 3 === 0 ? 'medical' : 'common' }
        );
      });
      placeClinic(-132, 152, 0, 'Milltown Union Clinic', 'med');
      placeInteriorCrate(-132, 152, 0, 0.0, -3.2, 'ch2_mclin_1', 'Union Clinic Trauma Case', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeInteriorCrate(-132, 152, 0, -4.4, -3.2, 'ch2_mclin_2', 'Milltown First-Aid Crate', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeGarage(-192, 92, Math.PI / 2, 'Milltown Co-op Garage', 'salvage');
      placeInteriorCrate(-192, 92, Math.PI / 2, -2.4, -2.4, 'ch2_mgar', 'Co-op Tool Stash', randomLoot('common'));

      // Milltown Backyard Fences
      placeFenceRun(-62, 82, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(-62, 44, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(-142, 82, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(-142, 44, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(-142, 6, 3, Math.PI / 2, new Set([1]));

      // --- 2. EAST FUEL & SCRAP BASIN (East, 7 Enterable Buildings) ---
      placeGasStation(132, 92, 0, 'Scrap Basin Fuel Station', 'salvage');
      placeInteriorCrate(132, 92, 0, 0.3, -5.2, 'ch2_gas', 'Fuel Depot Kiosk Box', randomLoot('common'));
      placeGarage(132, 44, -Math.PI / 2, 'Diesel Repair Bay 1', 'armory');
      placeInteriorCrate(132, 44, -Math.PI / 2, -2.4, -2.4, 'ch2_gar1', 'Diesel Bay Armory Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeGarage(132, 8, -Math.PI / 2, 'Diesel Repair Bay 2', 'salvage');
      placeInteriorCrate(132, 8, -Math.PI / 2, -2.4, -2.4, 'ch2_gar2', 'Hydraulic Parts Crate', randomLoot('common'));
      placeGarage(192, 44, -Math.PI / 2, 'Scrap Weld Shop', 'salvage');
      placeInteriorCrate(192, 44, -Math.PI / 2, -2.4, -2.4, 'ch2_gar3', 'Weld Shop Alloy Stash', randomLoot('common'));
      placeStorefrontEnterable(74, 96, Math.PI / 2, 'Scrap Yard Office', 'salvage');
      placeInteriorCrate(74, 96, Math.PI / 2, -2.2, -2.2, 'ch2_soff', 'Weighmaster Safe', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'ammo_tin', qty: 1 },
      ], { rarity: 'military' });
      placeStorefrontEnterable(74, 24, Math.PI / 2, 'Rail Weighbridge', 'salvage');
      placeInteriorCrate(74, 24, Math.PI / 2, -2.2, -2.2, 'ch2_wb', 'Freight Manifest Box', randomLoot('common'));
      placeHouse(192, 92, -Math.PI / 2, 'Yard Foreman Cottage', 'salvage');
      placeInteriorCrate(192, 92, -Math.PI / 2, -2.4, -2.0, 'ch2_fhs', 'Foreman Footlocker', randomLoot('common'));

      // --- 3. NORTH FREIGHT FOUNDRIES (NW, 7 Enterable Buildings) ---
      placeWarehouseEnterable(-68, -118, 0, 'Foundry Smelter Hall', 'armory');
      placeInteriorCrate(
        -68,
        -118,
        0,
        0.0,
        -2.0,
        'choir_vault',
        'Iron Choir Command Safe',
        [
          { itemId: 'choir_cipher', qty: 1 },
          { itemId: 'armor_plate', qty: 1 },
          { itemId: 'ammo_tin', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_05' }
      );
      placeInteriorCrate(-68, -118, 0, -5.0, -3.5, 'ch2_fnd_1', 'Smelter Munitions Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeWarehouseEnterable(-132, -118, 0, 'North Freight Shed', 'armory');
      placeInteriorCrate(-132, -118, 0, 4.5, 2.5, 'ch2_fnd_2', 'Freight Armory Box', randomLoot('military'), {
        rarity: 'military',
      });
      placeWarehouseEnterable(-132, -56, Math.PI, 'Rolling Stock Warehouse', 'salvage');
      placeInteriorCrate(-132, -56, Math.PI, -4.5, 2.5, 'ch2_fnd_3', 'Rolling Stock Med Case', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeGarage(-192, -118, Math.PI / 2, 'Locomotive Tool Bay', 'armory');
      placeInteriorCrate(-192, -118, Math.PI / 2, -2.4, -2.4, 'ch2_fnd_g1', 'Heavy Tool Cache', randomLoot('military'), {
        rarity: 'military',
      });
      placeGarage(-192, -62, Math.PI / 2, 'Machinist Garage', 'salvage');
      placeInteriorCrate(-192, -62, Math.PI / 2, -2.4, -2.4, 'ch2_fnd_g2', 'Alloy Ingot Crate', randomLoot('common'));
      placeHouse(-132, -182, 0, 'Rail Guard House W', 'salvage');
      placeInteriorCrate(-132, -182, 0, -2.4, -2.0, 'ch2_rgw', 'Guard Barracks Box', randomLoot('common'));
      placeHouse(-68, -182, 0, 'Switchyard Cabin', 'salvage');
      placeInteriorCrate(-68, -182, 0, -2.4, -2.0, 'ch2_swc', 'Switchman Stash', randomLoot('common'));

      // --- 4. EAST SIGNAL RELAY BLOCK (NE, 5 Enterable Buildings) ---
      placeWarehouseEnterable(132, -118, 0, 'Signal Relay Hall', 'alien');
      placeInteriorCrate(132, -118, 0, 4.5, -2.5, 'ch2_sig_1', 'Alien Telemetry Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(74, -118, Math.PI / 2, 'Choir Relay Bunkhouse', 'armory');
      placeInteriorCrate(74, -118, Math.PI / 2, -2.2, -2.2, 'ch2_sig_2', 'Choir Patrol Locker', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(192, -118, -Math.PI / 2, 'Telemetry Outpost', 'alien');
      placeInteriorCrate(192, -118, -Math.PI / 2, -2.2, 2.0, 'ch2_sig_3', 'Optics Calibration Box', randomLoot('military'), {
        rarity: 'military',
      });
      placeClinic(132, -56, Math.PI, 'Rail Yard First-Aid', 'med');
      placeInteriorCrate(132, -56, Math.PI, 0.0, -3.2, 'ch2_sig_med', 'Rail Yard Trauma Kit', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeGarage(192, -56, -Math.PI / 2, 'Signal Motor Bay', 'armory');
      placeInteriorCrate(192, -56, -Math.PI / 2, -2.4, -2.4, 'ch2_sig_gar', 'Signal Tech Crate', randomLoot('military'), {
        rarity: 'military',
      });

      // --- 5. SOUTH YARD GATEHOUSE (2 Enterable Buildings -> Total 32 Enterable!) ---
      placeStorefrontEnterable(-42, 162, Math.PI / 2, 'South Gatehouse West', 'salvage');
      placeInteriorCrate(-42, 162, Math.PI / 2, -2.2, -2.2, 'ch2_gw', 'Gatehouse Locker', randomLoot('common'));
      placeStorefrontEnterable(42, 162, -Math.PI / 2, 'South Gatehouse East', 'salvage');
      placeInteriorCrate(42, 162, -Math.PI / 2, -2.2, -2.2, 'ch2_ge', 'Security Guard Case', randomLoot('military'), {
        rarity: 'military',
      });

      // Central Container Yard Labyrinth + 6 Walkable Open Containers!
      const closedContainers: [number, number, number, boolean, number][] = [
        [-42, 86, 0, true, 0], [-36, 86, 0, false, 1], [42, 86, 0, true, 2], [36, 86, 0, false, 3],
        [-42, 42, Math.PI / 2, true, 4], [42, 42, Math.PI / 2, true, 0],
        [-10, 42, 0, false, 2], [10, 42, 0, true, 1],
        [-42, 2, 0, true, 3], [42, 2, 0, false, 4],
        [-10, -40, Math.PI / 2, true, 0], [10, -40, Math.PI / 2, false, 1],
        [-42, -58, 0, true, 2], [42, -58, 0, true, 3],
        [-42, 114, Math.PI / 2, false, 1], [42, 114, Math.PI / 2, true, 4],
        [-12, 92, Math.PI / 2, true, 0], [12, 92, Math.PI / 2, false, 2],
        [-12, -110, 0, true, 3], [12, -110, 0, false, 1],
        [156, 152, Math.PI / 2, true, 2], [-186, -168, 0, true, 4],
      ];
      for (const [cx, cz, cr, stack, ti] of closedContainers) {
        placeContainer(cx, cz, cr, stack, ti);
      }
      // 6 Walkable Hollow Open Shipping Containers (micro-shelters from Harvesters!)
      placeOpenContainer(-12, 22, 0, 1);
      placeOpenContainer(12, 22, Math.PI, 0);
      placeOpenContainer(-42, 22, Math.PI / 2, 3);
      placeOpenContainer(42, -26, -Math.PI / 2, 2);
      placeOpenContainer(-12, -62, 0, 4);
      placeOpenContainer(12, -62, Math.PI, 1);

      // Container Yard Exterior Crates (total = 38 crates: 32 indoors + 6 container/yard!)
      placeCrate('ch2_oc_1', 'Container Shelter Stash A', -12, 22, randomLoot('common'), { logId: 'log_06' });
      placeCrate('ch2_oc_2', 'Container Shelter Stash B', 12, 22, randomLoot('military'), { rarity: 'military' });
      placeCrate('ch2_oc_3', 'West Siding Open Box', -42, 22, randomLoot('common'));
      placeCrate('ch2_oc_4', 'East Siding Open Box', 42, -26, randomLoot('medical'), { rarity: 'medical' });
      placeCrate('ch2_oc_5', 'North Yard Container Cache', -12, -62, randomLoot('military'), { rarity: 'military' });
      placeCrate('ch2_oc_6', 'Scrap Tanker Wreck Box', 148, 66, randomLoot('common'));

      // Outer Perimeter Framing Apartments
      for (const [ax, az, ar, sy] of [
        [-192, 168, 0, 0.8], [192, 168, 0, 0.82], [-192, -184, Math.PI, 0.85], [192, -184, Math.PI, 0.85],
        [-74, 192, Math.PI, 0.78], [74, 192, Math.PI, 0.78],
      ]) {
        placeApartmentShell(ax, az, ar, sy);
      }

      // Vehicles, Bunkers, Barricades, Burn Barrels, Streetlights, Trees, Rubble
      placeBus(-10, 152, Math.PI / 2, true);
      placeBus(114, 126, 0.2, false);
      placeBus(-114, -154, -0.15, true);
      for (const [cx, cz, cr, burn] of [
        [14, 154, -0.25, false], [-36, 136, 0.2, false], [36, 136, -0.35, true],
        [-90, 76, 0.15, false], [-114, 34, -0.2, false], [-148, 84, 0.25, false],
        [114, 72, -0.18, true], [148, 22, 0.3, false], [176, 66, -0.25, true],
        [-88, -100, 0.22, false], [88, -100, -0.28, true], [-52, -154, 0.15, false],
        [52, -154, -0.2, false], [176, -86, 0.3, false],
      ] as [number, number, number, boolean][]) {
        placeCar(cx, cz, cr, burn);
      }

      placeSandbagBunker(-52, -98, 0);
      placeSandbagBunker(-84, -98, 0);
      placeSandbagBunker(116, -96, 0);
      placeSandbagBunker(148, -96, 0);
      placeSandbagBunker(-10, -142, 0);
      placeSandbagBunker(10, -142, 0);
      for (const [bx, bz, br] of [
        [0, 162, 0], [-14, 120, 0], [14, 120, 0], [0, 78, 0],
        [-14, -30, 0], [14, -30, 0], [-68, -96, 0], [132, -96, 0],
      ]) {
        placeBarricade(bx, bz, br);
      }

      for (const [bx, bz] of [
        [-14, 162], [14, 162], [-56, -104], [114, -104],
        [146, 56], [176, 36], [-114, 62], [-8, -170], [22, -170],
      ]) {
        placeBurnBarrel(bx, bz);
      }
      for (const lz of [-144, -92, -40, 12, 64, 116]) {
        placeStreetlight(-36, lz, Math.PI / 2, lz === 12);
        placeStreetlight(36, lz, -Math.PI / 2, lz === -40);
      }
      for (const [tx, tz] of [
        [-148, 120], [-148, 40], [-148, -32], [-180, 12],
        [148, 126], [176, 12], [176, -146], [-164, -146],
      ]) {
        placeDeadTree(tx, tz, 0.92 + rng() * 0.25);
      }
      for (let i = 0; i < 32; i++) {
        const rx = (rng() - 0.5) * 380;
        const rz = (rng() - 0.5) * 380;
        if (isSpaceFree(rx, rz, 3.6)) placeRubble(rx, rz, 0.9 + rng() * 0.42, false);
      }

      // 2 Field Terminals & 2 Locked Vaults
      placeTerminal('term_ch2_foundry', 'Foundry Dispatch Terminal', -96, -118, Math.PI / 2, {
        unlocksVaultId: 'vault_ch2_foundry',
        hackDuration: 3.8,
      });
      const [tsX, tsZ] = localToWorld(132, -118, 0, -4.5, -2.5);
      placeTerminal('term_ch2_signal', 'East Signal Relay Console', tsX, tsZ, 0, {
        unlocksVaultId: 'vault_ch2_signal',
        hackDuration: 3.8,
      });

      const [vfX, vfZ] = localToWorld(-132, -118, 0, -4.5, -2.5);
      placeVault(
        'vault_ch2_foundry',
        'Foundry Heavy Armory Vault',
        vfX,
        vfZ,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'ammo_tin', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch2_foundry', requiresKeycard: true, breachDuration: 4.5 }
      );
      const [vsX, vsZ] = localToWorld(192, -118, -Math.PI / 2, -2.2, -2.2);
      placeVault(
        'vault_ch2_signal',
        'Signal Outpost Telemetry Safe',
        vsX,
        vsZ,
        [
          { itemId: 'stalker_lens', qty: 1 },
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'suture_kit', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch2_signal', requiresKeycard: false, breachDuration: 4.5, rotY: -Math.PI / 2 }
      );

      // 2 Story Logs matching storyLogs.ts
      const [l5x, l5z] = localToWorld(-68, -118, 0, 5.2, 2.5);
      placeStoryLogNode('log_05', 'Intercepted Choir Broadcast [log_05]', l5x, l5z);
      placeStoryLogNode('log_06', 'Sgt. Hale Telemetry Disk [log_06]', 0, 12);

      // 3 Extraction Points
      placeExtract('ext_dep_north', 'North Siding Hatch', 8, -178, 0, false, true);
      placeExtract('ext_dep_west', 'Milltown Storm Conduit', -192, -16, Math.PI / 2, true, true);
      placeExtract('ext_dep_east', 'Scrap Basin Drain', 192, -16, -Math.PI / 2, true, true);

      // 8 Distress Cache Spots across all 7 districts
      addDistressSpot(-162, 64, 'ch2_milltown');
      addDistressSpot(-102, 16, 'ch2_milltown');
      addDistressSpot(0, 64, 'ch2_container_yard');
      addDistressSpot(162, 64, 'ch2_scrap_basin');
      addDistressSpot(102, 16, 'ch2_scrap_basin');
      addDistressSpot(-102, -86, 'ch2_foundry');
      addDistressSpot(162, -86, 'ch2_signal_tower');
      addDistressSpot(-42, -154, 'ch2_rail_conduit');

      // Spawns: 2H / 5S / 4AR / 6IC — all pairwise >= 44m, player >= 75m!
      harvesterSpawns.push(
        [
          new THREE.Vector3(-102, getHeightAt(-102, -16), -16),
          new THREE.Vector3(-102, getHeightAt(-102, 64), 64),
          new THREE.Vector3(0, getHeightAt(0, 64), 64),
          new THREE.Vector3(0, getHeightAt(0, -86), -86),
        ],
        [
          new THREE.Vector3(102, getHeightAt(102, -86), -86),
          new THREE.Vector3(102, getHeightAt(102, 64), 64),
          new THREE.Vector3(162, getHeightAt(162, 64), 64),
          new THREE.Vector3(162, getHeightAt(162, -86), -86),
        ]
      );
      stalkerSpawns.push(
        new THREE.Vector3(-162, getHeightAt(-162, 64), 64),
        new THREE.Vector3(162, getHeightAt(162, 64), 64),
        new THREE.Vector3(0, getHeightAt(0, -16), -16),
        new THREE.Vector3(-162, getHeightAt(-162, -154), -154),
        new THREE.Vector3(162, getHeightAt(162, -154), -154)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-102, getHeightAt(-102, 136), 136), faction: 'ash_runner' },
        { pos: new THREE.Vector3(102, getHeightAt(102, 136), 136), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-162, getHeightAt(-162, -16), -16), faction: 'ash_runner' },
        { pos: new THREE.Vector3(162, getHeightAt(162, -16), -16), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-56, getHeightAt(-56, -86), -86), faction: 'iron_choir' },
        { pos: new THREE.Vector3(56, getHeightAt(56, -86), -86), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-102, getHeightAt(-102, -154), -154), faction: 'iron_choir' },
        { pos: new THREE.Vector3(102, getHeightAt(102, -154), -154), faction: 'iron_choir' },
        { pos: new THREE.Vector3(0, getHeightAt(0, 64), 64), faction: 'iron_choir' },
        { pos: new THREE.Vector3(0, getHeightAt(0, -154), -154), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(0, getHeightAt(0, 108), 108),
        new THREE.Vector3(-102, getHeightAt(-102, -86), -86),
        new THREE.Vector3(102, getHeightAt(102, -16), -16)
      );

      // 22-Node Connected Multi-Neighborhood Rail/Street Patrol Graph
      patrolNodesSpec = [
        { id: 'ch2_s_w2', x: -162, z: 136, districtId: 'ch2_milltown' },
        { id: 'ch2_s_w1', x: -102, z: 136, isIntersection: true, districtId: 'ch2_milltown' },
        { id: 'ch2_s_c', x: 0, z: 136, isIntersection: true, districtId: 'ch2_south_gate' },
        { id: 'ch2_s_e1', x: 102, z: 136, isIntersection: true, districtId: 'ch2_scrap_basin' },
        { id: 'ch2_s_e2', x: 162, z: 136, districtId: 'ch2_scrap_basin' },
        { id: 'ch2_m1_w2', x: -162, z: 64, districtId: 'ch2_milltown' },
        { id: 'ch2_m1_w1', x: -102, z: 64, isPlaza: true, districtId: 'ch2_milltown' },
        { id: 'ch2_m1_c', x: 0, z: 64, isIntersection: true, districtId: 'ch2_container_yard' },
        { id: 'ch2_m1_e1', x: 102, z: 64, isPlaza: true, districtId: 'ch2_scrap_basin' },
        { id: 'ch2_m1_e2', x: 162, z: 64, districtId: 'ch2_scrap_basin' },
        { id: 'ch2_m2_w2', x: -162, z: -16, districtId: 'ch2_milltown' },
        { id: 'ch2_m2_w1', x: -102, z: -16, isIntersection: true, districtId: 'ch2_milltown' },
        { id: 'ch2_m2_c', x: 0, z: -16, isPlaza: true, districtId: 'ch2_container_yard' },
        { id: 'ch2_m2_e1', x: 102, z: -16, isIntersection: true, districtId: 'ch2_scrap_basin' },
        { id: 'ch2_m2_e2', x: 162, z: -16, districtId: 'ch2_scrap_basin' },
        { id: 'ch2_n1_w1', x: -102, z: -86, isIntersection: true, districtId: 'ch2_foundry' },
        { id: 'ch2_n1_c', x: 0, z: -86, isIntersection: true, districtId: 'ch2_container_yard' },
        { id: 'ch2_n1_e1', x: 102, z: -86, isIntersection: true, districtId: 'ch2_signal_tower' },
        { id: 'ch2_n1_e2', x: 162, z: -86, districtId: 'ch2_signal_tower' },
        { id: 'ch2_n2_w2', x: -162, z: -154, districtId: 'ch2_foundry' },
        { id: 'ch2_n2_w1', x: -102, z: -154, isIntersection: true, districtId: 'ch2_foundry' },
        { id: 'ch2_n2_c', x: 0, z: -154, isPlaza: true, districtId: 'ch2_rail_conduit' },
        { id: 'ch2_n2_e1', x: 102, z: -154, isIntersection: true, districtId: 'ch2_signal_tower' },
      ];
      patrolEdges = [
        ['ch2_s_w2', 'ch2_s_w1'], ['ch2_s_w1', 'ch2_s_c'], ['ch2_s_c', 'ch2_s_e1'], ['ch2_s_e1', 'ch2_s_e2'],
        ['ch2_m1_w2', 'ch2_m1_w1'], ['ch2_m1_w1', 'ch2_m1_c'], ['ch2_m1_c', 'ch2_m1_e1'], ['ch2_m1_e1', 'ch2_m1_e2'],
        ['ch2_m2_w2', 'ch2_m2_w1'], ['ch2_m2_w1', 'ch2_m2_c'], ['ch2_m2_c', 'ch2_m2_e1'], ['ch2_m2_e1', 'ch2_m2_e2'],
        ['ch2_n1_w1', 'ch2_n1_c'], ['ch2_n1_c', 'ch2_n1_e1'], ['ch2_n1_e1', 'ch2_n1_e2'],
        ['ch2_n2_w2', 'ch2_n2_w1'], ['ch2_n2_w1', 'ch2_n2_c'], ['ch2_n2_c', 'ch2_n2_e1'],
        ['ch2_s_w2', 'ch2_m1_w2'], ['ch2_m1_w2', 'ch2_m2_w2'], ['ch2_m2_w2', 'ch2_n2_w2'],
        ['ch2_s_w1', 'ch2_m1_w1'], ['ch2_m1_w1', 'ch2_m2_w1'], ['ch2_m2_w1', 'ch2_n1_w1'], ['ch2_n1_w1', 'ch2_n2_w1'],
        ['ch2_s_c', 'ch2_m1_c'], ['ch2_m1_c', 'ch2_m2_c'], ['ch2_m2_c', 'ch2_n1_c'], ['ch2_n1_c', 'ch2_n2_c'],
        ['ch2_s_e1', 'ch2_m1_e1'], ['ch2_m1_e1', 'ch2_m2_e1'], ['ch2_m2_e1', 'ch2_n1_e1'], ['ch2_n1_e1', 'ch2_n2_e1'],
        ['ch2_s_e2', 'ch2_m1_e2'], ['ch2_m1_e2', 'ch2_m2_e2'], ['ch2_m2_e2', 'ch2_n1_e2'],
      ];
    } else if (chapter.theme === 'cathedral') {
      // =======================================================================
      // CHAPTER III (460m) — CATHEDRAL WARD & OLD BOROUGHS
      // POIs: ch3_evac_blvd(0,184), ch3_market_quarter(-146,66), ch3_cloister_med(146,72),
      //       ch3_cathedral(0,-6), ch3_tenements(-148,-96), ch3_university(146,-94),
      //       ch3_north_bastion(0,-164), ch3_catacomb_exit(162,-164)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 192), 192);
      reserveZone(0, 192, 9.5);
      objectivePos = new THREE.Vector3(-34, getHeightAt(-34, -12), -12);

      // Processional Boulevards, Cathedral Ring & 4 Borough Street Grids
      roads.push({ x: 0, z: 136, w: 24, d: 140, kind: 'street' });
      roads.push({ x: 0, z: 6, w: 68, d: 112, kind: 'plaza' });
      roads.push({ x: 0, z: -136, w: 24, d: 140, kind: 'street' });
      roads.push({ x: -74, z: 0, w: 16, d: 356, kind: 'street' });
      roads.push({ x: 74, z: 0, w: 16, d: 356, kind: 'street' });
      roads.push({ x: -146, z: 0, w: 16, d: 356, kind: 'street' });
      roads.push({ x: 146, z: 0, w: 16, d: 356, kind: 'street' });
      roads.push({ x: 0, z: 136, w: 384, d: 16, kind: 'street' });
      roads.push({ x: 0, z: 64, w: 384, d: 14, kind: 'street' });
      roads.push({ x: 0, z: -14, w: 384, d: 14, kind: 'street' });
      roads.push({ x: 0, z: -96, w: 384, d: 16, kind: 'street' });
      roads.push({ x: 0, z: -164, w: 384, d: 16, kind: 'street' });

      // Cobblestone & Flagstone Plazas
      sidewalkBuilder.addSlab(0, 132, 20, 118, 0.12, 0.25, getHeightAt, [0.82, 0.81, 0.84]);
      sidewalkBuilder.addSlab(0, 10, 22, 82, 0.14, 0.25, getHeightAt, [0.8, 0.79, 0.83]);
      sidewalkBuilder.addSlab(-146, 66, 22, 16, 0.1, 0.25, getHeightAt, [0.78, 0.77, 0.8]);
      sidewalkBuilder.addSlab(146, 72, 22, 16, 0.1, 0.25, getHeightAt, [0.78, 0.77, 0.8]);
      decalBuilder.addTerrainStrip(0, 74, 0, 198, 0.65, 0.0, 0.25, 0.24, 0.04, getHeightAt, 28);
      decalBuilder.addTerrainStrip(-146, 136, 146, 136, 0.55, 0.0, 0.25, 0.24, 0.04, getHeightAt, 32);
      placeRoadSignGantry(0, 152, 0);
      placeRoadSignGantry(0, -148, 0);

      // --- GRAND CENTRAL CATHEDRAL OF ASH (Westwork Facade + 6 Vaulted Arch Bays + Twin Spires!) ---
      placeCathedralFacade(0, 46, 0);
      for (const bz of [36, 26, 16, 6, -4, -14]) {
        placeCathedralArchBay(0, bz, 0);
      }
      placeSpire(-44, -6, 1.08);
      placeSpire(44, -6, 1.12);
      fireSites.push({ pos: new THREE.Vector3(-44, getHeightAt(-44, -6) + 0.6, -6), scale: 1.5, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(44, getHeightAt(44, -6) + 0.6, -6), scale: 1.5, kind: 'crater' });

      // --- 1. BELL-TOWER MARKET QUARTER (SW, 10 Enterable Buildings) ---
      const marketHouses: Array<[number, number, number, string]> = [
        [-110, 106, -Math.PI / 2, 'Bell-Tower House #1'],
        [-110, 72, -Math.PI / 2, 'Bell-Tower House #3'],
        [-110, 32, -Math.PI / 2, 'Bell-Tower House #5'],
        [-182, 106, Math.PI / 2, 'Market Lane #2'],
        [-182, 72, Math.PI / 2, 'Market Lane #4'],
        [-182, 32, Math.PI / 2, 'Market Lane #6'],
      ];
      marketHouses.forEach(([hx, hz, hr, hName], idx) => {
        placeHouse(hx, hz, hr, hName, 'salvage');
        placeInteriorCrate(
          hx,
          hz,
          hr,
          -2.4,
          -2.0,
          `ch3_mkt_${idx}`,
          `${hName} Stash`,
          idx === 1
            ? [{ itemId: 'conduit_keycard', qty: 1 }, { itemId: 'suture_kit', qty: 1 }]
            : randomLoot(idx % 3 === 0 ? 'medical' : 'common'),
          { rarity: idx % 3 === 0 ? 'medical' : 'common' }
        );
      });
      placeStorefrontEnterable(-110, 164, 0, 'Bell-Tower Bakery', 'salvage');
      placeInteriorCrate(-110, 164, 0, -2.2, -2.2, 'ch3_bak', 'Bakery Pantry Crate', randomLoot('common'));
      placeStorefrontEnterable(-182, 164, 0, 'Old Quarter Provisions', 'salvage');
      placeInteriorCrate(-182, 164, 0, -2.2, -2.2, 'ch3_prov', 'Provisions Supply Box', randomLoot('common'));
      placeStorefrontEnterable(-46, 106, Math.PI / 2, 'Market Cobbler', 'salvage');
      placeInteriorCrate(-46, 106, Math.PI / 2, -2.2, -2.2, 'ch3_cob', 'Cobbler Cellar Box', randomLoot('common'));
      placeGarage(-196, -12, Math.PI / 2, 'Market Carriage Shed', 'salvage');
      placeInteriorCrate(-196, -12, Math.PI / 2, -2.4, -2.4, 'ch3_cshed', 'Carriage Shed Locker', randomLoot('military'), {
        rarity: 'military',
      });

      placeFenceRun(-98, 90, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(-194, 90, 3, Math.PI / 2, new Set([1]));

      // --- 2. ST. AGNES CLOISTER & APOTHECARY (SE, 7 Enterable Buildings) ---
      placeClinic(110, 100, Math.PI / 2, 'St. Agnes Infirmary', 'med');
      placeInteriorCrate(110, 100, Math.PI / 2, 0.0, -3.2, 'ch3_cl_1', 'Infirmary Trauma Vault', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeInteriorCrate(110, 100, Math.PI / 2, -4.4, -3.2, 'ch3_cl_2', 'Cloister Suture Kit', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeClinic(184, 100, -Math.PI / 2, 'Cloister Apothecary', 'med');
      placeInteriorCrate(184, 100, -Math.PI / 2, 0.0, -3.2, 'ch3_cl_3', 'Apothecary Cabinet', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeStorefrontEnterable(110, 38, Math.PI / 2, 'Cloister Dispensary', 'med');
      placeInteriorCrate(110, 38, Math.PI / 2, -2.2, -2.2, 'ch3_cl_4', 'Dispensary Aid Box', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeStorefrontEnterable(184, 38, -Math.PI / 2, 'Parish Civic Hall', 'salvage');
      placeInteriorCrate(184, 38, -Math.PI / 2, -2.2, -2.2, 'ch3_cl_5', 'Parish Records Safe', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'armor_plate', qty: 1 },
      ], { rarity: 'military' });
      placeStorefrontEnterable(46, 106, -Math.PI / 2, 'East Cloister Annex', 'med');
      placeInteriorCrate(46, 106, -Math.PI / 2, -2.2, -2.2, 'ch3_cl_6', 'Cloister Relief Case', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeHouse(110, 164, 0, 'Abbey Gatehouse', 'med');
      placeInteriorCrate(110, 164, 0, -2.4, -2.0, 'ch3_abb_1', 'Gatehouse Med Chest', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeHouse(184, 164, 0, 'Vicarage House', 'salvage');
      placeInteriorCrate(184, 164, 0, -2.4, -2.0, 'ch3_abb_2', 'Vicarage Footlocker', randomLoot('common'));

      // --- 3. WEST ASH TENEMENTS (NW, 8 Enterable Buildings) ---
      const tenHouses: Array<[number, number, number, string]> = [
        [-110, -44, -Math.PI / 2, 'Ash Tenement #10'],
        [-110, -72, -Math.PI / 2, 'Ash Tenement #12'],
        [-110, -124, -Math.PI / 2, 'Ash Tenement #14'],
        [-182, -44, Math.PI / 2, 'Ash Tenement #11'],
        [-182, -72, Math.PI / 2, 'Ash Tenement #13'],
        [-182, -124, Math.PI / 2, 'Ash Tenement #15'],
      ];
      tenHouses.forEach(([hx, hz, hr, hName], idx) => {
        placeHouse(hx, hz, hr, hName, 'salvage');
        placeInteriorCrate(
          hx,
          hz,
          hr,
          -2.4,
          -2.0,
          `ch3_ten_${idx}`,
          `${hName} Salvage`,
          randomLoot(idx % 3 === 0 ? 'military' : 'common'),
          { rarity: idx % 3 === 0 ? 'military' : 'common' }
        );
      });
      placeStorefrontEnterable(-110, -192, 0, 'Tenement Corner Bodega', 'salvage');
      placeInteriorCrate(-110, -192, 0, -2.2, -2.2, 'ch3_bod', 'Bodega Backroom Crate', randomLoot('common'));
      placeGarage(-182, -192, 0, 'North Alley Auto Bay', 'armory');
      placeInteriorCrate(-182, -192, 0, -2.4, -2.4, 'ch3_ngar', 'Alley Weapons Stash', randomLoot('military'), {
        rarity: 'military',
      });

      placeFenceRun(-98, -58, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(-98, -138, 3, Math.PI / 2, new Set([1]));

      // --- 4. OLD UNIVERSITY PRECINCT (NE, 6 Enterable Buildings) ---
      placeWarehouseEnterable(110, -64, Math.PI / 2, 'University Science Hall', 'armory');
      placeInteriorCrate(110, -64, Math.PI / 2, -4.5, -3.0, 'ch3_uni_1', 'Science Hall Lab Case', randomLoot('military'), {
        rarity: 'military',
        logId: 'log_08',
      });
      placeWarehouseEnterable(110, -124, Math.PI / 2, 'Old Library Archive', 'alien');
      placeInteriorCrate(110, -124, Math.PI / 2, 4.5, -2.5, 'ch3_uni_2', 'Archive Harmonic Case', [
        { itemId: 'harmonic_core', qty: 1 },
        { itemId: 'ammo_tin', qty: 1 },
      ], { rarity: 'military' });
      placeStorefrontEnterable(184, -64, -Math.PI / 2, 'Faculty Clinic', 'med');
      placeInteriorCrate(184, -64, -Math.PI / 2, -2.2, -2.2, 'ch3_uni_3', 'Faculty Trauma Case', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeStorefrontEnterable(184, -124, -Math.PI / 2, 'Choir Garrison Office', 'armory');
      placeInteriorCrate(184, -124, -Math.PI / 2, -2.2, -2.2, 'ch3_uni_4', 'Choir Ordinance Box', randomLoot('military'), {
        rarity: 'military',
      });
      placeGasStation(112, 12, 0, 'Borough Transit Fuel', 'salvage');
      placeInteriorCrate(112, 12, 0, 0.3, -5.2, 'ch3_gas', 'Transit Kiosk Locker', randomLoot('common'));
      placeGarage(196, -14, -Math.PI / 2, 'Campus Maintenance', 'armory');
      placeInteriorCrate(196, -14, -Math.PI / 2, -2.4, -2.4, 'ch3_uni_gar', 'Campus Tool Armory', randomLoot('military'), {
        rarity: 'military',
      });

      // --- 5. NORTH QUARANTINE BASTION & SOUTH EVAC BLVD (4 Enterable Buildings -> Total 36 Enterable!) ---
      placeWarehouseEnterable(-46, -190, 0, 'Bastion Garrison Bunker', 'armory');
      placeInteriorCrate(-46, -190, 0, -4.5, 2.5, 'ch3_bst_1', 'Garrison Heavy Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeWarehouseEnterable(46, -190, 0, 'Bastion Armory Hall', 'armory');
      placeInteriorCrate(46, -190, 0, 4.5, 2.5, 'ch3_bst_2', 'Bastion Munitions Box', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(-44, 174, Math.PI / 2, 'Evac Screening Post W', 'med');
      placeInteriorCrate(-44, 174, Math.PI / 2, -2.2, -2.2, 'ch3_evw', 'Evac Medical Box', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeStorefrontEnterable(44, 174, -Math.PI / 2, 'Evac Screening Post E', 'salvage');
      placeInteriorCrate(44, 174, -Math.PI / 2, -2.2, -2.2, 'ch3_eve', 'Evac Baggage Crate', randomLoot('common'));

      // Objective Harmonic Core Crates + Cathedral Nave & Exterior Crates (total = 42 crates!)
      placeCrate(
        'core_1',
        'West Spire Resonance Node',
        -34,
        -12,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'stalker_lens', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_07' }
      );
      placeCrate(
        'core_2',
        'East Spire Resonance Node',
        34,
        -12,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'suture_kit', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective' }
      );
      placeCrate('ch3_nave_1', 'Basilica Altar Crate', 0, 18, randomLoot('military'), { rarity: 'military' });
      placeCrate('ch3_nave_2', 'Sacristy Keycard Case', -18, -36, [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'ammo_tin', qty: 1 },
      ], { rarity: 'military' });
      placeCrate('ch3_evac_bus', 'Convoy Wreck Munitions', 14, 152, randomLoot('military'), { rarity: 'military' });
      placeCrate('ch3_bast_ext', 'North Bastion Trench Box', 0, -152, randomLoot('military'), { rarity: 'military' });

      // Framing Perimeter Apartments
      for (const [ax, az, ar, sy] of [
        [-204, 178, 0, 1.1], [204, 178, 0, 1.12], [-204, -198, Math.PI, 1.15], [204, -198, Math.PI, 1.05],
        [-204, 72, Math.PI / 2, 1.0], [204, 72, -Math.PI / 2, 1.02],
        [-204, -96, Math.PI / 2, 1.08], [204, -96, -Math.PI / 2, 1.06],
      ]) {
        placeApartmentShell(ax, az, ar, sy);
      }

      // Convoy Vehicles, Iron Choir Fortifications, Dead Trees, Burn Barrels, Rubble
      placeBus(-8, 162, 0.2, true);
      placeBus(12, 86, -0.22, false);
      placeBus(-146, 12, 0.14, true);
      placeBus(146, -138, -0.18, false);
      for (const [cx, cz, cr, burn] of [
        [9, 168, -0.3, false], [-14, 112, 0.32, false], [14, 114, -0.25, true],
        [-28, 56, 0.2, false], [28, 56, -0.25, false], [-58, -42, 0.25, true],
        [58, -42, -0.2, false], [-132, 92, 0.18, false], [132, 82, -0.22, false],
        [-132, -76, 0.28, true], [132, -82, -0.15, false], [-22, -124, 0.2, false],
        [22, -124, -0.25, true], [88, -164, 1.5, false], [-88, -164, 1.6, false],
      ] as [number, number, number, boolean][]) {
        placeCar(cx, cz, cr, burn);
      }

      placeSandbagBunker(-26, -24, 0.4);
      placeSandbagBunker(26, -24, -0.4);
      placeSandbagBunker(0, -44, 0);
      placeSandbagBunker(-22, -152, 0);
      placeSandbagBunker(22, -152, 0);
      placeSandbagBunker(132, -72, -Math.PI / 2);
      for (const [bx, bz, br] of [
        [-3, 28, 0.2], [3, 12, -0.2], [-3, -2, 0.15], [3, -10, -0.15],
        [-42, 18, 0], [42, 18, 0], [-42, -32, 0], [42, -32, 0],
        [-14, -76, 0], [14, -76, 0], [-14, 152, 0], [14, 152, 0],
      ]) {
        placeBarricade(bx, bz, br);
      }

      for (const [tx, tz] of [
        [-18, 174], [18, 174], [-18, 120], [18, 120], [-30, 44], [30, 44],
        [-160, 48], [160, 48], [-160, -118], [160, -118], [-86, 18], [86, 18],
        [-86, -138], [86, -138],
      ]) {
        placeDeadTree(tx, tz, 1.0 + rng() * 0.28);
      }
      for (const [bx, bz] of [
        [-6, 52], [6, 52], [-28, -20], [28, -20], [0, -28],
        [-14, -158], [14, -158], [148, -156], [-148, -156],
      ]) {
        placeBurnBarrel(bx, bz);
      }
      for (let i = 0; i < 36; i++) {
        const rx = (rng() - 0.5) * 400;
        const rz = (rng() - 0.5) * 400;
        if (isSpaceFree(rx, rz, 3.6)) placeRubble(rx, rz, 0.95 + rng() * 0.45, false);
      }

      // 3 Field Terminals & 3 Locked Vaults
      placeTerminal('term_ch3_nave', 'Basilica Acoustic Relay Terminal', 0, -24, 0, {
        unlocksVaultId: 'vault_ch3_reliquary',
        hackDuration: 4.0,
      });
      const [tuX, tuZ] = localToWorld(110, -64, Math.PI / 2, 4.5, 2.5);
      placeTerminal('term_ch3_uni', 'University Archive Terminal', tuX, tuZ, Math.PI / 2, {
        unlocksVaultId: 'vault_ch3_uni',
        hackDuration: 4.0,
      });
      const [tbX, tbZ] = localToWorld(-46, -190, 0, 4.5, -2.5);
      placeTerminal('term_ch3_bastion', 'North Bastion Command Terminal', tbX, tbZ, 0, {
        unlocksVaultId: 'vault_ch3_bastion',
        hackDuration: 4.0,
      });

      placeVault(
        'vault_ch3_reliquary',
        'Cathedral Reliquary Vault',
        0,
        -34,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'suture_kit', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch3_nave', requiresKeycard: true, breachDuration: 5.0 }
      );
      const [vuX, vuZ] = localToWorld(110, -124, Math.PI / 2, -4.5, 2.5);
      placeVault(
        'vault_ch3_uni',
        'Old Library Relic Safe',
        vuX,
        vuZ,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'armor_plate', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch3_uni', requiresKeycard: false, breachDuration: 4.6, rotY: Math.PI / 2 }
      );
      const [vbX, vbZ] = localToWorld(46, -190, 0, -4.5, -2.5);
      placeVault(
        'vault_ch3_bastion',
        'Bastion Heavy Weapons Vault',
        vbX,
        vbZ,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'suture_kit', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch3_bastion', requiresKeycard: true, breachDuration: 4.8 }
      );

      // 2 Story Logs matching storyLogs.ts
      placeStoryLogNode('log_07', 'Resonance Field Tape [log_07]', -12, 12);
      placeStoryLogNode('log_08', 'Medic Lin Recording [log_08]', 146, -94);

      // 4 Extraction Points (Catacomb East + West Crypt Conduit + Bell-Tower Tunnel + North Bastion Hatch)
      placeExtract('ext_cat_east', 'Catacomb East Exit', 162, -164, 0, false, true);
      placeExtract('ext_cat_nw', 'West Crypt Conduit', -162, -172, 0, true, true);
      placeExtract('ext_cat_west', 'Bell-Tower Tunnel', -196, 16, Math.PI / 2, true, true);
      placeExtract('ext_cat_north', 'Bastion Sewer Hatch', 0, -206, 0, false, true);

      // 9 Distress Cache Spots across all 8 districts
      addDistressSpot(-146, 100, 'ch3_market_quarter');
      addDistressSpot(-146, 26, 'ch3_market_quarter');
      addDistressSpot(146, 106, 'ch3_cloister_med');
      addDistressSpot(146, 26, 'ch3_cloister_med');
      addDistressSpot(-74, -14, 'ch3_cathedral');
      addDistressSpot(-146, -124, 'ch3_tenements');
      addDistressSpot(146, -54, 'ch3_university');
      addDistressSpot(-74, -164, 'ch3_north_bastion');
      addDistressSpot(74, -164, 'ch3_catacomb_exit');

      // Spawns: 2H / 6S / 5AR / 7IC — all pairwise >= 44m, player >= 75m!
      harvesterSpawns.push(
        [
          new THREE.Vector3(-74, getHeightAt(-74, -14), -14),
          new THREE.Vector3(-74, getHeightAt(-74, 64), 64),
          new THREE.Vector3(-146, getHeightAt(-146, 64), 64),
          new THREE.Vector3(-146, getHeightAt(-146, -96), -96),
        ],
        [
          new THREE.Vector3(74, getHeightAt(74, -96), -96),
          new THREE.Vector3(74, getHeightAt(74, 64), 64),
          new THREE.Vector3(146, getHeightAt(146, 64), 64),
          new THREE.Vector3(146, getHeightAt(146, -96), -96),
        ]
      );
      stalkerSpawns.push(
        new THREE.Vector3(-146, getHeightAt(-146, 64), 64),
        new THREE.Vector3(146, getHeightAt(146, 64), 64),
        new THREE.Vector3(-146, getHeightAt(-146, -96), -96),
        new THREE.Vector3(146, getHeightAt(146, -14), -14),
        new THREE.Vector3(0, getHeightAt(0, -140), -140),
        new THREE.Vector3(-74, getHeightAt(-74, -164), -164)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-74, getHeightAt(-74, 136), 136), faction: 'ash_runner' },
        { pos: new THREE.Vector3(74, getHeightAt(74, 136), 136), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-146, getHeightAt(-146, 136), 136), faction: 'ash_runner' },
        { pos: new THREE.Vector3(146, getHeightAt(146, 136), 136), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-146, getHeightAt(-146, -14), -14), faction: 'ash_runner' },
        { pos: new THREE.Vector3(74, getHeightAt(74, -14), -14), faction: 'iron_choir' },
        { pos: new THREE.Vector3(146, getHeightAt(146, -96), -96), faction: 'iron_choir' },
        { pos: new THREE.Vector3(0, getHeightAt(0, -68), -68), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-74, getHeightAt(-74, -96), -96), faction: 'iron_choir' },
        { pos: new THREE.Vector3(74, getHeightAt(74, -164), -164), faction: 'iron_choir' },
        { pos: new THREE.Vector3(146, getHeightAt(146, -164), -164), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-146, getHeightAt(-146, -164), -164), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(-74, getHeightAt(-74, 64), 64),
        new THREE.Vector3(74, getHeightAt(74, 64), 64),
        new THREE.Vector3(0, getHeightAt(0, -96), -96)
      );

      // 24-Node Connected Cathedral Ring + 4-Borough Street Patrol Graph
      const cxs = [-146, -74, 0, 74, 146];
      const czs = [136, 64, -14, -96, -164];
      const catDist = (ix: number, iz: number): string => {
        if (iz === 0) return ix === 2 ? 'ch3_evac_blvd' : ix < 2 ? 'ch3_market_quarter' : 'ch3_cloister_med';
        if (iz === 1) return ix === 2 ? 'ch3_cathedral' : ix < 2 ? 'ch3_market_quarter' : 'ch3_cloister_med';
        if (iz === 2) return ix === 2 ? 'ch3_cathedral' : ix < 2 ? 'ch3_tenements' : 'ch3_university';
        if (iz === 3) return ix === 2 ? 'ch3_north_bastion' : ix < 2 ? 'ch3_tenements' : 'ch3_university';
        return ix === 2 ? 'ch3_north_bastion' : ix < 2 ? 'ch3_tenements' : 'ch3_catacomb_exit';
      };
      // Skip (ix=2, iz=2) because the vaulted Cathedral Nave occupies (0, -14..46) -> exactly 24 nodes!
      const hasNode = (ix: number, iz: number) => !(ix === 2 && iz === 2);
      for (let iz = 0; iz < czs.length; iz++) {
        for (let ix = 0; ix < cxs.length; ix++) {
          if (!hasNode(ix, iz)) continue;
          const id = `ch3_n_${ix}_${iz}`;
          patrolNodesSpec.push({
            id,
            x: cxs[ix],
            z: czs[iz],
            isIntersection: ix === 1 || ix === 3 || iz === 0 || iz === 4,
            isPlaza: (ix === 2 && (iz === 1 || iz === 3)) || ((ix === 1 || ix === 3) && iz === 2),
            districtId: catDist(ix, iz),
          });
          if (ix > 0 && hasNode(ix - 1, iz)) patrolEdges.push([`ch3_n_${ix - 1}_${iz}`, id]);
          if (iz > 0 && hasNode(ix, iz - 1)) patrolEdges.push([`ch3_n_${ix}_${iz - 1}`, id]);
        }
      }
    } else {
      // =======================================================================
      // CHAPTER IV FINALE (480m) — THE CRADLE & QUARANTINE RING
      // Deep -8.0m Tectonic Breach Crater at (0, 0) + Ashen Heights Suburb (SW),
      // East Refinery Outskirts (SE), FOB Vanguard (NW), Northeast Relay Ridge (NE),
      // North Quarantine Gate & East Perimeter Lift!
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 202), 202);
      reserveZone(0, 202, 9.5);
      objectivePos = new THREE.Vector3(0, getHeightAt(0, -22), -22);

      // 4 Wide Radial Access Roads into the -8m Crater + Outer Quarantine Ring + Neighborhood Streets
      roads.push({ x: 0, z: 126, w: 18, d: 174, kind: 'street' });
      roads.push({ x: 0, z: -126, w: 18, d: 174, kind: 'street' });
      roads.push({ x: -126, z: 0, w: 174, d: 18, kind: 'street' });
      roads.push({ x: 126, z: 0, w: 174, d: 18, kind: 'street' });
      roads.push({ x: -112, z: 0, w: 16, d: 352, kind: 'highway' });
      roads.push({ x: 112, z: 0, w: 16, d: 352, kind: 'highway' });
      roads.push({ x: 0, z: 112, w: 352, d: 16, kind: 'highway' });
      roads.push({ x: 0, z: -112, w: 352, d: 16, kind: 'highway' });
      roads.push({ x: -168, z: 0, w: 14, d: 352, kind: 'street' });
      roads.push({ x: 168, z: 0, w: 14, d: 352, kind: 'street' });
      roads.push({ x: 0, z: 174, w: 352, d: 14, kind: 'street' });
      roads.push({ x: 0, z: -174, w: 352, d: 14, kind: 'street' });
      waterZones.push({ x: 0, z: 0, w: 84, d: 84, radius: 42 });

      decalBuilder.addTerrainStrip(0, 62, 0, 208, 0.65, 0.0, 0.25, 0.24, 0.04, getHeightAt, 28);
      decalBuilder.addTerrainStrip(0, -208, 0, -62, 0.65, 0.0, 0.25, 0.24, 0.04, getHeightAt, 28);
      decalBuilder.addTerrainStrip(-174, 112, 174, 112, 0.55, 0.0, 0.25, 0.22, 0.04, getHeightAt, 32);
      decalBuilder.addTerrainStrip(-174, -112, 174, -112, 0.55, 0.0, 0.25, 0.22, 0.04, getHeightAt, 32);
      placeRoadSignGantry(0, 152, 0);
      placeRoadSignGantry(0, -152, 0);
      placeRoadSignGantry(-112, 0, Math.PI / 2);
      placeRoadSignGantry(112, 0, Math.PI / 2);

      // --- DEEP -8m TECTONIC BREACH CRATER CORE AT (0, 0) ---
      const lavaGeo = new THREE.RingGeometry(4.6, 20.5, 40);
      lavaGeo.rotateX(-Math.PI / 2);
      const lavaMat = new THREE.MeshStandardMaterial({
        color: 0xff3c14,
        emissive: 0xff280a,
        emissiveIntensity: 3.4,
        roughness: 0.4,
        metalness: 0.1,
        transparent: true,
        opacity: 0.58,
      });
      applyHeightFog(lavaMat, assetLoader.getWorldUniforms());
      ownedGeometries.push(lavaGeo);
      ownedMaterials.push(lavaMat);
      const lavaMesh = new THREE.Mesh(lavaGeo, lavaMat);
      lavaMesh.position.set(0, -7.84, 0);
      root.add(lavaMesh);

      // 22 Floating Volcanic Obsidian Shards hovering above the Mega-Spire breach (1 InstancedMesh draw call!)
      const shardGeo = new THREE.OctahedronGeometry(1.2, 0);
      addWhiteVertexColors(shardGeo);
      const shardInst = new THREE.InstancedMesh(
        shardGeo,
        assetLoader.getSharedMaterial('pbr_carapace'),
        22
      );
      ownedGeometries.push(shardGeo);
      const sdummy = new THREE.Object3D();
      for (let i = 0; i < 22; i++) {
        const ang = (i / 22) * Math.PI * 2;
        const rad = 10 + (i % 4) * 5.2;
        const sy = 4 + (i % 5) * 4.0;
        sdummy.position.set(Math.cos(ang) * rad, sy, Math.sin(ang) * rad);
        sdummy.rotation.set(i * 0.7, i * 1.1, i * 0.4);
        sdummy.scale.set(0.75 + (i % 3) * 0.45, 1.6 + (i % 4) * 0.55, 0.75 + (i % 2) * 0.4);
        sdummy.updateMatrix();
        shardInst.setMatrixAt(i, sdummy.matrix);
      }
      shardInst.instanceMatrix.needsUpdate = true;
      shardInst.computeBoundingSphere();
      root.add(shardInst);
      batcher.createdMeshes.push(shardInst);

      // Monumental 1.45x Central Mega-Spire + 2 Flank Spires + Crater Vent Fire Sites
      placeSpire(0, 0, 1.45);
      placeSpire(-34, -22, 0.95);
      placeSpire(34, 22, 0.95);
      fireSites.push({ pos: new THREE.Vector3(0, getHeightAt(0, 0) + 1.2, 0), scale: 2.3, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(-14, getHeightAt(-14, -14) + 0.5, -14), scale: 1.5, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(14, getHeightAt(14, 14) + 0.5, 14), scale: 1.5, kind: 'crater' });

      // --- 1. ASHEN HEIGHTS SUBURB (SW, 10 Enterable Buildings) ---
      const heightsHouses: Array<[number, number, number, string]> = [
        [-138, 174, -Math.PI / 2, 'Ashen Heights #1'],
        [-138, 140, -Math.PI / 2, 'Ashen Heights #3'],
        [-138, 84, -Math.PI / 2, 'Ashen Heights #5'],
        [-198, 174, Math.PI / 2, 'Ashen Heights #2'],
        [-198, 140, Math.PI / 2, 'Ashen Heights #4'],
        [-198, 84, Math.PI / 2, 'Ashen Heights #6'],
        [-168, 204, Math.PI, 'Ashen Ridge Cul-de-Sac'],
      ];
      heightsHouses.forEach(([hx, hz, hr, hName], idx) => {
        placeHouse(hx, hz, hr, hName, 'salvage');
        placeInteriorCrate(
          hx,
          hz,
          hr,
          -2.4,
          -2.0,
          `ch4_ah_${idx}`,
          `${hName} Evac Bag`,
          idx === 2
            ? [{ itemId: 'conduit_keycard', qty: 1 }, { itemId: 'suture_kit', qty: 2 }]
            : randomLoot(idx % 3 === 0 ? 'medical' : 'common'),
          { rarity: idx % 3 === 0 ? 'medical' : 'common' }
        );
      });
      placeClinic(-138, 46, -Math.PI / 2, 'Ashen Heights Clinic', 'med');
      placeInteriorCrate(-138, 46, -Math.PI / 2, 0.0, -3.2, 'ch4_ah_cl1', 'Heights Trauma Locker', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeInteriorCrate(-138, 46, -Math.PI / 2, -4.4, -3.2, 'ch4_ah_cl2', 'Evacuation Med Case', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeGasStation(-82, 146, 0, 'Heights Evacuation Fuel', 'salvage');
      placeInteriorCrate(-82, 146, 0, 0.3, -5.2, 'ch4_ah_gas', 'Evac Fuel Kiosk Box', randomLoot('common'));
      placeGarage(-206, 36, Math.PI / 2, 'Suburb Auto Garage', 'salvage');
      placeInteriorCrate(-206, 36, Math.PI / 2, -2.4, -2.4, 'ch4_ah_gar', 'Heights Garage Locker', randomLoot('military'), {
        rarity: 'military',
      });

      placeFenceRun(-126, 132, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(-126, 96, 3, Math.PI / 2, new Set([1]));
      placeFenceRun(-210, 132, 3, Math.PI / 2, new Set([1]));

      // --- 2. EAST REFINERY OUTSKIRTS (SE, 9 Enterable Buildings) ---
      placeGarage(138, 146, Math.PI / 2, 'Refinery Service Bay 1', 'armory');
      placeInteriorCrate(138, 146, Math.PI / 2, -2.4, -2.4, 'ch4_ref_g1', 'Refinery Tool Armory', randomLoot('military'), {
        rarity: 'military',
      });
      placeGarage(138, 86, Math.PI / 2, 'Refinery Service Bay 2', 'salvage');
      placeInteriorCrate(138, 86, Math.PI / 2, -2.4, -2.4, 'ch4_ref_g2', 'Pump Hardware Crate', randomLoot('common'));
      placeGarage(198, 146, -Math.PI / 2, 'Refinery Service Bay 3', 'armory');
      placeInteriorCrate(198, 146, -Math.PI / 2, -2.4, -2.4, 'ch4_ref_g3', 'Heavy Plate Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeWarehouseEnterable(198, 88, -Math.PI / 2, 'Refinery Storage Hall A', 'salvage');
      placeInteriorCrate(198, 88, -Math.PI / 2, 4.5, 2.5, 'ch4_ref_w1', 'Refinery Bulk Salvage', randomLoot('common'));
      placeWarehouseEnterable(158, 42, Math.PI, 'Refinery Storage Hall B', 'armory');
      placeInteriorCrate(158, 42, Math.PI, -4.5, 2.5, 'ch4_ref_w2', 'Convoy Ordinance Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeGasStation(82, 146, 0, 'Refinery Tanker Depot', 'salvage');
      placeInteriorCrate(82, 146, 0, 0.3, -5.2, 'ch4_ref_gas', 'Tanker Office Safe', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'ammo_tin', qty: 1 },
      ], { rarity: 'military' });
      placeStorefrontEnterable(138, 200, Math.PI, 'Refinery Logistics Office', 'salvage');
      placeInteriorCrate(138, 200, Math.PI, -2.2, -2.2, 'ch4_ref_s1', 'Logistics Crate', randomLoot('common'));
      placeStorefrontEnterable(198, 200, Math.PI, 'Dispatch Security Post', 'armory');
      placeInteriorCrate(198, 200, Math.PI, -2.2, -2.2, 'ch4_ref_s2', 'Security Guard Locker', randomLoot('military'), {
        rarity: 'military',
      });
      placeHouse(206, 40, -Math.PI / 2, 'Shift Supervisor House', 'salvage');
      placeInteriorCrate(206, 40, -Math.PI / 2, -2.4, -2.0, 'ch4_ref_hs', 'Supervisor Med Bag', randomLoot('medical'), {
        rarity: 'medical',
      });

      // --- 3. FOB VANGUARD COMPOUND (NW, 7 Enterable Buildings) ---
      placeWarehouseEnterable(-142, -74, 0, 'FOB Vanguard HQ', 'armory');
      placeInteriorCrate(-142, -74, 0, 4.5, -2.5, 'ch4_fob_hq', 'Vanguard Tactical Cache', randomLoot('military'), {
        rarity: 'military',
        logId: 'log_10',
      });
      placeWarehouseEnterable(-142, -142, Math.PI, 'FOB Heavy Armory', 'armory');
      placeInteriorCrate(-142, -142, Math.PI, 4.5, 2.5, 'ch4_fob_arm', 'Heavy Rail Munitions', randomLoot('military'), {
        rarity: 'military',
      });
      placeClinic(-204, -102, Math.PI / 2, 'FOB Trauma Station', 'med');
      placeInteriorCrate(-204, -102, Math.PI / 2, 0.0, -3.2, 'ch4_fob_med', 'Combat Surgical Kit', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeGarage(-204, -56, Math.PI / 2, 'FOB Motor Pool', 'armory');
      placeInteriorCrate(-204, -56, Math.PI / 2, -2.4, -2.4, 'ch4_fob_g1', 'Motor Pool Ammo Tin', randomLoot('military'), {
        rarity: 'military',
      });
      placeGarage(-204, -148, Math.PI / 2, 'FOB Ordinance Bay', 'armory');
      placeInteriorCrate(-204, -148, Math.PI / 2, -2.4, -2.4, 'ch4_fob_g2', 'Ordinance Plate Rack', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(-82, -146, 0, 'Vanguard Comms Bunker', 'armory');
      placeInteriorCrate(-82, -146, 0, -2.2, -2.2, 'ch4_fob_com', 'Comms Decryption Case', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'armor_plate', qty: 1 },
      ], { rarity: 'military' });
      placeStorefrontEnterable(-142, -200, 0, 'FOB Barracks Annex', 'salvage');
      placeInteriorCrate(-142, -200, 0, -2.2, -2.2, 'ch4_fob_brk', 'Barracks Footlocker', randomLoot('common'));

      // --- 4. NORTHEAST RELAY RIDGE (NE, 6 Enterable Buildings) ---
      placeWarehouseEnterable(142, -74, 0, 'Relay Power Substation', 'alien');
      placeInteriorCrate(142, -74, 0, -4.5, -2.5, 'ch4_rel_1', 'Substation Harmonic Cell', [
        { itemId: 'harmonic_core', qty: 1 },
        { itemId: 'ammo_tin', qty: 1 },
      ], { rarity: 'military' });
      placeWarehouseEnterable(142, -142, Math.PI, 'Relay Capacitor Hall', 'alien');
      placeInteriorCrate(142, -142, Math.PI, -4.5, 2.5, 'ch4_rel_2', 'Capacitor Reserve Box', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(204, -74, -Math.PI / 2, 'Telemetry Control', 'alien');
      placeInteriorCrate(204, -74, -Math.PI / 2, -2.2, -2.2, 'ch4_rel_3', 'Telemetry Sensor Kit', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(204, -142, -Math.PI / 2, 'Relay Guard Post', 'armory');
      placeInteriorCrate(204, -142, -Math.PI / 2, -2.2, -2.2, 'ch4_rel_4', 'Guard Armory Case', randomLoot('military'), {
        rarity: 'military',
      });
      placeGarage(142, -200, 0, 'Substation Service Bay', 'salvage');
      placeInteriorCrate(142, -200, 0, -2.4, -2.4, 'ch4_rel_gar', 'High-Voltage Parts Box', randomLoot('common'));
      placeClinic(82, -146, 0, 'Ridge Field Aid', 'med');
      placeInteriorCrate(82, -146, 0, 0.0, -3.2, 'ch4_rel_med', 'Ridge Trauma Supply', randomLoot('medical'), {
        rarity: 'medical',
      });

      // --- 5. CRATER RIM BUNKERS, NORTH QUARANTINE GATE & SOUTH OVERLOOK (6 Enterable -> Total 38!) ---
      placeWarehouseEnterable(-86, -22, Math.PI / 2, 'West Rim Command Bunker', 'armory');
      placeInteriorCrate(-86, -22, Math.PI / 2, -4.5, -2.8, 'ch4_rim_w', 'West Rim Rail Munitions', randomLoot('military'), {
        rarity: 'military',
      });
      placeWarehouseEnterable(86, -22, -Math.PI / 2, 'East Rim Command Bunker', 'armory');
      placeInteriorCrate(86, -22, -Math.PI / 2, 4.5, -2.8, 'ch4_rim_e', 'East Rim Trauma & Ammo', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(-46, -196, 0, 'North Gatehouse W', 'armory');
      placeInteriorCrate(-46, -196, 0, -2.2, -2.2, 'ch4_ng_w', 'North Gate Munitions', randomLoot('military'), {
        rarity: 'military',
      });
      placeStorefrontEnterable(46, -196, 0, 'North Gatehouse E', 'armory');
      placeInteriorCrate(46, -196, 0, -2.2, -2.2, 'ch4_ng_e', 'Quarantine Med Stash', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeStorefrontEnterable(-44, 196, Math.PI / 2, 'South Convoy Command', 'med');
      placeInteriorCrate(-44, 196, Math.PI / 2, -2.2, -2.2, 'ch4_ovl_w', 'Overlook Trauma Case', randomLoot('medical'), {
        rarity: 'medical',
      });
      placeStorefrontEnterable(44, 196, -Math.PI / 2, 'Overlook Supply Shed', 'salvage');
      placeInteriorCrate(44, 196, -Math.PI / 2, -2.2, -2.2, 'ch4_ovl_e', 'Overlook Ammo Case', [
        { itemId: 'ammo_tin', qty: 1 },
        { itemId: 'armor_plate', qty: 1 },
        { itemId: 'suture_kit', qty: 1 },
      ], { rarity: 'military' });

      // Outer Quarantine Ring Framing Apartment Shells (0 extra draw calls — merges into static PBR!)
      for (const [ax, az, ar, sy] of [
        [-218, 186, Math.PI / 2, 0.95], [218, 186, -Math.PI / 2, 0.98],
        [-218, -192, Math.PI / 2, 1.02], [218, -192, -Math.PI / 2, 0.96],
        [-84, 218, Math.PI, 0.9], [84, 218, Math.PI, 0.92],
        [-84, -218, 0, 0.96], [84, -218, 0, 0.94],
      ]) {
        placeApartmentShell(ax, az, ar, sy);
      }

      // Objective Dampener + Crater Rim & Exterior Crates (total = 44 crates: 39 indoors + 5 crater/rim!)
      placeCrate(
        'damp_node',
        'Breach Dampener Telemetry Case',
        0,
        -22,
        [
          { itemId: 'dampener_unit', qty: 1 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_09' }
      );
      placeCrate('ch4_cr_1', 'South Crater Ramp Supply', -16, 48, randomLoot('military'), { rarity: 'military' });
      placeCrate('ch4_cr_2', 'East Crater Ramp Cache', 48, -16, randomLoot('medical'), { rarity: 'medical' });
      placeCrate('ch4_cr_3', 'West Rim Overpass Stash', -52, 42, randomLoot('military'), { rarity: 'military' });
      placeCrate('ch4_cr_4', 'North Quarantine Convoy Box', 18, -166, randomLoot('military'), { rarity: 'military' });

      // Crater Rim Tactical Cover: Collapsed Overpass Ribs, Gantry Frame, Sandbag Bunkers, Convoys
      placeOverpassSegment(-44, 52, 0.35, false);
      placeOverpassSegment(44, 52, -0.35, false);
      placeGantryCrane(0, -82, 0);

      placeSandbagBunker(-14, 182, 0);
      placeSandbagBunker(14, 182, 0);
      placeSandbagBunker(-124, -56, 0);
      placeSandbagBunker(-160, -56, 0);
      placeSandbagBunker(124, -56, 0);
      placeSandbagBunker(160, -56, 0);
      placeSandbagBunker(-68, 22, Math.PI / 2);
      placeSandbagBunker(68, 22, -Math.PI / 2);
      placeSandbagBunker(-24, -172, 0);
      placeSandbagBunker(24, -172, 0);

      placeBus(-20, 166, 0.22, true);
      placeBus(20, 166, -0.22, false);
      placeBus(-16, -164, -0.18, true);
      placeBus(166, 126, 0.15, false);
      for (const [cx, cz, cr, burn] of [
        [-28, 96, 0.3, false], [28, 96, -0.3, true], [-32, -88, 0.25, false], [32, -88, -0.25, true],
        [-26, 18, 0.5, true], [26, -18, -0.5, false], [-152, 132, 0.12, false], [-152, 92, -0.15, false],
        [152, 126, 0.2, true], [182, 66, -0.25, false], [-156, -108, 0.18, false], [156, -108, -0.2, true],
        [-84, 166, 1.5, false], [84, 166, 1.6, false], [176, -34, 0.22, false], [-176, -34, -0.2, false],
      ] as [number, number, number, boolean][]) {
        placeCar(cx, cz, cr, burn);
      }

      for (const [bx, bz, br] of [
        [0, 162, 0], [-18, 72, 0.3], [18, 72, -0.3], [-18, -72, -0.3], [18, -72, 0.3],
        [-72, -16, Math.PI / 2], [72, -16, Math.PI / 2], [0, -166, 0], [-146, -102, 0], [146, -102, 0],
      ]) {
        placeBarricade(bx, bz, br);
      }
      placeOpenContainer(-118, 22, Math.PI / 2, 0);
      placeOpenContainer(118, 22, -Math.PI / 2, 2);
      placeContainer(-126, 30, 0, true, 1);
      placeContainer(126, 30, 0, true, 3);

      for (const [bx, bz] of [
        [-10, 192], [10, 192], [-72, -22], [72, -22], [-126, -62], [126, -62],
        [-14, -184], [14, -184], [178, -14], [-182, 14],
      ]) {
        placeBurnBarrel(bx, bz);
      }
      for (const [tx, tz] of [
        [-154, 170], [-184, 62], [-124, 56], [124, 56], [184, 168],
        [-184, -172], [184, -172], [-74, -174], [74, -174],
      ]) {
        placeDeadTree(tx, tz, 0.95 + rng() * 0.28);
      }
      for (let i = 0; i < 38; i++) {
        const rx = (rng() - 0.5) * 420;
        const rz = (rng() - 0.5) * 420;
        if (isSpaceFree(rx, rz, 3.8)) placeRubble(rx, rz, 1.0 + rng() * 0.5, false);
      }

      // 3 Field Terminals & 3 Locked Vaults
      const [taX, taZ] = localToWorld(-142, -74, 0, -4.5, -2.5);
      placeTerminal('term_ch4_alpha', 'FOB Vanguard Terminal Alpha', taX, taZ, 0, {
        unlocksVaultId: 'vault_ch4_fob',
        hackDuration: 4.0,
      });
      const [tb2X, tb2Z] = localToWorld(142, -74, 0, 4.5, -2.5);
      placeTerminal('term_ch4_beta', 'Relay Ridge Terminal Beta', tb2X, tb2Z, 0, {
        unlocksVaultId: 'vault_ch4_relay',
        hackDuration: 4.0,
      });
      const [trX, trZ] = localToWorld(-86, -22, Math.PI / 2, 4.5, 2.5);
      placeTerminal('term_ch4_rim', 'Crater Rim Dampener Uplink', trX, trZ, Math.PI / 2, {
        unlocksVaultId: 'vault_ch4_gate',
        hackDuration: 4.0,
      });

      const [vf2X, vf2Z] = localToWorld(-142, -142, Math.PI, -4.5, -2.5);
      placeVault(
        'vault_ch4_fob',
        'FOB Sovereign Countermeasure Vault',
        vf2X,
        vf2Z,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'suture_kit', qty: 2 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch4_alpha', requiresKeycard: false, breachDuration: 4.5, rotY: Math.PI }
      );
      const [vrX, vrZ] = localToWorld(142, -142, Math.PI, 4.5, -2.5);
      placeVault(
        'vault_ch4_relay',
        'Relay Ridge Alien Tech Safe',
        vrX,
        vrZ,
        [
          { itemId: 'harmonic_core', qty: 2 },
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch4_beta', requiresKeycard: true, breachDuration: 4.8, rotY: Math.PI }
      );
      placeVault(
        'vault_ch4_gate',
        'North Quarantine Gate Armory',
        0,
        -188,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'suture_kit', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch4_rim', requiresKeycard: true, breachDuration: 4.8 }
      );

      // 2 Story Logs matching storyLogs.ts
      placeStoryLogNode('log_09', 'Breach Depth-Sounder Log [log_09]', 10, -20);
      const [l10x, l10z] = localToWorld(-142, -74, 0, 0.0, 2.5);
      placeStoryLogNode('log_10', 'Final Transmission Beacon [log_10]', l10x, l10z);

      // 4 Extraction Points (East Perimeter Lift + North Quarantine Bore + Ashen Heights Conduit + Relay Conduit)
      placeExtract('ext_cradle_east', 'East Perimeter Lift', 186, -8, -Math.PI / 2, false, true);
      placeExtract('ext_cradle_north', 'North Quarantine Bore', 0, -214, 0, false, true);
      placeExtract('ext_cradle_sw', 'Ashen Heights Storm Conduit', -204, 6, Math.PI / 2, true, true);
      placeExtract('ext_cradle_ne', 'Relay Ridge Conduit', 202, -196, 0, true, true);

      // 10 Distress Cache Spots across all 8 districts
      addDistressSpot(-168, 132, 'ch4_ashen_heights');
      addDistressSpot(-112, 74, 'ch4_ashen_heights');
      addDistressSpot(168, 132, 'ch4_east_outskirts');
      addDistressSpot(112, 74, 'ch4_east_outskirts');
      addDistressSpot(-42, 0, 'ch4_cradle_core');
      addDistressSpot(42, 0, 'ch4_cradle_core');
      addDistressSpot(-168, -108, 'ch4_fob_vanguard');
      addDistressSpot(168, -108, 'ch4_relay_ridge');
      addDistressSpot(-56, -174, 'ch4_north_wall');
      addDistressSpot(148, -14, 'ch4_lift_extract');

      // Spawns: 2H (Sovereign-01 crater/rim + Outer-Ring Escort!) / 6S / 4AR / 8IC
      // All pairwise >= 44m, player >= 95m!
      harvesterSpawns.push(
        [
          new THREE.Vector3(0, getHeightAt(0, -56), -56),
          new THREE.Vector3(56, getHeightAt(56, -42), -42),
          new THREE.Vector3(56, getHeightAt(56, 42), 42),
          new THREE.Vector3(-56, getHeightAt(-56, 42), 42),
          new THREE.Vector3(-56, getHeightAt(-56, -42), -42),
        ],
        [
          new THREE.Vector3(-112, getHeightAt(-112, 0), 0),
          new THREE.Vector3(-112, getHeightAt(-112, -112), -112),
          new THREE.Vector3(112, getHeightAt(112, -112), -112),
          new THREE.Vector3(112, getHeightAt(112, 112), 112),
          new THREE.Vector3(-112, getHeightAt(-112, 112), 112),
        ]
      );
      stalkerSpawns.push(
        new THREE.Vector3(-168, getHeightAt(-168, 112), 112),
        new THREE.Vector3(168, getHeightAt(168, 112), 112),
        new THREE.Vector3(-112, getHeightAt(-112, -112), -112),
        new THREE.Vector3(112, getHeightAt(112, -112), -112),
        new THREE.Vector3(112, getHeightAt(112, 0), 0),
        new THREE.Vector3(0, getHeightAt(0, -174), -174)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-168, getHeightAt(-168, 14), 14), faction: 'ash_runner' },
        { pos: new THREE.Vector3(168, getHeightAt(168, 14), 14), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-112, getHeightAt(-112, 112), 112), faction: 'ash_runner' },
        { pos: new THREE.Vector3(112, getHeightAt(112, 112), 112), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-168, getHeightAt(-168, -112), -112), faction: 'iron_choir' },
        { pos: new THREE.Vector3(168, getHeightAt(168, -112), -112), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-56, getHeightAt(-56, -112), -112), faction: 'iron_choir' },
        { pos: new THREE.Vector3(56, getHeightAt(56, -112), -112), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-48, getHeightAt(-48, 72), 72), faction: 'iron_choir' },
        { pos: new THREE.Vector3(48, getHeightAt(48, 72), 72), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-64, getHeightAt(-64, -174), -174), faction: 'iron_choir' },
        { pos: new THREE.Vector3(64, getHeightAt(64, -174), -174), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(0, getHeightAt(0, 112), 112),
        new THREE.Vector3(-112, getHeightAt(-112, 0), 0),
        new THREE.Vector3(112, getHeightAt(112, -112), -112)
      );

      // 24-Node Connected Crater Rim + Outer Quarantine Ring + Neighborhood Street Patrol Graph
      patrolNodesSpec = [
        // Inner 8-node Crater Rim / Radial Ring (Sovereign-01 hunting circuit!)
        { id: 'ch4_in_s', x: 0, z: 56, isIntersection: true, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_sw', x: -46, z: 36, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_w', x: -56, z: 0, isIntersection: true, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_nw', x: -46, z: -46, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_n', x: 0, z: -56, isPlaza: true, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_ne', x: 46, z: -46, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_e', x: 56, z: 0, isIntersection: true, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_se', x: 46, z: 36, districtId: 'ch4_cradle_core' },
        // Mid 8-node Outer Quarantine Ring Boulevard (±112m)
        { id: 'ch4_mid_s', x: 0, z: 112, isPlaza: true, districtId: 'ch4_south_ridge' },
        { id: 'ch4_mid_sw', x: -112, z: 112, isIntersection: true, districtId: 'ch4_ashen_heights' },
        { id: 'ch4_mid_w', x: -112, z: 0, isIntersection: true, districtId: 'ch4_ashen_heights' },
        { id: 'ch4_mid_nw', x: -112, z: -112, isIntersection: true, districtId: 'ch4_fob_vanguard' },
        { id: 'ch4_mid_n', x: 0, z: -112, isPlaza: true, districtId: 'ch4_north_wall' },
        { id: 'ch4_mid_ne', x: 112, z: -112, isIntersection: true, districtId: 'ch4_relay_ridge' },
        { id: 'ch4_mid_e', x: 112, z: 0, isIntersection: true, districtId: 'ch4_lift_extract' },
        { id: 'ch4_mid_se', x: 112, z: 112, isIntersection: true, districtId: 'ch4_east_outskirts' },
        // Outer 8-node Neighborhood District Spoke & Corner Nodes (±168..174m)
        { id: 'ch4_out_sw1', x: -168, z: 112, isPlaza: true, districtId: 'ch4_ashen_heights' },
        { id: 'ch4_out_sw2', x: -168, z: 0, districtId: 'ch4_ashen_heights' },
        { id: 'ch4_out_nw1', x: -168, z: -112, isPlaza: true, districtId: 'ch4_fob_vanguard' },
        { id: 'ch4_out_nw2', x: -112, z: -174, districtId: 'ch4_fob_vanguard' },
        { id: 'ch4_out_n', x: 0, z: -174, isIntersection: true, districtId: 'ch4_north_wall' },
        { id: 'ch4_out_ne1', x: 168, z: -112, isPlaza: true, districtId: 'ch4_relay_ridge' },
        { id: 'ch4_out_e', x: 168, z: 0, isIntersection: true, districtId: 'ch4_lift_extract' },
        { id: 'ch4_out_se1', x: 168, z: 112, isPlaza: true, districtId: 'ch4_east_outskirts' },
      ];
      patrolEdges = [
        // Inner ring
        ['ch4_in_s', 'ch4_in_sw'], ['ch4_in_sw', 'ch4_in_w'], ['ch4_in_w', 'ch4_in_nw'],
        ['ch4_in_nw', 'ch4_in_n'], ['ch4_in_n', 'ch4_in_ne'], ['ch4_in_ne', 'ch4_in_e'],
        ['ch4_in_e', 'ch4_in_se'], ['ch4_in_se', 'ch4_in_s'],
        // Mid Quarantine Ring
        ['ch4_mid_s', 'ch4_mid_sw'], ['ch4_mid_sw', 'ch4_mid_w'], ['ch4_mid_w', 'ch4_mid_nw'],
        ['ch4_mid_nw', 'ch4_mid_n'], ['ch4_mid_n', 'ch4_mid_ne'], ['ch4_mid_ne', 'ch4_mid_e'],
        ['ch4_mid_e', 'ch4_mid_se'], ['ch4_mid_se', 'ch4_mid_s'],
        // 4 Radial connections (Inner <-> Mid)
        ['ch4_in_s', 'ch4_mid_s'], ['ch4_in_n', 'ch4_mid_n'],
        ['ch4_in_w', 'ch4_mid_w'], ['ch4_in_e', 'ch4_mid_e'],
        // Outer Neighborhood Spokes & Cross-links
        ['ch4_mid_sw', 'ch4_out_sw1'], ['ch4_out_sw1', 'ch4_out_sw2'], ['ch4_out_sw2', 'ch4_mid_w'],
        ['ch4_out_sw2', 'ch4_out_nw1'], ['ch4_mid_nw', 'ch4_out_nw1'], ['ch4_mid_nw', 'ch4_out_nw2'],
        ['ch4_out_nw2', 'ch4_out_n'], ['ch4_mid_n', 'ch4_out_n'],
        ['ch4_out_n', 'ch4_mid_ne'], ['ch4_mid_ne', 'ch4_out_ne1'], ['ch4_out_ne1', 'ch4_out_e'],
        ['ch4_mid_e', 'ch4_out_e'], ['ch4_out_e', 'ch4_out_se1'], ['ch4_mid_se', 'ch4_out_se1'],
      ];
    }

    // =========================================================================
    // 5. AUTOMATED PLACEMENT, GROUNDING & PATROL GRAPH VALIDATION PASS
    //    Runs BEFORE static batch finalization so validated prop bodies merge in place!
    // =========================================================================
    validateAndGroundPosition(playerSpawn, 1.15, colliders, half, getHeightAt);

    for (const c of crates) {
      validateAndGroundPosition(c.pos, 0.85, colliders, half, getHeightAt);
      c.mesh.position.copy(c.pos);
    }
    for (const t of terminals) {
      validateAndGroundPosition(t.pos, 0.9, colliders, half, getHeightAt);
      t.mesh.position.copy(t.pos);
    }
    for (const v of vaults) {
      validateAndGroundPosition(v.pos, 1.0, colliders, half, getHeightAt);
      v.mesh.position.copy(v.pos);
    }
    for (const n of storyLogNodes) {
      validateAndGroundPosition(n.pos, 0.75, colliders, half, getHeightAt);
      n.mesh.position.copy(n.pos);
    }
    for (const ep of extractPoints) {
      const oldPos = ep.pos.clone();
      validateAndGroundPosition(ep.pos, 1.2, colliders, half, getHeightAt);
      const delta = ep.pos.clone().sub(oldPos);
      ep.mesh.position.copy(ep.pos);
      ep.beaconPos.add(delta);
      if (ep.pooledLightSlot !== undefined && renderer) {
        renderer.setPooledLight(
          ep.pooledLightSlot,
          ep.beaconPos,
          ep.isConduit ? 0x2de0ff : 0x2ef586,
          6.0,
          24
        );
      }
    }
    for (const spot of distressCacheSpots) {
      validateAndGroundPosition(spot.pos, 1.35, colliders, half, getHeightAt);
    }
    for (const sp of stalkerSpawns) {
      validateAndGroundPosition(sp, 1.5, colliders, half, getHeightAt);
    }
    for (const rs of rivalSpawns) {
      validateAndGroundPosition(rs.pos, 1.0, colliders, half, getHeightAt);
    }
    for (const dz of supplyDropLandingZones) {
      validateAndGroundPosition(dz, 2.2, colliders, half, getHeightAt);
    }
    for (const route of harvesterSpawns) {
      for (const wp of route) {
        validateAndGroundPosition(wp, 2.4, colliders, half, getHeightAt);
      }
    }

    const patrolGraph = buildConnectedPatrolGraph(
      patrolNodesSpec,
      patrolEdges,
      colliders,
      half,
      getHeightAt
    );

    const firstObj = crates.find((c) => c.isObjective);
    if (firstObj) {
      objectivePos.copy(firstObj.pos);
    } else {
      objectivePos.y = getHeightAt(objectivePos.x, objectivePos.z);
    }

    // =========================================================================
    // 6. FINALIZE MERGED STATIC WORLD, INSTANCED INTERACTIVE PROPS (CRATES,
    //    TERMINALS, EXTRACTION VALVES, STORY LOGS), WATER, DECALS & SKYLINE RING
    // =========================================================================
    const polymerMat = assetLoader.getSharedMaterial('pbr_polymer');
    const tmpMat = new THREE.Matrix4();
    const tmpCol = new THREE.Color();

    let sharedEmissiveInstMat: THREE.MeshStandardMaterial | null = null;
    const getSharedEmissiveInstMat = (): THREE.MeshStandardMaterial => {
      if (!sharedEmissiveInstMat) {
        sharedEmissiveInstMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0xffffff,
          emissiveIntensity: 1.0,
          roughness: 0.25,
          metalness: 0.1,
          vertexColors: false,
        });
        applyInstancedEmissiveHeightFog(sharedEmissiveInstMat, assetLoader.getWorldUniforms());
        ownedMaterials.push(sharedEmissiveInstMat);
      }
      return sharedEmissiveInstMat;
    };

    // Merge EVERY crate & vault static Crate_Body into per-material static world (0 extra draw calls!)
    // and render ALL crate+vault Lids in ONE InstancedMesh & ALL LEDs in ONE InstancedMesh (2 draw calls TOTAL!)
    if (instancedLootProxies.length > 0) {
      const count = instancedLootProxies.length;

      for (let i = 0; i < count; i++) {
        const entry = instancedLootProxies[i];
        entry.rootGroup.updateMatrix();
        entry.lidProxy.updateMatrix();
        for (const sub of crateTpl.bodyParts) {
          tmpMat.multiplyMatrices(entry.rootGroup.matrix, sub.localMatrix);
          batcher.addStaticPart(sub.geometry, sub.material, tmpMat);
        }
      }

      // 1 Draw Call for ALL Crate & Vault Hinged Lids
      const crateLidInst = new THREE.InstancedMesh(crateTpl.lidGeo, polymerMat, count);
      crateLidInst.castShadow = true;
      crateLidInst.receiveShadow = true;
      crateLidInst.frustumCulled = false;

      for (let i = 0; i < count; i++) {
        const entry = instancedLootProxies[i];
        entry.lastRotX = entry.lidProxy.rotation.x;
        tmpMat.multiplyMatrices(entry.rootGroup.matrix, entry.lidProxy.matrix);
        crateLidInst.setMatrixAt(i, tmpMat);
      }
      crateLidInst.instanceMatrix.needsUpdate = true;
      crateLidInst.computeBoundingSphere();

      const lidSyncMat = new THREE.Matrix4();
      crateLidInst.onBeforeRender = () => {
        let dirty = false;
        for (let i = 0; i < instancedLootProxies.length; i++) {
          const e = instancedLootProxies[i];
          const rx = e.lidProxy.rotation.x;
          if (rx !== e.lastRotX) {
            e.lastRotX = rx;
            e.rootGroup.updateMatrix();
            e.lidProxy.updateMatrix();
            lidSyncMat.multiplyMatrices(e.rootGroup.matrix, e.lidProxy.matrix);
            crateLidInst.setMatrixAt(i, lidSyncMat);
            dirty = true;
          }
        }
        if (dirty) crateLidInst.instanceMatrix.needsUpdate = true;
      };
      root.add(crateLidInst);
      batcher.createdMeshes.push(crateLidInst);

      // 1 Draw Call for ALL Crate & Vault HDR Emissive LEDs
      const crateLedInst = new THREE.InstancedMesh(crateTpl.ledGeo, getSharedEmissiveInstMat(), count);
      crateLedInst.castShadow = false;
      crateLedInst.receiveShadow = false;
      crateLedInst.frustumCulled = false;

      for (let i = 0; i < count; i++) {
        const entry = instancedLootProxies[i];
        tmpMat.multiplyMatrices(entry.rootGroup.matrix, crateTpl.ledLocalMatrix);
        crateLedInst.setMatrixAt(i, tmpMat);

        const hex = entry.ledProxyMat.emissive.getHex();
        const inten = entry.ledProxyMat.emissiveIntensity;
        entry.lastEmissiveHex = hex;
        entry.lastEmissiveIntensity = inten;
        tmpCol.copy(entry.ledProxyMat.emissive).multiplyScalar(inten);
        crateLedInst.setColorAt(i, tmpCol);
      }
      crateLedInst.instanceMatrix.needsUpdate = true;
      if (crateLedInst.instanceColor) crateLedInst.instanceColor.needsUpdate = true;
      crateLedInst.computeBoundingSphere();

      const ledSyncCol = new THREE.Color();
      crateLedInst.onBeforeRender = () => {
        let dirty = false;
        for (let i = 0; i < instancedLootProxies.length; i++) {
          const e = instancedLootProxies[i];
          const hex = e.ledProxyMat.emissive.getHex();
          const inten = e.ledProxyMat.emissiveIntensity;
          if (hex !== e.lastEmissiveHex || inten !== e.lastEmissiveIntensity) {
            e.lastEmissiveHex = hex;
            e.lastEmissiveIntensity = inten;
            ledSyncCol.copy(e.ledProxyMat.emissive).multiplyScalar(inten);
            crateLedInst.setColorAt(i, ledSyncCol);
            dirty = true;
          }
        }
        if (dirty && crateLedInst.instanceColor) {
          crateLedInst.instanceColor.needsUpdate = true;
        }
      };
      root.add(crateLedInst);
      batcher.createdMeshes.push(crateLedInst);
    }

    // Merge EVERY Field Terminal body into static PBR world & render ALL screens + LEDs in 2 InstancedMeshes
    if (instancedTerminalProxies.length > 0) {
      const count = instancedTerminalProxies.length;
      const emissiveMat = getSharedEmissiveInstMat();

      for (let i = 0; i < count; i++) {
        const entry = instancedTerminalProxies[i];
        entry.rootGroup.updateMatrix();
        for (const sub of terminalTpl.bodyParts) {
          tmpMat.multiplyMatrices(entry.rootGroup.matrix, sub.localMatrix);
          batcher.addStaticPart(sub.geometry, sub.material, tmpMat);
        }
      }

      const termScreenInst = new THREE.InstancedMesh(terminalTpl.screenGeo, emissiveMat, count);
      termScreenInst.castShadow = false;
      termScreenInst.receiveShadow = false;
      termScreenInst.frustumCulled = false;

      const termLedInst = new THREE.InstancedMesh(terminalTpl.ledGeo, emissiveMat, count);
      termLedInst.castShadow = false;
      termLedInst.receiveShadow = false;
      termLedInst.frustumCulled = false;

      for (let i = 0; i < count; i++) {
        const entry = instancedTerminalProxies[i];
        tmpMat.multiplyMatrices(entry.rootGroup.matrix, terminalTpl.screenLocalMatrix);
        termScreenInst.setMatrixAt(i, tmpMat);
        const sHex = entry.screenProxyMat.emissive.getHex();
        const sInten = entry.screenProxyMat.emissiveIntensity;
        entry.lastScreenHex = sHex;
        entry.lastScreenIntensity = sInten;
        tmpCol.copy(entry.screenProxyMat.emissive).multiplyScalar(sInten);
        termScreenInst.setColorAt(i, tmpCol);

        tmpMat.multiplyMatrices(entry.rootGroup.matrix, terminalTpl.ledLocalMatrix);
        termLedInst.setMatrixAt(i, tmpMat);
        const lHex = entry.ledProxyMat.emissive.getHex();
        const lInten = entry.ledProxyMat.emissiveIntensity;
        entry.lastLedHex = lHex;
        entry.lastLedIntensity = lInten;
        tmpCol.copy(entry.ledProxyMat.emissive).multiplyScalar(lInten);
        termLedInst.setColorAt(i, tmpCol);
      }
      termScreenInst.instanceMatrix.needsUpdate = true;
      if (termScreenInst.instanceColor) termScreenInst.instanceColor.needsUpdate = true;
      termScreenInst.computeBoundingSphere();

      termLedInst.instanceMatrix.needsUpdate = true;
      if (termLedInst.instanceColor) termLedInst.instanceColor.needsUpdate = true;
      termLedInst.computeBoundingSphere();

      const termSyncCol = new THREE.Color();
      termScreenInst.onBeforeRender = () => {
        let dirty = false;
        for (let i = 0; i < instancedTerminalProxies.length; i++) {
          const e = instancedTerminalProxies[i];
          const hex = e.screenProxyMat.emissive.getHex();
          const inten = e.screenProxyMat.emissiveIntensity;
          if (hex !== e.lastScreenHex || inten !== e.lastScreenIntensity) {
            e.lastScreenHex = hex;
            e.lastScreenIntensity = inten;
            termSyncCol.copy(e.screenProxyMat.emissive).multiplyScalar(inten);
            termScreenInst.setColorAt(i, termSyncCol);
            dirty = true;
          }
        }
        if (dirty && termScreenInst.instanceColor) {
          termScreenInst.instanceColor.needsUpdate = true;
        }
      };
      termLedInst.onBeforeRender = () => {
        let dirty = false;
        for (let i = 0; i < instancedTerminalProxies.length; i++) {
          const e = instancedTerminalProxies[i];
          const hex = e.ledProxyMat.emissive.getHex();
          const inten = e.ledProxyMat.emissiveIntensity;
          if (hex !== e.lastLedHex || inten !== e.lastLedIntensity) {
            e.lastLedHex = hex;
            e.lastLedIntensity = inten;
            termSyncCol.copy(e.ledProxyMat.emissive).multiplyScalar(inten);
            termLedInst.setColorAt(i, termSyncCol);
            dirty = true;
          }
        }
        if (dirty && termLedInst.instanceColor) {
          termLedInst.instanceColor.needsUpdate = true;
        }
      };

      root.add(termScreenInst);
      root.add(termLedInst);
      batcher.createdMeshes.push(termScreenInst, termLedInst);
    }

    // Merge EVERY Extraction Hatch base/beacon into static PBR world & render ALL rotating Valve_Wheels in 1 InstancedMesh
    if (instancedExtractValveProxies.length > 0) {
      const count = instancedExtractValveProxies.length;

      for (let i = 0; i < count; i++) {
        const entry = instancedExtractValveProxies[i];
        entry.rootGroup.updateMatrix();
        entry.valveProxy.updateMatrix();
        for (const sub of hatchTpl.bodyParts) {
          tmpMat.multiplyMatrices(entry.rootGroup.matrix, sub.localMatrix);
          batcher.addStaticPart(sub.geometry, sub.material, tmpMat);
        }
      }

      const valveInst = new THREE.InstancedMesh(
        hatchTpl.valveGeo,
        assetLoader.getSharedMaterial('pbr_rusted_metal'),
        count
      );
      valveInst.castShadow = true;
      valveInst.receiveShadow = true;
      valveInst.frustumCulled = false;

      for (let i = 0; i < count; i++) {
        const entry = instancedExtractValveProxies[i];
        entry.lastRotY = entry.valveProxy.rotation.y;
        tmpMat.multiplyMatrices(entry.rootGroup.matrix, entry.valveProxy.matrix);
        valveInst.setMatrixAt(i, tmpMat);
      }
      valveInst.instanceMatrix.needsUpdate = true;
      valveInst.computeBoundingSphere();

      const valveSyncMat = new THREE.Matrix4();
      valveInst.onBeforeRender = () => {
        let dirty = false;
        for (let i = 0; i < instancedExtractValveProxies.length; i++) {
          const e = instancedExtractValveProxies[i];
          const ry = e.valveProxy.rotation.y;
          if (ry !== e.lastRotY) {
            e.lastRotY = ry;
            e.rootGroup.updateMatrix();
            e.valveProxy.updateMatrix();
            valveSyncMat.multiplyMatrices(e.rootGroup.matrix, e.valveProxy.matrix);
            valveInst.setMatrixAt(i, valveSyncMat);
            dirty = true;
          }
        }
        if (dirty) valveInst.instanceMatrix.needsUpdate = true;
      };
      root.add(valveInst);
      batcher.createdMeshes.push(valveInst);
    }

    // Merge EVERY Story Log base & mast into static PBR world & render ALL signal orbs in 1 InstancedMesh
    if (instancedLogOrbProxies.length > 0) {
      const count = instancedLogOrbProxies.length;
      const logBaseGeo = new THREE.BoxGeometry(0.46, 0.22, 0.34);
      const logMastGeo = new THREE.CylinderGeometry(0.025, 0.03, 0.65, 6);
      const logOrbGeo = new THREE.OctahedronGeometry(0.11, 0);
      addWhiteVertexColors(logBaseGeo);
      addWhiteVertexColors(logMastGeo);
      ownedGeometries.push(logBaseGeo, logMastGeo, logOrbGeo);

      const darkAlloyMat = assetLoader.getSharedMaterial('pbr_dark_alloy');
      const gunmetalMat = assetLoader.getSharedMaterial('pbr_gunmetal');
      const logBaseOffset = new THREE.Matrix4().makeTranslation(0, 0.11, 0);
      const logMastOffset = new THREE.Matrix4().makeTranslation(0.12, 0.5, -0.06);
      const logOrbOffset = new THREE.Matrix4().makeTranslation(0.12, 0.88, -0.06);

      const logOrbInst = new THREE.InstancedMesh(logOrbGeo, getSharedEmissiveInstMat(), count);
      logOrbInst.castShadow = false;
      logOrbInst.receiveShadow = false;
      logOrbInst.frustumCulled = false;

      for (let i = 0; i < count; i++) {
        const entry = instancedLogOrbProxies[i];
        entry.rootGroup.updateMatrix();

        tmpMat.multiplyMatrices(entry.rootGroup.matrix, logBaseOffset);
        batcher.addStaticPart(logBaseGeo, darkAlloyMat, tmpMat);

        tmpMat.multiplyMatrices(entry.rootGroup.matrix, logMastOffset);
        batcher.addStaticPart(logMastGeo, gunmetalMat, tmpMat);

        tmpMat.multiplyMatrices(entry.rootGroup.matrix, logOrbOffset);
        logOrbInst.setMatrixAt(i, tmpMat);

        const hex = entry.ledProxyMat.emissive.getHex();
        const inten = entry.ledProxyMat.emissiveIntensity;
        entry.lastEmissiveHex = hex;
        entry.lastEmissiveIntensity = inten;
        tmpCol.copy(entry.ledProxyMat.emissive).multiplyScalar(inten);
        logOrbInst.setColorAt(i, tmpCol);
      }
      logOrbInst.instanceMatrix.needsUpdate = true;
      if (logOrbInst.instanceColor) logOrbInst.instanceColor.needsUpdate = true;
      logOrbInst.computeBoundingSphere();

      const logSyncCol = new THREE.Color();
      logOrbInst.onBeforeRender = () => {
        let dirty = false;
        for (let i = 0; i < instancedLogOrbProxies.length; i++) {
          const e = instancedLogOrbProxies[i];
          const hex = e.ledProxyMat.emissive.getHex();
          const inten = e.ledProxyMat.emissiveIntensity;
          if (hex !== e.lastEmissiveHex || inten !== e.lastEmissiveIntensity) {
            e.lastEmissiveHex = hex;
            e.lastEmissiveIntensity = inten;
            logSyncCol.copy(e.ledProxyMat.emissive).multiplyScalar(inten);
            logOrbInst.setColorAt(i, logSyncCol);
            dirty = true;
          }
        }
        if (dirty && logOrbInst.instanceColor) {
          logOrbInst.instanceColor.needsUpdate = true;
        }
      };
      root.add(logOrbInst);
      batcher.createdMeshes.push(logOrbInst);
    }

    const identityMatrix = new THREE.Matrix4();
    const sidewalkGeo = sidewalkBuilder.build();
    if (sidewalkGeo) {
      ownedGeometries.push(sidewalkGeo);
      batcher.addStaticPart(
        sidewalkGeo,
        assetLoader.getSharedMaterial('pbr_sidewalk'),
        identityMatrix
      );
    }

    const railGeo = railBuilder.build();
    if (railGeo) {
      ownedGeometries.push(railGeo);
      batcher.addStaticPart(
        railGeo,
        assetLoader.getSharedMaterial('pbr_rusted_metal'),
        identityMatrix
      );
    }

    const waterGeo = waterBuilder.build();
    if (waterGeo) {
      const waterMat = new THREE.MeshStandardMaterial({
        color: 0x16242d,
        roughness: 0.06,
        metalness: 0.25,
        transparent: true,
        opacity: 0.72,
        envMapIntensity: 1.9,
      });
      applyHeightFog(waterMat, assetLoader.getWorldUniforms());
      ownedGeometries.push(waterGeo);
      ownedMaterials.push(waterMat);
      const waterMesh = new THREE.Mesh(waterGeo, waterMat);
      waterMesh.receiveShadow = true;
      root.add(waterMesh);
    }

    const decalGeo = decalBuilder.build();
    if (decalGeo) {
      const decalMat = new THREE.MeshStandardMaterial({
        map: assetLoader.getRoadMarkingsTexture(),
        transparent: true,
        depthWrite: false,
        roughness: 0.72,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      applyHeightFog(decalMat, assetLoader.getWorldUniforms());
      ownedGeometries.push(decalGeo);
      ownedMaterials.push(decalMat);
      const decalMesh = new THREE.Mesh(decalGeo, decalMat);
      decalMesh.receiveShadow = true;
      root.add(decalMesh);
    }

    // Finalize all batched InstancedMeshes & per-material merged static meshes
    batcher.finalize(root);

    // 96-Tower Distant Ruined Skyline Ring beyond mapHalf + 40..160 (1 draw call!)
    const skyline = buildDistantSkylineRing(half, rng, chapter.theme);
    ownedGeometries.push(skyline.geometry);
    ownedMaterials.push(skyline.material);
    root.add(skyline.mesh);

    // Pre-build Zero-GC SpatialColliderGrid once after all colliders are finalized!
    rebuildColliderGrid(colliders);

    // Configure Landmark Pooled Lights (Slots 3 & 4 — ZERO new THREE.PointLight created!)
    if (renderer) {
      if (fireSites.length > 0) {
        const primaryFire = fireSites.find((f) => f.kind === 'vehicle') ?? fireSites[0];
        renderer.setPooledLight(3, primaryFire.pos, 0xff621a, 7.2, 26);
      } else {
        renderer.clearPooledLight(3);
      }
      if (chapter.theme === 'cradle') {
        renderer.setPooledLight(4, new THREE.Vector3(0, -1.5, 0), 0xff2812, 16.0, 48);
      } else if (chapter.theme === 'cathedral') {
        renderer.setPooledLight(4, new THREE.Vector3(-44, 6.0, -6), 0xff2814, 12.0, 38);
      } else if (fireSites.length > 1) {
        renderer.setPooledLight(4, fireSites[1].pos, 0xff6820, 5.8, 22);
      } else {
        renderer.clearPooledLight(4);
      }
    }

    const mapLayout: MapLayoutData = {
      roads,
      buildings,
      waterZones,
      zoneLabels,
    };

    // =========================================================================
    // 7. COMPLETE GPU RESOURCE DISPOSAL (Zero GPU Leaks!)
    // =========================================================================
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;

      for (const g of ownedGeometries) {
        g.dispose();
      }
      for (const m of ownedMaterials) {
        disposeMaterialAndOwnedTextures(m);
      }
      for (const inst of batcher.createdMeshes) {
        inst.dispose();
      }
      for (const mg of batcher.createdGeometries) {
        mg.dispose();
      }
      skyline.mesh.dispose();

      if (renderer) {
        renderer.clearPooledLight(3);
        renderer.clearPooledLight(4);
        renderer.clearPooledLight(5);
      }

      root.clear();
    };

    return {
      root,
      size,
      colliders,
      getHeightAt,
      mapLayout,
      crates,
      terminals,
      vaults,
      storyLogNodes,
      extractPoints,
      fireSites,
      shelterZones,
      playerSpawn,
      harvesterSpawns,
      stalkerSpawns,
      rivalSpawns,
      supplyDropLandingZones,
      objectivePos,
      patrolGraph,
      distressCacheSpots,
      dispose,
    };
  }
}

import * as THREE from 'three';
import {
  assetLoader,
  disposeMaterialAndOwnedTextures,
  ModelKey,
  PbrMaterialName,
} from '../core/AssetLoader';
import { CONTAINER_ARCHETYPE_META } from '../data/items';
import { rebuildColliderGrid, WorldCollider } from '../gameplay/PhysicsHelper';
import {
  ChapterDef,
  ChapterId,
  ContainerArchetype,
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
  containerKind?: ContainerArchetype;
  searchDuration?: number;
  searchNoiseDb?: number;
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

interface InstancedLogBeaconProxy {
  rootGroup: THREE.Group;
  ledProxyMat: THREE.MeshStandardMaterial;
  lastEmissiveHex: number;
  lastEmissiveIntensity: number;
}

interface DeferredContextualProp {
  crate: MapLootCrate;
  propKey: ModelKey;
  rotY: number;
  tintHex?: number;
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

function addWhiteVertexColors(geo: THREE.BufferGeometry, rgb: [number, number, number] = [1, 1, 1]): void {
  if (geo.attributes.color) return;
  const pos = geo.attributes.position;
  if (!pos) return;
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    cols[i * 3] = rgb[0];
    cols[i * 3 + 1] = rgb[1];
    cols[i * 3 + 2] = rgb[2];
  }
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

function subtractIntervals(
  start: number,
  end: number,
  cuts: Array<[number, number]>,
  minLen = 0.8
): Array<[number, number]> {
  let segs: Array<[number, number]> = [[Math.min(start, end), Math.max(start, end)]];
  for (let c = 0; c < cuts.length; c++) {
    const c0 = Math.min(cuts[c][0], cuts[c][1]);
    const c1 = Math.max(cuts[c][0], cuts[c][1]);
    const next: Array<[number, number]> = [];
    for (let i = 0; i < segs.length; i++) {
      const [s0, s1] = segs[i];
      if (c1 <= s0 || c0 >= s1) {
        next.push([s0, s1]);
      } else {
        if (c0 - s0 >= minLen) next.push([s0, c0]);
        if (s1 - c1 >= minLen) next.push([c1, s1]);
      }
    }
    segs = next;
  }
  return segs;
}

/**
 * Deterministic 160x160 sculpted terrain heightfield (1 draw call) with bilinear interpolation
 * and optional walkable ramp overlays for 380m-520m open-world sandboxes.
 */
class TerrainHeightfield {
  readonly segs = 160;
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
 * Merges ALL static architecture, interstitial props, catenary wires, 3D roads/sidewalks,
 * contextual containers & interactive prop bodies by shared PBR material
 * (1 draw call per unique shared material across the entire 380m-520m world!).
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
        const tintable =
          matName === 'pbr_painted_chassis' ||
          matName === 'pbr_corrugated' ||
          matName === 'pbr_tactical_fabric' ||
          matName === 'pbr_brick_ruin';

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
 * Lightweight merged geometry builder for 3D asphalt roads, raised concrete sidewalks/curbs/driveways,
 * lane decals, rail beds, tectonic magma fissures, and water sheets.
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
    color: [number, number, number] = [1, 1, 1],
    colors4?: [
      [number, number, number],
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ]
  ): void {
    const base = this.pos.length / 3;
    const pts = [p0, p1, p2, p3];
    const uvs = [uv0, uv1, uv2, uv3];
    for (let i = 0; i < 4; i++) {
      this.pos.push(pts[i][0], pts[i][1], pts[i][2]);
      this.norm.push(normal[0], normal[1], normal[2]);
      this.uv.push(uvs[i][0], uvs[i][1]);
      const c = colors4 ? colors4[i] : color;
      this.col.push(c[0], c[1], c[2]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  addFlatRect(cx: number, cz: number, w: number, d: number, y: number, uvScale = 0.1): void {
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

  addWorldAsphaltRect(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    yOffset: number,
    uvScale: number,
    getHeightAt: (x: number, z: number) => number,
    color: [number, number, number] = [0.88, 0.9, 0.92]
  ): void {
    const w = maxX - minX;
    const d = maxZ - minZ;
    if (w < 0.2 || d < 0.2) return;
    const segX = Math.max(1, Math.round(w / 6));
    const segZ = Math.max(1, Math.round(d / 6));
    const dx = w / segX;
    const dz = d / segZ;

    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const x0 = minX + ix * dx;
        const x1 = x0 + dx;
        const z0 = minZ + iz * dz;
        const z1 = z0 + dz;
        this.addQuad(
          [x0, getHeightAt(x0, z0) + yOffset, z0],
          [x0, getHeightAt(x0, z1) + yOffset, z1],
          [x1, getHeightAt(x1, z1) + yOffset, z1],
          [x1, getHeightAt(x1, z0) + yOffset, z0],
          [x0 * uvScale, z0 * uvScale],
          [x0 * uvScale, z1 * uvScale],
          [x1 * uvScale, z1 * uvScale],
          [x1 * uvScale, z0 * uvScale],
          [0, 1, 0],
          color
        );
      }
    }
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
    vFixed?: [number, number],
    edgeColors?: [[number, number, number], [number, number, number]]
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

      if (edgeColors) {
        const mx0 = cx0;
        const mz0 = cz0;
        const mx1 = cx1;
        const mz1 = cz1;
        const vMid = (uMin + uMax) * 0.5;
        const cEdge = edgeColors[0];
        const cCore = edgeColors[1];
        this.addQuad(
          [ax0, getHeightAt(ax0, az0) + yOffset, az0],
          [ax1, getHeightAt(ax1, az1) + yOffset, az1],
          [mx1, getHeightAt(mx1, mz1) + yOffset, mz1],
          [mx0, getHeightAt(mx0, mz0) + yOffset, mz0],
          [uMin, v0],
          [uMin, v1],
          [vMid, v1],
          [vMid, v0],
          [0, 1, 0],
          cCore,
          [cEdge, cEdge, cCore, cCore]
        );
        this.addQuad(
          [mx0, getHeightAt(mx0, mz0) + yOffset, mz0],
          [mx1, getHeightAt(mx1, mz1) + yOffset, mz1],
          [bx1, getHeightAt(bx1, bz1) + yOffset, bz1],
          [bx0, getHeightAt(bx0, bz0) + yOffset, bz0],
          [vMid, v0],
          [vMid, v1],
          [uMax, v1],
          [uMax, v0],
          [0, 1, 0],
          cCore,
          [cCore, cCore, cEdge, cEdge]
        );
      } else {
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
  }

  addSlab(
    cx: number,
    cz: number,
    w: number,
    d: number,
    slabHeight: number,
    uvScale: number,
    getHeightAt: (x: number, z: number) => number,
    color: [number, number, number] = [0.91, 0.92, 0.94]
  ): void {
    if (w < 0.25 || d < 0.25) return;
    const hx = w * 0.5;
    const hz = d * 0.5;
    const segX = Math.max(1, Math.round(w / 8));
    const segZ = Math.max(1, Math.round(d / 8));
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

  addLocalSlab(
    ox: number,
    oz: number,
    rotY: number,
    lx0: number,
    lx1: number,
    lz0: number,
    lz1: number,
    slabHeight: number,
    uvScale: number,
    getHeightAt: (x: number, z: number) => number,
    color: [number, number, number] = [0.87, 0.88, 0.9]
  ): void {
    const w = lx1 - lx0;
    const d = lz1 - lz0;
    if (w < 0.2 || d < 0.2) return;
    const segX = Math.max(1, Math.round(w / 5));
    const segZ = Math.max(1, Math.round(d / 5));
    const dx = w / segX;
    const dz = d / segZ;

    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a0 = lx0 + ix * dx;
        const a1 = a0 + dx;
        const b0 = lz0 + iz * dz;
        const b1 = b0 + dz;
        const [wx00, wz00] = localToWorld(ox, oz, rotY, a0, b0);
        const [wx01, wz01] = localToWorld(ox, oz, rotY, a0, b1);
        const [wx11, wz11] = localToWorld(ox, oz, rotY, a1, b1);
        const [wx10, wz10] = localToWorld(ox, oz, rotY, a1, b0);
        this.addQuad(
          [wx00, getHeightAt(wx00, wz00) + slabHeight, wz00],
          [wx01, getHeightAt(wx01, wz01) + slabHeight, wz01],
          [wx11, getHeightAt(wx11, wz11) + slabHeight, wz11],
          [wx10, getHeightAt(wx10, wz10) + slabHeight, wz10],
          [wx00 * uvScale, wz00 * uvScale],
          [wx01 * uvScale, wz01 * uvScale],
          [wx11 * uvScale, wz11 * uvScale],
          [wx10 * uvScale, wz10 * uvScale],
          [0, 1, 0],
          color
        );
      }
    }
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

/**
 * Procedural 3-sided prism sagging catenary overhead powerline builder.
 * Merges straight into shared `pbr_dark_alloy` at 0 extra WebGL draw calls!
 */
class CatenaryCableBuilder {
  private pos: number[] = [];
  private norm: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  addSpan(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    sagMeters: number,
    radius = 0.026,
    segments = 6
  ): void {
    const dx = bx - ax;
    const dz = bz - az;
    const hLen = Math.hypot(dx, dz);
    if (hLen < 0.5) return;

    // Orthonormal cross-section basis around wire tangent
    const rx = -dz / hLen;
    const rz = dx / hLen;
    const ringAngles = [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3];
    const baseVert = this.pos.length / 3;

    for (let s = 0; s <= segments; s++) {
      const u = s / segments;
      const px = ax + dx * u;
      const pz = az + dz * u;
      const py = ay + (by - ay) * u - 4 * sagMeters * u * (1 - u);

      for (let k = 0; k < 3; k++) {
        const ang = ringAngles[k];
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const nx = rx * ca;
        const ny = sa;
        const nz = rz * ca;
        this.pos.push(px + nx * radius, py + ny * radius, pz + nz * radius);
        this.norm.push(nx, ny, nz);
        this.uv.push(u * hLen * 0.25, k / 3);
        this.col.push(0.54, 0.57, 0.62);
      }
    }

    for (let s = 0; s < segments; s++) {
      const r0 = baseVert + s * 3;
      const r1 = r0 + 3;
      for (let k = 0; k < 3; k++) {
        const kNext = (k + 1) % 3;
        const a = r0 + k;
        const b = r1 + k;
        const c = r1 + kNext;
        const d = r0 + kNext;
        this.idx.push(a, b, c, a, c, d);
      }
    }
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

interface RoadAxisSpec {
  coord: number;
  start: number;
  end: number;
  width: number;
  kind: NonNullable<MapRoadDef['kind']>;
  withSidewalks: boolean;
  swWidth: number;
  withMarkings: boolean;
}

/**
 * Generates non-overlapping 3D asphalt roads, clipped raised concrete sidewalks & curbs,
 * and road lane/crosswalk decals for EVERY primary and secondary street (ZERO Z-fighting!).
 */
class RoadNetworkBuilder {
  private nsRoads: RoadAxisSpec[] = [];
  private ewRoads: RoadAxisSpec[] = [];

  addNS(
    x: number,
    z0: number,
    z1: number,
    width: number,
    kind: NonNullable<MapRoadDef['kind']> = 'street',
    withSidewalks = true,
    swWidth = 2.4,
    withMarkings = true
  ): void {
    this.nsRoads.push({
      coord: x,
      start: Math.min(z0, z1),
      end: Math.max(z0, z1),
      width,
      kind,
      withSidewalks,
      swWidth,
      withMarkings,
    });
  }

  addEW(
    z: number,
    x0: number,
    x1: number,
    width: number,
    kind: NonNullable<MapRoadDef['kind']> = 'street',
    withSidewalks = true,
    swWidth = 2.4,
    withMarkings = true
  ): void {
    this.ewRoads.push({
      coord: z,
      start: Math.min(x0, x1),
      end: Math.max(x0, x1),
      width,
      kind,
      withSidewalks,
      swWidth,
      withMarkings,
    });
  }

  emit(
    roadsOut: MapRoadDef[],
    asphaltBuilder: MergedQuadBuilder,
    sidewalkBuilder: MergedQuadBuilder,
    decalBuilder: MergedQuadBuilder,
    getHeightAt: (x: number, z: number) => number
  ): void {
    const roadY = 0.036;
    const decalY = 0.068;
    const curbH = 0.145;

    // 1. N-S Roads (continuous asphalt along Z; decals & sidewalks split cleanly at E-W intersections)
    for (const ns of this.nsRoads) {
      const len = ns.end - ns.start;
      const midZ = (ns.start + ns.end) * 0.5;
      roadsOut.push({ x: ns.coord, z: midZ, w: ns.width, d: len, kind: ns.kind });

      asphaltBuilder.addWorldAsphaltRect(
        ns.coord - ns.width * 0.5,
        ns.coord + ns.width * 0.5,
        ns.start,
        ns.end,
        roadY,
        0.22,
        getHeightAt
      );

      const ewCuts: Array<[number, number]> = [];
      for (const ew of this.ewRoads) {
        if (ns.coord >= ew.start - ns.width && ns.coord <= ew.end + ns.width) {
          ewCuts.push([ew.coord - ew.width * 0.5 - 0.15, ew.coord + ew.width * 0.5 + 0.15]);
        }
      }

      if (ns.withMarkings) {
        const markSegs = subtractIntervals(ns.start + 2, ns.end - 2, ewCuts, 4.0);
        for (const [s0, s1] of markSegs) {
          const steps = Math.max(2, Math.round((s1 - s0) / 8));
          decalBuilder.addTerrainStrip(
            ns.coord,
            s0,
            ns.coord,
            s1,
            ns.kind === 'highway' ? 0.68 : 0.48,
            0.0,
            0.25,
            0.24,
            decalY,
            getHeightAt,
            steps
          );
          if (ns.width >= 22) {
            const laneOff = ns.width * 0.24;
            decalBuilder.addTerrainStrip(
              ns.coord - laneOff,
              s0,
              ns.coord - laneOff,
              s1,
              0.42,
              0.25,
              0.5,
              0.16,
              decalY,
              getHeightAt,
              steps
            );
            decalBuilder.addTerrainStrip(
              ns.coord + laneOff,
              s0,
              ns.coord + laneOff,
              s1,
              0.42,
              0.25,
              0.5,
              0.16,
              decalY,
              getHeightAt,
              steps
            );
          }
        }
      }

      if (ns.withSidewalks && ns.swWidth > 0.3) {
        const swSegs = subtractIntervals(ns.start, ns.end, ewCuts, 2.5);
        const offX = ns.width * 0.5 + ns.swWidth * 0.5;
        for (const [s0, s1] of swSegs) {
          const scz = (s0 + s1) * 0.5;
          const sd = s1 - s0;
          sidewalkBuilder.addSlab(ns.coord - offX, scz, ns.swWidth, sd, curbH, 0.24, getHeightAt);
          sidewalkBuilder.addSlab(ns.coord + offX, scz, ns.swWidth, sd, curbH, 0.24, getHeightAt);
        }
      }
    }

    // 2. E-W Roads (asphalt, sidewalks & decals split cleanly around N-S roads so ZERO quads overlap!)
    for (const ew of this.ewRoads) {
      const len = ew.end - ew.start;
      const midX = (ew.start + ew.end) * 0.5;
      roadsOut.push({ x: midX, z: ew.coord, w: len, d: ew.width, kind: ew.kind });

      const nsRoadCuts: Array<[number, number]> = [];
      const nsSwCuts: Array<[number, number]> = [];
      for (const ns of this.nsRoads) {
        if (ew.coord >= ns.start - ew.width && ew.coord <= ns.end + ew.width) {
          nsRoadCuts.push([ns.coord - ns.width * 0.5, ns.coord + ns.width * 0.5]);
          const extra = ns.withSidewalks ? ns.swWidth + 0.12 : 0.12;
          nsSwCuts.push([ns.coord - ns.width * 0.5 - extra, ns.coord + ns.width * 0.5 + extra]);

          // Stamp crosswalk zebra bars at major street intersections
          if (ew.withMarkings && ns.withMarkings && (ns.width >= 14 || ew.width >= 14)) {
            const cwHalf = Math.min(ns.width * 0.42, 9.5);
            const zCross = ew.coord + (ew.coord >= 0 ? ew.width * 0.5 + 1.6 : -(ew.width * 0.5 + 1.6));
            if (zCross > ns.start + 3 && zCross < ns.end - 3) {
              decalBuilder.addTerrainStrip(
                ns.coord - cwHalf,
                zCross,
                ns.coord + cwHalf,
                zCross,
                2.4,
                0.75,
                1.0,
                0.1,
                decalY + 0.003,
                getHeightAt,
                4,
                [0.5, 1.0]
              );
            }
          }
        }
      }

      const asphaltSegs = subtractIntervals(ew.start, ew.end, nsRoadCuts, 0.5);
      for (const [x0, x1] of asphaltSegs) {
        asphaltBuilder.addWorldAsphaltRect(
          x0,
          x1,
          ew.coord - ew.width * 0.5,
          ew.coord + ew.width * 0.5,
          roadY,
          0.22,
          getHeightAt
        );
      }

      if (ew.withMarkings) {
        const markSegs = subtractIntervals(ew.start + 2, ew.end - 2, nsSwCuts, 4.0);
        for (const [x0, x1] of markSegs) {
          const steps = Math.max(2, Math.round((x1 - x0) / 8));
          decalBuilder.addTerrainStrip(
            x0,
            ew.coord,
            x1,
            ew.coord,
            ew.kind === 'highway' ? 0.65 : 0.46,
            0.0,
            0.25,
            0.24,
            decalY,
            getHeightAt,
            steps
          );
        }
      }

      if (ew.withSidewalks && ew.swWidth > 0.3) {
        const swSegs = subtractIntervals(ew.start, ew.end, nsSwCuts, 2.5);
        const offZ = ew.width * 0.5 + ew.swWidth * 0.5;
        for (const [x0, x1] of swSegs) {
          const scx = (x0 + x1) * 0.5;
          const sw = x1 - x0;
          sidewalkBuilder.addSlab(scx, ew.coord - offZ, sw, ew.swWidth, curbH, 0.24, getHeightAt);
          sidewalkBuilder.addSlab(scx, ew.coord + offZ, sw, ew.swWidth, curbH, 0.24, getHeightAt);
        }
      }
    }
  }
}

const CAR_TINTS = [0x4c5966, 0x6b3a32, 0x3b483d, 0x69645a, 0x2f353d, 0x5c4f3d];
const PICKUP_TINTS = [0x3b5368, 0x7a382c, 0x425643, 0x7c7568, 0x343a42, 0x6e563a];
const VAN_TINTS = [0xd4d9de, 0x3d4e5f, 0x5c4c3c, 0x48564a, 0x6d737a];
const DUMPSTER_TINTS = [0x2f4d3b, 0x2e4559, 0x5e3d2e, 0x3d4348];
const HOUSE_BRICK_TINTS = [0xffffff, 0xe8dfd5, 0xd8c8be, 0xcfd6dc, 0xe2d2c2];
const BODEGA_AWNING_TINTS = [0xb84336, 0x2e6448, 0x34597a, 0x9e6b2e, 0x7a3b48];
const MOTEL_TINTS = [0xe4d7c8, 0xcfd8de, 0xd9c2b2, 0xd8d2c5];
const FEMA_TENT_TINTS = [0x6e785c, 0x7d7660, 0x5f6d5e];
const CONTAINER_TINTS = [0x2a526e, 0x7c3a28, 0x45563b, 0x8a6d2e, 0x515862];

const ARCHETYPE_PROP_KEY: Partial<Record<ContainerArchetype, ModelKey>> = {
  medicine_cabinet: 'prop_med_cabinet',
  pantry_rations: 'prop_pantry_shelf',
  workbench_toolbox: 'prop_toolbox_bench',
  police_locker: 'prop_police_locker',
  civilian_duffel: 'prop_civilian_duffel',
};

function buildDistantSkylineRing(
  half: number,
  rng: () => number,
  chapterId: ChapterId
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

  const texSet = assetLoader.getTextureSet(
    chapterId === 'ch3' ? 'gothic_stone' : chapterId === 'prologue' ? 'brick_ruin' : 'window_facade'
  );
  const tintColor =
    chapterId === 'ch4'
      ? 0x160f0f
      : chapterId === 'ch3'
      ? 0x15131a
      : chapterId === 'ch2'
      ? 0x171412
      : chapterId === 'prologue'
      ? 0x151d24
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
    const dist = half + 38 + distFrac * 125;
    const tx = Math.cos(angle) * dist;
    const tz = Math.sin(angle) * dist;
    const w = chapterId === 'prologue' ? 10 + rng() * 14 : 14 + rng() * 22;
    const d = chapterId === 'prologue' ? 10 + rng() * 14 : 14 + rng() * 22;
    // Outskirts-to-Downtown silhouette progression: low suburban roofs/treeline in Ch0 -> towering metropolis in Ch3/Ch4
    const aboveGround =
      chapterId === 'prologue'
        ? 7 + rng() * 11 + distFrac * 8
        : chapterId === 'ch1'
        ? 12 + rng() * 20 + distFrac * 14
        : chapterId === 'ch2'
        ? 16 + rng() * 26 + distFrac * 16
        : chapterId === 'ch3'
        ? 26 + rng() * 44 + distFrac * 22
        : 22 + rng() * 38 + distFrac * 18;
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

  for (let ring = 1; ring <= 22; ring++) {
    const r = ring * 0.85;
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
    validateAndGroundPosition(tmp, 2.0, colliders, half, getHeightAt);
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
 * ONCE from `loot_crate.glb` so ALL Drop-Team Cases & Vaults render in ONLY 2 InstancedMesh draw calls!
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
  const lidPos = new THREE.Vector3(0, 0.38, -0.32);
  let ledGeo: THREE.BufferGeometry | null = null;
  let ledLocalMatrix = new THREE.Matrix4();

  const lidNode = template.getObjectByName('Crate_Lid');
  const invLid = new THREE.Matrix4();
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
      const clonedLed = m.geometry.clone();
      ownedGeometries.push(clonedLed);
      ledGeo = clonedLed;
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
      const clonedScreen = m.geometry.clone();
      ownedGeometries.push(clonedScreen);
      screenGeo = clonedScreen;
      screenLocalMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
    } else if (obj.name.includes('Terminal_LED')) {
      const clonedLed = m.geometry.clone();
      ownedGeometries.push(clonedLed);
      ledGeo = clonedLed;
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
    const instancedLogBeaconProxies: InstancedLogBeaconProxy[] = [];
    const deferredContextualProps: DeferredContextualProp[] = [];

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

    const seedMap: Record<ChapterId, number> = {
      prologue: 1019,
      ch1: 2029,
      ch2: 3037,
      ch3: 4049,
      ch4: 5059,
    };
    const rng = makeRng(seedMap[chapter.id] ?? 1019);

    // =========================================================================
    // 1. SCULPTED 160x160 OPEN-WORLD TERRAIN HEIGHTFIELD PER CHAPTER (1 Draw Call)
    // =========================================================================
    const buildTerrainFn = (): {
      heightFn: (x: number, z: number) => number;
      colorFn: (x: number, z: number, y: number, out: THREE.Color) => void;
      groundMatName: PbrMaterialName;
    } => {
      if (chapter.id === 'prologue') {
        // Day 47: Oakridge Suburbs (380m) — damp residential lawns, shallow Route 9 drainage swales & level yards
        return {
          groundMatName: 'pbr_ash_earth',
          heightFn: (x, z) => {
            const absX = Math.abs(x);
            let h = 0;
            if (absX < 10.5) {
              h = 0.04 * (1 - absX / 10.5);
            } else if (x < -10.5) {
              // Shallow roadside drainage swale along west Route 9 shoulder (x in [-16, -11])
              const swaleW = (1 - smoothstep(1.2, 3.8, Math.abs(x + 14))) * (1 - smoothstep(120, 155, Math.abs(z)));
              // Gentle raised Maple & Cedar residential lawn terrace (+0.38m)
              const westLawn = smoothstep(-20, -34, x) * (1 - smoothstep(138, 168, Math.abs(z - 10)));
              h = -0.24 * swaleW + 0.38 * westLawn;
            } else {
              const swaleE = (1 - smoothstep(1.2, 3.8, Math.abs(x - 14))) * (1 - smoothstep(120, 155, Math.abs(z)));
              const eastLawn = smoothstep(20, 34, x) * (1 - smoothstep(138, 168, Math.abs(z - 6)));
              h = -0.24 * swaleE + 0.28 * eastLawn;
            }
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 4, half + 26, edge) * 1.65;
            return h;
          },
          colorFn: (x, z, y, out) => {
            const lawnNoise = Math.sin(x * 0.055) * Math.cos(z * 0.048) * 0.5 + 0.5;
            if (y < -0.08) {
              out.setRGB(0.58, 0.57, 0.53);
            } else if (z < -112) {
              // Timberline substation gravel & ash
              out.setRGB(0.68, 0.68, 0.67);
            } else {
              // Rain-soaked suburban olive-ash lawns & mud-tracked yards
              out.setRGB(0.61 + lawnNoise * 0.07, 0.68 + lawnNoise * 0.07, 0.59 + lawnNoise * 0.06);
            }
          },
        };
      }

      if (chapter.id === 'ch1') {
        // Ch. I: Greenway Perimeter & Commuter Viaduct (460m)
        return {
          groundMatName: 'pbr_ash_earth',
          heightFn: (x, z) => {
            // Flooded central freeway underpass basin (-0.46m beneath y=-0.18m water sheet)
            const fwyMask =
              (1 - smoothstep(12.5, 17.5, Math.abs(x))) *
              (1 - smoothstep(115, 138, Math.abs(z + 10)));
            let h = -0.46 * fwyMask;
            // Flooded West Outer Canal along x = -168 for z in [-155, 110]
            const canalMask =
              (1 - smoothstep(4.5, 9.5, Math.abs(x + 168))) *
              (1 - smoothstep(120, 145, Math.abs(z + 20)));
            h = Math.min(h, -0.44 * canalMask);
            // Dry raised motel/auto-row/FEMA terraces
            const dryPad = smoothstep(18.5, 28.0, Math.abs(x)) * 0.26;
            h += dryPad * (1 - canalMask * 0.92);
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 5, half + 26, edge) * 1.85;
            return h;
          },
          colorFn: (x, z, y, out) => {
            if (y < -0.15) {
              out.setRGB(0.52, 0.58, 0.63);
            } else if (z > 120 || (Math.abs(x) > 105 && z > 20)) {
              // Suburban freeway collar grass-ash berms
              out.setRGB(0.66, 0.71, 0.65);
            } else {
              out.setRGB(0.72, 0.74, 0.76);
            }
          },
        };
      }

      if (chapter.id === 'ch2') {
        // Ch. II: Ironworks & Milltown Freight (480m)
        return {
          groundMatName: 'pbr_ash_earth',
          heightFn: (x, z) => {
            const railL = 1 - smoothstep(2.6, 6.0, Math.abs(x + 24));
            const railR = 1 - smoothstep(2.6, 6.0, Math.abs(x - 24));
            const railZ = 1 - smoothstep(170, 195, Math.abs(z + 8));
            let h = -0.42 * Math.max(railL, railR) * railZ;
            // Bricklayers' Rowhouses western terrace (+0.72m)
            const millHill = smoothstep(-66, -82, x) * (1 - smoothstep(130, 165, Math.abs(z - 42)));
            h += 0.72 * millHill;
            // Elevated North Freight Foundries pad (+0.55m)
            const foundryPad =
              smoothstep(-52, -70, x) * smoothstep(68, 86, -z) * (1 - smoothstep(195, 222, Math.abs(z)));
            h += 0.55 * foundryPad;
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 6, half + 26, edge) * 2.1;
            return h;
          },
          colorFn: (x, z, _y, out) => {
            const onRail = Math.min(Math.abs(x + 24), Math.abs(x - 24)) < 5.0 && Math.abs(z) < 190;
            if (onRail) {
              out.setRGB(0.56, 0.51, 0.47);
            } else if (x < -72 && z > -55) {
              out.setRGB(0.7, 0.68, 0.63);
            } else {
              out.setRGB(0.74, 0.69, 0.64);
            }
          },
        };
      }

      if (chapter.id === 'ch3') {
        // Ch. III: Downtown & Cathedral Ward (500m)
        return {
          groundMatName: 'pbr_ash_earth',
          heightFn: (x, z) => {
            // Flooded South Midtown Promenade basin (-0.42m beneath y=-0.16m water sheet)
            const floodBlvd =
              (1 - smoothstep(11.0, 15.5, Math.abs(x))) *
              smoothstep(76, 92, z) *
              (1 - smoothstep(204, 222, z));
            let h = -0.42 * floodBlvd;
            // Terraced Gothic Basilica podium (+0.85m)
            const naveX = 1 - smoothstep(20, 30, Math.abs(x));
            const naveZ = 1 - smoothstep(42, 54, Math.abs(z - 10));
            h += 0.85 * naveX * naveZ;
            // Twin Obsidian Spire Blast Craters at (-44, -6) and (+44, -6)
            const dW = Math.hypot(x + 44, z + 6);
            h -= 1.85 * (1 - smoothstep(4, 15.0, dW));
            h += 0.52 * Math.exp(-Math.pow((dW - 16.5) / 4.2, 2));
            const dE = Math.hypot(x - 44, z + 6);
            h -= 1.85 * (1 - smoothstep(4, 15.0, dE));
            h += 0.52 * Math.exp(-Math.pow((dE - 16.5) / 4.2, 2));
            // Old University NE terrace (+0.55m)
            const uniRise = smoothstep(92, 114, x) * smoothstep(-38, -58, z);
            h += 0.55 * uniRise;
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 6, half + 26, edge) * 2.0;
            return h;
          },
          colorFn: (x, z, y, out) => {
            const dW = Math.hypot(x + 44, z + 6);
            const dE = Math.hypot(x - 44, z + 6);
            const crater = Math.max(1 - smoothstep(3, 17, dW), 1 - smoothstep(3, 17, dE));
            if (crater > 0.1) {
              out.setRGB(0.52 + crater * 0.16, 0.4 - crater * 0.12, 0.43 - crater * 0.14);
            } else if (y < -0.15) {
              out.setRGB(0.52, 0.56, 0.62);
            } else {
              out.setRGB(0.71, 0.69, 0.73);
            }
          },
        };
      }

      // Ch. IV Finale (520m): Ground Zero — The Cradle (-8.0m Tectonic Breach Crater + Shattered Downtown Ring)
      return {
        groundMatName: 'pbr_ash_earth',
        heightFn: (x, z) => {
          const dist = Math.hypot(x, z);
          const bowlDepth = -8.0 * (1 - smoothstep(24, 68, dist));
          const rimLift = 1.35 * Math.exp(-Math.pow((dist - 75) / 13, 2));
          let h = bowlDepth + rimLift;

          // 4 broad walkable radial avenues (N, S, E, W, width ~16m) descending smoothly into the -8m crater
          const rampBand = Math.exp(-Math.pow((dist - 48) / 22, 2));
          const nsRoad = 1 - smoothstep(6.5, 14.5, Math.abs(x));
          const ewRoad = 1 - smoothstep(6.5, 14.5, Math.abs(z));
          const rampMask = Math.max(nsRoad, ewRoad) * rampBand * smoothstep(20, 32, dist);
          const smoothSlope = -8.0 * (1 - clamp((dist - 22) / 50, 0, 1));
          h = h * (1 - rampMask * 0.84) + smoothSlope * (rampMask * 0.84);

          // Level surrounding urban block plateaus beyond r > 86m so all 42 buildings sit dead-level
          const outerMask = smoothstep(82, 102, dist);
          const southPlateau = smoothstep(162, 184, z) * (1 - smoothstep(62, 92, Math.abs(x)));
          const swPlateau = smoothstep(-104, -124, x) * smoothstep(22, 40, z);
          const sePlateau = smoothstep(104, 124, x) * smoothstep(22, 40, z);
          const nwPlateau = smoothstep(-104, -124, x) * smoothstep(-26, -44, z);
          const nePlateau = smoothstep(104, 124, x) * smoothstep(-26, -44, z);
          const northPlateau = smoothstep(-164, -184, z) * (1 - smoothstep(62, 92, Math.abs(x)));

          const outerHeight =
            1.8 * southPlateau +
            0.9 * swPlateau +
            0.6 * sePlateau +
            1.4 * nwPlateau +
            1.6 * nePlateau +
            0.75 * northPlateau;

          h = h * (1 - outerMask) + (h * 0.12 + outerHeight) * outerMask;

          // Level foundation pads for West & East Crater Rim Forward Bunkers
          const rimPadW = 1 - smoothstep(12, 21, Math.hypot(x + 88, z + 30));
          const rimPadE = 1 - smoothstep(12, 21, Math.hypot(x - 88, z + 30));
          const rimPad = Math.max(rimPadW, rimPadE);
          h = h * (1 - rimPad) + 0.85 * rimPad;

          const edge = Math.max(Math.abs(x), Math.abs(z));
          h += smoothstep(half - 6, half + 28, edge) * 2.4;
          return h;
        },
        colorFn: (x, z, y, out) => {
          const dist = Math.hypot(x, z);
          if (dist < 36) {
            const heat = 1 - smoothstep(6, 34, dist);
            out.setRGB(0.38 + heat * 0.34, 0.31 + heat * 0.04, 0.3 - heat * 0.11);
          } else if (dist < 84) {
            out.setRGB(0.58, 0.53, 0.51);
          } else if (y > 1.1) {
            out.setRGB(0.74, 0.7, 0.68);
          } else {
            out.setRGB(0.65, 0.62, 0.6);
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

    const asphaltBuilder = new MergedQuadBuilder();
    const sidewalkBuilder = new MergedQuadBuilder();
    const decalBuilder = new MergedQuadBuilder();
    const railBuilder = new MergedQuadBuilder();
    const waterBuilder = new MergedQuadBuilder();
    const fissureBuilder = new MergedQuadBuilder();
    const catenaryBuilder = new CatenaryCableBuilder();
    const roadNet = new RoadNetworkBuilder();

    // =========================================================================
    // 2. COLLIDER, ARCHITECTURE, INTERSTITIAL & CONTEXTUAL CONTAINER HELPERS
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

    const stampDrivewayApron = (
      bx: number,
      bz: number,
      rotY: number,
      lx0: number,
      lx1: number,
      lz0: number,
      lz1: number,
      color: [number, number, number] = [0.85, 0.86, 0.88]
    ) => {
      sidewalkBuilder.addLocalSlab(bx, bz, rotY, lx0, lx1, lz0, lz1, 0.055, 0.25, getHeightAt, color);
    };

    // -------------------------------------------------------------------------
    // THEMED HARDCORE SURVIVAL CONTEXTUAL LOOT TABLES (All 7 Archetypes!)
    // -------------------------------------------------------------------------
    const contextualLoot = (kind: ContainerArchetype): ItemStack[] => {
      const items: ItemStack[] = [];
      if (kind === 'medicine_cabinet') {
        items.push({ itemId: 'antiseptic_cloth', qty: rng() < 0.35 ? 2 : 1 });
        if (rng() < 0.34) items.push({ itemId: 'suture_kit', qty: 1 });
        if (rng() < 0.28) items.push({ itemId: 'chem_cell', qty: 1 });
        return items;
      }
      if (kind === 'pantry_rations') {
        items.push({ itemId: 'canned_rations', qty: 1 });
        if (rng() < 0.46) items.push({ itemId: 'water_filter', qty: 1 });
        if (rng() < 0.32) items.push({ itemId: 'antiseptic_cloth', qty: 1 });
        return items;
      }
      if (kind === 'vehicle_trunk') {
        if (rng() < 0.65) items.push({ itemId: 'scrap_alloy', qty: 1 });
        if (rng() < 0.55) items.push({ itemId: 'gunpowder_tin', qty: 1 });
        if (rng() < 0.36) items.push({ itemId: 'chem_cell', qty: 1 });
        if (rng() < 0.26) items.push({ itemId: 'ammo_tin', qty: 1 });
        if (items.length === 0) items.push({ itemId: 'scrap_alloy', qty: 1 });
        return items;
      }
      if (kind === 'workbench_toolbox') {
        items.push({ itemId: 'scrap_alloy', qty: 1 });
        if (rng() < 0.58) items.push({ itemId: 'copper_coil', qty: 1 });
        if (rng() < 0.42) items.push({ itemId: 'gunpowder_tin', qty: 1 });
        if (rng() < 0.18) items.push({ itemId: 'conduit_keycard', qty: 1 });
        return items;
      }
      if (kind === 'civilian_duffel') {
        if (rng() < 0.56) items.push({ itemId: 'antiseptic_cloth', qty: 1 });
        if (rng() < 0.52) items.push({ itemId: 'canned_rations', qty: 1 });
        if (rng() < 0.4) items.push({ itemId: 'water_filter', qty: 1 });
        if (rng() < 0.22) items.push({ itemId: 'conduit_keycard', qty: 1 });
        if (items.length === 0) items.push({ itemId: 'canned_rations', qty: 1 });
        return items;
      }
      if (kind === 'police_locker') {
        items.push({ itemId: 'ammo_tin', qty: 1 });
        if (rng() < 0.55) items.push({ itemId: 'gunpowder_tin', qty: 1 });
        if (rng() < 0.38) items.push({ itemId: 'armor_plate', qty: 1 });
        if (rng() < 0.2) items.push({ itemId: 'conduit_keycard', qty: 1 });
        return items;
      }
      // drop_team_case (high-tier military case)
      items.push({ itemId: rng() < 0.65 ? 'armor_plate' : 'ammo_tin', qty: 1 });
      items.push({ itemId: rng() < 0.6 ? 'suture_kit' : 'ammo_tin', qty: 1 });
      items.push({ itemId: rng() < 0.5 ? 'copper_coil' : 'chem_cell', qty: 1 });
      if (chapter.id !== 'prologue' && chapter.id !== 'ch1' && rng() < 0.24) {
        items.push({ itemId: rng() < 0.55 ? 'harmonic_core' : 'stalker_lens', qty: 1 });
      }
      return items;
    };

    const placeContainer = (
      id: string,
      name: string,
      x: number,
      z: number,
      containerKind: ContainerArchetype,
      customItems?: ItemStack[],
      opts?: {
        isObjective?: boolean;
        rarity?: MapLootCrate['rarity'];
        logId?: string;
        rotY?: number;
        tintHex?: number;
      }
    ): MapLootCrate => {
      const isObjective = Boolean(opts?.isObjective);
      const effectiveKind: ContainerArchetype = isObjective ? 'drop_team_case' : containerKind;
      const meta = CONTAINER_ARCHETYPE_META[effectiveKind];
      const items = customItems ?? contextualLoot(effectiveKind);

      const rarity: MapLootCrate['rarity'] =
        opts?.rarity ??
        (isObjective
          ? 'objective'
          : effectiveKind === 'medicine_cabinet'
          ? 'medical'
          : effectiveKind === 'police_locker' || effectiveKind === 'drop_team_case'
          ? 'military'
          : 'common');

      const cr = new THREE.Group();
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      const rotY = opts?.rotY ?? rng() * Math.PI * 2;
      cr.position.copy(pos);
      cr.rotation.y = rotY;
      root.add(cr);

      let lidProxy: THREE.Object3D | null = null;
      let ledMat: THREE.MeshStandardMaterial | undefined;

      if (effectiveKind === 'drop_team_case') {
        lidProxy = new THREE.Object3D();
        lidProxy.name = 'Crate_Lid';
        lidProxy.position.copy(crateTpl.lidPos);
        cr.add(lidProxy);

        ledMat = new THREE.MeshStandardMaterial({
          color: isObjective ? 0x6af2ff : 0xffbe5c,
          emissive: isObjective ? 0x28e6ff : 0xff9226,
          emissiveIntensity: isObjective ? 3.8 : 2.5,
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
      }

      const crate: MapLootCrate = {
        id,
        name,
        pos,
        items,
        opened: false,
        searched: false,
        isObjective,
        rarity,
        containerKind: effectiveKind,
        searchDuration: meta.searchSec,
        searchNoiseDb: meta.noiseDb,
        logId: opts?.logId,
        mesh: cr,
        lidMesh: lidProxy,
        ledMat,
      };
      crates.push(crate);

      const propKey = ARCHETYPE_PROP_KEY[effectiveKind];
      if (propKey) {
        deferredContextualProps.push({
          crate,
          propKey,
          rotY,
          tintHex: opts?.tintHex,
        });
      }

      return crate;
    };

    const placeInteriorContainer = (
      bx: number,
      bz: number,
      bRotY: number,
      lx: number,
      lz: number,
      id: string,
      name: string,
      containerKind: ContainerArchetype,
      customItems?: ItemStack[],
      opts?: {
        isObjective?: boolean;
        rarity?: MapLootCrate['rarity'];
        logId?: string;
        localRotY?: number;
        tintHex?: number;
      }
    ): MapLootCrate => {
      const [wx, wz] = localToWorld(bx, bz, bRotY, lx, lz);
      return placeContainer(id, name, wx, wz, containerKind, customItems, {
        ...opts,
        rotY: bRotY + (opts?.localRotY ?? 0),
      });
    };

    // -------------------------------------------------------------------------
    // ENTERABLE ARCHITECTURE & EXACT #90 INTERSTITIAL BUILDERS
    // -------------------------------------------------------------------------

    // 1. Suburban House (building_house_enterable: 10.55 x 7.60 x 9.68m, front porch +Z, rear exit -Z)
    const placeHouse = (
      x: number,
      z: number,
      rotY: number,
      label = 'Suburban House',
      lootCategory: PoiCategory = 'salvage',
      opts?: { drivewayLen?: number; withMailbox?: boolean; tintHex?: number }
    ) => {
      const y = getHeightAt(x, z);
      const tint = opts?.tintHex ?? HOUSE_BRICK_TINTS[Math.floor(rng() * HOUSE_BRICK_TINTS.length)];
      batcher.add('building_house_enterable', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 7.6);

      addLocalBox(x, y, z, rotY, -4.8, -3.95, 0, 3.4, 2.75, 3.2, false, false);
      addLocalBox(x, y, z, rotY, -3.95, -2.15, 0, 1.0, 2.75, 3.2, true, false);
      addLocalBox(x, y, z, rotY, -3.95, -2.15, 2.55, 3.4, 2.75, 3.2, false, true);
      addLocalBox(x, y, z, rotY, -2.15, -1.4, 0, 3.4, 2.75, 3.2, false, false);
      addLocalBox(x, y, z, rotY, 1.4, 4.8, 0, 3.4, 2.75, 3.2, false, false);
      addLocalBox(x, y, z, rotY, -1.45, 1.45, 2.9, 3.4, 2.75, 3.2, false, true);
      for (const px of [-4.55, -1.65, 1.65, 4.55]) {
        addLocalBox(x, y, z, rotY, px - 0.16, px + 0.16, 0, 3.1, 4.47, 4.77, false, false);
      }
      addLocalBox(x, y, z, rotY, -4.4, -1.8, 0, 0.98, 4.52, 4.78, true, false);
      addLocalBox(x, y, z, rotY, 1.8, 4.4, 0, 0.98, 4.52, 4.78, true, false);
      addLocalBox(x, y, z, rotY, -4.8, -1.3, 0, 3.4, -4.6, -4.15, false, false);
      addLocalBox(x, y, z, rotY, 1.3, 4.8, 0, 3.4, -4.6, -4.15, false, false);
      addLocalBox(x, y, z, rotY, -1.35, 1.35, 2.85, 3.4, -4.6, -4.15, false, true);
      addLocalBox(x, y, z, rotY, -4.8, -4.35, 0, 3.4, -4.6, 3.2, false, false);
      addLocalBox(x, y, z, rotY, 4.35, 4.8, 0, 3.4, -4.6, 3.2, false, false);
      addLocalBox(x, y, z, rotY, 4.8, 5.26, 0, 7.2, -1.72, -0.38, false, false);
      addLocalBox(x, y, z, rotY, 0.56, 4.35, 0, 1.1, -1.44, -0.72, true, false);
      addLocalBox(x, y, z, rotY, 0.6, 1.25, 0, 1.1, -2.45, -1.44, true, false);
      addLocalBox(x, y, z, rotY, -4.96, 4.96, 3.35, 7.6, -4.74, 3.34, false, true);

      // Concrete front walkway + side driveway apron connecting house cleanly to street!
      const dLen = opts?.drivewayLen ?? 9.5;
      stampDrivewayApron(x, z, rotY, -1.6, 1.6, 4.6, 4.6 + dLen * 0.72);
      stampDrivewayApron(x, z, rotY, 1.9, 5.1, 3.2, 4.6 + dLen);

      if (opts?.withMailbox !== false) {
        const [mx, mz] = localToWorld(x, z, rotY, -2.45, 4.4 + dLen * 0.68);
        const my = getHeightAt(mx, mz);
        batcher.add('suburban_mailbox_cluster', mx, my, mz, rotY);
        addBoxCollider(mx, mz, 0.52, 0.56, my, my + 1.22, true, false);
      }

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

    // 2. Corner Bodega / Diner / Neighborhood Grocery (Exact #90: 12.40 x 5.20 x 9.19m, +Z front & -X alley doors!)
    const placeBodegaDiner = (
      x: number,
      z: number,
      rotY: number,
      label = 'Corner Diner & Bodega',
      lootCategory: PoiCategory = 'salvage',
      awningTintHex?: number
    ) => {
      const y = getHeightAt(x, z);
      const tint = awningTintHex ?? BODEGA_AWNING_TINTS[Math.floor(rng() * BODEGA_AWNING_TINTS.length)];
      batcher.add('building_bodega_diner', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 8.4);

      // Front +Z Wall (Z=[3.15, 3.60]): Open +Z entrance X=[-1.60, +1.60] (3.20m W x 2.94m H)
      addLocalBox(x, y, z, rotY, -6.0, -5.2, 0, 3.6, 3.15, 3.6, false, false);
      addLocalBox(x, y, z, rotY, -5.2, -2.1, 0, 0.98, 3.15, 3.6, true, false);
      addLocalBox(x, y, z, rotY, -2.1, -1.6, 0, 3.6, 3.15, 3.6, false, false);
      addLocalBox(x, y, z, rotY, 1.6, 2.1, 0, 3.6, 3.15, 3.6, false, false);
      addLocalBox(x, y, z, rotY, 2.1, 5.2, 0, 0.98, 3.15, 3.6, true, false);
      addLocalBox(x, y, z, rotY, 5.2, 6.0, 0, 3.6, 3.15, 3.6, false, false);
      addLocalBox(x, y, z, rotY, -5.25, 5.25, 3.02, 3.6, 3.15, 3.6, false, true);

      // Left -X Wall (X=[-6.00, -5.55]): Open -X Alley Exit Z=[-1.30, +1.30] (2.60m W x 2.87m H)
      addLocalBox(x, y, z, rotY, -6.0, -5.55, 0, 3.6, -4.5, -1.3, false, false);
      addLocalBox(x, y, z, rotY, -6.0, -5.55, 0, 3.6, 1.3, 3.6, false, false);
      addLocalBox(x, y, z, rotY, -6.0, -5.55, 2.95, 3.6, -1.35, 1.35, false, true);

      // Solid Rear -Z & Right +X Walls
      addLocalBox(x, y, z, rotY, -6.0, 6.0, 0, 3.6, -4.5, -4.05, false, false);
      addLocalBox(x, y, z, rotY, 5.55, 6.0, 0, 3.6, -4.5, 3.6, false, false);

      // Interior Bodega L-Counter & Diner Booth (lowCover: true)
      addLocalBox(x, y, z, rotY, 1.2, 5.1, 0, 1.1, -2.65, -1.95, true, false);
      addLocalBox(x, y, z, rotY, 1.2, 1.9, 0, 1.1, -1.95, -0.75, true, false);
      addLocalBox(x, y, z, rotY, -5.15, -2.55, 0, 1.1, 1.45, 2.95, true, false);

      // Solid Roof & Front Striped Awning (blocksOverhead: true)
      addLocalBox(x, y, z, rotY, -6.2, 6.2, 3.6, 5.2, -4.6, 3.72, false, true);
      addLocalBox(x, y, z, rotY, -5.85, 5.85, 3.12, 3.55, 3.6, 4.59, false, true);

      stampDrivewayApron(x, z, rotY, -6.0, 6.0, 3.5, 8.8);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 9.2 : 12.4,
        d: swap ? 12.4 : 9.2,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_bod', label, x, y, z, rotY, -5.5, 5.5, -4.0, 3.1, 3.6);
    };

    // 3. 2-Story Roadside Motel / Worker Rowhouse Block (Exact #90: 18.00 x 6.80 x 8.60m, 2 ground suites!)
    const placeMotelStrip = (
      x: number,
      z: number,
      rotY: number,
      label = 'Roadside Motel Strip',
      lootCategory: PoiCategory = 'med',
      tintHex?: number
    ) => {
      const y = getHeightAt(x, z);
      const tint = tintHex ?? MOTEL_TINTS[Math.floor(rng() * MOTEL_TINTS.length)];
      batcher.add('building_motel_strip', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 10.6);

      // Front +Z Wall (Z=[1.75, 2.20]): Suite A Door [-4.50, -1.90] & Suite B Door [3.30, 5.90]
      addLocalBox(x, y, z, rotY, -7.4, -4.5, 0, 3.25, 1.75, 2.2, false, false);
      addLocalBox(x, y, z, rotY, -1.9, -1.45, 0, 3.25, 1.75, 2.2, false, false);
      addLocalBox(x, y, z, rotY, -1.45, 0.48, 0, 0.96, 1.75, 2.2, true, false);
      addLocalBox(x, y, z, rotY, 0.48, 0.92, 0, 3.25, 1.75, 2.2, false, false);
      addLocalBox(x, y, z, rotY, 0.92, 2.85, 0, 0.96, 1.75, 2.2, true, false);
      addLocalBox(x, y, z, rotY, 2.85, 3.3, 0, 3.25, 1.75, 2.2, false, false);
      addLocalBox(x, y, z, rotY, 5.9, 8.8, 0, 3.25, 1.75, 2.2, false, false);
      addLocalBox(x, y, z, rotY, -7.4, 8.8, 2.9, 3.25, 1.75, 2.2, false, true);

      // Solid Side, Party & Rear Walls
      addLocalBox(x, y, z, rotY, -7.4, -6.95, 0, 3.25, -4.2, 2.2, false, false);
      addLocalBox(x, y, z, rotY, 0.48, 0.92, 0, 3.25, -4.2, 2.2, false, false);
      addLocalBox(x, y, z, rotY, 8.35, 8.8, 0, 3.25, -4.2, 2.2, false, false);
      addLocalBox(x, y, z, rotY, -7.4, 8.8, 0, 3.25, -4.2, -3.75, false, false);

      // Interior Beds, Desks & Rear Bathroom Alcove Dividers
      addLocalBox(x, y, z, rotY, -6.65, -4.82, 0, 0.88, -1.84, 0.35, true, false);
      addLocalBox(x, y, z, rotY, 6.22, 8.05, 0, 0.88, -1.84, 0.35, true, false);
      addLocalBox(x, y, z, rotY, -0.82, 0.42, 0, 0.92, -1.35, 0.35, true, false);
      addLocalBox(x, y, z, rotY, 0.98, 2.22, 0, 0.92, -1.35, 0.35, true, false);
      addLocalBox(x, y, z, rotY, -3.25, -2.9, 0, 3.25, -3.75, -2.15, false, false);
      addLocalBox(x, y, z, rotY, 4.3, 4.65, 0, 3.25, -3.75, -2.15, false, false);

      // Exterior -X Stair & 3 Breezeway Columns
      addLocalBox(x, y, z, rotY, -9.0, -7.45, 0, 3.58, -1.2, 3.85, false, false);
      for (const cx of [-7.2, 0.7, 8.6]) {
        addLocalBox(x, y, z, rotY, cx - 0.18, cx + 0.18, 0, 3.25, 3.88, 4.22, false, false);
      }

      // 2nd-Floor Walkway & Roof (blocksOverhead: true)
      addLocalBox(x, y, z, rotY, -9.0, 9.0, 3.25, 6.8, -4.3, 4.3, false, true);

      stampDrivewayApron(x, z, rotY, -7.4, 8.8, 2.1, 10.2);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 8.6 : 18.0,
        d: swap ? 18.0 : 8.6,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_mot', label, x, y, z, rotY, -7.0, 8.4, -3.8, 4.1, 3.25);
    };

    // 4. FEMA Disaster Triage Tent (Exact #90: 9.60 x 3.90 x 6.40m, straight-through +-Z end flaps!)
    const placeFemaTriageTent = (
      x: number,
      z: number,
      rotY: number,
      label = 'FEMA Triage Tent',
      lootCategory: PoiCategory = 'med',
      fabricTintHex?: number
    ) => {
      const y = getHeightAt(x, z);
      const tint = fabricTintHex ?? FEMA_TENT_TINTS[Math.floor(rng() * FEMA_TENT_TINTS.length)];
      batcher.add('fema_triage_tent', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 6.2);

      for (const ez of [-3.08, 3.08]) {
        addLocalBox(x, y, z, rotY, -4.56, -1.7, 0, 2.46, ez - 0.08, ez + 0.08, false, false);
        addLocalBox(x, y, z, rotY, 1.7, 4.56, 0, 2.46, ez - 0.08, ez + 0.08, false, false);
        addLocalBox(x, y, z, rotY, -1.75, 1.75, 2.72, 3.5, ez - 0.08, ez + 0.08, false, true);
      }
      addLocalBox(x, y, z, rotY, -4.6, -4.42, 0, 2.46, -3.14, 3.14, false, false);
      addLocalBox(x, y, z, rotY, 4.42, 4.6, 0, 2.46, -3.14, 3.14, false, false);

      // Interior Cots & Supply Table (lowCover: true, wide 4.3m central aisle X=[-2.15, 2.15]!)
      addLocalBox(x, y, z, rotY, -4.12, -2.18, 0, 0.88, -2.26, -0.38, true, false);
      addLocalBox(x, y, z, rotY, -4.12, -2.18, 0, 0.88, 0.38, 2.26, true, false);
      addLocalBox(x, y, z, rotY, 2.15, 4.15, 0, 0.98, -2.2, 0.1, true, false);
      addLocalBox(x, y, z, rotY, 2.15, 4.15, 0, 0.88, 0.48, 2.32, true, false);

      // Overhead Canopy Shelter (blocksOverhead: true)
      addLocalBox(x, y, z, rotY, -4.65, 4.65, 2.46, 3.9, -3.2, 3.2, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 6.4 : 9.6,
        d: swap ? 9.6 : 6.4,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_tnt', label, x, y, z, rotY, -4.3, 4.3, -3.0, 3.0, 2.5);
    };

    // 5. Triage Clinic / Hospital Wing (building_clinic_enterable: 13.80 x 8.60 x 11.20m)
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

      addLocalBox(x, y, z, rotY, -6.4, -5.6, 0, 3.55, 4.5, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -5.6, -2.5, 0, 1.02, 4.5, 5.0, true, false);
      addLocalBox(x, y, z, rotY, -2.5, -1.9, 0, 3.55, 4.5, 5.0, false, false);
      addLocalBox(x, y, z, rotY, 1.9, 2.5, 0, 3.55, 4.5, 5.0, false, false);
      addLocalBox(x, y, z, rotY, 2.5, 5.6, 0, 1.02, 4.5, 5.0, true, false);
      addLocalBox(x, y, z, rotY, 5.6, 6.4, 0, 3.55, 4.5, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -5.65, 5.65, 3.22, 3.55, 4.5, 5.0, false, true);
      addLocalBox(x, y, z, rotY, -6.4, -5.9, 0, 3.55, -5.0, -1.4, false, false);
      addLocalBox(x, y, z, rotY, -6.4, -5.9, 0, 3.55, 1.4, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -6.4, -5.9, 3.22, 3.55, -1.45, 1.45, false, true);
      addLocalBox(x, y, z, rotY, -6.4, 6.4, 0, 3.55, -5.0, -4.5, false, false);
      addLocalBox(x, y, z, rotY, 5.9, 6.4, 0, 3.55, -5.0, 5.0, false, false);
      addLocalBox(x, y, z, rotY, -1.65, 1.65, 0, 1.12, 0.18, 0.92, true, false);
      addLocalBox(x, y, z, rotY, 0.95, 1.6, 0, 1.12, -0.4, 0.18, true, false);
      addLocalBox(x, y, z, rotY, -3.2, -2.5, 0, 3.55, -4.5, -3.1, false, false);
      addLocalBox(x, y, z, rotY, 2.5, 3.2, 0, 3.55, -4.5, -3.1, false, false);
      addLocalBox(x, y, z, rotY, -6.62, 6.62, 3.55, 8.6, -5.18, 5.18, false, true);

      stampDrivewayApron(x, z, rotY, -6.2, 6.2, 4.9, 10.2);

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

    // 6. Gas Station & Convenience Store (building_gas_station: 16.40 x 6.40 x 13.40m)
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

      addLocalBox(x, y, z, rotY, -8.2, 8.2, 4.54, 5.65, -0.3, 6.7, false, true);
      addLocalBox(x, y, z, rotY, -4.45, -3.15, 0, 1.35, 1.2, 5.2, true, false);
      addLocalBox(x, y, z, rotY, 3.15, 4.45, 0, 1.35, 1.2, 5.2, true, false);
      for (const cx of [-3.8, 3.8]) {
        for (const cz of [1.65, 4.75]) {
          addLocalBox(x, y, z, rotY, cx - 0.36, cx + 0.36, 0, 4.54, cz - 0.36, cz + 0.36, false, false);
        }
      }
      addLocalBox(x, y, z, rotY, -5.5, -4.95, 0, 3.5, -1.6, -1.2, false, false);
      addLocalBox(x, y, z, rotY, -4.95, -2.05, 0, 1.0, -1.6, -1.2, true, false);
      addLocalBox(x, y, z, rotY, -2.05, -1.6, 0, 3.5, -1.6, -1.2, false, false);
      addLocalBox(x, y, z, rotY, 1.6, 2.05, 0, 3.5, -1.6, -1.2, false, false);
      addLocalBox(x, y, z, rotY, 2.05, 4.95, 0, 1.0, -1.6, -1.2, true, false);
      addLocalBox(x, y, z, rotY, 4.95, 5.5, 0, 3.5, -1.6, -1.2, false, false);
      addLocalBox(x, y, z, rotY, -5.0, 5.0, 3.05, 3.5, -1.6, -1.2, false, true);
      addLocalBox(x, y, z, rotY, -5.5, -5.1, 0, 3.5, -6.7, -1.2, false, false);
      addLocalBox(x, y, z, rotY, 5.1, 5.5, 0, 3.5, -6.7, -1.2, false, false);
      addLocalBox(x, y, z, rotY, -5.5, 5.5, 0, 3.5, -6.7, -6.3, false, false);
      addLocalBox(x, y, z, rotY, -4.15, -1.15, 0, 1.12, -4.52, -3.74, true, false);
      addLocalBox(x, y, z, rotY, 2.4, 4.7, 0, 1.2, -4.48, -3.86, true, false);
      addLocalBox(x, y, z, rotY, 5.5, 6.22, 0, 1.12, -3.5, -1.65, true, false);
      addLocalBox(x, y, z, rotY, -5.72, 5.72, 3.48, 4.3, -6.7, -1.02, false, true);

      stampDrivewayApron(x, z, rotY, -8.2, 8.2, -1.2, 10.6, [0.82, 0.83, 0.85]);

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

    // 7. Auto Garage (building_garage_enterable: 11.61 x 5.63 x 9.40m)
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

      addLocalBox(x, y, z, rotY, -5.5, -4.2, 0, 4.15, 3.95, 4.4, false, false);
      addLocalBox(x, y, z, rotY, -0.6, 0.6, 0, 4.15, 3.95, 4.4, false, false);
      addLocalBox(x, y, z, rotY, 4.2, 5.5, 0, 4.15, 3.95, 4.4, false, false);
      addLocalBox(x, y, z, rotY, -4.25, 4.25, 3.15, 4.15, 3.95, 4.4, false, true);
      addLocalBox(x, y, z, rotY, 5.05, 5.5, 0, 4.15, -4.4, -1.2, false, false);
      addLocalBox(x, y, z, rotY, 5.05, 5.5, 0, 4.15, 1.2, 4.4, false, false);
      addLocalBox(x, y, z, rotY, 5.05, 5.5, 2.85, 4.15, -1.25, 1.25, false, true);
      addLocalBox(x, y, z, rotY, -5.5, -5.05, 0, 4.15, -4.4, 4.4, false, false);
      addLocalBox(x, y, z, rotY, -5.5, 5.5, 0, 4.15, -4.4, -3.95, false, false);
      addLocalBox(x, y, z, rotY, -5.0, -4.15, 0, 1.05, -3.4, 0.6, true, false);
      addLocalBox(x, y, z, rotY, -0.4, 2.2, 0, 1.15, -2.0, -1.25, true, false);
      addLocalBox(x, y, z, rotY, -5.8, 5.8, 4.15, 5.63, -4.7, 4.7, false, true);

      stampDrivewayApron(x, z, rotY, -5.2, 5.2, 4.2, 11.2, [0.83, 0.84, 0.86]);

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

    // 8. Enterable Storefront (14x10m)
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

      stampDrivewayApron(x, z, rotY, -6.8, 6.8, 4.9, 9.6);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 10.2 : 14.2,
        d: swap ? 14.2 : 10.2,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_sf', label, x, y, z, rotY, -6.4, 6.4, -4.5, 4.5, 3.65);
    };

    // 9. Enterable Industrial Warehouse (20x14m)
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

      stampDrivewayApron(x, z, rotY, -6.5, 6.5, 6.8, 12.0, [0.8, 0.81, 0.83]);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({
        x,
        z,
        w: swap ? 14.4 : 20.4,
        d: swap ? 20.4 : 14.4,
        rotY,
        enterable: true,
        lootCategory,
        label,
      });
      addLocalShelter('sh_wh', label, x, y, z, rotY, -9.5, 9.5, -6.5, 6.5, 5.8);
    };

    const placeApartmentShell = (x: number, z: number, rotY: number, scaleY = 1.0, tintHex?: number) => {
      const y = getHeightAt(x, z);
      batcher.add('building_apartment_shell', x, y, z, rotY, [1, scaleY, 1], tintHex);
      reserveZone(x, z, 9.5);

      addLocalBox(x, y, z, rotY, -7.0, 7.0, 0, 22 * scaleY, -6.0, 3.0, false, true);
      for (const cx of [-6.4, -2.15, 2.15, 6.4]) {
        addLocalBox(x, y, z, rotY, cx - 0.5, cx + 0.5, 0, 4.2 * scaleY, 5.0, 6.0, false, false);
      }
      addLocalBox(x, y, z, rotY, -7.1, 7.1, 3.95 * scaleY, 22 * scaleY, 3.0, 6.15, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({ x, z, w: swap ? 12.4 : 14.4, d: swap ? 14.4 : 12.4, rotY, enterable: false });
    };

    // -------------------------------------------------------------------------
    // EXACT #90 INTERSTITIAL STREET, UTILITY WIRE, VEHICLE & YARD HELPERS
    // -------------------------------------------------------------------------

    // Utility Power Pole Chain + Procedural Sagging Catenary Overhead Powerlines (0 Extra Draw Calls!)
    const placeUtilityPoleChain = (points: Array<[number, number]>, sagMeters = 0.82) => {
      if (points.length === 0) return;
      const anchorsUpper: Array<[number, number, number]> = [
        [-1.05, 9.14, 0.18],
        [1.05, 9.14, 0.18],
      ];
      const anchorsLower: Array<[number, number, number]> = [
        [-1.05, 8.04, 0.19],
        [1.05, 8.04, 0.19],
      ];
      const allAnchors = [...anchorsUpper, ...anchorsLower];

      const poleWorldAnchors: Array<Array<[number, number, number]>> = [];
      for (let i = 0; i < points.length; i++) {
        const [px, pz] = points[i];
        const py = getHeightAt(px, pz);
        let dx = 0;
        let dz = 1;
        if (i < points.length - 1) {
          dx = points[i + 1][0] - px;
          dz = points[i + 1][1] - pz;
        } else if (i > 0) {
          dx = px - points[i - 1][0];
          dz = pz - points[i - 1][1];
        }
        const rotY = Math.atan2(dx, dz);
        batcher.add('utility_power_pole', px, py, pz, rotY);
        addBoxCollider(px, pz, 0.46, 0.46, py, py + 9.6, false, false);

        const worldPts: Array<[number, number, number]> = [];
        for (const [ax, ay, az] of allAnchors) {
          const [wx, wz] = localToWorld(px, pz, rotY, ax, az);
          worldPts.push([wx, py + ay, wz]);
        }
        poleWorldAnchors.push(worldPts);
      }

      for (let i = 0; i < poleWorldAnchors.length - 1; i++) {
        const aList = poleWorldAnchors[i];
        const bList = poleWorldAnchors[i + 1];
        for (let w = 0; w < aList.length; w++) {
          const a = aList[w];
          const b = bList[w];
          catenaryBuilder.addSpan(a[0], a[1], a[2], b[0], b[1], b[2], sagMeters + (w >= 2 ? 0.12 : 0));
        }
      }
    };

    const placeCheckpointBooth = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('fema_checkpoint_booth', x, y, z, rotY);
      reserveZone(x, z, 2.4);
      addLocalBox(x, y, z, rotY, -1.6, 0.32, 0, 2.9, -1.3, 1.3, false, true, true);
    };

    const placeBusStopShelter = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('bus_stop_shelter', x, y, z, rotY);
      reserveZone(x, z, 2.6);
      addLocalBox(x, y, z, rotY, -2.1, 2.1, 0, 2.5, -0.93, -0.76, false, false);
      addLocalBox(x, y, z, rotY, -2.1, -1.92, 0, 2.5, -0.93, 0.85, false, false);
      addLocalBox(x, y, z, rotY, 1.92, 2.1, 0, 2.5, -0.93, 0.85, false, false);
      addLocalBox(x, y, z, rotY, -1.55, 1.55, 0, 0.88, -0.72, -0.22, true, false);
      addLocalBox(x, y, z, rotY, -2.12, 2.12, 2.46, 2.66, -0.95, 0.95, false, true);
      addLocalShelter('sh_bus', 'Transit Shelter', x, y, z, rotY, -1.9, 1.9, -0.8, 0.85, 2.46);
    };

    const placePickupTruck = (
      x: number,
      z: number,
      rotY: number,
      opts?: {
        burning?: boolean;
        tintHex?: number;
        trunkId?: string;
        trunkName?: string;
        trunkItems?: ItemStack[];
        logId?: string;
      }
    ) => {
      const y = getHeightAt(x, z);
      const tint = opts?.tintHex ?? PICKUP_TINTS[Math.floor(rng() * PICKUP_TINTS.length)];
      batcher.add('vehicle_pickup_truck', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 3.2);
      addLocalBox(x, y, z, rotY, -1.06, 1.06, 0, 1.48, -2.58, 2.56, true, false, true);
      if (opts?.burning) {
        fireSites.push({ pos: new THREE.Vector3(x, y + 1.0, z), scale: 1.25, kind: 'vehicle' });
      }
      if (opts?.trunkId) {
        // Tuck visual duffel/gear in the open -Z flatbed & place searchable trunk node right behind tailgate!
        const [bx, bz] = localToWorld(x, z, rotY, 0, -1.55);
        batcher.add('prop_civilian_duffel', bx, y + 0.58, bz, rotY + 0.2);
        const [tx, tz] = localToWorld(x, z, rotY, 0, -3.55);
        placeContainer(
          opts.trunkId,
          opts.trunkName ?? 'Pickup Cargo Tailgate',
          tx,
          tz,
          'vehicle_trunk',
          opts.trunkItems,
          { rotY: rotY + Math.PI, logId: opts.logId }
        );
      }
    };

    const placeDeliveryVan = (
      x: number,
      z: number,
      rotY: number,
      opts?: {
        burning?: boolean;
        isAmbulance?: boolean;
        tintHex?: number;
        trunkId?: string;
        trunkName?: string;
        trunkItems?: ItemStack[];
      }
    ) => {
      const y = getHeightAt(x, z);
      const tint =
        opts?.tintHex ??
        (opts?.isAmbulance ? 0xe8edf0 : VAN_TINTS[Math.floor(rng() * VAN_TINTS.length)]);
      batcher.add('vehicle_delivery_van', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 3.5);
      addLocalBox(x, y, z, rotY, -1.16, 1.16, 0, 2.52, -2.9, 2.9, false, false, true);
      if (opts?.burning) {
        fireSites.push({ pos: new THREE.Vector3(x, y + 1.35, z), scale: 1.4, kind: 'vehicle' });
      }
      if (opts?.trunkId) {
        const [tx, tz] = localToWorld(x, z, rotY, 0, -3.88);
        placeContainer(
          opts.trunkId,
          opts.trunkName ?? (opts.isAmbulance ? 'Ambulance Rear Bay' : 'Service Van Cargo Doors'),
          tx,
          tz,
          'vehicle_trunk',
          opts.trunkItems,
          { rotY: rotY + Math.PI }
        );
      }
    };

    const placeCar = (
      x: number,
      z: number,
      rotY: number,
      burning = false,
      trunkOpts?: { id: string; name: string; items?: ItemStack[] }
    ) => {
      const y = getHeightAt(x, z);
      const tint = CAR_TINTS[Math.floor(rng() * CAR_TINTS.length)];
      batcher.add('ruined_car', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 3.0);
      addLocalBox(x, y, z, rotY, -1.02, 1.02, 0, 1.42, -2.25, 2.25, true, false, true);
      if (burning) {
        fireSites.push({ pos: new THREE.Vector3(x, y + 0.95, z), scale: 1.25, kind: 'vehicle' });
      }
      if (trunkOpts) {
        const [tx, tz] = localToWorld(x, z, rotY, 0, -3.22);
        placeContainer(trunkOpts.id, trunkOpts.name, tx, tz, 'vehicle_trunk', trunkOpts.items, {
          rotY: rotY + Math.PI,
        });
      }
    };

    const placeBus = (x: number, z: number, rotY: number, burning = false, isSchoolBus = false) => {
      const y = getHeightAt(x, z);
      const tint = isSchoolBus ? 0xc48b28 : rng() < 0.5 ? 0x3b4d5e : 0x5c5342;
      batcher.add('abandoned_bus', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 6.2);
      addLocalBox(x, y, z, rotY, -1.35, 1.35, 0, 3.15, -5.85, 5.85, false, false, true);
      if (burning) {
        fireSites.push({ pos: new THREE.Vector3(x, y + 1.5, z), scale: 1.55, kind: 'vehicle' });
      }
    };

    const placeDumpster = (x: number, z: number, rotY: number, tintHex?: number) => {
      const y = getHeightAt(x, z);
      const tint = tintHex ?? DUMPSTER_TINTS[Math.floor(rng() * DUMPSTER_TINTS.length)];
      batcher.add('dumpster_alley_bin', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 1.6);
      addLocalBox(x, y, z, rotY, -1.05, 1.05, 0, 1.4, -0.78, 0.77, true, false, true);
    };

    const placeFireHydrant = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('fire_hydrant', x, y, z, rotY, 1, 0xa63329);
      addBoxCollider(x, z, 0.45, 0.45, y, y + 0.86, true, false);
    };

    const placeStreetSign = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('street_sign_post', x, y, z, rotY, 1, 0x35684b);
      addBoxCollider(x, z, 0.35, 0.35, y, y + 2.85, false, false);
    };

    const placeTrafficPole = (x: number, z: number, rotY: number) => {
      const y = getHeightAt(x, z);
      batcher.add('traffic_pole', x, y, z, rotY);
      addBoxCollider(x, z, 0.54, 0.54, y, y + 6.7, false, false);
    };

    const placeCornerHydrantAndSign = (ix: number, iz: number, signX = 1, signZ = 1, roadHalf = 7.5) => {
      const hx = ix + signX * (roadHalf + 1.15);
      const hz = iz + signZ * (roadHalf + 1.15);
      const sx = ix - signX * (roadHalf + 1.15);
      const sz = iz + signZ * (roadHalf + 1.15);
      if (isSpaceFree(hx, hz, 0.9)) placeFireHydrant(hx, hz, 0);
      if (isSpaceFree(sx, sz, 0.9)) placeStreetSign(sx, sz, 0.25);
      if (roadHalf >= 8.5) {
        const tx = ix + signX * (roadHalf + 1.35);
        const tz = iz - signZ * (roadHalf + 1.35);
        if (isSpaceFree(tx, tz, 1.0)) {
          placeTrafficPole(tx, tz, signX > 0 ? Math.PI : 0);
        }
      }
    };

    const placeFallenTree = (x: number, z: number, rotY: number, scale = 1.0) => {
      const y = getHeightAt(x, z);
      batcher.add('fallen_tree_trunk', x, y - 0.04, z, rotY, scale);
      reserveZone(x, z, 3.6 * scale);
      addLocalBox(x, y, z, rotY, -3.3 * scale, 3.3 * scale, 0, 1.18 * scale, -0.82 * scale, 0.82 * scale, true, false, true);
    };

    const placeYardFence = (x: number, z: number, rotY: number) => {
      const y = getHeightAt(x, z);
      batcher.add('yard_fence_segment', x, y, z, rotY);
      addLocalBox(x, y, z, rotY, -3.0, 3.0, 0, 1.85, -0.18, 0.18, false, false);
    };

    const placeFenceRun = (x0: number, z0: number, count: number, rotY: number, skipSet?: Set<number>) => {
      const step = 6.0;
      const dx = Math.cos(rotY) * step;
      const dz = -Math.sin(rotY) * step;
      for (let i = 0; i < count; i++) {
        if (skipSet?.has(i)) continue;
        placeYardFence(x0 + dx * i, z0 + dz * i, rotY);
      }
    };

    const placeRoadSignGantry = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('road_sign_gantry', x, y, z, rotY);
      addLocalBox(x, y, z, rotY, -8.0, -7.2, 0, 7.55, -0.9, 0.9, false, false);
      addLocalBox(x, y, z, rotY, 7.2, 8.0, 0, 7.55, -0.9, 0.9, false, false);
      addLocalBox(x, y, z, rotY, -8.0, 8.0, 6.2, 8.2, -0.9, 0.9, false, true);
    };

    const placeOverpassSegment = (x: number, z: number, rotY: number, collapsedRamp = false) => {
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

    const placeContainerBox = (x: number, z: number, rotY: number, stacked = false, tintIdx?: number) => {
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
      batcher.add('streetlight_pole', x, y, z, rotY, 1, undefined, bent ? 0.22 : 0, bent ? 0.14 : 0);
      addBoxCollider(x, z, 0.52, 0.52, y, y + 8.4, false, false);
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
      addBoxCollider(x, z, 0.72 * scale, 0.72 * scale, y, y + 6.0 * scale, false, false);
    };

    const placeRuinedBuilding = (x: number, z: number, rotY: number, scale = 1.0) => {
      const y = getHeightAt(x, z);
      batcher.add('ruined_building', x, y, z, rotY, scale);
      reserveZone(x, z, 6.2 * scale);
      addBoxCollider(x, z, 9.2 * scale, 8.6 * scale, y, y + 7.5 * scale, false, true);
      buildings.push({ x, z, w: 9.4 * scale, d: 8.8 * scale, rotY, enterable: false });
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

      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x56f0ff,
        emissive: 0x1ed8ff,
        emissiveIntensity: 2.8,
      });
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xffb347,
        emissive: 0xff7b1c,
        emissiveIntensity: 2.3,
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
        emissiveIntensity: 3.4,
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

    // Grounded Rugged Vanguard Signal Black-Box Transponder (replaces floating geometric orbs!)
    const placeStoryLogNode = (
      logId: string,
      name: string,
      x: number,
      z: number
    ): MapStoryLogNode => {
      const grp = new THREE.Group();
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      grp.position.copy(pos);
      grp.rotation.y = rng() * Math.PI * 2;
      root.add(grp);

      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xffba52,
        emissive: 0xff8224,
        emissiveIntensity: 2.35,
      });
      ownedMaterials.push(ledMat);

      instancedLogBeaconProxies.push({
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

    // =========================================================================
    // 4. ALL 5 DENSE OUTSKIRTS-TO-DOWNTOWN SANDBOXES (380m -> 520m, ZERO GAPS!)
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

    if (chapter.id === 'prologue') {
      // =======================================================================
      // PROLOGUE (380m, half=190m) — DAY 47: OAKRIDGE SUBURBS
      // Exact #87 POIs: pro_south_entry(0,142), pro_cedar_suburb(-106,42),
      //   pro_strip_clinic(106,32), pro_viaduct(0,-10), pro_north_toll(-12,-124),
      //   pro_metro_hatch(102,-128)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 152), 152);
      reserveZone(0, 152, 9.5);
      objectivePos = new THREE.Vector3(-6, getHeightAt(-6, -12), -12);

      // Complete Real 3D Asphalt Street & Sidewalk Network + South Cul-de-Sac Court!
      roadNet.addNS(0, -168, 136, 16, 'highway', true, 2.6);
      roadNet.addNS(-76, -158, 134, 13, 'street', true, 2.2);
      roadNet.addNS(-138, -150, 134, 12, 'street', true, 2.0);
      roadNet.addNS(76, -158, 134, 13, 'street', true, 2.2);
      roadNet.addNS(138, -150, 134, 12, 'street', true, 2.0);
      roadNet.addEW(96, -162, 162, 13, 'street', true, 2.2);
      roadNet.addEW(24, -162, 162, 13, 'street', true, 2.2);
      roadNet.addEW(-52, -162, 162, 13, 'street', true, 2.2);
      roadNet.addEW(-124, -168, 168, 16, 'highway', true, 2.4);

      // Paved Oakridge Cul-de-Sac South Court at (0, 148)
      roads.push({ x: 0, z: 148, w: 34, d: 28, kind: 'plaza' });
      asphaltBuilder.addWorldAsphaltRect(-17, 17, 136, 162, 0.036, 0.22, getHeightAt);
      sidewalkBuilder.addSlab(0, 164.5, 36, 3.2, 0.145, 0.24, getHeightAt);

      // Utility Pole Chains & Sagging Overhead Powerlines along Maple, Route 9, Oakridge Way & Timberline
      placeUtilityPoleChain([
        [-11.2, 132], [-11.2, 92], [-11.2, 54], [-11.2, 16], [-11.2, -22], [-11.2, -62], [-11.2, -98], [-11.2, -134],
      ]);
      placeUtilityPoleChain([
        [-85.0, 124], [-85.0, 86], [-85.0, 48], [-85.0, 10], [-85.0, -28], [-85.0, -68], [-85.0, -106],
      ]);
      placeUtilityPoleChain([
        [85.0, 124], [85.0, 86], [85.0, 48], [85.0, 10], [85.0, -28], [85.0, -68], [85.0, -106],
      ]);
      placeUtilityPoleChain([
        [-148, -135], [-110, -135], [-72, -135], [-34, -135], [4, -135], [42, -135], [80, -135], [118, -135],
      ]);

      // --- 1. OAKRIDGE CUL-DE-SAC SOUTH (4 Enterable Family Homes + Driveways + Mailboxes!) ---
      placeHouse(-34, 148, Math.PI / 2, 'Oakridge Cul-de-Sac #1', 'salvage', { drivewayLen: 10 });
      placeInteriorContainer(-34, 148, Math.PI / 2, 2.8, -3.1, 'pro_cul_1', 'Cul-de-Sac Kitchen Pantry', 'pantry_rations');
      placeHouse(34, 148, -Math.PI / 2, 'Oakridge Cul-de-Sac #2', 'salvage', { drivewayLen: 10 });
      placeInteriorContainer(34, 148, -Math.PI / 2, -3.1, -2.8, 'pro_cul_2', 'Cul-de-Sac Bathroom Cabinet', 'medicine_cabinet');
      placeHouse(-106, 126, Math.PI, 'South Maple Residence #101', 'salvage', { drivewayLen: 11 });
      placeInteriorContainer(-106, 126, Math.PI, -3.0, -2.6, 'pro_cul_3', 'Hallway Evacuation Duffel', 'civilian_duffel');
      placeHouse(106, 126, Math.PI, 'South Birch Residence #102', 'salvage', { drivewayLen: 11 });
      placeInteriorContainer(106, 126, Math.PI, 2.8, -3.1, 'pro_cul_4', 'Birch Home Pantry Rack', 'pantry_rations');

      // --- 2. MAPLE & CEDAR RESIDENTIAL ROW (West, 9 Enterables: 8 Two-Story Homes + 1 Suburban Garage) ---
      const mapleHouses: Array<[number, number, number, string, ContainerArchetype]> = [
        [-46, 62, -Math.PI / 2, 'Maple Row #202', 'pantry_rations'],
        [-46, -14, -Math.PI / 2, 'Maple Row #204', 'medicine_cabinet'],
        [-106, 62, Math.PI / 2, 'Maple Row #203', 'medicine_cabinet'],
        [-106, -14, Math.PI / 2, 'Maple Row #205', 'pantry_rations'],
        [-164, 62, Math.PI / 2, 'Cedar Lane #301', 'civilian_duffel'],
        [-164, -14, Math.PI / 2, 'Cedar Lane #303', 'pantry_rations'],
        [-106, -88, 0, 'North Cedar Cottage #307', 'medicine_cabinet'],
        [-164, -88, Math.PI / 2, 'Timberline Corner House #309', 'civilian_duffel'],
      ];
      mapleHouses.forEach(([hx, hz, hr, hName, kind], idx) => {
        placeHouse(hx, hz, hr, hName, 'salvage', { drivewayLen: 10.5 });
        const custom =
          idx === 2
            ? [
                { itemId: 'antiseptic_cloth', qty: 2 },
                { itemId: 'conduit_keycard', qty: 1 },
              ]
            : undefined;
        placeInteriorContainer(
          hx,
          hz,
          hr,
          kind === 'pantry_rations' ? 2.8 : -3.0,
          -2.9,
          `pro_maple_${idx}`,
          `${hName} ${CONTAINER_ARCHETYPE_META[kind].label}`,
          kind,
          custom
        );
      });
      placeGarage(-46, -88, -Math.PI / 2, 'Maple Lawn & Auto Workshop', 'salvage');
      placeInteriorContainer(-46, -88, -Math.PI / 2, -2.4, -2.5, 'pro_maple_gar', 'Maple Garage Workbench', 'workbench_toolbox');

      // Fenced Suburban Backyards & Fallen Storm Oaks across Maple/Cedar Lawns
      placeFenceRun(-34, 44, 2, Math.PI / 2);
      placeFenceRun(-118, 44, 2, Math.PI / 2);
      placeFenceRun(-118, -32, 2, Math.PI / 2);
      placeFenceRun(-154, 78, 2, 0);
      placeFallenTree(-122, 44, 0.35, 1.0);
      placeFallenTree(-56, 124, -0.42, 0.95);

      // --- 3. ROUTE 9 GAS & SCHOOL BUS STOP (Center, 1 Enterable Service Station + Bus Shelter + School Bus!) ---
      placeGasStation(-30, -14, Math.PI / 2, 'Route 9 Service Station', 'salvage');
      placeInteriorContainer(-30, -14, Math.PI / 2, 0.4, -5.1, 'pro_r9_kiosk', 'Route 9 Kiosk Pantry', 'pantry_rations');
      placeBusStopShelter(13.5, -14, -Math.PI / 2);
      placeContainer('pro_bus_duffel', 'Commuter Bus-Stop Duffel', 12.8, -14, 'civilian_duffel', undefined, { rotY: -Math.PI / 2 });
      placeBus(4.8, -2, 0.14, false, true); // Stalled yellow school bus on Route 9 curb lane!
      placeBusStopShelter(-13.5, 62, Math.PI / 2);

      // Vanguard Two Scout Wreck & Primary Objective Black-Box #01!
      placePickupTruck(-5.5, -18, 0.38, {
        burning: true,
        tintHex: 0x3b4a3e,
        trunkId: 'pro_scout_trunk',
        trunkName: 'Vanguard Scout Tailgate',
      });
      placeContainer(
        'obj_bb',
        'Vanguard Two Drop-Team Case',
        -6.2,
        -11.5,
        'drop_team_case',
        [
          { itemId: 'blackbox_01', qty: 1 },
          { itemId: 'antiseptic_cloth', qty: 2 },
          { itemId: 'ammo_tin', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', rotY: 0.4 }
      );

      // --- 4. OAKRIDGE PHARMACY & CORNER DINER + SE SUBURBAN BLOCK (7 Enterables — ZERO SE Gap!) ---
      placeClinic(106, 56, -Math.PI / 2, 'Oakridge Neighborhood Pharmacy', 'med');
      placeInteriorContainer(
        106,
        56,
        -Math.PI / 2,
        -4.4,
        -2.2,
        'pro_pharm_cab1',
        'Oakridge Pharmacy Dispensary',
        'medicine_cabinet',
        [
          { itemId: 'antiseptic_cloth', qty: 2 },
          { itemId: 'suture_kit', qty: 1 },
          { itemId: 'chem_cell', qty: 1 },
        ]
      );
      placeInteriorContainer(106, 56, -Math.PI / 2, 4.4, -2.2, 'pro_pharm_cab2', 'Prescription Aid Cabinet', 'medicine_cabinet');

      placeBodegaDiner(46, 56, -Math.PI / 2, 'Oakridge Corner Diner', 'salvage', 0xb84336);
      placeInteriorContainer(46, 56, -Math.PI / 2, -3.2, -2.8, 'pro_diner_pan', 'Corner Diner Kitchen Rack', 'pantry_rations');
      placeDumpster(46, 66, 0);

      placeBodegaDiner(106, -14, -Math.PI / 2, 'Birch St. Grocery & Deli', 'salvage', 0x2e6448);
      placeInteriorContainer(106, -14, -Math.PI / 2, -3.2, -2.8, 'pro_deli_pan', 'Birch Deli Stock Shelf', 'pantry_rations');
      placeDumpster(116, -14, Math.PI / 2);

      placeHouse(164, 56, -Math.PI / 2, 'Birch Avenue Home #402', 'salvage', { drivewayLen: 10 });
      placeInteriorContainer(164, 56, -Math.PI / 2, -3.0, -2.8, 'pro_birch_1', 'Birch Bathroom Cabinet', 'medicine_cabinet');
      placeHouse(164, -14, -Math.PI / 2, 'Birch Avenue Home #404', 'salvage', { drivewayLen: 10 });
      placeInteriorContainer(164, -14, -Math.PI / 2, 2.8, -3.0, 'pro_birch_2', 'Birch Kitchen Pantry', 'pantry_rations');

      // SE Interstitial Block (eliminates v3's 96m SE quadrant gap!)
      placeMotelStrip(108, -86, 0, 'Oakridge Garden Townhomes', 'salvage');
      placeInteriorContainer(108, -86, 0, -1.45, -2.95, 'pro_se_mot_a', 'Townhome A Medicine Cabinet', 'medicine_cabinet');
      placeInteriorContainer(108, -86, 0, 4.3, -0.6, 'pro_se_mot_b', 'Townhome B Evac Duffel', 'civilian_duffel');
      placeGarage(46, -86, Math.PI / 2, 'Station 14 Culvert Service Bay', 'armory');
      placeInteriorContainer(46, -86, Math.PI / 2, -2.4, -2.5, 'pro_se_gar', 'Culvert Service Workbench', 'workbench_toolbox');
      placeDumpster(122, -92, 0);
      placeFallenTree(156, -78, 0.6, 1.0);

      // --- 5. NORTH TIMBERLINE SUBSTATION & FEMA ROADBLOCK (3 Enterables -> Total = 24 Enterables!) ---
      placeWarehouseEnterable(-24, -156, 0, 'Timberline Power Substation', 'armory');
      placeInteriorContainer(
        -24,
        -156,
        0,
        -5.2,
        -3.4,
        'pro_sub_tb',
        'Substation Lineman Workbench',
        'workbench_toolbox',
        [
          { itemId: 'copper_coil', qty: 1 },
          { itemId: 'scrap_alloy', qty: 2 },
          { itemId: 'chem_cell', qty: 1 },
        ]
      );
      placeGarage(-96, -156, 0, 'Timberline Line-Crew Garage', 'armory');
      placeInteriorContainer(-96, -156, 0, -2.4, -2.5, 'pro_sub_gar', 'Line-Crew Tool Chest', 'workbench_toolbox');
      placeFemaTriageTent(42, -154, 0, 'FEMA North Quarantine Tent', 'med');
      placeInteriorContainer(42, -154, 0, 0.95, -1.0, 'pro_fema_med', 'Quarantine Triage Cabinet', 'medicine_cabinet');

      placeCheckpointBooth(-5.2, -108, 0);
      placeContainer('pro_cp_lock', 'FEMA Roadblock Armory Locker', -6.2, -105, 'police_locker', undefined, { rotY: 0 });
      placeContainer('pro_qz_lock', 'South Evac Cruiser Locker', 11.5, 112, 'police_locker', undefined, { rotY: -Math.PI / 2 });
      placeContainer('pro_hatch_case', 'Station 14 Vanguard Drop Case', 90, -142, 'drop_team_case');

      // Suburban Driveway & Curbside Vehicles with Searchable Vehicle Trunks (Total = 34 Containers!)
      placePickupTruck(-68, 42, 0.05, { trunkId: 'pro_trk_1', trunkName: 'Maple Driveway Pickup Bed' });
      placeDeliveryVan(68, 40, -0.05, { isAmbulance: true, trunkId: 'pro_trk_2', trunkName: 'Pharmacy Ambulance Rear' });
      placeCar(-130, 8, 0.08, false, { id: 'pro_trk_3', name: 'Cedar Sedan Trunk' });
      placePickupTruck(130, -34, -0.1, { trunkId: 'pro_trk_4', trunkName: 'Birch Utility Pickup Bed' });
      placeDeliveryVan(-16, -142, 1.52, { trunkId: 'pro_trk_5', trunkName: 'Substation Service Van' });
      placeCar(6.2, 72, -0.18, false, { id: 'pro_trk_6', name: 'Route 9 Stranded Sedan Trunk' });
      placeCar(-6.5, 42, 0.14, false);
      placeCar(6.5, -72, 0.22, true);

      // Street-Corner Hydrants, Street Signs, Sandbags, Barricades, Streetlights & Suburban Oaks
      for (const ix of [-76, 0, 76]) {
        for (const iz of [96, 24, -52, -124]) {
          placeCornerHydrantAndSign(ix, iz, ix >= 0 ? 1 : -1, 1, 7.5);
        }
      }
      placeSandbagBunker(-6.5, 112, 0);
      placeSandbagBunker(6.5, 112, 0);
      placeBarricade(-5.5, -134, 0.12);
      placeBarricade(5.5, -134, -0.12);
      for (const lz of [-144, -92, -32, 14, 62, 114]) {
        placeStreetlight(-10.2, lz, Math.PI / 2, lz === -32);
        placeStreetlight(10.2, lz, -Math.PI / 2, lz === 62);
      }
      for (const [bx, bz] of [[-9, 116], [68, 86], [-68, -64], [14, -134], [92, -118]]) {
        placeBurnBarrel(bx, bz);
      }
      for (const [tx, tz] of [
        [-22, 126], [22, 126], [-62, 82], [-122, 82], [-156, 28], [-156, -40],
        [62, 82], [124, 82], [156, 24], [24, 42], [-24, -68], [24, -76], [-124, -144], [128, -144],
      ]) {
        placeDeadTree(tx, tz, 0.95 + rng() * 0.25);
      }
      for (let i = 0; i < 20; i++) {
        const rx = (rng() - 0.5) * 320;
        const rz = (rng() - 0.5) * 320;
        if (isSpaceFree(rx, rz, 3.8)) placeRubble(rx, rz, 0.85 + rng() * 0.3, false);
      }

      // 1 Field Terminal (at Oakridge Pharmacy for pro_opt_terminal!) + 1 Locked Armory Vault
      const [tpX, tpZ] = localToWorld(106, 56, -Math.PI / 2, 0.0, 3.2);
      placeTerminal('term_pro', 'Oakridge Pharmacy Field Terminal', tpX, tpZ, -Math.PI / 2, {
        unlocksVaultId: 'vault_pro',
        hackDuration: 3.2,
      });
      const [vpX, vpZ] = localToWorld(-24, -156, 0, 5.2, -3.0);
      placeVault(
        'vault_pro',
        'Timberline Substation Armory Vault',
        vpX,
        vpZ,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 1 },
          { itemId: 'copper_coil', qty: 1 },
        ],
        { linkedTerminalId: 'term_pro', breachDuration: 3.8 }
      );

      // 2 Vanguard Signal Black-Box Transponders matching storyLogs.ts hints!
      placeStoryLogNode('log_01', 'Oakridge Pharmacist Recorder [log_01]', 92, 46);
      placeStoryLogNode('log_02', 'Vanguard Acoustic Black-Box [log_02]', 8.5, -12);

      // 2 Extraction Points (Exact #87 Station 14 Outer Hatch at (102, -128) + West Maple Conduit!)
      placeExtract('ext_overpass', 'Station 14 Outer Hatch', 102, -138, 0, false, true);
      placeExtract('ext_pro_west', 'West Maple Storm Conduit', -154, -138, Math.PI / 2, true, true);

      // 6 Distress Cache Spots
      addDistressSpot(-138, 46, 'pro_cedar_suburb');
      addDistressSpot(-76, -34, 'pro_cedar_suburb');
      addDistressSpot(138, 42, 'pro_strip_clinic');
      addDistressSpot(138, -72, 'pro_strip_clinic');
      addDistressSpot(-42, -124, 'pro_north_toll');
      addDistressSpot(76, -110, 'pro_metro_hatch');

      // Spawns: Calm South Cul-de-Sac (0, 152) -> Harvester 276m north on Timberline Arterial!
      harvesterSpawns.push([
        new THREE.Vector3(0, getHeightAt(0, -124), -124),
        new THREE.Vector3(-76, getHeightAt(-76, -124), -124),
        new THREE.Vector3(-76, getHeightAt(-76, -52), -52),
        new THREE.Vector3(76, getHeightAt(76, -52), -52),
      ]);
      stalkerSpawns.push(
        new THREE.Vector3(-76, getHeightAt(-76, -52), -52),
        new THREE.Vector3(76, getHeightAt(76, -52), -52)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-76, getHeightAt(-76, 24), 24), faction: 'ash_runner' },
        { pos: new THREE.Vector3(76, getHeightAt(76, 24), 24), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-138, getHeightAt(-138, -52), -52), faction: 'ash_runner' },
        { pos: new THREE.Vector3(138, getHeightAt(138, -52), -52), faction: 'ash_runner' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(-76, getHeightAt(-76, 96), 96),
        new THREE.Vector3(76, getHeightAt(76, -52), -52)
      );

      // 20-Node Connected 5x4 Suburban Street Patrol Graph (100% clear centerlines!)
      const pxs = [-138, -76, 0, 76, 138];
      const pzs = [96, 24, -52, -124];
      const proDist = (ix: number, iz: number): string => {
        if (iz === 0) return ix === 2 ? 'pro_south_entry' : ix < 2 ? 'pro_cedar_suburb' : 'pro_strip_clinic';
        if (iz === 1) return ix === 2 ? 'pro_viaduct' : ix < 2 ? 'pro_cedar_suburb' : 'pro_strip_clinic';
        if (iz === 2) return ix === 2 ? 'pro_viaduct' : ix < 2 ? 'pro_cedar_suburb' : 'pro_strip_clinic';
        return ix >= 3 ? 'pro_metro_hatch' : 'pro_north_toll';
      };
      for (let iz = 0; iz < pzs.length; iz++) {
        for (let ix = 0; ix < pxs.length; ix++) {
          const id = `pro_n_${ix}_${iz}`;
          patrolNodesSpec.push({
            id,
            x: pxs[ix],
            z: pzs[iz],
            isIntersection: ix >= 1 && ix <= 3,
            isPlaza: ix === 2 && (iz === 0 || iz === 3),
            districtId: proDist(ix, iz),
          });
          if (ix > 0) patrolEdges.push([`pro_n_${ix - 1}_${iz}`, id]);
          if (iz > 0) patrolEdges.push([`pro_n_${ix}_${iz - 1}`, id]);
        }
      }
    } else if (chapter.id === 'ch1') {
      // =======================================================================
      // CHAPTER I (460m, half=230m) — GREENWAY PERIMETER & COMMUTER VIADUCT
      // Exact #87 POIs: ch1_south_promenade(0,178), ch1_st_jude(-138,62),
      //   ch1_mercer_quarter(138,64), ch1_drowned_ave(0,6), ch1_precinct(138,-108),
      //   ch1_harbor_depot(-132,-114), ch1_north_metro(-10,-184)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 192), 192);
      reserveZone(0, 192, 9.5);
      objectivePos = new THREE.Vector3(-22, getHeightAt(-22, 16), 16);

      // Complete 3D Asphalt Freeway, Slip-Roads & Perimeter Street Grid
      roadNet.addNS(0, -206, 206, 26, 'highway', true, 3.4);
      roadNet.addNS(-96, -196, 196, 15, 'street', true, 2.4);
      roadNet.addNS(-184, -190, 190, 13, 'street', true, 2.0);
      roadNet.addNS(96, -196, 196, 15, 'street', true, 2.4);
      roadNet.addNS(184, -190, 190, 13, 'street', true, 2.0);
      roadNet.addEW(146, -196, 196, 15, 'street', true, 2.4);
      roadNet.addEW(64, -196, 196, 15, 'street', true, 2.4);
      roadNet.addEW(-18, -196, 196, 15, 'street', true, 2.4);
      roadNet.addEW(-104, -196, 196, 15, 'street', true, 2.4);
      roadNet.addEW(-178, -196, 196, 15, 'street', true, 2.4);

      waterZones.push({ x: 0, z: -10, w: 24, d: 236 });
      waterZones.push({ x: -168, z: -20, w: 12, d: 248 });
      waterBuilder.addFlatRect(0, -10, 24, 240, -0.18, 0.08);
      waterBuilder.addFlatRect(-168, -20, 12, 250, -0.2, 0.08);

      // Collapsed Commuter Viaduct Spans + Overhead Freeway Sign Gantries
      placeRoadSignGantry(0, 126, 0);
      placeOverpassSegment(0, 46, Math.PI / 2, false);
      placeOverpassSegment(0, 6, Math.PI / 2, true); // Collapsed walkable viaduct span!
      placeOverpassSegment(0, -34, Math.PI / 2, false);
      placeRoadSignGantry(0, -126, 0);
      placeRoadSignGantry(-96, 22, 0);
      placeRoadSignGantry(96, 22, 0);

      // Overhead Powerlines along Perimeter Corridors
      placeUtilityPoleChain([
        [-106, 174], [-106, 136], [-106, 98], [-106, 60], [-106, 22], [-106, -16], [-106, -54], [-106, -92], [-106, -130], [-106, -166],
      ]);
      placeUtilityPoleChain([
        [106, 174], [106, 136], [106, 98], [106, 60], [106, 22], [106, -16], [106, -54], [106, -92], [106, -130], [106, -166],
      ]);

      // --- 1. STARLIGHT MOTEL & STRIP MALL (West, 9 Enterables) ---
      placeMotelStrip(-138, 94, 0, 'Starlight Motel North Wing', 'med');
      placeInteriorContainer(-138, 94, 0, -1.45, -2.95, 'ch1_mot_1a', 'Room 101 Medicine Cabinet', 'medicine_cabinet');
      placeInteriorContainer(-138, 94, 0, 4.3, -0.6, 'ch1_mot_1b', 'Room 102 Guest Duffel', 'civilian_duffel');

      placeMotelStrip(-138, 32, Math.PI, 'Starlight Motel South Wing', 'med');
      placeInteriorContainer(-138, 32, Math.PI, -1.45, -2.95, 'ch1_mot_2a', 'Room 104 Bathroom Cabinet', 'medicine_cabinet');
      placeInteriorContainer(-138, 32, Math.PI, 4.3, -0.6, 'ch1_mot_2b', 'Room 105 Evac Duffel', 'civilian_duffel', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'antiseptic_cloth', qty: 2 },
      ]);

      placeClinic(-58, 96, -Math.PI / 2, 'Greenway Strip Urgent Care', 'med');
      placeInteriorContainer(-58, 96, -Math.PI / 2, -4.4, -2.2, 'ch1_strip_cl', 'Urgent Care Trauma Cabinet', 'medicine_cabinet');
      placeBodegaDiner(-58, 32, -Math.PI / 2, 'Starlight All-Night Diner', 'salvage', 0x34597a);
      placeInteriorContainer(-58, 32, -Math.PI / 2, -3.2, -2.8, 'ch1_strip_din', 'Diner Walk-In Pantry', 'pantry_rations');
      placeDumpster(-58, 43, 0);

      placeStorefrontEnterable(-210, 88, Math.PI / 2, 'Perimeter Discount Pharmacy', 'med');
      placeInteriorContainer(-210, 88, Math.PI / 2, -4.6, -2.4, 'ch1_w_pharm', 'Pharmacy Stock Cabinet', 'medicine_cabinet');
      placeHouse(-138, 174, Math.PI, 'Suburban Collar Home W1', 'salvage');
      placeInteriorContainer(-138, 174, Math.PI, 2.8, -3.0, 'ch1_sh_w1', 'Collar Home Pantry', 'pantry_rations');
      placeHouse(-58, 174, Math.PI, 'Slip-Road Bungalow W2', 'salvage');
      placeInteriorContainer(-58, 174, Math.PI, -3.0, -2.8, 'ch1_sh_w2', 'Bungalow Medicine Cabinet', 'medicine_cabinet');

      // --- 2. GREENWAY AUTO & SERVICE ROW (East, 9 Enterables) ---
      placeGasStation(138, 96, Math.PI, 'Greenway Travel Plaza Fuel', 'salvage');
      placeInteriorContainer(138, 96, Math.PI, 0.4, -5.1, 'ch1_auto_gas', 'Travel Plaza Kiosk Rack', 'pantry_rations');
      placeGarage(58, 96, Math.PI / 2, 'Greenway Muffler & Tire', 'salvage');
      placeInteriorContainer(58, 96, Math.PI / 2, -2.4, -2.5, 'ch1_auto_g1', 'Tire Bay Workbench', 'workbench_toolbox');
      placeGarage(138, 32, 0, 'Perimeter Diesel & Transmission', 'armory');
      placeInteriorContainer(138, 32, 0, -2.4, -2.5, 'ch1_auto_g2', 'Diesel Shop Tool Chest', 'workbench_toolbox');
      placeBodegaDiner(58, 32, Math.PI / 2, 'Overpass Pit-Stop Diner', 'salvage', 0x9e6b2e);
      placeInteriorContainer(58, 32, Math.PI / 2, -3.2, -2.8, 'ch1_auto_din', 'Pit-Stop Pantry Shelf', 'pantry_rations');
      placeDumpster(58, 21, 0);
      placeStorefrontEnterable(210, 96, -Math.PI / 2, 'Auto Parts Wholesale', 'salvage');
      placeInteriorContainer(210, 96, -Math.PI / 2, -4.6, -2.4, 'ch1_auto_pts', 'Parts Counter Workbench', 'workbench_toolbox');
      placeGarage(210, 32, -Math.PI / 2, 'East Tow-Yard Garage', 'salvage');
      placeInteriorContainer(210, 32, -Math.PI / 2, -2.4, -2.5, 'ch1_auto_g3', 'Tow-Yard Tool Bench', 'workbench_toolbox');
      placeHouse(58, 174, Math.PI, 'Slip-Road Residence E1', 'salvage');
      placeInteriorContainer(58, 174, Math.PI, 2.8, -3.0, 'ch1_sh_e1', 'Slip-Road Kitchen Shelf', 'pantry_rations');
      placeHouse(138, 174, Math.PI, 'Suburban Collar Home E2', 'salvage');
      placeInteriorContainer(138, 174, Math.PI, -3.0, -2.8, 'ch1_sh_e2', 'Collar Home Duffel', 'civilian_duffel');

      // --- 3. MID-MAP VIADUCT CONNECTOR BLOCKS (5 Enterables — Eliminates v3's 84m Mid-Map Gap!) ---
      placeBodegaDiner(-46, -54, Math.PI / 2, 'Viaduct Relay Annex W', 'objective', 0x7a3b48);
      placeGarage(46, -54, -Math.PI / 2, 'Viaduct Municipal Maint. E', 'objective');
      placeHouse(-138, -56, 0, 'Canal Keeper Cottage', 'salvage');
      placeInteriorContainer(-138, -56, 0, 2.8, -3.0, 'ch1_mid_w1', 'Canal Cottage Pantry', 'pantry_rations');
      placeMotelStrip(138, -56, 0, 'Greenway Motor Lodge', 'salvage');
      placeInteriorContainer(138, -56, 0, -1.45, -2.95, 'ch1_mid_e1', 'Motor Lodge Bath Cabinet', 'medicine_cabinet');
      placeStorefrontEnterable(210, -54, -Math.PI / 2, 'Commuter Transit Office', 'salvage');
      placeInteriorContainer(210, -54, -Math.PI / 2, -4.6, -2.4, 'ch1_mid_e2', 'Transit Locker', 'police_locker');
      placeBodegaDiner(-42, 122, Math.PI / 2, 'Slip-Road Commuter Bodega', 'salvage', 0xb84336);
      placeInteriorContainer(-42, 122, Math.PI / 2, -3.2, -2.8, 'ch1_slip_bod', 'Commuter Bodega Pantry', 'pantry_rations');
      placeFemaTriageTent(42, 122, -Math.PI / 2, 'Slip-Road FEMA Screening Tent', 'med');
      placeInteriorContainer(42, 122, -Math.PI / 2, 0.95, -1.0, 'ch1_slip_fema', 'Screening Tent Med Cabinet', 'medicine_cabinet');
      placeMotelStrip(-210, 24, Math.PI / 2, 'Canal Workers Motor Court', 'salvage');
      placeInteriorContainer(-210, 24, Math.PI / 2, 4.3, -0.6, 'ch1_can_mot', 'Canal Worker Duffel', 'civilian_duffel');

      // Primary Objectives: 2 Atmos Scrubber Relays right at the Collapsed Commuter Viaduct!
      placeDeliveryVan(-9.5, 16, 0.15, { tintHex: 0x3b5064 });
      placeContainer(
        'relay_1',
        'Municipal Viaduct Scrubber Rig A',
        -12.5,
        10.5,
        'drop_team_case',
        [
          { itemId: 'scrubber_relay', qty: 1 },
          { itemId: 'scrap_alloy', qty: 2 },
        ],
        { isObjective: true, rarity: 'objective' }
      );
      placeDeliveryVan(9.5, -10, -0.2, { tintHex: 0x3b5064 });
      placeContainer(
        'relay_2',
        'Municipal Viaduct Scrubber Rig B',
        12.5,
        -16.0,
        'drop_team_case',
        [
          { itemId: 'scrubber_relay', qty: 1 },
          { itemId: 'armor_plate', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective' }
      );

      // --- 4. FEMA HIGHWAY TRIAGE CAMP (NE, 6 Enterables: 3 Triage Tents + Clinic + Armory + Guard Post) ---
      placeFemaTriageTent(124, -126, 0, 'FEMA Triage Ward Alpha', 'med', 0x6e785c);
      placeInteriorContainer(124, -126, 0, 0.95, -1.0, 'ch1_fema_t1', 'Ward Alpha Med Cabinet', 'medicine_cabinet');
      placeFemaTriageTent(154, -126, 0, 'FEMA Triage Ward Bravo', 'med', 0x7d7660);
      placeInteriorContainer(154, -126, 0, -0.95, 1.0, 'ch1_fema_t2', 'Ward Bravo Evac Duffel', 'civilian_duffel');
      placeFemaTriageTent(124, -154, Math.PI, 'FEMA Trauma Tent Charlie', 'med', 0x5f6d5e);
      placeInteriorContainer(124, -154, Math.PI, 0.95, -1.0, 'ch1_fema_t3', 'Trauma Tent Med Cabinet', 'medicine_cabinet');

      placeWarehouseEnterable(156, -156, 0, 'FEMA Sector 4 Armory Hall', 'armory');
      placeInteriorContainer(156, -156, 0, -5.2, -3.4, 'ch1_fema_lck1', 'FEMA Riot Gear Locker', 'police_locker');
      placeClinic(210, -138, -Math.PI / 2, 'FEMA Quarantine Clinic', 'med');
      placeInteriorContainer(210, -138, -Math.PI / 2, 4.4, -2.2, 'ch1_fema_cl', 'Quarantine Surgical Cabinet', 'medicine_cabinet');
      placeStorefrontEnterable(58, -142, Math.PI / 2, 'Highway Checkpoint Guardhouse', 'armory');
      placeInteriorContainer(58, -142, Math.PI / 2, -4.6, -2.4, 'ch1_fema_lck2', 'Checkpoint Armory Locker', 'police_locker');

      placeCheckpointBooth(86, -94, -Math.PI / 2);
      placeCheckpointBooth(-12, -162, 0);

      // --- 5. OUTER CANAL PUMPING DEPOT (NW, 4 Enterables -> Total = 33 Enterables!) ---
      placeWarehouseEnterable(-132, -134, 0, 'Outer Canal Pumphouse A', 'salvage');
      placeInteriorContainer(-132, -134, 0, 5.2, 2.5, 'ch1_can_tb1', 'Pumphouse Pipe Workbench', 'workbench_toolbox');
      placeWarehouseEnterable(-132, -204, 0, 'Outer Canal Pumphouse B', 'salvage');
      placeInteriorContainer(-132, -204, 0, -5.2, -2.5, 'ch1_can_case', 'Vanguard Canal Drop Case', 'drop_team_case');
      placeStorefrontEnterable(-58, -142, -Math.PI / 2, 'Floodgate Telemetry Office', 'salvage');
      placeInteriorContainer(-58, -142, -Math.PI / 2, -4.6, -2.4, 'ch1_can_pan', 'Telemetry Crew Rations', 'pantry_rations');
      placeGarage(-212, -138, Math.PI / 2, 'Canal Dredge Garage', 'salvage');
      placeInteriorContainer(-212, -138, Math.PI / 2, -2.4, -2.5, 'ch1_can_tb2', 'Dredge Mechanic Toolbox', 'workbench_toolbox');

      // Framing Horizon Shells at Outer Perimeter Corners
      for (const [ax, az, ar] of [[-212, 198, 0], [212, 198, 0], [-212, -204, Math.PI], [212, -204, Math.PI]]) {
        placeApartmentShell(ax, az, ar, 0.88);
      }

      // Bus Stop Shelters, Abandoned Convoy Pickups, Ambulances & Sedans (Total = 42 Containers!)
      placeBusStopShelter(-16.2, 118, Math.PI / 2);
      placeBusStopShelter(16.2, 34, -Math.PI / 2);
      placeBusStopShelter(-16.2, -74, Math.PI / 2);
      placeContainer('ch1_slip_duf', 'Slip-Road Evacuee Duffel', -15.4, 118, 'civilian_duffel');

      placePickupTruck(-8.5, 162, 0.12, { trunkId: 'ch1_trk_1', trunkName: 'Slip-Road Pickup Bed' });
      placePickupTruck(-122, 62, 1.55, { trunkId: 'ch1_trk_2', trunkName: 'Starlight Guest Pickup' });
      placeDeliveryVan(108, -124, 0.05, { isAmbulance: true, trunkId: 'ch1_trk_3', trunkName: 'FEMA Triage Ambulance' });
      placeDeliveryVan(-112, -128, -0.08, { trunkId: 'ch1_trk_4', trunkName: 'Canal Utility Step-Van' });
      placePickupTruck(156, 62, -1.52, { trunkId: 'ch1_trk_5', trunkName: 'Auto Row Tow Pickup' });
      placeCar(8.5, 152, -0.22, false, { id: 'ch1_trk_6', name: 'Gridlocked Sedan Trunk' });
      placeCar(-8.8, 76, 0.18, true);
      placeCar(9.0, -68, -0.25, true);
      placeBus(7.5, 102, 0.18, true);
      placeBus(-7.5, -86, -0.15, false);

      // Street Furniture: Corner Hydrants & Signs, Barricades, Streetlights, Fallen Trees
      for (const ix of [-96, 0, 96]) {
        for (const iz of [146, 64, -18, -104]) {
          placeCornerHydrantAndSign(ix, iz, 1, 1, ix === 0 ? 14 : 8.5);
        }
      }
      placeFallenTree(-156, 134, 0.4, 1.0);
      placeFallenTree(162, 132, -0.35, 1.0);
      placeSandbagBunker(-10, 174, 0);
      placeSandbagBunker(10, 174, 0);
      placeSandbagBunker(110, -112, -Math.PI / 2);
      for (const lz of [-184, -132, -78, -28, 28, 82, 134, 180]) {
        placeStreetlight(-14.8, lz, Math.PI / 2, lz === -28);
        placeStreetlight(14.8, lz, -Math.PI / 2, lz === 82);
      }
      for (const [bx, bz] of [[-14, 178], [112, -118], [-116, -118], [-72, 48], [72, 48]]) {
        placeBurnBarrel(bx, bz);
      }
      for (const [tx, tz] of [
        [-162, 162], [162, 162], [-34, 118], [34, 118], [-162, -74], [168, -82], [-36, -156], [36, -156],
      ]) {
        placeDeadTree(tx, tz, 0.95 + rng() * 0.25);
      }
      for (let i = 0; i < 26; i++) {
        const rx = (rng() - 0.5) * 390;
        const rz = (rng() - 0.5) * 390;
        if (isSpaceFree(rx, rz, 4.0)) placeRubble(rx, rz, 0.9 + rng() * 0.35, false);
      }

      // 2 Terminals & 2 Vaults matching ch1_opt_terminal & ch1_opt_vault!
      const [tcX, tcZ] = localToWorld(-132, -134, 0, -5.0, -2.5);
      placeTerminal('term_ch1_canal', 'Outer Canal Depot Field Terminal', tcX, tcZ, 0, {
        unlocksVaultId: 'vault_ch1_fema',
        hackDuration: 3.6,
      });
      const [tmX, tmZ] = localToWorld(-58, 96, -Math.PI / 2, 4.2, -2.4);
      placeTerminal('term_ch1_motel', 'Starlight Strip Security Terminal', tmX, tmZ, -Math.PI / 2, {
        unlocksVaultId: 'vault_ch1_canal',
        hackDuration: 3.4,
      });

      const [vfX, vfZ] = localToWorld(156, -156, 0, 5.2, -2.8);
      placeVault(
        'vault_ch1_fema',
        'FEMA Checkpoint Armory Vault',
        vfX,
        vfZ,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch1_canal', requiresKeycard: true, breachDuration: 4.4 }
      );
      const [vcX, vcZ] = localToWorld(-132, -204, 0, 5.2, -2.5);
      placeVault(
        'vault_ch1_canal',
        'Canal Depot Emergency Safe',
        vcX,
        vcZ,
        [
          { itemId: 'suture_kit', qty: 2 },
          { itemId: 'copper_coil', qty: 2 },
          { itemId: 'chem_cell', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch1_motel', requiresKeycard: false, breachDuration: 4.2 }
      );

      // 2 Signal Black-Box Logs matching storyLogs.ts hints!
      placeStoryLogNode('log_03', 'FEMA Sector 4 Black-Box [log_03]', 138, -116);
      placeStoryLogNode('log_04', 'Viaduct Fallout Recorder [log_04]', 6, 12);

      // 3 Extraction Points (Exact #87 Perimeter Underpass Conduit at (-10, -184) + West/East Conduits)
      placeExtract('ext_ch1_north', 'Perimeter Underpass Conduit', -10, -196, 0, false, true);
      placeExtract('ext_ch1_west', 'Outer Canal Storm Hatch', -208, -18, Math.PI / 2, true, true);
      placeExtract('ext_ch1_east', 'Greenway Service Conduit', 208, -18, -Math.PI / 2, true, true);

      // 7 Distress Cache Spots
      addDistressSpot(-156, 64, 'ch1_st_jude');
      addDistressSpot(156, 64, 'ch1_mercer_quarter');
      addDistressSpot(-32, -18, 'ch1_drowned_ave');
      addDistressSpot(138, -104, 'ch1_precinct');
      addDistressSpot(-132, -104, 'ch1_harbor_depot');
      addDistressSpot(42, -178, 'ch1_north_metro');
      addDistressSpot(-42, 146, 'ch1_south_promenade');

      // Spawns: 1H / 4S / 8AR / 0IC
      harvesterSpawns.push([
        new THREE.Vector3(0, getHeightAt(0, -104), -104),
        new THREE.Vector3(-96, getHeightAt(-96, -104), -104),
        new THREE.Vector3(-96, getHeightAt(-96, -18), -18),
        new THREE.Vector3(96, getHeightAt(96, -18), -18),
      ]);
      stalkerSpawns.push(
        new THREE.Vector3(-96, getHeightAt(-96, -18), -18),
        new THREE.Vector3(96, getHeightAt(96, -18), -18),
        new THREE.Vector3(-96, getHeightAt(-96, -178), -178),
        new THREE.Vector3(96, getHeightAt(96, -178), -178)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-96, getHeightAt(-96, 146), 146), faction: 'ash_runner' },
        { pos: new THREE.Vector3(96, getHeightAt(96, 146), 146), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-184, getHeightAt(-184, 64), 64), faction: 'ash_runner' },
        { pos: new THREE.Vector3(184, getHeightAt(184, 64), 64), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-184, getHeightAt(-184, -104), -104), faction: 'ash_runner' },
        { pos: new THREE.Vector3(184, getHeightAt(184, -104), -104), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-44, getHeightAt(-44, -178), -178), faction: 'ash_runner' },
        { pos: new THREE.Vector3(44, getHeightAt(44, -178), -178), faction: 'ash_runner' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(-96, getHeightAt(-96, 64), 64),
        new THREE.Vector3(96, getHeightAt(96, 64), 64),
        new THREE.Vector3(96, getHeightAt(96, -104), -104)
      );

      // 25-Node Connected 5x5 Street & Viaduct Patrol Graph (skipping Viaduct collapsed ramp edge on x=0!)
      const c1xs = [-184, -96, 0, 96, 184];
      const c1zs = [146, 64, -18, -104, -178];
      const c1Dist = (ix: number, iz: number): string => {
        if (iz === 0) return ix === 2 ? 'ch1_south_promenade' : ix < 2 ? 'ch1_st_jude' : 'ch1_mercer_quarter';
        if (iz === 1) return ix === 2 ? 'ch1_drowned_ave' : ix < 2 ? 'ch1_st_jude' : 'ch1_mercer_quarter';
        if (iz === 2) return ix === 2 ? 'ch1_drowned_ave' : ix < 2 ? 'ch1_st_jude' : 'ch1_mercer_quarter';
        if (iz === 3) return ix === 2 ? 'ch1_drowned_ave' : ix < 2 ? 'ch1_harbor_depot' : 'ch1_precinct';
        return ix === 2 ? 'ch1_north_metro' : ix < 2 ? 'ch1_harbor_depot' : 'ch1_precinct';
      };
      for (let iz = 0; iz < c1zs.length; iz++) {
        for (let ix = 0; ix < c1xs.length; ix++) {
          const id = `ch1_n_${ix}_${iz}`;
          patrolNodesSpec.push({
            id,
            x: c1xs[ix],
            z: c1zs[iz],
            isIntersection: ix >= 1 && ix <= 3,
            isPlaza: ix === 2 && (iz === 0 || iz === 4),
            districtId: c1Dist(ix, iz),
          });
          if (ix > 0) patrolEdges.push([`ch1_n_${ix - 1}_${iz}`, id]);
          // Route central x=0 N-S traffic around the collapsed viaduct span between z=64 (iz=1) and z=-18 (iz=2)
          if (iz > 0 && !(ix === 2 && iz === 2)) {
            patrolEdges.push([`ch1_n_${ix}_${iz - 1}`, id]);
          }
        }
      }
    } else if (chapter.id === 'ch2') {
      // =======================================================================
      // CHAPTER II (480m, half=240m) — IRONWORKS & MILLTOWN FREIGHT
      // Exact #87 POIs: ch2_south_gate(0,188), ch2_milltown(-152,54),
      //   ch2_container_yard(0,6), ch2_scrap_basin(154,46), ch2_foundry(-96,-138),
      //   ch2_signal_tower(138,-126), ch2_rail_conduit(10,-192)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 202), 202);
      reserveZone(0, 202, 9.5);
      objectivePos = new THREE.Vector3(0, getHeightAt(0, 12), 12);

      // Complete 3D Asphalt Industrial Haul Roads, Milltown Streets & Twin Sunken Rail Beds
      roads.push({ x: -24, z: -8, w: 8, d: 360, kind: 'rail' });
      roads.push({ x: 24, z: -8, w: 8, d: 360, kind: 'rail' });
      roadNet.addNS(0, -206, 206, 14, 'street', false, 0);
      roadNet.addNS(-58, -192, 184, 12, 'street', true, 1.8); // Eliminates v3 rail-to-block dirt strip!
      roadNet.addNS(58, -192, 184, 12, 'street', true, 1.8);
      roadNet.addNS(-116, -202, 198, 15, 'street', true, 2.4);
      roadNet.addNS(-184, -196, 192, 13, 'street', true, 2.0);
      roadNet.addNS(116, -202, 198, 15, 'street', true, 2.4);
      roadNet.addNS(184, -196, 192, 13, 'street', true, 2.0);
      roadNet.addEW(152, -204, 204, 15, 'street', true, 2.4);
      roadNet.addEW(74, -204, 204, 14, 'street', true, 2.2);
      roadNet.addEW(-14, -204, 204, 14, 'street', true, 2.2);
      roadNet.addEW(-96, -204, 204, 15, 'street', true, 2.4);
      roadNet.addEW(-172, -204, 204, 15, 'street', true, 2.4);

      for (const railX of [-24, 24]) {
        railBuilder.addTerrainStrip(railX - 0.85, -184, railX - 0.85, 168, 0.18, 0, 1, 0.5, 0.08, getHeightAt, 52);
        railBuilder.addTerrainStrip(railX + 0.85, -184, railX + 0.85, 168, 0.18, 0, 1, 0.5, 0.08, getHeightAt, 52);
        for (let rz = -182; rz <= 166; rz += 2.4) {
          railBuilder.addTerrainStrip(railX - 1.38, rz, railX + 1.38, rz, 0.24, 0, 1, 1, 0.04, getHeightAt, 1);
        }
      }

      placeRoadSignGantry(0, 140, 0);
      placeRoadSignGantry(0, -160, 0);
      placeGantryCrane(-24, 54, 0);
      placeGantryCrane(24, 6, 0);
      placeGantryCrane(-24, -46, 0);

      // Overhead Powerlines across Milltown & High-Voltage Relay Substation
      placeUtilityPoleChain([
        [-126, 178], [-126, 140], [-126, 102], [-126, 64], [-126, 26], [-126, -12], [-126, -50], [-126, -88], [-126, -126],
      ]);
      placeUtilityPoleChain([
        [126, 178], [126, 140], [126, 102], [126, 64], [126, 26], [126, -12], [126, -50], [126, -88], [126, -126], [126, -162],
      ]);
      placeUtilityPoleChain([
        [72, -108], [108, -108], [144, -108], [180, -108], [212, -108],
      ], 0.95);

      // --- 1. BRICKLAYERS' ROWHOUSES & DINER (West + SW, 13 Enterables) ---
      placeMotelStrip(-150, 112, 0, "Bricklayers' Rowhouse Block A", 'salvage', 0xd6b4a2);
      placeInteriorContainer(-150, 112, 0, -1.45, -2.95, 'ch2_row_a1', 'Rowhouse A1 Bath Cabinet', 'medicine_cabinet');
      placeInteriorContainer(-150, 112, 0, 4.3, -0.6, 'ch2_row_a2', 'Rowhouse A2 Pantry Rack', 'pantry_rations');

      placeMotelStrip(-150, 36, Math.PI, "Bricklayers' Rowhouse Block B", 'salvage', 0xcfa898);
      placeInteriorContainer(-150, 36, Math.PI, -1.45, -2.95, 'ch2_row_b1', 'Rowhouse B1 Medicine Cabinet', 'medicine_cabinet');
      placeInteriorContainer(-150, 36, Math.PI, 4.3, -0.6, 'ch2_row_b2', 'Rowhouse B2 Worker Duffel', 'civilian_duffel', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'canned_rations', qty: 2 },
      ]);

      const millHomes: Array<[number, number, number, string, ContainerArchetype]> = [
        [-86, 114, -Math.PI / 2, 'Millworker Cottage #11', 'pantry_rations'],
        [-86, 36, -Math.PI / 2, 'Millworker Cottage #13', 'medicine_cabinet'],
        [-86, -54, -Math.PI / 2, 'Foundry Lane House #15', 'civilian_duffel'],
        [-214, 114, Math.PI / 2, 'West Ridge Worker Home #21', 'pantry_rations'],
        [-214, 36, Math.PI / 2, 'West Ridge Worker Home #23', 'medicine_cabinet'],
        [-214, -54, Math.PI / 2, 'West Ridge Worker Home #25', 'pantry_rations'],
        [-86, 188, Math.PI, 'South Mill Gate Cottage', 'civilian_duffel'],
        [-150, 188, Math.PI, 'South Bricklayers Home', 'pantry_rations'],
      ];
      millHomes.forEach(([hx, hz, hr, hName, kind], idx) => {
        placeHouse(hx, hz, hr, hName, 'salvage', { tintHex: 0xdabbb0 });
        placeInteriorContainer(
          hx,
          hz,
          hr,
          kind === 'pantry_rations' ? 2.8 : -3.0,
          -2.9,
          `ch2_mh_${idx}`,
          `${hName} ${CONTAINER_ARCHETYPE_META[kind].label}`,
          kind
        );
      });

      placeBodegaDiner(-150, -54, 0, "Bricklayers' Corner Diner", 'med', 0xb84336);
      placeInteriorContainer(-150, -54, 0, -3.2, -2.8, 'ch2_mill_din', 'Corner Diner Kitchen Shelf', 'pantry_rations');
      placeDumpster(-162, -54, Math.PI / 2);
      placeDumpster(-138, 102, 0);
      placeClinic(-214, 186, Math.PI / 2, 'Milltown Union Clinic', 'med');
      placeInteriorContainer(-214, 186, Math.PI / 2, -4.4, -2.2, 'ch2_mill_cl', 'Union Clinic Trauma Cabinet', 'medicine_cabinet');

      // --- 2. CENTRAL INTERMODAL RAIL YARD & MILLTOWN SOUTH GATE (Center, 2 Gatehouses + 6 Walkable Open Containers) ---
      placeBodegaDiner(-36, 186, Math.PI / 2, 'Milltown Freight Gatehouse W', 'salvage', 0x2e6448);
      placeInteriorContainer(-36, 186, Math.PI / 2, -3.2, -2.8, 'ch2_gate_w', 'Gatehouse Guard Locker', 'police_locker');
      placeGarage(36, 186, -Math.PI / 2, 'Milltown Weigh-Station Bay E', 'salvage');
      placeInteriorContainer(36, 186, -Math.PI / 2, -2.4, -2.5, 'ch2_gate_e', 'Weigh-Station Workbench', 'workbench_toolbox');
      placeCheckpointBooth(-6.5, 168, 0);

      for (const [cx, cz, cr, stack, ti] of [
        [-38, 104, 0, true, 0], [38, 104, 0, true, 2], [-38, 44, Math.PI / 2, true, 4], [38, 44, Math.PI / 2, true, 1],
        [-12, 46, 0, false, 2], [12, 46, 0, true, 3], [-38, -44, 0, true, 0], [38, -44, 0, true, 4],
        [-12, -58, Math.PI / 2, true, 1], [12, -58, Math.PI / 2, false, 2], [-38, -124, 0, true, 3], [38, -124, 0, false, 0],
      ] as [number, number, number, boolean, number][]) {
        placeContainerBox(cx, cz, cr, stack, ti);
      }
      placeOpenContainer(-12, 16, 0, 1);
      placeOpenContainer(12, 16, Math.PI, 0);
      placeOpenContainer(-38, 12, Math.PI / 2, 3);
      placeOpenContainer(38, -18, -Math.PI / 2, 2);
      placeOpenContainer(-12, -126, 0, 4);
      placeOpenContainer(12, -126, Math.PI, 1);

      // Primary Objective: Iron Choir Cipher Key in fortified Central Intermodal Rail Yard Command Cache!
      placeContainer(
        'choir_vault',
        'Iron Choir Rail Command Case',
        -12,
        16,
        'drop_team_case',
        [
          { itemId: 'choir_cipher', qty: 1 },
          { itemId: 'armor_plate', qty: 1 },
          { itemId: 'ammo_tin', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective' }
      );
      placeContainer('ch2_yard_duf', 'Freight Siding Duffel', 12, 16, 'civilian_duffel');
      placeContainer('ch2_yard_tb', 'Rail Welder Toolbox', -38, 12, 'workbench_toolbox');

      // --- 3. EAST FUEL & AUTO SCRAP BASIN (East + SE, 10 Enterables) ---
      placeGasStation(150, 114, Math.PI, 'Scrap Basin Diesel & Fuel', 'salvage');
      placeInteriorContainer(150, 114, Math.PI, 0.4, -5.1, 'ch2_east_gas', 'Diesel Depot Pantry', 'pantry_rations');
      placeMotelStrip(150, 188, Math.PI, 'Rail-Line Truckers Motel', 'salvage'); // Eliminates SE corner gap!
      placeInteriorContainer(150, 188, Math.PI, -1.45, -2.95, 'ch2_se_mot', 'Trucker Suite Med Cabinet', 'medicine_cabinet');
      placeGarage(86, 114, Math.PI / 2, 'Scrap Basin Wrecker Bay 1', 'salvage');
      placeInteriorContainer(86, 114, Math.PI / 2, -2.4, -2.5, 'ch2_sc_g1', 'Wrecker Bay 1 Toolbox', 'workbench_toolbox');
      placeGarage(86, 36, Math.PI / 2, 'Scrap Basin Wrecker Bay 2', 'armory');
      placeInteriorContainer(86, 36, Math.PI / 2, -2.4, -2.5, 'ch2_sc_g2', 'Hydraulic Press Workbench', 'workbench_toolbox');
      placeGarage(150, 36, 0, 'Heavy Salvage Chop-Shop', 'salvage');
      placeInteriorContainer(150, 36, 0, -2.4, -2.5, 'ch2_sc_g3', 'Chop-Shop Copper Bench', 'workbench_toolbox', [
        { itemId: 'copper_coil', qty: 2 },
        { itemId: 'scrap_alloy', qty: 2 },
      ]);
      placeGarage(214, 36, -Math.PI / 2, 'East Perimeter Weld Shop', 'salvage');
      placeInteriorContainer(214, 36, -Math.PI / 2, -2.4, -2.5, 'ch2_sc_g4', 'Weld Shop Tool Chest', 'workbench_toolbox');
      placeStorefrontEnterable(214, 114, -Math.PI / 2, 'Scrap Yard Weighmaster', 'salvage');
      placeInteriorContainer(214, 114, -Math.PI / 2, -4.6, -2.4, 'ch2_sc_off', 'Weighmaster Security Locker', 'police_locker');
      placeBodegaDiner(150, -54, 0, 'Ironworks Canteen & Deli', 'salvage', 0x9e6b2e);
      placeInteriorContainer(150, -54, 0, -3.2, -2.8, 'ch2_sc_din', 'Canteen Rations Shelf', 'pantry_rations');
      placeStorefrontEnterable(86, -54, Math.PI / 2, 'Freight Manifest Office', 'salvage');
      placeInteriorContainer(86, -54, Math.PI / 2, -4.6, -2.4, 'ch2_sc_man', 'Manifest Clerk Duffel', 'civilian_duffel');
      placeHouse(214, 186, -Math.PI / 2, 'Basin Watchman House', 'salvage');
      placeInteriorContainer(214, 186, -Math.PI / 2, 2.8, -3.0, 'ch2_sc_hs', 'Watchman Pantry', 'pantry_rations');

      // --- 4. NORTH FREIGHT FOUNDRIES (NW, 6 Enterables) ---
      placeWarehouseEnterable(-86, -134, 0, 'North Smelter Foundry A', 'armory');
      placeInteriorContainer(-86, -134, 0, -5.2, -3.4, 'ch2_fnd_case', 'Iron Choir Ordinance Case', 'drop_team_case');
      placeWarehouseEnterable(-150, -134, 0, 'North Smelter Foundry B', 'armory');
      placeInteriorContainer(-150, -134, 0, 5.2, 2.5, 'ch2_fnd_lck', 'Foundry Guard Armory Locker', 'police_locker');
      placeWarehouseEnterable(-150, -206, 0, 'Rolling-Stock Casting Hall', 'salvage');
      placeInteriorContainer(-150, -206, 0, -5.2, 2.5, 'ch2_fnd_tb1', 'Casting Mold Workbench', 'workbench_toolbox');
      placeGarage(-214, -134, Math.PI / 2, 'Locomotive Repair Bay', 'armory');
      placeInteriorContainer(-214, -134, Math.PI / 2, -2.4, -2.5, 'ch2_fnd_tb2', 'Locomotive Tool Chest', 'workbench_toolbox');
      placeGarage(-86, -206, 0, 'Foundry Slag Motor Pool', 'armory');
      placeInteriorContainer(-86, -206, 0, -2.4, -2.5, 'ch2_fnd_lck2', 'Motor Pool Riot Locker', 'police_locker');
      placeHouse(-214, -206, Math.PI / 2, 'NW Siding Brakeman Cabin', 'salvage');

      // --- 5. HIGH-VOLTAGE RELAY SUBSTATION (NE, 5 Enterables -> Total = 36 Enterables!) ---
      placeWarehouseEnterable(146, -134, 0, 'High-Voltage Transformer Hall', 'alien');
      placeInteriorContainer(146, -134, 0, 5.2, -2.5, 'ch2_sub_tb', 'High-Voltage Coil Bench', 'workbench_toolbox', [
        { itemId: 'copper_coil', qty: 2 },
        { itemId: 'chem_cell', qty: 1 },
      ]);
      placeClinic(86, -134, Math.PI / 2, 'Substation Burn-Trauma Station', 'med');
      placeInteriorContainer(86, -134, Math.PI / 2, -4.4, -2.2, 'ch2_sub_med', 'Burn-Ward Medicine Cabinet', 'medicine_cabinet');
      placeStorefrontEnterable(214, -134, -Math.PI / 2, 'Grid Telemetry Outpost', 'alien');
      placeInteriorContainer(214, -134, -Math.PI / 2, -4.6, -2.4, 'ch2_sub_case', 'Telemetry Drop-Team Case', 'drop_team_case');
      placeStorefrontEnterable(146, -206, 0, 'Relay Security Barracks', 'armory');
      placeInteriorContainer(146, -206, 0, -4.6, -2.4, 'ch2_sub_lck', 'Relay Barracks Locker', 'police_locker');
      placeGarage(214, -54, -Math.PI / 2, 'Line-Truck Service Bay', 'salvage');
      placeInteriorContainer(214, -54, -Math.PI / 2, -2.4, -2.5, 'ch2_sub_gar', 'Line-Truck Workbench', 'workbench_toolbox');

      // Industrial Pickups, Delivery Vans, Sedans & Bus Stops (Total = 46 Containers!)
      placeBusStopShelter(-126, 54, Math.PI / 2);
      placeBusStopShelter(126, 54, -Math.PI / 2);
      placePickupTruck(-106, 56, 0.06, { trunkId: 'ch2_trk_1', trunkName: 'Millworker Pickup Tailgate' });
      placePickupTruck(106, 56, -0.06, { trunkId: 'ch2_trk_2', trunkName: 'Scrap Hauler Pickup Bed' });
      placeDeliveryVan(-68, -112, 1.54, { trunkId: 'ch2_trk_3', trunkName: 'Foundry Ordinance Van' });
      placeDeliveryVan(134, -112, -1.54, { trunkId: 'ch2_trk_4', trunkName: 'Milltown Power Line-Van' });
      placeCar(-106, -34, 0.12, false, { id: 'ch2_trk_5', name: 'Rowhouse Sedan Trunk' });
      placePickupTruck(168, 92, 0.25, { burning: true, trunkId: 'ch2_trk_6', trunkName: 'Burned Wreck Pickup Bed' });
      placeBus(-12, 166, 0.2, true);
      placeBus(126, -34, -0.15, false);

      for (const ix of [-116, 0, 116]) {
        for (const iz of [152, 74, -14, -96]) {
          placeCornerHydrantAndSign(ix, iz, 1, 1, 8.5);
        }
      }
      placeSandbagBunker(-72, -112, 0);
      placeSandbagBunker(132, -112, 0);
      placeSandbagBunker(-10, -184, 0);
      placeSandbagBunker(24, -184, 0);
      for (const [bx, bz] of [[-14, 178], [-74, -116], [130, -116], [164, 54], [-134, 54], [4, -186]]) {
        placeBurnBarrel(bx, bz);
      }
      for (const lz of [-180, -124, -64, -4, 56, 116, 172]) {
        placeStreetlight(-49, lz, Math.PI / 2);
        placeStreetlight(49, lz, -Math.PI / 2);
      }
      for (const [tx, tz] of [[-168, 146], [-168, -28], [168, 146], [198, -162], [-198, -162]]) {
        placeDeadTree(tx, tz, 0.95 + rng() * 0.25);
      }
      for (let i = 0; i < 28; i++) {
        const rx = (rng() - 0.5) * 410;
        const rz = (rng() - 0.5) * 410;
        if (isSpaceFree(rx, rz, 4.0)) placeRubble(rx, rz, 0.9 + rng() * 0.4, false);
      }

      // 2 Terminals & 2 Vaults matching ch2_opt_terminal & ch2_opt_vault!
      const [tsX, tsZ] = localToWorld(146, -134, 0, -5.0, -2.5);
      placeTerminal('term_ch2_signal', 'High-Voltage Relay Substation Terminal', tsX, tsZ, 0, {
        unlocksVaultId: 'vault_ch2_foundry',
        hackDuration: 3.8,
      });
      const [tfX, tfZ] = localToWorld(-150, -134, 0, -5.0, -2.5);
      placeTerminal('term_ch2_foundry', 'Foundry Smelter Control Console', tfX, tfZ, 0, {
        unlocksVaultId: 'vault_ch2_signal',
        hackDuration: 3.8,
      });

      const [vf2X, vf2Z] = localToWorld(-86, -134, 0, 5.0, -2.5);
      placeVault(
        'vault_ch2_foundry',
        'North Foundry Heavy Armory Vault',
        vf2X,
        vf2Z,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'ammo_tin', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch2_signal', requiresKeycard: true, breachDuration: 4.5 }
      );
      const [vs2X, vs2Z] = localToWorld(214, -134, -Math.PI / 2, 3.4, 2.2);
      placeVault(
        'vault_ch2_signal',
        'Substation Cryo-Optics Safe',
        vs2X,
        vs2Z,
        [
          { itemId: 'stalker_lens', qty: 1 },
          { itemId: 'copper_coil', qty: 2 },
          { itemId: 'chem_cell', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch2_foundry', requiresKeycard: false, breachDuration: 4.4, rotY: -Math.PI / 2 }
      );

      // 2 Signal Black-Box Logs matching storyLogs.ts hints!
      placeStoryLogNode('log_05', 'Lineman Kowalski Grid Black-Box [log_05]', 132, -118);
      placeStoryLogNode('log_06', 'Sgt. Hale Foundry Transponder [log_06]', -98, -118);

      // 3 Extraction Points (Exact #87 North Rail Siding Conduit at (10, -192) + West/East Conduits)
      placeExtract('ext_dep_north', 'North Rail Siding Conduit', 10, -204, 0, false, true);
      placeExtract('ext_dep_west', 'Milltown Storm Conduit', -216, -14, Math.PI / 2, true, true);
      placeExtract('ext_dep_east', 'Scrap Basin Culvert', 216, -14, -Math.PI / 2, true, true);

      // 8 Distress Cache Spots
      addDistressSpot(-184, 74, 'ch2_milltown');
      addDistressSpot(-116, -14, 'ch2_milltown');
      addDistressSpot(0, 74, 'ch2_container_yard');
      addDistressSpot(184, 74, 'ch2_scrap_basin');
      addDistressSpot(116, -14, 'ch2_scrap_basin');
      addDistressSpot(-116, -96, 'ch2_foundry');
      addDistressSpot(184, -96, 'ch2_signal_tower');
      addDistressSpot(-58, -172, 'ch2_rail_conduit');

      // Spawns: 2 Harvesters / 5 Stalkers / 4 Ash-Runners / 6 Iron Choir
      harvesterSpawns.push(
        [
          new THREE.Vector3(-116, getHeightAt(-116, -14), -14),
          new THREE.Vector3(-116, getHeightAt(-116, 74), 74),
          new THREE.Vector3(-58, getHeightAt(-58, 74), 74),
          new THREE.Vector3(-58, getHeightAt(-58, -96), -96),
        ],
        [
          new THREE.Vector3(116, getHeightAt(116, -96), -96),
          new THREE.Vector3(116, getHeightAt(116, 74), 74),
          new THREE.Vector3(58, getHeightAt(58, 74), 74),
          new THREE.Vector3(58, getHeightAt(58, -96), -96),
        ]
      );
      stalkerSpawns.push(
        new THREE.Vector3(-184, getHeightAt(-184, 74), 74),
        new THREE.Vector3(184, getHeightAt(184, 74), 74),
        new THREE.Vector3(0, getHeightAt(0, -14), -14),
        new THREE.Vector3(-184, getHeightAt(-184, -172), -172),
        new THREE.Vector3(184, getHeightAt(184, -172), -172)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-116, getHeightAt(-116, 152), 152), faction: 'ash_runner' },
        { pos: new THREE.Vector3(116, getHeightAt(116, 152), 152), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-184, getHeightAt(-184, -14), -14), faction: 'ash_runner' },
        { pos: new THREE.Vector3(184, getHeightAt(184, -14), -14), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-58, getHeightAt(-58, -96), -96), faction: 'iron_choir' },
        { pos: new THREE.Vector3(58, getHeightAt(58, -96), -96), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-116, getHeightAt(-116, -172), -172), faction: 'iron_choir' },
        { pos: new THREE.Vector3(116, getHeightAt(116, -172), -172), faction: 'iron_choir' },
        { pos: new THREE.Vector3(0, getHeightAt(0, 74), 74), faction: 'iron_choir' },
        { pos: new THREE.Vector3(0, getHeightAt(0, -172), -172), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(0, getHeightAt(0, 74), 74),
        new THREE.Vector3(-116, getHeightAt(-116, -96), -96),
        new THREE.Vector3(116, getHeightAt(116, -14), -14)
      );

      // 25-Node Connected 5x5 Industrial Rail/Street Patrol Graph (>= 23 nodes!)
      const c2xs = [-184, -116, 0, 116, 184];
      const c2zs = [152, 74, -14, -96, -172];
      const c2Dist = (ix: number, iz: number): string => {
        if (iz === 0) return ix === 2 ? 'ch2_south_gate' : ix < 2 ? 'ch2_milltown' : 'ch2_scrap_basin';
        if (iz === 1 || iz === 2) return ix === 2 ? 'ch2_container_yard' : ix < 2 ? 'ch2_milltown' : 'ch2_scrap_basin';
        if (iz === 3) return ix === 2 ? 'ch2_container_yard' : ix < 2 ? 'ch2_foundry' : 'ch2_signal_tower';
        return ix === 2 ? 'ch2_rail_conduit' : ix < 2 ? 'ch2_foundry' : 'ch2_signal_tower';
      };
      for (let iz = 0; iz < c2zs.length; iz++) {
        for (let ix = 0; ix < c2xs.length; ix++) {
          const id = `ch2_n_${ix}_${iz}`;
          patrolNodesSpec.push({
            id,
            x: c2xs[ix],
            z: c2zs[iz],
            isIntersection: ix >= 1 && ix <= 3,
            isPlaza: ix === 2 && (iz === 2 || iz === 4),
            districtId: c2Dist(ix, iz),
          });
          if (ix > 0) patrolEdges.push([`ch2_n_${ix - 1}_${iz}`, id]);
          if (iz > 0) patrolEdges.push([`ch2_n_${ix}_${iz - 1}`, id]);
        }
      }
    } else if (chapter.id === 'ch3') {
      // =======================================================================
      // CHAPTER III (500m, half=250m) — DOWNTOWN & CATHEDRAL WARD
      // Exact #87 POIs: ch3_evac_blvd(0,198), ch3_market_quarter(-160,72),
      //   ch3_cloister_med(160,76), ch3_cathedral(0,-6), ch3_tenements(-162,-104),
      //   ch3_university(160,-102), ch3_north_bastion(0,-178), ch3_catacomb_exit(176,-178)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 214), 214);
      reserveZone(0, 214, 9.5);
      objectivePos = new THREE.Vector3(-34, getHeightAt(-34, -10), -10);

      // Complete 3D Downtown Commercial Avenues, Inner Cathedral Ring & Cross-Streets
      roadNet.addNS(0, 74, 224, 24, 'highway', true, 3.6); // Flooded Midtown Promenade
      roadNet.addNS(0, -224, -68, 22, 'highway', true, 3.2); // North Skyscraper Canyon
      roadNet.addNS(-84, -214, 214, 16, 'street', true, 2.6);
      roadNet.addNS(84, -214, 214, 16, 'street', true, 2.6);
      roadNet.addNS(-160, -214, 214, 15, 'street', true, 2.4);
      roadNet.addNS(160, -214, 214, 15, 'street', true, 2.4);
      roadNet.addEW(156, -214, 214, 16, 'street', true, 2.6);
      roadNet.addEW(74, -214, 214, 16, 'street', true, 2.6);
      roadNet.addEW(-14, -214, -84, 15, 'street', true, 2.4);
      roadNet.addEW(-14, 84, 214, 15, 'street', true, 2.4);
      roadNet.addEW(-98, -214, 214, 16, 'street', true, 2.6);
      roadNet.addEW(-178, -214, 214, 16, 'street', true, 2.6);

      // Flooded South Midtown Promenade Water Sheet
      waterZones.push({ x: 0, z: 146, w: 22, d: 124 });
      waterBuilder.addFlatRect(0, 146, 22, 126, -0.16, 0.08);

      // GRAND PAVED CATHEDRAL PARVIS & CLOISTER PLAZAS — Completely eliminates v3's bare dirt moat!
      roads.push({ x: 0, z: 4, w: 148, d: 126, kind: 'plaza' });
      sidewalkBuilder.addSlab(0, 12, 56, 108, 0.12, 0.24, getHeightAt, [0.81, 0.8, 0.84]);
      sidewalkBuilder.addSlab(-56, 12, 34, 108, 0.08, 0.24, getHeightAt, [0.77, 0.76, 0.8]);
      sidewalkBuilder.addSlab(56, 12, 34, 108, 0.08, 0.24, getHeightAt, [0.77, 0.76, 0.8]);
      sidewalkBuilder.addSlab(0, -60, 140, 26, 0.09, 0.24, getHeightAt, [0.78, 0.77, 0.81]);

      placeRoadSignGantry(0, 168, 0);
      placeRoadSignGantry(0, -162, 0);

      // Central Gothic Cathedral of Ash + Twin Obsidian Spires + Inner Parvis Colonnades & Triage Posts!
      placeCathedralFacade(0, 46, 0);
      for (const bz of [36, 26, 16, 6, -4, -14]) {
        placeCathedralArchBay(0, bz, 0);
      }
      placeSpire(-44, -6, 1.08);
      placeSpire(44, -6, 1.12);
      fireSites.push({ pos: new THREE.Vector3(-44, getHeightAt(-44, -6) + 0.6, -6), scale: 1.5, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(44, getHeightAt(44, -6) + 0.6, -6), scale: 1.5, kind: 'crater' });

      // Inner Cathedral Plaza Flanking Architecture (4 Enterables right on the Cathedral Square!)
      placeBodegaDiner(-58, 44, Math.PI / 2, 'Parvis Candle & Apothecary', 'med', 0x7a3b48);
      placeInteriorContainer(-58, 44, Math.PI / 2, -3.2, -2.8, 'ch3_parv_1', 'Parvis Apothecary Cabinet', 'medicine_cabinet');
      placeBodegaDiner(58, 44, -Math.PI / 2, 'Cathedral Square Cafe', 'salvage', 0x34597a);
      placeInteriorContainer(58, 44, -Math.PI / 2, -3.2, -2.8, 'ch3_parv_2', 'Square Cafe Pantry', 'pantry_rations');
      placeFemaTriageTent(-56, -48, 0, 'Cathedral Evac Relief Tent W', 'med');
      placeInteriorContainer(-56, -48, 0, 0.95, -1.0, 'ch3_parv_3', 'Relief Tent Duffel', 'civilian_duffel');
      placeFemaTriageTent(56, -48, 0, 'Cathedral Choir Field Post E', 'armory');
      placeInteriorContainer(56, -48, 0, -0.95, 1.0, 'ch3_parv_4', 'Choir Post Armory Locker', 'police_locker');
      placeCheckpointBooth(-26, 62, 0);
      placeCheckpointBooth(26, 62, 0);

      // Downtown Overhead Powerlines
      placeUtilityPoleChain([
        [-94, 192], [-94, 152], [-94, 114], [-94, 76], [-94, 38], [-94, 0], [-94, -38], [-94, -76], [-94, -114], [-94, -152],
      ]);
      placeUtilityPoleChain([
        [94, 192], [94, 152], [94, 114], [94, 76], [94, 38], [94, 0], [94, -38], [94, -76], [94, -114], [94, -152],
      ]);

      // --- 1. BELL-TOWER MARKET & BODEGAS (SW, 10 Enterables) ---
      placeBodegaDiner(-122, 114, -Math.PI / 2, 'Bell-Tower Corner Bodega', 'salvage', 0xb84336);
      placeInteriorContainer(-122, 114, -Math.PI / 2, -3.2, -2.8, 'ch3_mkt_b1', 'Bodega Stock Rack', 'pantry_rations');
      placeBodegaDiner(-122, 34, -Math.PI / 2, 'Market Espresso & Deli', 'salvage', 0x2e6448);
      placeInteriorContainer(-122, 34, -Math.PI / 2, -3.2, -2.8, 'ch3_mkt_b2', 'Deli Pantry Shelf', 'pantry_rations');
      placeBodegaDiner(-198, 114, Math.PI / 2, 'Old Ward Butcher & Grocer', 'salvage', 0x9e6b2e);
      placeInteriorContainer(-198, 114, Math.PI / 2, -3.2, -2.8, 'ch3_mkt_b3', 'Grocer Dry-Goods Rack', 'pantry_rations');
      placeMotelStrip(-198, 34, Math.PI / 2, 'Market Brownstone Row', 'salvage');
      placeInteriorContainer(-198, 34, Math.PI / 2, -1.45, -2.95, 'ch3_mkt_m1', 'Brownstone Bath Cabinet', 'medicine_cabinet');
      placeInteriorContainer(-198, 34, Math.PI / 2, 4.3, -0.6, 'ch3_mkt_m2', 'Brownstone Keycard Duffel', 'civilian_duffel', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'antiseptic_cloth', qty: 2 },
      ]);
      placeStorefrontEnterable(-122, 192, Math.PI, 'Bell-Tower Hardware', 'salvage');
      placeInteriorContainer(-122, 192, Math.PI, -4.6, -2.4, 'ch3_mkt_hw', 'Hardware Workbench', 'workbench_toolbox');
      placeStorefrontEnterable(-198, 192, Math.PI, 'West Promenade Outfitter', 'salvage');
      placeInteriorContainer(-198, 192, Math.PI, -4.6, -2.4, 'ch3_mkt_out', 'Outfitter Pack', 'civilian_duffel');
      placeStorefrontEnterable(-46, 118, Math.PI / 2, 'Midtown Metro News & Sundries', 'salvage');
      placeInteriorContainer(-46, 118, Math.PI / 2, -4.6, -2.4, 'ch3_mkt_sun', 'Sundries Rations', 'pantry_rations');
      placeHouse(-122, 14, -Math.PI / 2, 'Market Keeper Brownstone', 'salvage', { withMailbox: false });
      placeHouse(-198, 86, Math.PI / 2, 'Bell-Tower Townhouse', 'salvage', { withMailbox: false });
      placeGarage(-218, -36, Math.PI / 2, 'Market Delivery Garage', 'salvage');
      placeInteriorContainer(-218, -36, Math.PI / 2, -2.4, -2.5, 'ch3_mkt_gar', 'Delivery Garage Toolbox', 'workbench_toolbox');
      placeDumpster(-132, 114, 0);
      placeDumpster(-132, 34, 0);

      // --- 2. ST. AGNES MUNICIPAL HOSPITAL (SE, 9 Enterables) ---
      placeClinic(122, 114, Math.PI / 2, 'St. Agnes Emergency Ward', 'med');
      placeInteriorContainer(122, 114, Math.PI / 2, -4.4, -2.2, 'ch3_hosp_1', 'ER Trauma Cabinet A', 'medicine_cabinet');
      placeInteriorContainer(122, 114, Math.PI / 2, 4.4, -2.2, 'ch3_hosp_2', 'ER Trauma Cabinet B', 'medicine_cabinet');
      placeClinic(198, 114, -Math.PI / 2, 'St. Agnes Surgical Pavilion', 'med');
      placeInteriorContainer(198, 114, -Math.PI / 2, -4.4, -2.2, 'ch3_hosp_3', 'Surgical Pharmacy Cabinet', 'medicine_cabinet');
      placeClinic(122, 36, Math.PI / 2, 'St. Agnes Ward 3B Diagnostics', 'med');
      placeInteriorContainer(122, 36, Math.PI / 2, 4.4, -2.2, 'ch3_hosp_4', 'Ward 3B Ultrasound Meds', 'medicine_cabinet');
      placeFemaTriageTent(194, 48, -Math.PI / 2, 'Hospital Overflow Triage A', 'med');
      placeInteriorContainer(194, 48, -Math.PI / 2, 0.95, -1.0, 'ch3_hosp_t1', 'Overflow Cot Duffel', 'civilian_duffel');
      placeFemaTriageTent(194, 24, -Math.PI / 2, 'Hospital Overflow Triage B', 'med');
      placeStorefrontEnterable(46, 118, -Math.PI / 2, 'Hospital Medical Supply', 'med');
      placeInteriorContainer(46, 118, -Math.PI / 2, -4.6, -2.4, 'ch3_hosp_sup', 'Supply Dispensary Cabinet', 'medicine_cabinet');
      placeStorefrontEnterable(122, 192, Math.PI, 'St. Agnes Blood Bank', 'med');
      placeInteriorContainer(122, 192, Math.PI, -4.6, -2.4, 'ch3_hosp_bb', 'Blood Bank Cold Locker', 'medicine_cabinet');
      placeHouse(198, 192, Math.PI, 'Chief Surgeon Residence', 'med', { withMailbox: false });
      placeBodegaDiner(198, 76, -Math.PI / 2, 'Hospital Staff Cafeteria', 'salvage', 0x34597a);
      placeInteriorContainer(198, 76, -Math.PI / 2, -3.2, -2.8, 'ch3_hosp_caf', 'Cafeteria Pantry Shelf', 'pantry_rations');

      // --- 3. WEST ASH TENEMENT BLOCKS (NW, 7 Enterables) ---
      placeMotelStrip(-124, -56, 0, 'Ash Street Brick Tenement A', 'salvage', 0xc9a394);
      placeInteriorContainer(-124, -56, 0, -1.45, -2.95, 'ch3_ten_a1', 'Tenement A1 Bath Cabinet', 'medicine_cabinet');
      placeInteriorContainer(-124, -56, 0, 4.3, -0.6, 'ch3_ten_a2', 'Tenement A2 Rations', 'pantry_rations');
      placeMotelStrip(-124, -138, Math.PI, 'Ash Street Brick Tenement B', 'salvage', 0xc29c8e);
      placeInteriorContainer(-124, -138, Math.PI, 4.3, -0.6, 'ch3_ten_b1', 'Tenement B1 Evac Duffel', 'civilian_duffel');
      placeHouse(-198, -56, Math.PI / 2, 'West Tenement Row #14', 'salvage', { withMailbox: false });
      placeInteriorContainer(-198, -56, Math.PI / 2, 2.8, -3.0, 'ch3_ten_h1', 'Row #14 Kitchen Pantry', 'pantry_rations');
      placeHouse(-198, -138, Math.PI / 2, 'West Tenement Row #18', 'salvage', { withMailbox: false });
      placeBodegaDiner(-124, -210, 0, 'North Tenement Corner Bodega', 'salvage', 0xb84336);
      placeInteriorContainer(-124, -210, 0, -3.2, -2.8, 'ch3_ten_bod', 'Tenement Bodega Shelf', 'pantry_rations');
      placeGarage(-198, -210, 0, 'Tenement Alley Auto Shop', 'armory');
      placeInteriorContainer(-198, -210, 0, -2.4, -2.5, 'ch3_ten_gar', 'Alley Auto Workbench', 'workbench_toolbox');
      placeStorefrontEnterable(-198, -98, Math.PI / 2, 'Tenement Precinct Sub-Post', 'armory');
      placeInteriorContainer(-198, -98, Math.PI / 2, -4.6, -2.4, 'ch3_ten_lck', 'Sub-Post Police Locker', 'police_locker');
      placeDumpster(-142, -56, 0);
      placeDumpster(-142, -138, 0);

      // --- 4. OLD UNIVERSITY & CHOIR BASTION + NORTH CANYONS (10 Enterables -> Total = 40 Enterables!) ---
      placeWarehouseEnterable(124, -58, Math.PI / 2, 'Old University Physics Hall', 'armory');
      placeInteriorContainer(124, -58, Math.PI / 2, -5.2, -3.2, 'ch3_uni_tb', 'Physics Lab Coil Bench', 'workbench_toolbox');
      placeWarehouseEnterable(124, -138, Math.PI / 2, 'University Reliquary Library', 'alien');
      placeInteriorContainer(124, -138, Math.PI / 2, 5.2, 2.4, 'ch3_uni_case', 'Choir Reliquary Drop Case', 'drop_team_case');
      placeStorefrontEnterable(198, -58, -Math.PI / 2, 'Campus Dispensary', 'med');
      placeInteriorContainer(198, -58, -Math.PI / 2, -4.6, -2.4, 'ch3_uni_med', 'Campus First-Aid Cabinet', 'medicine_cabinet');
      placeStorefrontEnterable(198, -138, -Math.PI / 2, 'Iron Choir Bastion HQ', 'armory');
      placeInteriorContainer(198, -138, -Math.PI / 2, -4.6, -2.4, 'ch3_uni_lck', 'Choir Armory Locker', 'police_locker');
      placeGasStation(124, -2, 0, 'Midtown Transit Fuel', 'salvage');
      placeInteriorContainer(124, -2, 0, 0.4, -5.1, 'ch3_uni_gas', 'Transit Fuel Pantry', 'pantry_rations');
      placeGarage(216, -2, -Math.PI / 2, 'University Fleet Garage', 'armory');
      placeInteriorContainer(216, -2, -Math.PI / 2, -2.4, -2.5, 'ch3_uni_gar', 'Fleet Garage Toolbox', 'workbench_toolbox');

      placeWarehouseEnterable(-44, -210, 0, 'North Canyon Garrison W', 'armory');
      placeInteriorContainer(-44, -210, 0, -5.2, 2.5, 'ch3_can_w', 'Garrison W Police Locker', 'police_locker');
      placeWarehouseEnterable(44, -210, 0, 'North Canyon Garrison E', 'armory');
      placeInteriorContainer(44, -210, 0, 5.2, 2.5, 'ch3_can_e', 'Garrison E Drop-Team Case', 'drop_team_case');
      placeStorefrontEnterable(-44, 192, Math.PI / 2, 'Promenade Evac Terminal W', 'med');
      placeStorefrontEnterable(44, 192, -Math.PI / 2, 'Promenade Evac Terminal E', 'salvage');

      // Primary Objectives: 2 Harmonic Resonance Cores at the Twin Cathedral Spires!
      placeContainer(
        'core_1',
        'West Spire Resonance Case',
        -34,
        -10,
        'drop_team_case',
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'stalker_lens', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective' }
      );
      placeContainer(
        'core_2',
        'East Spire Resonance Case',
        34,
        -10,
        'drop_team_case',
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'suture_kit', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective' }
      );
      placeContainer('ch3_nave_case', 'Cathedral High-Altar Case', 0, 18, 'drop_team_case', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'ammo_tin', qty: 1 },
      ]);

      // High-Rise Downtown Skyscraper Canyon Shells
      for (const [ax, az, ar, sy] of [
        [-226, 196, 0, 1.15], [226, 196, 0, 1.18], [-226, -218, Math.PI, 1.2], [226, -218, Math.PI, 1.12],
        [-226, 74, Math.PI / 2, 1.1], [226, 74, -Math.PI / 2, 1.14],
        [-226, -104, Math.PI / 2, 1.16], [226, -104, -Math.PI / 2, 1.12],
        [-42, -138, 0, 1.15], [42, -138, 0, 1.15],
      ] as [number, number, number, number][]) {
        placeApartmentShell(ax, az, ar, sy);
      }

      // Bus Shelters, Ambulances, Vans, Pickups & Cars (Total = 50 Containers!)
      placeBusStopShelter(-15.5, 184, Math.PI / 2);
      placeBusStopShelter(15.5, 114, -Math.PI / 2);
      placeBusStopShelter(-94, 54, Math.PI / 2);
      placeBusStopShelter(94, -54, -Math.PI / 2);
      placeContainer('ch3_prom_duf', 'Submerged Bus-Stop Duffel', -14.8, 184, 'civilian_duffel');

      placeDeliveryVan(146, 94, 0.08, { isAmbulance: true, trunkId: 'ch3_trk_1', trunkName: 'St. Agnes Ambulance 01' });
      placeDeliveryVan(146, 54, -0.08, { isAmbulance: true, trunkId: 'ch3_trk_2', trunkName: 'St. Agnes Ambulance 02' });
      placeDeliveryVan(-146, 94, 0.1, { trunkId: 'ch3_trk_3', trunkName: 'Market Provisions Step-Van' });
      placePickupTruck(-146, -78, -0.12, { trunkId: 'ch3_trk_4', trunkName: 'Tenement Evac Pickup' });
      placePickupTruck(146, -78, 0.14, { trunkId: 'ch3_trk_5', trunkName: 'Choir Supply Pickup' });
      placeCar(8.5, 178, -0.2, false, { id: 'ch3_trk_6', name: 'Flooded Promenade Sedan' });
      placeCar(-8.5, -132, 0.25, true, { id: 'ch3_trk_7', name: 'Skyscraper Canyon Cruiser' });
      placeBus(-7.5, 134, 0.16, true);
      placeBus(7.5, -152, -0.18, false);

      for (const ix of [-160, -84, 84, 160]) {
        for (const iz of [156, 74, -98, -178]) {
          placeCornerHydrantAndSign(ix, iz, 1, 1, 8.8);
        }
      }
      placeSandbagBunker(-24, -26, 0.35);
      placeSandbagBunker(24, -26, -0.35);
      placeSandbagBunker(0, -44, 0);
      placeBarricade(-34, 24, 0);
      placeBarricade(34, 24, 0);
      placeFallenTree(-42, 34, 0.4, 0.95);
      placeFallenTree(42, 34, -0.4, 0.95);
      for (const lz of [96, 136, 176, 206, -96, -136, -176, -206]) {
        placeStreetlight(-14.2, lz, Math.PI / 2);
        placeStreetlight(14.2, lz, -Math.PI / 2);
      }
      for (const pz of [-42, -12, 18, 48]) {
        placeStreetlight(-26, pz, Math.PI / 2);
        placeStreetlight(26, pz, -Math.PI / 2);
      }
      for (const [bx, bz] of [[-8, 54], [8, 54], [-28, -22], [28, -22], [-14, -166], [14, -166]]) {
        placeBurnBarrel(bx, bz);
      }
      for (const [tx, tz] of [[-36, 56], [36, 56], [-36, -36], [36, -36], [-178, 56], [178, 56], [-178, -120], [178, -120]]) {
        placeDeadTree(tx, tz, 1.0 + rng() * 0.25);
      }
      for (let i = 0; i < 30; i++) {
        const rx = (rng() - 0.5) * 430;
        const rz = (rng() - 0.5) * 430;
        if (isSpaceFree(rx, rz, 4.0)) placeRubble(rx, rz, 0.95 + rng() * 0.4, false);
      }

      // 3 Terminals & 3 Vaults matching ch3_opt_vault ("Unlock Old University Reliquary Vault")!
      const [tuX, tuZ] = localToWorld(124, -58, Math.PI / 2, 5.0, 2.5);
      placeTerminal('term_ch3_uni', 'Old University Archive Terminal', tuX, tuZ, Math.PI / 2, {
        unlocksVaultId: 'vault_ch3_uni',
        hackDuration: 4.0,
      });
      placeTerminal('term_ch3_nave', 'Cathedral Acoustic Relay Console', 0, -24, 0, {
        unlocksVaultId: 'vault_ch3_reliquary',
        hackDuration: 4.0,
      });
      const [thX, thZ] = localToWorld(122, 36, Math.PI / 2, -4.2, 2.4);
      placeTerminal('term_ch3_hosp', 'St. Agnes Ward 3B Telemetry Console', thX, thZ, Math.PI / 2, {
        unlocksVaultId: 'vault_ch3_bastion',
        hackDuration: 3.8,
      });

      const [vuX, vuZ] = localToWorld(124, -138, Math.PI / 2, -5.0, 2.5);
      placeVault(
        'vault_ch3_uni',
        'Old University Reliquary Vault',
        vuX,
        vuZ,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch3_uni', requiresKeycard: false, breachDuration: 4.6, rotY: Math.PI / 2 }
      );
      placeVault(
        'vault_ch3_reliquary',
        'Cathedral Crypt Reliquary',
        0,
        -34,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'suture_kit', qty: 2 },
          { itemId: 'armor_plate', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch3_nave', requiresKeycard: true, breachDuration: 4.8 }
      );
      const [vbX, vbZ] = localToWorld(44, -210, 0, -5.0, -2.5);
      placeVault(
        'vault_ch3_bastion',
        'North Canyon Garrison Vault',
        vbX,
        vbZ,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'copper_coil', qty: 2 },
        ],
        { linkedTerminalId: 'term_ch3_hosp', requiresKeycard: true, breachDuration: 4.8 }
      );

      // 2 Signal Black-Box Logs matching storyLogs.ts hints!
      placeStoryLogNode('log_07', 'St. Agnes Ward 3B Recorder [log_07]', 146, 76);
      placeStoryLogNode('log_08', 'Medic Lin Nave Black-Box [log_08]', -10, 12);

      // 4 Extraction Points (Exact #87 Catacomb East Conduit at (176, -178) + 3 Conduits/Hatches)
      placeExtract('ext_cat_east', 'Catacomb East Conduit', 176, -190, 0, false, true);
      placeExtract('ext_cat_nw', 'West Tenement Metro Shaft', -176, -190, 0, true, true);
      placeExtract('ext_cat_west', 'Bell-Tower Market Tunnel', -222, -14, Math.PI / 2, true, true);
      placeExtract('ext_cat_north', 'Skyscraper Canyon Hatch', 0, -224, 0, false, true);

      // 8 Distress Cache Spots
      addDistressSpot(-160, 114, 'ch3_market_quarter');
      addDistressSpot(160, 114, 'ch3_cloister_med');
      addDistressSpot(-84, -14, 'ch3_cathedral');
      addDistressSpot(84, -14, 'ch3_cathedral');
      addDistressSpot(-160, -98, 'ch3_tenements');
      addDistressSpot(160, -98, 'ch3_university');
      addDistressSpot(-84, -178, 'ch3_north_bastion');
      addDistressSpot(84, -178, 'ch3_catacomb_exit');

      // Spawns: 2 Harvesters / 6 Stalkers / 5 Ash-Runners / 7 Iron Choir
      harvesterSpawns.push(
        [
          new THREE.Vector3(-84, getHeightAt(-84, -14), -14),
          new THREE.Vector3(-84, getHeightAt(-84, 74), 74),
          new THREE.Vector3(-160, getHeightAt(-160, 74), 74),
          new THREE.Vector3(-160, getHeightAt(-160, -98), -98),
        ],
        [
          new THREE.Vector3(84, getHeightAt(84, -98), -98),
          new THREE.Vector3(84, getHeightAt(84, 74), 74),
          new THREE.Vector3(160, getHeightAt(160, 74), 74),
          new THREE.Vector3(160, getHeightAt(160, -98), -98),
        ]
      );
      stalkerSpawns.push(
        new THREE.Vector3(-160, getHeightAt(-160, 74), 74),
        new THREE.Vector3(160, getHeightAt(160, 74), 74),
        new THREE.Vector3(-160, getHeightAt(-160, -98), -98),
        new THREE.Vector3(160, getHeightAt(160, -14), -14),
        new THREE.Vector3(0, getHeightAt(0, -138), -138),
        new THREE.Vector3(-84, getHeightAt(-84, -178), -178)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-84, getHeightAt(-84, 156), 156), faction: 'ash_runner' },
        { pos: new THREE.Vector3(84, getHeightAt(84, 156), 156), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-160, getHeightAt(-160, 156), 156), faction: 'ash_runner' },
        { pos: new THREE.Vector3(160, getHeightAt(160, 156), 156), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-160, getHeightAt(-160, -14), -14), faction: 'ash_runner' },
        { pos: new THREE.Vector3(84, getHeightAt(84, -14), -14), faction: 'iron_choir' },
        { pos: new THREE.Vector3(160, getHeightAt(160, -98), -98), faction: 'iron_choir' },
        { pos: new THREE.Vector3(0, getHeightAt(0, -78), -78), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-84, getHeightAt(-84, -98), -98), faction: 'iron_choir' },
        { pos: new THREE.Vector3(84, getHeightAt(84, -178), -178), faction: 'iron_choir' },
        { pos: new THREE.Vector3(160, getHeightAt(160, -178), -178), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-160, getHeightAt(-160, -178), -178), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(-84, getHeightAt(-84, 74), 74),
        new THREE.Vector3(84, getHeightAt(84, 74), 74),
        new THREE.Vector3(0, getHeightAt(0, -98), -98)
      );

      // 24-Node Connected Downtown Avenue & Cathedral Ring Patrol Graph
      const cxs = [-160, -84, 0, 84, 160];
      const czs = [156, 74, -14, -98, -178];
      const catDist = (ix: number, iz: number): string => {
        if (iz === 0) return ix === 2 ? 'ch3_evac_blvd' : ix < 2 ? 'ch3_market_quarter' : 'ch3_cloister_med';
        if (iz === 1) return ix === 2 ? 'ch3_cathedral' : ix < 2 ? 'ch3_market_quarter' : 'ch3_cloister_med';
        if (iz === 2) return ix === 2 ? 'ch3_cathedral' : ix < 2 ? 'ch3_tenements' : 'ch3_university';
        if (iz === 3) return ix === 2 ? 'ch3_north_bastion' : ix < 2 ? 'ch3_tenements' : 'ch3_university';
        return ix === 2 ? 'ch3_north_bastion' : ix < 2 ? 'ch3_tenements' : 'ch3_catacomb_exit';
      };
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
      // CHAPTER IV FINALE (520m, half=260m) — GROUND ZERO: THE CRADLE
      // Exact #87 POIs: ch4_south_ridge(0,210), ch4_ashen_heights(-172,120),
      //   ch4_east_outskirts(172,116), ch4_cradle_core(0,0),
      //   ch4_fob_vanguard(-170,-112), ch4_relay_ridge(170,-112),
      //   ch4_north_wall(0,-202), ch4_lift_extract(202,-8)
      // =======================================================================
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 224), 224);
      reserveZone(0, 224, 9.5);
      objectivePos = new THREE.Vector3(0, getHeightAt(0, -22), -22);

      // 4 Paved 3D Asphalt Radial Avenues Descending into Crater + Inner Ring (±104m) + Outer Ring (±180m)
      roadNet.addNS(0, 28, 234, 18, 'highway', true, 2.6);
      roadNet.addNS(0, -234, -28, 18, 'highway', true, 2.6);
      roadNet.addEW(0, -234, -28, 18, 'highway', true, 2.6);
      roadNet.addEW(0, 28, 234, 18, 'highway', true, 2.6);
      roadNet.addNS(-104, -224, 224, 16, 'highway', true, 2.4);
      roadNet.addNS(104, -224, 224, 16, 'highway', true, 2.4);
      roadNet.addEW(104, -224, 224, 16, 'highway', true, 2.4);
      roadNet.addEW(-104, -224, 224, 16, 'highway', true, 2.4);
      roadNet.addNS(-180, -220, 220, 15, 'street', true, 2.2);
      roadNet.addNS(180, -220, 220, 15, 'street', true, 2.2);
      roadNet.addEW(188, -220, 220, 15, 'street', true, 2.2);
      roadNet.addEW(-188, -220, 220, 15, 'street', true, 2.2);
      waterZones.push({ x: 0, z: 0, w: 84, d: 84, radius: 42 });

      placeRoadSignGantry(0, 156, 0);
      placeRoadSignGantry(0, -156, 0);
      placeRoadSignGantry(-142, 0, Math.PI / 2);
      placeRoadSignGantry(142, 0, Math.PI / 2);

      // --- DEEP -8m TECTONIC BREACH CRATER CORE (Grounded Magma Fissure Veins + Erupted Basalt Monoliths!) ---
      const crustCol: [number, number, number] = [0.16, 0.04, 0.01];
      const magmaCol: [number, number, number] = [1.0, 0.36, 0.08];
      for (let f = 0; f < 8; f++) {
        const ang0 = (f / 8) * Math.PI * 2 + 0.18;
        const angMid = ang0 + (f % 2 === 0 ? 0.14 : -0.14);
        const ang1 = ang0 + (f % 2 === 0 ? -0.08 : 0.12);
        const r0 = 4.2;
        const rMid = 13.5 + (f % 3) * 2.2;
        const r1 = 23.0 + (f % 2) * 3.5;
        const x0 = Math.cos(ang0) * r0;
        const z0 = Math.sin(ang0) * r0;
        const xm = Math.cos(angMid) * rMid;
        const zm = Math.sin(angMid) * rMid;
        const x1 = Math.cos(ang1) * r1;
        const z1 = Math.sin(ang1) * r1;
        fissureBuilder.addTerrainStrip(x0, z0, xm, zm, 1.35, 0, 1, 0.25, 0.045, getHeightAt, 5, undefined, [
          crustCol,
          magmaCol,
        ]);
        fissureBuilder.addTerrainStrip(xm, zm, x1, z1, 0.85, 0, 1, 0.25, 0.045, getHeightAt, 5, undefined, [
          crustCol,
          magmaCol,
        ]);
      }

      // Erupted Tilted Obsidian Monolith Ribs emerging from the Crater Bedrock (0 extra draw calls — merges into pbr_carapace!)
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2 + 0.22;
        const rad = 16 + (i % 3) * 8.5;
        const sx = Math.cos(ang) * rad;
        const sz = Math.sin(ang) * rad;
        // Skip the 4 radial ramp avenues (|x|<10 or |z|<10) so crater approaches stay 100% clear!
        if (Math.abs(sx) < 11 || Math.abs(sz) < 11) continue;
        const sy = getHeightAt(sx, sz);
        const tiltOut = 0.28 + (i % 3) * 0.08;
        batcher.add(
          'alien_spire',
          sx,
          sy - 2.2,
          sz,
          ang,
          [0.28, 0.34 + (i % 3) * 0.08, 0.28],
          undefined,
          Math.sin(ang) * tiltOut,
          -Math.cos(ang) * tiltOut
        );
        placeRubble(sx, sz, 1.15, true);
      }

      placeSpire(0, 0, 1.45);
      placeSpire(-32, -24, 0.92);
      placeSpire(32, 24, 0.92);
      fireSites.push({ pos: new THREE.Vector3(0, getHeightAt(0, 0) + 1.2, 0), scale: 2.3, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(-15, getHeightAt(-15, -15) + 0.5, -15), scale: 1.45, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(15, getHeightAt(15, 15) + 0.5, 15), scale: 1.45, kind: 'crater' });

      // Primary Objective: Breach Dampener Telemetry Case in the -8m Tectonic Breach Crater!
      placeContainer(
        'damp_node',
        'Breach Dampener Telemetry Case',
        -6,
        -22,
        'drop_team_case',
        [
          { itemId: 'dampener_unit', qty: 1 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective' }
      );

      // Overhead Powerlines along Northeast Command & Relay Ridge + East Transit Hub
      placeUtilityPoleChain([
        [116, -210], [116, -172], [116, -134], [116, -96], [116, -58], [116, -20], [116, 18], [116, 56], [116, 94], [116, 132],
      ]);
      placeUtilityPoleChain([
        [-116, -210], [-116, -172], [-116, -134], [-116, -96], [-116, -58], [-116, 58], [-116, 96], [-116, 134],
      ]);

      // --- 0. INNER CRATER-RIM RING BLOCKS (r = 78..96m — 10 Enterables + Ruined Shells, Eliminates 100m Barren Ring!) ---
      placeWarehouseEnterable(-88, -30, Math.PI / 2, 'West Rim Forward Bunker', 'armory');
      placeInteriorContainer(-88, -30, Math.PI / 2, -5.2, -3.0, 'ch4_rim_w', 'West Rim Rail Case', 'drop_team_case');
      placeWarehouseEnterable(88, -30, -Math.PI / 2, 'East Rim Forward Bunker', 'armory');
      placeInteriorContainer(88, -30, -Math.PI / 2, 5.2, -3.0, 'ch4_rim_e', 'East Rim Armory Locker', 'police_locker');
      placeFemaTriageTent(-76, 44, Math.PI / 2, 'SW Rim Triage Shelter', 'med');
      placeInteriorContainer(-76, 44, Math.PI / 2, 0.95, -1.0, 'ch4_rim_t1', 'Rim Triage Med Cabinet', 'medicine_cabinet');
      placeFemaTriageTent(76, 44, -Math.PI / 2, 'SE Rim Triage Shelter', 'med');
      placeInteriorContainer(76, 44, -Math.PI / 2, -0.95, 1.0, 'ch4_rim_t2', 'Rim Evac Duffel', 'civilian_duffel');
      placeBodegaDiner(-52, 82, 0, 'Shattered Civic Cafe W', 'salvage', 0x7a3b48);
      placeInteriorContainer(-52, 82, 0, -3.2, -2.8, 'ch4_rim_b1', 'Civic Cafe Rations', 'pantry_rations');
      placeBodegaDiner(52, 82, 0, 'Shattered Metro Deli E', 'salvage', 0x34597a);
      placeInteriorContainer(52, 82, 0, -3.2, -2.8, 'ch4_rim_b2', 'Metro Deli Pantry', 'pantry_rations');
      placeStorefrontEnterable(-52, -82, Math.PI, 'North Rim Bank Branch', 'salvage');
      placeInteriorContainer(-52, -82, Math.PI, -4.6, -2.4, 'ch4_rim_s1', 'Bank Branch Security Locker', 'police_locker');
      placeStorefrontEnterable(52, -82, Math.PI, 'North Rim Telecom Shop', 'alien');
      placeInteriorContainer(52, -82, Math.PI, -4.6, -2.4, 'ch4_rim_s2', 'Telecom Coil Workbench', 'workbench_toolbox');
      placeGarage(-78, 76, 0, 'West Rim Recovery Bay', 'salvage');
      placeGarage(78, 76, 0, 'East Rim Recovery Bay', 'salvage');
      placeRuinedBuilding(-64, -56, 0.2, 1.0);
      placeRuinedBuilding(64, -56, -0.2, 1.0);
      placeOverpassSegment(-42, 54, 0.35, false);
      placeOverpassSegment(42, 54, -0.35, false);
      placeGantryCrane(0, -82, 0);

      // --- 1. CIVIC CENTER RUINED OVERLOOK (South, 4 Enterables) ---
      placeStorefrontEnterable(-46, 214, Math.PI / 2, 'Civic Center Records Annex', 'salvage');
      placeInteriorContainer(-46, 214, Math.PI / 2, -4.6, -2.4, 'ch4_civ_1', 'Civic Records Duffel', 'civilian_duffel');
      placeStorefrontEnterable(46, 214, -Math.PI / 2, 'Civic Center Security Wing', 'armory');
      placeInteriorContainer(46, 214, -Math.PI / 2, -4.6, -2.4, 'ch4_civ_2', 'Civic Guard Locker', 'police_locker');
      placeBodegaDiner(-46, 152, Math.PI / 2, 'Plaza Corner Bistro', 'salvage', 0xb84336);
      placeInteriorContainer(-46, 152, Math.PI / 2, -3.2, -2.8, 'ch4_civ_3', 'Bistro Kitchen Shelf', 'pantry_rations');
      placeFemaTriageTent(46, 152, -Math.PI / 2, 'Civic Evac Triage Post', 'med');
      placeInteriorContainer(46, 152, -Math.PI / 2, 0.95, -1.0, 'ch4_civ_4', 'Civic Triage Cabinet', 'medicine_cabinet');

      // --- 2. WEST FINANCIAL ROW RUINS (SW, 8 Enterables — Downtown Financial Arcades, Clinics & Field Hospital!) ---
      placeStorefrontEnterable(-142, 152, -Math.PI / 2, 'First Reserve Bank Arcade', 'salvage');
      placeInteriorContainer(-142, 152, -Math.PI / 2, -4.6, -2.4, 'ch4_fin_1', 'Bank Vault Keycard Duffel', 'civilian_duffel', [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'chem_cell', qty: 1 },
      ]);
      placeStorefrontEnterable(-216, 152, Math.PI / 2, 'Exchange Brokerage Hall', 'salvage');
      placeInteriorContainer(-216, 152, Math.PI / 2, -4.6, -2.4, 'ch4_fin_2', 'Brokerage Emergency Pantry', 'pantry_rations');
      placeClinic(-142, 62, -Math.PI / 2, 'Financial District Trauma Center', 'med');
      placeInteriorContainer(-142, 62, -Math.PI / 2, -4.4, -2.2, 'ch4_fin_3', 'Trauma Center Med Cabinet A', 'medicine_cabinet');
      placeInteriorContainer(-142, 62, -Math.PI / 2, 4.4, -2.2, 'ch4_fin_4', 'Trauma Center Med Cabinet B', 'medicine_cabinet');
      placeFemaTriageTent(-214, 118, Math.PI / 2, 'FEMA Field Hospital Tent 1', 'med');
      placeInteriorContainer(-214, 118, Math.PI / 2, 0.95, -1.0, 'ch4_fin_5', 'Field Hospital Cabinet', 'medicine_cabinet');
      placeFemaTriageTent(-214, 86, Math.PI / 2, 'FEMA Field Hospital Tent 2', 'med');
      placeBodegaDiner(-142, 222, Math.PI, 'Wall St. Corner Pharmacy & Deli', 'med', 0x2e6448);
      placeInteriorContainer(-142, 222, Math.PI, -3.2, -2.8, 'ch4_fin_6', 'Deli Rations Rack', 'pantry_rations');
      placeMotelStrip(-216, 222, Math.PI, 'Executive Suites Hotel Annex', 'salvage');
      placeInteriorContainer(-216, 222, Math.PI, -1.45, -2.95, 'ch4_fin_7', 'Suite Bath Cabinet', 'medicine_cabinet');
      placeGarage(-218, 42, Math.PI / 2, 'Armored Courier Garage', 'armory');
      placeInteriorContainer(-218, 42, Math.PI / 2, -2.4, -2.5, 'ch4_fin_8', 'Courier Fleet Workbench', 'workbench_toolbox');

      // --- 3. EAST REFINERY & TRANSIT HUB (SE, 8 Enterables) ---
      placeGasStation(142, 152, Math.PI, 'Municipal Transit Fuel Hub', 'salvage');
      placeInteriorContainer(142, 152, Math.PI, 0.4, -5.1, 'ch4_ref_1', 'Transit Hub Kiosk Pantry', 'pantry_rations');
      placeWarehouseEnterable(216, 146, -Math.PI / 2, 'East Refinery Storage Hall A', 'salvage');
      placeInteriorContainer(216, 146, -Math.PI / 2, 5.2, 2.5, 'ch4_ref_2', 'Refinery Pipe Workbench', 'workbench_toolbox');
      placeWarehouseEnterable(148, 56, 0, 'Municipal Bus Maintenance Depot', 'salvage');
      placeInteriorContainer(148, 56, 0, -5.2, 2.5, 'ch4_ref_3', 'Transit Depot Coil Bench', 'workbench_toolbox', [
        { itemId: 'copper_coil', qty: 2 },
        { itemId: 'scrap_alloy', qty: 2 },
      ]);
      placeGarage(216, 82, -Math.PI / 2, 'Refinery Pump Bay 1', 'armory');
      placeInteriorContainer(216, 82, -Math.PI / 2, -2.4, -2.5, 'ch4_ref_4', 'Pump Bay Tool Chest', 'workbench_toolbox');
      placeGarage(216, 36, -Math.PI / 2, 'Cargo Lift Generator Bay', 'armory');
      placeInteriorContainer(216, 36, -Math.PI / 2, -2.4, -2.5, 'ch4_ref_5', 'Generator Bay Workbench', 'workbench_toolbox');
      placeBodegaDiner(142, 222, Math.PI, 'Transit Terminal Diner', 'salvage', 0x9e6b2e);
      placeInteriorContainer(142, 222, Math.PI, -3.2, -2.8, 'ch4_ref_6', 'Terminal Diner Pantry', 'pantry_rations');
      placeMotelStrip(216, 222, Math.PI, 'Refinery Shift Quarters', 'salvage');
      placeInteriorContainer(216, 222, Math.PI, 4.3, -0.6, 'ch4_ref_7', 'Shift Worker Duffel', 'civilian_duffel');
      placeStorefrontEnterable(62, 152, -Math.PI / 2, 'Transit Dispatch Post', 'salvage');

      // --- 4. FOB VANGUARD MILITARY COMPOUND (NW, 6 Enterables) ---
      placeWarehouseEnterable(-146, -64, 0, 'FOB Vanguard Command Hall', 'armory');
      placeInteriorContainer(-146, -64, 0, 5.2, -2.5, 'ch4_fob_1', 'Vanguard Command Drop Case', 'drop_team_case');
      placeWarehouseEnterable(-146, -144, Math.PI, 'FOB Vanguard Heavy Armory', 'armory');
      placeInteriorContainer(-146, -144, Math.PI, 5.2, 2.5, 'ch4_fob_2', 'FOB Ordinance Locker A', 'police_locker');
      placeInteriorContainer(-146, -144, Math.PI, -5.2, 2.5, 'ch4_fob_3', 'FOB Ordinance Locker B', 'police_locker');
      placeClinic(-218, -104, Math.PI / 2, 'FOB Combat Surgical Unit', 'med');
      placeInteriorContainer(-218, -104, Math.PI / 2, -4.4, -2.2, 'ch4_fob_4', 'Combat Surgical Cabinet', 'medicine_cabinet');
      placeFemaTriageTent(-146, -216, 0, 'FOB Med-Evac Triage Tent', 'med');
      placeInteriorContainer(-146, -216, 0, 0.95, -1.0, 'ch4_fob_5', 'Med-Evac Duffel', 'civilian_duffel');
      placeGarage(-218, -56, Math.PI / 2, 'FOB Armored Motor Pool', 'armory');
      placeInteriorContainer(-218, -56, Math.PI / 2, -2.4, -2.5, 'ch4_fob_6', 'Motor Pool Workbench', 'workbench_toolbox');
      placeGarage(-218, -152, Math.PI / 2, 'FOB Countermeasure Fab Bay', 'armory');
      placeInteriorContainer(-218, -152, Math.PI / 2, -2.4, -2.5, 'ch4_fob_7', 'EMP Fabrication Bench', 'workbench_toolbox', [
        { itemId: 'copper_coil', qty: 2 },
        { itemId: 'chem_cell', qty: 2 },
      ]);
      placeCheckpointBooth(-116, -76, -Math.PI / 2);

      // --- 5. NORTHEAST COMMAND & RELAY RIDGE + NORTH QUARANTINE WALL (6 Enterables -> Total = 42 Enterables!) ---
      placeWarehouseEnterable(146, -64, 0, 'Relay Ridge Power Substation', 'alien');
      placeInteriorContainer(146, -64, 0, -5.2, -2.5, 'ch4_rel_1', 'Relay Harmonic Drop Case', 'drop_team_case');
      placeWarehouseEnterable(146, -144, Math.PI, 'Northeast Command Bunker', 'alien');
      placeInteriorContainer(146, -144, Math.PI, -5.2, 2.5, 'ch4_rel_2', 'Command Armory Locker', 'police_locker');
      placeStorefrontEnterable(218, -72, -Math.PI / 2, 'Deep-Seismic Telemetry Lab', 'alien');
      placeInteriorContainer(218, -72, -Math.PI / 2, -4.6, -2.4, 'ch4_rel_3', 'Seismic Lab Workbench', 'workbench_toolbox');
      placeGarage(218, -144, -Math.PI / 2, 'Relay Ridge Generator Bay', 'salvage');
      placeInteriorContainer(218, -144, -Math.PI / 2, -2.4, -2.5, 'ch4_rel_4', 'Generator Tool Chest', 'workbench_toolbox');

      placeStorefrontEnterable(-46, -218, 0, 'North Quarantine Gatehouse W', 'armory');
      placeInteriorContainer(-46, -218, 0, -4.6, -2.4, 'ch4_nq_1', 'Quarantine Police Locker W', 'police_locker');
      placeStorefrontEnterable(46, -218, 0, 'North Quarantine Gatehouse E', 'armory');
      placeInteriorContainer(46, -218, 0, -4.6, -2.4, 'ch4_nq_2', 'Quarantine Drop-Team Case E', 'drop_team_case');
      placeCheckpointBooth(-12, -198, 0);
      placeCheckpointBooth(12, -198, 0);

      // Framing Ground Zero Shattered High-Rise Shells
      for (const [ax, az, ar, sy] of [
        [-238, 198, Math.PI / 2, 1.05], [238, 198, -Math.PI / 2, 1.08],
        [-238, -206, Math.PI / 2, 1.12], [238, -206, -Math.PI / 2, 1.06],
        [-96, 238, Math.PI, 1.0], [96, 238, Math.PI, 1.02],
        [-96, -238, 0, 1.05], [96, -238, 0, 1.04],
      ] as [number, number, number, number][]) {
        placeApartmentShell(ax, az, ar, sy);
      }

      // Bus Shelters, Military Pickups, Ambulances, Vans & Crater Ramp Caches (Total = 52 Containers!)
      placeBusStopShelter(-116, 132, Math.PI / 2);
      placeBusStopShelter(116, 132, -Math.PI / 2);
      placeBusStopShelter(116, -42, -Math.PI / 2);
      placeContainer('ch4_cr_case1', 'South Crater Rim Vanguard Case', -14, 48, 'drop_team_case');
      placeContainer('ch4_cr_case2', 'East Crater Ramp Supply Case', 48, -14, 'drop_team_case');

      placePickupTruck(-128, -92, 0.1, { trunkId: 'ch4_trk_1', trunkName: 'FOB Vanguard Utility Pickup' });
      placeDeliveryVan(-164, 92, -0.08, { isAmbulance: true, trunkId: 'ch4_trk_2', trunkName: 'Financial Row Ambulance' });
      placePickupTruck(164, 92, 0.12, { trunkId: 'ch4_trk_3', trunkName: 'Refinery Maint. Pickup' });
      placeDeliveryVan(128, -92, -0.1, { trunkId: 'ch4_trk_4', trunkName: 'Relay Command Step-Van' });
      placePickupTruck(14, -172, 0.2, { burning: true, trunkId: 'ch4_trk_5', trunkName: 'Quarantine Convoy Pickup' });
      placeCar(-14, 172, -0.18, false, { id: 'ch4_trk_6', name: 'Civic Overlook Cruiser Trunk' });
      placeBus(-16, 196, 0.2, true);
      placeBus(164, 124, 0.12, false);

      for (const ix of [-104, 104]) {
        for (const iz of [-188, -104, 104, 188]) {
          placeCornerHydrantAndSign(ix, iz, 1, 1, 8.8);
        }
      }
      placeSandbagBunker(-14, 204, 0);
      placeSandbagBunker(14, 204, 0);
      placeSandbagBunker(-132, -48, 0);
      placeSandbagBunker(132, -48, 0);
      placeSandbagBunker(-68, 18, Math.PI / 2);
      placeSandbagBunker(68, 18, -Math.PI / 2);
      placeFallenTree(-86, 128, 0.35, 1.0);
      placeFallenTree(86, 128, -0.35, 1.0);
      for (const [bx, bz] of [[-12, 208], [12, 208], [-72, -20], [72, -20], [-130, -54], [130, -54], [0, -198]]) {
        placeBurnBarrel(bx, bz);
      }
      for (const lz of [-204, -148, -68, 68, 148, 204]) {
        placeStreetlight(-11.5, lz, Math.PI / 2);
        placeStreetlight(11.5, lz, -Math.PI / 2);
      }
      for (const [tx, tz] of [[-164, 186], [164, 186], [-196, -186], [196, -186], [-72, -186], [72, -186]]) {
        placeDeadTree(tx, tz, 0.95 + rng() * 0.25);
      }
      for (let i = 0; i < 34; i++) {
        const rx = (rng() - 0.5) * 450;
        const rz = (rng() - 0.5) * 450;
        if (isSpaceFree(rx, rz, 4.2)) placeRubble(rx, rz, 1.0 + rng() * 0.45, false);
      }

      // 3 Terminals & 3 Vaults matching ch4_opt_terminals (FOB Vanguard & Relay Ridge) & ch4_opt_vault (FOB Vanguard)!
      const [taX, taZ] = localToWorld(-146, -64, 0, -5.0, -2.5);
      placeTerminal('term_ch4_alpha', 'FOB Vanguard Terminal Alpha', taX, taZ, 0, {
        unlocksVaultId: 'vault_ch4_fob',
        hackDuration: 4.0,
      });
      const [tb2X, tb2Z] = localToWorld(146, -64, 0, 5.0, -2.5);
      placeTerminal('term_ch4_beta', 'Relay Ridge Terminal Beta', tb2X, tb2Z, 0, {
        unlocksVaultId: 'vault_ch4_relay',
        hackDuration: 4.0,
      });
      const [trX, trZ] = localToWorld(-88, -30, Math.PI / 2, 5.0, 2.5);
      placeTerminal('term_ch4_rim', 'Crater Rim Dampener Uplink', trX, trZ, Math.PI / 2, {
        unlocksVaultId: 'vault_ch4_gate',
        hackDuration: 4.0,
      });

      const [vf3X, vf3Z] = localToWorld(-146, -144, Math.PI, 0.0, -2.5);
      placeVault(
        'vault_ch4_fob',
        'FOB Vanguard Armory Vault',
        vf3X,
        vf3Z,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'suture_kit', qty: 2 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch4_alpha', requiresKeycard: false, breachDuration: 4.5, rotY: Math.PI }
      );
      const [vrX, vrZ] = localToWorld(146, -144, Math.PI, 5.0, -2.5);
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
        'North Quarantine Wall Armory',
        0,
        -208,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'suture_kit', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch4_rim', requiresKeycard: true, breachDuration: 4.8 }
      );

      // 2 Signal Black-Box Logs matching storyLogs.ts hints!
      placeStoryLogNode('log_09', 'Deep-Seismic Crater Black-Box [log_09]', 10, -20);
      const [l10x, l10z] = localToWorld(-146, -64, 0, 0.0, 2.5);
      placeStoryLogNode('log_10', 'Station 14 Final Dispatch Beacon [log_10]', l10x, l10z);

      // 4 Extraction Points (Exact #87 East Perimeter Cargo Lift at (202, -8) + 3 Perimeter Exits)
      placeExtract('ext_cradle_east', 'East Perimeter Cargo Lift', 202, -8, -Math.PI / 2, false, true);
      placeExtract('ext_cradle_north', 'North Quarantine Bore', 0, -234, 0, false, true);
      placeExtract('ext_cradle_sw', 'West Financial Metro Shaft', -224, 0, Math.PI / 2, true, true);
      placeExtract('ext_cradle_ne', 'Relay Ridge Escape Conduit', 216, -214, 0, true, true);

      // 10 Distress Cache Spots across all 8 districts
      addDistressSpot(-180, 120, 'ch4_ashen_heights');
      addDistressSpot(-104, 68, 'ch4_ashen_heights');
      addDistressSpot(180, 120, 'ch4_east_outskirts');
      addDistressSpot(104, 68, 'ch4_east_outskirts');
      addDistressSpot(-44, 0, 'ch4_cradle_core');
      addDistressSpot(44, 0, 'ch4_cradle_core');
      addDistressSpot(-180, -104, 'ch4_fob_vanguard');
      addDistressSpot(180, -104, 'ch4_relay_ridge');
      addDistressSpot(-56, -188, 'ch4_north_wall');
      addDistressSpot(152, 0, 'ch4_lift_extract');

      // Spawns: 2 Harvesters (Sovereign-01 Crater Circuit + Outer Ring Escort!) / 6S / 4AR / 8IC
      harvesterSpawns.push(
        [
          new THREE.Vector3(0, getHeightAt(0, -54), -54),
          new THREE.Vector3(54, getHeightAt(54, 0), 0),
          new THREE.Vector3(0, getHeightAt(0, 54), 54),
          new THREE.Vector3(-54, getHeightAt(-54, 0), 0),
        ],
        [
          new THREE.Vector3(-104, getHeightAt(-104, 0), 0),
          new THREE.Vector3(-104, getHeightAt(-104, -104), -104),
          new THREE.Vector3(104, getHeightAt(104, -104), -104),
          new THREE.Vector3(104, getHeightAt(104, 104), 104),
          new THREE.Vector3(-104, getHeightAt(-104, 104), 104),
        ]
      );
      stalkerSpawns.push(
        new THREE.Vector3(-180, getHeightAt(-180, 104), 104),
        new THREE.Vector3(180, getHeightAt(180, 104), 104),
        new THREE.Vector3(-104, getHeightAt(-104, -104), -104),
        new THREE.Vector3(104, getHeightAt(104, -104), -104),
        new THREE.Vector3(104, getHeightAt(104, 0), 0),
        new THREE.Vector3(0, getHeightAt(0, -188), -188)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-180, getHeightAt(-180, 0), 0), faction: 'ash_runner' },
        { pos: new THREE.Vector3(180, getHeightAt(180, 0), 0), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-104, getHeightAt(-104, 104), 104), faction: 'ash_runner' },
        { pos: new THREE.Vector3(104, getHeightAt(104, 104), 104), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-180, getHeightAt(-180, -104), -104), faction: 'iron_choir' },
        { pos: new THREE.Vector3(180, getHeightAt(180, -104), -104), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-52, getHeightAt(-52, -104), -104), faction: 'iron_choir' },
        { pos: new THREE.Vector3(52, getHeightAt(52, -104), -104), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-104, getHeightAt(-104, 52), 52), faction: 'iron_choir' },
        { pos: new THREE.Vector3(104, getHeightAt(104, 52), 52), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-64, getHeightAt(-64, -188), -188), faction: 'iron_choir' },
        { pos: new THREE.Vector3(64, getHeightAt(64, -188), -188), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(0, getHeightAt(0, 104), 104),
        new THREE.Vector3(-104, getHeightAt(-104, 0), 0),
        new THREE.Vector3(104, getHeightAt(104, -104), -104)
      );

      // 24-Node Connected Crater Rim + Inner Ring (±104m) + Outer Boulevard (±180m) Patrol Graph
      patrolNodesSpec = [
        { id: 'ch4_in_s', x: 0, z: 54, isIntersection: true, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_sw', x: -38, z: 38, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_w', x: -54, z: 0, isIntersection: true, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_nw', x: -38, z: -38, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_n', x: 0, z: -54, isPlaza: true, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_ne', x: 38, z: -38, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_e', x: 54, z: 0, isIntersection: true, districtId: 'ch4_cradle_core' },
        { id: 'ch4_in_se', x: 38, z: 38, districtId: 'ch4_cradle_core' },
        { id: 'ch4_mid_s', x: 0, z: 104, isPlaza: true, districtId: 'ch4_south_ridge' },
        { id: 'ch4_mid_sw', x: -104, z: 104, isIntersection: true, districtId: 'ch4_ashen_heights' },
        { id: 'ch4_mid_w', x: -104, z: 0, isIntersection: true, districtId: 'ch4_ashen_heights' },
        { id: 'ch4_mid_nw', x: -104, z: -104, isIntersection: true, districtId: 'ch4_fob_vanguard' },
        { id: 'ch4_mid_n', x: 0, z: -104, isPlaza: true, districtId: 'ch4_north_wall' },
        { id: 'ch4_mid_ne', x: 104, z: -104, isIntersection: true, districtId: 'ch4_relay_ridge' },
        { id: 'ch4_mid_e', x: 104, z: 0, isIntersection: true, districtId: 'ch4_lift_extract' },
        { id: 'ch4_mid_se', x: 104, z: 104, isIntersection: true, districtId: 'ch4_east_outskirts' },
        { id: 'ch4_out_sw1', x: -180, z: 104, isPlaza: true, districtId: 'ch4_ashen_heights' },
        { id: 'ch4_out_sw2', x: -180, z: 0, districtId: 'ch4_ashen_heights' },
        { id: 'ch4_out_nw1', x: -180, z: -104, isPlaza: true, districtId: 'ch4_fob_vanguard' },
        { id: 'ch4_out_nw2', x: -104, z: -188, districtId: 'ch4_fob_vanguard' },
        { id: 'ch4_out_n', x: 0, z: -188, isIntersection: true, districtId: 'ch4_north_wall' },
        { id: 'ch4_out_ne1', x: 180, z: -104, isPlaza: true, districtId: 'ch4_relay_ridge' },
        { id: 'ch4_out_e', x: 180, z: 0, isIntersection: true, districtId: 'ch4_lift_extract' },
        { id: 'ch4_out_se1', x: 180, z: 104, isPlaza: true, districtId: 'ch4_east_outskirts' },
      ];
      patrolEdges = [
        ['ch4_in_s', 'ch4_in_sw'], ['ch4_in_sw', 'ch4_in_w'], ['ch4_in_w', 'ch4_in_nw'],
        ['ch4_in_nw', 'ch4_in_n'], ['ch4_in_n', 'ch4_in_ne'], ['ch4_in_ne', 'ch4_in_e'],
        ['ch4_in_e', 'ch4_in_se'], ['ch4_in_se', 'ch4_in_s'],
        ['ch4_mid_s', 'ch4_mid_sw'], ['ch4_mid_sw', 'ch4_mid_w'], ['ch4_mid_w', 'ch4_mid_nw'],
        ['ch4_mid_nw', 'ch4_mid_n'], ['ch4_mid_n', 'ch4_mid_ne'], ['ch4_mid_ne', 'ch4_mid_e'],
        ['ch4_mid_e', 'ch4_mid_se'], ['ch4_mid_se', 'ch4_mid_s'],
        ['ch4_in_s', 'ch4_mid_s'], ['ch4_in_n', 'ch4_mid_n'],
        ['ch4_in_w', 'ch4_mid_w'], ['ch4_in_e', 'ch4_mid_e'],
        ['ch4_mid_sw', 'ch4_out_sw1'], ['ch4_out_sw1', 'ch4_out_sw2'], ['ch4_out_sw2', 'ch4_mid_w'],
        ['ch4_out_sw2', 'ch4_out_nw1'], ['ch4_mid_nw', 'ch4_out_nw1'], ['ch4_mid_nw', 'ch4_out_nw2'],
        ['ch4_out_nw2', 'ch4_out_n'], ['ch4_mid_n', 'ch4_out_n'],
        ['ch4_out_n', 'ch4_mid_ne'], ['ch4_mid_ne', 'ch4_out_ne1'], ['ch4_out_ne1', 'ch4_out_e'],
        ['ch4_mid_e', 'ch4_out_e'], ['ch4_out_e', 'ch4_out_se1'], ['ch4_mid_se', 'ch4_out_se1'],
      ];
    }

    // Emit ALL 3D asphalt roads, clipped sidewalks/curbs & lane/crosswalk decals!
    roadNet.emit(roads, asphaltBuilder, sidewalkBuilder, decalBuilder, getHeightAt);

    // =========================================================================
    // 5. AUTOMATED PLACEMENT, GROUNDING & PATROL GRAPH VALIDATION PASS
    //    Runs BEFORE static batch finalization so validated prop bodies merge in place!
    // =========================================================================
    validateAndGroundPosition(playerSpawn, 1.15, colliders, half, getHeightAt);

    for (const c of crates) {
      validateAndGroundPosition(c.pos, 0.72, colliders, half, getHeightAt);
      c.mesh.position.copy(c.pos);
    }
    // Emit validated 3D physical contextual container props (0 draw calls via StaticBatcher!)
    for (const dp of deferredContextualProps) {
      batcher.add(
        dp.propKey,
        dp.crate.pos.x,
        dp.crate.pos.y,
        dp.crate.pos.z,
        dp.rotY,
        1,
        dp.tintHex
      );
    }

    for (const t of terminals) {
      validateAndGroundPosition(t.pos, 0.85, colliders, half, getHeightAt);
      t.mesh.position.copy(t.pos);
    }
    for (const v of vaults) {
      validateAndGroundPosition(v.pos, 0.95, colliders, half, getHeightAt);
      v.mesh.position.copy(v.pos);
    }
    for (const n of storyLogNodes) {
      validateAndGroundPosition(n.pos, 0.72, colliders, half, getHeightAt);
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
    // 6. FINALIZE MERGED STATIC WORLD, INSTANCED INTERACTIVE PROPS (DROP CASES,
    //    VAULTS, TERMINALS, VALVES, SIGNAL BLACK-BOXES), ROADS, WIRES & SKYLINE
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

    // Merge Drop-Team Cases & Vaults static bodies into static PBR world + 2 InstancedMeshes for lids & LEDs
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

    // Merge Field Terminal bodies into static PBR world & render screens + LEDs in 2 InstancedMeshes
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

    // Merge Extraction Hatch bases & render rotating Valve_Wheels in 1 InstancedMesh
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

    // Grounded Vanguard Signal Black-Box Transponder (armored flight-recorder case + hazard band + connected whip antenna + subtle amber beacon pip!)
    if (instancedLogBeaconProxies.length > 0) {
      const count = instancedLogBeaconProxies.length;
      const bbCaseGeo = new THREE.BoxGeometry(0.48, 0.19, 0.34);
      const bbBandGeo = new THREE.BoxGeometry(0.5, 0.045, 0.36);
      const bbMastGeo = new THREE.CylinderGeometry(0.014, 0.022, 0.48, 6);
      const bbPipGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.052, 8);
      addWhiteVertexColors(bbCaseGeo);
      addWhiteVertexColors(bbBandGeo);
      addWhiteVertexColors(bbMastGeo);
      ownedGeometries.push(bbCaseGeo, bbBandGeo, bbMastGeo, bbPipGeo);

      const darkAlloyMat = assetLoader.getSharedMaterial('pbr_dark_alloy');
      const paintedMat = assetLoader.getSharedMaterial('pbr_painted_chassis');
      const gunmetalMat = assetLoader.getSharedMaterial('pbr_gunmetal');
      const hazardTint = new THREE.Color(0xc47a28);

      const bbCaseOff = new THREE.Matrix4().makeTranslation(0, 0.095, 0);
      const bbBandOff = new THREE.Matrix4().makeTranslation(0, 0.12, 0);
      const bbMastOff = new THREE.Matrix4().makeTranslation(0.16, 0.42, -0.09);
      const bbPipOff = new THREE.Matrix4().makeTranslation(0.16, 0.68, -0.09);

      const logPipInst = new THREE.InstancedMesh(bbPipGeo, getSharedEmissiveInstMat(), count);
      logPipInst.castShadow = false;
      logPipInst.receiveShadow = false;
      logPipInst.frustumCulled = false;

      for (let i = 0; i < count; i++) {
        const entry = instancedLogBeaconProxies[i];
        entry.rootGroup.updateMatrix();

        tmpMat.multiplyMatrices(entry.rootGroup.matrix, bbCaseOff);
        batcher.addStaticPart(bbCaseGeo, darkAlloyMat, tmpMat);

        tmpMat.multiplyMatrices(entry.rootGroup.matrix, bbBandOff);
        batcher.addStaticPart(bbBandGeo, paintedMat, tmpMat, hazardTint);

        tmpMat.multiplyMatrices(entry.rootGroup.matrix, bbMastOff);
        batcher.addStaticPart(bbMastGeo, gunmetalMat, tmpMat);

        tmpMat.multiplyMatrices(entry.rootGroup.matrix, bbPipOff);
        logPipInst.setMatrixAt(i, tmpMat);

        const hex = entry.ledProxyMat.emissive.getHex();
        const inten = entry.ledProxyMat.emissiveIntensity;
        entry.lastEmissiveHex = hex;
        entry.lastEmissiveIntensity = inten;
        tmpCol.copy(entry.ledProxyMat.emissive).multiplyScalar(inten);
        logPipInst.setColorAt(i, tmpCol);
      }
      logPipInst.instanceMatrix.needsUpdate = true;
      if (logPipInst.instanceColor) logPipInst.instanceColor.needsUpdate = true;
      logPipInst.computeBoundingSphere();

      const logSyncCol = new THREE.Color();
      logPipInst.onBeforeRender = () => {
        let dirty = false;
        for (let i = 0; i < instancedLogBeaconProxies.length; i++) {
          const e = instancedLogBeaconProxies[i];
          const hex = e.ledProxyMat.emissive.getHex();
          const inten = e.ledProxyMat.emissiveIntensity;
          if (hex !== e.lastEmissiveHex || inten !== e.lastEmissiveIntensity) {
            e.lastEmissiveHex = hex;
            e.lastEmissiveIntensity = inten;
            logSyncCol.copy(e.ledProxyMat.emissive).multiplyScalar(inten);
            logPipInst.setColorAt(i, logSyncCol);
            dirty = true;
          }
        }
        if (dirty && logPipInst.instanceColor) {
          logPipInst.instanceColor.needsUpdate = true;
        }
      };
      root.add(logPipInst);
      batcher.createdMeshes.push(logPipInst);
    }

    const identityMatrix = new THREE.Matrix4();

    // Merge ALL 3D asphalt primary & secondary roads into shared pbr_asphalt (0 extra draw calls!)
    const asphaltGeo = asphaltBuilder.build();
    if (asphaltGeo) {
      ownedGeometries.push(asphaltGeo);
      batcher.addStaticPart(
        asphaltGeo,
        assetLoader.getSharedMaterial('pbr_asphalt'),
        identityMatrix
      );
    }

    // Merge ALL clipped sidewalks, curbs, driveways & plazas into shared pbr_sidewalk (0 extra draw calls!)
    const sidewalkGeo = sidewalkBuilder.build();
    if (sidewalkGeo) {
      ownedGeometries.push(sidewalkGeo);
      batcher.addStaticPart(
        sidewalkGeo,
        assetLoader.getSharedMaterial('pbr_sidewalk'),
        identityMatrix
      );
    }

    // Merge ALL sagging catenary overhead powerlines into shared pbr_dark_alloy (0 extra draw calls!)
    const catenaryGeo = catenaryBuilder.build();
    if (catenaryGeo) {
      ownedGeometries.push(catenaryGeo);
      batcher.addStaticPart(
        catenaryGeo,
        assetLoader.getSharedMaterial('pbr_dark_alloy'),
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

    const fissureGeo = fissureBuilder.build();
    if (fissureGeo) {
      const fissureMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xff3b10,
        emissiveIntensity: 2.35,
        roughness: 0.62,
        metalness: 0.08,
        vertexColors: true,
      });
      applyHeightFog(fissureMat, assetLoader.getWorldUniforms());
      ownedGeometries.push(fissureGeo);
      ownedMaterials.push(fissureMat);
      const fissureMesh = new THREE.Mesh(fissureGeo, fissureMat);
      fissureMesh.receiveShadow = false;
      root.add(fissureMesh);
    }

    const waterGeo = waterBuilder.build();
    if (waterGeo) {
      const waterMat = new THREE.MeshStandardMaterial({
        color: 0x16242d,
        roughness: 0.055,
        metalness: 0.26,
        transparent: true,
        opacity: 0.74,
        envMapIntensity: 1.95,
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

    // Finalize all per-material merged static meshes
    batcher.finalize(root);

    // 96-Silhouette Outskirts-to-Downtown Horizon Ring beyond mapHalf + 38..163m (1 draw call!)
    const skyline = buildDistantSkylineRing(half, rng, chapter.id);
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
      if (chapter.id === 'ch4') {
        renderer.setPooledLight(4, new THREE.Vector3(0, -1.5, 0), 0xff2812, 16.0, 48);
      } else if (chapter.id === 'ch3') {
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

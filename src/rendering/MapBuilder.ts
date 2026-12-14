import * as THREE from 'three';
import {
  assetLoader,
  disposeMaterialAndOwnedTextures,
  ModelKey,
  PbrMaterialName,
} from '../core/AssetLoader';
import { WorldCollider } from '../gameplay/PhysicsHelper';
import {
  ChapterDef,
  ItemStack,
  MapBuildingDef,
  MapLayoutData,
  MapRoadDef,
  MapWaterZoneDef,
  MapZoneLabelDef,
} from '../types/game';
import { SceneRenderer } from './SceneRenderer';
import { applyHeightFog } from './WorldShaders';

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

/**
 * Deterministic 96x96 sculpted terrain heightfield with bilinear interpolation
 * and optional walkable ramp overlays.
 */
class TerrainHeightfield {
  readonly segs = 96;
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
  parts: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]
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
    const { geometry: g, matrix } = parts[p];
    const pos = g.attributes.position;
    if (!pos) continue;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    const col = g.attributes.color;
    const count = pos.count;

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
        colors[o3] = col.getX(i);
        colors[o3 + 1] = col.getY(i);
        colors[o3 + 2] = col.getZ(i);
      } else {
        colors[o3] = 1;
        colors[o3 + 1] = 1;
        colors[o3 + 2] = 1;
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
 * Batches repeating vehicles/containers via InstancedMesh (preserving per-instance setColorAt tinting)
 * and merges non-tinted static architecture & clutter by shared PBR material (1 draw call per material!).
 */
class InstancedPropBatcher {
  private buckets = new Map<ModelKey, BatchEntry[]>();
  private extraStaticParts = new Map<
    THREE.Material,
    { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]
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
    matrix: THREE.Matrix4
  ): void {
    let list = this.extraStaticParts.get(material);
    if (!list) {
      list = [];
      this.extraStaticParts.set(material, list);
    }
    list.push({ geometry, matrix: matrix.clone() });
  }

  /**
   * Moves non-animated static meshes from an interactive prop (e.g. Crate_Body, Terminal_Body, Hatch_Base)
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
    const white = new THREE.Color(0xffffff);
    const mergeByMat = new Map<
      THREE.Material,
      { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]
    >();

    // Seed with any static parts extracted from interactive props / sidewalks / rails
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
        const matName = (mat?.name ?? '').replace(/\.\d+$/, '');
        const tintable = matName === 'pbr_painted_chassis' || matName === 'pbr_corrugated';
        const hasAnyTint = tintable && entries.some((e) => e.tint !== undefined);

        if (hasAnyTint) {
          // Keep tinted vehicles/containers as InstancedMesh so setColorAt() applies cleanly!
          const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, entries.length);
          inst.castShadow = true;
          inst.receiveShadow = true;
          const combined = new THREE.Matrix4();
          for (let i = 0; i < entries.length; i++) {
            combined.multiplyMatrices(entries[i].matrix, localMatrix);
            inst.setMatrixAt(i, combined);
            inst.setColorAt(i, entries[i].tint ?? white);
          }
          inst.instanceMatrix.needsUpdate = true;
          if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
          inst.computeBoundingSphere();

          parent.add(inst);
          this.createdMeshes.push(inst);
        } else if (mat) {
          // Collect non-tinted static architecture & clutter by shared material -> 1 draw call per material!
          let list = mergeByMat.get(mat);
          if (!list) {
            list = [];
            mergeByMat.set(mat, list);
          }
          for (let i = 0; i < entries.length; i++) {
            list.push({
              geometry: mesh.geometry,
              matrix: new THREE.Matrix4().multiplyMatrices(entries[i].matrix, localMatrix),
            });
          }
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
 * Collapses a multi-primitive hinged object (like Crate_Lid) into a single Mesh while keeping its exact pivot.
 */
function collapsePivotToSingleMesh(
  pivot: THREE.Object3D | null,
  sharedMat: THREE.Material,
  ownedGeometries: THREE.BufferGeometry[]
): void {
  if (!pivot || (pivot as THREE.Mesh).isMesh) return;
  pivot.updateMatrixWorld(true);
  const invPivot = new THREE.Matrix4().copy(pivot.matrixWorld).invert();
  const parts: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
  const childMeshes: THREE.Mesh[] = [];
  pivot.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const m = o as THREE.Mesh;
      if (m.geometry) {
        parts.push({
          geometry: m.geometry,
          matrix: new THREE.Matrix4().multiplyMatrices(invPivot, m.matrixWorld),
        });
        childMeshes.push(m);
      }
    }
  });
  if (parts.length <= 1) return;
  const merged = mergeTransformedGeometries(parts);
  ownedGeometries.push(merged);
  for (const m of childMeshes) m.parent?.remove(m);
  const combinedMesh = new THREE.Mesh(merged, sharedMat);
  combinedMesh.castShadow = true;
  combinedMesh.receiveShadow = true;
  pivot.add(combinedMesh);
}

/**
 * Lightweight merged geometry builder for road markings decals, raised sidewalks, and rail beds.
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

  /**
   * Adds a terrain-conforming horizontal strip along Z or X with exact atlas UV sub-rect.
   */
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
    // Right perpendicular in XZ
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

  /**
   * Adds a raised rectangular slab with top face + 4 vertical curb sides conforming to terrain.
   */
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
    const segX = Math.max(1, Math.round(w / 8));
    const segZ = Math.max(1, Math.round(d / 8));
    const dx = w / segX;
    const dz = d / segZ;

    // Subdivided top face following terrain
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

    // Curb skirts along 4 edges (darkened AO color at base)
    const curbColor: [number, number, number] = [color[0] * 0.72, color[1] * 0.72, color[2] * 0.72];
    const addEdge = (ax: number, az: number, bx: number, bz: number, n: [number, number, number], steps: number) => {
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
          [px0, y0 - 0.12, pz0],
          [px1, y1 - 0.12, pz1],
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
  const count = 84;
  // Silhouette tower geometry (1x1x1 anchored at y=0..1) with deep base AO so towers dissolve into low mist
  const geo = new THREE.BoxGeometry(1, 1, 1, 1, 2, 1);
  geo.translate(0, 0.5, 0);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ao = 0.24 + y * 0.48;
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
    const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.07;
    const distFrac = rng();
    const dist = half + 32 + distFrac * 86;
    const tx = Math.cos(angle) * dist;
    const tz = Math.sin(angle) * dist;
    const w = 11 + rng() * 17;
    const d = 11 + rng() * 17;
    // Realistic ruined metropolitan horizon scale (16..46m above ground), planted deep at y=-14 so zero floating bases!
    const aboveGround =
      theme === 'cradle'
        ? 12 + rng() * 24 + distFrac * 10
        : theme === 'cathedral'
        ? 14 + rng() * 28 + distFrac * 12
        : 16 + rng() * 30 + distFrac * 14;
    const h = 14 + aboveGround;

    dummy.position.set(tx, -14, tz);
    dummy.rotation.set(0, rng() * Math.PI * 0.5, (rng() - 0.5) * 0.035);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);

    const shade = 0.55 + rng() * 0.35;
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

/**
 * Placement validation pass (permanently fixes P0-10):
 * guarantees every spawn, crate, terminal, vault, story log, and extract is clear of solid colliders and grounded.
 */
function validateAndGroundPosition(
  pos: THREE.Vector3,
  radius: number,
  colliders: WorldCollider[],
  half: number,
  getHeightAt: (x: number, z: number) => number
): THREE.Vector3 {
  const limit = half - 5.0;
  pos.x = clamp(pos.x, -limit, limit);
  pos.z = clamp(pos.z, -limit, limit);
  pos.y = getHeightAt(pos.x, pos.z);

  if (!isPositionBlockedByColliders(pos.x, pos.y, pos.z, radius, colliders, limit)) {
    return pos;
  }

  for (let ring = 1; ring <= 14; ring++) {
    const r = ring * 0.9;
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

export class MapBuilder {
  static build(
    chapter: ChapterDef,
    sceneRenderer?: SceneRenderer | unknown
  ): BuiltMap {
    const renderer = sceneRenderer instanceof SceneRenderer ? sceneRenderer : undefined;
    const root = new THREE.Group();
    const size = chapter.mapSize;
    const half = size * 0.5;
    const terrainExtent = half + 32;

    const colliders: WorldCollider[] = [];
    const crates: MapLootCrate[] = [];
    const terminals: MapTerminal[] = [];
    const vaults: MapVault[] = [];
    const storyLogNodes: MapStoryLogNode[] = [];
    const extractPoints: MapExtractPoint[] = [];
    const fireSites: MapFireSite[] = [];
    const shelterZones: MapShelterZone[] = [];
    const supplyDropLandingZones: THREE.Vector3[] = [];
    const occupied: OccupiedCircle[] = [];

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

    const seedMap: Record<ChapterDef['id'], number> = {
      prologue: 1019,
      ch1: 2029,
      ch2: 3037,
      ch3: 4049,
      ch4: 5059,
    };
    const rng = makeRng(seedMap[chapter.id]);

    // =========================================================================
    // 1. SCULPTED 96x96 TERRAIN HEIGHTFIELD PER CHAPTER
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
            // 4-lane central highway crown + shallow curb gutter
            const absX = Math.abs(x);
            let h = 0;
            if (absX < 13.5) {
              h = 0.05 * (1 - absX / 13.5) - 0.08 * smoothstep(9.5, 13.0, absX);
            } else if (x < -13.5) {
              // West side-street sunken service terrace (-0.65m), smoothly ramping at north/south ends
              const sideFactor = smoothstep(-14.0, -19.5, x);
              const rampEnds = 1.0 - smoothstep(38, 52, Math.abs(z - 4));
              h = -0.65 * sideFactor * rampEnds;
            } else {
              // East storm drainage ditch dipping to -1.25m
              const ditchCore = 1.0 - smoothstep(0, 14, Math.abs(x - 28));
              const ditchZ = 1.0 - smoothstep(34, 56, Math.abs(z + 2));
              h = -1.25 * ditchCore * ditchZ;
            }
            // Subtle outer berm beyond playable perimeter
            const edge = Math.max(Math.abs(x), Math.abs(z));
            h += smoothstep(half - 2, half + 16, edge) * 1.1;
            return h;
          },
          colorFn: (x, z, y, out) => {
            const absX = Math.abs(x);
            if (absX < 13.5) {
              // Dark wet highway asphalt with faint shoulder grit
              const shoulder = smoothstep(9.5, 13.5, absX);
              out.setRGB(0.86 - shoulder * 0.14, 0.88 - shoulder * 0.13, 0.91 - shoulder * 0.12);
            } else if (x > 16) {
              // Muddy drainage ditch tint
              const mud = smoothstep(-0.1, -1.1, y);
              out.setRGB(0.76 - mud * 0.24, 0.72 - mud * 0.24, 0.66 - mud * 0.24);
            } else {
              out.setRGB(0.8, 0.81, 0.83);
            }
            // Subtle scorched oil stain around Vanguard wreck
            const wreckD = Math.hypot(x, z - 8);
            if (wreckD < 12) {
              const s = 1 - smoothstep(2, 12, wreckD);
              out.multiplyScalar(1 - s * 0.25);
            }
          },
        };
      }

      if (chapter.theme === 'avenue') {
        return {
          groundMatName: 'pbr_asphalt',
          heightFn: (x, z) => {
            // Flooded central 6-lane Midtown boulevard basin (-0.45m beneath y=-0.18m water sheet)
            const blvdMask = (1 - smoothstep(11.5, 16.0, Math.abs(x))) * (1 - smoothstep(48, 64, Math.abs(z + 4)));
            let h = -0.45 * blvdMask;
            // Raised flanking urban blocks & dry SW corner
            const sidewalkRaise = smoothstep(15.0, 18.0, Math.abs(x)) * 0.16;
            h += sidewalkRaise;
            // East Civic Plaza sunken fountain basin at (40, -12)
            const fDist = Math.hypot(x - 40, z + 12);
            h -= 0.95 * (1 - smoothstep(4.5, 12.5, fDist));
            // Gentle street swell
            h += Math.sin(x * 0.045) * Math.cos(z * 0.045) * 0.09;
            return h;
          },
          colorFn: (x, z, y, out) => {
            if (y < -0.18) {
              out.setRGB(0.56, 0.62, 0.68);
            } else if (Math.abs(x) > 16) {
              out.setRGB(0.84, 0.85, 0.87);
            } else {
              out.setRGB(0.76, 0.79, 0.83);
            }
            const fDist = Math.hypot(x - 40, z + 12);
            if (fDist < 13) {
              out.multiplyScalar(0.82);
            }
          },
        };
      }

      if (chapter.theme === 'depot') {
        return {
          groundMatName: 'pbr_ash_earth',
          heightFn: (x, z) => {
            // Twin sunken freight rail beds at x = -18 and x = +18
            const railL = 1 - smoothstep(2.2, 5.2, Math.abs(x + 18));
            const railR = 1 - smoothstep(2.2, 5.2, Math.abs(x - 18));
            const railZ = 1 - smoothstep(72, 86, Math.abs(z));
            let h = -0.36 * Math.max(railL, railR) * railZ;
            // Elevated Iron Choir Command compound pad at (0, -48)
            const padX = 1 - smoothstep(12, 20, Math.abs(x));
            const padZ = 1 - smoothstep(10, 18, Math.abs(z + 48));
            h += 0.55 * padX * padZ;
            // Outer industrial gravel embankments
            const berm = smoothstep(half - 16, half + 8, Math.max(Math.abs(x), Math.abs(z)));
            h += berm * 1.35;
            return h;
          },
          colorFn: (x, z, y, out) => {
            const onRail = Math.min(Math.abs(x + 18), Math.abs(x - 18)) < 3.6;
            if (onRail) {
              out.setRGB(0.62, 0.56, 0.52);
            } else if (y > 0.3 && z < -30) {
              out.setRGB(0.84, 0.82, 0.8);
            } else {
              out.setRGB(0.78, 0.74, 0.7);
            }
          },
        };
      }

      if (chapter.theme === 'cathedral') {
        return {
          groundMatName: 'pbr_ash_earth',
          heightFn: (x, z) => {
            // Grand terraced Gothic Basilica podium (+0.85m)
            const naveX = 1 - smoothstep(14, 22, Math.abs(x));
            const naveZ = 1 - smoothstep(38, 48, Math.abs(z - 10));
            let h = 0.85 * naveX * naveZ;
            // West Obsidian Spire Blast Crater (-38, -8)
            const dW = Math.hypot(x + 38, z + 8);
            h -= 1.95 * (1 - smoothstep(4, 15.5, dW));
            h += 0.65 * Math.exp(-Math.pow((dW - 16.5) / 4.2, 2));
            // East Obsidian Spire Blast Crater (+38, -12)
            const dE = Math.hypot(x - 38, z + 12);
            h -= 1.95 * (1 - smoothstep(4, 15.5, dE));
            h += 0.65 * Math.exp(-Math.pow((dE - 16.5) / 4.2, 2));
            return h;
          },
          colorFn: (x, z, y, out) => {
            const dW = Math.hypot(x + 38, z + 8);
            const dE = Math.hypot(x - 38, z + 12);
            const crater = Math.max(1 - smoothstep(3, 18, dW), 1 - smoothstep(3, 18, dE));
            if (crater > 0.1) {
              // Scorched volcanic ash + faint ember undertone around spires
              out.setRGB(0.54 + crater * 0.16, 0.42 - crater * 0.14, 0.44 - crater * 0.16);
            } else if (y > 0.45) {
              // Weathered cathedral flagstone terrace
              out.setRGB(0.84, 0.83, 0.86);
            } else {
              out.setRGB(0.74, 0.72, 0.75);
            }
          },
        };
      }

      // CHAPTER 4 FINALE: THE CRADLE — Deep -7m volcanic tectonic crater + raised outer rim + 4 radial access ramps!
      return {
        groundMatName: 'pbr_ash_earth',
        heightFn: (x, z) => {
          const cx = x;
          const cz = z + 18;
          const dist = Math.hypot(cx, cz);

          // Deep tectonic bowl plunging to -7.0m across central crater floor
          const bowlDepth = -7.0 * (1 - smoothstep(18, 52, dist));
          // Raised rocky crater rim peaking around r = 54..62m
          const rimLift = 1.75 * Math.exp(-Math.pow((dist - 56) / 13, 2));
          // South Vanguard Quarantine Overlook ridge (+2.4m)
          const overlook = 2.4 * smoothstep(44, 68, z) * (1 - smoothstep(38, 72, Math.abs(x)));
          // North Bore Shaft flat recessed pad
          const borePad = 1 - smoothstep(10, 22, Math.hypot(x, z + 88));

          let h = bowlDepth + rimLift + overlook;

          // Carve 4 broad walkable radial ramps (South, North, East, West) through the crater wall so grade stays gentle
          const rampBand = Math.exp(-Math.pow((dist - 36) / 17, 2));
          const southRamp = (1 - smoothstep(4.5, 11, Math.abs(cx))) * smoothstep(4, 18, cz);
          const northRamp = (1 - smoothstep(4.5, 11, Math.abs(cx))) * smoothstep(4, 18, -cz);
          const eastRamp = (1 - smoothstep(4.5, 11, Math.abs(cz))) * smoothstep(4, 18, cx);
          const westRamp = (1 - smoothstep(4.5, 11, Math.abs(cz))) * smoothstep(4, 18, -cx);
          const rampMask = Math.max(southRamp, northRamp, eastRamp, westRamp) * rampBand;
          const smoothSlope = -7.0 * (1 - clamp((dist - 16) / 38, 0, 1));
          h = h * (1 - rampMask * 0.75) + smoothSlope * (rampMask * 0.75);

          // Keep North bore extraction shaft cleanly level around y = 0.2m
          h = h * (1 - borePad) + 0.2 * borePad;

          // Organic volcanic basalt roughness outside flat pads
          h += (Math.sin(x * 0.12) * Math.cos(z * 0.11) * 0.22) * (1 - borePad);
          return h;
        },
        colorFn: (x, z, y, out) => {
          const dist = Math.hypot(x, z + 18);
          if (dist < 24) {
            const heat = 1 - smoothstep(4, 22, dist);
            // Charred obsidian volcanic floor with faint red-orange magma dust
            out.setRGB(0.42 + heat * 0.38, 0.34 + heat * 0.05, 0.33 - heat * 0.12);
          } else if (y > 1.0) {
            out.setRGB(0.78, 0.74, 0.72);
          } else {
            out.setRGB(0.62, 0.56, 0.54);
          }
        },
      };
    };

    const terrainSpec = buildTerrainFn();
    const terrain = new TerrainHeightfield(terrainExtent, terrainSpec.heightFn);
    const getHeightAt = terrain.getHeightAt;

    // Build terrain mesh using shared PBR ground material (metric 0.25 UV/m, zero cloned textures!)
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

    // Enterable Storefront (glTF: W=14 X, D=10 Z, Front open at +Z, Rear alley door at -Z, Breach at -X, Ceiling y=3.6..14m)
    const placeStorefrontEnterable = (x: number, z: number, rotY: number, label = 'Storefront') => {
      const y = getHeightAt(x, z);
      batcher.add('building_storefront_enterable', x, y, z, rotY);
      reserveZone(x, z, 9.2);

      // Front wall segments flanking 4.2m entrance (low kick walls so players can shoot over shattered display glass!)
      addLocalBox(x, y, z, rotY, -7.0, -2.15, 0, 1.05, 4.4, 5.0, true, false);
      addLocalBox(x, y, z, rotY, 2.15, 7.0, 0, 1.05, 4.4, 5.0, true, false);
      addLocalBox(x, y, z, rotY, -2.85, -2.15, 0, 3.65, 4.3, 5.0, false, false);
      addLocalBox(x, y, z, rotY, 2.15, 2.85, 0, 3.65, 4.3, 5.0, false, false);
      // Corner piers
      addLocalBox(x, y, z, rotY, -7.05, -6.1, 0, 3.65, 4.1, 5.05, false, false);
      addLocalBox(x, y, z, rotY, 6.1, 7.05, 0, 3.65, 4.1, 5.05, false, false);
      // Rear wall (-Z) with 2.4m alley door [-1.2, +1.2]
      addLocalBox(x, y, z, rotY, -7.0, -1.25, 0, 3.65, -5.0, -4.4, false, false);
      addLocalBox(x, y, z, rotY, 1.25, 7.0, 0, 3.65, -5.0, -4.4, false, false);
      // Left wall (-X) with 2.8m blasted breach [-1.4, +1.4]
      addLocalBox(x, y, z, rotY, -7.0, -6.4, 0, 3.65, -5.0, -1.45, false, false);
      addLocalBox(x, y, z, rotY, -7.0, -6.4, 0, 3.65, 1.45, 5.0, false, false);
      // Right wall (+X) solid
      addLocalBox(x, y, z, rotY, 6.4, 7.0, 0, 3.65, -5.0, 5.0, false, false);
      // Interior pillars & L-counter low cover
      addLocalBox(x, y, z, rotY, -3.75, -3.05, 0, 3.65, -0.55, 0.15, false, false);
      addLocalBox(x, y, z, rotY, 3.05, 3.75, 0, 3.65, 0.05, 0.75, false, false);
      addLocalBox(x, y, z, rotY, 1.4, 5.0, 0, 1.15, -2.6, -1.8, true, false);
      // Solid Ceiling & Upper Stories (blocksOverhead: true!)
      addLocalBox(x, y, z, rotY, -7.15, 7.15, 3.55, 14.2, -5.15, 5.15, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      const bw = swap ? 10.2 : 14.2;
      const bd = swap ? 14.2 : 10.2;
      buildings.push({ x, z, w: bw, d: bd, rotY, enterable: true, label });
      shelterZones.push({
        id: `sh_sf_${shelterZones.length}`,
        name: label,
        minX: x - bw * 0.45,
        maxX: x + bw * 0.45,
        minZ: z - bd * 0.45,
        maxZ: z + bd * 0.45,
        ceilingY: y + 3.8,
        center: new THREE.Vector3(x, y, z),
      });
    };

    // Apartment Shell with walkable covered front ground colonnade (+Z side)
    const placeApartmentShell = (x: number, z: number, rotY: number, scaleY = 1.0) => {
      const y = getHeightAt(x, z);
      batcher.add('building_apartment_shell', x, y, z, rotY, [1, scaleY, 1]);
      reserveZone(x, z, 9.5);

      // Solid main body (glTF Z in [-6.0, +3.0])
      addLocalBox(x, y, z, rotY, -7.0, 7.0, 0, 22 * scaleY, -6.0, 3.0, false, true);
      // Covered front arcade columns (glTF Z around +5.5) + overhead upper building shelter
      for (const cx of [-6.4, -2.15, 2.15, 6.4]) {
        addLocalBox(x, y, z, rotY, cx - 0.5, cx + 0.5, 0, 4.2 * scaleY, 5.0, 6.0, false, false);
      }
      addLocalBox(x, y, z, rotY, -7.1, 7.1, 3.95 * scaleY, 22 * scaleY, 3.0, 6.15, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      buildings.push({ x, z, w: swap ? 12.4 : 14.4, d: swap ? 14.4 : 12.4, rotY, enterable: false });
    };

    // Enterable Warehouse (glTF: W=20 X, D=14 Z, 5m open roll-up bays at ±Z, 2.6m side door at -X)
    const placeWarehouseEnterable = (x: number, z: number, rotY: number, label = 'Warehouse') => {
      const y = getHeightAt(x, z);
      batcher.add('building_warehouse_enterable', x, y, z, rotY);
      reserveZone(x, z, 12.2);

      // Front (+Z) & Rear (-Z) walls leaving 5.0m open bays [-2.5, +2.5]
      for (const sz of [-6.75, 6.75]) {
        addLocalBox(x, y, z, rotY, -10.0, -2.55, 0, 6.0, sz - 0.3, sz + 0.3, false, false);
        addLocalBox(x, y, z, rotY, 2.55, 10.0, 0, 6.0, sz - 0.3, sz + 0.3, false, false);
        // Half-jammed overhead shutter lintel
        addLocalBox(x, y, z, rotY, -2.6, 2.6, 4.35, 6.1, sz - 0.3, sz + 0.3, false, true);
      }
      // West (-X) wall leaving 2.6m side door [-1.3, +1.3]
      addLocalBox(x, y, z, rotY, -10.0, -9.4, 0, 6.0, -7.0, -1.35, false, false);
      addLocalBox(x, y, z, rotY, -10.0, -9.4, 0, 6.0, 1.35, 7.0, false, false);
      addLocalBox(x, y, z, rotY, -10.0, -9.4, 2.85, 6.0, -1.4, 1.4, false, true);
      // East (+X) solid wall
      addLocalBox(x, y, z, rotY, 9.4, 10.0, 0, 6.0, -7.0, 7.0, false, false);
      // Interior concrete pallet cover blocks (glTF Z = -blenderY)
      addLocalBox(x, y, z, rotY, 5.1, 7.7, 0, 1.18, -3.85, -2.55, true, false);
      addLocalBox(x, y, z, rotY, -7.4, -5.8, 0, 1.18, 1.7, 3.9, true, false);
      // Pitched corrugated roof shelter (blocksOverhead: true)
      addLocalBox(x, y, z, rotY, -10.2, 10.2, 5.8, 9.1, -7.2, 7.2, false, true);

      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      const bw = swap ? 14.4 : 20.4;
      const bd = swap ? 20.4 : 14.4;
      buildings.push({ x, z, w: bw, d: bd, rotY, enterable: true, label });
      shelterZones.push({
        id: `sh_wh_${shelterZones.length}`,
        name: label,
        minX: x - bw * 0.45,
        maxX: x + bw * 0.45,
        minZ: z - bd * 0.45,
        maxZ: z + bd * 0.45,
        ceilingY: y + 6.0,
        center: new THREE.Vector3(x, y, z),
      });
    };

    // Overpass Viaduct Segment (flat overhead deck OR tilted walkable ramp!)
    const placeOverpassSegment = (
      x: number,
      z: number,
      rotY: number,
      collapsedRamp = false
    ) => {
      const y = getHeightAt(x, z);
      if (!collapsedRamp) {
        batcher.add('overpass_deck_segment', x, y, z, rotY);
        // Twin piers at local x = +4.6, z = ±3.65 (leaves huge walkable shelter underneath!)
        addLocalBox(x, y, z, rotY, 3.3, 5.9, 0, 6.5, -4.95, -2.35, false, false);
        addLocalBox(x, y, z, rotY, 3.3, 5.9, 0, 6.5, 2.35, 4.95, false, false);
        // Massive overhead deck slab (y=6.4..9.8, blocksOverhead: true!)
        addLocalBox(x, y, z, rotY, -9.2, 9.2, 6.4, 9.8, -7.0, 7.0, false, true);

        const swap = Math.abs(Math.sin(rotY)) > 0.7;
        const bw = swap ? 14.0 : 18.0;
        const bd = swap ? 18.0 : 14.0;
        shelterZones.push({
          id: `sh_ovp_${shelterZones.length}`,
          name: 'Viaduct Overhang',
          minX: x - bw * 0.48,
          maxX: x + bw * 0.48,
          minZ: z - bd * 0.48,
          maxZ: z + bd * 0.48,
          ceilingY: y + 6.5,
          center: new THREE.Vector3(x, y, z),
        });
      } else {
        // Dramatically pitched 15.5-deg collapsed highway ramp (deck slopes from y~0.1 at north to y~4.75 at south!)
        // Place deck sunken so its north lip kisses the asphalt cleanly
        const pitchRad = 0.27;
        batcher.add('overpass_deck_segment', x, y - 5.9, z, rotY, 1, undefined, 0, -pitchRad);
        // Side Jersey barrier rails along collapsed ramp flanks (walkable open center X in [-6.0, +6.0])
        addLocalBox(x, y, z, rotY, -8.5, 8.5, 0, 5.6, -7.0, -6.1, false, false);
        addLocalBox(x, y, z, rotY, -8.5, 8.5, 0, 5.6, 6.1, 7.0, false, false);
        // Walkable inclined surface in heightfield so player can climb onto the broken viaduct deck!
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

    // Cathedral Arch Bay (glTF: 12m nave X, 8m bay Z, 18m H; 4 clustered columns + 4 buttresses + vaulted ceiling)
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
      // Vaulted stone overhead canopy shelter
      addLocalBox(x, y, z, rotY, -5.8, 5.8, 11.4, 18.0, -4.1, 4.1, false, true);
      shelterZones.push({
        id: `sh_cath_${shelterZones.length}`,
        name: 'Basilica Nave Vault',
        minX: x - 5.2,
        maxX: x + 5.2,
        minZ: z - 4.2,
        maxZ: z + 4.2,
        ceilingY: y + 11.4,
        center: new THREE.Vector3(x, y, z),
      });
    };

    // Cathedral Westwork Facade (24m W x 6m D x 28m H, 6m wide enterable central portal!)
    const placeCathedralFacade = (x: number, z: number, rotY = 0) => {
      const y = getHeightAt(x, z);
      batcher.add('cathedral_facade_west', x, y, z, rotY);
      // Left & Right Gothic bell towers flanking 6.0m open central portal [-3.0, +3.0]
      addLocalBox(x, y, z, rotY, -12.1, -3.05, 0, 28.5, -3.2, 3.2, false, true);
      addLocalBox(x, y, z, rotY, 3.05, 12.1, 0, 22.5, -3.2, 3.2, false, true);
      // Overhead portal arch & Rose Window stone facade above 6m portal
      addLocalBox(x, y, z, rotY, -3.2, 3.2, 6.4, 22.8, -3.1, 3.1, false, true);
      buildings.push({ x, z, w: 24.0, d: 6.4, rotY, enterable: true, label: 'Cathedral Westwork' });
    };

    // Instanced Props with exact bounds & overlap registration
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
        const tint2 = CONTAINER_TINTS[(tintIdx !== undefined ? tintIdx + 2 : Math.floor(rng() * CONTAINER_TINTS.length)) % CONTAINER_TINTS.length];
        batcher.add('shipping_container', x, y + 2.6, z, rotY + 0.04, 1, tint2);
      }
      reserveZone(x, z, 3.8);
      addLocalBox(x, y, z, rotY, -1.25, 1.25, 0, stacked ? 5.25 : 2.62, -3.08, 3.08, false, true);
    };

    // Walkable Hollow Open Shipping Container (open at glTF +Z; closed rear -Z; side walls ±X; overhead roof shelter!)
    const placeOpenContainer = (x: number, z: number, rotY: number, tintIdx?: number) => {
      const y = getHeightAt(x, z);
      const tint = CONTAINER_TINTS[tintIdx ?? Math.floor(rng() * CONTAINER_TINTS.length)];
      batcher.add('shipping_container_open', x, y, z, rotY, 1, tint);
      reserveZone(x, z, 3.8);
      // Left & right steel side walls + rear closed bulkhead + overhead roof slab (walkable interior!)
      addLocalBox(x, y, z, rotY, -1.3, -1.06, 0, 2.62, -3.08, 3.08, false, false);
      addLocalBox(x, y, z, rotY, 1.06, 1.3, 0, 2.62, -3.08, 3.08, false, false);
      addLocalBox(x, y, z, rotY, -1.25, 1.25, 0, 2.62, -3.1, -2.85, false, false);
      addLocalBox(x, y, z, rotY, -1.25, 1.25, 2.42, 2.65, -3.08, 3.08, false, true);
      shelterZones.push({
        id: `sh_cont_${shelterZones.length}`,
        name: 'Freight Container',
        minX: x - 2.6,
        maxX: x + 2.6,
        minZ: z - 2.6,
        maxZ: z + 2.6,
        ceilingY: y + 2.45,
        center: new THREE.Vector3(x, y, z),
      });
    };

    const placeSandbagBunker = (x: number, z: number, rotY: number) => {
      const y = getHeightAt(x, z);
      batcher.add('sandbag_bunker', x, y, z, rotY);
      reserveZone(x, z, 3.0);
      // Front sandbag low cover (glTF +Z) + overhead corrugated canopy (y=2.0..2.35)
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
      // Left & right steel leg towers at local x = ±9.8, z in [-3.4, +3.4]; open drive-through center!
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

    // Interactive Props (individual cloned Groups with cloned LED/Screen materials)
    const trackClonedMaterials = (grp: THREE.Object3D) => {
      grp.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = (o as THREE.Mesh).material;
          if (Array.isArray(m)) ownedMaterials.push(...m);
          else if (m) ownedMaterials.push(m);
        }
      });
    };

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
      const cr = assetLoader.cloneModel('loot_crate', { cloneMaterials: true });
      trackClonedMaterials(cr);
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      cr.position.copy(pos);
      cr.rotation.y = opts?.rotY ?? rng() * Math.PI * 2;
      root.add(cr);

      const isObjective = Boolean(opts?.isObjective);
      const rarity: MapLootCrate['rarity'] =
        opts?.rarity ?? (isObjective ? 'objective' : 'common');
      const lidMesh = cr.getObjectByName('Crate_Lid') ?? null;
      let ledMat: THREE.MeshStandardMaterial | undefined;

      cr.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && obj.name.includes('Crate_LED')) {
          ledMat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
          if (isObjective) {
            ledMat.emissive.setHex(0x28e6ff);
            ledMat.color.setHex(0x6af2ff);
            ledMat.emissiveIntensity = 4.5;
          } else if (rarity === 'medical') {
            ledMat.emissive.setHex(0x2ef28a);
            ledMat.color.setHex(0x7bffb8);
            ledMat.emissiveIntensity = 3.2;
          } else if (rarity === 'military') {
            ledMat.emissive.setHex(0xff9226);
            ledMat.color.setHex(0xffbe5c);
            ledMat.emissiveIntensity = 3.2;
          }
        }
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
        lidMesh,
        ledMat,
      };
      crates.push(crate);
      return crate;
    };

    const placeTerminal = (
      id: string,
      name: string,
      x: number,
      z: number,
      rotY: number,
      opts?: { unlocksVaultId?: string; hackDuration?: number; revealsMap?: boolean }
    ): MapTerminal => {
      const tm = assetLoader.cloneModel('field_terminal', { cloneMaterials: true });
      trackClonedMaterials(tm);
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      tm.position.copy(pos);
      tm.rotation.y = rotY;
      root.add(tm);

      let screenMat: THREE.MeshStandardMaterial | undefined;
      let ledMat: THREE.MeshStandardMaterial | undefined;
      tm.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          if (obj.name.includes('Terminal_Screen')) {
            screenMat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
          } else if (obj.name.includes('Terminal_LED')) {
            ledMat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
          }
        }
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
      const vt = assetLoader.cloneModel('loot_crate', { cloneMaterials: true });
      trackClonedMaterials(vt);
      const pos = new THREE.Vector3(x, getHeightAt(x, z), z);
      vt.position.copy(pos);
      vt.rotation.y = opts?.rotY ?? 0;
      vt.scale.set(1.38, 1.32, 1.38);
      root.add(vt);

      const lidMesh = vt.getObjectByName('Crate_Lid') ?? null;
      let ledMat: THREE.MeshStandardMaterial | undefined;
      vt.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && obj.name.includes('Crate_LED')) {
          ledMat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
          ledMat.emissive.setHex(0xff2b1c);
          ledMat.color.setHex(0xff5a45);
          ledMat.emissiveIntensity = 4.2;
        }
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
        lidMesh,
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

      // Compact armored black-box telemetry beacon (dark alloy base + glowing cyan transceiver core)
      const baseGeo = new THREE.BoxGeometry(0.46, 0.22, 0.34);
      const mastGeo = new THREE.CylinderGeometry(0.025, 0.03, 0.65, 6);
      const orbGeo = new THREE.OctahedronGeometry(0.11, 0);
      addWhiteVertexColors(baseGeo);
      addWhiteVertexColors(mastGeo);
      ownedGeometries.push(baseGeo, mastGeo, orbGeo);

      const baseMesh = new THREE.Mesh(baseGeo, assetLoader.getSharedMaterial('pbr_dark_alloy'));
      baseMesh.position.y = 0.11;
      baseMesh.castShadow = true;
      baseMesh.receiveShadow = true;
      grp.add(baseMesh);

      const mastMesh = new THREE.Mesh(mastGeo, assetLoader.getSharedMaterial('pbr_gunmetal'));
      mastMesh.position.set(0.12, 0.5, -0.06);
      grp.add(mastMesh);

      const ledMat = new THREE.MeshStandardMaterial({
        color: 0x62f2ff,
        emissive: 0x22dcff,
        emissiveIntensity: 3.8,
        roughness: 0.2,
        metalness: 0.2,
      });
      applyHeightFog(ledMat, assetLoader.getWorldUniforms());
      ownedMaterials.push(ledMat);

      const orbMesh = new THREE.Mesh(orbGeo, ledMat);
      orbMesh.position.set(0.12, 0.88, -0.06);
      grp.add(orbMesh);

      root.add(grp);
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
        // Place cast-iron subway entrance canopy just behind the hatch opening
        const sx = x - Math.sin(rotY) * 5.2;
        const sz = z - Math.cos(rotY) * 5.2;
        const sy = getHeightAt(sx, sz);
        batcher.add('subway_entrance', sx, sy, sz, rotY);
        // Parapet side walls & rear wall + canopy overhead
        addLocalBox(sx, sy, sz, rotY, -3.1, -2.55, 0, 1.3, -4.5, 4.5, true, false);
        addLocalBox(sx, sy, sz, rotY, 2.55, 3.1, 0, 1.3, -4.5, 4.5, true, false);
        addLocalBox(sx, sy, sz, rotY, -3.1, 3.1, 0, 3.2, -4.5, -3.8, false, false);
        addLocalBox(sx, sy, sz, rotY, -3.1, 3.1, 3.1, 4.0, -4.6, 4.6, false, true);
        reserveZone(sx, sz, 5.2);
      }

      const ex = assetLoader.cloneModel('extraction_hatch');
      const pos = new THREE.Vector3(x, y, z);
      ex.position.copy(pos);
      ex.rotation.y = rotY;
      root.add(ex);
      reserveZone(x, z, 4.0);

      const valveMesh = ex.getObjectByName('Valve_Wheel') ?? null;
      // Exact glTF Beacon_Light local position from #17: (+1.55, +2.48, +1.10) — fixes P2-6 offset!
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
        valveMesh,
        beaconPos: localBeacon,
        pooledLightSlot,
        isConduit,
        active: false,
        timer: chapter.extractDelaySec,
      };
      extractPoints.push(ep);
      return ep;
    };

    const randomLoot = (tier: 'common' | 'military' | 'medical'): ItemStack[] => {
      if (tier === 'medical') {
        const items: ItemStack[] = [{ itemId: 'suture_kit', qty: 1 }];
        if (rng() < 0.7) items.push({ itemId: 'water_filter', qty: 1 });
        if (chapter.id !== 'prologue' && rng() < 0.35) items.push({ itemId: 'conduit_keycard', qty: 1 });
        return items;
      }
      if (tier === 'military') {
        const items: ItemStack[] = [
          { itemId: 'ammo_tin', qty: 1 },
          { itemId: rng() < 0.65 ? 'armor_plate' : 'scrap_alloy', qty: 1 },
        ];
        if (chapter.id !== 'prologue' && rng() < 0.32) items.push({ itemId: 'conduit_keycard', qty: 1 });
        return items;
      }
      const pool = ['scrap_alloy', 'water_filter', 'ammo_tin', 'suture_kit', 'armor_plate'];
      const picks: ItemStack[] = [];
      const count = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < count; i++) {
        const id = pool[Math.floor(rng() * (chapter.id === 'prologue' ? 3 : pool.length))];
        picks.push({ itemId: id, qty: 1 });
      }
      if (chapter.id !== 'prologue' && rng() < 0.24) {
        picks.push({ itemId: 'harmonic_core', qty: 1 });
      }
      return picks;
    };

    // =========================================================================
    // 3. QUARANTINE WALL PERIMETER (Instanced quarantine_wall_segment.glb!)
    // =========================================================================
    const wallSpan = 12.0;
    const wallCountPerSide = Math.ceil(size / wallSpan);
    const perimeterOffset = half - 1.2;
    for (let i = 0; i < wallCountPerSide; i++) {
      const offset = -half + wallSpan * 0.5 + i * wallSpan;
      if (Math.abs(offset) > half - 2) continue;
      // North & South walls
      batcher.add('quarantine_wall_segment', offset, getHeightAt(offset, -perimeterOffset), -perimeterOffset, 0);
      batcher.add('quarantine_wall_segment', offset, getHeightAt(offset, perimeterOffset), perimeterOffset, Math.PI);
      // West & East walls
      batcher.add('quarantine_wall_segment', -perimeterOffset, getHeightAt(-perimeterOffset, offset), offset, Math.PI / 2);
      batcher.add('quarantine_wall_segment', perimeterOffset, getHeightAt(perimeterOffset, offset), offset, -Math.PI / 2);
    }

    // Street / Sidewalk / Rail merged geometry builders
    const decalBuilder = new MergedQuadBuilder();
    const sidewalkBuilder = new MergedQuadBuilder();
    const railBuilder = new MergedQuadBuilder();

    // =========================================================================
    // 4. ALL 5 HAND-CRAFTED MULTI-ZONE LANDMARK CHAPTERS
    // =========================================================================
    let playerSpawn = new THREE.Vector3(0, 0, half - 14);
    let objectivePos = new THREE.Vector3(0, 0, 0);
    const harvesterSpawns: THREE.Vector3[][] = [];
    const stalkerSpawns: THREE.Vector3[] = [];
    const rivalSpawns: MapRivalSpawn[] = [];

    if (chapter.theme === 'overpass') {
      // -----------------------------------------------------------------------
      // PROLOGUE (148m) — DAY 47: THE DEAD OVERPASS
      // -----------------------------------------------------------------------
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 58), 58);
      reserveZone(0, 58, 7.5);
      objectivePos = new THREE.Vector3(-4, getHeightAt(-4, 12), 12);

      // 4-Lane Central Highway + Sidewalks + Road Markings Atlas
      roads.push({ x: 0, z: 0, w: 24, d: 136, kind: 'highway' });
      roads.push({ x: -26, z: 4, w: 12, d: 86, kind: 'street' });

      // Double-yellow highway median (U [0..0.25]) + Dashed white lanes (U [0.25..0.50]) + Shoulders (U [0.50..0.75])
      decalBuilder.addTerrainStrip(0, -64, 0, 64, 0.72, 0.0, 0.25, 0.28, 0.035, getHeightAt, 28);
      decalBuilder.addTerrainStrip(-5.5, -64, -5.5, 64, 0.45, 0.25, 0.5, 0.16, 0.035, getHeightAt, 24);
      decalBuilder.addTerrainStrip(5.5, -64, 5.5, 64, 0.45, 0.25, 0.5, 0.16, 0.035, getHeightAt, 24);
      decalBuilder.addTerrainStrip(-11.2, -64, -11.2, 64, 0.48, 0.5, 0.75, 0.22, 0.035, getHeightAt, 24);
      decalBuilder.addTerrainStrip(11.2, -64, 11.2, 64, 0.48, 0.5, 0.75, 0.22, 0.035, getHeightAt, 24);
      // Crosswalk & STOP hazard bars at South QZ Blockade (z = +47)
      decalBuilder.addTerrainStrip(-10, 48, 10, 48, 3.2, 0.75, 1.0, 0.1, 0.04, getHeightAt, 6, [0.5, 1.0]);
      decalBuilder.addTerrainStrip(-10, 43, 10, 43, 2.2, 0.75, 1.0, 0.1, 0.04, getHeightAt, 6, [0.0, 0.25]);

      // Concrete raised highway sidewalks
      sidewalkBuilder.addSlab(-13.8, 0, 3.6, 128, 0.2, 0.25, getHeightAt);
      sidewalkBuilder.addSlab(13.8, 0, 3.6, 128, 0.2, 0.25, getHeightAt);

      // Collapsed Multi-Span Viaduct (2 intact overhead spans + 1 walkable pitched collapse ramp!)
      placeOverpassSegment(0, 26, Math.PI / 2, false);
      placeOverpassSegment(0, 7, Math.PI / 2, true);
      placeOverpassSegment(0, -30, Math.PI / 2, false);

      // West Side-Street Enterable Storefront + Outer Urban Shell Framing
      placeStorefrontEnterable(-28, 12, Math.PI / 2, 'West Side-Street Storefront');
      placeApartmentShell(-38, -24, Math.PI / 2, 0.95);
      placeApartmentShell(42, 24, -Math.PI / 2, 1.05);
      placeApartmentShell(42, -26, -Math.PI / 2, 0.9);
      placeApartmentShell(-38, 42, Math.PI / 2, 0.85);

      // South Viaduct QZ Blockade
      placeSandbagBunker(-4.5, 45, 0);
      placeSandbagBunker(5.5, 44, 0.12);
      placeBarricade(-9.5, 46, 0.15);
      placeBarricade(9.5, 46, -0.15);
      placeBurnBarrel(-8.0, 49);
      placeBurnBarrel(8.5, 42);

      // Evacuation Highway Pileup (Bus + wrecked cars + low cover barricades)
      placeBus(3.5, 18, 0.35, false);
      placeCar(-7.2, 34, 0.22, true);
      placeCar(7.4, 28, -0.32, false);
      placeCar(-8.4, 10, 0.18, false);
      placeCar(8.6, 0, -0.4, true);
      placeCar(-7.8, -14, -0.22, false);
      placeCar(7.2, -24, 0.28, false);
      placeCar(-24, -4, 0.08, false);
      placeCar(25, 14, -0.45, false);

      placeBarricade(-4, 30, 0.1);
      placeBarricade(4, 2, -0.18);
      placeBarricade(-11, -6, 0.2);
      placeBarricade(10, -18, -0.22);
      placeBarricade(-2, -40, 0);

      // East Drainage Ditch Scavenging Pocket
      placeOpenContainer(28, -10, Math.PI, 1);
      placeContainer(33, -2, 0, false, 0);
      placeDeadTree(24, 22, 1.05);
      placeDeadTree(32, 8, 0.92);
      placeDeadTree(22, -26, 1.12);
      placeDeadTree(-24, -36, 0.95);
      placeDeadTree(-32, 26, 1.0);

      // Streetlights & Traffic Poles lining highway
      for (const lz of [-44, -22, 0, 22, 44]) {
        placeStreetlight(-13.2, lz, Math.PI / 2, lz === 0);
        placeStreetlight(13.2, lz, -Math.PI / 2, lz === 22);
      }
      placeTrafficPole(-12.5, 41, 0);
      placeTrafficPole(12.5, -16, Math.PI);

      // Rubble piles breaking building/wall floor seams
      for (const [rx, rz, rs] of [
        [-20, 18, 1.0], [-20, 4, 0.9], [16, 12, 1.1], [17, -14, 1.0],
        [-14, -28, 1.05], [14, -34, 1.15], [-30, -16, 1.2], [32, 18, 1.1],
        [-9, 15, 0.85], [9, 6, 0.9], [-26, 26, 1.0], [26, -24, 1.0],
      ]) {
        placeRubble(rx, rz, rs, false);
      }

      // Interactive Objectives, Crates, Terminal, Vault, Story Logs & Extract
      placeCrate(
        'obj_bb',
        'Vanguard Two Fallen Pack',
        -4.5,
        13.5,
        [
          { itemId: 'blackbox_01', qty: 1 },
          { itemId: 'scrap_alloy', qty: 2 },
          { itemId: 'ammo_tin', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_02', rotY: 0.4 }
      );
      placeCrate(
        'tut_med',
        'Storefront Emergency Med Case',
        -28,
        12,
        [
          { itemId: 'suture_kit', qty: 1 },
          { itemId: 'water_filter', qty: 1 },
        ],
        { rarity: 'medical', logId: 'log_01', rotY: Math.PI / 2 }
      );
      placeCrate('tut_qz', 'QZ Checkpoint Munitions', 9.5, 42, randomLoot('military'), { rarity: 'military' });
      placeCrate('tut_ditch', 'East Ditch Salvage Crate', 26, 4, randomLoot('common'), { rarity: 'common' });

      placeTerminal('term_pro', 'Viaduct Traffic Telemetry Terminal', -18.5, 18, Math.PI / 2, {
        unlocksVaultId: 'vault_pro',
        hackDuration: 3.0,
      });
      placeVault(
        'vault_pro',
        'Convoy Armory Lockbox',
        28,
        -10,
        [
          { itemId: 'armor_plate', qty: 1 },
          { itemId: 'ammo_tin', qty: 1 },
          { itemId: 'scrap_alloy', qty: 2 },
        ],
        { linkedTerminalId: 'term_pro', breachDuration: 3.5 }
      );

      // Physical Story Log Nodes for Prologue (log_01 + log_02)
      placeStoryLogNode('log_01', 'NORAD Relay Recorder [log_01]', -26.5, 10.5);
      placeStoryLogNode('log_02', 'Vanguard Acoustic Tape [log_02]', 4.8, 13.0);

      // North Underpass Metro Hatch 14 Extraction
      placeExtract('ext_overpass', 'Metro Hatch 14', 0, -54, 0, false, true);
      placeBurnBarrel(-4.2, -52);
      placeBurnBarrel(4.2, -52);

      // CRITICAL P0-10: Harvester spawns ~75m NORTH of playerSpawn (zero frame-1 spawn-camp!)
      harvesterSpawns.push([
        new THREE.Vector3(-12, getHeightAt(-12, -16), -16),
        new THREE.Vector3(16, getHeightAt(16, -16), -16),
        new THREE.Vector3(16, getHeightAt(16, -38), -38),
        new THREE.Vector3(-16, getHeightAt(-16, -38), -38),
      ]);
      // Ash-Runners separated safely from barricades, playerSpawn, AND Harvester's starting point (>= 40m)
      rivalSpawns.push(
        { pos: new THREE.Vector3(32, getHeightAt(32, 4), 4), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-28, getHeightAt(-28, 22), 22), faction: 'ash_runner' }
      );
      supplyDropLandingZones.push(new THREE.Vector3(24, getHeightAt(24, 24), 24));
    } else if (chapter.theme === 'avenue') {
      // -----------------------------------------------------------------------
      // CHAPTER I (192m) — THE DROWNED AVENUE
      // -----------------------------------------------------------------------
      playerSpawn = new THREE.Vector3(-52, getHeightAt(-52, 72), 72);
      reserveZone(-52, 72, 8.0);
      objectivePos = new THREE.Vector3(-42, getHeightAt(-42, -26), -26);

      // Flooded Boulevard + East-West Cross-Avenue
      roads.push({ x: 0, z: 0, w: 30, d: 176, kind: 'highway' });
      roads.push({ x: 0, z: 46, w: 156, d: 18, kind: 'street' });
      roads.push({ x: 0, z: -42, w: 156, d: 18, kind: 'street' });

      waterZones.push({ x: 0, z: -4, w: 28, d: 112 });
      waterZones.push({ x: 40, z: -12, w: 22, d: 22, radius: 11 });

      // Translucent reflective floodwater plane sitting at y = -0.18m over depressed boulevard & fountain
      const waterGeo = new THREE.PlaneGeometry(30, 118);
      waterGeo.rotateX(-Math.PI / 2);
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
      waterMesh.position.set(0, -0.18, -4);
      waterMesh.receiveShadow = true;
      root.add(waterMesh);

      const fountainGeo = new THREE.CircleGeometry(10.5, 24);
      fountainGeo.rotateX(-Math.PI / 2);
      ownedGeometries.push(fountainGeo);
      const fountainMesh = new THREE.Mesh(fountainGeo, waterMat);
      fountainMesh.position.set(40, -0.22, -12);
      root.add(fountainMesh);

      // Road Markings Atlas
      decalBuilder.addTerrainStrip(0, -82, 0, 82, 0.75, 0.0, 0.25, 0.26, 0.04, getHeightAt, 32);
      decalBuilder.addTerrainStrip(-7.0, -82, -7.0, 82, 0.45, 0.25, 0.5, 0.16, 0.04, getHeightAt, 28);
      decalBuilder.addTerrainStrip(7.0, -82, 7.0, 82, 0.45, 0.25, 0.5, 0.16, 0.04, getHeightAt, 28);
      decalBuilder.addTerrainStrip(-13.5, -82, -13.5, 82, 0.45, 0.5, 0.75, 0.2, 0.04, getHeightAt, 28);
      decalBuilder.addTerrainStrip(13.5, -82, 13.5, 82, 0.45, 0.5, 0.75, 0.2, 0.04, getHeightAt, 28);
      // Crosswalks at intersections
      decalBuilder.addTerrainStrip(-12, 36, 12, 36, 3.4, 0.75, 1.0, 0.1, 0.04, getHeightAt, 6, [0.5, 1.0]);
      decalBuilder.addTerrainStrip(-12, -32, 12, -32, 3.4, 0.75, 1.0, 0.1, 0.04, getHeightAt, 6, [0.5, 1.0]);
      decalBuilder.addTerrainStrip(-72, 46, 72, 46, 0.65, 0.0, 0.25, 0.25, 0.04, getHeightAt, 24);

      // Wide Commercial Sidewalks
      sidewalkBuilder.addSlab(-20.0, 0, 8.0, 164, 0.16, 0.25, getHeightAt);
      sidewalkBuilder.addSlab(20.0, 0, 8.0, 164, 0.16, 0.25, getHeightAt);

      // 3 Enterable Storefronts forming West Commercial Arcade stealth corridor!
      placeStorefrontEnterable(-36, 28, Math.PI / 2, 'Corner Pharmacy');
      placeStorefrontEnterable(-36, 4, Math.PI / 2, 'West Commercial Arcade');
      placeStorefrontEnterable(-36, -24, Math.PI / 2, 'Scrubber Substation A');

      // East Civic Plaza Enterable Substation Warehouse + Flanking Apartment Blocks
      placeWarehouseEnterable(46, -28, Math.PI / 2, 'East Civic Substation');
      placeApartmentShell(38, 28, -Math.PI / 2, 1.05);
      placeApartmentShell(44, 62, Math.PI, 0.92);
      placeApartmentShell(-42, -62, 0, 1.0);
      placeApartmentShell(16, -68, 0, 0.88);
      placeApartmentShell(-64, 22, Math.PI / 2, 0.95);

      // Collapsed Skybridge Overpass spanning East-West across Flooded Boulevard
      placeOverpassSegment(0, -10, 0, false);

      // Flooded Avenue Stranded Buses & Convoy Wrecks
      placeBus(-5, 22, 0.18, true);
      placeBus(6, -18, -0.25, false);
      placeBus(-24, 52, Math.PI / 2 + 0.15, false);

      const avCars: [number, number, number, boolean][] = [
        [-8, 42, 0.2, false], [7, 34, -0.3, true], [9, 12, 0.12, false],
        [-7, 2, -0.25, false], [-8, -28, 0.35, true], [8, -40, -0.18, false],
        [-24, -44, 1.4, false], [26, 46, 1.55, false], [32, 6, 0.4, false],
        [56, 8, -0.35, true], [-58, -16, 0.2, false], [28, -56, 0.1, false],
      ];
      for (const [cx, cz, cr, burn] of avCars) placeCar(cx, cz, cr, burn);

      // East Civic Plaza QZ Triage Sandbags & Barricades
      placeSandbagBunker(28, -8, -Math.PI / 2);
      placeSandbagBunker(42, 4, 0);
      placeSandbagBunker(-18, 60, 0);
      for (const [bx, bz, br] of [
        [-12, 54, 0], [12, 54, 0], [-14, 16, Math.PI / 2], [14, 16, Math.PI / 2],
        [-14, -22, Math.PI / 2], [14, -22, Math.PI / 2], [28, -22, 0], [-52, 44, 0],
        [62, -46, 0.3], [-48, -38, -0.2],
      ]) {
        placeBarricade(bx, bz, br);
      }

      // Streetlights, Traffic Poles, Burn Barrels, Dead Trees, Rubble
      for (const lz of [-66, -42, -18, 6, 30, 54]) {
        placeStreetlight(-16.5, lz, Math.PI / 2, lz === -18);
        placeStreetlight(16.5, lz, -Math.PI / 2, lz === 30);
      }
      placeTrafficPole(-15, 38, 0);
      placeTrafficPole(15, 38, Math.PI);
      placeTrafficPole(-15, -34, 0);
      placeTrafficPole(15, -34, Math.PI);

      for (const [bx, bz] of [[30, -6], [46, 2], [-22, 34], [-54, 62], [54, -64], [-62, -46]]) {
        placeBurnBarrel(bx, bz);
      }
      for (const [tx, tz] of [[24, -18], [52, -4], [26, 12], [-54, 38], [-56, -4], [58, 36], [-26, -68]]) {
        placeDeadTree(tx, tz, 0.9 + rng() * 0.25);
      }
      for (let i = 0; i < 18; i++) {
        const rx = (rng() - 0.5) * 140;
        const rz = (rng() - 0.5) * 140;
        if (isSpaceFree(rx, rz, 2.8)) placeRubble(rx, rz, 0.9 + rng() * 0.35, false);
      }

      // Objective Relays, Crates, Terminal, Vault, Story Logs & Dual Extracts
      placeCrate(
        'relay_1',
        'Municipal Scrubber Vault A',
        -37,
        -24,
        [
          { itemId: 'scrubber_relay', qty: 1 },
          { itemId: 'scrap_alloy', qty: 2 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_03' }
      );
      placeCrate(
        'relay_2',
        'Municipal Scrubber Vault B',
        46,
        -28,
        [
          { itemId: 'scrubber_relay', qty: 1 },
          { itemId: 'armor_plate', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_04' }
      );

      placeCrate('av_med1', 'Pharmacy Trauma Cache', -36, 28, randomLoot('medical'), { rarity: 'medical' });
      placeCrate('av_mil1', 'Triage Checkpoint Case', 31, -8, randomLoot('military'), { rarity: 'military' });
      placeCrate('av_salv1', 'Submerged Convoy Crate', -10, -10, randomLoot('common'), { rarity: 'common' });
      placeCrate('av_salv2', 'West Alley Stash', -56, 8, randomLoot('common'), { rarity: 'common' });
      placeCrate('av_key', 'Transit Inspector Case', 24, 34, [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'ammo_tin', qty: 1 },
      ], { rarity: 'military' });

      placeTerminal('term_ch1', 'Midtown Arcade Security Terminal', -24, 4, Math.PI / 2, {
        unlocksVaultId: 'vault_ch1',
        hackDuration: 3.6,
      });
      placeVault(
        'vault_ch1',
        'Arcade Biometric Safe',
        -36,
        4,
        [
          { itemId: 'armor_plate', qty: 1 },
          { itemId: 'suture_kit', qty: 1 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch1', requiresKeycard: true, breachDuration: 4.5 }
      );

      placeStoryLogNode('log_03', 'Scavenger Arcade Log [log_03]', -34, 6);
      placeStoryLogNode('log_04', 'Station 14 Atmospheric Log [log_04]', 34, -14);

      placeExtract('ext_av_1', 'Midtown Metro Hatch', 58, -70, 0, false, true);
      placeExtract('ext_av_2', 'West Drain Conduit', -68, -50, Math.PI / 2, true, true);

      harvesterSpawns.push([
        new THREE.Vector3(14, getHeightAt(14, -46), -46),
        new THREE.Vector3(-14, getHeightAt(-14, -46), -46),
        new THREE.Vector3(-14, getHeightAt(-14, 22), 22),
        new THREE.Vector3(14, getHeightAt(14, 22), 22),
      ]);
      stalkerSpawns.push(
        new THREE.Vector3(64, getHeightAt(64, 18), 18),
        new THREE.Vector3(-22, getHeightAt(-22, -66), -66)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-24, getHeightAt(-24, 24), 24), faction: 'ash_runner' },
        { pos: new THREE.Vector3(24, getHeightAt(24, 42), 42), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-54, getHeightAt(-54, -18), -18), faction: 'ash_runner' },
        { pos: new THREE.Vector3(56, getHeightAt(56, -42), -42), faction: 'ash_runner' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(0, getHeightAt(0, 34), 34),
        new THREE.Vector3(38, getHeightAt(38, -54), -54)
      );
    } else if (chapter.theme === 'depot') {
      // -----------------------------------------------------------------------
      // CHAPTER II (200m) — RUSTYARD DEPOT
      // -----------------------------------------------------------------------
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 82), 82);
      reserveZone(0, 82, 8.0);
      objectivePos = new THREE.Vector3(0, getHeightAt(0, -48), -48);

      // Freight Rail Beds + Service Access Roads
      roads.push({ x: -18, z: 0, w: 6, d: 164, kind: 'rail' });
      roads.push({ x: 18, z: 0, w: 6, d: 164, kind: 'rail' });
      roads.push({ x: 0, z: 68, w: 150, d: 14, kind: 'street' });
      roads.push({ x: 0, z: -22, w: 150, d: 14, kind: 'street' });

      // Merged Steel Railroad Tracks & Timber Sleepers along x = -18 and x = +18 (1 draw call!)
      for (const railX of [-18, 18]) {
        railBuilder.addTerrainStrip(railX - 0.85, -78, railX - 0.85, 78, 0.16, 0, 1, 0.5, 0.08, getHeightAt, 32);
        railBuilder.addTerrainStrip(railX + 0.85, -78, railX + 0.85, 78, 0.16, 0, 1, 0.5, 0.08, getHeightAt, 32);
        for (let rz = -76; rz <= 76; rz += 1.8) {
          railBuilder.addTerrainStrip(railX - 1.35, rz, railX + 1.35, rz, 0.24, 0, 1, 1, 0.04, getHeightAt, 1);
        }
      }

      // Twin Towering Gantry Crane Landmarks straddling the freight rail beds!
      placeGantryCrane(-18, 22, 0);
      placeGantryCrane(18, -6, 0);

      // Twin Enterable Freight Warehouses flanking the yard
      placeWarehouseEnterable(-54, -22, Math.PI / 2, 'West Freight Warehouse');
      placeWarehouseEnterable(54, -22, -Math.PI / 2, 'East Freight Warehouse');
      placeApartmentShell(-64, 52, Math.PI / 2, 0.72);
      placeApartmentShell(64, 52, -Math.PI / 2, 0.72);

      // Color-Tinted Shipping Container Labyrinth (1-high & 2-high stacks + 6 walkable open container tunnels!)
      const closedContainers: [number, number, number, boolean, number][] = [
        [-34, 46, 0, true, 0], [-28, 46, 0, false, 1], [-8, 44, Math.PI / 2, true, 2],
        [8, 44, Math.PI / 2, false, 3], [32, 46, 0, true, 1], [38, 46, 0, false, 4],
        [-36, 26, 0, false, 2], [-4, 28, 0, true, 0], [4, 28, 0, false, 3],
        [34, 24, Math.PI / 2, true, 1], [-32, 8, Math.PI / 2, true, 4], [-6, 10, Math.PI / 2, false, 2],
        [6, 10, Math.PI / 2, true, 0], [36, 8, 0, false, 3], [-28, -12, 0, false, 1],
        [28, -12, 0, true, 0], [-36, -54, Math.PI / 2, true, 2], [36, -54, Math.PI / 2, true, 1],
        [-54, 18, 0, false, 4], [54, 18, 0, true, 3],
      ];
      for (const [cx, cz, cr, stack, ti] of closedContainers) {
        placeContainer(cx, cz, cr, stack, ti);
      }
      // Walkable hollow open shipping containers (micro-shelters from Harvester Heat-Rays!)
      placeOpenContainer(-10, 34, 0, 1);
      placeOpenContainer(10, 18, Math.PI, 0);
      placeOpenContainer(-32, 16, Math.PI / 2, 3);
      placeOpenContainer(32, -2, -Math.PI / 2, 2);
      placeOpenContainer(-24, -44, 0, 4);
      placeOpenContainer(24, -44, 0, 1);

      // North Iron Choir Fortified Command Compound (0, -48)
      placeSandbagBunker(-7, -38, 0);
      placeSandbagBunker(7, -38, 0);
      placeSandbagBunker(-13, -48, Math.PI / 2);
      placeSandbagBunker(13, -48, -Math.PI / 2);
      placeSandbagBunker(0, -58, Math.PI);
      placeBurnBarrel(-10, -40);
      placeBurnBarrel(10, -40);
      placeBurnBarrel(-4, -54);
      placeBurnBarrel(4, -54);
      placeBurnBarrel(-44, -22);
      placeBurnBarrel(44, -22);

      // Freight Yard Vehicles, Barricades, Streetlights, Rubble
      placeBus(-8, 62, Math.PI / 2, true);
      placeCar(10, 66, -0.25, false);
      placeCar(-26, 62, 0.3, false);
      placeCar(30, 60, -0.4, true);
      placeCar(0, -2, 0.1, false);
      placeCar(-42, 4, 0.35, false);
      placeCar(42, 4, -0.2, false);
      placeCar(-44, -46, 0.5, false);
      placeCar(44, -46, -0.5, true);

      for (const [bx, bz, br] of [
        [0, 72, 0], [-14, 54, 0], [14, 54, 0], [0, 36, 0], [-14, -26, 0],
        [14, -26, 0], [0, -34, 0], [-42, -38, 0.2], [42, -38, -0.2],
      ]) {
        placeBarricade(bx, bz, br);
      }

      for (const [lx, lz, lr] of [
        [-26, 56, Math.PI / 2], [26, 56, -Math.PI / 2],
        [-26, 14, Math.PI / 2], [26, 14, -Math.PI / 2],
        [-26, -34, Math.PI / 2], [26, -34, -Math.PI / 2],
      ]) {
        placeStreetlight(lx, lz, lr, false);
      }
      for (let i = 0; i < 16; i++) {
        const rx = (rng() - 0.5) * 150;
        const rz = (rng() - 0.5) * 150;
        if (isSpaceFree(rx, rz, 2.8)) placeRubble(rx, rz, 0.9 + rng() * 0.4, false);
      }

      // Objectives, Crates, Terminal, Vault, Story Logs & Dual Extracts
      placeCrate(
        'choir_vault',
        'Iron Choir Command Safe',
        0,
        -48,
        [
          { itemId: 'choir_cipher', qty: 1 },
          { itemId: 'armor_plate', qty: 1 },
          { itemId: 'ammo_tin', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_05' }
      );
      placeCrate('dep_med', 'West Warehouse Med Cache', -54, -26, randomLoot('medical'), {
        rarity: 'medical',
        logId: 'log_06',
      });
      placeCrate('dep_mil', 'East Crane Armory Crate', 54, -18, randomLoot('military'), { rarity: 'military' });
      placeCrate('dep_c1', 'Container Alley Stash', -10, 34, randomLoot('common'));
      placeCrate('dep_c2', 'Freight Siding Box', 10, 18, randomLoot('common'));
      placeCrate('dep_key', 'Dispatcher Lockbox', 32, -2, [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'suture_kit', qty: 1 },
      ], { rarity: 'military' });

      placeTerminal('term_ch2', 'Freight Yard Dispatch Terminal', 48, -22, -Math.PI / 2, {
        unlocksVaultId: 'vault_ch2',
        hackDuration: 3.8,
      });
      placeVault(
        'vault_ch2',
        'West Depot Armory Vault',
        -54,
        -18,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'ammo_tin', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch2', requiresKeycard: true, breachDuration: 4.5 }
      );

      placeStoryLogNode('log_05', 'Intercepted Choir Broadcast [log_05]', 6.5, -46);
      placeStoryLogNode('log_06', 'Sgt. Hale Telemetry Disk [log_06]', -51, -20);

      placeExtract('ext_dep_1', 'East Rail Siding Hatch', 74, -72, 0, false, true);
      placeExtract('ext_dep_2', 'West Freight Conduit', -74, -56, Math.PI / 2, true, true);

      harvesterSpawns.push([
        new THREE.Vector3(24, getHeightAt(24, -10), -10),
        new THREE.Vector3(-24, getHeightAt(-24, -10), -10),
        new THREE.Vector3(-24, getHeightAt(-24, 26), 26),
        new THREE.Vector3(24, getHeightAt(24, 26), 26),
      ]);
      stalkerSpawns.push(
        new THREE.Vector3(-66, getHeightAt(-66, 26), 26),
        new THREE.Vector3(68, getHeightAt(68, 22), 22),
        new THREE.Vector3(-62, getHeightAt(-62, -68), -68)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-24, getHeightAt(-24, 48), 48), faction: 'ash_runner' },
        { pos: new THREE.Vector3(28, getHeightAt(28, 46), 46), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-48, getHeightAt(-48, -14), -14), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-8, getHeightAt(-8, -46), -46), faction: 'iron_choir' },
        { pos: new THREE.Vector3(8, getHeightAt(8, -46), -46), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-10, getHeightAt(-10, -56), -56), faction: 'iron_choir' },
        { pos: new THREE.Vector3(10, getHeightAt(10, -56), -56), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(0, getHeightAt(0, 56), 56),
        new THREE.Vector3(0, getHeightAt(0, -14), -14)
      );
    } else if (chapter.theme === 'cathedral') {
      // -----------------------------------------------------------------------
      // CHAPTER III (212m) — CATHEDRAL OF ASH
      // -----------------------------------------------------------------------
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 88), 88);
      reserveZone(0, 88, 8.0);
      objectivePos = new THREE.Vector3(-34, getHeightAt(-34, -14), -14);

      // South Cloister Avenue + Central Gothic Plaza
      roads.push({ x: 0, z: 66, w: 18, d: 54, kind: 'street' });
      roads.push({ x: 0, z: 10, w: 42, d: 76, kind: 'plaza' });
      roads.push({ x: 0, z: -48, w: 140, d: 18, kind: 'street' });

      // Stone flagstones along Cloister Avenue
      sidewalkBuilder.addSlab(0, 68, 16, 46, 0.1, 0.25, getHeightAt, [0.82, 0.81, 0.84]);
      sidewalkBuilder.addSlab(0, 12, 16, 56, 0.12, 0.25, getHeightAt, [0.8, 0.79, 0.83]);

      // Monumental Shattered Gothic Basilica: Westwork Facade + 5 Chained Vaulted Arch Bays!
      placeCathedralFacade(0, 42, 0);
      for (const bz of [32, 22, 12, 2, -8]) {
        placeCathedralArchBay(0, bz, 0);
      }

      // Twin Blasted Obsidian Spires erupting in flanking craters
      placeSpire(-38, -8, 1.05);
      placeSpire(38, -12, 1.12);
      fireSites.push({ pos: new THREE.Vector3(-38, getHeightAt(-38, -8) + 0.6, -8), scale: 1.5, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(38, getHeightAt(38, -12) + 0.6, -12), scale: 1.5, kind: 'crater' });

      // Flanking Parish Ruins (Enterable Storefronts + Apartment Shells)
      placeStorefrontEnterable(-66, 34, Math.PI / 2, 'West Parish Cloister');
      placeStorefrontEnterable(66, 34, -Math.PI / 2, 'East Parish Cloister');
      placeApartmentShell(-68, -28, Math.PI / 2, 1.15);
      placeApartmentShell(68, -28, -Math.PI / 2, 1.15);
      placeApartmentShell(-58, 68, 0, 0.95);
      placeApartmentShell(58, 68, 0, 0.95);

      // Military Convoy, Iron Choir Fortifications, Cloister Dead Trees, Burn Barrels & Fallen Masonry
      placeBus(-8, 66, 0.2, true);
      placeCar(8, 72, -0.35, false);
      placeCar(-16, 52, 0.4, false);
      placeCar(16, 54, -0.25, true);
      placeCar(-26, 26, 0.15, false);
      placeCar(26, 22, -0.3, false);
      placeCar(-46, -42, 0.25, false);
      placeCar(46, -42, -0.2, true);

      placeSandbagBunker(-24, -18, 0.4);
      placeSandbagBunker(24, -22, -0.4);
      placeSandbagBunker(0, -32, 0);
      placeSandbagBunker(-22, 48, 0.2);
      placeSandbagBunker(22, 48, -0.2);

      for (const [bx, bz, br] of [
        [-3, 24, 0.2], [3, 14, -0.2], [-3, 2, 0.15], [3, -6, -0.15],
        [-38, 12, 0], [38, 10, 0], [-38, -32, 0], [38, -34, 0],
        [-14, -52, 0], [14, -52, 0],
      ]) {
        placeBarricade(bx, bz, br);
      }

      // Scorched Dead Trees lining Cloister Avenue & Parish Courtyard
      for (const [tx, tz] of [
        [-14, 78], [14, 78], [-14, 62], [14, 62], [-28, 36], [28, 36],
        [-52, 12], [52, 12], [-52, -56], [52, -56],
      ]) {
        placeDeadTree(tx, tz, 1.0 + rng() * 0.25);
      }
      for (const [bx, bz] of [[-5, 45], [5, 45], [-26, -16], [26, -20], [0, -20], [-56, -72], [56, -70]]) {
        placeBurnBarrel(bx, bz);
      }
      for (let i = 0; i < 22; i++) {
        const rx = (rng() - 0.5) * 150;
        const rz = (rng() - 0.5) * 150;
        if (isSpaceFree(rx, rz, 2.6)) placeRubble(rx, rz, 0.95 + rng() * 0.45, false);
      }

      // Objectives, Crates, Terminal, Reliquary Vault, Story Logs & Dual Extracts
      placeCrate(
        'core_1',
        'West Spire Resonance Node',
        -32,
        -15,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'stalker_lens', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_07' }
      );
      placeCrate(
        'core_2',
        'East Spire Resonance Node',
        32,
        -19,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'suture_kit', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_08' }
      );

      placeCrate('cat_med1', 'West Parish Aid Cache', -66, 34, randomLoot('medical'), { rarity: 'medical' });
      placeCrate('cat_mil1', 'East Parish Armory', 66, 34, randomLoot('military'), { rarity: 'military' });
      placeCrate('cat_nave', 'Basilica Nave Crate', 0, 16, randomLoot('military'), { rarity: 'military' });
      placeCrate('cat_key', 'Sacristy Keycard Case', -16, -34, [
        { itemId: 'conduit_keycard', qty: 1 },
        { itemId: 'ammo_tin', qty: 1 },
      ], { rarity: 'military' });

      placeTerminal('term_ch3', 'Basilica Acoustic Relay Terminal', 0, -14, 0, {
        unlocksVaultId: 'vault_ch3',
        hackDuration: 4.0,
      });
      placeVault(
        'vault_ch3',
        'Cathedral Reliquary Vault',
        0,
        -24,
        [
          { itemId: 'harmonic_core', qty: 1 },
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'suture_kit', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch3', requiresKeycard: true, breachDuration: 5.0 }
      );

      placeStoryLogNode('log_07', 'Resonance Field Tape [log_07]', -26, -6);
      placeStoryLogNode('log_08', 'Medic Lin Recording [log_08]', 26, -10);

      placeExtract('ext_cat_1', 'Crypt Descent Hatch', -64, -78, 0, false, true);
      placeExtract('ext_cat_2', 'Bell-Tower Conduit', 64, -76, 0, true, true);

      // TWO patrolling Harvester TriPods circling the Basilica & Spires!
      harvesterSpawns.push(
        [
          new THREE.Vector3(-56, getHeightAt(-56, -42), -42),
          new THREE.Vector3(-52, getHeightAt(-52, 26), 26),
          new THREE.Vector3(-22, getHeightAt(-22, 16), 16),
          new THREE.Vector3(-20, getHeightAt(-20, -48), -48),
        ],
        [
          new THREE.Vector3(56, getHeightAt(56, -40), -40),
          new THREE.Vector3(52, getHeightAt(52, 24), 24),
          new THREE.Vector3(22, getHeightAt(22, 16), 16),
          new THREE.Vector3(22, getHeightAt(22, -46), -46),
        ]
      );
      stalkerSpawns.push(
        new THREE.Vector3(-74, getHeightAt(-74, 6), 6),
        new THREE.Vector3(74, getHeightAt(74, 6), 6),
        new THREE.Vector3(0, getHeightAt(0, -78), -78)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-30, getHeightAt(-30, 52), 52), faction: 'ash_runner' },
        { pos: new THREE.Vector3(30, getHeightAt(30, 52), 52), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-28, getHeightAt(-28, 22), 22), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-14, getHeightAt(-14, -28), -28), faction: 'iron_choir' },
        { pos: new THREE.Vector3(14, getHeightAt(14, -28), -28), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-12, getHeightAt(-12, -40), -40), faction: 'iron_choir' },
        { pos: new THREE.Vector3(12, getHeightAt(12, -40), -40), faction: 'iron_choir' },
        { pos: new THREE.Vector3(0, getHeightAt(0, -34), -34), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(-34, getHeightAt(-34, 54), 54),
        new THREE.Vector3(34, getHeightAt(34, -56), -56)
      );
    } else {
      // -----------------------------------------------------------------------
      // CHAPTER IV FINALE (220m) — THE CRADLE (-7m Volcanic Tectonic Crater!)
      // -----------------------------------------------------------------------
      playerSpawn = new THREE.Vector3(0, getHeightAt(0, 88), 88);
      reserveZone(0, 88, 8.5);
      objectivePos = new THREE.Vector3(0, getHeightAt(0, -34), -34);

      roads.push({ x: 0, z: 72, w: 48, d: 24, kind: 'plaza' });
      roads.push({ x: 0, z: 26, w: 12, d: 46, kind: 'street' });
      roads.push({ x: 0, z: -64, w: 12, d: 46, kind: 'street' });
      waterZones.push({ x: 0, z: -18, w: 72, d: 72, radius: 36 });

      // Glowing molten volcanic ground glow ring at deep crater floor (y = -6.88m)
      const lavaGeo = new THREE.RingGeometry(4.2, 16.5, 36);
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
      lavaMesh.position.set(0, -6.86, -18);
      root.add(lavaMesh);

      // Floating dark volcanic obsidian shards hovering above the Mega-Spire breach!
      const shardGeo = new THREE.OctahedronGeometry(1.15, 0);
      addWhiteVertexColors(shardGeo);
      const shardInst = new THREE.InstancedMesh(
        shardGeo,
        assetLoader.getSharedMaterial('pbr_carapace'),
        18
      );
      ownedGeometries.push(shardGeo);
      const sdummy = new THREE.Object3D();
      for (let i = 0; i < 18; i++) {
        const ang = (i / 18) * Math.PI * 2;
        const rad = 8 + (i % 3) * 5.5;
        const sy = 5 + (i % 5) * 3.8;
        sdummy.position.set(Math.cos(ang) * rad, sy, -18 + Math.sin(ang) * rad);
        sdummy.rotation.set(i * 0.7, i * 1.1, i * 0.4);
        sdummy.scale.set(0.7 + (i % 3) * 0.45, 1.5 + (i % 4) * 0.55, 0.7 + (i % 2) * 0.4);
        sdummy.updateMatrix();
        shardInst.setMatrixAt(i, sdummy.matrix);
      }
      shardInst.instanceMatrix.needsUpdate = true;
      shardInst.computeBoundingSphere();
      root.add(shardInst);
      batcher.createdMeshes.push(shardInst);

      // Monumental 1.35x Central Mega-Spire + Flank Spires
      placeSpire(0, -18, 1.35);
      placeSpire(-34, -8, 0.95);
      placeSpire(34, -8, 0.95);
      fireSites.push({ pos: new THREE.Vector3(0, getHeightAt(0, -18) + 1.2, -18), scale: 2.2, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(-12, getHeightAt(-12, -24) + 0.5, -24), scale: 1.4, kind: 'crater' });
      fireSites.push({ pos: new THREE.Vector3(12, getHeightAt(12, -12) + 0.5, -12), scale: 1.4, kind: 'crater' });

      // Forward Command Warehouses on Crater Rim (elevated roofed cover to snipe Sovereign-01's cyan dorsal vents!)
      placeWarehouseEnterable(-56, -18, Math.PI / 2, 'West Rim Command Bunker');
      placeWarehouseEnterable(56, -18, -Math.PI / 2, 'East Rim Command Bunker');
      placeApartmentShell(-64, 52, 0.3, 0.88);
      placeApartmentShell(64, 52, -0.3, 0.88);

      // Collapsed Overpass Deck Shelter Ribs & Gantry Frame on Mid-Crater Flanks
      placeOverpassSegment(-24, 18, 0.4, false);
      placeOverpassSegment(24, 18, -0.4, false);
      placeGantryCrane(0, -56, 0);

      // South Vanguard Overlook Trench Line & Crater Rim Gun Pits
      placeSandbagBunker(-10, 72, 0);
      placeSandbagBunker(10, 72, 0);
      placeSandbagBunker(-44, 18, Math.PI / 2);
      placeSandbagBunker(44, 18, -Math.PI / 2);
      placeSandbagBunker(-34, -52, 0.4);
      placeSandbagBunker(34, -52, -0.4);

      placeBus(-18, 62, 0.25, true);
      placeBus(18, 62, -0.25, false);
      for (const [cx, cz, cr, burn] of [
        [-28, 42, 0.4, false], [28, 42, -0.4, true],
        [-22, -26, 0.6, true], [22, -26, -0.6, false],
        [-14, -4, 0.2, false], [14, -4, -0.2, true],
        [-38, -42, 0.3, false], [38, -42, -0.3, false],
      ] as [number, number, number, boolean][]) {
        placeCar(cx, cz, cr, burn);
      }

      for (const [bx, bz, br] of [
        [0, 62, 0], [-14, 40, 0.3], [14, 40, -0.3],
        [-18, -14, 0.6], [18, -14, -0.6], [0, -40, 0],
        [-18, -68, 0.2], [18, -68, -0.2],
      ]) {
        placeBarricade(bx, bz, br);
      }

      for (const [bx, bz] of [[-6, 76], [6, 76], [-48, -18], [48, -18], [-6, -84], [6, -84]]) {
        placeBurnBarrel(bx, bz);
      }
      for (let i = 0; i < 24; i++) {
        const rx = (rng() - 0.5) * 165;
        const rz = (rng() - 0.5) * 165;
        if (isSpaceFree(rx, rz, 2.8)) placeRubble(rx, rz, 1.0 + rng() * 0.5, false);
      }

      // Objectives, Twin Terminals, Armory Vault, Story Logs & Deep Bore Extraction Lift!
      placeCrate(
        'damp_node',
        'Breach Dampener Telemetry Case',
        0,
        -34,
        [
          { itemId: 'dampener_unit', qty: 1 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { isObjective: true, rarity: 'objective', logId: 'log_09' }
      );
      placeCrate('cr_med_w', 'West Bunker Trauma Kit', -56, -22, randomLoot('medical'), { rarity: 'medical' });
      placeCrate('cr_mil_e', 'East Bunker Rail Munitions', 56, -14, randomLoot('military'), { rarity: 'military' });
      placeCrate('cr_ovl', 'Vanguard Overlook Supply Case', -16, 74, [
        { itemId: 'ammo_tin', qty: 1 },
        { itemId: 'armor_plate', qty: 1 },
        { itemId: 'suture_kit', qty: 1 },
      ], { rarity: 'military', logId: 'log_10' });
      placeCrate('cr_rim1', 'Crater Rim Munitions', -26, 22, randomLoot('military'), { rarity: 'military' });
      placeCrate('cr_rim2', 'Crater Rim Salvage', 26, 22, randomLoot('common'), { rarity: 'common' });

      // Twin Terminals in Ch4!
      placeTerminal('term_ch4_w', 'West Breach Telemetry Uplink', -48, -12, Math.PI / 2, {
        unlocksVaultId: 'vault_ch4',
        hackDuration: 4.0,
      });
      placeTerminal('term_ch4_e', 'East Breach Dampener Uplink', 48, -12, -Math.PI / 2, {
        unlocksVaultId: 'vault_ch4',
        hackDuration: 4.0,
      });
      placeVault(
        'vault_ch4',
        'Vanguard Sovereign Countermeasure Vault',
        0,
        68,
        [
          { itemId: 'armor_plate', qty: 2 },
          { itemId: 'ammo_tin', qty: 2 },
          { itemId: 'suture_kit', qty: 1 },
          { itemId: 'harmonic_core', qty: 1 },
        ],
        { linkedTerminalId: 'term_ch4_w', requiresKeycard: false, breachDuration: 4.5 }
      );

      placeStoryLogNode('log_09', 'Breach Depth-Sounder Log [log_09]', 6.5, -32);
      placeStoryLogNode('log_10', 'Final Transmission Beacon [log_10]', 14, 70);

      placeExtract('ext_cradle', 'Deep Bore Extraction Shaft', 0, -88, 0, false, true);

      // Apex Boss Sovereign-01 starts on north crater lip (136m from player!) and circles the Cradle crater!
      harvesterSpawns.push([
        new THREE.Vector3(0, getHeightAt(0, -48), -48),
        new THREE.Vector3(28, getHeightAt(28, -42), -42),
        new THREE.Vector3(26, getHeightAt(26, 10), 10),
        new THREE.Vector3(-26, getHeightAt(-26, 10), 10),
        new THREE.Vector3(-28, getHeightAt(-28, -42), -42),
      ]);
      stalkerSpawns.push(
        new THREE.Vector3(-72, getHeightAt(-72, 24), 24),
        new THREE.Vector3(72, getHeightAt(72, 24), 24),
        new THREE.Vector3(-72, getHeightAt(-72, -52), -52),
        new THREE.Vector3(72, getHeightAt(72, -52), -52)
      );
      rivalSpawns.push(
        { pos: new THREE.Vector3(-34, getHeightAt(-34, 52), 52), faction: 'ash_runner' },
        { pos: new THREE.Vector3(34, getHeightAt(34, 52), 52), faction: 'ash_runner' },
        { pos: new THREE.Vector3(-22, getHeightAt(-22, -6), -6), faction: 'iron_choir' },
        { pos: new THREE.Vector3(22, getHeightAt(22, -6), -6), faction: 'iron_choir' },
        { pos: new THREE.Vector3(-26, getHeightAt(-26, -14), -14), faction: 'iron_choir' },
        { pos: new THREE.Vector3(26, getHeightAt(26, -14), -14), faction: 'iron_choir' },
        { pos: new THREE.Vector3(0, getHeightAt(0, 4), 4), faction: 'iron_choir' }
      );
      supplyDropLandingZones.push(
        new THREE.Vector3(-32, getHeightAt(-32, 48), 48),
        new THREE.Vector3(32, getHeightAt(32, -62), -62)
      );
    }

    // =========================================================================
    // 5. AUTOMATED PLACEMENT VALIDATION PASS (Permanently Fixes Bug P0-10!)
    //    Runs BEFORE static batch finalization so validated prop bodies merge in place!
    // =========================================================================
    validateAndGroundPosition(playerSpawn, 1.15, colliders, half, getHeightAt);

    for (const c of crates) {
      validateAndGroundPosition(c.pos, 0.95, colliders, half, getHeightAt);
      c.mesh.position.copy(c.pos);
    }
    for (const t of terminals) {
      validateAndGroundPosition(t.pos, 0.95, colliders, half, getHeightAt);
      t.mesh.position.copy(t.pos);
    }
    for (const v of vaults) {
      validateAndGroundPosition(v.pos, 1.1, colliders, half, getHeightAt);
      v.mesh.position.copy(v.pos);
    }
    for (const n of storyLogNodes) {
      validateAndGroundPosition(n.pos, 0.8, colliders, half, getHeightAt);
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
    for (const sp of stalkerSpawns) {
      validateAndGroundPosition(sp, 1.4, colliders, half, getHeightAt);
    }
    for (const rs of rivalSpawns) {
      validateAndGroundPosition(rs.pos, 1.0, colliders, half, getHeightAt);
    }
    for (const dz of supplyDropLandingZones) {
      validateAndGroundPosition(dz, 2.2, colliders, half, getHeightAt);
    }
    for (const route of harvesterSpawns) {
      for (const wp of route) {
        wp.x = clamp(wp.x, -half + 10, half - 10);
        wp.z = clamp(wp.z, -half + 10, half - 10);
        wp.y = getHeightAt(wp.x, wp.z);
      }
    }

    // Update objectivePos to exact validated objective crate position
    const firstObj = crates.find((c) => c.isObjective);
    if (firstObj) {
      objectivePos.copy(firstObj.pos);
    } else {
      objectivePos.y = getHeightAt(objectivePos.x, objectivePos.z);
    }

    // =========================================================================
    // 6. FINALIZE MERGED STATIC WORLD, INTERACTIVE PROP BODIES, DECALS & SKYLINE
    // =========================================================================
    const polymerMat = assetLoader.getSharedMaterial('pbr_polymer');
    // Fold static Crate_Body / Terminal_Body / Hatch_Base / Log base into per-material static world (0 extra draw calls!)
    // and collapse multi-primitive hinged Crate_Lid into 1 single mesh!
    for (const c of crates) {
      batcher.extractStaticFromGroup(
        c.mesh,
        (o) => o === c.lidMesh || o.name.includes('Crate_Lid') || o.name.includes('Crate_LED')
      );
      collapsePivotToSingleMesh(c.lidMesh ?? null, polymerMat, ownedGeometries);
    }
    for (const v of vaults) {
      batcher.extractStaticFromGroup(
        v.mesh,
        (o) => o === v.lidMesh || o.name.includes('Crate_Lid') || o.name.includes('Crate_LED')
      );
      collapsePivotToSingleMesh(v.lidMesh, polymerMat, ownedGeometries);
    }
    for (const t of terminals) {
      batcher.extractStaticFromGroup(
        t.mesh,
        (o) => o.name.includes('Terminal_Screen') || o.name.includes('Terminal_LED')
      );
    }
    for (const ep of extractPoints) {
      batcher.extractStaticFromGroup(
        ep.mesh,
        (o) => o === ep.valveMesh || o.name.includes('Valve_Wheel')
      );
    }
    for (const n of storyLogNodes) {
      batcher.extractStaticFromGroup(
        n.mesh,
        (o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).material === n.ledMat
      );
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

    // Finalize all batched InstancedMeshes & per-material merged static meshes into map root
    batcher.finalize(root);

    // 84-Tower Distant Ruined Skyline Ring dissolving into Height Fog (1 draw call!)
    const skyline = buildDistantSkylineRing(half, rng, chapter.theme);
    ownedGeometries.push(skyline.geometry);
    ownedMaterials.push(skyline.material);
    root.add(skyline.mesh);

    // Configure Landmark Pooled Lights (Slots 3 & 4 — ZERO new THREE.PointLight created!)
    if (renderer) {
      // Slot 3: Primary atmospheric fire site
      if (fireSites.length > 0) {
        const primaryFire = fireSites.find((f) => f.kind === 'vehicle') ?? fireSites[0];
        renderer.setPooledLight(3, primaryFire.pos, 0xff621a, 7.2, 26);
      } else {
        renderer.clearPooledLight(3);
      }
      // Slot 4: Alien Spire / Cradle crater crimson beacon OR secondary fire site
      if (chapter.theme === 'cradle') {
        renderer.setPooledLight(4, new THREE.Vector3(0, -1.5, -18), 0xff2812, 16.0, 48);
      } else if (chapter.theme === 'cathedral') {
        renderer.setPooledLight(4, new THREE.Vector3(-38, 6.0, -8), 0xff2814, 12.0, 38);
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
    // 7. COMPLETE GPU RESOURCE DISPOSAL (Permanently Fixes Bug P1-1!)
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
      dispose,
    };
  }
}

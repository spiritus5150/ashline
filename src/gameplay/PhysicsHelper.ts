import * as THREE from 'three';

export interface WorldCollider {
  minX: number;
  maxX: number;
  minY?: number;
  maxY?: number;
  minZ: number;
  maxZ: number;
  height: number;
  isLowCover: boolean;
  blocksOverhead?: boolean;
}

export interface RaycastHit {
  distance: number;
  point: THREE.Vector3;
  isGround: boolean;
  collider?: WorldCollider;
  normal?: THREE.Vector3;
}

const DEFAULT_CELL_SIZE = 18;
// 0.1mm boundary safety margin prevents floating-point misses on cell edges and
// covers invDir=1e8 axis-aligned rays up to 10,000m.
const CELL_EPS = 1e-4;

// Module-level stamp counter & epoch for ZERO per-query Set/array allocations.
let globalQueryStamp = 0;
let globalStampEpoch = 1;

// Reusable scratch buffer for multi-cell cylinder resolution (zero per-frame GC).
let cylinderScratch = new Int32Array(256);

/**
 * Flat CSR (Compressed Sparse Row) 2D uniform spatial hash grid for WorldCollider[].
 * Built once per WorldCollider[] (cached via WeakMap and auto-invalidated on length change,
 * or finalized explicitly via rebuildColliderGrid).
 */
export class SpatialColliderGrid {
  readonly cellSize: number;
  readonly invCellSize: number;
  readonly count: number;
  readonly originX: number;
  readonly originZ: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly nx: number;
  readonly nz: number;
  readonly cellOffsets: Int32Array;
  readonly cellEntries: Int32Array;
  readonly stamps: Int32Array;
  stampEpoch: number;

  constructor(colliders: WorldCollider[], cellSize = DEFAULT_CELL_SIZE) {
    this.count = colliders.length;
    this.stamps = new Int32Array(this.count);
    this.stampEpoch = globalStampEpoch;

    if (this.count === 0) {
      this.cellSize = cellSize;
      this.invCellSize = 1 / cellSize;
      this.originX = 0;
      this.originZ = 0;
      this.minX = 0;
      this.maxX = 0;
      this.minZ = 0;
      this.maxZ = 0;
      this.nx = 0;
      this.nz = 0;
      this.cellOffsets = new Int32Array(1);
      this.cellEntries = new Int32Array(0);
      return;
    }

    let wMinX = Infinity;
    let wMaxX = -Infinity;
    let wMinZ = Infinity;
    let wMaxZ = -Infinity;
    for (let i = 0; i < this.count; i++) {
      const c = colliders[i];
      if (c.minX < wMinX) wMinX = c.minX;
      if (c.maxX > wMaxX) wMaxX = c.maxX;
      if (c.minZ < wMinZ) wMinZ = c.minZ;
      if (c.maxZ > wMaxZ) wMaxZ = c.maxZ;
    }

    wMinX -= CELL_EPS;
    wMaxX += CELL_EPS;
    wMinZ -= CELL_EPS;
    wMaxZ += CELL_EPS;

    let effectiveCellSize = cellSize;
    let cMinX = Math.floor(wMinX / effectiveCellSize);
    let cMaxX = Math.floor(wMaxX / effectiveCellSize);
    let cMinZ = Math.floor(wMinZ / effectiveCellSize);
    let cMaxZ = Math.floor(wMaxZ / effectiveCellSize);
    let nx = Math.max(1, cMaxX - cMinX + 1);
    let nz = Math.max(1, cMaxZ - cMinZ + 1);

    // Safety cap for pathological extreme extents while keeping exact 18m cells on all game worlds
    if (nx * nz > 65536) {
      const span = Math.max(wMaxX - wMinX, wMaxZ - wMinZ, 1);
      effectiveCellSize = Math.max(cellSize, span / 250);
      cMinX = Math.floor(wMinX / effectiveCellSize);
      cMaxX = Math.floor(wMaxX / effectiveCellSize);
      cMinZ = Math.floor(wMinZ / effectiveCellSize);
      cMaxZ = Math.floor(wMaxZ / effectiveCellSize);
      nx = Math.max(1, cMaxX - cMinX + 1);
      nz = Math.max(1, cMaxZ - cMinZ + 1);
    }

    this.cellSize = effectiveCellSize;
    this.invCellSize = 1 / effectiveCellSize;
    this.originX = cMinX * effectiveCellSize;
    this.originZ = cMinZ * effectiveCellSize;
    this.nx = nx;
    this.nz = nz;
    this.minX = this.originX;
    this.maxX = this.originX + nx * effectiveCellSize;
    this.minZ = this.originZ;
    this.maxZ = this.originZ + nz * effectiveCellSize;

    const totalCells = nx * nz;
    const cellCounts = new Int32Array(totalCells);
    const inv = this.invCellSize;
    const ox = this.originX;
    const oz = this.originZ;

    // Pass 1: count collider references per cell
    let totalRefs = 0;
    for (let i = 0; i < this.count; i++) {
      const c = colliders[i];
      let x0 = Math.floor((c.minX - CELL_EPS - ox) * inv);
      let x1 = Math.floor((c.maxX + CELL_EPS - ox) * inv);
      let z0 = Math.floor((c.minZ - CELL_EPS - oz) * inv);
      let z1 = Math.floor((c.maxZ + CELL_EPS - oz) * inv);
      if (x0 < 0) x0 = 0;
      else if (x0 >= nx) x0 = nx - 1;
      if (x1 < 0) x1 = 0;
      else if (x1 >= nx) x1 = nx - 1;
      if (z0 < 0) z0 = 0;
      else if (z0 >= nz) z0 = nz - 1;
      if (z1 < 0) z1 = 0;
      else if (z1 >= nz) z1 = nz - 1;

      for (let cz = z0; cz <= z1; cz++) {
        const row = cz * nx;
        for (let cx = x0; cx <= x1; cx++) {
          cellCounts[row + cx] += 1;
          totalRefs += 1;
        }
      }
    }

    // Prefix sums -> CSR offsets
    const offsets = new Int32Array(totalCells + 1);
    let sum = 0;
    for (let cell = 0; cell < totalCells; cell++) {
      offsets[cell] = sum;
      sum += cellCounts[cell];
    }
    offsets[totalCells] = sum;

    // Pass 2: scatter collider indices in strictly ascending order per cell
    const entries = new Int32Array(totalRefs);
    const writeCursor = new Int32Array(offsets.subarray(0, totalCells));
    for (let i = 0; i < this.count; i++) {
      const c = colliders[i];
      let x0 = Math.floor((c.minX - CELL_EPS - ox) * inv);
      let x1 = Math.floor((c.maxX + CELL_EPS - ox) * inv);
      let z0 = Math.floor((c.minZ - CELL_EPS - oz) * inv);
      let z1 = Math.floor((c.maxZ + CELL_EPS - oz) * inv);
      if (x0 < 0) x0 = 0;
      else if (x0 >= nx) x0 = nx - 1;
      if (x1 < 0) x1 = 0;
      else if (x1 >= nx) x1 = nx - 1;
      if (z0 < 0) z0 = 0;
      else if (z0 >= nz) z0 = nz - 1;
      if (z1 < 0) z1 = 0;
      else if (z1 >= nz) z1 = nz - 1;

      for (let cz = z0; cz <= z1; cz++) {
        const row = cz * nx;
        for (let cx = x0; cx <= x1; cx++) {
          const cell = row + cx;
          entries[writeCursor[cell]++] = i;
        }
      }
    }

    this.cellOffsets = offsets;
    this.cellEntries = entries;
  }
}

const gridCache = new WeakMap<WorldCollider[], SpatialColliderGrid>();

/**
 * Explicitly build and cache a SpatialColliderGrid for `colliders`.
 * Call once after MapBuilder finishes populating colliders (or let queries auto-build lazily).
 */
export function rebuildColliderGrid(
  colliders: WorldCollider[],
  cellSize = DEFAULT_CELL_SIZE
): SpatialColliderGrid {
  const grid = new SpatialColliderGrid(colliders, cellSize);
  gridCache.set(colliders, grid);
  return grid;
}

/**
 * Returns the cached SpatialColliderGrid for `colliders`, auto-building or rebuilding
 * if `colliders.length` changed since the last build.
 */
export function getColliderGrid(colliders: WorldCollider[]): SpatialColliderGrid {
  let grid = gridCache.get(colliders);
  if (!grid || grid.count !== colliders.length) {
    grid = new SpatialColliderGrid(colliders, DEFAULT_CELL_SIZE);
    gridCache.set(colliders, grid);
  }
  return grid;
}

function nextQueryStamp(grid: SpatialColliderGrid): number {
  if (grid.stampEpoch !== globalStampEpoch) {
    grid.stamps.fill(0);
    grid.stampEpoch = globalStampEpoch;
  }
  globalQueryStamp = (globalQueryStamp + 1) | 0;
  if (globalQueryStamp <= 0 || globalQueryStamp >= 0x7fffffff) {
    globalStampEpoch += 1;
    globalQueryStamp = 1;
    grid.stamps.fill(0);
    grid.stampEpoch = globalStampEpoch;
  }
  return globalQueryStamp;
}

function ensureScratchCapacity(needed: number): void {
  if (needed > cylinderScratch.length) {
    let next = cylinderScratch.length;
    while (next < needed) next *= 2;
    const grown = new Int32Array(next);
    grown.set(cylinderScratch);
    cylinderScratch = grown;
  }
}

export function colliderMinY(c: WorldCollider): number {
  return c.minY ?? 0;
}

export function colliderMaxY(c: WorldCollider): number {
  return c.maxY ?? c.height;
}

function pushCylinderOutOfCollider(
  pos: THREE.Vector3,
  radius: number,
  radiusSq: number,
  c: WorldCollider,
  playerHeight: number
): boolean {
  const cMinY = c.minY ?? 0;
  const cMaxY = c.maxY ?? c.height;

  // Walk cleanly underneath overhead decks, ceilings, arches, and door lintels
  if (cMinY >= pos.y + playerHeight) return false;
  // Step cleanly onto low curbs, rubble lips, and walkable floor slabs
  if (cMaxY <= pos.y + 0.35) return false;

  const closestX = pos.x < c.minX ? c.minX : pos.x > c.maxX ? c.maxX : pos.x;
  const closestZ = pos.z < c.minZ ? c.minZ : pos.z > c.maxZ ? c.maxZ : pos.z;
  const dx = pos.x - closestX;
  const dz = pos.z - closestZ;
  const d2 = dx * dx + dz * dz;

  if (d2 < radiusSq) {
    const d = Math.sqrt(d2);
    if (d > 0.0001) {
      const push = radius - d;
      pos.x += (dx / d) * push;
      pos.z += (dz / d) * push;
    } else {
      // Inside AABB fallback: push out along nearest horizontal edge
      const penL = Math.abs(pos.x - c.minX);
      const penR = Math.abs(c.maxX - pos.x);
      const penT = Math.abs(pos.z - c.minZ);
      const penB = Math.abs(c.maxZ - pos.z);
      const minPen = Math.min(penL, penR, penT, penB);
      if (minPen === penL) pos.x = c.minX - radius;
      else if (minPen === penR) pos.x = c.maxX + radius;
      else if (minPen === penT) pos.z = c.minZ - radius;
      else pos.z = c.maxZ + radius;
    }
    return true;
  }
  return false;
}

function resolveMultiCellPassFrom(
  pos: THREE.Vector3,
  radius: number,
  radiusSq: number,
  padR: number,
  colliders: WorldCollider[],
  grid: SpatialColliderGrid,
  playerHeight: number,
  minExclusiveIdx: number
): void {
  const nx = grid.nx;
  const nz = grid.nz;
  const ox = grid.originX;
  const oz = grid.originZ;
  const inv = grid.invCellSize;
  const offsets = grid.cellOffsets;
  const entries = grid.cellEntries;
  const stamps = grid.stamps;
  const stamp = nextQueryStamp(grid);

  let prevCx0 = Math.floor((pos.x - padR - ox) * inv);
  let prevCx1 = Math.floor((pos.x + padR - ox) * inv);
  let prevCz0 = Math.floor((pos.z - padR - oz) * inv);
  let prevCz1 = Math.floor((pos.z + padR - oz) * inv);
  if (prevCx1 < 0 || prevCx0 >= nx || prevCz1 < 0 || prevCz0 >= nz) return;
  if (prevCx0 < 0) prevCx0 = 0;
  if (prevCx1 >= nx) prevCx1 = nx - 1;
  if (prevCz0 < 0) prevCz0 = 0;
  if (prevCz1 >= nz) prevCz1 = nz - 1;

  let count = 0;
  for (let cz = prevCz0; cz <= prevCz1; cz++) {
    const row = cz * nx;
    for (let cx = prevCx0; cx <= prevCx1; cx++) {
      const cell = row + cx;
      const start = offsets[cell];
      const end = offsets[cell + 1];
      for (let k = start; k < end; k++) {
        const idx = entries[k];
        if (idx <= minExclusiveIdx) continue;
        if (stamps[idx] === stamp) continue;
        stamps[idx] = stamp;
        ensureScratchCapacity(count + 1);
        cylinderScratch[count++] = idx;
      }
    }
  }

  // Insertion sort ascending for exact brute-force index-order parity (zero alloc)
  for (let i = 1; i < count; i++) {
    const v = cylinderScratch[i];
    let j = i - 1;
    while (j >= 0 && cylinderScratch[j] > v) {
      cylinderScratch[j + 1] = cylinderScratch[j];
      j--;
    }
    cylinderScratch[j + 1] = v;
  }

  for (let i = 0; i < count; i++) {
    const idx = cylinderScratch[i];
    if (pushCylinderOutOfCollider(pos, radius, radiusSq, colliders[idx], playerHeight)) {
      let nx0 = Math.floor((pos.x - padR - ox) * inv);
      let nx1 = Math.floor((pos.x + padR - ox) * inv);
      let nz0 = Math.floor((pos.z - padR - oz) * inv);
      let nz1 = Math.floor((pos.z + padR - oz) * inv);
      if (nx1 < 0 || nx0 >= nx || nz1 < 0 || nz0 >= nz) continue;
      if (nx0 < 0) nx0 = 0;
      if (nx1 >= nx) nx1 = nx - 1;
      if (nz0 < 0) nz0 = 0;
      if (nz1 >= nz) nz1 = nz - 1;

      if (nx0 !== prevCx0 || nx1 !== prevCx1 || nz0 !== prevCz0 || nz1 !== prevCz1) {
        const prevCount = count;
        for (let cz = nz0; cz <= nz1; cz++) {
          const row = cz * nx;
          for (let cx = nx0; cx <= nx1; cx++) {
            const cell = row + cx;
            const start = offsets[cell];
            const end = offsets[cell + 1];
            for (let k = start; k < end; k++) {
              const nIdx = entries[k];
              if (nIdx <= idx) continue;
              if (stamps[nIdx] === stamp) continue;
              stamps[nIdx] = stamp;
              ensureScratchCapacity(count + 1);
              cylinderScratch[count++] = nIdx;
            }
          }
        }
        prevCx0 = nx0;
        prevCx1 = nx1;
        prevCz0 = nz0;
        prevCz1 = nz1;

        if (count > prevCount) {
          for (let a = i + 2; a < count; a++) {
            const v = cylinderScratch[a];
            let b = a - 1;
            while (b >= i + 1 && cylinderScratch[b] > v) {
              cylinderScratch[b + 1] = cylinderScratch[b];
              b--;
            }
            cylinderScratch[b + 1] = v;
          }
        }
      }
    }
  }
}

export function resolveCylinderCollisions(
  pos: THREE.Vector3,
  radius: number,
  colliders: WorldCollider[],
  mapHalfSize: number,
  playerHeight = 1.75
): void {
  const limit = mapHalfSize - 3.2;
  pos.x = Math.max(-limit, Math.min(limit, pos.x));
  pos.z = Math.max(-limit, Math.min(limit, pos.z));

  if (colliders.length === 0) return;

  const grid = getColliderGrid(colliders);
  const nx = grid.nx;
  const nz = grid.nz;
  if (nx === 0 || nz === 0) return;

  const ox = grid.originX;
  const oz = grid.originZ;
  const inv = grid.invCellSize;
  const offsets = grid.cellOffsets;
  const entries = grid.cellEntries;
  const radiusSq = radius * radius;
  const padR = radius + CELL_EPS;

  for (let pass = 0; pass < 3; pass++) {
    let x0 = Math.floor((pos.x - padR - ox) * inv);
    let x1 = Math.floor((pos.x + padR - ox) * inv);
    let z0 = Math.floor((pos.z - padR - oz) * inv);
    let z1 = Math.floor((pos.z + padR - oz) * inv);

    if (x1 >= 0 && x0 < nx && z1 >= 0 && z0 < nz) {
      if (x0 < 0) x0 = 0;
      if (x1 >= nx) x1 = nx - 1;
      if (z0 < 0) z0 = 0;
      if (z1 >= nz) z1 = nz - 1;

      if (x0 === x1 && z0 === z1) {
        // Ultra-fast single-cell path (already sorted in ascending collider index order)
        const cell = z0 * nx + x0;
        const start = offsets[cell];
        const end = offsets[cell + 1];
        let spilled = false;
        let spillAtIdx = -1;
        for (let k = start; k < end; k++) {
          const idx = entries[k];
          if (pushCylinderOutOfCollider(pos, radius, radiusSq, colliders[idx], playerHeight)) {
            const nx0 = Math.floor((pos.x - padR - ox) * inv);
            const nx1 = Math.floor((pos.x + padR - ox) * inv);
            const nz0 = Math.floor((pos.z - padR - oz) * inv);
            const nz1 = Math.floor((pos.z + padR - oz) * inv);
            if (nx0 < x0 || nx1 > x1 || nz0 < z0 || nz1 > z1) {
              spilled = true;
              spillAtIdx = idx;
              break;
            }
          }
        }
        if (spilled) {
          resolveMultiCellPassFrom(
            pos,
            radius,
            radiusSq,
            padR,
            colliders,
            grid,
            playerHeight,
            spillAtIdx
          );
        }
      } else {
        resolveMultiCellPassFrom(pos, radius, radiusSq, padR, colliders, grid, playerHeight, -1);
      }
    }

    pos.x = Math.max(-limit, Math.min(limit, pos.x));
    pos.z = Math.max(-limit, Math.min(limit, pos.z));
  }
}

function rayIntersectAABBScalar(
  ox: number,
  oy: number,
  oz: number,
  invX: number,
  invY: number,
  invZ: number,
  c: WorldCollider,
  maxDist: number
): number | null {
  const tx1 = (c.minX - ox) * invX;
  const tx2 = (c.maxX - ox) * invX;
  let tmin = tx1 < tx2 ? tx1 : tx2;
  let tmax = tx1 < tx2 ? tx2 : tx1;

  const cMinY = c.minY ?? 0;
  const cMaxY = c.maxY ?? c.height;
  const ty1 = (cMinY - oy) * invY;
  const ty2 = (cMaxY - oy) * invY;
  const tMinY = ty1 < ty2 ? ty1 : ty2;
  const tMaxY = ty1 < ty2 ? ty2 : ty1;
  if (tMinY > tmin) tmin = tMinY;
  if (tMaxY < tmax) tmax = tMaxY;

  const tz1 = (c.minZ - oz) * invZ;
  const tz2 = (c.maxZ - oz) * invZ;
  const tMinZ = tz1 < tz2 ? tz1 : tz2;
  const tMaxZ = tz1 < tz2 ? tz2 : tz1;
  if (tMinZ > tmin) tmin = tMinZ;
  if (tMaxZ < tmax) tmax = tMaxZ;

  const clampMin = tmin > 0 ? tmin : 0;
  if (tmax >= clampMin && tmin <= maxDist) {
    return tmin >= 0 ? tmin : 0;
  }
  return null;
}

export function rayIntersectAABB(
  origin: THREE.Vector3,
  invDir: THREE.Vector3,
  c: WorldCollider,
  maxDist: number
): number | null {
  return rayIntersectAABBScalar(
    origin.x,
    origin.y,
    origin.z,
    invDir.x,
    invDir.y,
    invDir.z,
    c,
    maxDist
  );
}

function computeAABBNormal(point: THREE.Vector3, c: WorldCollider): THREE.Vector3 {
  const cMinY = c.minY ?? 0;
  const cMaxY = c.maxY ?? c.height;
  const dMinX = Math.abs(point.x - c.minX);
  const dMaxX = Math.abs(point.x - c.maxX);
  const dMinY = Math.abs(point.y - cMinY);
  const dMaxY = Math.abs(point.y - cMaxY);
  const dMinZ = Math.abs(point.z - c.minZ);
  const dMaxZ = Math.abs(point.z - c.maxZ);
  const m = Math.min(dMinX, dMaxX, dMinY, dMaxY, dMinZ, dMaxZ);
  if (m === dMaxY) return new THREE.Vector3(0, 1, 0);
  if (m === dMinY) return new THREE.Vector3(0, -1, 0);
  if (m === dMinX) return new THREE.Vector3(-1, 0, 0);
  if (m === dMaxX) return new THREE.Vector3(1, 0, 0);
  if (m === dMinZ) return new THREE.Vector3(0, 0, -1);
  return new THREE.Vector3(0, 0, 1);
}

function computeTerrainNormal(
  x: number,
  z: number,
  getHeightAt: (x: number, z: number) => number
): THREE.Vector3 {
  const eps = 0.25;
  const hL = getHeightAt(x - eps, z);
  const hR = getHeightAt(x + eps, z);
  const hD = getHeightAt(x, z - eps);
  const hU = getHeightAt(x, z + eps);
  return new THREE.Vector3(hL - hR, 2 * eps, hD - hU).normalize();
}

export function raycastWorld(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxDist: number,
  colliders: WorldCollider[],
  getHeightAt?: (x: number, z: number) => number
): RaycastHit | null {
  let bestDist = maxDist;
  let bestColliderIdx = -1;
  let hitCollider: WorldCollider | undefined;
  let isGround = false;

  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const dx = dir.x;
  const dy = dir.y;
  const dz = dir.z;

  const invDirX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e8;
  const invDirY = Math.abs(dy) > 1e-6 ? 1 / dy : 1e8;
  const invDirZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e8;

  // 1. Fast 2D DDA grid ray-walk across 3D AABB world colliders to tighten march bound
  if (colliders.length > 0 && maxDist >= 0) {
    const grid = getColliderGrid(colliders);
    if (grid.nx > 0 && grid.nz > 0) {
      let tEntry = 0;
      let tExit = maxDist;
      let entersGrid = true;

      if (Math.abs(dx) > 1e-12) {
        const invX = 1 / dx;
        const tx0 = (grid.minX - CELL_EPS - ox) * invX;
        const tx1 = (grid.maxX + CELL_EPS - ox) * invX;
        const tMinX = tx0 < tx1 ? tx0 : tx1;
        const tMaxX = tx0 < tx1 ? tx1 : tx0;
        if (tMinX > tEntry) tEntry = tMinX;
        if (tMaxX < tExit) tExit = tMaxX;
      } else if (ox < grid.minX - CELL_EPS || ox > grid.maxX + CELL_EPS) {
        entersGrid = false;
      }

      if (entersGrid) {
        if (Math.abs(dz) > 1e-12) {
          const invZ = 1 / dz;
          const tz0 = (grid.minZ - CELL_EPS - oz) * invZ;
          const tz1 = (grid.maxZ + CELL_EPS - oz) * invZ;
          const tMinZ = tz0 < tz1 ? tz0 : tz1;
          const tMaxZ = tz0 < tz1 ? tz1 : tz0;
          if (tMinZ > tEntry) tEntry = tMinZ;
          if (tMaxZ < tExit) tExit = tMaxZ;
        } else if (oz < grid.minZ - CELL_EPS || oz > grid.maxZ + CELL_EPS) {
          entersGrid = false;
        }
      }

      if (entersGrid && tEntry <= tExit) {
        const nx = grid.nx;
        const nz = grid.nz;
        const gOx = grid.originX;
        const gOz = grid.originZ;
        const cellSize = grid.cellSize;
        const invCell = grid.invCellSize;
        const offsets = grid.cellOffsets;
        const entries = grid.cellEntries;
        const stamps = grid.stamps;
        const stamp = nextQueryStamp(grid);

        const startX = ox + dx * tEntry;
        const startZ = oz + dz * tEntry;
        let cx = Math.floor((startX - gOx) * invCell);
        let cz = Math.floor((startZ - gOz) * invCell);
        if (cx < 0) cx = 0;
        else if (cx >= nx) cx = nx - 1;
        if (cz < 0) cz = 0;
        else if (cz >= nz) cz = nz - 1;

        let stepX = 0;
        let tDeltaX = Infinity;
        let tMaxX = Infinity;
        if (Math.abs(dx) > 1e-12) {
          stepX = dx > 0 ? 1 : -1;
          const nextBoundX = gOx + (dx > 0 ? cx + 1 : cx) * cellSize;
          tMaxX = (nextBoundX - ox) / dx;
          tDeltaX = (cellSize * stepX) / dx;
          if (tMaxX < tEntry) tMaxX = tEntry;
        }

        let stepZ = 0;
        let tDeltaZ = Infinity;
        let tMaxZ = Infinity;
        if (Math.abs(dz) > 1e-12) {
          stepZ = dz > 0 ? 1 : -1;
          const nextBoundZ = gOz + (dz > 0 ? cz + 1 : cz) * cellSize;
          tMaxZ = (nextBoundZ - oz) / dz;
          tDeltaZ = (cellSize * stepZ) / dz;
          if (tMaxZ < tEntry) tMaxZ = tEntry;
        }

        let tLimit = tExit;
        let guard = nx + nz + 6;
        while (guard-- > 0) {
          const cell = cz * nx + cx;
          const start = offsets[cell];
          const end = offsets[cell + 1];
          for (let k = start; k < end; k++) {
            const idx = entries[k];
            if (stamps[idx] === stamp) continue;
            stamps[idx] = stamp;
            const c = colliders[idx];
            const t = rayIntersectAABBScalar(ox, oy, oz, invDirX, invDirY, invDirZ, c, bestDist);
            if (
              t !== null &&
              (t < bestDist || (t === bestDist && bestColliderIdx >= 0 && idx < bestColliderIdx))
            ) {
              bestDist = t;
              bestColliderIdx = idx;
              hitCollider = c;
              isGround = false;
              if (bestDist < tLimit) tLimit = bestDist;
            }
          }

          if (tMaxX < tMaxZ) {
            if (tMaxX > tLimit) break;
            cx += stepX;
            if (cx < 0 || cx >= nx) break;
            tMaxX += tDeltaX;
          } else {
            if (tMaxZ > tLimit) break;
            cz += stepZ;
            if (cz < 0 || cz >= nz) break;
            tMaxZ += tDeltaZ;
          }
        }
      }
    }
  }

  // 2. Test ground intersection (curved terrain heightfield march + bisection, or flat y=0)
  if (!getHeightAt) {
    if (dy < -0.0005 && oy > 0) {
      const tGround = -oy / dy;
      if (tGround > 0 && tGround < bestDist) {
        bestDist = tGround;
        isGround = true;
        hitCollider = undefined;
      }
    }
  } else {
    const marchMax = bestDist;
    const startDiff = oy - getHeightAt(ox, oz);
    if (startDiff <= 0 && dy < 0) {
      bestDist = 0;
      isGround = true;
      hitCollider = undefined;
    } else if (marchMax > 0.01) {
      let tPrev = 0;
      while (tPrev < marchMax) {
        const step = tPrev < 16 ? 0.5 : tPrev < 60 ? 1.2 : 2.4;
        const tCurr = Math.min(marchMax, tPrev + step);
        const px = ox + dx * tCurr;
        const py = oy + dy * tCurr;
        const pz = oz + dz * tCurr;

        // Early exit if ray is climbing well above any possible terrain / ramp peak
        if (dy > 0.01 && py > 20) break;

        const currDiff = py - getHeightAt(px, pz);
        if (currDiff <= 0) {
          // Refine surface crossing via 7-step binary bisection (< 1cm error)
          let lo = tPrev;
          let hi = tCurr;
          for (let iter = 0; iter < 7; iter++) {
            const mid = (lo + hi) * 0.5;
            const mx = ox + dx * mid;
            const my = oy + dy * mid;
            const mz = oz + dz * mid;
            if (my - getHeightAt(mx, mz) <= 0) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          const tHit = (lo + hi) * 0.5;
          if (tHit < bestDist) {
            bestDist = tHit;
            isGround = true;
            hitCollider = undefined;
          }
          break;
        }
        tPrev = tCurr;
      }
    }
  }

  if (bestDist < maxDist) {
    const point = origin.clone().addScaledVector(dir, bestDist);
    const normal = isGround
      ? getHeightAt
        ? computeTerrainNormal(point.x, point.z, getHeightAt)
        : new THREE.Vector3(0, 1, 0)
      : hitCollider
      ? computeAABBNormal(point, hitCollider)
      : new THREE.Vector3(0, 1, 0);

    return {
      distance: bestDist,
      point,
      isGround,
      collider: hitCollider,
      normal,
    };
  }
  return null;
}

export function hasLineOfSight(
  from: THREE.Vector3,
  to: THREE.Vector3,
  colliders: WorldCollider[],
  getHeightAt?: (x: number, z: number) => number
): boolean {
  const ox = from.x;
  const oy = from.y;
  const oz = from.z;
  const ddx = to.x - ox;
  const ddy = to.y - oy;
  const ddz = to.z - oz;
  const dist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
  if (dist < 0.25) return true;

  const invDist = 1 / dist;
  const dx = ddx * invDist;
  const dy = ddy * invDist;
  const dz = ddz * invDist;

  const invDirX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e8;
  const invDirY = Math.abs(dy) > 1e-6 ? 1 / dy : 1e8;
  const invDirZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e8;

  // P1-3 fix: include t >= 0 (instead of t > 0.2) so wall-clipping actors never get X-ray LOS
  const maxTest = Math.max(0, dist - 0.25);

  if (colliders.length > 0) {
    const grid = getColliderGrid(colliders);
    if (grid.nx > 0 && grid.nz > 0) {
      let tEntry = 0;
      let tExit = maxTest;
      let entersGrid = true;

      if (Math.abs(dx) > 1e-12) {
        const invX = 1 / dx;
        const tx0 = (grid.minX - CELL_EPS - ox) * invX;
        const tx1 = (grid.maxX + CELL_EPS - ox) * invX;
        const tMinX = tx0 < tx1 ? tx0 : tx1;
        const tMaxX = tx0 < tx1 ? tx1 : tx0;
        if (tMinX > tEntry) tEntry = tMinX;
        if (tMaxX < tExit) tExit = tMaxX;
      } else if (ox < grid.minX - CELL_EPS || ox > grid.maxX + CELL_EPS) {
        entersGrid = false;
      }

      if (entersGrid) {
        if (Math.abs(dz) > 1e-12) {
          const invZ = 1 / dz;
          const tz0 = (grid.minZ - CELL_EPS - oz) * invZ;
          const tz1 = (grid.maxZ + CELL_EPS - oz) * invZ;
          const tMinZ = tz0 < tz1 ? tz0 : tz1;
          const tMaxZ = tz0 < tz1 ? tz1 : tz0;
          if (tMinZ > tEntry) tEntry = tMinZ;
          if (tMaxZ < tExit) tExit = tMaxZ;
        } else if (oz < grid.minZ - CELL_EPS || oz > grid.maxZ + CELL_EPS) {
          entersGrid = false;
        }
      }

      if (entersGrid && tEntry <= tExit) {
        const nx = grid.nx;
        const nz = grid.nz;
        const gOx = grid.originX;
        const gOz = grid.originZ;
        const cellSize = grid.cellSize;
        const invCell = grid.invCellSize;
        const offsets = grid.cellOffsets;
        const entries = grid.cellEntries;
        const stamps = grid.stamps;
        const stamp = nextQueryStamp(grid);

        const startX = ox + dx * tEntry;
        const startZ = oz + dz * tEntry;
        let cx = Math.floor((startX - gOx) * invCell);
        let cz = Math.floor((startZ - gOz) * invCell);
        if (cx < 0) cx = 0;
        else if (cx >= nx) cx = nx - 1;
        if (cz < 0) cz = 0;
        else if (cz >= nz) cz = nz - 1;

        let stepX = 0;
        let tDeltaX = Infinity;
        let tMaxX = Infinity;
        if (Math.abs(dx) > 1e-12) {
          stepX = dx > 0 ? 1 : -1;
          const nextBoundX = gOx + (dx > 0 ? cx + 1 : cx) * cellSize;
          tMaxX = (nextBoundX - ox) / dx;
          tDeltaX = (cellSize * stepX) / dx;
          if (tMaxX < tEntry) tMaxX = tEntry;
        }

        let stepZ = 0;
        let tDeltaZ = Infinity;
        let tMaxZ = Infinity;
        if (Math.abs(dz) > 1e-12) {
          stepZ = dz > 0 ? 1 : -1;
          const nextBoundZ = gOz + (dz > 0 ? cz + 1 : cz) * cellSize;
          tMaxZ = (nextBoundZ - oz) / dz;
          tDeltaZ = (cellSize * stepZ) / dz;
          if (tMaxZ < tEntry) tMaxZ = tEntry;
        }

        let guard = nx + nz + 6;
        while (guard-- > 0) {
          const cell = cz * nx + cx;
          const start = offsets[cell];
          const end = offsets[cell + 1];
          for (let k = start; k < end; k++) {
            const idx = entries[k];
            if (stamps[idx] === stamp) continue;
            stamps[idx] = stamp;
            const t = rayIntersectAABBScalar(
              ox,
              oy,
              oz,
              invDirX,
              invDirY,
              invDirZ,
              colliders[idx],
              maxTest
            );
            if (t !== null && t >= 0 && t <= maxTest) {
              return false;
            }
          }

          if (tMaxX < tMaxZ) {
            if (tMaxX > tExit) break;
            cx += stepX;
            if (cx < 0 || cx >= nx) break;
            tMaxX += tDeltaX;
          } else {
            if (tMaxZ > tExit) break;
            cz += stepZ;
            if (cz < 0 || cz >= nz) break;
            tMaxZ += tDeltaZ;
          }
        }
      }
    }
  }

  // Optional terrain ridge/crater-rim occlusion check
  if (getHeightAt && dist > 2.5) {
    const samples = Math.min(28, Math.max(3, Math.floor(dist / 2.2)));
    for (let s = 1; s < samples; s++) {
      const f = s / samples;
      const sx = ox + ddx * f;
      const sy = oy + ddy * f;
      const sz = oz + ddz * f;
      if (getHeightAt(sx, sz) > sy + 0.12) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Upward shelter check for TriPod Thermal Sweep / Ash Squall survival:
 * returns true if a solid overhead roof, overpass deck, arch, or blocksOverhead collider covers `pos`.
 */
export function isUnderRoof(
  pos: THREE.Vector3,
  colliders: WorldCollider[],
  maxCheckHeight = 26
): boolean {
  if (colliders.length === 0) return false;

  const grid = getColliderGrid(colliders);
  if (grid.nx === 0 || grid.nz === 0) return false;

  const cx = Math.floor((pos.x - grid.originX) * grid.invCellSize);
  const cz = Math.floor((pos.z - grid.originZ) * grid.invCellSize);
  if (cx < 0 || cx >= grid.nx || cz < 0 || cz >= grid.nz) {
    return false;
  }

  const headClearY = pos.y + 1.2;
  const ceilingLimit = pos.y + maxCheckHeight;
  const cell = cz * grid.nx + cx;
  const start = grid.cellOffsets[cell];
  const end = grid.cellOffsets[cell + 1];
  const entries = grid.cellEntries;

  for (let k = start; k < end; k++) {
    const c = colliders[entries[k]];
    if (pos.x < c.minX || pos.x > c.maxX || pos.z < c.minZ || pos.z > c.maxZ) {
      continue;
    }
    const cMinY = c.minY ?? 0;
    const cMaxY = c.maxY ?? c.height;
    // Overhead slab / bridge deck / ceiling above actor's head, or explicit overhead shelter box
    if (cMinY >= headClearY && cMinY <= ceilingLimit) {
      return true;
    }
    if (c.blocksOverhead && cMaxY >= pos.y + 1.4 && cMinY <= ceilingLimit) {
      return true;
    }
  }
  return false;
}

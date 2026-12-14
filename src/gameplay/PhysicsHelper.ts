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

export function colliderMinY(c: WorldCollider): number {
  return c.minY ?? 0;
}

export function colliderMaxY(c: WorldCollider): number {
  return c.maxY ?? c.height;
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

  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const cMinY = c.minY ?? 0;
      const cMaxY = c.maxY ?? c.height;

      // Walk cleanly underneath overhead decks, ceilings, arches, and door lintels
      if (cMinY >= pos.y + playerHeight) continue;
      // Step cleanly onto low curbs, rubble lips, and walkable floor slabs
      if (cMaxY <= pos.y + 0.35) continue;

      const closestX = Math.max(c.minX, Math.min(pos.x, c.maxX));
      const closestZ = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const d2 = dx * dx + dz * dz;

      if (d2 < radius * radius) {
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
      }
    }
    pos.x = Math.max(-limit, Math.min(limit, pos.x));
    pos.z = Math.max(-limit, Math.min(limit, pos.z));
  }
}

export function rayIntersectAABB(
  origin: THREE.Vector3,
  invDir: THREE.Vector3,
  c: WorldCollider,
  maxDist: number
): number | null {
  const tx1 = (c.minX - origin.x) * invDir.x;
  const tx2 = (c.maxX - origin.x) * invDir.x;
  let tmin = Math.min(tx1, tx2);
  let tmax = Math.max(tx1, tx2);

  const cMinY = c.minY ?? 0;
  const cMaxY = c.maxY ?? c.height;
  const ty1 = (cMinY - origin.y) * invDir.y;
  const ty2 = (cMaxY - origin.y) * invDir.y;
  tmin = Math.max(tmin, Math.min(ty1, ty2));
  tmax = Math.min(tmax, Math.max(ty1, ty2));

  const tz1 = (c.minZ - origin.z) * invDir.z;
  const tz2 = (c.maxZ - origin.z) * invDir.z;
  tmin = Math.max(tmin, Math.min(tz1, tz2));
  tmax = Math.min(tmax, Math.max(tz1, tz2));

  if (tmax >= Math.max(0, tmin) && tmin <= maxDist) {
    return tmin >= 0 ? tmin : 0;
  }
  return null;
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

function computeTerrainNormal(x: number, z: number, getHeightAt: (x: number, z: number) => number): THREE.Vector3 {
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
  let hitCollider: WorldCollider | undefined;
  let isGround = false;

  const invDir = new THREE.Vector3(
    Math.abs(dir.x) > 1e-6 ? 1 / dir.x : 1e8,
    Math.abs(dir.y) > 1e-6 ? 1 / dir.y : 1e8,
    Math.abs(dir.z) > 1e-6 ? 1 / dir.z : 1e8
  );

  // 1. Test 3D AABB world colliders first to tighten march bound
  for (let i = 0; i < colliders.length; i++) {
    const t = rayIntersectAABB(origin, invDir, colliders[i], bestDist);
    if (t !== null && t < bestDist) {
      bestDist = t;
      hitCollider = colliders[i];
      isGround = false;
    }
  }

  // 2. Test ground intersection (curved terrain heightfield march + bisection, or flat y=0)
  if (!getHeightAt) {
    if (dir.y < -0.0005 && origin.y > 0) {
      const tGround = -origin.y / dir.y;
      if (tGround > 0 && tGround < bestDist) {
        bestDist = tGround;
        isGround = true;
        hitCollider = undefined;
      }
    }
  } else {
    const marchMax = bestDist;
    const startDiff = origin.y - getHeightAt(origin.x, origin.z);
    if (startDiff <= 0 && dir.y < 0) {
      bestDist = 0;
      isGround = true;
      hitCollider = undefined;
    } else if (marchMax > 0.01) {
      let tPrev = 0;
      while (tPrev < marchMax) {
        const step = tPrev < 16 ? 0.5 : tPrev < 60 ? 1.2 : 2.4;
        const tCurr = Math.min(marchMax, tPrev + step);
        const px = origin.x + dir.x * tCurr;
        const py = origin.y + dir.y * tCurr;
        const pz = origin.z + dir.z * tCurr;

        // Early exit if ray is climbing well above any possible terrain / ramp peak
        if (dir.y > 0.01 && py > 20) break;

        const currDiff = py - getHeightAt(px, pz);
        if (currDiff <= 0) {
          // Refine surface crossing via 7-step binary bisection (< 1cm error)
          let lo = tPrev;
          let hi = tCurr;
          for (let iter = 0; iter < 7; iter++) {
            const mid = (lo + hi) * 0.5;
            const mx = origin.x + dir.x * mid;
            const my = origin.y + dir.y * mid;
            const mz = origin.z + dir.z * mid;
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
  const delta = new THREE.Vector3().subVectors(to, from);
  const dist = delta.length();
  if (dist < 0.25) return true;
  const dir = delta.divideScalar(dist);
  const invDir = new THREE.Vector3(
    Math.abs(dir.x) > 1e-6 ? 1 / dir.x : 1e8,
    Math.abs(dir.y) > 1e-6 ? 1 / dir.y : 1e8,
    Math.abs(dir.z) > 1e-6 ? 1 / dir.z : 1e8
  );

  // P1-3 fix: include t >= 0 (instead of t > 0.2) so wall-clipping actors never get X-ray LOS
  const maxTest = Math.max(0, dist - 0.25);
  for (let i = 0; i < colliders.length; i++) {
    const t = rayIntersectAABB(from, invDir, colliders[i], maxTest);
    if (t !== null && t >= 0 && t <= maxTest) {
      return false;
    }
  }

  // Optional terrain ridge/crater-rim occlusion check
  if (getHeightAt && dist > 2.5) {
    const samples = Math.min(28, Math.max(3, Math.floor(dist / 2.2)));
    for (let s = 1; s < samples; s++) {
      const f = s / samples;
      const sx = from.x + (to.x - from.x) * f;
      const sy = from.y + (to.y - from.y) * f;
      const sz = from.z + (to.z - from.z) * f;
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
  const headClearY = pos.y + 1.2;
  const ceilingLimit = pos.y + maxCheckHeight;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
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

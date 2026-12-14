import * as THREE from 'three';
import { WorldCollider } from '../rendering/MapBuilder';

export interface RaycastHit {
  distance: number;
  point: THREE.Vector3;
  isGround: boolean;
  collider?: WorldCollider;
}

export function resolveCylinderCollisions(
  pos: THREE.Vector3,
  radius: number,
  colliders: WorldCollider[],
  mapHalfSize: number
): void {
  const limit = mapHalfSize - 3.2;
  pos.x = Math.max(-limit, Math.min(limit, pos.x));
  pos.z = Math.max(-limit, Math.min(limit, pos.z));

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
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
          // Inside AABB fallback: push out along nearest edge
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

  const ty1 = (0 - origin.y) * invDir.y;
  const ty2 = (c.height - origin.y) * invDir.y;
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

export function raycastWorld(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxDist: number,
  colliders: WorldCollider[]
): RaycastHit | null {
  let bestDist = maxDist;
  let hitCollider: WorldCollider | undefined;
  let isGround = false;

  // Ground y = 0 intersection
  if (dir.y < -0.0005 && origin.y > 0) {
    const tGround = -origin.y / dir.y;
    if (tGround > 0 && tGround < bestDist) {
      bestDist = tGround;
      isGround = true;
    }
  }

  const invDir = new THREE.Vector3(
    Math.abs(dir.x) > 1e-6 ? 1 / dir.x : 1e8,
    Math.abs(dir.y) > 1e-6 ? 1 / dir.y : 1e8,
    Math.abs(dir.z) > 1e-6 ? 1 / dir.z : 1e8
  );

  for (let i = 0; i < colliders.length; i++) {
    const t = rayIntersectAABB(origin, invDir, colliders[i], bestDist);
    if (t !== null && t < bestDist) {
      bestDist = t;
      hitCollider = colliders[i];
      isGround = false;
    }
  }

  if (bestDist < maxDist) {
    return {
      distance: bestDist,
      point: origin.clone().addScaledVector(dir, bestDist),
      isGround,
      collider: hitCollider,
    };
  }
  return null;
}

export function hasLineOfSight(
  from: THREE.Vector3,
  to: THREE.Vector3,
  colliders: WorldCollider[]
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
  for (let i = 0; i < colliders.length; i++) {
    const t = rayIntersectAABB(from, invDir, colliders[i], dist - 0.35);
    if (t !== null && t > 0.2 && t < dist - 0.35) {
      return false;
    }
  }
  return true;
}

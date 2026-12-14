import * as THREE from 'three';
import { GraphicsPreset } from '../types/game';

interface TracerLine {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  endScale: number;
}

export interface ActiveFlare {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  mesh: THREE.Group;
}

interface EmpBurst {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

export class WeatherFX {
  private scene: THREE.Scene;
  private rainMesh: THREE.InstancedMesh;
  private rainCount = 640;
  private rainPositions: Float32Array;
  private rainSpeeds: Float32Array;

  private ashMesh: THREE.InstancedMesh;
  private ashCount = 200;
  private ashPositions: Float32Array;
  private dummy = new THREE.Object3D();

  private tracers: TracerLine[] = [];
  private rings: ShockRing[] = [];
  private empBursts: EmpBurst[] = [];
  readonly activeFlares: ActiveFlare[] = [];
  private flareLight: THREE.PointLight;
  private extractSmokeMeshes: THREE.Mesh[] = [];
  private fireLights: { light: THREE.PointLight; baseInt: number; phase: number }[] = [];

  private tracerGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.0, 5);
  private tracerMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.92 });
  private railTracerMat = new THREE.MeshBasicMaterial({ color: 0x6ce8ff, transparent: true, opacity: 0.98 });
  private ringGeo = new THREE.RingGeometry(0.6, 1.0, 28);

  lightningIntensity = 0;
  private nextLightningTimer = 14;
  private onThunder?: (pos: THREE.Vector3) => void;

  constructor(scene: THREE.Scene, onThunder?: (pos: THREE.Vector3) => void) {
    this.scene = scene;
    this.onThunder = onThunder;
    this.tracerGeo.rotateX(Math.PI / 2);
    this.ringGeo.rotateX(-Math.PI / 2);

    this.flareLight = new THREE.PointLight(0xff4216, 0, 22);
    this.scene.add(this.flareLight);

    // Rain instanced streaks
    const rainGeo = new THREE.BoxGeometry(0.018, 1.35, 0.018);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0x9aaec0,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, this.rainCount);
    this.rainMesh.frustumCulled = false;
    this.rainPositions = new Float32Array(this.rainCount * 3);
    this.rainSpeeds = new Float32Array(this.rainCount);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainPositions[i * 3] = (Math.random() - 0.5) * 44;
      this.rainPositions[i * 3 + 1] = Math.random() * 24;
      this.rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 44;
      this.rainSpeeds[i] = 24 + Math.random() * 10;
    }
    this.scene.add(this.rainMesh);

    // Glowing ash embers
    const ashGeo = new THREE.SphereGeometry(0.045, 5, 4);
    const ashMat = new THREE.MeshBasicMaterial({
      color: 0xff8a3c,
      transparent: true,
      opacity: 0.72,
    });
    this.ashMesh = new THREE.InstancedMesh(ashGeo, ashMat, this.ashCount);
    this.ashMesh.frustumCulled = false;
    this.ashPositions = new Float32Array(this.ashCount * 3);
    for (let i = 0; i < this.ashCount; i++) {
      this.ashPositions[i * 3] = (Math.random() - 0.5) * 42;
      this.ashPositions[i * 3 + 1] = Math.random() * 14;
      this.ashPositions[i * 3 + 2] = (Math.random() - 0.5) * 42;
    }
    this.scene.add(this.ashMesh);
  }

  setGraphicsPreset(preset: GraphicsPreset): void {
    const activeRain = preset === 'ultra' ? 640 : preset === 'balanced' ? 400 : 220;
    this.rainMesh.count = activeRain;
    this.ashMesh.count = preset === 'performance' ? 90 : 200;
  }

  registerFireLight(light: THREE.PointLight, baseInt: number): void {
    this.fireLights.push({ light, baseInt, phase: Math.random() * 10 });
  }

  spawnTracer(start: THREE.Vector3, end: THREE.Vector3, isRail = false): void {
    const dist = start.distanceTo(end);
    if (dist < 0.2) return;
    const mat = (isRail ? this.railTracerMat : this.tracerMat).clone();
    const mesh = new THREE.Mesh(this.tracerGeo, mat);
    mesh.position.copy(start).lerp(end, 0.5);
    mesh.lookAt(end);
    mesh.scale.set(isRail ? 2.4 : 1.0, isRail ? 2.4 : 1.0, dist);
    this.scene.add(mesh);
    this.tracers.push({ mesh, life: isRail ? 0.24 : 0.11, maxLife: isRail ? 0.24 : 0.11 });
  }

  spawnShockRing(pos: THREE.Vector3, color = 0x9aa2a8, endScale = 6.5, maxLife = 0.55): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(pos.x, 0.08, pos.z);
    this.scene.add(mesh);
    this.rings.push({ mesh, mat, life: maxLife, maxLife, endScale });
  }

  spawnImpactSparks(pos: THREE.Vector3, isMetal: boolean): void {
    this.spawnShockRing(pos, isMetal ? 0xffae42 : 0x8b1111, isMetal ? 0.85 : 0.6, 0.2);
  }

  spawnFlare(origin: THREE.Vector3, dir: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(origin);
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.28, 8),
      new THREE.MeshBasicMaterial({ color: 0xff4518 })
    );
    group.add(body);
    this.scene.add(group);

    const vel = dir.clone().normalize().multiplyScalar(15);
    vel.y = 6.5;
    this.activeFlares.push({ pos: group.position, vel, life: 13.0, mesh: group });
  }

  spawnEmpBlast(pos: THREE.Vector3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x52dcff,
      transparent: true,
      opacity: 0.65,
      wireframe: true,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), mat);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.empBursts.push({ mesh, mat, life: 0.55, maxLife: 0.55 });
    this.spawnShockRing(pos, 0x52dcff, 16, 0.75);
  }

  spawnExtractionBeaconSmoke(pos: THREE.Vector3): void {
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.55 + i * 0.22, 8, 6),
        new THREE.MeshBasicMaterial({
          color: i < 2 ? 0x35e078 : 0xd0d8dc,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
        })
      );
      m.position.set(pos.x + (Math.random() - 0.5) * 0.6, 0.8 + i * 2.1, pos.z + (Math.random() - 0.5) * 0.6);
      m.userData = { origin: pos.clone(), idx: i };
      this.scene.add(m);
      this.extractSmokeMeshes.push(m);
    }
  }

  update(dt: number, timeSec: number, playerPos: THREE.Vector3): void {
    // Update rain around player
    const rc = this.rainMesh.count;
    for (let i = 0; i < rc; i++) {
      let rx = this.rainPositions[i * 3];
      let ry = this.rainPositions[i * 3 + 1];
      let rz = this.rainPositions[i * 3 + 2];
      ry -= this.rainSpeeds[i] * dt;
      rx -= 3.2 * dt;
      if (ry < 0) {
        ry = 22 + Math.random() * 4;
        rx = (Math.random() - 0.5) * 44;
        rz = (Math.random() - 0.5) * 44;
      }
      this.rainPositions[i * 3] = rx;
      this.rainPositions[i * 3 + 1] = ry;
      this.rainPositions[i * 3 + 2] = rz;

      this.dummy.position.set(playerPos.x + rx, ry, playerPos.z + rz);
      this.dummy.rotation.set(0, 0, 0.12);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;

    // Update drifting ash embers
    const ac = this.ashMesh.count;
    for (let i = 0; i < ac; i++) {
      let ax = this.ashPositions[i * 3] + Math.sin(timeSec * 0.9 + i) * 1.1 * dt;
      let ay = this.ashPositions[i * 3 + 1] + (0.65 + (i % 5) * 0.14) * dt;
      let az = this.ashPositions[i * 3 + 2] + Math.cos(timeSec * 0.7 + i) * 0.9 * dt;
      if (ay > 14) {
        ay = 0.2;
        ax = (Math.random() - 0.5) * 42;
        az = (Math.random() - 0.5) * 42;
      }
      this.ashPositions[i * 3] = ax;
      this.ashPositions[i * 3 + 1] = ay;
      this.ashPositions[i * 3 + 2] = az;

      this.dummy.position.set(playerPos.x + ax, ay, playerPos.z + az);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.ashMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.ashMesh.instanceMatrix.needsUpdate = true;

    // Periodic lightning
    this.nextLightningTimer -= dt;
    if (this.nextLightningTimer <= 0) {
      this.lightningIntensity = 1.0;
      this.nextLightningTimer = 15 + Math.random() * 18;
      setTimeout(() => {
        this.onThunder?.(new THREE.Vector3(playerPos.x + (Math.random() - 0.5) * 60, 20, playerPos.z - 50));
      }, 550);
    }
    this.lightningIntensity = Math.max(0, this.lightningIntensity - dt * 3.4);

    // Fire flicker lights
    for (const fl of this.fireLights) {
      fl.light.intensity = fl.baseInt + Math.sin(timeSec * 14 + fl.phase) * 0.9 + Math.cos(timeSec * 23 + fl.phase) * 0.6;
    }

    // Tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        this.scene.remove(tr.mesh);
        (tr.mesh.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      } else {
        (tr.mesh.material as THREE.MeshBasicMaterial).opacity = tr.life / tr.maxLife;
      }
    }

    // Shock rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.scene.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
      } else {
        const p = 1 - r.life / r.maxLife;
        const s = 0.5 + p * r.endScale;
        r.mesh.scale.set(s, s, s);
        r.mat.opacity = (1 - p) * 0.72;
      }
    }

    // EMP spheres
    for (let i = this.empBursts.length - 1; i >= 0; i--) {
      const e = this.empBursts[i];
      e.life -= dt;
      if (e.life <= 0) {
        this.scene.remove(e.mesh);
        e.mesh.geometry.dispose();
        e.mat.dispose();
        this.empBursts.splice(i, 1);
      } else {
        const p = 1 - e.life / e.maxLife;
        const s = 1 + p * 16;
        e.mesh.scale.setScalar(s);
        e.mat.opacity = (1 - p) * 0.65;
      }
    }

    // Thrown Decoy Flares
    for (let i = this.activeFlares.length - 1; i >= 0; i--) {
      const f = this.activeFlares[i];
      f.life -= dt;
      if (f.pos.y > 0.14) {
        f.vel.y -= 18 * dt;
        f.pos.addScaledVector(f.vel, dt);
        if (f.pos.y <= 0.14) {
          f.pos.y = 0.14;
          f.vel.set(0, 0, 0);
          this.spawnShockRing(f.pos, 0xff4518, 5.5, 0.5);
        }
      }
      if (f.life <= 0) {
        this.scene.remove(f.mesh);
        this.activeFlares.splice(i, 1);
      }
    }
    if (this.activeFlares.length > 0) {
      const f0 = this.activeFlares[0];
      this.flareLight.position.set(f0.pos.x, f0.pos.y + 0.5, f0.pos.z);
      this.flareLight.intensity = 7.5 + Math.sin(timeSec * 24) * 2.5;
    } else {
      this.flareLight.intensity = 0;
    }

    // Extraction rising smoke
    for (const sm of this.extractSmokeMeshes) {
      const ud = sm.userData as { origin: THREE.Vector3; idx: number };
      const cyc = (timeSec * 1.4 + ud.idx * 0.9) % 6.0;
      sm.position.set(
        ud.origin.x + Math.sin(timeSec * 1.6 + ud.idx) * (0.25 + cyc * 0.2),
        0.7 + cyc * 2.6,
        ud.origin.z + Math.cos(timeSec * 1.3 + ud.idx) * 0.4
      );
      const scale = 0.7 + cyc * 0.35;
      sm.scale.setScalar(scale);
    }
  }

  dispose(): void {
    this.scene.remove(this.rainMesh);
    this.scene.remove(this.ashMesh);
    this.scene.remove(this.flareLight);
    for (const t of this.tracers) this.scene.remove(t.mesh);
    for (const r of this.rings) this.scene.remove(r.mesh);
    for (const e of this.empBursts) this.scene.remove(e.mesh);
    for (const f of this.activeFlares) this.scene.remove(f.mesh);
    for (const s of this.extractSmokeMeshes) this.scene.remove(s);
    this.tracers = [];
    this.rings = [];
    this.empBursts = [];
    this.activeFlares.length = 0;
    this.extractSmokeMeshes = [];
    this.fireLights = [];
  }
}

import * as THREE from 'three';
import { assetLoader } from '../core/AssetLoader';
import { WorldCollider } from '../rendering/MapBuilder';
import { ActiveFlare, WeatherFX } from '../rendering/WeatherFX';
import { hasLineOfSight, raycastWorld } from '../gameplay/PhysicsHelper';

export interface HumanTarget {
  id: string;
  faction: 'player' | 'ash_runner' | 'iron_choir';
  pos: THREE.Vector3;
  eyeHeight: number;
  noiseLevel: number;
  alive: boolean;
  applyDamage: (dmg: number, armorPen: number, bleedChance: number, source: string) => void;
}

interface IKLeg {
  hipLocal: THREE.Vector3;
  restLocal: THREE.Vector3;
  footPos: THREE.Vector3;
  startFoot: THREE.Vector3;
  targetFoot: THREE.Vector3;
  stepping: boolean;
  stepProgress: number;
  upperMesh: THREE.Group;
  lowerMesh: THREE.Group;
  upperLen: number;
  lowerLen: number;
}

export type TriPodKind = 'harvester' | 'stalker';
export type TriPodState = 'patrol' | 'investigate' | 'charging' | 'firing' | 'venting' | 'stunned';

export class TriPodAI {
  readonly id: string;
  readonly kind: TriPodKind;
  readonly isBoss: boolean;
  readonly root = new THREE.Group();
  readonly bodyGroup = new THREE.Group();
  readonly pos = new THREE.Vector3();
  yaw = 0;

  hp: number;
  maxHp: number;
  alive = true;
  state: TriPodState = 'patrol';
  stateTimer = 0;
  stunTimer = 0;
  alerted = false;

  private route: THREE.Vector3[];
  private routeIdx = 0;
  private investigatePos: THREE.Vector3 | null = null;
  private lockTarget: HumanTarget | null = null;
  private beamCurrentGround = new THREE.Vector3();
  private beamTargetStart = new THREE.Vector3();
  private beamTargetEnd = new THREE.Vector3();

  private legs: IKLeg[] = [];
  private hullHoverY: number;
  private eyeMat: THREE.MeshStandardMaterial | null = null;
  private ventMat: THREE.MeshStandardMaterial | null = null;
  private coneMesh: THREE.Mesh;
  private beamMesh: THREE.Mesh;
  private beamLight: THREE.PointLight | null = null;
  private eyeLight: THREE.PointLight | null = null;
  private stalkerFireCd = 0;
  private hornCooldown = 0;

  // Hitboxes / Weak point offsets in world space updated each frame
  readonly hullWorldPos = new THREE.Vector3();
  readonly eyeWorldPos = new THREE.Vector3();
  readonly ventWorldPos = new THREE.Vector3();

  constructor(
    id: string,
    kind: TriPodKind,
    route: THREE.Vector3[],
    scene: THREE.Scene,
    blackoutMode: boolean,
    isBoss = false
  ) {
    this.id = id;
    this.kind = kind;
    this.isBoss = isBoss;
    this.route = route.map((v) => v.clone());
    this.pos.copy(route[0]);

    const hpMult = blackoutMode ? 1.35 : 1.0;
    if (kind === 'harvester') {
      this.maxHp = Math.round((isBoss ? 2200 : 1200) * hpMult);
      this.hullHoverY = isBoss ? 29.0 : 25.5;
    } else {
      this.maxHp = Math.round(240 * hpMult);
      this.hullHoverY = 5.4;
    }
    this.hp = this.maxHp;

    const bodyModel = assetLoader.cloneModel(
      kind === 'harvester' ? 'tripod_harvester_body' : 'tripod_stalker_body',
      true
    );
    if (isBoss) bodyModel.scale.setScalar(1.18);
    this.bodyGroup.add(bodyModel);
    this.bodyGroup.position.set(this.pos.x, this.hullHoverY, this.pos.z);
    this.root.add(this.bodyGroup);

    bodyModel.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh;
        if (mesh.name.includes('Eye_Core')) {
          this.eyeMat = mesh.material as THREE.MeshStandardMaterial;
        } else if (mesh.name.includes('Vent_Core') || mesh.name.includes('WeakPoint_Core')) {
          this.ventMat = mesh.material as THREE.MeshStandardMaterial;
        }
      }
    });

    // Eye point light & Volumetric Fresnel Searchlight Cone (smooth edge + length falloff)
    const coneLen = kind === 'harvester' ? 36 : 16;
    const coneRad = kind === 'harvester' ? 5.8 : 2.4;
    const coneGeo = new THREE.ConeGeometry(coneRad, coneLen, 24, 1, true);
    coneGeo.translate(0, -coneLen * 0.5, 0);
    coneGeo.rotateX(-Math.PI * 0.24);
    const coneShader = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffaa3b) },
        uOpacity: { value: 0.34 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec3 n = normalize(vNormalView);
          vec3 v = normalize(vViewPos);
          float fresnel = pow(abs(dot(n, v)), 1.75);
          float along = smoothstep(0.0, 0.72, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
          float alpha = fresnel * along * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.coneMesh = new THREE.Mesh(coneGeo, coneShader);
    this.coneMesh.position.set(0, -0.4, kind === 'harvester' ? 4.8 : 1.6);
    this.bodyGroup.add(this.coneMesh);

    if (kind === 'harvester') {
      this.eyeLight = new THREE.PointLight(0xff9b38, 36, 78);
      this.eyeLight.position.set(0, -0.8, 5.2);
      this.bodyGroup.add(this.eyeLight);
    }

    // Thermal Heat-Ray Beam mesh
    const beamGeo = new THREE.CylinderGeometry(0.28, 0.62, 1.0, 10);
    beamGeo.rotateX(Math.PI / 2);
    this.beamMesh = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({ color: 0xffc66e, transparent: true, opacity: 0.96 })
    );
    this.beamMesh.visible = false;
    this.root.add(this.beamMesh);

    if (kind === 'harvester') {
      this.beamLight = new THREE.PointLight(0xff6b21, 0, 28);
      this.root.add(this.beamLight);
    }

    // 3 Analytical 2-Bone IK Legs
    const legUpper = kind === 'harvester' ? 16.5 : 3.6;
    const legLower = kind === 'harvester' ? 17.5 : 3.9;
    const restDist = kind === 'harvester' ? 10.5 : 2.9;
    const hipRad = kind === 'harvester' ? 3.2 : 0.72;
    const legThick = kind === 'harvester' ? 1.85 : 0.45;

    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3 + Math.PI / 6;
      const upperMesh = assetLoader.cloneModel('tripod_leg_segment');
      const lowerMesh = assetLoader.cloneModel('tripod_leg_segment');
      upperMesh.scale.set(legThick, legUpper, legThick);
      lowerMesh.scale.set(legThick * 0.85, legLower, legThick * 0.85);
      this.root.add(upperMesh);
      this.root.add(lowerMesh);

      const footWorld = new THREE.Vector3(
        this.pos.x + Math.cos(ang) * restDist,
        0,
        this.pos.z + Math.sin(ang) * restDist
      );
      this.legs.push({
        hipLocal: new THREE.Vector3(Math.cos(ang) * hipRad, -1.2, Math.sin(ang) * hipRad),
        restLocal: new THREE.Vector3(Math.cos(ang) * restDist, 0, Math.sin(ang) * restDist),
        footPos: footWorld.clone(),
        startFoot: footWorld.clone(),
        targetFoot: footWorld.clone(),
        stepping: false,
        stepProgress: 0,
        upperMesh,
        lowerMesh,
        upperLen: legUpper,
        lowerLen: legLower,
      });
    }

    this.updateIKLegs(0.016, 0, () => {});
    scene.add(this.root);
  }

  private setConeVisual(hexColor: number, opacity: number): void {
    const shader = this.coneMesh.material as THREE.ShaderMaterial;
    if (shader.uniforms?.uColor) {
      shader.uniforms.uColor.value.setHex(hexColor);
      shader.uniforms.uOpacity.value = opacity;
    }
  }

  alertToNoise(noisePos: THREE.Vector3, radius: number): void {
    if (!this.alive || this.state === 'stunned' || this.state === 'firing') return;
    if (this.pos.distanceTo(noisePos) <= radius + (this.kind === 'harvester' ? 28 : 16)) {
      this.investigatePos = noisePos.clone();
      if (this.state === 'patrol') {
        this.state = 'investigate';
        this.stateTimer = 8.0;
      }
    }
  }

  applyEmpStun(center: THREE.Vector3, radius: number): boolean {
    if (!this.alive) return false;
    const d = Math.hypot(this.pos.x - center.x, this.pos.z - center.z);
    if (d <= radius + (this.kind === 'harvester' ? 8 : 3)) {
      this.stunTimer = 8.0;
      this.state = 'stunned';
      this.beamMesh.visible = false;
      if (this.beamLight) this.beamLight.intensity = 0;
      return true;
    }
    return false;
  }

  applyHitDamage(hitPoint: THREE.Vector3, rawDmg: number, armorPen: number): { dmg: number; isCrit: boolean } {
    if (!this.alive) return { dmg: 0, isCrit: false };
    const eyeDist = hitPoint.distanceTo(this.eyeWorldPos);
    const ventDist = hitPoint.distanceTo(this.ventWorldPos);
    const critThresh = this.kind === 'harvester' ? 3.2 : 1.25;
    const isCrit = eyeDist < critThresh || ventDist < critThresh || (this.state === 'venting' && hitPoint.y > this.hullHoverY - 2);

    const armorMult = isCrit ? (this.state === 'venting' ? 3.4 : 2.6) : 0.35 + armorPen * 0.65;
    const finalDmg = rawDmg * armorMult;
    this.hp = Math.max(0, this.hp - finalDmg);

    if (this.hp <= 0) {
      this.alive = false;
      this.beamMesh.visible = false;
      if (this.beamLight) this.beamLight.intensity = 0;
      this.coneMesh.visible = false;
      if (this.eyeLight) this.eyeLight.intensity = 0;
    }
    return { dmg: finalDmg, isCrit };
  }

  update(
    dt: number,
    timeSec: number,
    targets: HumanTarget[],
    flares: ActiveFlare[],
    colliders: WorldCollider[],
    blackoutMode: boolean,
    callbacks: {
      onStep: (pos: THREE.Vector3, isHarvester: boolean) => void;
      onHorn: (pos: THREE.Vector3) => void;
      onBeamStart: (pos: THREE.Vector3) => void;
      onStalkerBolt: (from: THREE.Vector3, to: THREE.Vector3, target: HumanTarget) => void;
      fx: WeatherFX;
    }
  ): void {
    if (!this.alive) {
      // Dramatic collapse animation on destruction
      if (this.bodyGroup.position.y > 2.2) {
        this.bodyGroup.position.y = Math.max(2.0, this.bodyGroup.position.y - dt * 16);
        this.bodyGroup.rotation.z += dt * 0.7;
        this.bodyGroup.rotation.x += dt * 0.4;
        this.updateIKLegs(dt, timeSec, () => {});
      }
      return;
    }

    this.hornCooldown = Math.max(0, this.hornCooldown - dt);
    this.stalkerFireCd = Math.max(0, this.stalkerFireCd - dt);

    // 1. Check EMP stun
    if (this.stunTimer > 0) {
      this.stunTimer -= dt;
      this.state = 'stunned';
      this.setConeVisual(0x46d8ff, 0.22 + Math.sin(timeSec * 36) * 0.12);
      this.eyeLight?.color.setHex(0x46d8ff);
      if (this.eyeMat) this.eyeMat.emissive.setHex(0x46d8ff);
      this.bodyGroup.position.y = this.hullHoverY + Math.sin(timeSec * 32) * 0.16;
      if (this.stunTimer <= 0) {
        this.state = 'patrol';
      }
      this.updateWorldMarkers();
      return;
    }

    // 2. Active Flares pull attention first!
    let activeFlare: ActiveFlare | null = null;
    for (const f of flares) {
      if (this.pos.distanceTo(f.pos) < 62) {
        activeFlare = f;
        break;
      }
    }

    // 3. Scan for visible/audible Human targets (crouching cuts visual lock range sharply!)
    const baseDetect = this.kind === 'harvester' ? 48 : 34;
    let bestTarget: HumanTarget | null = null;
    let bestScore = -1;

    if (!activeFlare) {
      for (const t of targets) {
        if (!t.alive) continue;
        const dist = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
        const isCrouched = t.eyeHeight < 1.1;
        const visRange = isCrouched ? baseDetect * 0.56 : baseDetect;
        if (dist > Math.max(visRange, t.noiseLevel * 0.75)) continue;

        const eyePos = new THREE.Vector3(this.pos.x, this.hullHoverY - 0.8, this.pos.z);
        const tgtPoint = new THREE.Vector3(t.pos.x, t.eyeHeight, t.pos.z);
        const los = hasLineOfSight(eyePos, tgtPoint, colliders);
        if (!los) continue;

        const toTgt = new THREE.Vector3(t.pos.x - this.pos.x, 0, t.pos.z - this.pos.z).normalize();
        const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
        const dot = fwd.dot(toTgt);
        const inCone = dot > 0.48 && dist <= visRange;
        const heard = dist < t.noiseLevel * 0.65;

        if (inCone || heard) {
          const score = (inCone ? 100 : 40) - dist + t.noiseLevel * 0.4;
          if (score > bestScore) {
            bestScore = score;
            bestTarget = t;
          }
        }
      }
    }

    const speedMult = blackoutMode ? 1.25 : 1.0;

    // 4. State machine
    if (this.kind === 'harvester') {
      this.updateHarvesterBehavior(dt, timeSec, bestTarget, activeFlare, speedMult, colliders, callbacks);
    } else {
      this.updateStalkerBehavior(dt, timeSec, bestTarget, activeFlare, speedMult, callbacks);
    }

    // Subtle mechanical hull bob from stepping stride
    const bob = Math.sin(timeSec * (this.kind === 'harvester' ? 2.1 : 5.2)) * (this.kind === 'harvester' ? 0.38 : 0.15);
    this.bodyGroup.position.set(this.pos.x, this.hullHoverY + bob, this.pos.z);
    this.bodyGroup.rotation.y = this.yaw;

    this.updateWorldMarkers();
    this.updateIKLegs(dt, timeSec, (footPos) => {
      callbacks.onStep(footPos, this.kind === 'harvester');
      if (this.kind === 'harvester') {
        callbacks.fx.spawnShockRing(footPos, 0x80888f, 6.2, 0.65);
      }
    });
  }

  private updateHarvesterBehavior(
    dt: number,
    timeSec: number,
    bestTarget: HumanTarget | null,
    activeFlare: ActiveFlare | null,
    speedMult: number,
    colliders: WorldCollider[],
    callbacks: {
      onHorn: (pos: THREE.Vector3) => void;
      onBeamStart: (pos: THREE.Vector3) => void;
      fx: WeatherFX;
    }
  ): void {
    this.alerted = this.state === 'charging' || this.state === 'firing' || bestTarget !== null;

    if (this.state === 'charging') {
      this.stateTimer -= dt;
      this.setConeVisual(0xff2211, 0.45 + Math.sin(timeSec * 30) * 0.14);
      this.eyeLight?.color.setHex(0xff2a14);
      this.eyeMat?.emissive.setHex(0xff2208);

      if (this.lockTarget && this.lockTarget.alive) {
        this.turnToward(this.lockTarget.pos, dt * 2.2);
        this.beamTargetEnd.copy(this.lockTarget.pos);
      }
      if (this.stateTimer <= 0) {
        this.state = 'firing';
        this.stateTimer = 2.1;
        this.beamTargetStart.copy(this.beamTargetEnd).add(new THREE.Vector3(-4, 0, -3));
        this.beamCurrentGround.copy(this.beamTargetStart);
        callbacks.onBeamStart(this.pos);
      }
      return;
    }

    if (this.state === 'firing') {
      this.stateTimer -= dt;
      const frac = 1 - Math.max(0, this.stateTimer) / 2.1;
      if (this.lockTarget && this.lockTarget.alive) {
        this.beamTargetEnd.lerp(this.lockTarget.pos, dt * 1.6);
      }
      this.beamCurrentGround.lerpVectors(this.beamTargetStart, this.beamTargetEnd, Math.min(1, frac * 1.15));

      // Raycast from Eye down toward sweeping beam ground spot so tall cover/cars protect crouched players!
      const beamOrigin = this.eyeWorldPos.clone();
      const dir = new THREE.Vector3().subVectors(
        new THREE.Vector3(this.beamCurrentGround.x, 0.2, this.beamCurrentGround.z),
        beamOrigin
      );
      const len = dir.length();
      dir.normalize();
      const hit = raycastWorld(beamOrigin, dir, len + 2, colliders);
      const impactPt = hit ? hit.point : new THREE.Vector3(this.beamCurrentGround.x, 0.15, this.beamCurrentGround.z);

      this.beamMesh.visible = true;
      const beamLen = beamOrigin.distanceTo(impactPt);
      this.beamMesh.position.copy(beamOrigin).lerp(impactPt, 0.5);
      this.beamMesh.lookAt(impactPt);
      this.beamMesh.scale.set(1, 1, beamLen);

      if (this.beamLight) {
        this.beamLight.position.copy(impactPt).setY(impactPt.y + 1.4);
        this.beamLight.intensity = 22 + Math.sin(timeSec * 45) * 6;
      }

      if (Math.random() < 0.35) {
        callbacks.fx.spawnShockRing(impactPt, 0xff5b1c, 2.4, 0.28);
      }

      // Check damage to ALL humans near beam impact (Player, Ash-Runners, Iron Choir!)
      if (this.lockTarget && this.lockTarget.alive) {
        const dImpact = Math.hypot(this.lockTarget.pos.x - impactPt.x, this.lockTarget.pos.z - impactPt.z);
        if (dImpact < 3.4) {
          this.lockTarget.applyDamage(56 * dt, 0.72, 0.45 * dt, 'Incinerated by Harvester Heat-Ray');
        }
      }

      if (this.stateTimer <= 0) {
        this.beamMesh.visible = false;
        if (this.beamLight) this.beamLight.intensity = 0;
        this.state = 'venting';
        this.stateTimer = 3.2;
      }
      return;
    }

    if (this.state === 'venting') {
      this.stateTimer -= dt;
      this.setConeVisual(0x46c8ff, 0.18);
      this.ventMat?.emissive.setHex(0x3be6ff);
      if (this.ventMat) this.ventMat.emissiveIntensity = 8.0;
      if (this.stateTimer <= 0) {
        if (this.ventMat) this.ventMat.emissiveIntensity = 4.2;
        this.state = 'patrol';
        this.lockTarget = null;
      }
      return;
    }

    // Normal Patrol / Investigate
    this.beamMesh.visible = false;
    if (this.beamLight) this.beamLight.intensity = 0;

    if (bestTarget) {
      this.lockTarget = bestTarget;
      this.state = 'charging';
      this.stateTimer = 1.65;
      if (this.hornCooldown <= 0) {
        this.hornCooldown = 10.0;
        callbacks.onHorn(this.pos);
      }
      return;
    }

    if (activeFlare) {
      this.setConeVisual(0xff6b22, 0.36);
      this.eyeLight?.color.setHex(0xff6b22);
      this.eyeMat?.emissive.setHex(0xff6b22);
      this.moveToward(activeFlare.pos, 4.4 * speedMult, dt);
      return;
    }

    if (this.state === 'investigate' && this.investigatePos) {
      this.stateTimer -= dt;
      this.setConeVisual(0xff8e2b, 0.35);
      this.eyeMat?.emissive.setHex(0xff8e2b);
      this.moveToward(this.investigatePos, 4.2 * speedMult, dt);
      if (this.stateTimer <= 0 || Math.hypot(this.pos.x - this.investigatePos.x, this.pos.z - this.investigatePos.z) < 6) {
        this.state = 'patrol';
        this.investigatePos = null;
      }
      return;
    }

    // Waypoint patrol
    this.setConeVisual(0xffae3d, 0.3);
    this.eyeLight?.color.setHex(0xff9b38);
    this.eyeMat?.emissive.setHex(0xff8a24);
    const wp = this.route[this.routeIdx];
    this.moveToward(wp, 3.8 * speedMult, dt);
    if (Math.hypot(this.pos.x - wp.x, this.pos.z - wp.z) < 5.0) {
      this.routeIdx = (this.routeIdx + 1) % this.route.length;
    }
  }

  private updateStalkerBehavior(
    dt: number,
    _timeSec: number,
    bestTarget: HumanTarget | null,
    activeFlare: ActiveFlare | null,
    speedMult: number,
    callbacks: {
      onStalkerBolt: (from: THREE.Vector3, to: THREE.Vector3, target: HumanTarget) => void;
    }
  ): void {
    this.alerted = bestTarget !== null;

    if (activeFlare) {
      this.setConeVisual(0xff6b22, 0.34);
      this.moveToward(activeFlare.pos, 6.2 * speedMult, dt);
      return;
    }

    if (bestTarget) {
      this.setConeVisual(0xff2414, 0.42);
      this.eyeLight?.color.setHex(0xff2414);
      const dist = Math.hypot(bestTarget.pos.x - this.pos.x, bestTarget.pos.z - this.pos.z);
      if (dist > 14) {
        this.moveToward(bestTarget.pos, 6.6 * speedMult, dt);
      } else {
        this.turnToward(bestTarget.pos, dt * 4.2);
      }
      if (this.stalkerFireCd <= 0 && dist < 42) {
        this.stalkerFireCd = 1.35;
        const tgtPt = new THREE.Vector3(bestTarget.pos.x, bestTarget.eyeHeight - 0.15, bestTarget.pos.z);
        callbacks.onStalkerBolt(this.eyeWorldPos.clone(), tgtPt, bestTarget);
      }
      return;
    }

    if (this.state === 'investigate' && this.investigatePos) {
      this.stateTimer -= dt;
      this.setConeVisual(0xff7722, 0.32);
      this.moveToward(this.investigatePos, 5.8 * speedMult, dt);
      if (this.stateTimer <= 0 || Math.hypot(this.pos.x - this.investigatePos.x, this.pos.z - this.investigatePos.z) < 3.5) {
        this.state = 'patrol';
      }
      return;
    }

    this.setConeVisual(0xff5224, 0.28);
    this.eyeLight?.color.setHex(0xff5224);
    const wp = this.route[this.routeIdx];
    this.moveToward(wp, 5.2 * speedMult, dt);
    if (Math.hypot(this.pos.x - wp.x, this.pos.z - wp.z) < 3.5) {
      this.routeIdx = (this.routeIdx + 1) % this.route.length;
    }
  }

  private turnToward(target: THREE.Vector3, maxTurn: number): void {
    const desired = Math.atan2(target.x - this.pos.x, target.z - this.pos.z);
    let diff = desired - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += Math.max(-maxTurn, Math.min(maxTurn, diff));
  }

  private moveToward(target: THREE.Vector3, speed: number, dt: number): void {
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.2) return;
    this.turnToward(target, dt * (this.kind === 'harvester' ? 1.15 : 3.2));
    this.pos.x += (dx / dist) * speed * dt;
    this.pos.z += (dz / dist) * speed * dt;
  }

  private updateWorldMarkers(): void {
    this.hullWorldPos.copy(this.bodyGroup.position);
    const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.eyeWorldPos
      .copy(this.bodyGroup.position)
      .addScaledVector(fwd, this.kind === 'harvester' ? 5.0 : 1.7)
      .add(new THREE.Vector3(0, 0.3, 0));
    this.ventWorldPos
      .copy(this.bodyGroup.position)
      .addScaledVector(fwd, this.kind === 'harvester' ? -3.2 : -1.55)
      .add(new THREE.Vector3(0, this.kind === 'harvester' ? 1.9 : 0.2, 0));
  }

  private updateIKLegs(dt: number, _timeSec: number, onFootPlant: (foot: THREE.Vector3) => void): void {
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const anyStepping = this.legs.some((l) => l.stepping);
    const stepTrigger = this.kind === 'harvester' ? 7.8 : 2.1;
    const stepLift = this.kind === 'harvester' ? 5.4 : 1.45;
    const stepSpeed = this.kind === 'harvester' ? 2.1 : 5.2;

    // Step triggering (staggered 3-phase tripod gait)
    if (!anyStepping) {
      let worstIdx = -1;
      let worstDist = stepTrigger;
      for (let i = 0; i < this.legs.length; i++) {
        const leg = this.legs[i];
        const rx = this.pos.x + leg.restLocal.x * cosY + leg.restLocal.z * sinY;
        const rz = this.pos.z - leg.restLocal.x * sinY + leg.restLocal.z * cosY;
        const d = Math.hypot(rx - leg.footPos.x, rz - leg.footPos.z);
        if (d > worstDist) {
          worstDist = d;
          worstIdx = i;
        }
      }
      if (worstIdx >= 0) {
        const leg = this.legs[worstIdx];
        leg.stepping = true;
        leg.stepProgress = 0;
        leg.startFoot.copy(leg.footPos);
        const rx = this.pos.x + leg.restLocal.x * cosY + leg.restLocal.z * sinY;
        const rz = this.pos.z - leg.restLocal.x * sinY + leg.restLocal.z * cosY;
        leg.targetFoot.set(rx, 0, rz);
      }
    }

    // Solve 2-Bone Analytical IK for each leg
    const downAxis = new THREE.Vector3(0, -1, 0);
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i];
      if (leg.stepping) {
        leg.stepProgress += dt * stepSpeed;
        if (leg.stepProgress >= 1) {
          leg.stepping = false;
          leg.footPos.copy(leg.targetFoot);
          leg.footPos.y = 0;
          onFootPlant(leg.footPos);
        } else {
          leg.footPos.lerpVectors(leg.startFoot, leg.targetFoot, leg.stepProgress);
          leg.footPos.y = Math.sin(leg.stepProgress * Math.PI) * stepLift;
        }
      }

      const hipWorld = new THREE.Vector3(
        this.bodyGroup.position.x + leg.hipLocal.x * cosY + leg.hipLocal.z * sinY,
        this.bodyGroup.position.y + leg.hipLocal.y,
        this.bodyGroup.position.z - leg.hipLocal.x * sinY + leg.hipLocal.z * cosY
      );

      const toFoot = new THREE.Vector3().subVectors(leg.footPos, hipWorld);
      const maxReach = (leg.upperLen + leg.lowerLen) * 0.985;
      const dist = Math.min(maxReach, Math.max(0.5, toFoot.length()));
      const dir = toFoot.clone().normalize();

      // Outward knee pole vector away from body center
      const outward = new THREE.Vector3(hipWorld.x - this.pos.x, 0.35, hipWorld.z - this.pos.z).normalize();
      const perp = outward.clone().addScaledVector(dir, -outward.dot(dir)).normalize();

      const cosAlpha = Math.max(
        -0.98,
        Math.min(0.98, (leg.upperLen * leg.upperLen + dist * dist - leg.lowerLen * leg.lowerLen) / (2 * leg.upperLen * dist))
      );
      const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
      const kneeWorld = hipWorld
        .clone()
        .addScaledVector(dir, leg.upperLen * cosAlpha)
        .addScaledVector(perp, leg.upperLen * sinAlpha);

      // Orient upper & lower Blender segments (which span 0 -> -1 along Y)
      const uDir = new THREE.Vector3().subVectors(kneeWorld, hipWorld).normalize();
      leg.upperMesh.position.copy(hipWorld);
      leg.upperMesh.quaternion.setFromUnitVectors(downAxis, uDir);

      const lDir = new THREE.Vector3().subVectors(leg.footPos, kneeWorld).normalize();
      leg.lowerMesh.position.copy(kneeWorld);
      leg.lowerMesh.quaternion.setFromUnitVectors(downAxis, lDir);
    }
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
  }
}

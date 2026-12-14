import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assetLoader, ModelKey } from '../core/AssetLoader';
import { WorldCollider } from '../rendering/MapBuilder';
import { ActiveFlare } from '../rendering/WeatherFX';
import { CombatVFX } from '../rendering/CombatVFX';
import { PatrolGraphNode } from '../types/game';
import {
  hasLineOfSight,
  raycastWorld,
  resolveCylinderCollisions,
} from '../gameplay/PhysicsHelper';

export interface HumanTarget {
  id: string;
  faction: 'player' | 'ash_runner' | 'iron_choir';
  pos: THREE.Vector3;
  eyeHeight: number;
  noiseLevel: number;
  isCrouching: boolean;
  inCover: boolean;
  underRoof: boolean;
  lastLoudShotAge: number;
  alive: boolean;
  applyDamage: (
    dmg: number,
    armorPen: number,
    bleedChance: number,
    source: string,
    attackerPos?: THREE.Vector3,
    isHeavyTrauma?: boolean
  ) => void;
}

export type TriPodWeakpointKind = 'eye' | 'vent' | 'knee' | 'hull';

export interface TriPodHitResult {
  dmg: number;
  isCrit: boolean;
  weakpoint: TriPodWeakpointKind;
  interruptedBeam: boolean;
  interruptedShriek: boolean;
  crippledKnee: boolean;
}

interface IKLeg {
  index: number;
  batchSlot: number;
  hipSocket: THREE.Object3D | null;
  hipFallbackLocal: THREE.Vector3;
  restLocal: THREE.Vector3;
  footPos: THREE.Vector3;
  startFoot: THREE.Vector3;
  targetFoot: THREE.Vector3;
  kneeWorldPos: THREE.Vector3;
  stepping: boolean;
  stepProgress: number;
  kneeDamageAccum: number;
  crippleTimer: number;
  upperLen: number;
  lowerLen: number;
  legThick: number;
  kneeScale: number;
  footScale: number;
  buckled: boolean;
}

export type TriPodKind = 'harvester' | 'stalker';
export type TriPodState =
  | 'patrol'
  | 'investigate'
  | 'shrieking'
  | 'charging'
  | 'firing'
  | 'venting'
  | 'stunned';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);
const ZERO_MAT = new THREE.Matrix4().makeScale(0, 0, 0);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Normalizes a mesh BufferGeometry to non-indexed {position, normal, uv, color(Float32 RGB)}
 * transformed by `mat4`, baking its material albedo tint into vertex COLOR_0 so multi-material
 * submeshes merge cleanly into 1 single draw call while retaining tonal contrast.
 */
function prepareNormalizedPartGeometry(
  mesh: THREE.Mesh,
  relMatrix: THREE.Matrix4,
  baseMatTint?: THREE.Color
): THREE.BufferGeometry | null {
  const src = mesh.geometry;
  if (!src || !src.attributes.position) return null;

  const g = src.index ? src.toNonIndexed() : src.clone();
  g.applyMatrix4(relMatrix);

  const pos = g.attributes.position;
  const count = pos.count;
  if (count === 0) {
    g.dispose();
    return null;
  }

  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }

  // Determine relative material tint so dark_alloy / gunmetal parts stay visually crisp inside merged carapace
  const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined;
  const matCol = mat?.color ?? new THREE.Color(1, 1, 1);
  const tintR = baseMatTint ? clamp(matCol.r / Math.max(0.12, baseMatTint.r), 0.25, 1.35) : matCol.r;
  const tintG = baseMatTint ? clamp(matCol.g / Math.max(0.12, baseMatTint.g), 0.25, 1.35) : matCol.g;
  const tintB = baseMatTint ? clamp(matCol.b / Math.max(0.12, baseMatTint.b), 0.25, 1.35) : matCol.b;

  const oldCol = g.attributes.color;
  const colArr = new Float32Array(count * 3);
  if (oldCol) {
    for (let i = 0; i < count; i++) {
      colArr[i * 3] = oldCol.getX(i) * tintR;
      colArr[i * 3 + 1] = oldCol.getY(i) * tintG;
      colArr[i * 3 + 2] = oldCol.getZ(i) * tintB;
    }
  } else {
    for (let i = 0; i < count; i++) {
      colArr[i * 3] = tintR;
      colArr[i * 3 + 1] = tintG;
      colArr[i * 3 + 2] = tintB;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));

  // Keep ONLY canonical attributes so mergeGeometries never rejects mismatched schemas
  for (const attrName of Object.keys(g.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv' && attrName !== 'color') {
      g.deleteAttribute(attrName);
    }
  }
  g.clearGroups();
  return g;
}

/**
 * Extracts and merges matching submeshes from a GLB template into a single BufferGeometry
 * in the root template's local coordinate frame.
 */
function buildMergedTemplateGeometry(
  modelKey: ModelKey,
  predicate?: (obj: THREE.Object3D) => boolean,
  baseMatTint?: THREE.Color
): THREE.BufferGeometry {
  const tmpl = assetLoader.getTemplate(modelKey);
  tmpl.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(tmpl.matrixWorld).invert();
  const parts: THREE.BufferGeometry[] = [];

  tmpl.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (predicate && !predicate(o)) return;
    const rel = new THREE.Matrix4().multiplyMatrices(invRoot, o.matrixWorld);
    const g = prepareNormalizedPartGeometry(m, rel, baseMatTint);
    if (g) parts.push(g);
  });

  if (parts.length === 0) {
    return new THREE.BoxGeometry(0.1, 0.1, 0.1);
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    return new THREE.BoxGeometry(0.1, 0.1, 0.1);
  }
  return merged;
}

/**
 * Merges static submeshes under `parent` whose root-relative nodes match `nodes` into a single
 * 1-draw-call mesh, removing the original multi-primitive nodes cleanly.
 */
function collapseNodesToMergedMesh(
  parent: THREE.Object3D,
  nodes: THREE.Object3D[],
  sharedMat: THREE.MeshStandardMaterial,
  name: string,
  ownedGeos: THREE.BufferGeometry[],
  castShadow = true
): THREE.Mesh | null {
  parent.updateMatrixWorld(true);
  const invParent = new THREE.Matrix4().copy(parent.matrixWorld).invert();
  const parts: THREE.BufferGeometry[] = [];
  const toRemove: THREE.Object3D[] = [];

  for (const node of nodes) {
    toRemove.push(node);
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const rel = new THREE.Matrix4().multiplyMatrices(invParent, o.matrixWorld);
      const g = prepareNormalizedPartGeometry(m, rel, sharedMat.color);
      if (g) parts.push(g);
    });
  }

  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) return null;

  for (const node of toRemove) {
    node.parent?.remove(node);
  }

  ownedGeos.push(merged);
  const mesh = new THREE.Mesh(merged, sharedMat);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * Shared InstancedMesh batcher rendering ALL TriPod articulated legs (upper, lower,
 * armored knee, glowing hydraulic Knee_Core, foot pad, and 3x animated claws per leg)
 * across the entire raid in ONLY 6 draw calls total (down from ~285 on Ch3/Ch4 — Gate 8!).
 */
export class TriPodLegBatcher {
  readonly root = new THREE.Group();
  private readonly maxLegs: number;
  private allocated = 0;

  private upperInst: THREE.InstancedMesh;
  private lowerInst: THREE.InstancedMesh;
  private kneeArmorInst: THREE.InstancedMesh;
  private kneeCoreInst: THREE.InstancedMesh;
  private footPadInst: THREE.InstancedMesh;
  private clawInst: THREE.InstancedMesh;

  private ownedGeos: THREE.BufferGeometry[] = [];
  private ownedMats: THREE.Material[] = [];

  // Cached local claw mount transforms from tripod_foot_claw.glb
  readonly clawMountLocalMatrices: THREE.Matrix4[] = [];

  private dirty = false;

  constructor(maxLegs: number, scene: THREE.Scene) {
    this.maxLegs = Math.max(3, maxLegs);
    const carapaceMat = assetLoader.getSharedMaterial('pbr_carapace');
    const darkAlloyMat = assetLoader.getSharedMaterial('pbr_dark_alloy');

    // Dedicated glowing knee-core material supporting per-instance HDR color tinting (amber vs crippled cyan)
    const kneeCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      fog: true,
    });
    this.ownedMats.push(kneeCoreMat);

    const upperGeo = buildMergedTemplateGeometry('tripod_leg_upper', undefined, carapaceMat.color);
    const lowerGeo = buildMergedTemplateGeometry('tripod_leg_lower', undefined, carapaceMat.color);
    const kneeArmorGeo = buildMergedTemplateGeometry(
      'tripod_knee_joint',
      (o) => !o.name.includes('Knee_Core'),
      carapaceMat.color
    );
    const kneeCoreGeo = buildMergedTemplateGeometry(
      'tripod_knee_joint',
      (o) => o.name.includes('Knee_Core')
    );
    const footPadGeo = buildMergedTemplateGeometry(
      'tripod_foot_claw',
      (o) => o.name.includes('Foot_Pad') || (!o.name.includes('Claw_') && !o.parent?.name.includes('Claw_')),
      carapaceMat.color
    );

    // Extract single claw geometry in Claw_0's own local pivot frame + cache all 3 Claw_Mount_0..2 matrices!
    const footTmpl = assetLoader.getTemplate('tripod_foot_claw');
    footTmpl.updateMatrixWorld(true);
    const invFoot = new THREE.Matrix4().copy(footTmpl.matrixWorld).invert();
    for (let c = 0; c < 3; c++) {
      const mount = footTmpl.getObjectByName(`Claw_Mount_${c}`) ?? footTmpl.getObjectByName(`Claw_${c}`);
      if (mount) {
        this.clawMountLocalMatrices.push(new THREE.Matrix4().multiplyMatrices(invFoot, mount.matrixWorld));
      } else {
        const ang = (c * Math.PI * 2) / 3;
        const m = new THREE.Matrix4().makeRotationY(ang);
        m.setPosition(Math.sin(ang) * 0.45, 0.14, Math.cos(ang) * 0.45);
        this.clawMountLocalMatrices.push(m);
      }
    }

    const claw0 = footTmpl.getObjectByName('Claw_0');
    let clawGeo: THREE.BufferGeometry;
    if (claw0) {
      const invClaw0 = new THREE.Matrix4().copy(claw0.matrixWorld).invert();
      const parts: THREE.BufferGeometry[] = [];
      claw0.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const rel = new THREE.Matrix4().multiplyMatrices(invClaw0, o.matrixWorld);
        const g = prepareNormalizedPartGeometry(m, rel, darkAlloyMat.color);
        if (g) parts.push(g);
      });
      clawGeo = parts.length > 0 ? (mergeGeometries(parts, false) ?? new THREE.BoxGeometry(0.15, 0.15, 0.5)) : new THREE.BoxGeometry(0.15, 0.15, 0.5);
      for (const p of parts) p.dispose();
    } else {
      clawGeo = new THREE.BoxGeometry(0.16, 0.14, 0.52);
    }

    this.ownedGeos.push(upperGeo, lowerGeo, kneeArmorGeo, kneeCoreGeo, footPadGeo, clawGeo);

    this.upperInst = new THREE.InstancedMesh(upperGeo, carapaceMat, this.maxLegs);
    this.lowerInst = new THREE.InstancedMesh(lowerGeo, carapaceMat, this.maxLegs);
    this.kneeArmorInst = new THREE.InstancedMesh(kneeArmorGeo, carapaceMat, this.maxLegs);
    this.kneeCoreInst = new THREE.InstancedMesh(kneeCoreGeo, kneeCoreMat, this.maxLegs);
    this.footPadInst = new THREE.InstancedMesh(footPadGeo, carapaceMat, this.maxLegs);
    this.clawInst = new THREE.InstancedMesh(clawGeo, darkAlloyMat, this.maxLegs * 3);

    const allInst = [
      this.upperInst,
      this.lowerInst,
      this.kneeArmorInst,
      this.kneeCoreInst,
      this.footPadInst,
      this.clawInst,
    ];
    for (const inst of allInst) {
      inst.frustumCulled = false;
      inst.castShadow = inst !== this.kneeCoreInst && inst !== this.clawInst;
      inst.receiveShadow = inst !== this.kneeCoreInst;
      for (let i = 0; i < inst.count; i++) {
        inst.setMatrixAt(i, ZERO_MAT);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.root.add(inst);
    }

    const defaultAmber = new THREE.Color(1.9, 0.95, 0.22);
    for (let i = 0; i < this.maxLegs; i++) {
      this.kneeCoreInst.setColorAt(i, defaultAmber);
    }
    if (this.kneeCoreInst.instanceColor) this.kneeCoreInst.instanceColor.needsUpdate = true;

    scene.add(this.root);
  }

  allocateLegSlot(): number {
    if (this.allocated >= this.maxLegs) return -1;
    return this.allocated++;
  }

  updateLeg(
    slot: number,
    upperMat: THREE.Matrix4,
    lowerMat: THREE.Matrix4,
    kneeMat: THREE.Matrix4,
    kneeCoreColor: THREE.Color,
    footMat: THREE.Matrix4,
    clawMats: readonly [THREE.Matrix4, THREE.Matrix4, THREE.Matrix4]
  ): void {
    if (slot < 0 || slot >= this.maxLegs) return;
    this.upperInst.setMatrixAt(slot, upperMat);
    this.lowerInst.setMatrixAt(slot, lowerMat);
    this.kneeArmorInst.setMatrixAt(slot, kneeMat);
    this.kneeCoreInst.setMatrixAt(slot, kneeMat);
    this.kneeCoreInst.setColorAt(slot, kneeCoreColor);
    this.footPadInst.setMatrixAt(slot, footMat);
    const base = slot * 3;
    this.clawInst.setMatrixAt(base, clawMats[0]);
    this.clawInst.setMatrixAt(base + 1, clawMats[1]);
    this.clawInst.setMatrixAt(base + 2, clawMats[2]);
    this.dirty = true;
  }

  commit(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.upperInst.instanceMatrix.needsUpdate = true;
    this.lowerInst.instanceMatrix.needsUpdate = true;
    this.kneeArmorInst.instanceMatrix.needsUpdate = true;
    this.kneeCoreInst.instanceMatrix.needsUpdate = true;
    if (this.kneeCoreInst.instanceColor) this.kneeCoreInst.instanceColor.needsUpdate = true;
    this.footPadInst.instanceMatrix.needsUpdate = true;
    this.clawInst.instanceMatrix.needsUpdate = true;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
    this.upperInst.dispose();
    this.lowerInst.dispose();
    this.kneeArmorInst.dispose();
    this.kneeCoreInst.dispose();
    this.footPadInst.dispose();
    this.clawInst.dispose();
    for (const g of this.ownedGeos) g.dispose();
    for (const m of this.ownedMats) m.dispose();
    this.ownedGeos.length = 0;
    this.ownedMats.length = 0;
    this.root.clear();
  }
}

export class TriPodAI {
  readonly id: string;
  readonly kind: TriPodKind;
  readonly isBoss: boolean;
  readonly scaleMult: number;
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
  awareness = 0; // 0..100 overall awareness (any human)
  playerAwareness = 0; // 0..100 specifically against the player (prevents false-positive HUD alerts!)
  alerted = false;

  // Exposed world-space hitbox & weakpoint anchors updated every frame
  readonly hullWorldPos = new THREE.Vector3();
  readonly eyeWorldPos = new THREE.Vector3();
  readonly ventWorldPos = new THREE.Vector3();
  readonly beamMuzzleWorldPos = new THREE.Vector3();
  readonly kneeWorldPositions: THREE.Vector3[] = [];
  ventsOpenAmount = 0; // 0..1 (true open weakpoint when > 0.45)

  // Combat & AI internals
  private route: THREE.Vector3[];
  private routeIdx = 0;
  private investigatePos: THREE.Vector3 | null = null;
  private lockTarget: HumanTarget | null = null;
  private beamCurrentGround = new THREE.Vector3();
  private beamTargetStart = new THREE.Vector3();
  private beamTargetEnd = new THREE.Vector3();
  private beamChargeDuration = 1.6;
  private chargeEyeDamageAccum = 0;
  private shriekDamageAccum = 0;
  private shriekCooldown = 2.6; // 2.5s+ spawn grace prevents Frame-1 Shriek spam (Blocker #4B)
  private shriekRingTimer = 0;
  private stalkerFireCd = 0;
  private hornCooldown = 2.6; // 2.5s+ spawn grace prevents Frame-1 Horn spam (Blocker #4B)
  private spawnGraceTimer = 2.6;
  private steamAccum = 0;

  // Cross-city PatrolGraph macro roaming, peer de-confliction & intersection 360° sweep
  private patrolGraph: PatrolGraphNode[] = [];
  private patrolNodeMap = new Map<string, PatrolGraphNode>();
  private currentNodeId: string | null = null;
  private targetNodeId: string | null = null;
  private prevNodeId: string | null = null;
  private recentNodeIds: string[] = [];
  private nodeVisitCounts = new Map<string, number>();
  private patrolTargetPos = new THREE.Vector3();
  private peerId: string;
  private peerTripods: TriPodAI[] = [];
  private intersectionSweepTimer = 0;
  private intersectionSweepDuration = 4.2;
  private intersectionSweepDir: 1 | -1 = 1;
  private stalkerDoorwayScanTimer = 0;
  private stalkerStuckTimer = 0;
  private lastStalkerProgressPos = new THREE.Vector3();
  private investigateTravelTimer = 0;
  private investigateSweepTimer = 0;
  private investigateSweepDir: 1 | -1 = 1;
  private pendingDivertHorn = false;

  // Shared leg batcher (6 draw calls for ALL TriPod legs across the raid!)
  private legBatcher: TriPodLegBatcher | null;
  private legs: IKLeg[] = [];
  private baseHoverY: number;
  private hullDip = 0;
  private hullDipVel = 0;
  private hullTiltX = 0;
  private hullTiltZ = 0;
  private collapseStage: 0 | 1 | 2 | 3 = 0;
  private collapseTimer = 0;
  private collapseVelY = 0;
  private collapseSpinX = 0;
  private collapseSpinZ = 0;
  private collapseGrounded = false;
  private collapseSmokeTimer = 0;

  // Named GLB animated sub-nodes (#17)
  private scannerRing: THREE.Object3D | null = null;
  private eyeNode: THREE.Object3D | null = null;
  private ventCoreNode: THREE.Object3D | null = null;
  private ventFlapL: THREE.Object3D | null = null;
  private ventFlapR: THREE.Object3D | null = null;
  private emitterTurret: THREE.Object3D | null = null;
  private emitterBarrel: THREE.Object3D | null = null;
  private beamMuzzleNode: THREE.Object3D | null = null;
  private stalkerHeadPivot: THREE.Object3D | null = null;
  private tendrilsMesh: THREE.Object3D | null = null;

  private eyeMat: THREE.MeshStandardMaterial | null = null;
  private ventMat: THREE.MeshStandardMaterial | null = null;
  private coneMesh: THREE.Mesh;
  private coneGeo: THREE.BufferGeometry;
  private coneMat: THREE.ShaderMaterial;
  private ownedMaterials: THREE.Material[] = [];
  private ownedGeometries: THREE.BufferGeometry[] = [];

  // Scratch vectors & matrices (zero per-frame heap allocations in IK leg loop!)
  private readonly _v0 = new THREE.Vector3();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _v3 = new THREE.Vector3();
  private readonly _vScale = new THREE.Vector3();
  private readonly _q0 = new THREE.Quaternion();
  private readonly _qClaw = new THREE.Quaternion();
  private readonly _mUpper = new THREE.Matrix4();
  private readonly _mLower = new THREE.Matrix4();
  private readonly _mKnee = new THREE.Matrix4();
  private readonly _mFoot = new THREE.Matrix4();
  private readonly _mClawRot = new THREE.Matrix4();
  private readonly _mClaws: [THREE.Matrix4, THREE.Matrix4, THREE.Matrix4] = [
    new THREE.Matrix4(),
    new THREE.Matrix4(),
    new THREE.Matrix4(),
  ];
  private readonly _cKnee = new THREE.Color();

  constructor(
    id: string,
    kind: TriPodKind,
    route: THREE.Vector3[],
    scene: THREE.Scene,
    blackoutMode: boolean,
    isBoss = false,
    getHeightAt?: (x: number, z: number) => number,
    legBatcher: TriPodLegBatcher | null = null,
    patrolGraph?: PatrolGraphNode[],
    peerTripods?: TriPodAI[]
  ) {
    this.id = id;
    this.peerId = id;
    this.kind = kind;
    this.isBoss = isBoss;
    this.scaleMult = isBoss ? 1.18 : 1.0;
    this.legBatcher = legBatcher;
    this.route = route.map((v) => v.clone());
    this.pos.copy(route[0]);
    if (getHeightAt) {
      this.pos.y = getHeightAt(this.pos.x, this.pos.z);
    }
    this.lastStalkerProgressPos.copy(this.pos);
    this.patrolTargetPos.copy(route[1] ?? route[0]);

    const hpMult = blackoutMode ? 1.32 : 1.0;
    if (kind === 'harvester') {
      this.maxHp = Math.round((isBoss ? 2250 : 1250) * hpMult);
      this.baseHoverY = isBoss ? 28.5 : 24.8;
    } else {
      this.maxHp = Math.round(250 * hpMult);
      this.baseHoverY = 5.2;
    }
    this.hp = this.maxHp;

    // Clone body using SHARED materials first, then selectively clone ONLY dynamic emissive materials (Eye_Core, Vent_Core)
    // and collapse static multi-primitive submeshes into lean 1-draw-call shells (Blocker #1B + #2C!)
    const bodyModel = assetLoader.cloneModel(
      kind === 'harvester' ? 'tripod_harvester_body' : 'tripod_stalker_body',
      false
    );
    if (this.scaleMult !== 1.0) {
      bodyModel.scale.setScalar(this.scaleMult);
    }
    this.bodyGroup.add(bodyModel);
    this.bodyGroup.position.set(this.pos.x, this.pos.y + this.baseHoverY, this.pos.z);
    this.root.add(this.bodyGroup);

    this.optimizeBodyDrawCalls(bodyModel);

    // Clone ONLY Eye_Core & Vent_Core/WeakPoint_Core materials so per-TriPod color state stays isolated with 0 leaks
    bodyModel.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        if (kind === 'harvester') {
          // Harvesters tower over distant neighborhoods out to 260m+ without frustum flicker
          mesh.frustumCulled = false;
        }
        if (o.name.includes('Eye_Core')) {
          this.eyeNode = o;
          const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          const cloned = (srcMat as THREE.MeshStandardMaterial).clone();
          mesh.material = cloned;
          this.eyeMat = cloned;
          this.ownedMaterials.push(cloned);
        } else if (o.name.includes('Vent_Core') || o.name.includes('WeakPoint_Core')) {
          this.ventCoreNode = o;
          const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          const cloned = (srcMat as THREE.MeshStandardMaterial).clone();
          mesh.material = cloned;
          this.ventMat = cloned;
          this.ownedMaterials.push(cloned);
        }
      }
      if (o.name === 'Scanner_Ring') this.scannerRing = o;
      else if (o.name === 'Vent_Flap_L') this.ventFlapL = o;
      else if (o.name === 'Vent_Flap_R') this.ventFlapR = o;
      else if (o.name === 'Emitter_Turret') this.emitterTurret = o;
      else if (o.name === 'Emitter_Barrel') this.emitterBarrel = o;
      else if (o.name === 'Beam_Muzzle') this.beamMuzzleNode = o;
      else if (o.name === 'Stalker_Head_Pivot') this.stalkerHeadPivot = o;
    });

    // Volumetric Fresnel Searchlight Cone (ZERO new THREE.PointLight() — Gate 8 <= 6 PointLights!)
    const coneLen = kind === 'harvester' ? 46 * this.scaleMult : 20;
    const coneRad = kind === 'harvester' ? 12.2 * this.scaleMult : 4.4;
    this.coneGeo = new THREE.ConeGeometry(coneRad, coneLen, 20, 1, true);
    this.coneGeo.translate(0, -coneLen * 0.5, 0);
    this.coneGeo.rotateX(-Math.PI * 0.28);
    this.coneMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffaa3b) },
        uOpacity: { value: 0.30 },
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
          float fresnel = pow(abs(dot(n, v)), 1.65);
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
    this.coneMesh = new THREE.Mesh(this.coneGeo, this.coneMat);
    if (kind === 'harvester') {
      this.coneMesh.frustumCulled = false;
    }
    if (this.stalkerHeadPivot) {
      this.coneMesh.position.set(0, -0.05, 0.95);
      this.stalkerHeadPivot.add(this.coneMesh);
    } else {
      this.coneMesh.position.set(0, -0.6 * this.scaleMult, 4.9 * this.scaleMult);
      this.bodyGroup.add(this.coneMesh);
    }

    // Allocate 3 Instanced Articulated IK Legs from shared TriPodLegBatcher
    const legUpper = (kind === 'harvester' ? 16.4 : 3.5) * this.scaleMult;
    const legLower = (kind === 'harvester' ? 17.4 : 3.8) * this.scaleMult;
    const restDist = (kind === 'harvester' ? 10.8 : 2.95) * this.scaleMult;
    const hipRad = (kind === 'harvester' ? 3.3 : 0.95) * this.scaleMult;
    const legThick = (kind === 'harvester' ? 2.1 : 0.56) * this.scaleMult;
    const kneeScale = (kind === 'harvester' ? 1.75 : 0.48) * this.scaleMult;
    const footScale = (kind === 'harvester' ? 1.55 : 0.44) * this.scaleMult;

    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3 + Math.PI / 6;
      const hipSocket = bodyModel.getObjectByName(`Hip_Socket_${i}`) ?? null;
      const batchSlot = this.legBatcher ? this.legBatcher.allocateLegSlot() : -1;

      const fx = this.pos.x + Math.cos(ang) * restDist;
      const fz = this.pos.z + Math.sin(ang) * restDist;
      const fy = getHeightAt ? getHeightAt(fx, fz) : this.pos.y;
      const footWorld = new THREE.Vector3(fx, fy, fz);
      const kneeWorldPos = new THREE.Vector3(fx, fy + legLower * 0.8, fz);
      this.kneeWorldPositions.push(kneeWorldPos);

      this.legs.push({
        index: i,
        batchSlot,
        hipSocket,
        hipFallbackLocal: new THREE.Vector3(
          Math.cos(ang) * hipRad,
          (kind === 'harvester' ? -1.3 : -0.35) * this.scaleMult,
          Math.sin(ang) * hipRad
        ),
        restLocal: new THREE.Vector3(Math.cos(ang) * restDist, 0, Math.sin(ang) * restDist),
        footPos: footWorld.clone(),
        startFoot: footWorld.clone(),
        targetFoot: footWorld.clone(),
        kneeWorldPos,
        stepping: false,
        stepProgress: 0,
        kneeDamageAccum: 0,
        crippleTimer: 0,
        upperLen: legUpper,
        lowerLen: legLower,
        legThick,
        kneeScale,
        footScale,
        buckled: false,
      });
    }

    if (peerTripods && peerTripods.length > 0) {
      this.peerTripods = peerTripods;
    }
    if (patrolGraph && patrolGraph.length > 0) {
      this.setPatrolGraph(patrolGraph, id, peerTripods);
    }

    this.bodyGroup.updateMatrixWorld(true);
    this.updateWorldMarkers();
    this.updateIKLegs(0.016, 0, getHeightAt ?? (() => 0), () => {});
    scene.add(this.root);
  }

  /**
   * Binds the city-wide street/avenue PatrolGraph for cross-neighborhood macro roaming
   * with last-5 node memory and peer-Harvester district de-confliction.
   */
  setPatrolGraph(graph: PatrolGraphNode[], peerId?: string, peers?: TriPodAI[]): void {
    if (peerId) this.peerId = peerId;
    if (peers) this.peerTripods = peers;

    this.patrolGraph = graph;
    this.patrolNodeMap.clear();
    for (let i = 0; i < graph.length; i++) {
      this.patrolNodeMap.set(graph[i].id, graph[i]);
    }

    this.recentNodeIds.length = 0;
    this.nodeVisitCounts.clear();
    this.prevNodeId = null;
    this.currentNodeId = null;
    this.targetNodeId = null;

    if (graph.length === 0) return;

    const startNode = this.findClosestGraphNode(this.pos.x, this.pos.z);
    if (!startNode) return;
    let graphHalf = 140;
    for (let i = 0; i < graph.length; i++) {
      const m = Math.max(Math.abs(graph[i].x), Math.abs(graph[i].z)) + 16;
      if (m > graphHalf) graphHalf = m;
    }
    this.currentNodeId = startNode.id;
    this.recordNodeVisit(startNode.id);
    this.pickNextPatrolNode(startNode, graphHalf);
  }

  setPeerTripods(peers: TriPodAI[]): void {
    this.peerTripods = peers;
    // Re-evaluate initial corridor with full peer awareness so dual Harvesters immediately split across city halves!
    if (this.patrolGraph.length > 0 && this.currentNodeId) {
      let graphHalf = 140;
      for (let i = 0; i < this.patrolGraph.length; i++) {
        const m = Math.max(Math.abs(this.patrolGraph[i].x), Math.abs(this.patrolGraph[i].z)) + 16;
        if (m > graphHalf) graphHalf = m;
      }
      const sameKindPeers = this.peerTripods.filter((p) => p.alive && p.kind === this.kind);
      const myRank = sameKindPeers.indexOf(this);
      const conflict = this.peerTripods.some(
        (p) =>
          p !== this &&
          p.id !== this.peerId &&
          p.alive &&
          p.kind === this.kind &&
          p.getCurrentTargetNodeId() === this.targetNodeId
      );
      if (conflict || myRank > 0) {
        const cur = this.patrolNodeMap.get(this.currentNodeId);
        if (cur) this.pickNextPatrolNode(cur, graphHalf);
      }
    }
  }

  getCurrentNodeId(): string | null {
    return this.currentNodeId;
  }

  getCurrentTargetNodeId(): string | null {
    return this.targetNodeId;
  }

  getVisitedNodeIds(): string[] {
    return Array.from(this.nodeVisitCounts.keys());
  }

  private recordNodeVisit(nodeId: string): void {
    this.recentNodeIds.push(nodeId);
    if (this.recentNodeIds.length > 5) {
      this.recentNodeIds.shift();
    }
    this.nodeVisitCounts.set(nodeId, (this.nodeVisitCounts.get(nodeId) ?? 0) + 1);
  }

  private findClosestGraphNode(x: number, z: number): PatrolGraphNode | null {
    let best: PatrolGraphNode | null = null;
    let bestD2 = Infinity;
    for (let i = 0; i < this.patrolGraph.length; i++) {
      const n = this.patrolGraph[i];
      const dx = n.x - x;
      const dz = n.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = n;
      }
    }
    return best;
  }

  private rejoinClosestPatrolNode(mapHalfSize: number): void {
    if (this.patrolGraph.length === 0) return;
    const closest = this.findClosestGraphNode(this.pos.x, this.pos.z);
    if (!closest) return;
    this.prevNodeId = this.currentNodeId;
    this.currentNodeId = closest.id;
    // If already standing right on top of the closest node after an investigation, stride directly to the next corridor!
    if (Math.hypot(this.pos.x - closest.x, this.pos.z - closest.z) < 10.5) {
      this.recordNodeVisit(closest.id);
      this.pickNextPatrolNode(closest, mapHalfSize);
      return;
    }
    this.targetNodeId = closest.id;
    this.setPatrolTargetForNode(closest, mapHalfSize);
  }

  private setPatrolTargetForNode(node: PatrolGraphNode, mapHalfSize: number): void {
    const limit = Math.max(20, mapHalfSize - 10);
    if (this.kind === 'stalker') {
      // Stalker hunting packs weave +-12m into alleys/courtyards around street nodes & intersections
      const detourMag = node.isIntersection || node.isPlaza ? 6 + Math.random() * 6 : 3 + Math.random() * 7;
      const ang = Math.random() * Math.PI * 2;
      this.patrolTargetPos.set(
        clamp(node.x + Math.cos(ang) * detourMag, -limit, limit),
        this.pos.y,
        clamp(node.z + Math.sin(ang) * detourMag, -limit, limit)
      );
    } else {
      this.patrolTargetPos.set(
        clamp(node.x, -limit, limit),
        this.pos.y,
        clamp(node.z, -limit, limit)
      );
    }
  }

  /**
   * Graph-based macro corridor selector:
   * - Uses last-5 visited node memory buffer (`recentNodeIds`) + global visit counts so TriPods
   *   never ping-pong or circle one small square (> 200m unique city coverage!).
   * - Keeps dual Harvesters (Ch2-Ch4) naturally spread across opposite halves of the city.
   */
  private pickNextPatrolNode(fromNode: PatrolGraphNode, mapHalfSize: number): void {
    const candidates: PatrolGraphNode[] = [];
    for (let i = 0; i < fromNode.neighbors.length; i++) {
      const nb = this.patrolNodeMap.get(fromNode.neighbors[i]);
      if (nb) candidates.push(nb);
    }
    if (candidates.length === 0) {
      // Fallback: pick any other node in graph
      for (let i = 0; i < this.patrolGraph.length; i++) {
        if (this.patrolGraph[i].id !== fromNode.id) candidates.push(this.patrolGraph[i]);
      }
    }
    if (candidates.length === 0) return;

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const hasAlt = candidates.length > 1;

    let bestNode = candidates[0];
    let bestScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      let score = Math.random() * 14;

      // 1. Strong anti-backtrack & last-5 memory buffer avoidance
      if (hasAlt && cand.id === this.prevNodeId) {
        score -= 145;
      }
      const recentIdx = this.recentNodeIds.lastIndexOf(cand.id);
      if (recentIdx >= 0) {
        const ageFromEnd = this.recentNodeIds.length - 1 - recentIdx; // 0 = most recent, 4 = oldest
        score -= 115 - ageFromEnd * 18;
      }

      // 2. Unvisited / low-visit city coverage encouragement
      const visits = this.nodeVisitCounts.get(cand.id) ?? 0;
      score += Math.max(-24, 42 - visits * 16);

      // 3. Boulevard forward momentum so Harvesters stride straight down avenues
      const dx = cand.x - fromNode.x;
      const dz = cand.z - fromNode.z;
      const segLen = Math.max(1, Math.hypot(dx, dz));
      const dot = (dx * fwdX + dz * fwdZ) / segLen;
      score += dot * (this.kind === 'harvester' ? 20 : 10);

      // 4. Cross-neighborhood traversal bonus
      if (cand.districtId && fromNode.districtId && cand.districtId !== fromNode.districtId) {
        score += 14;
      }

      // 5. Ch4 Boss (crater/inner rim) vs Escort Harvester (outer Quarantine Ring) gentle territory bias
      if (this.kind === 'harvester') {
        const radFromCenter = Math.hypot(cand.x, cand.z);
        if (this.isBoss) {
          score += radFromCenter < 155 ? 20 : -10;
        } else if (this.peerTripods.some((p) => p !== this && p.isBoss && p.alive)) {
          score += radFromCenter > 105 ? 22 : -12;
        }
      }

      // 6. Dual-Harvester & Stalker Pack peer-avoidance scoring (spread across city halves!)
      for (let p = 0; p < this.peerTripods.length; p++) {
        const peer = this.peerTripods[p];
        if (peer === this || peer.id === this.peerId || !peer.alive || peer.kind !== this.kind) continue;

        const peerTargetId = peer.getCurrentTargetNodeId();
        if (peerTargetId === cand.id) {
          score -= this.kind === 'harvester' ? 165 : 70;
        }

        const peerTargetNode = peerTargetId ? this.patrolNodeMap.get(peerTargetId) : null;
        if (peerTargetNode) {
          if (cand.districtId && peerTargetNode.districtId === cand.districtId) {
            score -= this.kind === 'harvester' ? 58 : 22;
          }
          const dPeerTarget = Math.hypot(cand.x - peerTargetNode.x, cand.z - peerTargetNode.z);
          if (this.kind === 'harvester') {
            score += clamp(dPeerTarget / 150, 0, 1.5) * 52;
          } else {
            score += clamp(dPeerTarget / 85, 0, 1.2) * 24;
          }
        }

        const dPeerPos = Math.hypot(cand.x - peer.pos.x, cand.z - peer.pos.z);
        const minSep = this.kind === 'harvester' ? 110 : 48;
        if (dPeerPos < minSep) {
          score -= (minSep - dPeerPos) * (this.kind === 'harvester' ? 0.95 : 0.6);
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestNode = cand;
      }
    }

    this.prevNodeId = fromNode.id;
    this.targetNodeId = bestNode.id;
    this.setPatrolTargetForNode(bestNode, mapHalfSize);
  }

  /**
   * Collapses multi-primitive static body parts into lean 1-draw-call merged meshes while
   * keeping all animated sub-nodes (`Scanner_Ring`, `Eye_Core`, `Emitter_Turret`, `Vent_Flap_L/R`,
   * `Vent_Core`/`WeakPoint_Core`, `Stalker_Head_Pivot`, `Hip_Socket_0..2`) fully intact!
   */
  private optimizeBodyDrawCalls(bodyModel: THREE.Group): void {
    const carapaceMat = assetLoader.getSharedMaterial('pbr_carapace');
    const darkAlloyMat = assetLoader.getSharedMaterial('pbr_dark_alloy');

    if (this.kind === 'harvester') {
      // 1. Merge Harvester_Carapace + Harvester_Frame into 1 single hull mesh (3 -> 1 call)
      const staticHull: THREE.Object3D[] = [];
      const hCap = bodyModel.getObjectByName('Harvester_Carapace');
      const hFrm = bodyModel.getObjectByName('Harvester_Frame');
      if (hCap) staticHull.push(hCap);
      if (hFrm) staticHull.push(hFrm);
      if (staticHull.length > 0) {
        collapseNodesToMergedMesh(bodyModel, staticHull, carapaceMat, 'Harvester_Shell_Merged', this.ownedGeometries, true);
      }

      // 2. Merge Tendril_0..3 into 1 single swaying underbelly tendril cluster (4 -> 1 call)
      const tendrils: THREE.Object3D[] = [];
      for (let t = 0; t < 4; t++) {
        const tn = bodyModel.getObjectByName(`Tendril_${t}`);
        if (tn) tendrils.push(tn);
      }
      if (tendrils.length > 0) {
        this.tendrilsMesh = collapseNodesToMergedMesh(
          bodyModel,
          tendrils,
          darkAlloyMat,
          'Harvester_Tendrils_Merged',
          this.ownedGeometries,
          false
        );
      }

      // 3. Merge multi-primitive Vent_Flap_L & Vent_Flap_R in-place (preserving exact hinge pivot!)
      for (const flapName of ['Vent_Flap_L', 'Vent_Flap_R']) {
        const flap = bodyModel.getObjectByName(flapName);
        if (flap && flap.children.length > 1) {
          collapseNodesToMergedMesh(flap, [...flap.children], carapaceMat, `${flapName}_Merged`, this.ownedGeometries, false);
        }
      }

      // 4. Merge multi-primitive Emitter_Barrel children while preserving Beam_Muzzle Empty!
      const barrel = bodyModel.getObjectByName('Emitter_Barrel');
      if (barrel) {
        const meshKids = barrel.children.filter((c) => c.name !== 'Beam_Muzzle');
        if (meshKids.length > 1) {
          collapseNodesToMergedMesh(barrel, meshKids, darkAlloyMat, 'Emitter_Barrel_Merged', this.ownedGeometries, false);
        }
      }
    } else {
      // Stalker: merge Carapace + Frame into 1 mesh (2 -> 1 call)
      const staticHull: THREE.Object3D[] = [];
      const sCap = bodyModel.getObjectByName('Stalker_Carapace');
      const sFrm = bodyModel.getObjectByName('Stalker_Frame');
      if (sCap) staticHull.push(sCap);
      if (sFrm) staticHull.push(sFrm);
      if (staticHull.length > 0) {
        collapseNodesToMergedMesh(bodyModel, staticHull, carapaceMat, 'Stalker_Shell_Merged', this.ownedGeometries, true);
      }

      // Stalker_Head_Pivot: merge Stalker_Head_Mesh + Barrel_L + Barrel_R into 1 mesh (6 -> 1 call!)
      const headPivot = bodyModel.getObjectByName('Stalker_Head_Pivot');
      if (headPivot) {
        const headStatic: THREE.Object3D[] = [];
        for (const n of ['Stalker_Head_Mesh', 'Barrel_L', 'Barrel_R']) {
          const obj = headPivot.getObjectByName(n);
          if (obj) headStatic.push(obj);
        }
        if (headStatic.length > 0) {
          collapseNodesToMergedMesh(headPivot, headStatic, carapaceMat, 'Stalker_Head_Merged', this.ownedGeometries, true);
        }
      }
    }
  }

  /** Overall TriPod awareness (0..1) across any target. */
  getAlertLevel(): number {
    if (!this.alive) return 0;
    if (this.state === 'charging' || this.state === 'firing' || this.state === 'shrieking') return 1;
    return clamp(this.awareness / 100, 0, 1);
  }

  /** Player-scoped alert level (0..1) so Rival-vs-TriPod skirmishes across the map never trigger false red HUD banners (Blocker #4B!). */
  getPlayerAlertLevel(playerPos: THREE.Vector3): number {
    if (!this.alive) return 0;
    if (this.isBeamLockingPlayer(playerPos)) return 1.0;
    if (this.state === 'shrieking' && this.lockTarget?.faction === 'player') return 1.0;
    return clamp(this.playerAwareness / 100, 0, 1);
  }

  isBeamLocking(): boolean {
    return this.alive && this.kind === 'harvester' && (this.state === 'charging' || this.state === 'firing');
  }

  /** True ONLY when Harvester Heat-Ray targets the player OR sweeps within 26m of player (Blocker #4B!). */
  isBeamLockingPlayer(playerPos: THREE.Vector3): boolean {
    if (!this.isBeamLocking()) return false;
    if (this.lockTarget?.faction === 'player') return true;
    const dEnd = Math.hypot(this.beamTargetEnd.x - playerPos.x, this.beamTargetEnd.z - playerPos.z);
    const dCur = Math.hypot(this.beamCurrentGround.x - playerPos.x, this.beamCurrentGround.z - playerPos.z);
    return dEnd < 26 || dCur < 26;
  }

  /**
   * Returns 0..1 alignment of this TriPod's forward searchlight cone with `targetPos`
   * (peaks near 1.0 when the volumetric ocular cone sweeps across `targetPos`).
   */
  getSearchlightAlignment(targetPos: THREE.Vector3): number {
    if (!this.alive || this.state === 'stunned') return 0;
    const dx = targetPos.x - this.pos.x;
    const dz = targetPos.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.5) return 1;
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const dot = (dx * fwdX + dz * fwdZ) / dist;
    const align = clamp((dot - 0.25) / 0.63, 0, 1);
    const smooth = align * align * (3 - 2 * align);
    if (this.isBeamLockingPlayer(targetPos)) return Math.max(smooth, 0.95);
    return smooth;
  }

  getWeakpointRadii(): { eye: number; vent: number; knee: number; hull: number } {
    if (this.kind === 'harvester') {
      return {
        eye: 2.35 * this.scaleMult,
        vent: (this.ventsOpenAmount > 0.35 ? 3.2 : 2.3) * this.scaleMult,
        knee: 1.95 * this.scaleMult,
        hull: 5.5 * this.scaleMult,
      };
    }
    return {
      eye: 0.92,
      vent: 1.05,
      knee: 0.55,
      hull: 1.7,
    };
  }

  private setConeVisual(hexColor: number, opacity: number): void {
    this.coneMat.uniforms.uColor.value.setHex(hexColor);
    this.coneMat.uniforms.uOpacity.value = opacity;
  }

  alertToNoise(
    noisePos: THREE.Vector3,
    radius: number,
    boostAwareness = 28,
    fromPlayer = false,
    allowMacroPull = true
  ): void {
    if (!this.alive || this.state === 'stunned' || this.state === 'firing') return;
    const dist = Math.hypot(this.pos.x - noisePos.x, this.pos.z - noisePos.z);

    if (this.kind === 'harvester') {
      const directRadius = radius + 28;
      // Macro cross-neighborhood pull (175m+!) for loud gunfights, vault breaches, supply drops, extracts
      const macroRadius = allowMacroPull && radius >= 68 ? Math.max(radius + 95, 185) : directRadius;
      if (dist > macroRadius) return;

      const wasMacroDivert = dist > 55 && this.state === 'patrol';
      this.investigatePos = noisePos.clone();
      this.intersectionSweepTimer = 0;
      this.investigateTravelTimer = clamp(dist / 4.2 + 12, 18, 46);
      this.investigateSweepTimer = 12.0 + Math.random() * 4.0;
      this.investigateSweepDir = Math.random() > 0.5 ? 1 : -1;

      const prox = 1 - clamp(dist / Math.max(1, macroRadius), 0, 1);
      const gain = boostAwareness * (0.48 + 0.52 * prox);
      this.awareness = clamp(Math.max(this.awareness + gain, radius >= 68 ? 44 : 0), 0, 96);

      // Gate 6 / Blocker #4B: keep distant macro pulls from flashing false red "BEAM LOCK" player HUD alerts
      if (fromPlayer && dist <= Math.max(92, radius + 20)) {
        const pProx = 1 - clamp(dist / Math.max(92, radius + 20), 0, 1);
        this.playerAwareness = clamp(this.playerAwareness + boostAwareness * (0.35 + 0.65 * pProx), 0, 96);
      }

      if (this.state === 'patrol' && this.awareness >= 34) {
        this.state = 'investigate';
        this.stateTimer = this.investigateTravelTimer;
        if (wasMacroDivert && this.hornCooldown <= 0 && this.spawnGraceTimer <= 0) {
          this.pendingDivertHorn = true;
        }
      }
      return;
    }

    // Stalker neighborhood hearing (pulls across neighboring blocks on loud shots / vault breaches)
    const stalkerListen = radius >= 68 ? Math.max(radius + 32, 115) : radius + 16;
    if (dist <= stalkerListen) {
      this.investigatePos = noisePos.clone();
      this.stalkerDoorwayScanTimer = 0;
      this.investigateTravelTimer = clamp(dist / 4.8 + 8, 12, 26);
      this.investigateSweepTimer = 5.5 + Math.random() * 3.0;
      const prox = 1 - clamp(dist / Math.max(1, stalkerListen), 0, 1);
      const gain = boostAwareness * (0.45 + 0.55 * prox);
      this.awareness = clamp(this.awareness + gain, 0, 96);
      if (fromPlayer && dist <= Math.max(76, radius + 16)) {
        this.playerAwareness = clamp(this.playerAwareness + gain * 0.85, 0, 96);
      }
      if (this.state === 'patrol' && this.awareness >= 32) {
        this.state = 'investigate';
        this.stateTimer = this.investigateTravelTimer;
      }
    }
  }

  /** Called when a Stalker-Probe completes its 2.2s Telemetry Shriek! */
  receiveTelemetryRelay(targetPos: THREE.Vector3, target: HumanTarget | null): void {
    if (!this.alive || this.kind !== 'harvester' || this.state === 'stunned') return;
    const dist = Math.hypot(this.pos.x - targetPos.x, this.pos.z - targetPos.z);
    this.investigatePos = targetPos.clone();
    this.intersectionSweepTimer = 0;
    this.investigateTravelTimer = clamp(dist / 4.4 + 14, 20, 50);
    this.investigateSweepTimer = 14.0;
    this.investigateSweepDir = Math.random() > 0.5 ? 1 : -1;
    this.awareness = Math.max(this.awareness, 85);
    if (target?.faction === 'player') {
      this.playerAwareness = Math.max(this.playerAwareness, dist < 95 ? 85 : 52);
    }
    if (
      target &&
      target.alive &&
      dist < 62 &&
      this.state !== 'firing' &&
      this.state !== 'charging'
    ) {
      this.lockTarget = target;
      this.state = 'charging';
      this.stateTimer = this.beamChargeDuration;
      this.chargeEyeDamageAccum = 0;
    } else if (this.state === 'patrol' || this.state === 'investigate') {
      this.state = 'investigate';
      this.stateTimer = this.investigateTravelTimer;
      if (dist > 55 && this.hornCooldown <= 0 && this.spawnGraceTimer <= 0) {
        this.pendingDivertHorn = true;
      }
    }
  }

  applyEmpStun(center: THREE.Vector3, radius: number): boolean {
    if (!this.alive) return false;
    const d = Math.hypot(this.pos.x - center.x, this.pos.z - center.z);
    if (d <= radius + (this.kind === 'harvester' ? 8.5 : 3.2)) {
      this.stunTimer = 8.0;
      this.state = 'stunned';
      this.awareness = Math.max(0, this.awareness - 35);
      this.playerAwareness = Math.max(0, this.playerAwareness - 35);
      this.chargeEyeDamageAccum = 0;
      this.shriekDamageAccum = 0;
      this.intersectionSweepTimer = 0;
      this.pendingDivertHorn = false;
      return true;
    }
    return false;
  }

  applyHitDamage(
    hitPoint: THREE.Vector3,
    rawDmg: number,
    armorPen: number,
    explicitWeakpoint?: TriPodWeakpointKind,
    kneeIndex = -1,
    fromPlayer = true
  ): TriPodHitResult {
    if (!this.alive) {
      return {
        dmg: 0,
        isCrit: false,
        weakpoint: 'hull',
        interruptedBeam: false,
        interruptedShriek: false,
        crippledKnee: false,
      };
    }

    const radii = this.getWeakpointRadii();
    let wp: TriPodWeakpointKind = explicitWeakpoint ?? 'hull';
    let hitKneeIdx = kneeIndex;

    if (!explicitWeakpoint) {
      const eyeDist = hitPoint.distanceTo(this.eyeWorldPos);
      const ventDist = hitPoint.distanceTo(this.ventWorldPos);
      if (eyeDist < radii.eye * 1.15) {
        wp = 'eye';
      } else if (ventDist < radii.vent * 1.15) {
        wp = 'vent';
      } else {
        for (let i = 0; i < this.legs.length; i++) {
          if (hitPoint.distanceTo(this.legs[i].kneeWorldPos) < radii.knee * 1.15) {
            wp = 'knee';
            hitKneeIdx = i;
            break;
          }
        }
      }
    }

    let mult = 0.35 + armorPen * 0.65;
    let isCrit = false;

    if (wp === 'eye') {
      mult = 2.0;
      isCrit = true;
    } else if (wp === 'vent') {
      if (this.kind === 'stalker') {
        mult = 2.5;
        isCrit = true;
      } else if (this.state === 'venting' || this.ventsOpenAmount > 0.45) {
        mult = this.state === 'venting' ? 3.2 : 2.5;
        isCrit = true;
      } else {
        mult = 1.45;
        isCrit = true;
      }
    } else if (wp === 'knee') {
      mult = 1.6;
      isCrit = true;
    } else if (this.isBoss && this.state !== 'venting' && this.state !== 'stunned') {
      mult = 0.25 + armorPen * 0.2;
    }

    const finalDmg = rawDmg * mult;
    this.hp = Math.max(0, this.hp - finalDmg);
    this.awareness = Math.min(100, this.awareness + 26);
    if (fromPlayer) {
      this.playerAwareness = Math.min(100, this.playerAwareness + 32);
    }

    let interruptedBeam = false;
    let interruptedShriek = false;
    let crippledKnee = false;

    if (this.kind === 'harvester' && this.state === 'charging' && wp === 'eye') {
      this.chargeEyeDamageAccum += finalDmg;
      if (this.chargeEyeDamageAccum >= 110) {
        interruptedBeam = true;
        this.chargeEyeDamageAccum = 0;
        this.state = 'venting';
        this.stateTimer = 3.6;
        this.hullDipVel -= 5.2;
      }
    }

    if (this.kind === 'stalker' && this.state === 'shrieking') {
      this.shriekDamageAccum += finalDmg;
      if (wp === 'eye' || wp === 'vent' || this.shriekDamageAccum >= 32) {
        interruptedShriek = true;
        this.shriekDamageAccum = 0;
        this.stunTimer = 3.0;
        this.state = 'stunned';
        this.shriekCooldown = 14.0;
      }
    }

    if (wp === 'knee' && hitKneeIdx >= 0 && hitKneeIdx < this.legs.length) {
      const leg = this.legs[hitKneeIdx];
      leg.kneeDamageAccum += finalDmg;
      const thresh = this.kind === 'harvester' ? 85 : 42;
      if (leg.kneeDamageAccum >= thresh && leg.crippleTimer <= 0) {
        leg.kneeDamageAccum = 0;
        leg.crippleTimer = 7.0;
        crippledKnee = true;
        this.hullDipVel -= this.kind === 'harvester' ? 6.5 : 2.8;
      }
    }

    if (this.hp <= 0) {
      this.beginCollapse();
    }

    return {
      dmg: finalDmg,
      isCrit,
      weakpoint: wp,
      interruptedBeam,
      interruptedShriek,
      crippledKnee,
    };
  }

  private beginCollapse(): void {
    this.alive = false;
    this.hp = 0;
    this.coneMesh.visible = false;
    this.collapseStage = 1;
    this.collapseTimer = 0;
    this.collapseVelY = this.kind === 'harvester' ? 2.5 : 1.2;
    this.collapseSpinX = (Math.random() > 0.5 ? 1 : -1) * (this.kind === 'harvester' ? 0.36 : 0.72);
    this.collapseSpinZ = (Math.random() > 0.5 ? 1 : -1) * (this.kind === 'harvester' ? 0.52 : 0.95);
    this.collapseGrounded = false;
  }

  private isAnyKneeCrippled(): boolean {
    for (let i = 0; i < this.legs.length; i++) {
      if (this.legs[i].crippleTimer > 0) return true;
    }
    return false;
  }

  private finishInvestigation(mapHalfSize: number): void {
    this.investigatePos = null;
    this.investigateTravelTimer = 0;
    this.investigateSweepTimer = 0;
    this.awareness = Math.min(this.awareness, 24);
    this.state = 'patrol';
    this.rejoinClosestPatrolNode(mapHalfSize);
  }

  update(
    dt: number,
    timeSec: number,
    targets: HumanTarget[],
    flares: ActiveFlare[],
    colliders: WorldCollider[],
    mapHalfSize: number,
    getHeightAt: (x: number, z: number) => number,
    blackoutMode: boolean,
    combatVfx: CombatVFX,
    callbacks: {
      onStep: (pos: THREE.Vector3, isHarvester: boolean) => void;
      onLegLift?: (pos: THREE.Vector3, isHarvester: boolean) => void;
      onHorn: (pos: THREE.Vector3, targetsPlayer: boolean) => void;
      onBeamStart: (pos: THREE.Vector3, targetsPlayer: boolean) => void;
      onBeamProximity?: (distToBeam: number, dt: number) => void;
      onShriekStart: (pos: THREE.Vector3, targetsPlayer: boolean) => void;
      onTelemetryRelay: (targetPos: THREE.Vector3, target: HumanTarget | null, targetsPlayer: boolean) => void;
      onStalkerBolt: (from: THREE.Vector3, to: THREE.Vector3, target: HumanTarget) => void;
      onCollapseImpact?: (pos: THREE.Vector3, isHarvester: boolean) => void;
    }
  ): void {
    if (!this.alive) {
      this.updateCollapse(dt, timeSec, getHeightAt, combatVfx, callbacks.onCollapseImpact);
      return;
    }

    this.spawnGraceTimer = Math.max(0, this.spawnGraceTimer - dt);
    this.hornCooldown = Math.max(0, this.hornCooldown - dt);
    this.stalkerFireCd = Math.max(0, this.stalkerFireCd - dt);
    this.shriekCooldown = Math.max(0, this.shriekCooldown - dt);

    // Tick crippled knees & vent hydraulic steam
    let crippledLegIdx = -1;
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i];
      if (leg.crippleTimer > 0) {
        leg.crippleTimer = Math.max(0, leg.crippleTimer - dt);
        crippledLegIdx = i;
      }
    }

    if (crippledLegIdx >= 0) {
      this.steamAccum += dt;
      if (this.steamAccum >= 0.16) {
        this.steamAccum = 0;
        this._v0.set(Math.random() - 0.5, 0.8, Math.random() - 0.5).normalize();
        combatVfx.spawnVentSteam(this.legs[crippledLegIdx].kneeWorldPos, this._v0);
      }
    }

    // 1. EMP / Interrupt Stun
    if (this.stunTimer > 0) {
      this.stunTimer -= dt;
      this.state = 'stunned';
      this.alerted = false;
      this.awareness = Math.max(0, this.awareness - dt * 28);
      this.playerAwareness = Math.max(0, this.playerAwareness - dt * 28);
      this.setConeVisual(0x46d8ff, 0.2 + Math.sin(timeSec * 36) * 0.1);
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(0x46d8ff);
        this.eyeMat.emissiveIntensity = 3.5 + Math.sin(timeSec * 32) * 1.5;
      }
      if (this.scannerRing) {
        this.scannerRing.rotation.z += Math.sin(timeSec * 42) * dt * 8;
      }
      this.animateVentFlaps(dt, 0.72);
      const groundY = getHeightAt(this.pos.x, this.pos.z);
      this.bodyGroup.position.set(
        this.pos.x,
        groundY + this.baseHoverY - 0.8 + Math.sin(timeSec * 32) * 0.16,
        this.pos.z
      );
      this.bodyGroup.updateMatrixWorld(true);
      this.updateWorldMarkers();
      this.updateIKLegs(dt, timeSec, getHeightAt, () => {});
      if (this.stunTimer <= 0) {
        this.state = 'patrol';
      }
      return;
    }

    // 2. Active Flares (Harvesters notice flares from up to 96m across city blocks!)
    let activeFlare: ActiveFlare | null = null;
    const flarePullRange = this.kind === 'harvester' ? 96 : 64;
    for (let i = 0; i < flares.length; i++) {
      const f = flares[i];
      if (Math.hypot(this.pos.x - f.pos.x, this.pos.z - f.pos.z) < flarePullRange) {
        activeFlare = f;
        break;
      }
    }

    // 3. Progressive Awareness Detection (0..100) with methodical stealth multipliers
    const baseDetect = this.kind === 'harvester' ? 60 : 40;
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    let bestTarget: HumanTarget | null = null;
    let bestScore = -1;
    let maxBuildRate = 0;
    let playerBuildRate = 0;
    let playerShelteredOutOfLos = false;
    let flareOverriddenByGunfire = false;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (!t.alive) continue;
      const dx = t.pos.x - this.pos.x;
      const dz = t.pos.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      const visRange = t.isCrouching ? baseDetect * 0.68 : baseDetect;
      // underRoof strictly cuts TriPod acoustic hearing range to 0.52x!
      const maxHearingRange = t.noiseLevel * (t.underRoof ? 0.52 : 0.85);
      const maxListen = Math.max(visRange, maxHearingRange);
      if (dist > maxListen) {
        if (t.faction === 'player' && (t.underRoof || t.inCover)) {
          playerShelteredOutOfLos = true;
        }
        continue;
      }

      const eyeOrigin = this._v0.set(this.pos.x, this.bodyGroup.position.y - 0.5, this.pos.z);
      const tgtEye = this._v1.set(t.pos.x, t.pos.y + t.eyeHeight, t.pos.z);
      const los = hasLineOfSight(eyeOrigin, tgtEye, colliders, getHeightAt);
      if (t.faction === 'player' && !los && (t.underRoof || t.inCover)) {
        playerShelteredOutOfLos = true;
      }

      const invDist = dist > 0.01 ? 1 / dist : 0;
      const dot = (dx * fwdX + dz * fwdZ) * invDist;
      const coneDot = this.kind === 'harvester' ? 0.65 : 0.58;
      const inCone = los && dot > coneDot && dist <= visRange;

      const effNoiseRange = t.noiseLevel * (t.underRoof ? 0.52 : los ? 0.85 : 0.62);
      const heard = dist < effNoiseRange;

      if (inCone && t.lastLoudShotAge < 2.5 && dist < 26) {
        flareOverriddenByGunfire = true;
      }

      if (inCone || heard) {
        let rate = 0;
        if (inCone) {
          // Reckless open-street runners lock quickly; crouched/cover/underRoof conceal dramatically
          const recklessOpen = !t.isCrouching && !t.inCover && !t.underRoof;
          let visRate = t.isCrouching ? 32 : recklessOpen && t.noiseLevel >= 65 ? 92 : recklessOpen ? 76 : 66;
          if (t.inCover) visRate *= 0.38;
          if (t.underRoof) {
            // 0.22x searchlight detection rate under roof, unless standing upright within 20m in clear doorway/window LOS!
            const exposedDoorwayLos = dist <= 20 && los && !t.isCrouching && !t.inCover;
            visRate *= exposedDoorwayLos ? 0.82 : 0.22;
          }
          const distFactor = 1.15 - 0.55 * clamp(dist / visRange, 0, 1);
          rate += visRate * distFactor;
        }
        if (heard) {
          const excess = clamp(1 - dist / Math.max(1, effNoiseRange), 0, 1);
          rate += excess * (t.underRoof ? 42 : 58);
        }

        if (t.faction === 'player') {
          playerBuildRate = Math.max(playerBuildRate, rate);
        }

        const score = (inCone ? 120 : 45) - dist + t.noiseLevel * 0.4 + rate * 0.3;
        if (score > bestScore) {
          bestScore = score;
          bestTarget = t;
          maxBuildRate = rate;
        }
      }
    }

    const effectiveFlare = activeFlare && !flareOverriddenByGunfire ? activeFlare : null;
    const blackoutBoost = blackoutMode ? 1.2 : 1.0;

    if (effectiveFlare) {
      this.awareness = Math.max(25, this.awareness - dt * 18);
      this.playerAwareness = Math.max(0, this.playerAwareness - dt * 26);
    } else if (bestTarget && maxBuildRate > 0) {
      this.awareness = clamp(this.awareness + maxBuildRate * blackoutBoost * dt, 0, 100);
      this.investigatePos = bestTarget.pos.clone();
      this.investigateTravelTimer = Math.max(this.investigateTravelTimer, 14.0);
      this.investigateSweepTimer = Math.max(this.investigateSweepTimer, 12.0);
      this.intersectionSweepTimer = 0;
    } else if (
      this.state !== 'firing' &&
      this.state !== 'charging' &&
      this.state !== 'shrieking' &&
      !(this.state === 'investigate' && (this.investigateTravelTimer > 0 || this.investigateSweepTimer > 0))
    ) {
      this.awareness = Math.max(0, this.awareness - dt * 18);
    }

    if (!effectiveFlare && playerBuildRate > 0) {
      this.playerAwareness = clamp(this.playerAwareness + playerBuildRate * blackoutBoost * dt, 0, 100);
    } else if (this.lockTarget?.faction !== 'player' || (this.state !== 'firing' && this.state !== 'charging')) {
      const decayRate = playerShelteredOutOfLos ? 26 : 20;
      this.playerAwareness = Math.max(0, this.playerAwareness - dt * decayRate);
    }

    const crippledMult = this.isAnyKneeCrippled() ? 0.55 : 1.0;
    const speedMult = (blackoutMode ? 1.22 : 1.0) * crippledMult;

    // 4. Behavior FSM
    if (this.kind === 'harvester') {
      this.updateHarvesterBehavior(
        dt,
        timeSec,
        targets,
        bestTarget,
        effectiveFlare,
        speedMult,
        colliders,
        mapHalfSize,
        getHeightAt,
        combatVfx,
        callbacks
      );
    } else {
      this.updateStalkerBehavior(
        dt,
        timeSec,
        bestTarget,
        effectiveFlare,
        speedMult,
        colliders,
        mapHalfSize,
        getHeightAt,
        combatVfx,
        callbacks
      );
    }

    // 5. Biomechanical Sub-Node Animations
    if (this.scannerRing) {
      const spinSpd =
        this.state === 'charging' || this.state === 'firing'
          ? 12.5
          : this.state === 'investigate' || this.state === 'shrieking'
          ? 5.2
          : this.intersectionSweepTimer > 0
          ? 4.4
          : 1.5;
      this.scannerRing.rotation.z += dt * spinSpd;
    }

    if (this.tendrilsMesh) {
      this.tendrilsMesh.rotation.x = Math.sin(timeSec * 1.9) * 0.12;
      this.tendrilsMesh.rotation.z = Math.cos(timeSec * 1.5) * 0.1;
    }

    const springAcc = -this.hullDip * 28 - this.hullDipVel * 6.5;
    this.hullDipVel += springAcc * dt;
    this.hullDip = clamp(this.hullDip + this.hullDipVel * dt, -4.5, 1.5);

    const crippleDrop = crippledLegIdx >= 0 ? (this.kind === 'harvester' ? -3.1 : -0.75) : 0;
    const chargeBrace = this.state === 'charging' ? -1.35 : 0;
    const bob =
      Math.sin(timeSec * (this.kind === 'harvester' ? 2.1 : 5.4)) *
      (this.kind === 'harvester' ? 0.34 : 0.14);

    const groundY = getHeightAt(this.pos.x, this.pos.z);
    this.pos.y = groundY;
    this.bodyGroup.position.set(
      this.pos.x,
      groundY + this.baseHoverY + bob + this.hullDip + crippleDrop + chargeBrace,
      this.pos.z
    );

    const targetTiltZ = crippledLegIdx >= 0 ? (crippledLegIdx === 0 ? -0.18 : 0.18) : 0;
    this.hullTiltZ += (targetTiltZ - this.hullTiltZ) * Math.min(1, dt * 4);
    this.hullTiltX += (0 - this.hullTiltX) * Math.min(1, dt * 4);

    this.bodyGroup.rotation.set(this.hullTiltX, this.yaw, this.hullTiltZ);
    this.bodyGroup.updateMatrixWorld(true);

    this.updateWorldMarkers();
    this.updateIKLegs(
      dt,
      timeSec,
      getHeightAt,
      (footPos) => {
        callbacks.onStep(footPos, this.kind === 'harvester');
        this.hullDipVel -= this.kind === 'harvester' ? 2.6 : 0.7;
        combatVfx.spawnFootstepDust(footPos, this.kind === 'harvester' ? 1.15 * this.scaleMult : 0.36);
      },
      (liftFootPos) => {
        callbacks.onLegLift?.(liftFootPos, this.kind === 'harvester');
      }
    );
  }

  private animateVentFlaps(dt: number, targetOpen: number): void {
    this.ventsOpenAmount += (targetOpen - this.ventsOpenAmount) * Math.min(1, dt * 6.5);
    const openRad = this.ventsOpenAmount * 1.18;
    if (this.ventFlapL) this.ventFlapL.rotation.z = -openRad;
    if (this.ventFlapR) this.ventFlapR.rotation.z = openRad;
  }

  private aimEmitterAt(targetPos: THREE.Vector3, dt: number): void {
    if (!this.emitterTurret) return;
    const localTarget = this._v2.copy(targetPos);
    this.bodyGroup.worldToLocal(localTarget);
    const dx = localTarget.x - this.emitterTurret.position.x;
    const dy = localTarget.y - this.emitterTurret.position.y;
    const dz = localTarget.z - this.emitterTurret.position.z;
    const desiredY = Math.atan2(dx, dz);
    this.emitterTurret.rotation.y += (desiredY - this.emitterTurret.rotation.y) * Math.min(1, dt * 8);
    if (this.emitterBarrel) {
      const horiz = Math.max(0.1, Math.hypot(dx, dz));
      const desiredPitch = -Math.atan2(dy, horiz);
      this.emitterBarrel.rotation.x += (desiredPitch - this.emitterBarrel.rotation.x) * Math.min(1, dt * 8);
    }
  }

  private updateHarvesterBehavior(
    dt: number,
    timeSec: number,
    allTargets: HumanTarget[],
    bestTarget: HumanTarget | null,
    activeFlare: ActiveFlare | null,
    speedMult: number,
    colliders: WorldCollider[],
    mapHalfSize: number,
    getHeightAt: (x: number, z: number) => number,
    combatVfx: CombatVFX,
    callbacks: {
      onHorn: (pos: THREE.Vector3, targetsPlayer: boolean) => void;
      onBeamStart: (pos: THREE.Vector3, targetsPlayer: boolean) => void;
      onBeamProximity?: (distToBeam: number, dt: number) => void;
    }
  ): void {
    this.alerted =
      this.state === 'charging' ||
      this.state === 'firing' ||
      this.awareness >= 40;

    // Emit spatial distant War-Horn when diverting across neighborhoods (> 55m pull)
    if (this.pendingDivertHorn && this.hornCooldown <= 0 && this.spawnGraceTimer <= 0) {
      this.pendingDivertHorn = false;
      this.hornCooldown = 11.0;
      callbacks.onHorn(this.pos, false);
    }

    if (this.state === 'charging') {
      this.stateTimer -= dt;
      const chargeProgress = clamp(1 - this.stateTimer / this.beamChargeDuration, 0, 1);
      this.setConeVisual(0xff2412, 0.36 + chargeProgress * 0.25 + Math.sin(timeSec * 32) * 0.08);
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(chargeProgress > 0.72 ? 0xfff0d0 : 0xff2208);
        this.eyeMat.emissiveIntensity = 4.0 + chargeProgress * 8.0;
      }
      this.animateVentFlaps(dt, 0.24);

      const beamOrigin = this.beamMuzzleWorldPos;
      if (activeFlare) {
        // Decoy flare down a side street reliably pulls Harvester ocular lock away!
        this.turnToward(activeFlare.pos, dt * 3.2);
        this.beamTargetEnd.lerp(activeFlare.pos, Math.min(1, dt * 5.0));
      } else if (this.lockTarget && this.lockTarget.alive) {
        const tgtEye = this._v2.set(
          this.lockTarget.pos.x,
          this.lockTarget.pos.y + this.lockTarget.eyeHeight,
          this.lockTarget.pos.z
        );
        const hasLos = hasLineOfSight(beamOrigin, tgtEye, colliders, getHeightAt);
        if (hasLos && !this.lockTarget.underRoof) {
          this.turnToward(this.lockTarget.pos, dt * 2.5);
          this.beamTargetEnd.copy(this.lockTarget.pos);
        } else {
          // Breaking LOS behind a house or ducking underRoof holds aim at last seen street point!
          this.turnToward(this.beamTargetEnd, dt * 1.4);
          if (hasLos) {
            this.beamTargetEnd.lerp(this.lockTarget.pos, dt * 0.55);
          }
        }
      }

      this.aimEmitterAt(this.beamTargetEnd, dt);

      const dir = this._v0.subVectors(
        this._v1.set(
          this.beamTargetEnd.x,
          getHeightAt(this.beamTargetEnd.x, this.beamTargetEnd.z) + 0.35,
          this.beamTargetEnd.z
        ),
        beamOrigin
      );
      const dist = dir.length();
      if (dist > 0.2) {
        dir.multiplyScalar(1 / dist);
        const hit = raycastWorld(beamOrigin, dir, dist + 2, colliders, getHeightAt);
        const telegraphPt = hit ? hit.point : this._v1;
        combatVfx.updateHeatRay(this.id, beamOrigin, telegraphPt, false, dt, chargeProgress);
      }

      if (this.stateTimer <= 0) {
        this.state = 'firing';
        this.stateTimer = 2.25;
        this.chargeEyeDamageAccum = 0;
        // Tight lethal lead on exposed open-street targets vs wider rake when target is in cover/indoors
        const targetExposedOpen =
          !activeFlare &&
          this.lockTarget !== null &&
          this.lockTarget.alive &&
          !this.lockTarget.underRoof &&
          !this.lockTarget.inCover;
        const leadOffset = targetExposedOpen ? 1.85 : 4.4;
        const sideX = Math.cos(this.yaw) * leadOffset;
        const sideZ = -Math.sin(this.yaw) * leadOffset;
        this.beamTargetStart.set(
          this.beamTargetEnd.x - sideX,
          getHeightAt(this.beamTargetEnd.x - sideX, this.beamTargetEnd.z - sideZ),
          this.beamTargetEnd.z - sideZ
        );
        this.beamCurrentGround.copy(this.beamTargetStart);
        callbacks.onBeamStart(this.pos, !activeFlare && this.lockTarget?.faction === 'player');
      }
      return;
    }

    if (this.state === 'firing') {
      this.stateTimer -= dt;
      const frac = clamp(1 - this.stateTimer / 2.25, 0, 1);
      const beamOrigin = this.beamMuzzleWorldPos;

      if (activeFlare) {
        this.beamTargetEnd.lerp(activeFlare.pos, Math.min(1, dt * 3.8));
      } else if (this.lockTarget && this.lockTarget.alive) {
        const tgtEye = this._v2.set(
          this.lockTarget.pos.x,
          this.lockTarget.pos.y + this.lockTarget.eyeHeight,
          this.lockTarget.pos.z
        );
        const hasLos = hasLineOfSight(beamOrigin, tgtEye, colliders, getHeightAt);
        if (hasLos && !this.lockTarget.underRoof) {
          const trackRate = this.lockTarget.inCover ? 1.45 : 2.95;
          this.beamTargetEnd.lerp(this.lockTarget.pos, Math.min(1, dt * trackRate));
        }
      }
      this.beamCurrentGround.lerpVectors(this.beamTargetStart, this.beamTargetEnd, Math.min(1, frac * 1.18));
      this.beamCurrentGround.y = getHeightAt(this.beamCurrentGround.x, this.beamCurrentGround.z);

      this.aimEmitterAt(this.beamCurrentGround, dt);
      this.animateVentFlaps(dt, 0.32);

      const aimPt = this._v1.set(this.beamCurrentGround.x, this.beamCurrentGround.y + 0.15, this.beamCurrentGround.z);
      const dir = this._v0.subVectors(aimPt, beamOrigin);
      const len = dir.length();
      if (len > 0.2) dir.multiplyScalar(1 / len);

      const hit = raycastWorld(beamOrigin, dir, len + 3.0, colliders, getHeightAt);
      const impactPt = hit ? hit.point : aimPt;

      combatVfx.updateHeatRay(this.id, beamOrigin, impactPt, true, dt, 1.0);

      for (let i = 0; i < allTargets.length; i++) {
        const t = allTargets[i];
        if (!t.alive) continue;
        const horizDist = Math.hypot(t.pos.x - impactPt.x, t.pos.z - impactPt.z);
        const vertDist = Math.abs(t.pos.y + 0.85 - impactPt.y);
        if (t.faction === 'player' && horizDist <= 8.5) {
          callbacks.onBeamProximity?.(horizDist, dt);
        }
        if (horizDist <= 2.65 && vertDist <= 2.45) {
          const torsoPt = this._v2.set(t.pos.x, t.pos.y + (t.isCrouching ? 0.65 : 1.0), t.pos.z);
          if (hasLineOfSight(beamOrigin, torsoPt, colliders, getHeightAt)) {
            const beamDps = !t.inCover && !t.underRoof ? 72 : 58;
            t.applyDamage(beamDps * dt, 0.76, 0.85 * dt, 'Incinerated by Harvester Heat-Ray', impactPt, true);
          }
        }
      }

      if (this.stateTimer <= 0) {
        this.state = 'venting';
        this.stateTimer = 3.6;
        this.awareness = 65;
      }
      return;
    }

    if (this.state === 'venting') {
      this.stateTimer -= dt;
      this.setConeVisual(0x46c8ff, 0.16);
      this.animateVentFlaps(dt, 1.0);
      if (this.ventMat) {
        this.ventMat.emissive.setHex(0x3be6ff);
        this.ventMat.emissiveIntensity = 7.5 + Math.sin(timeSec * 14) * 1.8;
      }
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(0x46c8ff);
        this.eyeMat.emissiveIntensity = 3.2;
      }
      this.steamAccum += dt;
      if (this.steamAccum >= 0.14) {
        this.steamAccum = 0;
        this._v0.set(-Math.sin(this.yaw) * 0.35, 0.92, -Math.cos(this.yaw) * 0.35).normalize();
        combatVfx.spawnVentSteam(this.ventWorldPos, this._v0);
      }

      if (this.stateTimer <= 0) {
        if (this.ventMat) this.ventMat.emissiveIntensity = 2.6;
        this.state = 'patrol';
        this.lockTarget = null;
        this.rejoinClosestPatrolNode(mapHalfSize);
      }
      return;
    }

    this.animateVentFlaps(dt, 0.0);
    if (this.ventMat) {
      this.ventMat.emissive.setHex(0xff6b22);
      this.ventMat.emissiveIntensity = 1.6;
    }

    if (bestTarget && this.awareness >= 99.5) {
      this.lockTarget = bestTarget;
      this.state = 'charging';
      this.stateTimer = this.beamChargeDuration;
      this.chargeEyeDamageAccum = 0;
      this.intersectionSweepTimer = 0;
      this.beamTargetEnd.copy(bestTarget.pos);
      if (this.hornCooldown <= 0) {
        this.hornCooldown = 10.5;
        callbacks.onHorn(this.pos, bestTarget.faction === 'player');
      }
      return;
    }

    if (activeFlare) {
      this.intersectionSweepTimer = 0;
      this.setConeVisual(0xff6b22, 0.34);
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(0xff6b22);
        this.eyeMat.emissiveIntensity = 4.2;
      }
      this.moveHarvesterToward(activeFlare.pos, 4.9 * speedMult, dt, mapHalfSize);
      return;
    }

    // Macro Cross-City Investigation (march to incident -> sweep 12-16s -> rejoin closest PatrolGraph node!)
    if (this.investigatePos && (this.awareness >= 34 || this.investigateTravelTimer > 0)) {
      this.state = 'investigate';
      const dInv = Math.hypot(this.pos.x - this.investigatePos.x, this.pos.z - this.investigatePos.z);

      if (dInv > 13.5) {
        this.investigateTravelTimer -= dt;
        const pulse = 0.33 + Math.sin(timeSec * 9) * 0.07;
        this.setConeVisual(0xff6418, pulse);
        if (this.eyeMat) {
          this.eyeMat.emissive.setHex(0xff6818);
          this.eyeMat.emissiveIntensity = 4.8;
        }
        this.moveHarvesterToward(this.investigatePos, 5.4 * speedMult, dt, mapHalfSize);
        if (this.investigateTravelTimer <= 0) {
          this.finishInvestigation(mapHalfSize);
        }
      } else {
        // Arrived at incident zone — sweep crimson-amber searchlight across streets & windows for 12-16s!
        this.investigateSweepTimer -= dt;
        const sweepPulse = 0.38 + Math.sin(timeSec * 8) * 0.08;
        this.setConeVisual(0xff3c18, sweepPulse);
        if (this.eyeMat) {
          this.eyeMat.emissive.setHex(0xff4218);
          this.eyeMat.emissiveIntensity = 5.4;
        }
        this.yaw += this.investigateSweepDir * 0.85 * dt;
        if (this.investigateSweepTimer <= 0) {
          this.finishInvestigation(mapHalfSize);
        }
      }
      return;
    }

    // Routine Cross-City Patrol (PatrolGraph with 360° Ocular Searchlight Sweep at Intersections & Plazas!)
    this.state = 'patrol';

    if (this.patrolGraph.length > 0) {
      // Dramatic 3.5-5.2s 360° Ocular Searchlight Sweep at intersections & plazas!
      if (this.intersectionSweepTimer > 0) {
        this.intersectionSweepTimer -= dt;
        const sweepOmega = (Math.PI * 2) / Math.max(2.5, this.intersectionSweepDuration);
        this.yaw += this.intersectionSweepDir * sweepOmega * dt;
        const crimsonPulse = 0.36 + Math.sin(timeSec * 6.5) * 0.08;
        this.setConeVisual(0xff381c, crimsonPulse);
        if (this.eyeMat) {
          this.eyeMat.emissive.setHex(0xff3e1c);
          this.eyeMat.emissiveIntensity = 5.0;
        }
        if (this.intersectionSweepTimer <= 0) {
          const curNode = this.currentNodeId ? this.patrolNodeMap.get(this.currentNodeId) : null;
          if (curNode) {
            this.pickNextPatrolNode(curNode, mapHalfSize);
          } else {
            this.rejoinClosestPatrolNode(mapHalfSize);
          }
        }
        return;
      }

      this.setConeVisual(0xffae3d, 0.27);
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(0xff8a24);
        this.eyeMat.emissiveIntensity = 3.2;
      }

      if (!this.targetNodeId || !this.patrolNodeMap.has(this.targetNodeId)) {
        this.rejoinClosestPatrolNode(mapHalfSize);
      }

      const tgtNode = this.targetNodeId ? this.patrolNodeMap.get(this.targetNodeId) : null;
      if (tgtNode) {
        this.moveHarvesterToward(this.patrolTargetPos, 4.7 * speedMult, dt, mapHalfSize);
        if (Math.hypot(this.pos.x - this.patrolTargetPos.x, this.pos.z - this.patrolTargetPos.z) < 6.8) {
          this.currentNodeId = tgtNode.id;
          this.recordNodeVisit(tgtNode.id);
          if (tgtNode.isIntersection || tgtNode.isPlaza) {
            this.intersectionSweepDuration = 3.5 + Math.random() * 1.7;
            this.intersectionSweepTimer = this.intersectionSweepDuration;
            this.intersectionSweepDir = Math.random() > 0.5 ? 1 : -1;
          } else {
            this.pickNextPatrolNode(tgtNode, mapHalfSize);
          }
        }
        return;
      }
    }

    // Legacy fallback route (if no patrolGraph was provided)
    this.setConeVisual(0xffae3d, 0.26);
    if (this.eyeMat) {
      this.eyeMat.emissive.setHex(0xff8a24);
      this.eyeMat.emissiveIntensity = 3.2;
    }
    const wp = this.route[this.routeIdx];
    this.moveHarvesterToward(wp, 4.5 * speedMult, dt, mapHalfSize);
    if (Math.hypot(this.pos.x - wp.x, this.pos.z - wp.z) < 5.5) {
      this.routeIdx = (this.routeIdx + 1) % this.route.length;
    }
  }

  private updateStalkerBehavior(
    dt: number,
    timeSec: number,
    bestTarget: HumanTarget | null,
    activeFlare: ActiveFlare | null,
    speedMult: number,
    colliders: WorldCollider[],
    mapHalfSize: number,
    getHeightAt: (x: number, z: number) => number,
    combatVfx: CombatVFX,
    callbacks: {
      onShriekStart: (pos: THREE.Vector3, targetsPlayer: boolean) => void;
      onTelemetryRelay: (targetPos: THREE.Vector3, target: HumanTarget | null, targetsPlayer: boolean) => void;
      onStalkerBolt: (from: THREE.Vector3, to: THREE.Vector3, target: HumanTarget) => void;
    }
  ): void {
    this.alerted = this.state === 'shrieking' || this.awareness >= 42 || bestTarget !== null;

    if (this.state === 'shrieking') {
      this.stateTimer -= dt;
      this.shriekRingTimer -= dt;
      this.setConeVisual(0xff1424, 0.48 + Math.sin(timeSec * 36) * 0.12);
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(0xff1220);
        this.eyeMat.emissiveIntensity = 8.5 + Math.sin(timeSec * 38) * 2.5;
      }
      if (this.stalkerHeadPivot) {
        const targetPitch = -0.82 + Math.sin(timeSec * 42) * 0.04;
        this.stalkerHeadPivot.rotation.x += (targetPitch - this.stalkerHeadPivot.rotation.x) * Math.min(1, dt * 8);
        this.stalkerHeadPivot.rotation.y *= Math.exp(-8 * dt);
      }
      this.animateVentFlaps(dt, 0.95);

      if (this.shriekRingTimer <= 0) {
        this.shriekRingTimer = 0.42;
        combatVfx.spawnShockRing(this.eyeWorldPos, UP_AXIS, 0xff2238, 12.5, 0.65);
      }

      if (this.stateTimer <= 0) {
        const tgt = this.lockTarget?.alive ? this.lockTarget : null;
        const relayPos = (tgt ? tgt.pos : this.investigatePos ?? this.pos).clone();
        callbacks.onTelemetryRelay(relayPos, tgt, tgt?.faction === 'player');
        this.shriekCooldown = 20.0;
        this.state = 'investigate';
      }
      return;
    }

    if (this.stalkerHeadPivot) {
      this.stalkerHeadPivot.rotation.x += (0 - this.stalkerHeadPivot.rotation.x) * Math.min(1, dt * 6);
      const scanAmp = this.stalkerDoorwayScanTimer > 0 ? 0.95 : 0.55;
      const scanFreq = this.stalkerDoorwayScanTimer > 0 ? 2.6 : 1.8;
      const scanY = bestTarget ? 0 : Math.sin(timeSec * scanFreq) * scanAmp;
      this.stalkerHeadPivot.rotation.y += (scanY - this.stalkerHeadPivot.rotation.y) * Math.min(1, dt * 5);
    }

    if (activeFlare) {
      this.stalkerDoorwayScanTimer = 0;
      this.animateVentFlaps(dt, 0.15);
      this.setConeVisual(0xff6b22, 0.34);
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(0xff6b22);
        this.eyeMat.emissiveIntensity = 3.6;
      }
      this.moveStalkerWithSteering(activeFlare.pos, 6.0 * speedMult, dt, colliders, mapHalfSize, getHeightAt);
      return;
    }

    if (bestTarget && this.awareness >= 98) {
      this.lockTarget = bestTarget;
      this.stalkerDoorwayScanTimer = 0;

      // Initiate 2.2s Telemetry Shriek once spawn grace / cooldown expires
      if (this.shriekCooldown <= 0) {
        this.state = 'shrieking';
        this.stateTimer = 2.2;
        this.shriekDamageAccum = 0;
        this.shriekRingTimer = 0.05;
        callbacks.onShriekStart(this.pos, bestTarget.faction === 'player');
        return;
      }

      this.animateVentFlaps(dt, 0.45);
      this.setConeVisual(0xff2414, 0.42);
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(0xff2014);
        this.eyeMat.emissiveIntensity = 6.2;
      }

      const dist = Math.hypot(bestTarget.pos.x - this.pos.x, bestTarget.pos.z - this.pos.z);
      if (dist > 15) {
        this.moveStalkerWithSteering(bestTarget.pos, 6.5 * speedMult, dt, colliders, mapHalfSize, getHeightAt);
      } else {
        this.turnToward(bestTarget.pos, dt * 4.5);
      }

      if (this.stalkerFireCd <= 0 && dist < 44) {
        const targetPt = new THREE.Vector3(
          bestTarget.pos.x,
          bestTarget.pos.y + bestTarget.eyeHeight - 0.2,
          bestTarget.pos.z
        );
        if (hasLineOfSight(this.eyeWorldPos, targetPt, colliders, getHeightAt)) {
          this.stalkerFireCd = 1.32;
          callbacks.onStalkerBolt(this.eyeWorldPos.clone(), targetPt, bestTarget);
        }
      }
      return;
    }

    this.animateVentFlaps(dt, 0.05);
    if (this.investigatePos && (this.awareness >= 35 || this.investigateTravelTimer > 0)) {
      this.state = 'investigate';
      this.setConeVisual(0xff7722, 0.34);
      if (this.eyeMat) {
        this.eyeMat.emissive.setHex(0xff7722);
        this.eyeMat.emissiveIntensity = 4.2;
      }
      const dInv = Math.hypot(this.pos.x - this.investigatePos.x, this.pos.z - this.investigatePos.z);
      if (dInv > 4.5) {
        this.investigateTravelTimer -= dt;
        this.moveStalkerWithSteering(this.investigatePos, 5.8 * speedMult, dt, colliders, mapHalfSize, getHeightAt);
        if (this.investigateTravelTimer <= 0) {
          this.finishInvestigation(mapHalfSize);
        }
      } else {
        this.investigateSweepTimer -= dt;
        this.yaw += 1.2 * dt;
        if (this.investigateSweepTimer <= 0) {
          this.finishInvestigation(mapHalfSize);
        }
      }
      return;
    }

    // Stalker Neighborhood Hunting Pack Patrol (PatrolGraph + +-12m alley/courtyard detours + doorway scans!)
    this.state = 'patrol';
    this.setConeVisual(0xff5224, 0.28);
    if (this.eyeMat) {
      this.eyeMat.emissive.setHex(0xff5224);
      this.eyeMat.emissiveIntensity = 3.0;
    }

    if (this.patrolGraph.length > 0) {
      if (this.stalkerDoorwayScanTimer > 0) {
        this.stalkerDoorwayScanTimer -= dt;
        this.setConeVisual(0xff4220, 0.34 + Math.sin(timeSec * 5) * 0.06);
        this.yaw += Math.sin(timeSec * 2.1) * dt * 1.1;
        if (this.stalkerDoorwayScanTimer <= 0) {
          const curNode = this.currentNodeId ? this.patrolNodeMap.get(this.currentNodeId) : null;
          if (curNode) this.pickNextPatrolNode(curNode, mapHalfSize);
          else this.rejoinClosestPatrolNode(mapHalfSize);
        }
        return;
      }

      if (!this.targetNodeId || !this.patrolNodeMap.has(this.targetNodeId)) {
        this.rejoinClosestPatrolNode(mapHalfSize);
      }

      const tgtNode = this.targetNodeId ? this.patrolNodeMap.get(this.targetNodeId) : null;
      if (tgtNode) {
        this.moveStalkerWithSteering(this.patrolTargetPos, 5.2 * speedMult, dt, colliders, mapHalfSize, getHeightAt);

        // Stuck-guard in case random alley detour fell against a closed building face
        const movedSinceCheck = Math.hypot(
          this.pos.x - this.lastStalkerProgressPos.x,
          this.pos.z - this.lastStalkerProgressPos.z
        );
        if (movedSinceCheck > 1.5) {
          this.lastStalkerProgressPos.copy(this.pos);
          this.stalkerStuckTimer = 0;
        } else {
          this.stalkerStuckTimer += dt;
          if (this.stalkerStuckTimer > 3.2) {
            this.stalkerStuckTimer = 0;
            this.lastStalkerProgressPos.copy(this.pos);
            const offCenter = Math.hypot(this.patrolTargetPos.x - tgtNode.x, this.patrolTargetPos.z - tgtNode.z);
            if (offCenter > 1.5) {
              // Snap back to guaranteed-clear street node center first
              this.patrolTargetPos.set(tgtNode.x, this.pos.y, tgtNode.z);
            } else {
              // Advance to next street neighbor
              this.currentNodeId = tgtNode.id;
              this.recordNodeVisit(tgtNode.id);
              this.pickNextPatrolNode(tgtNode, mapHalfSize);
            }
          }
        }

        if (Math.hypot(this.pos.x - this.patrolTargetPos.x, this.pos.z - this.patrolTargetPos.z) < 4.8) {
          this.currentNodeId = tgtNode.id;
          this.recordNodeVisit(tgtNode.id);
          // Pause briefly near doorways/intersections to sweep searchlight into alleys & rooms
          this.stalkerDoorwayScanTimer = 1.6 + Math.random() * 1.2;
          this.stalkerStuckTimer = 0;
          this.lastStalkerProgressPos.copy(this.pos);
        }
        return;
      }
    }

    const wp = this.route[this.routeIdx];
    this.moveStalkerWithSteering(wp, 5.0 * speedMult, dt, colliders, mapHalfSize, getHeightAt);
    if (Math.hypot(this.pos.x - wp.x, this.pos.z - wp.z) < 4.0) {
      this.routeIdx = (this.routeIdx + 1) % this.route.length;
    }
  }

  private turnToward(target: THREE.Vector3, maxTurn: number): void {
    const desired = Math.atan2(target.x - this.pos.x, target.z - this.pos.z);
    let diff = desired - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += clamp(diff, -maxTurn, maxTurn);
  }

  private moveHarvesterToward(target: THREE.Vector3, speed: number, dt: number, mapHalfSize: number): void {
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.25) return;
    this.turnToward(target, dt * 1.15);
    const limit = mapHalfSize - 10;
    this.pos.x = clamp(this.pos.x + (dx / dist) * speed * dt, -limit, limit);
    this.pos.z = clamp(this.pos.z + (dz / dist) * speed * dt, -limit, limit);
  }

  private moveStalkerWithSteering(
    target: THREE.Vector3,
    speed: number,
    dt: number,
    colliders: WorldCollider[],
    mapHalfSize: number,
    getHeightAt: (x: number, z: number) => number
  ): void {
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.25) return;

    const baseAng = Math.atan2(dx, dz);
    const probeOrigin = this._v0.set(this.pos.x, getHeightAt(this.pos.x, this.pos.z) + 1.35, this.pos.z);
    const probeDist = Math.min(6.2, dist);
    const offsets = [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65];

    let chosenAng = baseAng;
    let bestClearance = -1;
    for (let i = 0; i < offsets.length; i++) {
      const ang = baseAng + offsets[i];
      const dir = this._v1.set(Math.sin(ang), 0, Math.cos(ang));
      const hit = raycastWorld(probeOrigin, dir, probeDist, colliders);
      const clearance = hit ? hit.distance : probeDist + 2.0;
      if (!hit) {
        chosenAng = ang;
        break;
      }
      if (clearance > bestClearance) {
        bestClearance = clearance;
        chosenAng = ang;
      }
    }

    const steerTarget = this._v2.set(
      this.pos.x + Math.sin(chosenAng) * 5,
      this.pos.y,
      this.pos.z + Math.cos(chosenAng) * 5
    );
    this.turnToward(steerTarget, dt * 3.8);
    this.pos.x += Math.sin(chosenAng) * speed * dt;
    this.pos.z += Math.cos(chosenAng) * speed * dt;
    resolveCylinderCollisions(this.pos, 1.1, colliders, mapHalfSize, 3.2);
  }

  private updateCollapse(
    dt: number,
    timeSec: number,
    getHeightAt: (x: number, z: number) => number,
    combatVfx: CombatVFX,
    onCollapseImpact?: (pos: THREE.Vector3, isHarvester: boolean) => void
  ): void {
    if (this.collapseStage === 1 && this.collapseTimer === 0) {
      combatVfx.spawnTriPodCollapseExplosion(this.hullWorldPos, 1);
      if (this.eyeMat) this.eyeMat.emissiveIntensity = 0.2;
      if (this.ventMat) this.ventMat.emissiveIntensity = 0.3;
    }

    this.collapseTimer += dt;
    const stage2Time = this.kind === 'harvester' ? 0.8 : 0.32;

    if (this.collapseStage === 1 && this.collapseTimer >= stage2Time) {
      this.collapseStage = 2;
      this.legs[0].buckled = true;
      combatVfx.spawnTriPodCollapseExplosion(this.legs[0].kneeWorldPos, 2);
      if (this.kind === 'harvester') {
        combatVfx.spawnTriPodCollapseExplosion(this.ventWorldPos, 2);
      }
    }

    const groundY = getHeightAt(this.pos.x, this.pos.z);
    const restY = groundY + (this.kind === 'harvester' ? 2.6 * this.scaleMult : 0.85);

    if (!this.collapseGrounded) {
      if (this.collapseStage >= 2) {
        this.collapseVelY -= 18.0 * dt;
        this.bodyGroup.position.y += this.collapseVelY * dt;
        this.bodyGroup.rotation.x += this.collapseSpinX * dt;
        this.bodyGroup.rotation.z += this.collapseSpinZ * dt;

        if (this.bodyGroup.position.y <= restY) {
          this.bodyGroup.position.y = restY;
          if (this.collapseStage < 3) {
            this.collapseStage = 3;
            this.collapseVelY = this.kind === 'harvester' ? 3.8 : 1.6;
            this.collapseSpinX *= 0.3;
            this.collapseSpinZ *= 0.3;
            combatVfx.spawnTriPodCollapseExplosion(this.bodyGroup.position, 3);
            onCollapseImpact?.(this.bodyGroup.position, this.kind === 'harvester');
          } else {
            this.collapseGrounded = true;
            this.collapseVelY = 0;
          }
        }
      } else {
        this.bodyGroup.position.y += this.collapseVelY * dt;
        this.collapseVelY -= 8.0 * dt;
        this.bodyGroup.rotation.z += Math.sin(timeSec * 28) * dt * 0.45;
      }

      this.bodyGroup.updateMatrixWorld(true);
      this.updateWorldMarkers();
      this.updateIKLegs(dt, timeSec, getHeightAt, () => {});
    } else if (this.kind === 'harvester') {
      this.collapseSmokeTimer += dt;
      if (this.collapseSmokeTimer >= 0.45) {
        this.collapseSmokeTimer = 0;
        combatVfx.spawnVentSteam(this.bodyGroup.position, UP_AXIS);
      }
    }
  }

  private updateWorldMarkers(): void {
    this.hullWorldPos.copy(this.bodyGroup.position);

    if (this.eyeNode) {
      this.eyeNode.getWorldPosition(this.eyeWorldPos);
    } else {
      const fwdX = Math.sin(this.yaw);
      const fwdZ = Math.cos(this.yaw);
      const off = (this.kind === 'harvester' ? 5.0 : 1.7) * this.scaleMult;
      this.eyeWorldPos.set(
        this.bodyGroup.position.x + fwdX * off,
        this.bodyGroup.position.y + 0.25,
        this.bodyGroup.position.z + fwdZ * off
      );
    }

    if (this.ventCoreNode) {
      this.ventCoreNode.getWorldPosition(this.ventWorldPos);
    } else {
      const fwdX = Math.sin(this.yaw);
      const fwdZ = Math.cos(this.yaw);
      const off = (this.kind === 'harvester' ? -3.1 : -1.55) * this.scaleMult;
      this.ventWorldPos.set(
        this.bodyGroup.position.x + fwdX * off,
        this.bodyGroup.position.y + (this.kind === 'harvester' ? 1.9 : 0.2) * this.scaleMult,
        this.bodyGroup.position.z + fwdZ * off
      );
    }

    if (this.beamMuzzleNode) {
      this.beamMuzzleNode.getWorldPosition(this.beamMuzzleWorldPos);
    } else {
      this.beamMuzzleWorldPos.copy(this.eyeWorldPos);
    }
  }

  private updateIKLegs(
    dt: number,
    timeSec: number,
    getHeightAt: (x: number, z: number) => number,
    onFootPlant: (foot: THREE.Vector3) => void,
    onFootLift?: (foot: THREE.Vector3) => void
  ): void {
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const anyStepping = this.legs.some((l) => l.stepping);
    const stepTrigger = (this.kind === 'harvester' ? 7.6 : 2.1) * this.scaleMult;
    const stepLift = (this.kind === 'harvester' ? 5.2 : 1.4) * this.scaleMult;
    const stepSpeed = this.kind === 'harvester' ? 2.15 : 5.3;

    if (this.alive && !anyStepping) {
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
        leg.targetFoot.set(rx, getHeightAt(rx, rz), rz);
        onFootLift?.(leg.startFoot);
      }
    }

    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i];
      let clawClench = 0;

      if (this.alive && leg.stepping) {
        leg.stepProgress += dt * stepSpeed;
        if (leg.stepProgress >= 1) {
          leg.stepping = false;
          leg.footPos.copy(leg.targetFoot);
          leg.footPos.y = getHeightAt(leg.footPos.x, leg.footPos.z);
          onFootPlant(leg.footPos);
        } else {
          leg.footPos.lerpVectors(leg.startFoot, leg.targetFoot, leg.stepProgress);
          const baseGround = getHeightAt(leg.footPos.x, leg.footPos.z);
          const arc = Math.sin(leg.stepProgress * Math.PI);
          leg.footPos.y = baseGround + arc * stepLift;
          clawClench = arc * 0.48;
        }
      } else if (!this.alive && leg.buckled) {
        leg.footPos.y = getHeightAt(leg.footPos.x, leg.footPos.z);
      }

      // Live Hip_Socket world anchor
      const hipWorld = this._v0;
      if (leg.hipSocket) {
        leg.hipSocket.getWorldPosition(hipWorld);
      } else {
        hipWorld.set(
          this.bodyGroup.position.x + leg.hipFallbackLocal.x * cosY + leg.hipFallbackLocal.z * sinY,
          this.bodyGroup.position.y + leg.hipFallbackLocal.y,
          this.bodyGroup.position.z - leg.hipFallbackLocal.x * sinY + leg.hipFallbackLocal.z * cosY
        );
      }

      const toFoot = this._v1.subVectors(leg.footPos, hipWorld);
      const maxReach = (leg.upperLen + leg.lowerLen) * 0.985;
      const dist = clamp(toFoot.length(), 0.5, maxReach);
      const dir = toFoot.clone().normalize();

      const outward = this._v2
        .set(
          hipWorld.x - this.bodyGroup.position.x,
          leg.buckled ? -0.4 : 0.38,
          hipWorld.z - this.bodyGroup.position.z
        )
        .normalize();
      const perp = this._v3.copy(outward).addScaledVector(dir, -outward.dot(dir));
      if (perp.lengthSq() < 1e-4) perp.set(1, 0, 0);
      else perp.normalize();

      const cosAlpha = clamp(
        (leg.upperLen * leg.upperLen + dist * dist - leg.lowerLen * leg.lowerLen) /
          (2 * leg.upperLen * dist),
        -0.98,
        0.98
      );
      const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
      leg.kneeWorldPos
        .copy(hipWorld)
        .addScaledVector(dir, leg.upperLen * cosAlpha)
        .addScaledVector(perp, leg.upperLen * sinAlpha);

      if (this.legBatcher && leg.batchSlot >= 0) {
        // Upper leg instance matrix
        const uDir = this._v1.subVectors(leg.kneeWorldPos, hipWorld).normalize();
        this._q0.setFromUnitVectors(DOWN_AXIS, uDir);
        this._vScale.set(leg.legThick, leg.upperLen, leg.legThick);
        this._mUpper.compose(hipWorld, this._q0, this._vScale);

        // Lower leg instance matrix
        const lDir = this._v2.subVectors(leg.footPos, leg.kneeWorldPos).normalize();
        this._q0.setFromUnitVectors(DOWN_AXIS, lDir);
        this._vScale.set(leg.legThick * 0.88, leg.lowerLen, leg.legThick * 0.88);
        this._mLower.compose(leg.kneeWorldPos, this._q0, this._vScale);

        // Knee joint matrix oriented along bisector
        const bisector = this._v3.copy(uDir).add(lDir);
        if (bisector.lengthSq() > 1e-4) {
          bisector.normalize();
          this._q0.setFromUnitVectors(DOWN_AXIS, bisector);
        } else {
          this._q0.identity();
        }
        this._vScale.setScalar(leg.kneeScale);
        this._mKnee.compose(leg.kneeWorldPos, this._q0, this._vScale);

        // Knee core glow color (HDR amber normal vs flashing cyan when hydraulic-crippled)
        if (!this.alive) {
          this._cKnee.setRGB(0.2, 0.12, 0.08);
        } else if (leg.crippleTimer > 0) {
          const pulse = 1.6 + Math.sin(timeSec * 22) * 0.6;
          this._cKnee.setRGB(0.32 * pulse, 2.2 * pulse, 2.6 * pulse);
        } else {
          this._cKnee.setRGB(1.9, 0.92, 0.22);
        }

        // Grounded foot pad matrix
        const footYaw = Math.atan2(leg.footPos.x - this.pos.x, leg.footPos.z - this.pos.z);
        this._q0.setFromAxisAngle(UP_AXIS, footYaw);
        this._vScale.setScalar(leg.footScale);
        this._mFoot.compose(leg.footPos, this._q0, this._vScale);

        // 3 articulated claw toe matrices (footMat * clawMountLocal * rotX(clawClench))
        this._qClaw.setFromAxisAngle(this._v1.set(1, 0, 0), clawClench);
        this._mClawRot.makeRotationFromQuaternion(this._qClaw);
        for (let c = 0; c < 3; c++) {
          this._mClaws[c]
            .multiplyMatrices(this._mFoot, this.legBatcher.clawMountLocalMatrices[c])
            .multiply(this._mClawRot);
        }

        this.legBatcher.updateLeg(
          leg.batchSlot,
          this._mUpper,
          this._mLower,
          this._mKnee,
          this._cKnee,
          this._mFoot,
          this._mClaws
        );
      }
    }
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
    this.coneGeo.dispose();
    this.coneMat.dispose();
    for (const g of this.ownedGeometries) {
      g.dispose();
    }
    this.ownedGeometries.length = 0;
    for (const m of this.ownedMaterials) {
      m.dispose();
    }
    this.ownedMaterials.length = 0;
    this.root.clear();
  }
}

import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  applyHeightFog,
  applyWetPuddleShader,
  cloneAshMaterial,
  getSharedWorldUniforms,
  WetPuddleOptions,
  WorldShaderUniforms,
} from '../rendering/WorldShaders';

export type ModelKey =
  // 1. Hero & Enterable Architecture (14 + compat alias)
  | 'building_storefront_enterable'
  | 'building_apartment_shell'
  | 'building_warehouse_enterable'
  | 'building_house_enterable'
  | 'building_clinic_enterable'
  | 'building_gas_station'
  | 'building_garage_enterable'
  | 'building_bodega_diner'
  | 'building_motel_strip'
  | 'fema_triage_tent'
  | 'overpass_deck_segment'
  | 'cathedral_arch_bay'
  | 'cathedral_facade_west'
  | 'subway_entrance'
  | 'ruined_building'
  // 2. Vehicles, Cover, Industrial, Street Details & Landmarks (26)
  | 'ruined_car'
  | 'abandoned_bus'
  | 'vehicle_pickup_truck'
  | 'vehicle_delivery_van'
  | 'fema_checkpoint_booth'
  | 'bus_stop_shelter'
  | 'utility_power_pole'
  | 'dumpster_alley_bin'
  | 'suburban_mailbox_cluster'
  | 'fire_hydrant'
  | 'street_sign_post'
  | 'fallen_tree_trunk'
  | 'shipping_container'
  | 'shipping_container_open'
  | 'sandbag_bunker'
  | 'concrete_barricade'
  | 'gantry_crane_frame'
  | 'quarantine_wall_segment'
  | 'yard_fence_segment'
  | 'road_sign_gantry'
  | 'streetlight_pole'
  | 'traffic_pole'
  | 'burn_barrel'
  | 'rubble_pile'
  | 'dead_tree'
  | 'alien_spire'
  // 3. Interactive & Contextual Container Props (9)
  | 'extraction_hatch'
  | 'loot_crate'
  | 'supply_pod'
  | 'field_terminal'
  | 'prop_med_cabinet'
  | 'prop_pantry_shelf'
  | 'prop_toolbox_bench'
  | 'prop_police_locker'
  | 'prop_civilian_duffel'
  // 4. Articulated 24-Bone Skinned Humanoids (3)
  | 'survivor_character'
  | 'rival_ash_runner'
  | 'rival_iron_choir'
  // 5. Socketed Weapons (5)
  | 'weapon_pistol'
  | 'weapon_carbine'
  | 'weapon_shotgun'
  | 'weapon_dmr'
  | 'weapon_rail'
  // 6. Biomechanical TriPod Kits (6 + compat alias)
  | 'tripod_harvester_body'
  | 'tripod_stalker_body'
  | 'tripod_leg_upper'
  | 'tripod_leg_lower'
  | 'tripod_knee_joint'
  | 'tripod_foot_claw'
  | 'tripod_leg_segment';

export type TextureSetKey =
  | 'asphalt'
  | 'sidewalk_paver'
  | 'concrete'
  | 'brick_ruin'
  | 'corrugated_metal'
  | 'gothic_stone'
  | 'rusted_metal'
  | 'ash_earth'
  | 'carapace'
  | 'sandbag_fabric'
  | 'window_facade'
  | 'tactical_fabric';

export type TextureKey = TextureSetKey | 'road_markings';

export type PbrMaterialName =
  | 'pbr_concrete'
  | 'pbr_asphalt'
  | 'pbr_sidewalk'
  | 'pbr_brick_ruin'
  | 'pbr_corrugated'
  | 'pbr_gothic_stone'
  | 'pbr_rusted_metal'
  | 'pbr_ash_earth'
  | 'pbr_sandbag'
  | 'pbr_window_facade'
  | 'pbr_carapace'
  | 'pbr_tactical_fabric'
  | 'pbr_dark_alloy'
  | 'pbr_gunmetal'
  | 'pbr_polymer'
  | 'pbr_painted_chassis'
  | 'pbr_emissive_amber'
  | 'pbr_emissive_crimson'
  | 'pbr_emissive_cyan'
  | 'pbr_emissive_emerald'
  | 'pbr_emissive_visor';

export interface PbrTexSet {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
}

export interface AssetLoadFailure {
  key: string;
  url: string;
  reason: string;
}

export class AssetLoadError extends Error {
  readonly failedAssets: AssetLoadFailure[];
  readonly loadedCount: number;
  readonly totalCount: number;

  constructor(
    message: string,
    failedAssets: AssetLoadFailure[],
    loadedCount: number,
    totalCount: number
  ) {
    super(message);
    this.name = 'AssetLoadError';
    this.failedAssets = failedAssets;
    this.loadedCount = loadedCount;
    this.totalCount = totalCount;
  }
}

const ALL_TEXTURE_SET_KEYS: TextureSetKey[] = [
  'asphalt',
  'sidewalk_paver',
  'concrete',
  'brick_ruin',
  'corrugated_metal',
  'gothic_stone',
  'rusted_metal',
  'ash_earth',
  'carapace',
  'sandbag_fabric',
  'window_facade',
  'tactical_fabric',
];

const ALL_MODEL_KEYS: ModelKey[] = [
  // Hero & Enterable Architecture (14 + compat alias)
  'building_storefront_enterable',
  'building_apartment_shell',
  'building_warehouse_enterable',
  'building_house_enterable',
  'building_clinic_enterable',
  'building_gas_station',
  'building_garage_enterable',
  'building_bodega_diner',
  'building_motel_strip',
  'fema_triage_tent',
  'overpass_deck_segment',
  'cathedral_arch_bay',
  'cathedral_facade_west',
  'subway_entrance',
  'ruined_building',
  // Vehicles, Cover, Industrial, Street Details & Landmarks (26)
  'ruined_car',
  'abandoned_bus',
  'vehicle_pickup_truck',
  'vehicle_delivery_van',
  'fema_checkpoint_booth',
  'bus_stop_shelter',
  'utility_power_pole',
  'dumpster_alley_bin',
  'suburban_mailbox_cluster',
  'fire_hydrant',
  'street_sign_post',
  'fallen_tree_trunk',
  'shipping_container',
  'shipping_container_open',
  'sandbag_bunker',
  'concrete_barricade',
  'gantry_crane_frame',
  'quarantine_wall_segment',
  'yard_fence_segment',
  'road_sign_gantry',
  'streetlight_pole',
  'traffic_pole',
  'burn_barrel',
  'rubble_pile',
  'dead_tree',
  'alien_spire',
  // Interactive & Contextual Container Props (9)
  'extraction_hatch',
  'loot_crate',
  'supply_pod',
  'field_terminal',
  'prop_med_cabinet',
  'prop_pantry_shelf',
  'prop_toolbox_bench',
  'prop_police_locker',
  'prop_civilian_duffel',
  // Skinned Humanoids (3)
  'survivor_character',
  'rival_ash_runner',
  'rival_iron_choir',
  // Socketed Weapons (5)
  'weapon_pistol',
  'weapon_carbine',
  'weapon_shotgun',
  'weapon_dmr',
  'weapon_rail',
  // TriPod Kits (6 + compat alias)
  'tripod_harvester_body',
  'tripod_stalker_body',
  'tripod_leg_upper',
  'tripod_leg_lower',
  'tripod_knee_joint',
  'tripod_foot_claw',
  'tripod_leg_segment',
];

function ensureVertexColorAttribute(geo: THREE.BufferGeometry): void {
  if (geo.attributes.color) return;
  const pos = geo.attributes.position;
  if (!pos) return;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  colors.fill(1.0);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function hasSkinnedMesh(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      found = true;
    }
  });
  return found;
}

class AssetLoader {
  private gltfLoader = new GLTFLoader();
  private texLoader = new THREE.TextureLoader();

  private models = new Map<ModelKey, THREE.Group>();
  private modelHasSkin = new Map<ModelKey, boolean>();
  private textures = new Map<TextureSetKey, PbrTexSet>();
  private roadMarkingsTex: THREE.Texture | null = null;
  private sharedMaterials = new Map<PbrMaterialName, THREE.MeshStandardMaterial>();
  private worldUniforms: WorldShaderUniforms = getSharedWorldUniforms();

  private loaded = false;
  private materialsBuilt = false;
  private loadingPromise: Promise<void> | null = null;

  isLoaded(): boolean {
    return this.loaded;
  }

  getWorldUniforms(): WorldShaderUniforms {
    return this.worldUniforms;
  }

  /**
   * Alias for preloadAll() so callers can use either preloadAll or loadAll.
   */
  async loadAll(
    maxAnisotropy: number,
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    return this.preloadAll(maxAnisotropy, onProgress);
  }

  async preloadAll(
    maxAnisotropy: number,
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    if (this.loaded) {
      onProgress?.(100, 'Surface Telemetry Locked');
      return;
    }
    if (this.loadingPromise) return this.loadingPromise;

    const total = ALL_TEXTURE_SET_KEYS.length + 1 + ALL_MODEL_KEYS.length;
    let done = 0;
    const failures: AssetLoadFailure[] = [];

    const step = (label: string) => {
      done += 1;
      onProgress?.(Math.min(99, Math.round((done / total) * 100)), label);
    };

    const run = async (): Promise<void> => {
      const aniso = Math.min(4, Math.max(1, maxAnisotropy));

      const loadTex = (url: string, srgb: boolean): Promise<THREE.Texture> =>
        new Promise((resolve, reject) => {
          this.texLoader.load(
            url,
            (tex) => {
              tex.wrapS = THREE.RepeatWrapping;
              tex.wrapT = THREE.RepeatWrapping;
              tex.anisotropy = aniso;
              tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
              tex.needsUpdate = true;
              resolve(tex);
            },
            undefined,
            (err) => {
              const reason =
                err instanceof Error
                  ? err.message
                  : typeof err === 'string'
                  ? err
                  : 'Texture network or decode error';
              reject(new Error(`${url}: ${reason}`));
            }
          );
        });

      // Phase 1: Load all 13 PBR texture sets FIRST so shared materials exist before GLB remapping
      const texSetTasks = ALL_TEXTURE_SET_KEYS.map(async (tk) => {
        if (this.textures.has(tk)) {
          step(`PBR Surface: ${tk}`);
          return;
        }
        const albedoUrl = `./assets/textures/${tk}_albedo.jpg`;
        const normalUrl = `./assets/textures/${tk}_normal.png`;
        const roughUrl = `./assets/textures/${tk}_roughness.png`;
        try {
          const [albedo, normal, roughness] = await Promise.all([
            loadTex(albedoUrl, true),
            loadTex(normalUrl, false),
            loadTex(roughUrl, false),
          ]);
          this.textures.set(tk, { albedo, normal, roughness });
          step(`PBR Surface: ${tk}`);
        } catch (err) {
          failures.push({
            key: tk,
            url: albedoUrl,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      });

      const roadMarkingsTask = (async () => {
        if (this.roadMarkingsTex) {
          step('PBR Decal Atlas: road_markings');
          return;
        }
        const url = './assets/textures/road_markings.png';
        try {
          this.roadMarkingsTex = await loadTex(url, true);
          step('PBR Decal Atlas: road_markings');
        } catch (err) {
          failures.push({
            key: 'road_markings',
            url,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      })();

      await Promise.all([...texSetTasks, roadMarkingsTask]);

      if (failures.length > 0) {
        throw new AssetLoadError(
          `Failed to load ${failures.length} surface texture asset(s): ${failures
            .map((f) => f.key)
            .join(', ')}`,
          failures,
          done,
          total
        );
      }

      // Build the 21 shared PBR materials with Height Fog & Wet Puddle shaders
      this.buildSharedMaterialRegistry();

      // Phase 2: Load all 47 GLB templates and remap every material slot to the shared registry
      const loadGlb = (key: ModelKey): Promise<void> => {
        if (this.models.has(key)) {
          step(`3D Mesh: ${key}`);
          return Promise.resolve();
        }
        const url = `./assets/models/${key}.glb`;
        return new Promise((resolve) => {
          this.gltfLoader.load(
            url,
            (gltf: GLTF) => {
              const root = gltf.scene;
              this.remapModelMaterials(root);
              const skinned = hasSkinnedMesh(root);
              this.models.set(key, root);
              this.modelHasSkin.set(key, skinned);
              step(`3D Mesh: ${key}`);
              resolve();
            },
            undefined,
            (err) => {
              const reason =
                err instanceof Error
                  ? err.message
                  : typeof err === 'string'
                  ? err
                  : 'GLB fetch or parse error';
              failures.push({ key, url, reason });
              resolve();
            }
          );
        });
      };

      await Promise.all(ALL_MODEL_KEYS.map(loadGlb));

      if (failures.length > 0) {
        throw new AssetLoadError(
          `Failed to load ${failures.length} 3D model asset(s): ${failures
            .map((f) => f.key)
            .join(', ')}`,
          failures,
          done,
          total
        );
      }

      this.loaded = true;
      onProgress?.(100, 'Surface Telemetry Locked');
    };

    this.loadingPromise = run().catch((err) => {
      // Clear cached promise on error so a Retry button can cleanly resume loading!
      this.loadingPromise = null;
      throw err;
    });

    return this.loadingPromise;
  }

  private buildSharedMaterialRegistry(): void {
    if (this.materialsBuilt) return;

    const u = this.worldUniforms;
    const makePbr = (
      name: PbrMaterialName,
      texKey: TextureSetKey | null,
      opts: {
        color?: number;
        roughness?: number;
        metalness?: number;
        normalScale?: number;
        envMapIntensity?: number;
        emissive?: number;
        emissiveIntensity?: number;
        normalOnlyTex?: TextureSetKey;
        wetPuddle?: WetPuddleOptions;
      }
    ): THREE.MeshStandardMaterial => {
      const texSet = texKey ? this.textures.get(texKey) : undefined;
      const detailSet = opts.normalOnlyTex ? this.textures.get(opts.normalOnlyTex) : undefined;
      const ns = opts.normalScale ?? 1.0;

      const mat = new THREE.MeshStandardMaterial({
        name,
        color: opts.color ?? 0xffffff,
        map: texSet?.albedo ?? null,
        normalMap: texSet?.normal ?? detailSet?.normal ?? null,
        normalScale: new THREE.Vector2(ns, ns),
        roughnessMap: texSet?.roughness ?? detailSet?.roughness ?? null,
        roughness: opts.roughness ?? 0.92,
        metalness: opts.metalness ?? 0.05,
        envMapIntensity: opts.envMapIntensity ?? 1.1,
        vertexColors: true,
        emissive: opts.emissive !== undefined ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
        emissiveIntensity: opts.emissiveIntensity ?? 1.0,
      });

      if (opts.wetPuddle) {
        applyWetPuddleShader(mat, u, opts.wetPuddle);
      } else {
        applyHeightFog(mat, u);
      }

      this.sharedMaterials.set(name, mat);
      return mat;
    };

    // Architectural & Terrain Shared PBR Materials (21 exact names from Blender catalog #17)
    makePbr('pbr_concrete', 'concrete', {
      roughness: 0.94,
      metalness: 0.04,
      normalScale: 1.15,
      envMapIntensity: 0.95,
    });

    makePbr('pbr_asphalt', 'asphalt', {
      roughness: 0.92,
      metalness: 0.06,
      normalScale: 1.2,
      envMapIntensity: 1.55,
      wetPuddle: {
        puddleScale: 0.085,
        puddleThreshold: 0.52,
        puddleSoftness: 0.14,
        puddleRoughness: 0.075,
        wetDarken: 0.54,
        rippleStrength: 0.26,
        heightBias: 0.25,
        maxPuddleHeight: 9.5, // includes flat overpass asphalt decks!
      },
    });

    makePbr('pbr_sidewalk', 'sidewalk_paver', {
      roughness: 0.9,
      metalness: 0.04,
      normalScale: 1.05,
      envMapIntensity: 1.45,
      wetPuddle: {
        puddleScale: 0.11,
        puddleThreshold: 0.6,
        puddleSoftness: 0.13,
        puddleRoughness: 0.09,
        wetDarken: 0.6,
        rippleStrength: 0.2,
        heightBias: 0.14,
        maxPuddleHeight: 4.0,
      },
    });

    makePbr('pbr_brick_ruin', 'brick_ruin', {
      roughness: 0.95,
      metalness: 0.02,
      normalScale: 1.25,
      envMapIntensity: 0.85,
    });

    // Neutral white base for clean InstancedMesh.setColorAt() container tinting
    makePbr('pbr_corrugated', 'corrugated_metal', {
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.56,
      normalScale: 1.2,
      envMapIntensity: 1.25,
    });

    makePbr('pbr_gothic_stone', 'gothic_stone', {
      roughness: 0.94,
      metalness: 0.04,
      normalScale: 1.28,
      envMapIntensity: 0.95,
    });

    makePbr('pbr_rusted_metal', 'rusted_metal', {
      roughness: 0.88,
      metalness: 0.62,
      normalScale: 1.15,
      envMapIntensity: 1.25,
    });

    makePbr('pbr_ash_earth', 'ash_earth', {
      roughness: 0.95,
      metalness: 0.03,
      normalScale: 1.25,
      envMapIntensity: 1.35,
      wetPuddle: {
        puddleScale: 0.078,
        puddleThreshold: 0.58,
        puddleSoftness: 0.15,
        puddleRoughness: 0.095,
        wetDarken: 0.56,
        rippleStrength: 0.21,
        heightBias: 0.24,
        maxPuddleHeight: 3.5,
      },
    });

    makePbr('pbr_sandbag', 'sandbag_fabric', {
      roughness: 0.96,
      metalness: 0.0,
      normalScale: 1.15,
      envMapIntensity: 0.72,
    });

    makePbr('pbr_window_facade', 'window_facade', {
      roughness: 0.9, // roughnessMap drives broken glass down to ~0.11
      metalness: 0.2,
      normalScale: 0.95,
      envMapIntensity: 1.55,
    });

    makePbr('pbr_carapace', 'carapace', {
      roughness: 0.64,
      metalness: 0.78,
      normalScale: 1.25,
      envMapIntensity: 1.55,
    });

    makePbr('pbr_tactical_fabric', 'tactical_fabric', {
      roughness: 0.9,
      metalness: 0.04,
      normalScale: 1.05,
      envMapIntensity: 0.85,
    });

    // Metallic / Polymer / Vehicle Chassis Shared Materials
    makePbr('pbr_dark_alloy', null, {
      color: 0x2c333c,
      normalOnlyTex: 'rusted_metal',
      roughness: 0.52,
      metalness: 0.78,
      normalScale: 0.45,
      envMapIntensity: 1.35,
    });

    makePbr('pbr_gunmetal', null, {
      color: 0x3f4650,
      normalOnlyTex: 'rusted_metal',
      roughness: 0.36,
      metalness: 0.86,
      normalScale: 0.32,
      envMapIntensity: 1.45,
    });

    makePbr('pbr_polymer', null, {
      color: 0x31373e,
      normalOnlyTex: 'tactical_fabric',
      roughness: 0.66,
      metalness: 0.14,
      normalScale: 0.28,
      envMapIntensity: 0.95,
    });

    // Neutral white base for clean InstancedMesh.setColorAt() automotive chassis tinting
    makePbr('pbr_painted_chassis', null, {
      color: 0xffffff,
      normalOnlyTex: 'rusted_metal',
      roughness: 0.68,
      metalness: 0.34,
      normalScale: 0.5,
      envMapIntensity: 1.3,
    });

    // HDR Emissive Shared Materials (drive UnrealBloomPass without extra PointLights!)
    makePbr('pbr_emissive_amber', null, {
      color: 0xffb347,
      emissive: 0xff7b1c,
      emissiveIntensity: 2.7,
      roughness: 0.32,
      metalness: 0.1,
      envMapIntensity: 0.8,
    });

    makePbr('pbr_emissive_crimson', null, {
      color: 0xff452c,
      emissive: 0xff1e10,
      emissiveIntensity: 3.4,
      roughness: 0.25,
      metalness: 0.1,
      envMapIntensity: 0.8,
    });

    makePbr('pbr_emissive_cyan', null, {
      color: 0x56f0ff,
      emissive: 0x1ed8ff,
      emissiveIntensity: 3.2,
      roughness: 0.22,
      metalness: 0.15,
      envMapIntensity: 1.0,
    });

    makePbr('pbr_emissive_emerald', null, {
      color: 0x38f58a,
      emissive: 0x1ae66e,
      emissiveIntensity: 3.0,
      roughness: 0.25,
      metalness: 0.1,
      envMapIntensity: 0.9,
    });

    makePbr('pbr_emissive_visor', null, {
      color: 0x62dcff,
      emissive: 0x1eaee0,
      emissiveIntensity: 2.3,
      roughness: 0.16,
      metalness: 0.45,
      envMapIntensity: 1.65,
    });

    this.materialsBuilt = true;
  }

  private resolveSharedMaterial(orig: THREE.Material): THREE.Material {
    const rawName = (orig.name || '').trim();
    const direct = this.sharedMaterials.get(rawName as PbrMaterialName);
    if (direct) {
      orig.dispose();
      return direct;
    }
    // Strip any accidental Blender numeric suffix (e.g., pbr_concrete.001)
    const baseName = rawName.replace(/\.\d+$/, '') as PbrMaterialName;
    const stripped = this.sharedMaterials.get(baseName);
    if (stripped) {
      orig.dispose();
      return stripped;
    }
    // Fallback: patch unknown MeshStandardMaterial with Height Fog so nothing looks un-fogged
    if (orig instanceof THREE.MeshStandardMaterial) {
      applyHeightFog(orig, this.worldUniforms);
    }
    return orig;
  }

  private remapModelMaterials(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (mesh.geometry) {
          ensureVertexColorAttribute(mesh.geometry);
        }
        if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
          mesh.frustumCulled = false;
        }
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => this.resolveSharedMaterial(m));
        } else if (mesh.material) {
          mesh.material = this.resolveSharedMaterial(mesh.material);
        }
      }
    });
  }

  getTemplate(key: ModelKey): THREE.Group {
    const src = this.models.get(key);
    if (!src) {
      throw new Error(`Model template not loaded: ${key}`);
    }
    return src;
  }

  cloneModel(
    key: ModelKey,
    opts?: boolean | { cloneMaterials?: boolean }
  ): THREE.Group {
    const src = this.models.get(key);
    if (!src) {
      throw new Error(`Model not loaded: ${key}`);
    }
    const cloneMaterials = typeof opts === 'boolean' ? opts : Boolean(opts?.cloneMaterials);
    const skinned = this.modelHasSkin.get(key) ?? false;
    const clone = (skinned ? cloneSkeleton(src) : src.clone(true)) as THREE.Group;

    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
          m.frustumCulled = false;
        }
        if (cloneMaterials) {
          if (Array.isArray(m.material)) {
            m.material = m.material.map((mat) => cloneAshMaterial(mat));
          } else if (m.material) {
            m.material = cloneAshMaterial(m.material);
          }
        }
      }
    });

    return clone;
  }

  getSharedMaterial(name: PbrMaterialName | string): THREE.MeshStandardMaterial {
    const clean = name.replace(/\.\d+$/, '') as PbrMaterialName;
    const mat = this.sharedMaterials.get(clean);
    if (!mat) {
      throw new Error(`Shared PBR material not found: ${name}`);
    }
    return mat;
  }

  getTexture(key: TextureKey): THREE.Texture {
    if (key === 'road_markings') {
      if (!this.roadMarkingsTex) {
        throw new Error('Texture not loaded: road_markings');
      }
      return this.roadMarkingsTex;
    }
    const set = this.textures.get(key);
    if (!set) {
      throw new Error(`Texture set not loaded: ${key}`);
    }
    return set.albedo;
  }

  getRoadMarkingsTexture(): THREE.Texture {
    if (!this.roadMarkingsTex) {
      throw new Error('Texture not loaded: road_markings');
    }
    return this.roadMarkingsTex;
  }

  getTextureSet(key: TextureSetKey): PbrTexSet {
    const t = this.textures.get(key);
    if (!t) throw new Error(`Texture set not loaded: ${key}`);
    return t;
  }

  /**
   * Creates a tiled PBR material backed by shared GPU texture data (cloning texture wrappers only if custom repeat != 1).
   * Cloned textures are tagged `userData.__ownedClone = true`; call `disposeMaterialAndOwnedTextures(mat)` on teardown.
   */
  createTiledMaterial(
    key: TextureSetKey,
    repeatX: number,
    repeatY: number,
    opts?: {
      color?: number;
      metalness?: number;
      roughness?: number;
      normalScale?: number;
      vertexColors?: boolean;
      wetPuddle?: WetPuddleOptions | boolean;
    }
  ): THREE.MeshStandardMaterial {
    const base = this.getTextureSet(key);
    const needsCustomRepeat = Math.abs(repeatX - 1) > 1e-4 || Math.abs(repeatY - 1) > 1e-4;
    const wrapTex = (t: THREE.Texture) => {
      if (!needsCustomRepeat) return t;
      const c = t.clone();
      c.repeat.set(repeatX, repeatY);
      c.userData = { ...c.userData, __ownedClone: true };
      c.needsUpdate = true;
      return c;
    };
    const ns = opts?.normalScale ?? 1.0;
    const mat = new THREE.MeshStandardMaterial({
      color: opts?.color ?? 0xffffff,
      map: wrapTex(base.albedo),
      normalMap: wrapTex(base.normal),
      normalScale: new THREE.Vector2(ns, ns),
      roughnessMap: wrapTex(base.roughness),
      roughness: opts?.roughness ?? 0.95,
      metalness: opts?.metalness ?? 0.06,
      envMapIntensity: key === 'asphalt' || key === 'sidewalk_paver' ? 1.5 : 1.0,
      vertexColors: opts?.vertexColors ?? false,
    });

    if (opts?.wetPuddle) {
      applyWetPuddleShader(
        mat,
        this.worldUniforms,
        typeof opts.wetPuddle === 'object' ? opts.wetPuddle : undefined
      );
    } else {
      applyHeightFog(mat, this.worldUniforms);
    }

    return mat;
  }
}

const TEX_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
] as const;

/**
 * Disposes a per-map/per-entity material along with any cloned textures tagged `__ownedClone = true`
 * while leaving AssetLoader's shared GPU textures intact.
 */
export function disposeMaterialAndOwnedTextures(mat: THREE.Material): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (let i = 0; i < TEX_SLOTS.length; i++) {
    const tex = rec[TEX_SLOTS[i]];
    if (tex instanceof THREE.Texture && tex.userData?.__ownedClone) {
      tex.dispose();
    }
  }
  mat.dispose();
}

export const assetLoader = new AssetLoader();

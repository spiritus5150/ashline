import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type ModelKey =
  | 'tripod_harvester_body'
  | 'tripod_leg_segment'
  | 'tripod_stalker_body'
  | 'survivor_character'
  | 'weapon_carbine'
  | 'weapon_rail'
  | 'ruined_car'
  | 'concrete_barricade'
  | 'ruined_building'
  | 'extraction_hatch'
  | 'loot_crate'
  | 'alien_spire';

export type TextureSetKey = 'asphalt' | 'concrete' | 'carapace' | 'rusted_metal' | 'ash_earth';

export interface PbrTexSet {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
}

class AssetLoader {
  private gltfLoader = new GLTFLoader();
  private texLoader = new THREE.TextureLoader();
  private models = new Map<ModelKey, THREE.Group>();
  private textures = new Map<TextureSetKey, PbrTexSet>();
  private loaded = false;
  private loadingPromise: Promise<void> | null = null;

  async preloadAll(
    maxAnisotropy: number,
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    if (this.loaded) {
      onProgress?.(100, 'Ready');
      return;
    }
    if (this.loadingPromise) return this.loadingPromise;

    const modelKeys: ModelKey[] = [
      'tripod_harvester_body',
      'tripod_leg_segment',
      'tripod_stalker_body',
      'survivor_character',
      'weapon_carbine',
      'weapon_rail',
      'ruined_car',
      'concrete_barricade',
      'ruined_building',
      'extraction_hatch',
      'loot_crate',
      'alien_spire',
    ];
    const texKeys: TextureSetKey[] = ['asphalt', 'concrete', 'carapace', 'rusted_metal', 'ash_earth'];

    const total = modelKeys.length + texKeys.length;
    let done = 0;
    const step = (label: string) => {
      done += 1;
      onProgress?.(Math.min(99, Math.round((done / total) * 100)), label);
    };

    this.loadingPromise = (async () => {
      const aniso = Math.min(8, Math.max(1, maxAnisotropy));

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
            reject
          );
        });

      const loadGlb = (key: ModelKey): Promise<void> =>
        new Promise((resolve, reject) => {
          this.gltfLoader.load(
            `./assets/models/${key}.glb`,
            (gltf: GLTF) => {
              const root = gltf.scene;
              root.traverse((obj) => {
                if ((obj as THREE.Mesh).isMesh) {
                  const mesh = obj as THREE.Mesh;
                  mesh.castShadow = true;
                  mesh.receiveShadow = true;
                }
              });
              this.models.set(key, root);
              step(`3D Mesh: ${key}`);
              resolve();
            },
            undefined,
            (err) => {
              console.error(`Failed to load model ${key}:`, err);
              reject(err);
            }
          );
        });

      const texTasks = texKeys.map(async (tk) => {
        const [albedo, normal, roughness] = await Promise.all([
          loadTex(`./assets/textures/${tk}_albedo.jpg`, true),
          loadTex(`./assets/textures/${tk}_normal.png`, false),
          loadTex(`./assets/textures/${tk}_roughness.png`, false),
        ]);
        this.textures.set(tk, { albedo, normal, roughness });
        step(`PBR Surface: ${tk}`);
      });

      await Promise.all([...texTasks, ...modelKeys.map(loadGlb)]);
      this.loaded = true;
      onProgress?.(100, 'Surface Telemetry Locked');
    })();

    return this.loadingPromise;
  }

  cloneModel(key: ModelKey, cloneMaterials = false): THREE.Group {
    const src = this.models.get(key);
    if (!src) {
      throw new Error(`Model not loaded: ${key}`);
    }
    const clone = src.clone(true);
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        if (cloneMaterials) {
          if (Array.isArray(m.material)) {
            m.material = m.material.map((mat) => mat.clone());
          } else if (m.material) {
            m.material = m.material.clone();
          }
        }
      }
    });
    return clone;
  }

  getTextureSet(key: TextureSetKey): PbrTexSet {
    const t = this.textures.get(key);
    if (!t) throw new Error(`Texture set not loaded: ${key}`);
    return t;
  }

  createTiledMaterial(
    key: TextureSetKey,
    repeatX: number,
    repeatY: number,
    opts?: { color?: number; metalness?: number; roughness?: number; normalScale?: number }
  ): THREE.MeshStandardMaterial {
    const base = this.getTextureSet(key);
    const cloneTex = (t: THREE.Texture) => {
      const c = t.clone();
      c.repeat.set(repeatX, repeatY);
      c.needsUpdate = true;
      return c;
    };
    return new THREE.MeshStandardMaterial({
      color: opts?.color ?? 0xffffff,
      map: cloneTex(base.albedo),
      normalMap: cloneTex(base.normal),
      normalScale: new THREE.Vector2(opts?.normalScale ?? 1.0, opts?.normalScale ?? 1.0),
      roughnessMap: cloneTex(base.roughness),
      roughness: opts?.roughness ?? 1.0,
      metalness: opts?.metalness ?? 0.08,
      envMapIntensity: key === 'asphalt' ? 1.45 : 0.9,
    });
  }
}

export const assetLoader = new AssetLoader();

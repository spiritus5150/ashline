import * as THREE from 'three';
import { assetLoader } from '../core/AssetLoader';
import { ChapterDef, ItemStack } from '../types/game';
import { WeatherFX } from './WeatherFX';

export interface WorldCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  isLowCover: boolean;
}

export interface LootContainer {
  id: string;
  name: string;
  pos: THREE.Vector3;
  items: ItemStack[];
  opened: boolean;
  isObjective: boolean;
  logId?: string;
  mesh: THREE.Group;
  ledMat?: THREE.MeshStandardMaterial;
}

export interface ExtractPoint {
  id: string;
  name: string;
  pos: THREE.Vector3;
  mesh: THREE.Group;
  valveMesh: THREE.Object3D | null;
  beaconLight?: THREE.PointLight;
  active: boolean;
  timer: number;
}

export interface BuiltMap {
  root: THREE.Group;
  size: number;
  colliders: WorldCollider[];
  containers: LootContainer[];
  extracts: ExtractPoint[];
  spawnPlayer: THREE.Vector3;
  harvesterRoutes: THREE.Vector3[][];
  stalkerSpawns: THREE.Vector3[];
  runnerSpawns: THREE.Vector3[];
  choirSpawns: THREE.Vector3[];
}

function makeRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export class MapBuilder {
  static build(chapter: ChapterDef, fx: WeatherFX): BuiltMap {
    const root = new THREE.Group();
    const size = chapter.mapSize;
    const half = size * 0.5;
    const colliders: WorldCollider[] = [];
    const containers: LootContainer[] = [];
    const extracts: ExtractPoint[] = [];

    const seedMap: Record<ChapterDef['id'], number> = {
      prologue: 101,
      ch1: 202,
      ch2: 303,
      ch3: 404,
      ch4: 505,
    };
    const rng = makeRng(seedMap[chapter.id]);

    // Ground plane with photorealistic tiled PBR material
    const groundTexKey = chapter.theme === 'cradle' || chapter.theme === 'cathedral' ? 'ash_earth' : 'asphalt';
    const groundMat = assetLoader.createTiledMaterial(groundTexKey, size / 7, size / 7, {
      color: chapter.theme === 'cradle' ? 0x8d827e : 0xb5bec6,
      metalness: groundTexKey === 'asphalt' ? 0.14 : 0.05,
      normalScale: 1.3,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size + 40, size + 40), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    root.add(ground);

    const addBoxCollider = (cx: number, cz: number, w: number, d: number, height: number, isLowCover: boolean) => {
      colliders.push({
        minX: cx - w * 0.5,
        maxX: cx + w * 0.5,
        minZ: cz - d * 0.5,
        maxZ: cz + d * 0.5,
        height,
        isLowCover,
      });
    };

    const placeBuilding = (x: number, z: number, rotY = 0, scaleY = 1.0) => {
      const b = assetLoader.cloneModel('ruined_building');
      b.position.set(x, 0, z);
      b.rotation.y = rotY;
      b.scale.set(1, scaleY, 1);
      root.add(b);
      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      addBoxCollider(x, z, swap ? 10.2 : 12.2, swap ? 12.2 : 10.2, 18 * scaleY, false);
    };

    let fireLightCount = 0;
    let spireLightCount = 0;

    const placeCar = (x: number, z: number, rotY = 0, burning = false) => {
      const c = assetLoader.cloneModel('ruined_car');
      c.position.set(x, 0, z);
      c.rotation.y = rotY;
      root.add(c);
      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      addBoxCollider(x, z, swap ? 4.3 : 1.95, swap ? 1.95 : 4.3, 1.38, true);

      if (burning) {
        const emberGlow = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 6, 4),
          new THREE.MeshBasicMaterial({ color: 0xff6218 })
        );
        emberGlow.position.set(x, 1.0, z);
        root.add(emberGlow);
        if (fireLightCount < 2) {
          fireLightCount += 1;
          const fire = new THREE.PointLight(0xff5e1c, 6.2, 22);
          fire.position.set(x, 1.4, z);
          root.add(fire);
          fx.registerFireLight(fire, 6.2);
        }
      }
    };

    const placeBarricade = (x: number, z: number, rotY = 0) => {
      const b = assetLoader.cloneModel('concrete_barricade');
      b.position.set(x, 0, z);
      b.rotation.y = rotY;
      root.add(b);
      const swap = Math.abs(Math.sin(rotY)) > 0.7;
      addBoxCollider(x, z, swap ? 0.9 : 3.2, swap ? 3.2 : 0.9, 1.25, true);
    };

    const placeSpire = (x: number, z: number, scale = 1.0) => {
      const sp = assetLoader.cloneModel('alien_spire');
      sp.position.set(x, 0, z);
      sp.scale.setScalar(scale);
      root.add(sp);
      if (spireLightCount < 1) {
        spireLightCount += 1;
        const l = new THREE.PointLight(0xff2b14, 11.0, 36);
        l.position.set(x, 6 * scale, z);
        root.add(l);
        fx.registerFireLight(l, 11.0);
      }
      addBoxCollider(x, z, 5.2 * scale, 5.2 * scale, 20 * scale, false);
    };

    const placeCrate = (id: string, name: string, x: number, z: number, items: ItemStack[], isObjective = false, logId?: string) => {
      const cr = assetLoader.cloneModel('loot_crate', true);
      cr.position.set(x, 0, z);
      cr.rotation.y = rng() * Math.PI * 2;
      root.add(cr);

      let ledMat: THREE.MeshStandardMaterial | undefined;
      cr.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && obj.name.includes('Crate_LED')) {
          ledMat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
          if (isObjective) {
            ledMat.emissive.setHex(0x45e8ff);
            ledMat.color.setHex(0x45e8ff);
            ledMat.emissiveIntensity = 5.5;
          }
        }
      });

      containers.push({
        id,
        name,
        pos: new THREE.Vector3(x, 0, z),
        items,
        opened: false,
        isObjective,
        logId,
        mesh: cr,
        ledMat,
      });
    };

    const placeExtract = (id: string, name: string, x: number, z: number) => {
      const ex = assetLoader.cloneModel('extraction_hatch');
      ex.position.set(x, 0, z);
      root.add(ex);
      const valveMesh = ex.getObjectByName('Valve_Wheel') ?? null;
      let beaconLight: THREE.PointLight | undefined;
      if (extracts.length === 0) {
        beaconLight = new THREE.PointLight(0x30f282, 5.2, 20);
        beaconLight.position.set(x + 1.5, 2.7, z - 1.1);
        root.add(beaconLight);
      }
      extracts.push({
        id,
        name,
        pos: new THREE.Vector3(x, 0, z),
        mesh: ex,
        valveMesh,
        beaconLight,
        active: false,
        timer: chapter.extractDelaySec,
      });
    };

    // Perimeter Quarantine Blast Walls (4 sleek tiled concrete walls instead of 50+ draw calls)
    const wallMat = assetLoader.createTiledMaterial('concrete', size / 6, 1, { color: 0x868c92, normalScale: 1.0 });
    const hGeo = new THREE.BoxGeometry(size, 3.6, 1.4);
    const vGeo = new THREE.BoxGeometry(1.4, 3.6, size);
    const wallDefs: [THREE.BoxGeometry, number, number][] = [
      [hGeo, 0, -half + 0.8],
      [hGeo, 0, half - 0.8],
      [vGeo, -half + 0.8, 0],
      [vGeo, half - 0.8, 0],
    ];
    for (const [wg, wx, wz] of wallDefs) {
      const wm = new THREE.Mesh(wg, wallMat);
      wm.position.set(wx, 1.8, wz);
      wm.receiveShadow = true;
      root.add(wm);
    }

    const randomNonQuestLoot = (): ItemStack[] => {
      const pool = ['scrap_alloy', 'water_filter', 'ammo_tin', 'suture_kit', 'armor_plate'];
      const picks: ItemStack[] = [];
      const count = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < count; i++) {
        const id = pool[Math.floor(rng() * (chapter.id === 'prologue' ? 3 : pool.length))];
        picks.push({ itemId: id, qty: 1 });
      }
      if (chapter.id !== 'prologue' && rng() < 0.25) {
        picks.push({ itemId: 'harmonic_core', qty: 1 });
      }
      return picks;
    };

    let spawnPlayer = new THREE.Vector3(0, 0, half - 14);
    const harvesterRoutes: THREE.Vector3[][] = [];
    const stalkerSpawns: THREE.Vector3[] = [];
    const runnerSpawns: THREE.Vector3[] = [];
    const choirSpawns: THREE.Vector3[] = [];

    // =========================================================================
    // THEME-SPECIFIC HAND-TUNED LEVEL ARCHITECTURES
    // =========================================================================
    if (chapter.theme === 'overpass') {
      spawnPlayer = new THREE.Vector3(0, 0, 52);

      // Collapsed viaduct framing walls & vehicles creating stealth highway lanes
      placeBuilding(-26, 20, 0, 0.9);
      placeBuilding(26, 16, Math.PI, 1.0);
      placeBuilding(-28, -22, 0, 1.1);
      placeBuilding(28, -24, Math.PI, 0.85);

      placeCar(-6, 36, 0.22, true);
      placeCar(7, 26, -0.35, false);
      placeCar(-8, 12, 0.15, false);
      placeCar(9, 2, 0.4, true);
      placeCar(-7, -14, -0.25, false);
      placeCar(6, -28, 0.3, true);

      placeBarricade(0, 40, 0);
      placeBarricade(-12, 22, 0.2);
      placeBarricade(12, 10, -0.2);
      placeBarricade(-10, -4, 0.1);
      placeBarricade(11, -18, -0.3);

      // Vanguard Black-Box objective crate + training supply caches
      placeCrate('obj_bb', 'Vanguard Two Fallen Pack', -5, 16, [
        { itemId: 'blackbox_01', qty: 1 },
        { itemId: 'scrap_alloy', qty: 2 },
        { itemId: 'ammo_tin', qty: 1 },
      ], true, 'log_02');
      placeCrate('tut_c1', 'Overpass Emergency Case', 10, 34, [
        { itemId: 'suture_kit', qty: 1 },
        { itemId: 'water_filter', qty: 1 },
      ], false, 'log_01');
      placeCrate('tut_c2', 'Convoy Salvage Crate', 8, -14, randomNonQuestLoot(), false);

      placeExtract('ext_overpass', 'Metro Maintenance Hatch', 0, -48);

      // Harvester patrols horizontally across the highway vista
      harvesterRoutes.push([
        new THREE.Vector3(-14, 0, -6),
        new THREE.Vector3(24, 0, -6),
        new THREE.Vector3(22, 0, -26),
        new THREE.Vector3(-22, 0, -26),
      ]);
      runnerSpawns.push(new THREE.Vector3(-12, 0, -4), new THREE.Vector3(14, 0, -18));
    } else if (chapter.theme === 'avenue') {
      spawnPlayer = new THREE.Vector3(-48, 0, 68);

      // Urban canyon grid with flanking buildings & burnt vehicle avenues
      const bSpots = [
        [-42, 32, 0], [42, 32, Math.PI],
        [-44, -8, 0], [44, -8, Math.PI],
        [-40, -48, 0], [40, -48, Math.PI],
        [0, 12, Math.PI / 2], [0, -34, Math.PI / 2],
      ];
      for (const [bx, bz, br] of bSpots) {
        placeBuilding(bx, bz, br, 0.8 + rng() * 0.45);
      }

      for (let i = 0; i < 16; i++) {
        const cx = (rng() - 0.5) * 116;
        const cz = (rng() - 0.5) * 116;
        if (Math.hypot(cx - spawnPlayer.x, cz - spawnPlayer.z) < 15) continue;
        placeCar(cx, cz, rng() * Math.PI, i % 4 === 0);
      }
      for (let i = 0; i < 12; i++) {
        placeBarricade((rng() - 0.5) * 110, (rng() - 0.5) * 110, rng() * Math.PI);
      }

      placeCrate('relay_1', 'Municipal Scrubber Vault A', -22, -6, [
        { itemId: 'scrubber_relay', qty: 1 },
        { itemId: 'scrap_alloy', qty: 2 },
      ], true, 'log_03');
      placeCrate('relay_2', 'Municipal Scrubber Vault B', 26, -34, [
        { itemId: 'scrubber_relay', qty: 1 },
        { itemId: 'armor_plate', qty: 1 },
      ], true, 'log_04');

      for (let i = 0; i < 5; i++) {
        placeCrate(`av_c${i}`, 'Abandoned Storefront Cache', (rng() - 0.5) * 100, (rng() - 0.5) * 100, randomNonQuestLoot());
      }

      placeExtract('ext_av_1', 'North Subway Stairwell', 54, -66);
      placeExtract('ext_av_2', 'West Drain Conduit', -62, -46);

      harvesterRoutes.push([
        new THREE.Vector3(-24, 0, 26),
        new THREE.Vector3(24, 0, 26),
        new THREE.Vector3(26, 0, -54),
        new THREE.Vector3(-26, 0, -54),
      ]);
      stalkerSpawns.push(new THREE.Vector3(16, 0, 14), new THREE.Vector3(-18, 0, -32));
      runnerSpawns.push(
        new THREE.Vector3(-14, 0, 28),
        new THREE.Vector3(18, 0, 4),
        new THREE.Vector3(-20, 0, -24),
        new THREE.Vector3(28, 0, -48)
      );
    } else if (chapter.theme === 'depot') {
      spawnPlayer = new THREE.Vector3(0, 0, 78);
      const depotBlocks = [
        [-36, 42, 0], [36, 42, 0],
        [-52, 8, Math.PI / 2], [0, 8, 0], [52, 8, Math.PI / 2],
        [-34, -32, 0], [34, -32, 0],
        [-58, -62, 0], [58, -62, 0],
      ];
      for (const [bx, bz, br] of depotBlocks) {
        placeBuilding(bx, bz, br, 0.72 + rng() * 0.35);
      }
      for (let i = 0; i < 14; i++) {
        placeCar((rng() - 0.5) * 130, (rng() - 0.5) * 130, (i % 2) * (Math.PI / 2), i % 5 === 0);
      }
      for (let i = 0; i < 14; i++) {
        placeBarricade((rng() - 0.5) * 124, (rng() - 0.5) * 124, rng() * Math.PI);
      }

      placeCrate('choir_vault', 'Iron Choir Command Safe', 0, -44, [
        { itemId: 'choir_cipher', qty: 1 },
        { itemId: 'armor_plate', qty: 1 },
      ], true, 'log_05');
      for (let i = 0; i < 6; i++) {
        placeCrate(`dep_c${i}`, 'Freight Supply Crate', (rng() - 0.5) * 124, (rng() - 0.5) * 124, randomNonQuestLoot(), false, i === 0 ? 'log_06' : undefined);
      }

      placeExtract('ext_dep_1', 'East Rail Siding Hatch', 68, -68);
      placeExtract('ext_dep_2', 'West Freight Tunnel', -68, -54);

      harvesterRoutes.push([
        new THREE.Vector3(-22, 0, 26),
        new THREE.Vector3(24, 0, 26),
        new THREE.Vector3(24, 0, -24),
        new THREE.Vector3(-22, 0, -24),
      ]);
      stalkerSpawns.push(new THREE.Vector3(-24, 0, 18), new THREE.Vector3(24, 0, -10), new THREE.Vector3(0, 0, -56));
      runnerSpawns.push(new THREE.Vector3(-30, 0, 40), new THREE.Vector3(32, 0, 34), new THREE.Vector3(-28, 0, -16));
      choirSpawns.push(
        new THREE.Vector3(-12, 0, -34),
        new THREE.Vector3(12, 0, -34),
        new THREE.Vector3(-8, 0, -54),
        new THREE.Vector3(14, 0, -58)
      );
    } else if (chapter.theme === 'cathedral') {
      spawnPlayer = new THREE.Vector3(0, 0, 84);
      // Gothic ruins flanking twin Obsidian Spires
      for (const [bx, bz, br] of [
        [-48, 52, 0], [48, 52, 0],
        [-58, 4, Math.PI / 2], [58, 4, Math.PI / 2],
        [-48, -48, 0], [48, -48, 0],
      ]) {
        placeBuilding(bx, bz, br, 1.15);
      }

      placeSpire(-24, -4, 1.0);
      placeSpire(24, -10, 1.1);

      for (let i = 0; i < 16; i++) {
        placeBarricade((rng() - 0.5) * 116, (rng() - 0.5) * 116, rng() * Math.PI);
      }
      for (let i = 0; i < 8; i++) {
        placeCar((rng() - 0.5) * 110, (rng() - 0.5) * 110, rng() * Math.PI, i % 3 === 0);
      }

      placeCrate('core_1', 'West Spire Node', -20, -12, [
        { itemId: 'harmonic_core', qty: 1 },
        { itemId: 'stalker_lens', qty: 1 },
      ], true, 'log_07');
      placeCrate('core_2', 'East Spire Node', 20, -18, [
        { itemId: 'harmonic_core', qty: 1 },
        { itemId: 'suture_kit', qty: 1 },
      ], true, 'log_08');
      for (let i = 0; i < 5; i++) {
        placeCrate(`cat_c${i}`, 'Cathedral Crypt Cache', (rng() - 0.5) * 120, (rng() - 0.5) * 120, randomNonQuestLoot());
      }

      placeExtract('ext_cat_1', 'Crypt Descent Hatch', -62, -74);
      placeExtract('ext_cat_2', 'Bell-Tower Conduit', 62, -72);

      // TWO patrolling Harvester TriPods!
      harvesterRoutes.push([
        new THREE.Vector3(-42, 0, 32),
        new THREE.Vector3(0, 0, 16),
        new THREE.Vector3(-12, 0, -48),
        new THREE.Vector3(-46, 0, -28),
      ]);
      harvesterRoutes.push([
        new THREE.Vector3(42, 0, 28),
        new THREE.Vector3(14, 0, -44),
        new THREE.Vector3(48, 0, -34),
        new THREE.Vector3(10, 0, 18),
      ]);
      stalkerSpawns.push(new THREE.Vector3(-26, 0, 24), new THREE.Vector3(28, 0, 20), new THREE.Vector3(0, 0, -48));
      runnerSpawns.push(new THREE.Vector3(-34, 0, 42), new THREE.Vector3(34, 0, 44), new THREE.Vector3(0, 0, 28));
      choirSpawns.push(
        new THREE.Vector3(-18, 0, -2),
        new THREE.Vector3(18, 0, -4),
        new THREE.Vector3(-16, 0, -36),
        new THREE.Vector3(16, 0, -36),
        new THREE.Vector3(0, 0, -64)
      );
    } else {
      // CHAPTER 4 FINALE: THE CRADLE
      spawnPlayer = new THREE.Vector3(0, 0, 88);
      for (const [bx, bz, br] of [
        [-58, 44, 0.3], [58, 44, -0.3],
        [-64, -22, 1.4], [64, -22, -1.4],
      ]) {
        placeBuilding(bx, bz, br, 0.9);
      }
      // Three monumental spires framing Sovereign-01's breach crater
      placeSpire(0, -18, 1.25);
      placeSpire(-36, -8, 0.95);
      placeSpire(36, -8, 0.95);

      for (let i = 0; i < 18; i++) {
        placeBarricade((rng() - 0.5) * 130, (rng() - 0.5) * 130, rng() * Math.PI);
      }
      for (let i = 0; i < 10; i++) {
        placeCar((rng() - 0.5) * 130, (rng() - 0.5) * 130, rng() * Math.PI, i % 2 === 0);
      }

      placeCrate('damp_node', 'Breach Dampener Telemetry Case', 0, -32, [
        { itemId: 'dampener_unit', qty: 1 },
        { itemId: 'harmonic_core', qty: 1 },
      ], true, 'log_09');
      for (let i = 0; i < 5; i++) {
        placeCrate(`cr_c${i}`, 'Vanguard Heavy Munitions', (rng() - 0.5) * 132, (rng() - 0.5) * 132, [
          { itemId: 'ammo_tin', qty: 1 },
          { itemId: 'armor_plate', qty: 1 },
          { itemId: 'scrap_alloy', qty: 1 },
        ], false, i === 0 ? 'log_10' : undefined);
      }

      placeExtract('ext_cradle', 'Deep Bore Extraction Shaft', 0, -86);

      // Apex Boss Sovereign-01 circles the Cradle crater!
      harvesterRoutes.push([
        new THREE.Vector3(-28, 0, 14),
        new THREE.Vector3(28, 0, 14),
        new THREE.Vector3(32, 0, -44),
        new THREE.Vector3(-32, 0, -44),
      ]);
      stalkerSpawns.push(
        new THREE.Vector3(-28, 0, 26),
        new THREE.Vector3(28, 0, 26),
        new THREE.Vector3(-34, 0, -34),
        new THREE.Vector3(34, 0, -34)
      );
      runnerSpawns.push(new THREE.Vector3(-42, 0, 52), new THREE.Vector3(42, 0, 52));
      choirSpawns.push(
        new THREE.Vector3(-20, 0, -12),
        new THREE.Vector3(20, 0, -12),
        new THREE.Vector3(-18, 0, -52),
        new THREE.Vector3(18, 0, -52),
        new THREE.Vector3(0, 0, -68)
      );
    }

    return {
      root,
      size,
      colliders,
      containers,
      extracts,
      spawnPlayer,
      harvesterRoutes,
      stalkerSpawns,
      runnerSpawns,
      choirSpawns,
    };
  }
}

/**
 * Photo presets with the delivered models standing still, for checking size
 * and colours in our own sky, lights and fog:
 * - `show:boat`  the boat off Norfolk Island, sails up;
 * - `show:cars`  the 4x4 and the ute side by side on NZ South Island (Christchurch);
 * - `show:moped` the moped with its rider on Tarawa (Bairiki).
 * Each has a 1.75 m grey capsule as a size reference.
 */
import * as THREE from 'three';
import type { Game } from '../core/Game';
import { OpenWorld } from '../world/OpenWorld';
import { loadPackageBoat, packageRotation, restOnGround, spawnVehicle } from '../vehicles/packageModels';
import type { ShotPreset } from './photoMode';

function reference(x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 1.25, 4, 12), new THREE.MeshLambertMaterial({ color: 0x9a9a9a }));
  m.position.set(x, y + 0.875, z);
  m.castShadow = true;
  return m;
}

/** World point at distance d from (x, z) along heading h (0 = north, clockwise). */
const along = (x: number, z: number, h: number, d: number): { x: number; z: number } => ({ x: x + Math.sin(h) * d, z: z - Math.cos(h) * d });

export async function showcasePreset(game: Game, name: string): Promise<ShotPreset | null> {
  const w = game.world;
  if (!(w instanceof OpenWorld)) return null;
  const which = name.slice('show:'.length);
  const placeId = { boat: 'norfolk', cars: 'nz', moped: 'tarawa' }[which];
  if (!placeId) throw new Error(`Unknown showcase "${name}" (show:boat, show:cars, show:moped)`);
  const p = w.place(placeId)!;
  const ground = (x: number, z: number): number => w.groundAt(x, z) ?? 0;

  if (which === 'boat') {
    const s = w.spawnNear(placeId)!;
    const boat = await loadPackageBoat();
    boat.object.position.set(s.x, 0, s.z);
    boat.object.rotation.y = packageRotation(s.heading);
    game.scene.add(boat.object, boat.wake);
    game.boat.model.root.visible = false;
    game.boat.wake.mesh.visible = false;
    const sea = (x: number, z: number): number => game.ocean.heightAt(x, z);
    game.onFrame.push((dt, cam) => {
      boat.animate(dt, { speed: 0, steer: 0, sails: 1, wind: { angle: 1.2, strength: 1 }, height: sea, ride: true });
      boat.updateDetail(cam);
    });
    // Camera off the bow quarter, island behind the boat.
    const cam = along(s.x, s.z, s.heading + 2.4, 22);
    return {
      name,
      description: 'Boat v2 standing still off Norfolk Island',
      boat: { x: s.x, z: s.z, headingDeg: (s.heading * 180) / Math.PI, sail: 0 },
      simulate: 1,
      camera: { kind: 'fixed', position: { x: cam.x, y: 4.5, z: cam.z }, target: { x: s.x, y: 2.8, z: s.z }, fov: 50 },
      hud: false,
    };
  }

  const stopName = which === 'cars' ? 'Christchurch' : 'Bairiki';
  const stop = p.stops.find((st) => st.name.includes(stopName)) ?? p.stops[0]!;
  const sx = p.x + stop.x, sz = p.y + stop.y;
  // Face the middle of the place, so the land is behind the camera's subject.
  const heading = Math.atan2(p.x - sx, -(p.y - sz));
  const right = heading + Math.PI / 2;
  const items: Array<{ id: 'jeep' | 'ute' | 'moped'; at: { x: number; z: number } }> =
    which === 'cars' ? [{ id: 'jeep', at: { x: sx, z: sz } }, { id: 'ute', at: along(sx, sz, right, 3.6) }] : [{ id: 'moped', at: { x: sx, z: sz } }];
  for (const it of items) {
    const v = await spawnVehicle(it.id);
    restOnGround(v, it.at.x, it.at.z, heading, ground);
    game.scene.add(v.object);
    game.onFrame.push((dt, cam) => {
      v.animate(dt, { speed: 0, steer: 0 });
      v.updateDetail(cam);
    });
  }
  const r = which === 'cars' ? along(sx, sz, right + Math.PI, 3.4) : along(sx, sz, right, 1.3);
  game.scene.add(reference(r.x, ground(r.x, r.z), r.z));

  const mid = which === 'cars' ? along(sx, sz, right, 1.2) : { x: sx, z: sz };
  const dist = which === 'cars' ? 11 : 4.5;
  const cam = along(mid.x, mid.z, heading - 0.7, dist);
  const gy = ground(mid.x, mid.z);
  return {
    name,
    description: which === 'cars' ? '4x4 and ute standing still on South Island' : 'Moped with rider standing still on Tarawa',
    boat: { x: game.boat.state.x, z: game.boat.state.z, headingDeg: (game.boat.state.heading * 180) / Math.PI, sail: 0 },
    simulate: 1,
    camera: { kind: 'fixed', position: { x: cam.x, y: Math.max(ground(cam.x, cam.z), gy) + (which === 'cars' ? 2.4 : 1.5), z: cam.z }, target: { x: mid.x, y: gy + (which === 'cars' ? 1.1 : 0.7), z: mid.z }, fov: 50 },
    hud: false,
  };
}

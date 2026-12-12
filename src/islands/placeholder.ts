/**
 * Placeholder for places whose scene has not been built yet: a small sand cay
 * with palms and a buoy in the place's stamp colour, so the route can be
 * sailed end to end from Phase 1.
 */
import * as THREE from 'three';
import { seededRandom } from '../core/math';
import { Batch } from '../kit/batch';
import { landMesh } from '../kit/land';
import { addPalm, buoy } from '../kit/props';
import { circleCollider } from '../world/colliders';
import type { IslandBuilder } from './types';
import { disposeObject } from './dispose';

export const buildPlaceholder: IslandBuilder = ({ place, originX, originZ, heightAt }) => {
  const group = new THREE.Group();
  group.name = `island:${place.id}:placeholder`;
  group.position.set(originX, 0, originZ);

  const rng = seededRandom(hash(place.id));
  const radius = 16;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const r = radius * (0.8 + rng() * 0.35);
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  group.add(landMesh(pts, { height: 0.9, top: 'sand', side: 'sand' }));

  const batch = new Batch();
  for (let i = 0; i < 5; i++) {
    const a = rng() * Math.PI * 2;
    const r = rng() * radius * 0.5;
    addPalm(batch, Math.cos(a) * r, 0.9, Math.sin(a) * r, rng, 0.9 + rng() * 0.3);
  }
  group.add(batch.build(`palms:${place.id}`));

  // Buoy marks the approach on the downwind (western) side.
  const marker = buoy(parseInt(place.stamp.color.slice(1), 16));
  marker.position.set(-radius - 14, 0, 0);
  group.add(marker);

  return {
    group,
    colliders: [circleCollider(originX, originZ, radius * 1.05), circleCollider(originX - radius - 14, originZ, 1.4)],
    shallows: [{ x: originX, z: originZ, radius: radius * 2.6 }],
    sheltered: [],
    spawn: { x: originX - radius - 30, z: originZ, heading: -Math.PI / 2 },
    update(_dt, time) {
      const wx = originX + marker.position.x;
      marker.position.y = heightAt(wx, originZ) * 0.9;
      marker.rotation.z = Math.sin(time * 1.3) * 0.06;
    },
    dispose: () => disposeObject(group),
  };
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

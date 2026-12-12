/**
 * Placeholder island for places whose scene isn't built yet: a small radial
 * island (beach, grassy rise, rocks, palms) inside a fringing reef, with a
 * buoy in the place's stamp colour marking the approach. Deterministic per id.
 */
import * as THREE from 'three';
import { seededRandom } from '../core/math';
import { Batch } from '../kit/batch';
import { addPalm, addRock, buoyGeometry } from '../kit/props';
import { buildTerrain, radialHeight, radialRadius, type RadialProfile } from '../kit/terrain';
import { stylisedMaterial } from '../style/materials';
import { PALETTE, type Token } from '../style/palette';
import { polygonCollider, circleCollider } from '../world/colliders';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { disposeObject } from './dispose';
import type { IslandBuilder } from './types';

/** Nearest palette token to a stamp colour, so markers stay on-palette. */
function nearestToken(hex: string): Token {
  const c = parseInt(hex.slice(1), 16);
  const rgb = (v: number): [number, number, number] => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  const [r, g, b] = rgb(c);
  let best: Token = 'roofRed';
  let bestD = Infinity;
  for (const [t, v] of Object.entries(PALETTE) as Array<[Token, number]>) {
    if (t.startsWith('sky') || t === 'sun' || t === 'shadowTint' || t === 'foam') continue;
    const [r2, g2, b2] = rgb(v);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

export const buildPlaceholder: IslandBuilder = ({ place, originX, originZ, heightAt }) => {
  const seed = hash(place.id);
  const rng = seededRandom(seed);
  const root = new THREE.Group();
  root.name = `island:${place.id}:placeholder`;
  root.position.set(originX, 0, originZ);

  const profile: RadialProfile = { radius: 24, peak: 4.5, beach: 7, wobble: 0.35, reefOffset: 20, reefDepth: 0.35, seed: seed % 97 };
  const height = radialHeight(profile);
  const extent = profile.radius * 1.4 + profile.reefOffset + 14;
  root.add(buildTerrain({ minX: -extent, maxX: extent, minZ: -extent, maxZ: extent, step: 2.2, height, cullBelow: -8, seed: seed % 13 }));

  const b = new Batch();
  // Palms along the beach crest, leaning out to sea; a few inland.
  for (let i = 0; i < 12; i++) {
    const a = rng() * Math.PI * 2;
    const r = radialRadius(profile, a) - (i < 8 ? 5 + rng() * 3 : 9 + rng() * 8);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    addPalm(b, x, height(x, z) - 0.1, z, rng, 0.85 + rng() * 0.35);
  }
  for (let i = 0; i < 6; i++) {
    const a = rng() * Math.PI * 2;
    const r = radialRadius(profile, a) * (0.5 + rng() * 0.55);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    addRock(b, x, height(x, z), z, 0.8 + rng() * 1.8, rng);
  }
  root.add(b.build(`placeholder:${place.id}`));

  // Buoy on the downwind (western) approach, bobbing on the swell.
  const buoyX = -(radialRadius(profile, Math.PI) + profile.reefOffset + 14);
  const marker = new THREE.Mesh(mergeGeometries(buoyGeometry(nearestToken(place.stamp.color)))!, stylisedMaterial);
  marker.scale.setScalar(0.4); // 40% of the Phase 1.5 buoy
  marker.castShadow = true;
  marker.position.set(buoyX, 0, 0);
  root.add(marker);

  const coast: Array<[number, number]> = [];
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const r = radialRadius(profile, a) - 0.5;
    coast.push([originX + Math.cos(a) * r, originZ + Math.sin(a) * r]);
  }

  return {
    group: root,
    colliders: [polygonCollider(coast), circleCollider(originX + buoyX, originZ, 0.6)],
    sheltered: [{ x: originX, z: originZ, radius: extent * 0.9 }],
    spawn: { x: originX + buoyX - 20, z: originZ, heading: Math.PI / 2 },
    update(_dt, time) {
      marker.position.y = heightAt(originX + buoyX, originZ) * 0.9 - 0.2;
      marker.rotation.z = Math.sin(time * 1.3) * 0.06;
      marker.rotation.x = Math.sin(time * 1.1 + 1) * 0.05;
    },
    dispose: () => disposeObject(root),
  };
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

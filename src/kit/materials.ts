/**
 * Shared flat-shaded materials. Reusing one material per colour keeps draw-call
 * state changes and GPU memory low across every island.
 */
import * as THREE from 'three';
import { PALETTE, type PaletteKey } from './palette';

const cache = new Map<string, THREE.MeshLambertMaterial>();

export function flatMaterial(color: PaletteKey | number, opts: { doubleSide?: boolean } = {}): THREE.MeshLambertMaterial {
  const hex = typeof color === 'number' ? color : PALETTE[color];
  const key = `${hex}:${opts.doubleSide ? 'd' : 's'}`;
  let m = cache.get(key);
  if (!m) {
    m = new THREE.MeshLambertMaterial({
      color: hex,
      flatShading: true,
      side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    });
    m.name = `flat:${typeof color === 'number' ? hex.toString(16) : color}`;
    cache.set(key, m);
  }
  return m;
}

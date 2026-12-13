/**
 * Sydney Opera House (Jørn Utzon, opened 1973).
 *
 * The model is authored in Blender by script (tools/blender/opera_house.py,
 * `npm run models`) and shipped as public/models/au/opera-house.glb: shells
 * from Utzon's spherical solution with thickness and warm rims, glazed foyer
 * prows, podium, Monumental Steps and the Bennelong restaurant. Colours are
 * palette tokens baked into vertex colours, so it renders with the shared
 * stylised material like every other building.
 *
 * Local frame: x = east, −z = north (toward the harbour), y = up, origin at
 * the centre of the footprint at broadwalk level. Real size.
 */
import * as THREE from 'three';
import { loadLandmark } from './loader';

export const OPERA_HOUSE_URL = 'models/au/opera-house.glb';

export interface OperaHouseInfo {
  /** Highest point above the broadwalk (metres). */
  height: number;
  /** Footprint half-extents (x, z), including the steps. */
  halfX: number;
  halfZ: number;
}

export const OPERA_HOUSE_INFO: OperaHouseInfo = { height: 64, halfX: 70, halfZ: 90 };

/** An empty group returned at once; the model is added when it has loaded. */
export function buildOperaHouse(onReady?: (triangles: number) => void): { group: THREE.Group; info: OperaHouseInfo } {
  const group = new THREE.Group();
  group.name = 'opera-house';
  void loadLandmark(OPERA_HOUSE_URL).then(({ object, triangles }) => {
    group.add(object);
    onReady?.(triangles);
  });
  return { group, info: OPERA_HOUSE_INFO };
}

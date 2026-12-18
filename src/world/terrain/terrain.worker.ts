/**
 * Terrain worker: holds a PlaceTerrain per loaded place and builds tile
 * triangles on request, off the main thread. Messages are plain data; the
 * arrays come back as transferables.
 */
import type { PlaceFile, PlaceHeader } from '../data/format';
import { PlaceTerrain } from './PlaceTerrain';
import { buildRibbons, buildTile, type TileRequest } from './tileGeometry';

export type WorkerIn =
  | { type: 'place'; header: PlaceHeader; file: PlaceFile }
  | { type: 'drop'; id: string }
  | { type: 'tile'; id: string; key: string; req: TileRequest };

export type WorkerOut =
  | { type: 'ribbons'; id: string; positions: Float32Array; normals: Float32Array; colors: Float32Array }
  | {
  type: 'tile';
  id: string;
  key: string;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  minH: number;
  maxH: number;
  ms: number;
};

const places = new Map<string, PlaceTerrain>();

self.onmessage = (e: MessageEvent<WorkerIn>): void => {
  const m = e.data;
  if (m.type === 'place') {
    const t = new PlaceTerrain(m.header, m.file);
    places.set(m.header.id, t);
    const r = buildRibbons(t);
    const out: WorkerOut = { type: 'ribbons', id: m.header.id, ...r };
    (self as unknown as Worker).postMessage(out, [r.positions.buffer, r.normals.buffer, r.colors.buffer]);
  }
  else if (m.type === 'drop') places.delete(m.id);
  else {
    const t = places.get(m.id);
    if (!t) return;
    const t0 = performance.now();
    const a = buildTile(t, m.req);
    const out: WorkerOut = { type: 'tile', id: m.id, key: m.key, ...a, ms: performance.now() - t0 };
    (self as unknown as Worker).postMessage(out, [a.positions.buffer, a.normals.buffer, a.colors.buffer]);
  }
};

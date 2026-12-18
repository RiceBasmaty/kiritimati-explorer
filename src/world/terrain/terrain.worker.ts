/**
 * Terrain worker: holds a PlaceTerrain per loaded place and builds tile
 * geometry on request, off the main thread. Messages are plain data; the
 * arrays come back as transferables.
 */
import type { PlaceFile, PlaceHeader } from '../data/format';
import { PlaceTerrain } from './PlaceTerrain';
import { buildTile, type TileArrays, tileBuffers, type TileRequest } from './tileGeometry';

export type WorkerIn =
  | { type: 'place'; header: PlaceHeader; file: PlaceFile }
  | { type: 'drop'; id: string }
  | { type: 'tile'; id: string; key: string; req: TileRequest };

export type WorkerOut = { type: 'tile'; id: string; key: string; ms: number } & TileArrays;

const places = new Map<string, PlaceTerrain>();

self.onmessage = (e: MessageEvent<WorkerIn>): void => {
  const m = e.data;
  if (m.type === 'place') places.set(m.header.id, new PlaceTerrain(m.header, m.file));
  else if (m.type === 'drop') places.delete(m.id);
  else {
    const t = places.get(m.id);
    if (!t) return;
    const t0 = performance.now();
    const a = buildTile(t, m.req);
    const out: WorkerOut = { type: 'tile', id: m.id, key: m.key, ms: performance.now() - t0, ...a };
    (self as unknown as Worker).postMessage(out, tileBuffers(a));
  }
};

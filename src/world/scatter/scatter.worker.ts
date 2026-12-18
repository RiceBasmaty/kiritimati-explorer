/**
 * Scatter worker: holds a PlaceTerrain per loaded place and scatters plants and rocks over
 * cells on request, off the main thread (and apart from the terrain worker, so tiles never
 * wait behind plants).
 */
import { paletteFor } from '../../palettes';
import type { PlaceFile, PlaceHeader } from '../data/format';
import { PlaceTerrain } from '../terrain/PlaceTerrain';
import { SCATTER, type ScatterLayer } from './rules';
import { scatterCell } from './scatterCell';

export type ScatterIn =
  | { type: 'place'; header: PlaceHeader; file: PlaceFile }
  | { type: 'drop'; id: string }
  | { type: 'cell'; id: string; key: string; layer: ScatterLayer; x0: number; y0: number };

export interface ScatterOut {
  type: 'cell';
  id: string;
  key: string;
  kinds: string[];
  data: Float32Array[];
  ms: number;
}

const places = new Map<string, PlaceTerrain>();

self.onmessage = (e: MessageEvent<ScatterIn>): void => {
  const m = e.data;
  if (m.type === 'place') places.set(m.header.id, new PlaceTerrain(m.header, m.file));
  else if (m.type === 'drop') places.delete(m.id);
  else {
    const t = places.get(m.id);
    if (!t) return;
    const t0 = performance.now();
    const pal = paletteFor(t.header);
    const c = scatterCell(t, pal, SCATTER[pal.name] ?? [], t.header.stops, m.layer, m.x0, m.y0);
    const out: ScatterOut = { type: 'cell', id: m.id, key: m.key, kinds: c.kinds, data: c.data, ms: performance.now() - t0 };
    (self as unknown as Worker).postMessage(out, c.data.map((d) => d.buffer));
  }
};

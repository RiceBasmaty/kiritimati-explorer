import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IslandData } from './worldData';

const dir = join(__dirname, '../../public/world');
const files = readdirSync(dir).filter((f) => f.endsWith('.bin'));

describe('baked island data', () => {
  it('exists for every place with geo config', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  for (const file of files) {
    const buf = readFileSync(join(dir, file));
    const data = IslandData.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

    it(`${file}: TS projection matches the Python pipeline`, () => {
      for (const [lon, lat, gx, gz] of data.header.fixtures) {
        const [x, z] = data.projection.toGame(lon, lat);
        expect(x).toBeCloseTo(gx, 3);
        expect(z).toBeCloseTo(gz, 3);
        const [lon2, lat2] = data.projection.toLonLat(x, z);
        expect(lon2).toBeCloseTo(lon, 6);
        expect(lat2).toBeCloseTo(lat, 6);
      }
    });

    it(`${file}: grids and rings decode`, () => {
      expect(data.coarse.w * data.coarse.h).toBeGreaterThan(1000);
      const rings = data.rings('coast');
      expect(rings.length).toBeGreaterThan(0);
      // A coast vertex sits near sea level in the height grid.
      const [x, z] = rings[0]![0]!;
      expect(Math.abs(data.height(x, z))).toBeLessThan(12);
    });
  }
});

import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { splitWorld } from './src/world/data/split.ts';
import { loadWorld, OVERRIDES_FILE, WORLD_FILE } from './src/world/data/loadWorld.ts';
import { validateWorld } from './src/world/data/validate.ts';

const WORLD_SOURCE = WORLD_FILE;

/** The split world: file name → JSON text. */
interface BuiltWorld {
  files: Map<string, string>;
  warnings: number;
}

const hash = (text: string, n = 10): string => createHash('sha256').update(text).digest('hex').slice(0, n);

/** Validate docs/world/world.json and split it into /world/index.json plus one content-hashed file per place. */
function buildWorld(log: (msg: string) => void): BuiltWorld {
  // world.json as delivered, with docs/world/world-overrides.json applied.
  const { world: raw, overrides, text } = loadWorld();
  const findings = validateWorld(raw, overrides.exceptions);
  const errors = findings.filter((f) => f.level === 'error');
  const warnings = findings.filter((f) => f.level === 'warning');
  for (const f of warnings) log(`[world] warning: ${f.where}: ${f.message}`);
  if (errors.length) throw new Error(`docs/world/world.json has ${errors.length} error(s):\n${errors.map((f) => `  ${f.where}: ${f.message}`).join('\n')}`);

  const { index, files } = splitWorld(raw, hash(text + JSON.stringify(overrides), 12), overrides);
  const out = new Map<string, string>();
  const places = index.places.map((h) => {
    const body = JSON.stringify(files.get(h.id));
    const file = `${h.id}.${hash(body)}.json`;
    out.set(file, body);
    return { ...h, file };
  });
  out.set('index.json', JSON.stringify({ ...index, places }));
  log(`[world] world.json v${raw.meta.version}: ${raw.places.length} places, ${warnings.length} warning(s)`);
  return { files: out, warnings: warnings.length };
}

function worldData(): Plugin {
  let world: BuiltWorld | null = null;
  const log = (msg: string): void => console.log(msg);
  return {
    name: 'world-data',
    buildStart() {
      if (process.env['VITEST']) return; // the tests validate world.json themselves
      world = buildWorld(log);
      this.addWatchFile(WORLD_SOURCE);
      this.addWatchFile(OVERRIDES_FILE);
    },
    configureServer(server) {
      server.watcher.add([WORLD_SOURCE, OVERRIDES_FILE]);
      server.watcher.on('change', (file) => {
        if (resolve(file) !== WORLD_SOURCE && resolve(file) !== OVERRIDES_FILE) return;
        try {
          world = buildWorld(log);
          server.ws.send({ type: 'full-reload' });
        } catch (e) {
          console.error(e instanceof Error ? e.message : e);
        }
      });
      server.middlewares.use('/world/', (req, res, next) => {
        world ??= buildWorld(log);
        const name = (req.url ?? '').split('?')[0]!.replace(/^\//, '');
        const body = world.files.get(name);
        if (body === undefined) return next();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(body);
      });
    },
    generateBundle() {
      if (!world) return;
      for (const [name, source] of world.files) this.emitFile({ type: 'asset', fileName: `world/${name}`, source });
    },
  };
}

export default defineConfig({
  plugins: [worldData()],
  // Delivered model packages, used as they are. Their types live in src/types/*-package.d.ts.
  resolve: {
    alias: {
      '@pkg/boat': resolve(import.meta.dirname, 'src/packages/boat-for-game/boat/boat.js'),
      '@pkg/vehicles': resolve(import.meta.dirname, 'src/packages/vehicles-for-game/vehicles/vehicles.js'),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    // Keep three.js in its own long-cached chunk; game code changes far more often.
    rollupOptions: {
      output: {
        manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : undefined),
      },
    },
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tools/**/*.test.ts'],
  },
});

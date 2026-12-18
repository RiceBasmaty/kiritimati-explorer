/**
 * Node-side: read docs/world/world.json and docs/world/world-overrides.json and
 * apply the overrides. Used by the Vite plugin, the tests and the tools, so
 * all of them see the same map.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RawWorld } from './format.ts';
import { applyOverrides, EMPTY_OVERRIDES, type WorldOverrides } from './overrides.ts';

export const WORLD_DIR = resolve(import.meta.dirname, '../../../docs/world');
export const WORLD_FILE = resolve(WORLD_DIR, 'world.json');
export const OVERRIDES_FILE = resolve(WORLD_DIR, 'world-overrides.json');

export interface LoadedWorld {
  /** world.json exactly as delivered. */
  original: RawWorld;
  /** With the overrides applied: what the game uses. */
  world: RawWorld;
  overrides: WorldOverrides;
  /** Text of world.json, for its content hash. */
  text: string;
}

export function loadWorld(): LoadedWorld {
  const text = readFileSync(WORLD_FILE, 'utf8');
  const original = JSON.parse(text) as RawWorld;
  const overrides = existsSync(OVERRIDES_FILE) ? (JSON.parse(readFileSync(OVERRIDES_FILE, 'utf8')) as WorldOverrides) : EMPTY_OVERRIDES;
  return { original, world: applyOverrides(original, overrides), overrides, text };
}

#!/usr/bin/env node
/**
 * Visual verification: starts a Vite dev server, loads each photo-mode preset
 * in headless Chromium and saves a PNG to shots/<preset>.png, plus
 * shots/report.json with frame time and draw calls.
 *
 *   npm run shots                 # all presets, high quality
 *   npm run shots -- --quality=low
 *   npm run shots -- --only=boat-chase
 *   npm run shots -- --only=topdown-nf    # straight-down view of one place
 *
 * Note: headless Chromium usually renders on the CPU (SwiftShader), so frame
 * times here are far slower than a real GPU. Draw calls and triangles are exact.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const quality = args.quality ?? 'high';
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 900);
const places = JSON.parse(await readFile(new URL('../src/data/places.json', import.meta.url), 'utf8')).places;
const PRESETS = [
  'sydney-harbour-wide',
  'circular-quay-wide',
  'opera-bridge-water',
  'heads-exit',
  'nav-chart',
  'boat-chase',
  'coast-top-down',
  'ocean-horizon',
  'island-approach',
  'scale-check',
  'topdown-fongafale',
  // Straight-down view of every place (exact linear map of the sea-level plane).
  ...places.map((p) => `topdown-${p.id}`),
];
const presets = args.only ? args.only.split(',') : PRESETS;
const outDir = new URL('../shots/', import.meta.url);

const server = await createServer({ server: { port: 5199, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5199/';

const launchOpts = { args: ['--enable-precise-memory-info', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] };
// Cloud dev containers ship a pre-installed browser here.
if (existsSync('/opt/pw-browsers/chromium')) launchOpts.executablePath = '/opt/pw-browsers/chromium';
let browser;
try {
  browser = await chromium.launch(launchOpts);
} catch {
  delete launchOpts.executablePath;
  browser = await chromium.launch(launchOpts);
}

await mkdir(outDir, { recursive: true });
const report = [];
for (const name of presets) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const started = Date.now();
  await page.goto(`${url}?shot=${name}&quality=${quality}`);
  try {
    await page.waitForFunction(() => window.__shotReady, null, { timeout: 180_000, polling: 500 });
  } catch {
    errors.push('timed out waiting for the shot to settle');
  }
  const stats = await page.evaluate(() => {
    if (!window.__shotReady) return null;
    // Bytes fetched by the page: world data (public/world) and everything else (code, flags, fonts).
    let world = 0, other = 0;
    for (const e of performance.getEntriesByType('resource')) {
      const b = e.encodedBodySize || e.transferSize || 0;
      if (e.name.includes('/world/')) world += b;
      else other += b;
    }
    const heap = performance.memory ? performance.memory.usedJSHeapSize : null;
    return { ...window.__shotReady, worldBytes: world, otherBytes: other, heapMB: heap ? Math.round(heap / 1048576) : null };
  });
  await page.screenshot({ path: new URL(`${name}.png`, outDir).pathname });
  report.push({ name, ...stats, errors, seconds: Math.round((Date.now() - started) / 1000) });
  console.log(`${name.padEnd(22)} ${stats ? `${stats.frameMs.toFixed(1).padStart(7)} ms  ${String(stats.drawCalls).padStart(4)} calls  ${stats.triangles.toLocaleString().padStart(9)} tris  world ${(stats.worldBytes / 1048576).toFixed(2)} MB  heap ${stats.heapMB} MB` : 'FAILED'}${errors.length ? `  errors: ${errors.join(' | ')}` : ''}`);
  await page.close();
}
await writeFile(new URL('report.json', outDir), JSON.stringify({ quality, width, height, report }, null, 2));
await browser.close();
await server.close();

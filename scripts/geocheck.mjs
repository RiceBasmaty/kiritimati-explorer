#!/usr/bin/env node
/**
 * Geography check: renders every baked place straight down (photo preset
 * `topdown-<id>`) and overlays the real OSM coastline (tools/geo/reference,
 * written by the pipeline at a finer tolerance than the game uses) in red.
 * Output: shots/geocheck/<id>.png. Review these by eye: the rendered shore
 * should sit on the red line everywhere.
 *
 *   npm run geocheck
 *   npm run geocheck -- --only=nf,tv
 *
 * The top-down camera looks straight down with north up, so the sea-level
 * plane maps linearly to pixels: px = W/2 + (x − cx)·k, py = H/2 + (z − cz)·k,
 * with k = (H/2) / (height · tan(fov/2)).
 */
import { mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 1000);
const placesDoc = JSON.parse(await readFile(new URL('../src/data/places.json', import.meta.url), 'utf8'));
const stretch = placesDoc.world.stretch;
const places = placesDoc.places.filter((p) => p.geo);
const ids = args.only ? args.only.split(',') : places.map((p) => p.id);
const outDir = new URL('../shots/geocheck/', import.meta.url);
await mkdir(outDir, { recursive: true });

const server = await createServer({ server: { port: 5198, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5198/';
const launchOpts = { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
if (existsSync('/opt/pw-browsers/chromium')) launchOpts.executablePath = '/opt/pw-browsers/chromium';
const browser = await chromium.launch(launchOpts);

for (const id of ids) {
  const place = places.find((p) => p.id === id);
  if (!place) {
    console.warn(`skip ${id}: no geo block`);
    continue;
  }
  const ref = JSON.parse(await readFile(new URL(`../tools/geo/reference/${id}.json`, import.meta.url), 'utf8'));
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}?shot=topdown-${id}&quality=high`);
  await page.waitForFunction(() => window.__shotReady, null, { timeout: 240_000, polling: 500 });
  const cam = await page.evaluate(() => window.__shotReady.camera);
  const h = cam.position.y - cam.target.y;
  const k = height / 2 / (h * Math.tan(((cam.fov ?? 50) * Math.PI) / 360));
  // World position of the place anchor: the approved layout × the world stretch (places.json).
  const ox = place.gamePos[0] * stretch, oz = place.gamePos[1] * stretch;
  const toPath = (rings) =>
    rings
      .map((r) => {
        let d = '';
        for (let i = 0; i < r.length; i += 2) {
          const px = width / 2 + (r[i] + ox - cam.target.x) * k;
          const py = height / 2 + (r[i + 1] + oz - cam.target.z) * k;
          d += `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`;
        }
        return d + 'Z';
      })
      .join('');
  await page.evaluate(
    ({ land, reef, label }) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;z-index:99;pointer-events:none');
      svg.innerHTML = `
        <path d="${reef}" fill="none" stroke="#ff9a00" stroke-width="1" stroke-dasharray="3 3"/>
        <path d="${land}" fill="none" stroke="#ff1a1a" stroke-width="1.4"/>
        <rect x="12" y="12" width="560" height="54" rx="6" fill="rgba(255,255,255,.85)"/>
        <text x="24" y="36" font-family="sans-serif" font-size="16" fill="#111">${label}</text>
        <text x="24" y="56" font-family="sans-serif" font-size="12" fill="#444">red: OSM coastline (reference) · orange dashed: OSM reef · scene: baked game terrain</text>`;
      document.body.appendChild(svg);
    },
    { land: toPath(ref.land), reef: toPath(ref.reef ?? []), label: `${place.name} (${id}) · 1 px = ${(1 / k).toFixed(2)} units` },
  );
  await page.screenshot({ path: new URL(`${id}.png`, outDir).pathname });
  console.log(`${id.padEnd(16)} ${ref.land.length} land rings, ${(ref.reef ?? []).length} reef rings${errors.length ? `  errors: ${errors.join(' | ')}` : ''}`);
  await page.close();
}
await browser.close();
await server.close();

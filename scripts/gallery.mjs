#!/usr/bin/env node
/**
 * Screenshots of the building gallery (src/dev/gallery.ts) into shots/gallery/.
 *
 *   npm run gallery                         # default views for Sydney
 *   npm run gallery -- --region=au --only=opera-north
 *   npm run gallery -- --width=1920 --height=1080
 *
 * Each view is a query string appended to ?gallery=<region>.
 */
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const region = args.region ?? 'au';
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 900);

const VIEWS = {
  au: {
    library: '',
    'library-clean': '&hideui&labels',
    'opera-northwest': '&view=opera&hideui&cam=-190,60,-210,0,28,-15',
    'opera-east': '&view=opera&hideui&cam=230,40,-40,0,25,-10',
    'opera-south': '&view=opera&hideui&cam=60,30,250,0,22,0',
    'opera-water': '&view=opera&hideui&cam=-60,6,-260,0,30,-20',
    'opera-aerial': '&view=opera&hideui&cam=-150,230,-190,0,10,-5',
    'opera-reference': '&view=opera&hideui&cam=-235,95,-150,0,18,-5',
    terraces: '&focus=au.terrace-victorian&hideui',
    federation: '&focus=au.federation-bungalow&hideui',
    cottage: '&focus=au.weatherboard-cottage&hideui',
    pub: '&focus=au.corner-pub&hideui',
    warehouse: '&focus=au.sandstone-warehouse&hideui',
    deco: '&focus=au.art-deco-flats&hideui',
    walkup: '&focus=au.brick-walkup&hideui',
    apartments: '&focus=au.modern-apartments&hideui',
    'glass-tower': '&focus=au.cbd-glass-tower&hideui',
    'precast-tower': '&focus=au.cbd-precast-tower&hideui',
    wharf: '&focus=au.finger-wharf&hideui',
    church: '&focus=au.sandstone-church&hideui',
  },
};

const views = VIEWS[region] ?? { library: '' };
const names = args.only ? args.only.split(',') : Object.keys(views);
const outDir = new URL('../shots/gallery/', import.meta.url);
await mkdir(outDir, { recursive: true });

const server = await createServer({ server: { port: 5198, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5198/';
const launchOpts = { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
if (existsSync('/opt/pw-browsers/chromium')) launchOpts.executablePath = '/opt/pw-browsers/chromium';
const browser = await chromium.launch(launchOpts);

for (const name of names) {
  const q = views[name];
  if (q === undefined) {
    console.log(`${name}: unknown view`);
    continue;
  }
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${url}?gallery=${region}${q}`);
  try {
    await page.waitForFunction(() => window.__shotReady, null, { timeout: 180_000, polling: 500 });
  } catch {
    errors.push('timed out');
  }
  const stats = await page.evaluate(() => window.__shotReady ?? null);
  await page.screenshot({ path: new URL(`${region}-${name}.png`, outDir).pathname });
  console.log(`${name.padEnd(18)} ${stats ? `${String(stats.drawCalls).padStart(4)} calls ${stats.triangles.toLocaleString().padStart(9)} tris` : 'FAILED'}${errors.length ? `  errors: ${errors.join(' | ')}` : ''}`);
  await page.close();
}
await browser.close();
await server.close();

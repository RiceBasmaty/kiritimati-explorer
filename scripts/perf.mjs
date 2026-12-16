/**
 * Frame rate, draw calls and triangles at Sydney views, on a desktop-sized
 * window and on an emulated phone (iPhone 13 viewport and pixel ratio, CPU
 * slowed 4×).
 *
 *   npm run perf
 *   npm run perf -- --only=circular-quay-wide --profiles=phone
 *
 * In this container WebGL runs on the CPU (SwiftShader), so frame rates here
 * are far below a real GPU and only useful for comparing runs. Draw calls and
 * triangles are what the game submits, whatever the GPU. For real numbers on
 * a phone, run `npm run dev -- --host` and open the printed address with
 * `?perf` on the phone (same Wi-Fi): the panel shows fps, calls and triangles.
 */
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { existsSync } from 'node:fs';
import { writeFile, mkdir } from 'node:fs/promises';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const VIEWS = (args.only ?? 'circular-quay-wide,opera-bridge-water,kirribilli-streets').split(',');
const PROFILES = {
  // Quality is locked at what the game picks on start for each device (it would otherwise drop on a software GPU).
  desktop: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, cpu: 1, quality: 'high' },
  phone: { ...devices['iPhone 13'], cpu: 4, quality: 'high' },
};
const profiles = (args.profiles ?? 'desktop,phone').split(',');

const server = await createServer({ server: { port: 5197, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5197/';
const launch = { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
if (existsSync('/opt/pw-browsers/chromium')) launch.executablePath = '/opt/pw-browsers/chromium';
const browser = await chromium.launch(launch);
const rows = [];
for (const profile of profiles) {
  const { cpu, quality, ...ctxOpts } = PROFILES[profile];
  for (const view of VIEWS) {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    if (cpu > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: cpu });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${url}?shot=${view}&quality=${args.quality ?? quality}`);
    await page.waitForFunction(() => window.__shotReady, null, { timeout: 300_000, polling: 500 }).catch(() => errors.push('timeout'));
    const r = await page.evaluate(async () => {
      const g = window.game;
      let frames = 0;
      const t0 = performance.now();
      await new Promise((done) => {
        const tick = () => (++frames, performance.now() - t0 < 5000 ? requestAnimationFrame(tick) : done());
        requestAnimationFrame(tick);
      });
      const s = performance.now() - t0;
      return { fps: (frames * 1000) / s, calls: g.stats.drawCalls, tris: g.stats.triangles, quality: g.quality.level.name, pixelRatio: g.renderer.getPixelRatio(), size: [innerWidth, innerHeight] };
    });
    rows.push({ profile, view, ...r, errors });
    console.log(`${profile.padEnd(8)} ${view.padEnd(20)} ${r.fps.toFixed(1).padStart(5)} fps ${String(r.calls).padStart(5)} calls ${r.tris.toLocaleString().padStart(10)} tris  ${r.quality} @${r.pixelRatio} ${r.size.join('×')}${errors.length ? '  ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
}
await mkdir(new URL('../shots/', import.meta.url), { recursive: true });
await writeFile(new URL('../shots/perf.json', import.meta.url), JSON.stringify(rows, null, 2));
await browser.close();
await server.close();

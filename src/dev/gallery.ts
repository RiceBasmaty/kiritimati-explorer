/**
 * Building gallery: a review page for a region's building library and its
 * landmarks, rendered with the game's own lighting, sky and post-processing.
 *
 *   ?gallery=au                  the Sydney library on sample lots, with labels
 *   ?gallery=au&view=opera       the Opera House on Bennelong Point
 *   &focus=<archetype id>        frame one archetype
 *   &cam=x,y,z,tx,ty,tz          fixed camera (screenshots)
 *   &hideui                      no side panel (screenshots)
 *
 * When the scene has settled, `window.__shotReady` is set (see scripts/gallery.mjs).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { QUALITY_LEVELS } from '../core/Quality';
import { seededRandom } from '../core/math';
import { Mesher } from '../buildings/kit';
import { getLibrary, type Archetype } from '../buildings/library';
import { buildOperaHouse } from '../buildings/landmarks/operaHouse';
import { Lighting } from '../render/Lighting';
import { PostFX } from '../render/PostFX';
import { globalUniforms } from '../style/materials';
import { shade } from '../style/palette';
import { AFTERNOON } from '../style/timeOfDay';
import { Sky } from '../world/Sky';

interface Plot {
  archetype: Archetype;
  /** Centre of the plot (all samples). */
  x: number;
  z: number;
  w: number;
  d: number;
  height: number;
  triangles: number;
}

const LIBRARIES: Record<string, () => Promise<unknown>> = {
  au: () => import('../buildings/au'),
};

/** A flat, vertex-coloured ground patch (grass, paving, water) with the shared material. */
function groundRect(m: Mesher, x0: number, z0: number, x1: number, z1: number, y: number, c: THREE.Color): void {
  m.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], c);
}

function layoutLibrary(archetypes: readonly Archetype[], scene: THREE.Scene): { plots: Plot[]; extent: THREE.Box3 } {
  const plots: Plot[] = [];
  const gap = 14, road = 12, rowWidth = 230;
  let x = 0, z = 0, rowDepth = 0;
  const ground = new Mesher();
  const extent = new THREE.Box3();
  for (const a of archetypes) {
    // Samples side by side on one plot.
    const w = a.samples.reduce((s, p) => s + p.w + gap, -gap) + 8;
    const d = Math.max(...a.samples.map((p) => p.d)) + 10;
    if (x > 0 && x + w > rowWidth) {
      x = 0;
      z += rowDepth + road;
      rowDepth = 0;
    }
    const px = x + w / 2, pz = z + d / 2;
    const m = new Mesher();
    let sx = x + 4, height = 0;
    for (const s of a.samples) {
      m.setFrame(sx + s.w / 2, 0, pz + (d - 10) / 2 - s.d / 2 + 1, 0);
      height = Math.max(height, a.build(m, { w: s.w, d: s.d, storeys: s.storeys, rng: seededRandom(s.seed) }));
      sx += s.w + gap;
    }
    const triangles = m.triangles;
    const mesh = m.build(`archetype:${a.id}`);
    if (mesh) scene.add(mesh);
    // Pavement pad and a kerb line toward the street.
    groundRect(ground, x, z, x + w, z + d, 0.02, shade('whitewash', 0.86, 'rock', 0.3));
    groundRect(ground, x, z + d - 0.6, x + w, z + d, 0.06, shade('rock', 0.9));
    plots.push({ archetype: a, x: px, z: pz, w, d, height, triangles });
    extent.expandByPoint(new THREE.Vector3(x, 0, z)).expandByPoint(new THREE.Vector3(x + w, height, z + d));
    x += w + gap;
    rowDepth = Math.max(rowDepth, d);
  }
  // Roads between the rows and grass around everything.
  const pad = 400;
  groundRect(ground, extent.min.x - pad, extent.min.z - pad, extent.max.x + pad, extent.max.z + pad, -0.02, shade('foliageLight', 0.95));
  for (const p of plots) groundRect(ground, p.x - p.w / 2 - 7, p.z + p.d / 2, p.x + p.w / 2 + 7, p.z + p.d / 2 + road, 0.0, shade('rock', 0.78, 'sand', 0.25));
  const gm = ground.build('gallery-ground', false);
  if (gm) scene.add(gm);
  return { plots, extent };
}

function buildOperaScene(scene: THREE.Scene): { focus: THREE.Vector3; height: number; triangles: number } {
  const { group, info, triangles } = buildOperaHouse();
  scene.add(group);
  const g = new Mesher();
  // Bennelong Point: a paved forecourt and broadwalk, harbour all round.
  groundRect(g, -75, -100, 75, 120, 0.02, shade('whitewash', 0.88, 'sand', 0.4));
  groundRect(g, -75, 120, 75, 220, 0.0, shade('foliageLight', 0.95));
  const water = shade('deepWater', 1.1, 'shallowWater', 0.35);
  groundRect(g, -900, -900, 900, -100, -1.2, water);
  groundRect(g, -900, -100, -75, 900, -1.2, water);
  groundRect(g, 75, -100, 900, 900, -1.2, water);
  groundRect(g, -75, 220, 75, 900, -0.02, shade('foliageLight', 0.95));
  // Sea walls.
  g.box(0, -1.2, -100.5, 150, 1.25, 1, shade('sand', 0.8, 'rock', 0.3));
  g.box(-75.5, -1.2, 60, 1, 1.25, 320, shade('sand', 0.8, 'rock', 0.3));
  g.box(75.5, -1.2, 60, 1, 1.25, 320, shade('sand', 0.8, 'rock', 0.3));
  const gm = g.build('opera-ground', false);
  if (gm) scene.add(gm);
  return { focus: new THREE.Vector3(0, 25, -10), height: info.height, triangles };
}

function panel(region: string, name: string, plots: Plot[], onFocus: (p: Plot) => void, note: string): HTMLElement {
  const el = document.createElement('aside');
  el.className = 'gallery-panel';
  const total = plots.reduce((s, p) => s + p.triangles, 0);
  el.innerHTML = `<h1>${name} <small>building library</small></h1>
    <p class="gallery-note">${note}</p>
    <nav class="gallery-views"><a href="?gallery=${region}">Library</a> · <a href="?gallery=${region}&view=opera">Opera House</a></nav>
    <ol></ol>
    <p class="gallery-foot">${plots.length} archetypes · ${total.toLocaleString()} triangles for all samples · drag to orbit, wheel to zoom, right-drag to pan</p>`;
  const ol = el.querySelector('ol')!;
  for (const p of plots) {
    const li = document.createElement('li');
    li.innerHTML = `<button type="button"><strong></strong> <span class="era"></span></button><p></p>`;
    li.querySelector('strong')!.textContent = p.archetype.name;
    li.querySelector('.era')!.textContent = `${p.archetype.era} · ${p.archetype.storeys[0]}–${p.archetype.storeys[1]} storeys · ${p.triangles.toLocaleString()} tris`;
    li.querySelector('p')!.textContent = p.archetype.description;
    li.querySelector('button')!.addEventListener('click', () => onFocus(p));
    ol.appendChild(li);
  }
  return el;
}

const STYLE = `
.gallery-panel{position:fixed;top:12px;right:12px;bottom:12px;width:340px;overflow:auto;background:rgba(251,247,238,.92);color:var(--p-ink);border-radius:14px;padding:14px 16px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(36,49,63,.18);z-index:5}
.gallery-panel h1{font:600 20px/1.2 Georgia,serif;margin:0 0 6px}
.gallery-panel h1 small{font:400 13px system-ui;opacity:.7}
.gallery-panel ol{padding-left:18px;margin:8px 0}
.gallery-panel li{margin:0 0 9px}
.gallery-panel button{all:unset;cursor:pointer;display:block}
.gallery-panel button:hover strong{text-decoration:underline}
.gallery-panel .era{display:block;font-size:11px;opacity:.65}
.gallery-panel li p{margin:2px 0 0;opacity:.85}
.gallery-panel .gallery-note,.gallery-panel .gallery-foot{opacity:.7;font-size:12px}
.gallery-views a{color:var(--p-deepWater)}
.gallery-label{position:fixed;transform:translate(-50%,-100%);pointer-events:none;background:rgba(251,247,238,.9);color:var(--p-ink);border-radius:8px;padding:3px 8px;font:600 12px system-ui,sans-serif;white-space:nowrap;box-shadow:0 2px 8px rgba(36,49,63,.15);z-index:4}
.gallery-label span{display:block;font-weight:400;font-size:10px;opacity:.7}
.gallery-title{position:fixed;left:16px;top:12px;background:rgba(251,247,238,.9);color:var(--p-ink);border-radius:10px;padding:6px 12px;font:600 15px Georgia,serif;z-index:4}
.gallery-title span{display:block;font:400 11px system-ui;opacity:.7}
`;

export async function runGallery(container: HTMLElement, region: string, params: URLSearchParams): Promise<void> {
  const load = LIBRARIES[region];
  if (!load) throw new Error(`No building library for "${region}". Options: ${Object.keys(LIBRARIES).join(', ')}`);
  await load();
  const lib = getLibrary(region)!;
  const view = params.get('view') ?? 'library';
  const hideUi = params.has('hideui');

  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);

  const q = QUALITY_LEVELS[QUALITY_LEVELS.length - 1]!;
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.maxPixelRatio));
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.classList.add('game-canvas');
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const tod = { ...AFTERNOON, fogNear: 700, fogFar: 4500 };
  const sky = new Sky(scene, tod);
  const lighting = new Lighting(scene, tod);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 20000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.495;
  const post = new PostFX(renderer, scene, camera, q);

  const labels: Array<{ el: HTMLElement; at: THREE.Vector3 }> = [];
  const addLabel = (title: string, sub: string, at: THREE.Vector3): void => {
    if (hideUi && !params.has('labels')) return;
    const el = document.createElement('div');
    el.className = 'gallery-label';
    el.textContent = title;
    const s = document.createElement('span');
    s.textContent = sub;
    el.appendChild(s);
    document.body.appendChild(el);
    labels.push({ el, at });
  };

  let shadowExtent = 160;
  let stats = { triangles: 0 };
  if (view === 'opera') {
    const o = buildOperaScene(scene);
    stats = { triangles: o.triangles };
    controls.target.copy(o.focus);
    camera.position.set(-170, 70, -200);
    shadowExtent = 160;
    const t = document.createElement('div');
    t.className = 'gallery-title';
    t.innerHTML = `Sydney Opera House<span>Landmark · real size (${o.height.toFixed(0)} m above the point) · ${o.triangles.toLocaleString()} triangles</span>`;
    if (!hideUi) document.body.appendChild(t);
  } else {
    const order = [...lib.archetypes].sort((a, b) => b.storeys[1] - a.storeys[1]);
    const { plots, extent } = layoutLibrary(order, scene);
    stats = { triangles: plots.reduce((s, p) => s + p.triangles, 0) };
    for (const p of plots) addLabel(p.archetype.name, p.archetype.era, new THREE.Vector3(p.x, p.height + 4, p.z));
    const centre = extent.getCenter(new THREE.Vector3());
    controls.target.set(centre.x, 15, centre.z);
    camera.position.set(centre.x - 60, 120, extent.max.z + 170);
    shadowExtent = Math.max(extent.max.x - extent.min.x, extent.max.z - extent.min.z) * 0.6;
    const focusOn = (p: Plot): void => {
      const r = Math.max(p.w * 0.85, p.height * 1.5, 26);
      controls.target.set(p.x, p.height * 0.35, p.z);
      camera.position.set(p.x - r * 0.22, p.height * 0.4 + r * 0.25, p.z + p.d / 2 + r * 0.9);
      lighting.follow(controls.target);
    };
    if (!hideUi) document.body.appendChild(panel(region, lib.name, plots, focusOn, 'Generic, non-landmark buildings. In the game each OSM footprint is matched to one of these and built on its real outline and height.'));
    const f = params.get('focus');
    const fp = f ? plots.find((p) => p.archetype.id === f) : undefined;
    if (fp) {
      focusOn(fp);
      shadowExtent = Math.max(fp.w, fp.d, fp.height) * 0.9 + 20;
    }
  }
  const cam = params.get('cam')?.split(',').map(Number);
  if (cam && cam.length === 6 && cam.every(Number.isFinite)) {
    camera.position.set(cam[0]!, cam[1]!, cam[2]!);
    controls.target.set(cam[3]!, cam[4]!, cam[5]!);
  }
  lighting.setShadowMapSize(q.shadowMapSize, shadowExtent);
  lighting.sun.shadow.camera.far = 2000;
  lighting.sun.shadow.camera.updateProjectionMatrix();

  const resize = (): void => {
    const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    post.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  const v = new THREE.Vector3();
  let last = performance.now();
  let frames = 0;
  const t0 = performance.now();
  const tick = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    globalUniforms.uTime.value += dt;
    controls.update();
    lighting.follow(controls.target);
    // Keep the shadow box big enough for what is in view.
    sky.update(camera, dt, -0.8, 0.6, 0.6);
    post.render(dt);
    const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
    for (const l of labels) {
      v.copy(l.at).project(camera);
      const on = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      l.el.style.display = on ? 'block' : 'none';
      if (on) l.el.style.left = `${((v.x + 1) / 2) * w}px`, l.el.style.top = `${((1 - v.y) / 2) * h}px`;
    }
    if (++frames === 40) {
      window.__shotReady = { name: `gallery-${region}-${view}`, frameMs: (performance.now() - t0) / 40, drawCalls: renderer.info.render.calls, triangles: stats.triangles, quality: q.name };
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * Navigation chart (M): a full-screen, stylised nautical chart drawn on a
 * canvas from the same baked coastlines the islands are built from
 * (public/world/chart.json). Paper tone, depth tints, ink coastline, reef
 * hatching, lat/long graticule and a compass rose; the boat, its wake trail,
 * the wind, the planned route and a player waypoint on top.
 *
 * The chart never pauses the game. Wheel/drag/pinch zoom and pan; click sets
 * a waypoint, right-click or long-press clears it. The same renderer draws
 * the optional corner minimap.
 */
import type { Place } from '../data/places';
import { color, shade, type Token } from '../style/palette';
import type { ChartGeo } from '../world/chartGeo';
import { kmToNauticalMiles, distanceKm, toLon180 } from '../world/geo';
import type { ChartData } from '../world/worldData';

export interface ChartFrame {
  boat: { x: number; z: number; heading: number };
  /** Bearing the wind blows from (radians) and normalised strength (1 = trade wind). */
  wind: { from: number; strength: number };
  /** Wake trail, flattened [x0, z0, x1, z1, …]. */
  trail: readonly number[];
  sighted: ReadonlySet<string>;
  stamped: ReadonlySet<string>;
  waypoint: { x: number; z: number } | null;
}

interface View {
  /** World point at the canvas centre and pixels per world unit. */
  cx: number;
  cz: number;
  scale: number;
}

const css = (token: Token, k = 1, mix?: Token, t = 0): string => `#${shade(token, k, mix, t).getHexString()}`;

const INK = `#${color('ink').getHexString()}`;
const PAPER = css('whitewash', 1, 'sand', 0.18);
const LAND = css('sand', 0.98, 'timber', 0.08);
const SHALLOW = [css('shallowWater', 1, 'whitewash', 0.8), css('shallowWater', 1, 'whitewash', 0.62), css('shallowWater', 0.95, 'whitewash', 0.42)];
const REEF = css('roofRed', 0.9, 'sand', 0.25);
const ROUTE = css('roofRed', 0.95);
const GRID = 'rgba(36, 49, 63, 0.16)';
const TRADE_WIND_KNOTS = 15;
const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif";

/** Paths in world units, built once from chart.json. */
class ChartPaths {
  readonly land = new Path2D();
  readonly reef = new Path2D();
  constructor(data: ChartData) {
    for (const p of Object.values(data.places)) {
      for (const ring of p.coast) addRing(this.land, ring);
      for (const ring of p.reef) addRing(this.reef, ring);
    }
  }
}

function addRing(path: Path2D, ring: readonly number[]): void {
  if (ring.length < 6) return;
  path.moveTo(ring[0]!, ring[1]!);
  for (let i = 2; i < ring.length; i += 2) path.lineTo(ring[i]!, ring[i + 1]!);
  path.closePath();
}

export interface RenderOptions {
  graticule: boolean;
  rose: boolean;
  labels: boolean;
  route: boolean;
  /** Device pixel ratio already applied to the context. */
  dpr: number;
}

export class ChartRenderer {
  private readonly paths: ChartPaths;

  constructor(
    data: ChartData,
    private readonly places: readonly Place[],
    private readonly geo: ChartGeo,
  ) {
    this.paths = new ChartPaths(data);
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, view: View, f: ChartFrame, o: RenderOptions): void {
    const { scale } = view;
    const tx = w / 2 - view.cx * scale;
    const tz = h / 2 - view.cz * scale;
    const toScreen = (x: number, z: number): [number, number] => [x * scale + tx, z * scale + tz];
    const px = (n: number): number => n / scale; // screen pixels → world units

    ctx.save();
    ctx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, h);

    // World-space layers.
    ctx.save();
    ctx.setTransform(o.dpr * scale, 0, 0, o.dpr * scale, o.dpr * tx, o.dpr * tz);
    ctx.lineJoin = 'round';
    // Depth tints: shallow bands as wide soft strokes under the land.
    const bands = [26, 14, 6];
    for (let i = 0; i < bands.length; i++) {
      ctx.strokeStyle = SHALLOW[i]!;
      ctx.lineWidth = px(bands[i]!);
      ctx.stroke(this.paths.land);
      ctx.lineWidth = px(bands[i]! * 0.8);
      ctx.stroke(this.paths.reef);
    }
    ctx.fillStyle = SHALLOW[1]!;
    ctx.fill(this.paths.reef, 'evenodd');
    ctx.fillStyle = LAND;
    ctx.fill(this.paths.land, 'evenodd');
    // Reef: dashed red-brown line (chart convention for coral).
    ctx.setLineDash([px(2), px(2.5)]);
    ctx.strokeStyle = REEF;
    ctx.lineWidth = px(1.4);
    ctx.stroke(this.paths.reef);
    ctx.setLineDash([]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = px(1.1);
    ctx.stroke(this.paths.land);
    ctx.restore();

    if (o.graticule) this.graticule(ctx, w, h, view, toScreen);

    // Planned route: the intended voyage, place to place.
    if (o.route) {
      ctx.setLineDash([7, 6]);
      ctx.strokeStyle = ROUTE;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      this.places.forEach((p, i) => {
        const [sx, sy] = toScreen(p.gamePos[0], p.gamePos[1]);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
    }

    // Wake trail.
    if (f.trail.length >= 4) {
      ctx.strokeStyle = INK;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      for (let i = 0; i < f.trail.length; i += 2) {
        const [sx, sy] = toScreen(f.trail[i]!, f.trail[i + 1]!);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      const [bx, by] = toScreen(f.boat.x, f.boat.z);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // Places.
    for (const p of this.places) this.placeMark(ctx, p, toScreen(p.gamePos[0], p.gamePos[1]), f, o.labels);

    // Waypoint and the course line to it.
    if (f.waypoint) {
      const [wx, wy] = toScreen(f.waypoint.x, f.waypoint.z);
      const [bx, by] = toScreen(f.boat.x, f.boat.z);
      ctx.strokeStyle = ROUTE;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(wx, wy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(wx, wy, 8, 0, Math.PI * 2);
      ctx.moveTo(wx - 13, wy);
      ctx.lineTo(wx + 13, wy);
      ctx.moveTo(wx, wy - 13);
      ctx.lineTo(wx, wy + 13);
      ctx.stroke();
    }

    // The boat: an arrowhead along its heading.
    const [bx, by] = toScreen(f.boat.x, f.boat.z);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(f.boat.heading);
    ctx.fillStyle = ROUTE;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(6.5, 8);
    ctx.lineTo(0, 4.5);
    ctx.lineTo(-6.5, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    if (o.rose) this.rose(ctx, 78, h - 86, 54);
    ctx.restore();
  }

  private placeMark(ctx: CanvasRenderingContext2D, p: Place, [sx, sy]: [number, number], f: ChartFrame, labels: boolean): void {
    const sighted = f.sighted.has(p.id);
    const stamped = f.stamped.has(p.id);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (!sighted) {
      // Unknown: a "?" in a ring, as on an old chart's unsurveyed water.
      ctx.fillStyle = PAPER;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(sx, sy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.font = `600 13px ${SERIF}`;
      ctx.fillText('?', sx, sy + 1);
      return;
    }
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(sx, sy, 3, 0, Math.PI * 2);
    ctx.fill();
    if (stamped) {
      // Stamped: a pennant in the place's passport-stamp colour (flag artwork arrives with the passport).
      ctx.fillStyle = p.stamp.color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, sy - 22);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sx, sy - 22);
      ctx.lineTo(sx + 18, sy - 18);
      ctx.lineTo(sx + 12, sy - 15);
      ctx.lineTo(sx + 18, sy - 12);
      ctx.lineTo(sx, sy - 11);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    if (!labels) return;
    ctx.font = `italic 600 14px ${SERIF}`;
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    const label = p.port ? `${p.port}` : p.name;
    ctx.lineWidth = 4;
    ctx.strokeStyle = PAPER;
    ctx.strokeText(label, sx + 8, sy + 12);
    ctx.fillText(label, sx + 8, sy + 12);
    ctx.font = `11px ${SERIF}`;
    ctx.strokeText(p.name, sx + 8, sy + 27);
    ctx.fillText(p.name, sx + 8, sy + 27);
  }

  private graticule(ctx: CanvasRenderingContext2D, w: number, h: number, view: View, toScreen: (x: number, z: number) => [number, number]): void {
    // Lon/lat range visible on screen (corners and edge midpoints).
    const pts: Array<[number, number]> = [];
    for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) pts.push([view.cx + (fx - 0.5) * (w / view.scale), view.cz + (fy - 0.5) * (h / view.scale)]);
    const ll = pts.map(([x, z]) => this.geo.toLonLat(x, z));
    const lon0 = Math.min(...ll.map((p) => p.lon360)), lon1 = Math.max(...ll.map((p) => p.lon360));
    const lat0 = Math.min(...ll.map((p) => p.lat)), lat1 = Math.max(...ll.map((p) => p.lat));
    const span = Math.max(lon1 - lon0, lat1 - lat0);
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10].find((s) => span / s <= 12) ?? 10;
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(36, 49, 63, 0.55)';
    ctx.font = `11px ${SERIF}`;
    const fmt = (v: number): string => (step < 1 ? v.toFixed(step < 0.5 ? 2 : 1) : String(Math.round(v)));
    const line = (fixed: number, isLon: boolean): void => {
      const a = isLon ? lat0 - step : lon0 - step;
      const b = isLon ? lat1 + step : lon1 + step;
      const n = 48;
      ctx.beginPath();
      let label: [number, number] | null = null;
      for (let i = 0; i <= n; i++) {
        const t = a + ((b - a) * i) / n;
        const [x, z] = isLon ? this.geo.toWorld(fixed, t) : this.geo.toWorld(t, fixed);
        const [sx, sy] = toScreen(x, z);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
        // Label where the line meets the top (meridians) or left edge (parallels).
        if (!label && (isLon ? sy >= 14 && sx > 0 && sx < w : sx >= 6 && sy > 0 && sy < h)) label = [sx, sy];
      }
      ctx.stroke();
      if (label) {
        const text = isLon ? `${fmt(Math.abs(toLon180(fixed)))}°${toLon180(fixed) >= 0 ? 'E' : 'W'}` : `${fmt(Math.abs(fixed))}°${fixed >= 0 ? 'N' : 'S'}`;
        ctx.textAlign = isLon ? 'center' : 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(text, isLon ? label[0] : 6, isLon ? 6 : label[1] + 3);
      }
    };
    for (let v = Math.ceil(lon0 / step) * step; v <= lon1; v += step) line(v, true);
    for (let v = Math.ceil(lat0 / step) * step; v <= lat1; v += step) line(v, false);
  }

  /** 32-point compass rose with a ring of degree ticks; north is up. */
  private rose(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.arc(0, 0, r - 6, 0, Math.PI * 2);
    ctx.stroke();
    for (let d = 0; d < 360; d += 5) {
      const a = (d * Math.PI) / 180;
      const l = d % 45 === 0 ? 6 : d % 15 === 0 ? 4 : 2;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * r, -Math.cos(a) * r);
      ctx.lineTo(Math.sin(a) * (r - l), -Math.cos(a) * (r - l));
      ctx.stroke();
    }
    const point = (a: number, len: number, wid: number, fill: string): void => {
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(0, -len);
      ctx.lineTo(wid, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -len);
      ctx.lineTo(-wid, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fillStyle = PAPER;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -len);
      ctx.lineTo(wid, 0);
      ctx.lineTo(0, wid * 0.2);
      ctx.lineTo(-wid, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    };
    for (let i = 0; i < 8; i++) point((i * Math.PI) / 4 + Math.PI / 8, r * 0.42, 3, INK);
    for (let i = 0; i < 4; i++) point((i * Math.PI) / 2 + Math.PI / 4, r * 0.62, 5, INK);
    for (let i = 0; i < 4; i++) point((i * Math.PI) / 2, r - 8, 7, i === 0 ? ROUTE : INK);
    ctx.fillStyle = INK;
    ctx.font = `700 13px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('N', 0, -r - 3);
    ctx.restore();
  }
}

/** Compass point name for a bearing in degrees. */
export function compassPoint(deg: number): string {
  const names = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16]!;
}

/** Bearing (degrees) and distance (nautical miles) between two world points, through the chart mapping. */
export function bearingDistance(geo: ChartGeo, ax: number, az: number, bx: number, bz: number): { bearing: number; nm: number } {
  const bearing = ((Math.atan2(bx - ax, -(bz - az)) * 180) / Math.PI + 360) % 360;
  const nm = kmToNauticalMiles(distanceKm(geo.toLonLat(ax, az), geo.toLonLat(bx, bz)));
  return { bearing, nm };
}

/** The full-screen chart overlay with its interaction. */
export class Chart {
  readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly windEl: HTMLElement;
  private readonly posEl: HTMLElement;
  private view: View = { cx: 0, cz: 0, scale: 1 };
  private fitted = false;
  private openState = false;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private press: { x: number; y: number; t: number; moved: boolean; timer: number } | null = null;
  private pinch: { d: number; mx: number; my: number } | null = null;
  private last: ChartFrame | null = null;

  constructor(
    parent: HTMLElement,
    private readonly renderer: ChartRenderer,
    private readonly geo: ChartGeo,
    private readonly bounds: { x0: number; z0: number; x1: number; z1: number },
    private readonly onWaypoint: (w: { x: number; z: number } | null) => void,
  ) {
    const root = (this.root = document.createElement('section'));
    root.className = 'chart';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Navigation chart');
    root.hidden = true;
    root.innerHTML = `
      <canvas></canvas>
      <header class="chart-title"><h2>Chart of the South Pacific</h2><p>Sydney to Kiritimati · schematic, not for navigation</p></header>
      <aside class="chart-legend panel">
        <div class="chart-wind"></div>
        <div class="chart-pos"></div>
        <p class="chart-help">Click: set waypoint · Right-click / long-press: clear · Wheel or pinch: zoom · Drag: pan · <kbd>M</kbd> close</p>
      </aside>
      <footer class="chart-credit">Coastlines © OpenStreetMap contributors (ODbL), via Overture Maps</footer>`;
    parent.appendChild(root);
    this.canvas = root.querySelector('canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.windEl = root.querySelector('.chart-wind')!;
    this.posEl = root.querySelector('.chart-pos')!;
    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', this.onUp);
    this.canvas.addEventListener('pointercancel', this.onUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.onWaypoint(null);
    });
  }

  get isOpen(): boolean {
    return this.openState;
  }

  toggle(): void {
    this.openState = !this.openState;
    this.root.hidden = !this.openState;
    if (this.openState && !this.fitted) this.fit();
  }

  close(): void {
    if (this.openState) this.toggle();
  }

  /** Frame the whole voyage. */
  fit(): void {
    const w = innerWidth, h = innerHeight;
    const { x0, z0, x1, z1 } = this.bounds;
    const pad = 80;
    this.view = { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, scale: Math.min((w - pad * 2) / (x1 - x0), (h - pad * 2) / (z1 - z0)) };
    this.fitted = true;
  }

  render(f: ChartFrame): void {
    this.last = f;
    if (!this.openState) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.renderer.draw(this.ctx, w, h, this.view, f, { graticule: true, rose: true, labels: true, route: true, dpr });
    const windDeg = (f.wind.from * 180) / Math.PI;
    const wind = `Wind <strong>${compassPoint(windDeg)}</strong> · ${Math.round(f.wind.strength * TRADE_WIND_KNOTS)} kn`;
    if (this.windEl.innerHTML !== wind) this.windEl.innerHTML = wind;
    const ll = this.geo.toLonLat(f.boat.x, f.boat.z);
    const lon = toLon180(ll.lon360);
    const pos = `${Math.abs(ll.lat).toFixed(2)}° ${ll.lat >= 0 ? 'N' : 'S'} · ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
    if (this.posEl.textContent !== pos) this.posEl.textContent = pos;
  }

  private toWorld(sx: number, sy: number): { x: number; z: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: this.view.cx + (sx - r.left - r.width / 2) / this.view.scale, z: this.view.cz + (sy - r.top - r.height / 2) / this.view.scale };
  }

  private zoomAt(sx: number, sy: number, k: number): void {
    const before = this.toWorld(sx, sy);
    this.view.scale = Math.min(60, Math.max(0.05, this.view.scale * k));
    const after = this.toWorld(sx, sy);
    this.view.cx += before.x - after.x;
    this.view.cz += before.z - after.z;
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
  };

  private readonly onDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1 && e.button === 0) {
      const timer = window.setTimeout(() => {
        // Long-press (touch): clear the waypoint.
        if (this.press && !this.press.moved) {
          this.onWaypoint(null);
          this.press = null;
        }
      }, 550);
      this.press = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false, timer };
    } else {
      this.cancelPress();
      this.pinch = this.pinchState();
    }
  };

  private readonly onMove = (e: PointerEvent): void => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size >= 2 && this.pinch) {
      const now = this.pinchState()!;
      this.zoomAt(now.mx, now.my, now.d / this.pinch.d);
      this.view.cx -= (now.mx - this.pinch.mx) / this.view.scale;
      this.view.cz -= (now.my - this.pinch.my) / this.view.scale;
      this.pinch = now;
      return;
    }
    if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 5) {
      this.press.moved = true;
      window.clearTimeout(this.press.timer);
    }
    if (!this.press || this.press.moved) {
      this.view.cx -= (e.clientX - prev.x) / this.view.scale;
      this.view.cz -= (e.clientY - prev.y) / this.view.scale;
    }
  };

  private readonly onUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.press && !this.press.moved && e.type === 'pointerup' && performance.now() - this.press.t < 550) {
      this.onWaypoint(this.toWorld(e.clientX, e.clientY));
    }
    this.cancelPress();
    this.pinch = this.pointers.size >= 2 ? this.pinchState() : null;
  };

  private cancelPress(): void {
    if (this.press) window.clearTimeout(this.press.timer);
    this.press = null;
  }

  private pinchState(): { d: number; mx: number; my: number } | null {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return null;
    return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }

  /** Last frame drawn (used by the minimap when the chart is closed). */
  get frame(): ChartFrame | null {
    return this.last;
  }
}

/** Small boat-centred chart in the corner (Settings: minimap). */
export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private acc = 0;

  constructor(
    parent: HTMLElement,
    private readonly renderer: ChartRenderer,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'minimap panel';
    this.canvas.setAttribute('aria-hidden', 'true');
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  setVisible(v: boolean): void {
    this.canvas.hidden = !v;
  }

  /** Redraws at ~8 Hz: plenty for a map, cheap on mobile. */
  update(dt: number, f: ChartFrame): void {
    if (this.canvas.hidden) return;
    this.acc += dt;
    if (this.acc < 0.125) return;
    this.acc = 0;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.canvas.width !== Math.round(w * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.renderer.draw(this.ctx, w, h, { cx: f.boat.x, cz: f.boat.z, scale: w / 900 }, f, { graticule: false, rose: false, labels: false, route: true, dpr });
  }
}

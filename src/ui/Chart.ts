/**
 * Simple chart (M): every place outline from /world/index.json, its stops and
 * names, the test routes, and the player. Wheel zooms around the cursor, drag
 * pans, and the readout shows the lat/lon under the cursor (via WorldCoords).
 * With ?debug, a double-click teleports the boat (or the vehicle) there.
 *
 * Deliberately plain: a testing aid, not the final nautical chart.
 */
import type { WorldIndex } from '../world/data/format';
import { formatLatLon, type WorldCoords } from '../world/coords';
import { color } from '../style/palette';
import { el, setText } from './dom';

const css = (t: Parameters<typeof color>[0]): string => `#${color(t).getHexString()}`;
const MAX_SCALE = 2; // px per m: streets

/** Longest side of a place's bounds (local metres). */
const extent = (p: WorldIndex['places'][number]): number => Math.max(p.bounds[2] - p.bounds[0], p.bounds[3] - p.bounds[1]);

export interface ChartPlayer {
  x: number;
  z: number;
  heading: number;
}

export class Chart {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly readout: HTMLElement;
  private readonly ctx: CanvasRenderingContext2D;
  private cx = 0;
  private cz = 0;
  private scale = 0.002;
  private player: ChartPlayer = { x: 0, z: 0, heading: 0 };
  private drag: { x: number; y: number; cx: number; cz: number } | null = null;
  private dirty = true;

  constructor(
    parent: HTMLElement,
    private readonly index: WorldIndex,
    private readonly coords: WorldCoords,
    private readonly onTeleport: ((x: number, z: number) => void) | null,
  ) {
    this.root = el('div', { class: 'chart', hidden: '' });
    this.canvas = el('canvas');
    this.readout = el('div', { class: 'chart-pos' });
    const legend = el(
      'div',
      { class: 'chart-legend panel' },
      `<strong>Chart</strong><p class="chart-help">Wheel: zoom · drag: pan · <kbd>C</kbd>: centre on you · <kbd>M</kbd>: close${onTeleport ? '<br>Double-click: teleport (debug)' : ''}</p>`,
    );
    legend.appendChild(this.readout);
    this.root.append(this.canvas, legend);
    parent.appendChild(this.root);
    this.ctx = this.canvas.getContext('2d')!;

    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', () => (this.drag = null));
    this.canvas.addEventListener('dblclick', this.onDouble);
    window.addEventListener('keydown', this.onKey);
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  toggle(player: ChartPlayer): void {
    this.root.hidden = !this.root.hidden;
    if (this.open) {
      this.player = { ...player };
      this.centreOnPlayer();
      // Open framed on the nearest place (or 60 km of sea).
      let best = 60000;
      for (const p of this.index.places) {
        const d = Math.hypot(p.x - player.x, p.y - player.z) - extent(p) / 2;
        if (d < 5000) best = Math.min(best, Math.max(extent(p) * 1.3, 3000));
      }
      this.scale = Math.min(this.canvas.clientWidth, this.canvas.clientHeight) / best;
    }
  }

  /** Call every frame; draws only while open and when something changed. */
  update(player: ChartPlayer): void {
    if (!this.open) return;
    if (Math.hypot(player.x - this.player.x, player.z - this.player.z) * this.scale > 0.5 || player.heading !== this.player.heading) {
      this.player = { ...player };
      this.dirty = true;
    }
    const dpr = Math.min(window.devicePixelRatio, 2);
    const w = Math.round(this.canvas.clientWidth * dpr), h = Math.round(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.dirty = true;
    }
    if (this.dirty) this.draw(dpr);
  }

  private centreOnPlayer(): void {
    this.cx = this.player.x;
    this.cz = this.player.z;
    this.dirty = true;
  }

  private toWorld(px: number, py: number): { x: number; z: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: this.cx + (px - r.left - r.width / 2) / this.scale, z: this.cz + (py - r.top - r.height / 2) / this.scale };
  }

  private draw(dpr: number): void {
    this.dirty = false;
    const { ctx, canvas } = this;
    const s = this.scale * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = css('shallowWater');
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const tx = (x: number): number => (x - this.cx) * s + canvas.width / 2;
    const tz = (z: number): number => (z - this.cz) * s + canvas.height / 2;

    // Land.
    ctx.fillStyle = css('sand');
    ctx.strokeStyle = css('ink');
    ctx.lineWidth = 1.2 * dpr;
    for (const p of this.index.places) {
      for (const ring of p.outline) {
        ctx.beginPath();
        for (let i = 0; i < ring.length; i += 2) {
          const X = tx(p.x + ring[i]!), Y = tz(p.y + ring[i + 1]!);
          if (i === 0) ctx.moveTo(X, Y);
          else ctx.lineTo(X, Y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      if (p.lagoon) {
        ctx.fillStyle = css('shallowWater');
        ctx.beginPath();
        for (let i = 0; i < p.lagoon.length; i += 2) ctx.lineTo(tx(p.x + p.lagoon[i]!), tz(p.y + p.lagoon[i + 1]!));
        ctx.closePath();
        ctx.fill();
        // The reef reads as a dashed ring even when the islets are slivers.
        ctx.setLineDash([3 * dpr, 3 * dpr]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = css('sand');
      }
      // Places too small to see get a dot.
      if (extent(p) * s < 4) {
        ctx.beginPath();
        ctx.arc(tx(p.x), tz(p.y), 2.5 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Test routes.
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    for (const r of this.index.testRoutes) {
      ctx.strokeStyle = r.mode === 'boat' ? 'rgba(36,49,63,0.45)' : 'rgba(180,60,40,0.8)';
      ctx.beginPath();
      r.path.forEach(([x, z], i) => (i ? ctx.lineTo(tx(x), tz(z)) : ctx.moveTo(tx(x), tz(z))));
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Names: place names when zoomed out, stop names when zoomed in.
    ctx.textBaseline = 'middle';
    ctx.fillStyle = css('ink');
    const taken: Array<[number, number, number, number]> = [];
    const label = (text: string, X: number, Y: number): void => {
      const w = ctx.measureText(text).width, h = 14 * dpr;
      const box: [number, number, number, number] = [X, Y - h / 2, X + w, Y + h / 2];
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return;
      taken.push(box);
      ctx.fillText(text, X, Y);
    };
    for (const p of this.index.places) {
      const showStops = extent(p) * s > 220 * dpr;
      if (!showStops) {
        ctx.font = `600 ${12 * dpr}px system-ui, sans-serif`;
        label(p.name, tx(p.x) + 6 * dpr, tz(p.y));
        continue;
      }
      ctx.font = `${11 * dpr}px system-ui, sans-serif`;
      for (const st of p.stops) {
        const X = tx(p.x + st.x), Y = tz(p.y + st.y);
        if (X < -50 || Y < -50 || X > canvas.width + 50 || Y > canvas.height + 50) continue;
        ctx.beginPath();
        ctx.arc(X, Y, 3.5 * dpr, 0, Math.PI * 2);
        ctx.fill();
        label(st.name, X + 6 * dpr, Y);
      }
    }

    // Player: an arrow pointing along the heading (0 = north, clockwise).
    const X = tx(this.player.x), Y = tz(this.player.z);
    ctx.save();
    ctx.translate(X, Y);
    ctx.rotate(this.player.heading);
    ctx.fillStyle = '#d0402a';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, -11 * dpr);
    ctx.lineTo(7 * dpr, 8 * dpr);
    ctx.lineTo(0, 4 * dpr);
    ctx.lineTo(-7 * dpr, 8 * dpr);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Scale bar.
    const target = 120 / this.scale;
    const step = 10 ** Math.floor(Math.log10(target));
    const len = [5, 2, 1].map((k) => k * step).find((v) => v <= target) ?? step;
    const bx = 16 * dpr, by = canvas.height - 18 * dpr;
    ctx.strokeStyle = css('ink');
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + len * s, by);
    ctx.stroke();
    ctx.font = `${11 * dpr}px system-ui, sans-serif`;
    ctx.fillText(len >= 1000 ? `${len / 1000} km (game)` : `${len} m (game)`, bx, by - 10 * dpr);
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const before = this.toWorld(e.clientX, e.clientY);
    const [x0, y0, x1, y1] = this.index.bounds;
    const minScale = (0.8 * Math.min(this.canvas.clientWidth, this.canvas.clientHeight)) / Math.max(x1 - x0, y1 - y0);
    this.scale = Math.min(MAX_SCALE, Math.max(minScale, this.scale * Math.exp(-e.deltaY * 0.0015)));
    const after = this.toWorld(e.clientX, e.clientY);
    this.cx += before.x - after.x;
    this.cz += before.z - after.z;
    this.dirty = true;
  };

  private readonly onDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, cx: this.cx, cz: this.cz };
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (this.drag) {
      this.cx = this.drag.cx - (e.clientX - this.drag.x) / this.scale;
      this.cz = this.drag.cz - (e.clientY - this.drag.y) / this.scale;
      this.dirty = true;
    }
    const w = this.toWorld(e.clientX, e.clientY);
    const [x0, y0, x1, y1] = this.index.bounds;
    const inside = w.x > x0 - 5000 && w.x < x1 + 5000 && w.z > y0 - 5000 && w.z < y1 + 5000;
    setText(this.readout, `${inside ? formatLatLon(this.coords.gameToReal(w.x, w.z)) : 'off the map'}  ·  x ${Math.round(w.x)} y ${Math.round(w.z)}`);
  };

  private readonly onDouble = (e: MouseEvent): void => {
    if (!this.onTeleport) return;
    const w = this.toWorld(e.clientX, e.clientY);
    this.onTeleport(w.x, w.z);
    this.player = { ...this.player, x: w.x, z: w.z };
    this.dirty = true;
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (this.open && e.code === 'KeyC') this.centreOnPlayer();
  };

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }
}

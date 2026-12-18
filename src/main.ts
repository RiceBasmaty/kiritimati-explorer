import './styles/main.css';
import { Game } from './core/Game';
import type { QualityLevel } from './core/Quality';
import { applyCssPalette } from './style/palette';
import { PRESETS as TIMES_OF_DAY } from './style/timeOfDay';

function showFatal(message: string): void {
  const box = document.createElement('div');
  box.className = 'fatal';
  box.setAttribute('role', 'alert');
  box.innerHTML = `<h2>Pacific Passage couldn't start</h2><p></p>`;
  box.querySelector('p')!.textContent = message;
  document.body.appendChild(box);
}

function webglAvailable(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  applyCssPalette();
  const container = document.getElementById('app');
  if (!container) throw new Error('#app container missing');
  if (!webglAvailable()) {
    showFatal('Your browser or device does not support WebGL 2. Try an up-to-date Chrome, Edge, Firefox or Safari.');
    return;
  }
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');
  const quality = params.get('quality') as QualityLevel['name'] | null;
  const at = params.get('at');
  const tonemap = params.get('tonemap') === 'aces' ? 'aces' : undefined;
  const tod = TIMES_OF_DAY.find((t) => t.name === params.get('tod'));
  const game = new Game(container, { ...(tod ? { timeOfDay: tod } : {}), debug: params.has('debug') || params.has('perf'), skipTitle: !!shot, ...(quality ? { quality } : {}), ...(at ? { at } : {}), ...(tonemap ? { tonemap } : {}) });
  if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
  await game.init();
  document.body.classList.add('ready');

  if (shot) {
    // Photo mode is dev tooling: load it only when asked for.
    const { runPhotoMode } = await import('./dev/photoMode');
    await runPhotoMode(game, shot);
  }
  if (import.meta.hot) import.meta.hot.dispose(() => game.dispose());
}

boot().catch((err: unknown) => {
  console.error(err);
  showFatal(err instanceof Error ? err.message : String(err));
});

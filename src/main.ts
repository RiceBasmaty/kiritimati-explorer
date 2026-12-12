import './styles/main.css';
import { Game } from './core/Game';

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
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) throw new Error('#app container missing');
  if (!webglAvailable()) {
    showFatal('Your browser or device does not support WebGL 2. Try an up-to-date Chrome, Edge, Firefox or Safari.');
    return;
  }
  const debug = new URLSearchParams(location.search).has('debug');
  const game = new Game(container, { debug });
  if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
  await game.init();
  document.body.classList.add('ready');

  if (import.meta.hot) import.meta.hot.dispose(() => game.dispose());
}

boot().catch((err: unknown) => {
  console.error(err);
  showFatal(err instanceof Error ? err.message : String(err));
});

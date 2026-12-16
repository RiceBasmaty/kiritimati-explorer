/**
 * Loading progress on the boot splash (index.html): a thin bar and a label
 * such as "Sydney · 1.2 / 1.6 MB". Safe to call when the splash is gone.
 */
export function showLoadingProgress(loaded: number, total: number, label: string): void {
  const splash = document.querySelector<HTMLElement>('.boot-splash');
  if (!splash) return;
  let bar = splash.querySelector<HTMLElement>('.boot-progress');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'boot-progress';
    bar.setAttribute('role', 'progressbar');
    bar.innerHTML = '<div class="boot-progress-fill"></div><p class="boot-progress-label"></p>';
    splash.appendChild(bar);
  }
  const f = total > 0 ? Math.min(1, loaded / total) : 0;
  bar.setAttribute('aria-valuenow', String(Math.round(f * 100)));
  bar.querySelector<HTMLElement>('.boot-progress-fill')!.style.transform = `scaleX(${f})`;
  const mb = (n: number): string => (n / 1048576).toFixed(1);
  bar.querySelector<HTMLElement>('.boot-progress-label')!.textContent = total > 0 ? `Loading ${label} · ${mb(loaded)} / ${mb(total)} MB` : `Loading ${label}…`;
}

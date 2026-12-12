/**
 * In-game credits and data attributions. The geographic data licences
 * (ODbL, CC BY 4.0, Copernicus) require this attribution to be visible to
 * players; ATTRIBUTION.md holds the full text.
 */
import { $, el } from './dom';

const HTML = `
  <div class="credits-card panel">
    <h2>Credits &amp; data sources</h2>
    <section>
      <h3>Geography</h3>
      <ul>
        <li>Coastlines, reefs, water, land use, parks, trees and buildings: <strong>© OpenStreetMap contributors</strong>, available under the Open Database Licence (ODbL), distributed via <strong>Overture Maps Foundation</strong>.</li>
        <li>Land cover: ESA WorldCover 2021 (© ESA WorldCover project, CC BY 4.0), via Overture Maps.</li>
        <li>Terrain: Copernicus DEM GLO-30 and GLO-90. © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved.</li>
      </ul>
      <p class="fine">Islands are re-projected and rescaled for play (see the chart): shapes are real, distances between islands are not.</p>
    </section>
    <section>
      <h3>Software</h3>
      <ul>
        <li>three.js (MIT) · postprocessing (Zlib)</li>
      </ul>
    </section>
    <section>
      <h3>Art</h3>
      <p>Every model, the sky, water and colour grading are made procedurally in code. Landmarks are stylised interpretations, not replicas.</p>
    </section>
    <button class="btn primary" type="button" data-action="close">Close</button>
  </div>`;

export function showCredits(parent: HTMLElement): void {
  const root = el('div', { class: 'credits', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Credits' }, HTML);
  parent.appendChild(root);
  const close = (): void => {
    root.remove();
    window.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.code === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  root.addEventListener('click', (e) => e.target === root && close());
  const btn = $<HTMLButtonElement>(root, '[data-action="close"]');
  btn.addEventListener('click', close);
  btn.focus();
}

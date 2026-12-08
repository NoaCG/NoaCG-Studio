// An OGraf v1 Graphic in the shape of the community template packs: steps are numbered from 0,
// a relative move past the last step is refused with a 4xx (the pack's own choice; the standard
// lets a Graphic answer either way), and data arrives whole on every update.
import { reveal } from './lib/reveal.js';

const STEPS = 2;

class HeadlineDetail extends HTMLElement {
  async load(params) {
    this.innerHTML = '<div class="card" data-probe data-on="false" data-step="none"><h1 class="headline" style="opacity:0"></h1><p class="detail" style="opacity:0"></p></div>';
    this.card = this.querySelector('.card');
    this.step = -1;
    this.apply(params.data || {});
    return { statusCode: 200 };
  }

  apply(data) {
    if (typeof data.headline === 'string') this.querySelector('.headline').textContent = data.headline;
    if (typeof data.detail === 'string') this.querySelector('.detail').textContent = data.detail;
    this.card.dataset.text = this.querySelector('.headline').textContent;
  }

  show(step, skip) {
    this.step = step;
    this.card.dataset.on = 'true';
    this.card.dataset.step = String(step);
    this.card.dataset.skipped = String(!!skip);
    reveal(this.querySelector('.headline'), step >= 0, 300, skip);
    reveal(this.querySelector('.detail'), step >= 1, 300, skip);
  }

  async playAction(params) {
    const p = params || {};
    const target = typeof p.goto === 'number' ? p.goto : this.step + (p.delta ?? 1);
    if (target < 0 || target >= STEPS) return { statusCode: 400, statusMessage: `no step ${target}` };
    this.show(target, p.skipAnimation);
    return { statusCode: 200, currentStep: target };
  }

  async stopAction(params) {
    this.step = -1;
    this.card.dataset.on = 'false';
    this.card.dataset.step = 'none';
    reveal(this.querySelector('.headline'), false, 200, params && params.skipAnimation);
    reveal(this.querySelector('.detail'), false, 200, params && params.skipAnimation);
    return { statusCode: 200 };
  }

  async updateAction(params) {
    this.apply((params && params.data) || {});
    return { statusCode: 200 };
  }

  async customAction() {
    return { statusCode: 404 };
  }

  async dispose() {
    // Says so to the page, so a test can see whether a renderer ever calls it.
    parent.postMessage({ type: 'interop-dispose' }, '*');
    this.innerHTML = '';
    return { statusCode: 200 };
  }
}

export default HeadlineDetail;

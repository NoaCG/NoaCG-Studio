// Generated in the shape of Lottie-to-OGraf exporters: the animation is a sealed JSON file, its
// underscore layers are the fields, `start` and `stop` comp markers are the in and the out. Any
// play, a relative move included, plays `start` again and answers step 0: such exporters treat
// every playAction as a Take.
import { MiniLottie } from './lib/mini-lottie.mjs';

export default class LottieTitle extends HTMLElement {
  async load(params) {
    const data = await (await fetch(new URL('./animation.json', import.meta.url))).json();
    this.innerHTML = `<svg class="lottie" data-probe data-on="false" viewBox="0 0 ${data.w} ${data.h}" width="${data.w}" height="${data.h}"></svg>`;
    this.svgEl = this.querySelector('svg');
    this.anim = new MiniLottie(this.svgEl, data, (frame) => {
      this.svgEl.dataset.frame = String(frame);
      this.svgEl.dataset.text = this.svgEl.querySelector('text').textContent;
    });
    const headline = (params.data || {})._headline;
    if (typeof headline === 'string') this.anim.setText('_headline', headline);
    return { statusCode: 200 };
  }

  async playAction(params) {
    const p = params || {};
    this.svgEl.dataset.on = 'true';
    this.svgEl.dataset.skipped = String(!!p.skipAnimation);
    this.anim.playSegment('start', p.skipAnimation);
    return { statusCode: 200, currentStep: 0 };
  }

  async stopAction(params) {
    this.svgEl.dataset.on = 'false';
    this.anim.playSegment('stop', params && params.skipAnimation);
    return { statusCode: 200 };
  }

  async updateAction(params) {
    const headline = ((params && params.data) || {})._headline;
    if (typeof headline === 'string') this.anim.setText('_headline', headline);
    return { statusCode: 200 };
  }

  async customAction() {
    return { statusCode: 404 };
  }

  async dispose() {
    // Says so to the page, so a test can see whether a renderer ever calls it.
    parent.postMessage({ type: 'interop-dispose' }, '*');
    this.anim.destroy();
    return { statusCode: 200 };
  }
}

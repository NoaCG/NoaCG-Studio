// Generated in the shape of a marker-driven exporter: step 0 plays `start` and then repeats
// `loop` for as long as it is on step 0; step 1 plays `next` and holds; a move past step 1 plays
// `stop` and answers with no step, as the standard asks of a Graphic that has played to its end.
import { MarkerPlayer } from './lib/runtime.mjs';

export default class LiveBug extends HTMLElement {
  async load(params) {
    const timeline = await (await fetch(new URL('./timeline.json', import.meta.url))).json();
    this.innerHTML = '<div class="bug" data-probe data-on="false" data-loop="stopped" data-loops="0"><span class="label"></span></div>';
    this.bug = this.querySelector('.bug');
    this.loops = 0;
    this.player = new MarkerPlayer(timeline, (frame, wrapped) => {
      if (wrapped) this.bug.dataset.loops = String(++this.loops);
      this.bug.dataset.frame = String(frame);
      this.bug.dataset.loop = this.player && this.player.running && this.segment === 'loop' ? 'running' : 'stopped';
    });
    this.step = -1;
    this.label((params.data || {})._label);
    return { statusCode: 200 };
  }

  label(text) {
    if (typeof text === 'string') this.querySelector('.label').textContent = text;
    this.bug.dataset.text = this.querySelector('.label').textContent;
  }

  run(name, skip, then) {
    this.segment = name;
    this.player.play(name, skip, then);
    this.bug.dataset.loop = this.player.running && this.segment === 'loop' ? 'running' : 'stopped';
  }

  async playAction(params) {
    const p = params || {};
    const target = typeof p.goto === 'number' ? p.goto : this.step + (p.delta ?? 1);
    this.bug.dataset.skipped = String(!!p.skipAnimation);
    if (target >= 2) {
      this.step = -1;
      this.run('stop', p.skipAnimation);
      this.bug.dataset.on = 'false';
      this.bug.dataset.step = 'none';
      return { statusCode: 200 };
    }
    this.step = target;
    this.bug.dataset.on = 'true';
    if (target === 0) {
      // The pulse follows the in, and belongs to step 0 alone.
      this.run('start', p.skipAnimation, () => this.run('loop'));
    } else {
      this.run('next', p.skipAnimation);
    }
    this.bug.dataset.step = String(target);
    return { statusCode: 200, currentStep: target };
  }

  async stopAction(params) {
    this.step = -1;
    this.run('stop', params && params.skipAnimation);
    this.bug.dataset.on = 'false';
    this.bug.dataset.step = 'none';
    return { statusCode: 200 };
  }

  async updateAction(params) {
    this.label(((params && params.data) || {})._label);
    return { statusCode: 200 };
  }

  async customAction() {
    return { statusCode: 404 };
  }

  async dispose() {
    // Says so to the page, so a test can see whether a renderer ever calls it.
    parent.postMessage({ type: 'interop-dispose' }, '*');
    this.player.halt();
    this.innerHTML = '';
    return { statusCode: 200 };
  }
}

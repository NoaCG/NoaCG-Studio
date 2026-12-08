// A hand-written OGraf v1 Graphic laid out in fixed 1920x1080 pixels, as many third-party
// graphics are. Each corner holds a 120px square of its own colour, so a picture of the output
// shows whether the whole frame arrived: on a 1280x720 output, scaled, each square is 80px.
const STYLE = `
  .frame { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; opacity: 0; }
  .frame[data-on="true"] { opacity: 1; }
  .sq { position: absolute; width: 120px; height: 120px; }
  .tl { left: 0; top: 0; background: rgb(255, 0, 0); }
  .tr { right: 0; top: 0; background: rgb(0, 255, 0); }
  .bl { left: 0; bottom: 0; background: rgb(0, 0, 255); }
  .br { right: 0; bottom: 0; background: rgb(255, 255, 0); }
  .caption { position: absolute; left: 160px; bottom: 160px; font: 700 64px/1 sans-serif; color: #fff; }
`;

export default class FullFrame extends HTMLElement {
  async load(params) {
    const style = document.createElement('style');
    style.textContent = STYLE;
    this.appendChild(style);
    const frame = document.createElement('div');
    frame.className = 'frame';
    frame.dataset.on = 'false';
    frame.innerHTML = '<div class="sq tl"></div><div class="sq tr"></div><div class="sq bl"></div><div class="sq br"></div><div class="caption"></div>';
    this.appendChild(frame);
    this._frame = frame;
    this._caption = String((params && params.data && params.data.caption) || 'Hello');
    frame.querySelector('.caption').textContent = this._caption;
    return { statusCode: 200 };
  }

  async dispose() {
    this.innerHTML = '';
    this._frame = null;
    return { statusCode: 200 };
  }

  async playAction() {
    if (!this._frame) return { statusCode: 409, statusMessage: 'not loaded' };
    this._frame.dataset.on = 'true';
    return { statusCode: 200, currentStep: 0 };
  }

  async stopAction() {
    if (!this._frame) return { statusCode: 409, statusMessage: 'not loaded' };
    this._frame.dataset.on = 'false';
    return { statusCode: 200 };
  }

  async updateAction(params) {
    if (!this._frame) return { statusCode: 409, statusMessage: 'not loaded' };
    const caption = params && params.data && params.data.caption;
    if (typeof caption === 'string') this._frame.querySelector('.caption').textContent = caption;
    return { statusCode: 200 };
  }

  async customAction() {
    return { statusCode: 400, statusMessage: 'no custom actions' };
  }
}

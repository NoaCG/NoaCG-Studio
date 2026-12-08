// An OGraf v1 Graphic in the shape of the EBU examples: the class is the default export, it draws
// into an open shadow root, and its font is a file in the package loaded relative to this module.
const FONT = new URL('./fonts/interop-block.ttf', import.meta.url).href;
const STYLE = `
  .strap { position: absolute; left: 120px; bottom: 120px; opacity: 0; transition: opacity 400ms linear; }
  .strap[data-on="true"] { opacity: 1; }
  .name { font: 40px "Interop Block", monospace; color: #fff; white-space: pre; }
  .role { font: 24px sans-serif; color: #ddd; }
`;

export default class NameStrap extends HTMLElement {
  async load(params) {
    const root = this.attachShadow({ mode: 'open' });
    const face = new FontFace('Interop Block', `url(${FONT})`);
    let font = 'loaded';
    try {
      document.fonts.add(await face.load());
    } catch {
      font = 'missing';
    }
    root.innerHTML = `<style>${STYLE}</style><div class="strap" data-probe data-on="false" data-font="${font}"><span class="name"></span><div class="role"></div></div>`;
    this._strap = root.querySelector('.strap');
    this._set(params.data || {});
    return { statusCode: 200 };
  }

  _set(data) {
    if (typeof data.name === 'string') this._strap.querySelector('.name').textContent = data.name;
    if (typeof data.role === 'string') this._strap.querySelector('.role').textContent = data.role;
    // Measured once laid out: one em per character in this font, never in a fallback.
    this._strap.dataset.width = String(Math.round(this._strap.querySelector('.name').getBoundingClientRect().width));
    this._strap.dataset.text = this._strap.querySelector('.name').textContent;
  }

  async dispose() {
    this.shadowRoot.innerHTML = '';
    return { statusCode: 200 };
  }

  async updateAction(params) {
    this._set((params && params.data) || {});
    return { statusCode: 200 };
  }

  async playAction(params) {
    const p = params || {};
    // One step: any move past it plays the strap out and says so by naming no step.
    if ((p.delta ?? 0) > 0) {
      this._strap.dataset.on = 'false';
      return { statusCode: 200 };
    }
    this._strap.style.transition = p.skipAnimation ? 'none' : '';
    this._strap.dataset.skipped = String(!!p.skipAnimation);
    this._strap.dataset.on = 'true';
    return { statusCode: 200, currentStep: 0 };
  }

  async stopAction(params) {
    this._strap.style.transition = params && params.skipAnimation ? 'none' : '';
    this._strap.dataset.on = 'false';
    return { statusCode: 200 };
  }

  async customAction() {
    return { statusCode: 404, statusMessage: 'no custom actions' };
  }
}

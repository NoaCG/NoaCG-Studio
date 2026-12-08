// A data-driven table in the shape chart and table exporters write: the rows are nested data, the
// Graphic pages through them two at a time, and its step count is however many pages the data
// makes (stepCount -1), so only the Graphic knows where the end is.
const PER_PAGE = 2;

export default class Standings extends HTMLElement {
  async load(params) {
    this.innerHTML = '<section class="table" data-probe data-on="false" data-page="none"><h2></h2><table><tbody></tbody></table></section>';
    this.table = this.querySelector('.table');
    this.rows = [];
    this.page = -1;
    this.take(params.data || {});
    return { statusCode: 200 };
  }

  take(data) {
    if (typeof data.title === 'string') this.querySelector('h2').textContent = data.title;
    if (Array.isArray(data.rows)) this.rows = data.rows;
    this.table.dataset.text = this.querySelector('h2').textContent;
    this.table.dataset.pages = String(this.pages());
    this.draw();
  }

  pages() {
    return Math.max(1, Math.ceil(this.rows.length / PER_PAGE));
  }

  draw() {
    const shown = this.page < 0 ? [] : this.rows.slice(this.page * PER_PAGE, this.page * PER_PAGE + PER_PAGE);
    const body = this.querySelector('tbody');
    body.textContent = '';
    for (const row of shown) {
      const tr = document.createElement('tr');
      const name = document.createElement('th');
      name.textContent = String(row.team ?? '');
      tr.appendChild(name);
      for (const cell of Array.isArray(row.cells) ? row.cells : []) {
        const td = document.createElement('td');
        td.textContent = String(cell.value ?? '');
        td.style.color = /^#[0-9a-fA-F]{6}$/.test(cell.colour) ? cell.colour : '#ffffff';
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
    this.table.dataset.shown = shown.map((r) => `${r.team}:${(r.cells || []).map((c) => c.value).join('/')}`).join(',');
  }

  async playAction(params) {
    const p = params || {};
    const target = typeof p.goto === 'number' ? p.goto : this.page + (p.delta ?? 1);
    this.table.dataset.skipped = String(!!p.skipAnimation);
    if (target >= this.pages()) {
      this.page = -1;
      this.table.dataset.on = 'false';
      this.table.dataset.page = 'none';
      this.draw();
      return { statusCode: 200 };
    }
    this.page = Math.max(0, target);
    this.table.dataset.on = 'true';
    this.table.dataset.page = String(this.page);
    this.draw();
    return { statusCode: 200, currentStep: this.page };
  }

  async stopAction() {
    this.page = -1;
    this.table.dataset.on = 'false';
    this.table.dataset.page = 'none';
    this.draw();
    return { statusCode: 200 };
  }

  async updateAction(params) {
    this.take((params && params.data) || {});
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

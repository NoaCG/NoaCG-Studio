// The /ograf STARTERS page (ograf.html) — vanilla TS, no React, the join/output pattern.
//
// The page's card copy is STATIC in ograf.html (crawlable without this module); this module
// enhances every [data-starter] card with a live preview and a working download. The download
// is built by the REAL exporter at click time — `ografTarget.build()` on `variant.create()` —
// so a starter can never drift from what the product exports, and every package passes the
// same EBU-schema gate (`addOgrafPackage`) on its way out. The one addition over an ordinary
// export is GUIDE.md (./guide.ts), the modification walkthrough the starters exist for.
//
// The card names a design by its CATALOG NAME (data-starter), resolved through ./starters.ts,
// which imports those six designs and not the whole catalog. A catalog rename would strand a
// card, so an unresolved name shows an honest note instead of a dead button — and
// e2e/ograf-starters.spec.ts fails the build when a card and the catalog disagree. The exporter
// and its package code load on the first download click, not with the page.

import type { TemplateVariant } from '../model/wizard';
import type { SpxTemplate } from '../model/types';
import { composeDocument } from '../preview/composeDocument';
import { frameGraphic, framingTransform, type GraphicBox } from '../preview/frameGraphic';
import { PREVIEW_BOX_TYPE, postPreviewCmd, type PreviewCmd } from '../preview/previewProtocol';
import { slug } from '../model/slug';
import { starterGuideMd } from './guide';
import { STARTERS } from './starters';
import { installE2eModules } from '../app/e2eModules';

// Browser specs reach this page's modules through window.__noacgImport (src/app/e2eModules.ts).
installE2eModules();

/** The preview's settle data: the graphic's own field defaults — the GraphicThumb recipe,
 *  without the store around it. */
function defaultData(template: SpxTemplate): string {
  const merged: Record<string, string> = {};
  for (const f of template.fields) {
    if (f.ftype === 'button') continue;
    merged[f.field] = String(f.value ?? '');
  }
  return JSON.stringify(merged);
}

/** A sandboxed frame for the graphic, framed on the graphic rather than on its canvas. */
function mountFrame(host: HTMLElement, template: SpxTemplate, srcdoc: string): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  // Generated template code runs sandboxed exactly as every in-app preview does — scripts
  // only, opaque origin (the bundled /fonts responses carry CORS for this).
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('title', `${template.name} preview`);
  frame.srcdoc = srcdoc;
  frame.style.width = `${template.resolution.width}px`;
  frame.style.height = `${template.resolution.height}px`;
  // FRAMED ON THE GRAPHIC, not on the canvas (preview/frameGraphic.ts — the MiniPreview /
  // GraphicThumb rule): a strap or a corner bug is a sliver of a 1920×1080 frame, and the
  // whole-canvas view made six starters read as five empty tiles. The settled document posts
  // its own box back (composeDocument settleWithData); until then, whole canvas.
  let box: GraphicBox | null = null;
  const fit = () => {
    frame.style.transform = framingTransform(
      frameGraphic(box, template.resolution, { w: host.clientWidth, h: host.clientHeight }),
    );
  };
  window.addEventListener('message', (ev) => {
    if (ev.source !== frame.contentWindow) return;
    const msg = ev.data as { type?: string; x?: number; y?: number; w?: number; h?: number };
    if (msg?.type === PREVIEW_BOX_TYPE && typeof msg.w === 'number' && msg.w > 0) {
      box = { x: msg.x ?? 0, y: msg.y ?? 0, w: msg.w, h: msg.h ?? 0 };
      fit();
    }
  });
  host.appendChild(frame);
  fit();
  new ResizeObserver(fit).observe(host);
  return frame;
}

/** The exporter, fetched when a visitor reaches for a download rather than with the page. */
const loadExporter = () => import('../export/targets/ograf');

async function downloadStarter(variant: TemplateVariant, note: HTMLElement, create = () => variant.create()): Promise<void> {
  note.textContent = 'Building and validating the package…';
  const exporter = await loadExporter().catch(() => null);
  if (!exporter) {
    // After a deploy the chunk this page was built with is gone.
    note.textContent = 'This page is out of date. Reload it to download.';
    return;
  }
  const { ografTarget } = exporter;
  try {
    const template = create();
    // Live intent: every starter must download, and the post-production gate rightly refuses
    // content-driven motion (the ticker). A user who wants the non-real-time flavour exports
    // from the studio, where the intent is a choice.
    const zip = await ografTarget.build(template, { graphicUsage: 'live' });
    zip.file(`${slug(template.name)}/GUIDE.md`, starterGuideMd(template));
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug(template.name)}-ograf.zip`;
    a.click();
    URL.revokeObjectURL(url);
    note.textContent = 'Validated against the EBU OGraf v1 schema before download.';
  } catch (e) {
    // An export refusal is a NoaCG defect on this page — the starters are ours, curated.
    note.textContent = `This package could not be built: ${e instanceof Error ? e.message : String(e)}`;
  }
}

function enhanceCard(card: HTMLElement): void {
  const name = card.dataset.starter ?? '';
  const note = card.querySelector<HTMLElement>('[data-note]');
  const button = card.querySelector<HTMLButtonElement>('[data-download]');
  const customize = card.querySelector<HTMLAnchorElement>('[data-customize]');
  const preview = card.querySelector<HTMLElement>('[data-preview]');
  const variant = STARTERS.get(name);
  if (!variant) {
    if (note) note.textContent = `“${name}” is not available — this card is out of date.`;
    return;
  }
  if (customize) customize.href = `/app#/new/${encodeURIComponent(variant.id)}`;
  if (preview) {
    const template = variant.create();
    mountFrame(preview, template, composeDocument(template, { settleWithData: defaultData(template) }));
  }
  if (button) armDownload(button, () => downloadStarter(variant, note ?? document.createElement('p')));
}

/** The example at the top of the page: Hairline with the visitor's own words, driven by the
 *  three actions every OGraf controller has. Typing changes nothing on air until Update, as in
 *  a real controller. */
function enhanceExample(root: HTMLElement): void {
  const host = root.querySelector<HTMLElement>('[data-example-preview]');
  const form = root.querySelector<HTMLFormElement>('form');
  const play = root.querySelector<HTMLButtonElement>('[data-example-play]');
  const update = root.querySelector<HTMLButtonElement>('[data-example-update]');
  const clear = root.querySelector<HTMLButtonElement>('[data-example-clear]');
  const download = root.querySelector<HTMLButtonElement>('[data-example-download]');
  const note = root.querySelector<HTMLElement>('[data-example-note]');
  const variant = STARTERS.get('Hairline');
  if (!host || !form || !play || !update || !clear || !download || !note || !variant) return;

  const template = variant.create();
  const inputs = [...form.querySelectorAll<HTMLInputElement>('input[name]')];
  for (const input of inputs) {
    input.value = String(template.fields.find((f) => f.field === input.name)?.value ?? '');
    input.disabled = false;
  }
  const values = () => Object.fromEntries(inputs.map((i) => [i.name, i.value]));

  const frame = mountFrame(host, template, composeDocument(template, { liveControl: true }));
  const send = (cmd: PreviewCmd) => postPreviewCmd(frame.contentWindow, cmd);
  /** What is on air, or null when nothing is. */
  let onAir: string | null = null;
  const refresh = () => {
    play.disabled = onAir !== null;
    update.disabled = onAir === null || onAir === JSON.stringify(values());
    clear.disabled = onAir === null;
  };
  // The page opens on the finished caption, so there is something to look at before a press.
  frame.addEventListener('load', () => {
    onAir = JSON.stringify(values());
    send({ cmd: 'settle', data: onAir });
    refresh();
  }, { once: true });

  form.addEventListener('input', refresh);
  play.addEventListener('click', () => {
    onAir = JSON.stringify(values());
    send({ cmd: 'play', data: onAir });
    refresh();
  });
  // Update is the form's submit button, so Enter in a field sends the change too.
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (onAir === null) return;
    onAir = JSON.stringify(values());
    send({ cmd: 'update', data: onAir });
    send({ cmd: 'measure' });
    refresh();
  });
  clear.addEventListener('click', () => {
    onAir = null;
    send({ cmd: 'stop' });
    refresh();
  });
  // The typed words go in the way the wizard's do, as the design's own lines.
  armDownload(download, () => {
    const typed = values();
    const lines = variant.suggestedLines.map((line, i) => ({ ...line, sample: typed[`f${i}`] ?? line.sample }));
    return downloadStarter(variant, note, () => variant.create({ lines }));
  });
}

function armDownload(button: HTMLButtonElement, run: () => Promise<void>): void {
  button.disabled = false;
  const warm = () => void loadExporter().catch(() => {});
  button.addEventListener('pointerenter', warm, { once: true });
  button.addEventListener('focus', warm, { once: true });
  button.addEventListener('click', () => {
    button.disabled = true;
    void run().finally(() => {
      button.disabled = false;
    });
  });
}

for (const root of document.querySelectorAll<HTMLElement>('[data-example]')) enhanceExample(root);
for (const card of document.querySelectorAll<HTMLElement>('[data-starter]')) enhanceCard(card);

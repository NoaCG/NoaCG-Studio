// The page `noacg preview` serves: the graphic over a ground, and the package's own generated
// control panel beside it. It has no controls of its own for fields or playout. The panel is the
// one NoaCG generated for this graphic, so what a person presses here is what an operator gets
// (docs/work-specs/graphic-creator-in-claude-code/spec.md, decision 6).
//
// The page cannot reach into either frame: they live on a second origin (./server.ts). It only
// sizes them, paints the ground behind the graphic, and reloads a frame when its files change.
// A reloaded graphic announces itself on the control channel and the panel replays the field
// values and the state it was in, so an edit shows without losing where the person was.

import { CHECKER, GROUND_PLATES } from '../screenshot.js';

export interface PreviewPageConfig {
  name: string;
  width: number;
  height: number;
  graphicUrl: string;
  /** Null when the package has no generated panel yet (it was never validated). */
  panelUrl: string | null;
  /** Sources edited after the last `noacg validate`: the panel is from that check. */
  edited: boolean;
}

/** The grounds a graphic is looked at over, the same ones `noacg screenshot --background` paints. */
const GROUNDS: Array<{ id: string; label: string; css: string }> = [
  { id: 'checker', label: 'Transparent', css: CHECKER },
  { id: 'video', label: 'Video', css: GROUND_PLATES.video },
  { id: 'light', label: 'Bright video', css: GROUND_PLATES.light },
  { id: 'black', label: 'Black', css: '#000' },
];

/** What a framed package may do that a browser denies a frame from another origin by default. The
 *  NoaCG runtime releases its sound on `unload`, and a graphic with sound plays it on the Take: on
 *  air it is the top document and has both. Without this the console fills with refusals that read
 *  like faults in the graphic. */
export const FRAME_FEATURES = ['unload', 'autoplay'] as const;
const FRAME_ALLOW = `allow="${FRAME_FEATURES.join('; ')}"`;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Runs in the page. It is written here as a function and sent as its own source text, so it is
 * type-checked with the rest of the CLI; it therefore uses nothing from outside its own body.
 */
function previewClient(config: { width: number; height: number; grounds: Record<string, string> }): void {
  const byId = (id: string) => document.getElementById(id) as HTMLElement;
  const stage = byId('stage');
  const holder = byId('holder');
  const canvas = byId('canvas');
  const ground = byId('ground');
  const graphic = byId('graphic') as HTMLIFrameElement;
  const panel = document.getElementById('panel') as HTMLIFrameElement | null;

  // The graphic keeps its authored pixel size and is scaled as one picture, so a 1920 frame in a
  // narrow pane is the same layout an output shows, only smaller.
  const fit = () => {
    const pad = 16;
    const scale = Math.max(0.05, Math.min((stage.clientWidth - pad * 2) / config.width, (stage.clientHeight - pad * 2) / config.height));
    canvas.style.transform = `scale(${scale})`;
    holder.style.width = `${Math.round(config.width * scale)}px`;
    holder.style.height = `${Math.round(config.height * scale)}px`;
  };
  new ResizeObserver(fit).observe(stage);
  fit();

  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-ground]'));
  const paint = (id: string) => {
    const known = config.grounds[id] ? id : 'checker';
    ground.style.background = config.grounds[known];
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.ground === known));
    try {
      localStorage.setItem('noacg-preview-ground', known);
    } catch {
      // Storage refused: the choice lasts for this visit.
    }
  };
  for (const button of buttons) {
    button.style.background = config.grounds[button.dataset.ground ?? ''];
    button.addEventListener('click', () => paint(button.dataset.ground ?? 'checker'));
  }
  let saved = 'checker';
  try {
    saved = localStorage.getItem('noacg-preview-ground') ?? 'checker';
  } catch {
    // As above.
  }
  paint(saved);

  const edited = byId('edited');
  const lost = byId('lost');
  // Setting a frame's address to itself loads it again; the server sends nothing cacheable.
  const reload = (frame: HTMLIFrameElement | null) => {
    if (frame) frame.src = String(frame.getAttribute('src'));
  };

  let lostTimer = 0;
  let wasLost = false;
  const events = new EventSource('/events');
  events.onopen = () => {
    clearTimeout(lostTimer);
    lost.hidden = true;
    // Back after the server was restarted: everything on screen is from before.
    if (wasLost) location.reload();
  };
  events.onerror = () => {
    clearTimeout(lostTimer);
    lostTimer = window.setTimeout(() => {
      wasLost = true;
      lost.hidden = false;
    }, 3000);
  };
  events.onmessage = (message) => {
    const change = JSON.parse(String(message.data)) as { graphic: boolean; panel: boolean; edited: boolean; page: boolean };
    edited.hidden = !change.edited;
    // A new size, name or file for the graphic, or the first panel a validate writes, changes the
    // page's own layout. The panel keeps its values and state across the reload (it stores them).
    if (change.page || (change.panel && !panel)) return location.reload();
    if (change.graphic) reload(graphic);
    if (change.panel) reload(panel);
  };
}

export function previewPage(config: PreviewPageConfig): string {
  const grounds = Object.fromEntries(GROUNDS.map((g) => [g.id, g.css]));
  const data = JSON.stringify({ width: config.width, height: config.height, grounds }).replace(/</g, '\\u003c');
  const name = escapeHtml(config.name);
  const side = config.panelUrl
    ? `<iframe id="panel" title="Controls" ${FRAME_ALLOW} src="${escapeHtml(config.panelUrl)}"></iframe>`
    : `<p class="empty">Run <code>noacg validate</code> on this folder to get its controls.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} · preview</title>
<style>
  /* The control panel's own palette (src/control/controlPanelHtml.ts), so the two read as one page.
     No color-scheme here: a frame whose scheme differs from its page is given an opaque backdrop,
     and the graphic has to stay see-through over the ground. */
  :root { --bg:#10141b; --deep:#0a0d12; --line:#2a3444; --text:#e8ecf2; --dim:#8b95a5; --accent:#3aa0ff; --w:${config.width}; --h:${config.height}; }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.4 system-ui, sans-serif; display: flex; flex-direction: column; }
  header { flex: none; height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--line); }
  h1 { margin: 0; font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  #edited { flex: none; font-size: 12px; color: #e8b34a; white-space: nowrap; }
  .grounds { margin-left: auto; flex: none; display: flex; gap: 6px; }
  .grounds button { width: 22px; height: 22px; padding: 0; border: 1px solid var(--line); border-radius: 5px; cursor: pointer; background-size: cover; }
  .grounds button[data-ground="checker"] { background-size: 11px 11px !important; }
  .grounds button:hover { border-color: var(--dim); }
  .grounds button[aria-pressed="true"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .grounds button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  #layout { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  /* Narrow (a side pane): the graphic on top at the height its shape needs, the panel under it. */
  #stage { flex: none; height: min(58vh, calc((100vw - 32px) * var(--h) / var(--w) + 32px)); background: var(--deep); display: flex; align-items: center; justify-content: center; overflow: hidden; }
  #holder { position: relative; flex: none; outline: 1px solid var(--line); }
  #canvas { position: absolute; left: 0; top: 0; width: calc(var(--w) * 1px); height: calc(var(--h) * 1px); transform-origin: 0 0; }
  #ground, #graphic { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
  #side { flex: 1; min-height: 240px; border-top: 1px solid var(--line); display: flex; }
  #panel { flex: 1; width: 100%; border: 0; background: var(--bg); }
  .empty { margin: auto; padding: 24px; color: var(--dim); text-align: center; }
  code { font: 13px ui-monospace, Consolas, monospace; color: var(--text); }
  #lost { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); padding: 8px 14px; border-radius: 8px; background: #3a1d22; border: 1px solid #ef4444; font-size: 13px; white-space: nowrap; }
  [hidden] { display: none !important; }
  @media (min-width: 1200px) {
    #layout { flex-direction: row; }
    #stage { flex: 1; min-width: 0; height: auto; }
    #side { flex: none; width: 520px; border-top: 0; border-left: 1px solid var(--line); }
  }
</style>
</head>
<body>
<header>
  <h1>${name}</h1>
  <span id="edited"${config.edited ? '' : ' hidden'}>Edited since last check</span>
  <div class="grounds" role="group" aria-label="Background">
    ${GROUNDS.map((g) => `<button type="button" data-ground="${g.id}" title="${g.label}" aria-label="${g.label}" aria-pressed="false"></button>`).join('\n    ')}
  </div>
</header>
<div id="layout">
  <section id="stage" aria-label="Graphic">
    <div id="holder"><div id="canvas"><div id="ground"></div><iframe id="graphic" title="Graphic" ${FRAME_ALLOW} src="${escapeHtml(config.graphicUrl)}"></iframe></div></div>
  </section>
  <aside id="side" aria-label="Controls">${side}</aside>
</div>
<div id="lost" role="status" hidden>Preview stopped. Run <code>noacg preview</code> again.</div>
<script>(${previewClient.toString()})(${data});</script>
</body>
</html>
`;
}

// `noacg screenshot --panel`: the graphic's own operator panel as a picture. The exported
// controlpanel.html is opened beside the graphic, on one origin, so the two talk over their
// BroadcastChannel as they do on air, and every op is pressed ON THE PANEL. What the picture shows
// is therefore what an operator meets: which buttons are greyed, and the figures a press moved.

import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { launchBrowser, newBenchContext, withTimeout } from './browser.js';
import type { BridgeClient, SpxTemplate } from './bridgeClient.js';
import { serveFiles } from './ografBench.js';
import { UsageError } from './output.js';
import { parseOps, type FrameOp } from './screenshot.js';
import { packageEntries } from './workspace.js';
import { writeWholeFile } from './wholeFile.js';

const PANEL = 'controlpanel.html';
/** The panel's card is 640 px wide at most. */
const PANEL_WIDTH = 720;
/** The graphic answers a message at once; this is for a slow machine. */
const PRESS_MS = 400;
/** The panel holds back which choice is on air for 1.5 s after a press. */
const SETTLE_MS = 1700;
/** The panel runs in real time, so a wait costs its whole length. */
const MAX_WAIT_MS = 20_000;

export interface PanelShot {
  ran: string[];
  /** The buttons an operator could not press at the shutter. */
  greyed: string[];
  /** The numbers the panel shows, by field: a goal's +1 is counted here, on the panel. */
  numbers: Record<string, string>;
  /** What was asked for and could not be done on the panel, one line each. */
  notes: string[];
}

export async function shootPanel(
  bridge: BridgeClient,
  template: SpxTemplate,
  opts: { state: 'off' | 'onair' | 'stress'; values: Record<string, string> | null; events: string[] },
  outPath: string,
): Promise<PanelShot> {
  const buttons = (await bridge.inspect({ template })).buttons;
  const asked = parseOps(opts.events, buttons, template.fields.map((f) => f.field));
  const wait = asked.reduce((sum, op) => sum + (op.kind === 'wait' ? op.ms : 0), 0);
  if (wait > MAX_WAIT_MS) throw new UsageError(`--panel runs in real time, so its waits may add up to ${MAX_WAIT_MS / 1000} s at most.`);
  const ops: FrameOp[] = opts.state === 'off' || asked[0]?.kind === 'take' ? asked : [{ kind: 'take' }, ...asked];
  const values = { ...(opts.state === 'stress' ? await bridge.stateData(template, 'stress') : {}), ...(opts.values ?? {}) };
  const files = await packageEntries(await bridge.exportPackage(template));
  const entry = [...files.keys()].find((name) => /^[^/]+\.html$/i.test(name) && name !== PANEL);
  if (!entry || !files.has(PANEL)) throw new Error('The exported package has no control panel to show.');

  // A context of its own: the panel remembers what it sent, and the next picture starts clean.
  const own = await newBenchContext(await launchBrowser(), bridge.site);
  try {
    const base = `${bridge.origin}/__noacg-package/${randomBytes(6).toString('hex')}/`;
    await serveFiles(own, base, files);
    const run = async (): Promise<PanelShot> => {
      const graphic = await own.newPage();
      await graphic.goto(base + entry, { waitUntil: 'load' });
      const panel = await own.newPage();
      await panel.setViewportSize({ width: PANEL_WIDTH, height: 600 });
      await panel.goto(base + PANEL, { waitUntil: 'load' });
      const notes: string[] = [];
      for (const [key, value] of Object.entries(values)) {
        // The stress values cover every field; only one the caller named is worth a line.
        const problem = await typeInto(panel, template, key, value);
        if (problem && opts.values && key in opts.values) notes.push(problem);
      }
      for (const op of ops) {
        if (op.kind === 'wait') {
          await panel.waitForTimeout(op.ms);
          await catchUp(panel);
          continue;
        }
        const problem = op.kind === 'set' ? await typeInto(panel, template, op.key, op.value) : await pressOn(panel, op);
        if (problem) notes.push(problem);
        await panel.waitForTimeout(PRESS_MS);
      }
      await panel.waitForTimeout(SETTLE_MS);
      await catchUp(panel);
      if (!(await panel.evaluate(() => (window as unknown as { answeredAny: boolean }).answeredAny))) notes.push('The graphic never answered the panel, so which buttons are greyed is not known. noacg validate says why.');
      const greyed = await panel.$$eval('.events .btns button:disabled', (all) => all.map((b) => (b.textContent ?? '').replace(/^⚡\s*/, '')));
      const numbers = Object.fromEntries(
        await panel.$$eval('.field', (all) =>
          all.flatMap((el) => {
            const box = el.querySelector<HTMLInputElement>('input.num-input');
            return box ? [[el.getAttribute('data-key') ?? '', box.value]] : [];
          }),
        ),
      ) as Record<string, string>;
      const image = await panel.screenshot({ fullPage: true });
      // The shutter itself waits for fonts.
      own.unbroken();
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      await writeWholeFile(outPath, image);
      return { ran: ops.map(opName), greyed, numbers, notes };
    };
    return await withTimeout(run(), 60_000 + wait, 'the control panel', () => own.close());
  } finally {
    await own.close();
    own.unbroken();
  }
}

const opName = (op: FrameOp): string => (op.kind === 'event' ? op.event : op.kind === 'set' ? `${op.key}=${op.value}` : op.kind === 'wait' ? `wait:${op.ms}ms` : op.kind);

/** Have the graphic say where it stands. It reports a state its own timer reached only once a
 *  second, and until then the panel greys the wrong buttons. */
async function catchUp(panel: Page): Promise<void> {
  await panel.evaluate(() => {
    const channel = new BroadcastChannel((window as unknown as { GRAPHICS: Array<{ channel: string }> }).GRAPHICS[0].channel);
    channel.postMessage({ t: 'hello' });
    setTimeout(() => channel.close(), 200);
  });
  await panel.waitForTimeout(PRESS_MS);
}

/** Press an op's own button. Answers what stopped it, or null. */
function pressOn(panel: Page, op: Exclude<FrameOp, { kind: 'wait' | 'set' }>): Promise<string | null> {
  return panel.evaluate((op) => {
    let button: HTMLButtonElement | undefined;
    if (op.kind === 'event') {
      // The panel draws its buttons from this arrangement, in this order.
      type Arranged = { pinned: Array<{ event: string }>; sections: Array<[string, Array<{ event: string }>]>; more: Array<{ event: string }> };
      const { arranged } = (window as unknown as { GRAPHICS: Array<{ arranged: Arranged }> }).GRAPHICS[0];
      const order = [...arranged.pinned, ...arranged.sections.flatMap(([, actions]) => actions), ...arranged.more];
      button = document.querySelectorAll<HTMLButtonElement>('.events .btns button')[order.findIndex((a) => a.event === op.event)];
    } else button = document.querySelectorAll<HTMLButtonElement>('.actions button')[{ take: 0, out: 1, next: 3 }[op.kind]];
    const name = op.kind === 'event' ? op.event : op.kind;
    if (!button) return `The panel has no button for ${name}.`;
    if (button.disabled) return `${name} was greyed out at that moment, so it was not pressed.`;
    // The panel drops a press on the choice that is on air already.
    if (button.getAttribute('aria-pressed') === 'true') return `${name} was on air already, so the press did nothing.`;
    button.click();
    return null;
  }, op);
}

/** Put a value in a field's box as an operator does. Answers what stopped it, or null: a value the
 *  box cannot hold is left out, because setting it anyway would empty the field on air. */
function typeInto(panel: Page, template: SpxTemplate, key: string, raw: string): Promise<string | null> {
  const field = template.fields.find((f) => f.field === key);
  // A box keeps every line break as \n.
  const value = field?.ftype === 'filelist' ? raw.trim().replace(/^\.\//, '') : raw.replace(/\r\n?/g, '\n');
  const choice = (field?.items ?? []).findIndex((item) => item.value === value);
  return panel.evaluate(
    ({ key, value, choice }) => {
      const wrap = Array.from(document.querySelectorAll<HTMLElement>('.field')).find((el) => el.getAttribute('data-key') === key);
      if (!wrap) return `The panel has no box for ${key}, so its value was not changed.`;
      const refused = `The panel's box for ${key} cannot hold "${value.slice(0, 80)}", so its value was not changed.`;
      const segment = wrap.querySelectorAll<HTMLButtonElement>('.seg button');
      if (segment.length) {
        if (choice < 0) return refused;
        segment[choice].click();
        return null;
      }
      // A colour has two boxes, and the text one takes every value.
      const box = wrap.querySelector<HTMLInputElement>('input[type="text"], input.num-input, textarea, select, input[type="checkbox"]');
      if (!box) return `The panel has no box for ${key}, so its value was not changed.`;
      if (box.type === 'checkbox') {
        if (!['1', 'true', '0', 'false', ''].includes(value)) return refused;
        box.checked = value === '1' || value === 'true';
      } else {
        const before = box.value;
        box.value = value;
        if (box.value !== value) {
          box.value = before;
          return refused;
        }
      }
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
      return null;
    },
    { key, value, choice },
  );
}

export function describePanel(shot: PanelShot): string[] {
  return [
    ...(shot.greyed.length ? [`Greyed out, so the operator cannot press them now: ${shot.greyed.join(', ')}.`] : []),
    ...shot.notes.map((note) => `Note: ${note}`),
    'This is the control panel in the package. A production page shows the same buttons, with a team or guest name filled in where a label carries a field.',
  ];
}


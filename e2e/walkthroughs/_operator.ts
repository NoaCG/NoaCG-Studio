// THE METERED OPERATOR (docs/work-specs/show-control-surfaces/spec.md, "Measure"). Every press,
// pointer move and scroll a walkthrough makes goes through here, so the counts are of what the
// rendered page asked for, not of what someone reasoned from the code.
//
// What is counted, and how:
// - a PRESS is one mouse click or one key press (a typed string counts one per character);
// - a POINTER MOVE is one travel of the pointer to a target it is not already over, with its
//   distance in CSS pixels;
// - a SCROLL is one wheel notch (100 px) over the list or page that holds a target out of view.
//   The operator scrolls only when the target is not fully visible, and toward it;
// - a native drop-down list (the candidate menu) draws no popup in headless Chromium, so choosing
//   from one is counted as a person does it: open (one press), wheel down at five options a notch
//   to the option, choose (one press). Those scrolls are marked `modelled`.
// - time is measured twice: the wall clock of this scripted operator (the page's own reaction time
//   plus a robot's), and a keystroke-level estimate of a person doing the same steps (Card, Moran
//   and Newell's operators: K 0.28 s a key, B 0.2 s a click, P 1.1 s a pointer move, H 0.4 s a hand
//   moving between keyboard and mouse, M 1.35 s a decision, and 0.2 s a wheel notch). The estimate
//   is what the before and after receipts compare; no person was timed.

import { expect, type Locator, type Page } from '@playwright/test';

export interface Counts {
  presses: number;
  keys: number;
  clicks: number;
  moves: number;
  travel: number;
  scrolls: number;
  modelledScrolls: number;
  switches: number;
  decisions: number;
}

export interface TaskResult extends Counts {
  task: string;
  /** Scripted wall clock from the request to the right graphic on air (or to the task's end). */
  wallMs: number;
  /** Keystroke-level estimate for a person, seconds. */
  estimateS: number;
  /** Selections the task lost or changed against the operator's intent, each said in words. */
  slips: string[];
  /** Which of the page's ways the operator took: today's, or a phase A one once it exists. */
  ways: string[];
  note?: string;
}

const zero = (): Counts => ({ presses: 0, keys: 0, clicks: 0, moves: 0, travel: 0, scrolls: 0, modelledScrolls: 0, switches: 0, decisions: 0 });
export const estimate = (c: Counts) =>
  Math.round((c.keys * 0.28 + c.clicks * 0.2 + c.moves * 1.1 + (c.scrolls + c.modelledScrolls) * 0.2 + c.switches * 0.4 + c.decisions * 1.35) * 10) / 10;

export class Operator {
  private counts = zero();
  private mouse: { x: number; y: number } | null = null;
  private hand: 'mouse' | 'keys' | null = null;
  private ways = new Set<string>();
  readonly results: TaskResult[] = [];

  /** `pointerOnly`: the second operator, who uses what is on screen (buttons, visible fields) and
   *  none of the keys a person has to know (Space, the arrows, 0, /, a cue's shortcut). */
  constructor(readonly page: Page, readonly pointerOnly: boolean) {}

  /** Rest the pointer in the middle of the screen, uncounted: where a hand starts a task. */
  async rest() {
    const { width, height } = this.page.viewportSize()!;
    this.mouse = { x: Math.round(width / 2), y: Math.round(height / 2) };
    await this.page.mouse.move(this.mouse.x, this.mouse.y);
  }

  /** Record which way the page offered for this step. */
  way(name: string) {
    this.ways.add(name);
  }

  private use(hand: 'mouse' | 'keys') {
    if (this.hand && this.hand !== hand) this.counts.switches += 1;
    this.hand = hand;
  }

  private async moveTo(x: number, y: number) {
    if (this.mouse && Math.abs(this.mouse.x - x) < 1 && Math.abs(this.mouse.y - y) < 1) return;
    this.counts.moves += 1;
    this.counts.travel += this.mouse ? Math.round(Math.hypot(this.mouse.x - x, this.mouse.y - y)) : 0;
    this.use('mouse');
    await this.page.mouse.move(x, y, { steps: 3 });
    this.mouse = { x, y };
  }

  /** One decision: reading the page to find or check something before acting. */
  decide(n = 1) {
    this.counts.decisions += n;
  }

  /** Scroll the nearest scrolling box (or the page) until `target` is fully in view. */
  async reveal(target: Locator) {
    await target.waitFor({ state: 'attached' });
    for (let i = 0; i < 80; i += 1) {
      const where = await target.evaluate((el) => {
        const box = el.getBoundingClientRect();
        let scroller: HTMLElement | null = el.parentElement;
        while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
        const view = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: innerHeight, left: 0, right: innerWidth };
        const top = Math.max(view.top, 0);
        const bottom = Math.min(view.bottom, innerHeight);
        const dir = box.top < top ? -1 : box.bottom > bottom ? 1 : 0;
        // Wheel over the scroller's own visible middle, or over the page when the page scrolls.
        return { dir, x: (Math.max(view.left, 0) + Math.min(view.right, innerWidth)) / 2, y: (top + bottom) / 2 };
      });
      if (where.dir === 0) return;
      await this.moveTo(where.x, where.y);
      this.counts.scrolls += 1;
      await this.page.mouse.wheel(0, where.dir * 100);
      await this.page.waitForTimeout(30);
    }
    throw new Error('could not scroll the target into view');
  }

  /** Point at `target` (scrolling first if needed) and click it. */
  async click(target: Locator) {
    await this.reveal(target);
    const box = await target.boundingBox();
    if (!box) throw new Error('nothing to click');
    const inside = this.mouse && this.mouse.x >= box.x && this.mouse.x <= box.x + box.width && this.mouse.y >= box.y && this.mouse.y <= box.y + box.height;
    if (!inside) await this.moveTo(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2));
    this.use('mouse');
    this.counts.presses += 1;
    this.counts.clicks += 1;
    await this.page.mouse.click(this.mouse!.x, this.mouse!.y);
  }

  async key(key: string) {
    this.use('keys');
    this.counts.presses += 1;
    this.counts.keys += 1;
    await this.page.keyboard.press(key);
  }

  /** Click into a text field and type over what it holds (select all, then the words). */
  async typeInto(field: Locator, text: string) {
    await this.click(field);
    this.use('keys');
    this.counts.presses += 1 + text.length;
    this.counts.keys += 1 + text.length;
    await this.page.keyboard.press('ControlOrMeta+a');
    await this.page.keyboard.type(text);
  }

  /** Type into whatever has focus, one press per character. */
  async typeKeys(text: string) {
    this.use('keys');
    this.counts.presses += text.length;
    this.counts.keys += text.length;
    await this.page.keyboard.type(text);
  }

  /** Is the target fully in view now, so the operator could just point at it? */
  async inView(target: Locator): Promise<boolean> {
    return target.evaluate((el) => {
      const box = el.getBoundingClientRect();
      let scroller: HTMLElement | null = el.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
      const view = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: innerHeight };
      return box.height > 0 && box.top >= Math.max(view.top, 0) - 1 && box.bottom <= Math.min(view.bottom, innerHeight) + 1;
    });
  }

  /** Choose from a native drop-down: open, wheel to the option at five a notch, choose. */
  async choose(select: Locator, option: (text: string) => boolean) {
    const texts = await select.locator('option').allTextContents();
    const current = texts.indexOf((await select.locator('option:checked').textContent()) ?? '');
    const index = texts.findIndex(option);
    if (index < 0) throw new Error('no such option');
    await this.click(select);
    this.counts.modelledScrolls += Math.ceil(Math.abs(index - Math.max(current, 0)) / 5);
    this.counts.presses += 1;
    this.counts.clicks += 1;
    await select.selectOption({ index });
  }

  /** Run one task and keep its counts. `done` is awaited before the clock stops. */
  async task(task: string, body: (slips: string[]) => Promise<void>, note?: string): Promise<TaskResult> {
    this.counts = zero();
    this.ways = new Set();
    const slips: string[] = [];
    const started = Date.now();
    await body(slips);
    const result: TaskResult = { task, ...this.counts, wallMs: Date.now() - started, estimateS: estimate(this.counts), slips, ways: [...this.ways].length ? [...this.ways] : ['today'], ...(note ? { note } : {}) };
    this.results.push(result);
    return result;
  }
}

// ── What the page shows ──────────────────────────────────────────────────────────────────────

export const rowOf = (page: Page, label: string) => page.getByTestId('cue-list').locator('.pd-cue').filter({ has: page.locator('.pd-cue-label strong', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
export const selectOf = (page: Page, label: string) => rowOf(page, label).getByTestId('select-cue');

/** The cue is up on PROGRAM (on air when published, "up here" on an unpublished page). */
export async function expectUp(page: Page, label: string, timeout = 10_000) {
  await expect(rowOf(page, label)).toHaveClass(/\b(on-air|up-here)\b/, { timeout });
}
export async function expectDown(page: Page, label: string) {
  await expect(rowOf(page, label)).not.toHaveClass(/\b(on-air|up-here)\b/, { timeout: 10_000 });
}
export async function selectedLabel(page: Page): Promise<string | null> {
  const rows = page.locator('.pd-cue.selected .pd-cue-label strong');
  return (await rows.count()) ? (await rows.first().innerText()).trim() : null;
}

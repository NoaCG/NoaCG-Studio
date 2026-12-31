// THE COMPANION MODULE'S SIDE of a hardware panel, for the configured specs that walk an answering
// production page (panel-page.spec.ts, panel-production-page.spec.ts, panel-lease.spec.ts): an
// anonymous Supabase client holding only the panel key, as the module is
// (docs/work-specs/hardware-panel-control/protocol.md §4, §7), and the published production both
// walk.

import { expect, type Page } from '@playwright/test';
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { publishProduction } from '../_publish';
import { clearPublishedShows, signIn, ownBackendUrl } from './_helpers';

export const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';

export type Json = Record<string, unknown>;
type Heard = { event: string; payload: Json; at: number };

/** The module's side: a panel key, the feedback topic, and presses. */
export async function panelModule(code: string) {
  const sb: SupabaseClient = createClient(ownBackendUrl(), ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const call = async (name: string, args: Json) => {
    const { data, error } = await sb.rpc(name, args);
    if (error) throw new Error(`${name}: ${error.message}`);
    return data as Json;
  };
  const paired = await call('panel_pair_finish', { p_code: code, p_label: 'Spec deck' });
  expect(paired.ok, JSON.stringify(paired)).toBe(true);
  const key = paired.key as string;
  // The liveness report, as the module sends it at once and every 15 s (protocol §7.5), so the page
  // reads this Companion as connected.
  const seen = (status = 'ok') => call('panel_seen', { p_key: key, p_version: '0.4.0', p_status: status });
  await seen();
  const beat = setInterval(() => void seen().catch(() => {}), 15_000);
  beat.unref();
  const heard: Heard[] = [];
  let channel: RealtimeChannel | null = null;
  const join = async (topic: string) => {
    if (channel) await sb.removeChannel(channel);
    for (let attempt = 0; attempt < 3; attempt++) {
      const ch = sb.channel(topic, { config: { private: true } });
      ch.on('broadcast', { event: '*' }, (m: { event: string; payload: Json }) => heard.push({ event: m.event, payload: m.payload, at: Date.now() }));
      const status = await new Promise<string>((resolve) => ch.subscribe((s) => resolve(s)));
      channel = ch;
      if (status === 'SUBSCRIBED') return;
      await sb.removeChannel(ch);
    }
    throw new Error(`could not join ${topic}`);
  };
  await join(paired.feedback_topic as string);
  let n = 0;
  // Where the latest press was sent from: a state read after a press is one that arrived after it.
  let mark = 0;
  const last = (event: string, pred: (p: Json) => boolean = () => true, from = 0) =>
    [...heard.slice(from)].reverse().find((m) => m.event === event && pred(m.payload));
  const until = async <T>(get: () => T | undefined, what: string, ms = 10_000): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      const v = get();
      if (v !== undefined) return v;
      if (Date.now() > end) throw new Error(`no ${what} within ${ms} ms`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  return {
    hello: () => call('panel_hello', { p_key: key }),
    /** A liveness report now, with the status the module would show. */
    seen,
    /** The newest state since the latest press, waited for until `pred` holds. */
    state: (pred: (s: Json) => boolean = () => true, what = 'state') => until(() => last('state', pred, mark)?.payload, what),
    /** The newest rows the page published. */
    rows: async () => (await until(() => last('rows')?.payload, 'rows')).rows as { id: string; label: string; kind: string }[],
    /** Press as the module does, wait for the page's result. */
    press: async (verb: string, target: string, seen: number, id = `specdeck:${++n}`) => {
      // Only a result that arrives after this send answers it: a repeated id has one already.
      const from = heard.length;
      const sent = Date.now();
      const answer = await call('panel_press', { p_key: key, p_press: { verb, target, seen, id } });
      if (!answer.ok) return { outcome: `refused ${answer.refused}`, id, ms: 0 };
      const r = await until(() => last('result', (p) => p.id === id, from), `result for ${id}`);
      // A press that ran moves what the page shows; a refused one publishes nothing new.
      if (r.payload.outcome === 'ran') mark = from;
      return { outcome: r.payload.outcome as string, note: r.payload.note as string | undefined, id, ms: r.at - sent };
    },
    /** The newest `actions` event, waited for until `pred` holds (protocol §10.2). */
    actions: (pred: (a: Json) => boolean = () => true, what = 'actions') => until(() => last('actions', pred)?.payload, what),
    /** A graphic action as the module sends it (protocol §10.3); the page's `result`, and once it
     *  ran, its `settled`. A relay refusal comes back as `refused <code>`. */
    action: async (p: { target: string; cap: string; instance: string; seen: number; args?: Json; id?: string }) => {
      const id = p.id ?? `specdeck:${++n}`;
      const from = heard.length;
      const answer = await call('panel_press', {
        p_key: key,
        p_press: { v: 2, verb: 'graphic-action', target: p.target, seen: p.seen, id, cap: p.cap, instance: p.instance, ...(p.args ? { args: p.args } : {}) },
      });
      if (!answer.ok) return { outcome: `refused ${answer.refused}`, note: answer.note as string | undefined, id, settled: null };
      const r = await until(() => last('result', (m) => m.id === id, from), `result for ${id}`);
      const settled = r.payload.outcome === 'ran' ? (await until(() => last('settled', (m) => m.id === id, from), `settled for ${id}`)).payload : null;
      return { outcome: r.payload.outcome as string, note: r.payload.note as string | undefined, id, settled };
    },
    /** The newest page of the dashboard by this id, with the version its keys are drawn from (protocol §11.2). */
    deckPage: (id: string, pred: (p: Json) => boolean = () => true, what = `page ${id}`) => until(() => {
      const told = last('pages', (m) => (m.pages as Json[]).some((p) => p.id === id));
      const page = (told?.payload.pages as Json[] | undefined)?.find((p) => p.id === id);
      const seen = last('pages')?.payload;
      return page && seen && (seen.order as string[]).includes(id) && pred(page) ? { page, seen: seen.pagesVer as number, order: seen.order as string[] } : undefined;
    }, what),
    /** Milliseconds from the page sending each state to this client hearing it: the page stamps
     *  `at` as it sends, and both clocks are this machine's. */
    stateLags: () => heard.filter((m) => m.event === 'state' && typeof m.payload.at === 'number').map((m) => m.at - (m.payload.at as number)),
    close: async () => {
      clearInterval(beat);
      await sb.removeAllChannels();
      sb.realtime.disconnect();
    },
  };
}

/** A publish opens the production page's Playout panel by itself; shut it, so the header's doors
 *  are in reach. */
export async function shutStatusPanel(op: Page) {
  const status = op.getByTestId('production-status-panel');
  if (await status.isVisible()) await op.getByTestId('production-status').click();
  await expect(status).toBeHidden();
}

/** The Panel door on a production page: the item in the header's Setup menu
 *  (docs/PLAYOUT_DASHBOARD.md §2), which this opens first. */
export async function panelDoor(op: Page) {
  const setup = op.getByTestId('production-setup');
  if (!(await op.getByTestId('production-setup-menu').isVisible())) await setup.click();
  return op.getByTestId('panel-open');
}

/** Pair a panel from a production page's Panel dialog (opened if it is not), as the module does
 *  with the code it shows; the dialog is left open on the listed panel. */
export async function pairPanel(op: Page) {
  if (!(await op.getByTestId('panel-dialog').isVisible())) await (await panelDoor(op)).click();
  await expect(op.getByTestId('panel-dialog')).toBeVisible();
  await op.getByTestId('panel-pair').click();
  const codeText = (await op.getByTestId('panel-code').locator('.panel-code').textContent()) ?? '';
  expect(codeText).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const deck = await panelModule(codeText);
  await expect(op.getByTestId('panel-row')).toHaveCount(1, { timeout: 10_000 });
  await expect(op.getByTestId('panel-row')).toContainText('Spec deck');
  await expect(op.getByTestId('panel-code')).toBeHidden();
  return deck;
}

/** Make a production page answer the panel (docs/work-specs/panel-ownership-lease). `by-itself`:
 *  it takes a free panel on its own, as it does once one is paired. `use-here`: another page has
 *  it, and this page takes it with Use here, the Panel dialog's when that is open, else the
 *  header's. Either way the header says so without opening anything: "Companion connected" beside
 *  Setup, since the deck reports in as the module does. */
export async function answerPanel(op: Page, take: 'by-itself' | 'use-here' = 'by-itself') {
  const dialog = op.getByTestId('panel-dialog');
  if (take === 'use-here') {
    if (await dialog.isVisible()) await op.getByTestId('panel-use-here').click();
    else await op.getByTestId('panel-header-use-here').click();
  }
  if (await dialog.isVisible()) await expect(op.getByTestId('panel-status')).toHaveText('This page answers the panel.', { timeout: 15_000 });
  await expect(op.getByTestId('panel-header-status')).toHaveText('Companion connected', { timeout: 15_000 });
}

/** The id of the production a production page shows, read from its `#/production/<id>` link. */
export async function productionIdOf(op: Page): Promise<string> {
  const id = await op.evaluate(() => /#\/production\/([^/?#]+)/.exec(location.hash)?.[1] ?? null);
  expect(id, 'a production page names its production in the link').toBeTruthy();
  return decodeURIComponent(id as string);
}

/** A published production of two cues, Anna and Ben, of one graphic (the Hairline lower third
 *  unless named), left open on its production page; its hosted slug, which is still the
 *  production's persisted identity (a second production page needs its id: productionIdOf). */
export async function publishTwoCues(page: Page, showName: string, graphic?: string): Promise<string> {
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, graphic ? { name: graphic } : { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, showName);
  const rows = page.getByTestId('cue-list').locator('.pd-cue');
  await page.getByTestId('cue-label').fill('Anna');
  await expect(rows.first()).toContainText('Anna');
  await page.getByTestId('rundown-add').click();
  await page.getByTestId('add-cue').click();
  await expect(rows).toHaveCount(2);
  await page.getByTestId('cue-label').fill('Ben');
  await expect(rows.nth(1)).toContainText('Ben');
  await page.getByTestId('cue-label').blur();
  await publishProduction(page);
  const slug = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((x) => x.name === name)?.hostedSlug ?? null;
  }, showName);
  expect(slug, 'publishing must mint a hosted control slug').toBeTruthy();
  return slug as string;
}

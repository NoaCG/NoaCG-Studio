// THE PAGE'S HALF OF AN AGENT'S PASS (docs/work-specs/agent-operation/spec.md R1, R4, R5, R11): sees
// that an agent asks, keeps this page's place while it answers, runs the presses the database hands
// over one at a time, and stops.
//
// STOP IS THIS PAGE'S BEFORE IT IS THE SERVER'S. From the click on nothing more starts here, whatever a
// call already on its way brings back. The server is told until it answers, and a Stop it never heard is
// kept in this browser, so a reload neither forgets it nor carries on.
//
// A press runs only from an answer that came back quickly: one that was held up on its way may belong to
// a moment that has passed. It is then reported as not run, which is true and lets the agent go on.
//
// No React and no timers of its own: the page gives it both (scripts/agent-operate.test.mjs).

import type { AgentPassDoor, AgentPress, AgentResult, AgentState } from '../backend/agentPass';

export type AgentView =
  | { at: 'none' }
  | { at: 'asked'; agent: string }
  | { at: 'on'; agent: string; here: boolean; /** The page it works on has not answered lately. */ away?: boolean; last: AgentResult & { verb: string } | null }
  | { at: 'ended'; agent: string; reason: string };

export interface AgentSessionIo {
  door: AgentPassDoor;
  production: string;
  /** The production is published: only passes for air (R16), only on the page they were allowed on (R22). */
  air: boolean;
  /** This tab's id, kept through a reload (control/panelRelay.ts `tabPageId`). */
  page: string;
  now: () => number;
  /** Run one press on this page (control/agentOperate.ts), and what the page shows now. */
  run: (press: AgentPress, limit: AbortSignal) => Promise<AgentResult>;
  state: () => AgentState;
  /** The passes stopped here that the server has not confirmed, kept in this browser. */
  stops: { read: () => string[]; write: (ids: string[]) => void };
  /** Whether an error says that this database has no passes. */
  unavailable: (e: unknown) => boolean;
  changed: (view: AgentView) => void;
}

/** A practice page's own id: a pass allowed there is never continued by an ordinary page, nor the other way
 *  round (docs/work-specs/practice-run/spec.md Q17). The database keeps the id of the page that answers. */
const PRACTICE = 'practice';
export const practicePageId = (random: string): string => (PRACTICE + random).slice(0, 16);
const practises = (page: string | null) => !!page?.startsWith(PRACTICE);

/** How often a page asks whether an agent asks. */
export const LOOK_MS = 15_000;
/** An answer that took longer than this brings no press. */
export const LATE_MS = 3_000;
/** An agent's press is given up this long after the page asked for it (R20). */
export const PRESS_MS = 8_000;
const STATE_GAP_MS = 1_000;
/** How long Publish waits for a press that is running. Unpublished, one takes milliseconds. */
const PUBLISH_WAIT_MS = 5_000;

export interface AgentSession {
  view: () => AgentView;
  /** The page's timer, every half second while `at` is `on`, else at its leisure. */
  tick: () => Promise<void>;
  /** Look now (the page came into view). */
  look: () => Promise<void>;
  allow: () => Promise<void>;
  stop: (reason?: 'stopped' | 'refused' | 'published') => Promise<void>;
  /** Publish was pressed: end the pass, and wait for the press that is running. */
  beforePublish: () => Promise<void>;
  dismiss: () => void;
  close: () => void;
}

export function createAgentSession(io: AgentSessionIo): AgentSession {
  let view: AgentView = { at: 'none' };
  let pass: string | null = null;
  let closed = false;
  let gone = false;
  let calling: Promise<void> | null = null;
  let nextAt = 0;
  let activeAt = 0;
  /** The last press this page was handed, and what came of it until the server has it. */
  let had = 0;
  let owed: AgentResult | null = null;
  let running: Promise<void> | null = null;
  /** Gives the running press up. */
  let giveUp = () => {};
  let sentState = '';
  let sentStateAt = -Infinity;

  const show = (next: AgentView) => {
    view = next;
    if (!closed) io.changed(view);
  };
  const agent = () => ('agent' in view ? view.agent : '');
  /** Stopped here: never answered again, whatever the server still says of it. */
  const over = new Set<string>();
  const stopped = (id: string) => over.has(id) || io.stops.read().includes(id);
  /** Another pass counts its presses from one and has been sent nothing yet. */
  const adopt = (id: string) => {
    if (pass === id) return;
    had = 0;
    owed = null;
    sentState = '';
    activeAt = io.now();
    pass = id;
  };
  const start = (id: string, name: string, here: boolean, away = false) => {
    adopt(id);
    show({ at: 'on', agent: name, here, ...(away ? { away } : {}), last: view.at === 'on' ? view.last : null });
  };
  const ended = (reason: string) => {
    const name = agent();
    pass = null;
    giveUp();
    show(name && reason !== 'refused' ? { at: 'ended', agent: name, reason } : { at: 'none' });
  };
  const failed = (e: unknown) => {
    if (!io.unavailable(e)) return;
    gone = true;
    pass = null;
    show({ at: 'none' });
  };
  /** One call at a time, whichever it is. */
  const once = async (work: () => Promise<void>) => {
    if (closed || gone || calling) return;
    let done = () => {};
    calling = new Promise((resolve) => { done = resolve; });
    try {
      await work();
    } catch (e) {
      failed(e);
    } finally {
      calling = null;
      done();
    }
  };

  const tellStops = async () => {
    for (const id of io.stops.read()) {
      over.add(id);
      await io.door.end(id, 'stopped');
      io.stops.write(io.stops.read().filter((s) => s !== id));
    }
  };

  const lookNow = async () => {
    nextAt = io.now() + LOOK_MS;
    if (io.stops.read().length) await tellStops();
    const seen = await io.door.look(io.production, io.air);
    if (closed || view.at === 'on' && pass && seen?.id === pass && view.here) return;
    if (!seen || stopped(seen.id)) {
      if (view.at === 'on') ended('gone');
      else if (view.at === 'asked') show({ at: 'none' });
      pass = null;
      return;
    }
    if (!seen.allowed) {
      adopt(seen.id);
      show({ at: 'asked', agent: seen.agent });
      return;
    }
    const here = seen.page === io.page || (!io.air && !seen.answered && practises(seen.page) === practises(io.page));
    start(seen.id, seen.agent, here, !here && !seen.answered);
    if (here) nextAt = 0;
  };

  const pace = () => {
    const quiet = io.now() - activeAt;
    return quiet < 120_000 ? 0 : quiet < 900_000 || io.air ? 2_000 : 5_000;
  };

  const take = (id: string, press: AgentPress, tookMs: number) => {
    if (press.n <= had) return;
    had = press.n;
    activeAt = io.now();
    if (stopped(id) || pass !== id || tookMs > LATE_MS) {
      owed = { n: press.n, outcome: 'refused', note: tookMs > LATE_MS ? 'It reached the page too late.' : closed ? 'The page was closed or signed out.' : 'Stopped on the page.', label: '' };
      return;
    }
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), PRESS_MS - tookMs);
    giveUp = () => limit.abort();
    running = io.run(press, limit.signal).then((result) => {
      clearTimeout(timer);
      owed = result;
      running = null;
      nextAt = 0;
      if (view.at === 'on') show({ ...view, last: { ...result, verb: press.verb } });
      return beatNow();
    });
  };

  const beat = async (id: string) => {
    nextAt = io.now() + pace();
    const result = owed;
    // The state waits for a running press, so it never shows half of one.
    const state = running ? null : io.state();
    const text = state ? JSON.stringify(state) : sentState;
    const send = text !== sentState && (io.now() - sentStateAt >= STATE_GAP_MS || !!result);
    const asked = io.now();
    const answer = await io.door.beat(id, io.page, had, send ? state : null, result);
    if (send) [sentState, sentStateAt] = [text, asked];
    if (result && owed === result) owed = null;
    if (pass !== id) {
      // Stopped or closed while this call was out: what it brought is answered as not run, and never kept.
      if (answer.press) {
        take(id, answer.press, io.now() - asked);
        const refused = owed;
        owed = null;
        if (refused) await io.door.beat(id, io.page, had, null, refused);
      }
      return;
    }
    if (answer.ended) return ended(answer.ended);
    if (answer.elsewhere) {
      nextAt = io.now() + LOOK_MS;
      return show({ at: 'on', agent: agent(), here: false, last: null });
    }
    if (view.at === 'on' && !view.here) show({ ...view, here: true });
    if (answer.press) take(id, answer.press, io.now() - asked);
  };
  const beatNow = () => once(async () => {
    if (pass && view.at === 'on' && view.here) await beat(pass);
  });

  const end = async (id: string, reason: 'stopped' | 'refused' | 'published') => {
    over.add(id);
    io.stops.write([...new Set([...io.stops.read(), id])]);
    try {
      await io.door.end(id, reason);
      io.stops.write(io.stops.read().filter((s) => s !== id));
      if (running) await running;
      // What came of the last press, for the record: the server hears it after the end too.
      if (owed) await io.door.beat(id, io.page, had, null, owed);
      owed = null;
    } catch (e) {
      failed(e);
    }
  };

  /** The last Stop until the server has it: a second one waits for the same. */
  let telling: Promise<void> | undefined;
  const stop: AgentSession['stop'] = (reason = 'stopped') => {
    const id = pass;
    if (!id) return telling ?? Promise.resolve();
    ended(reason);
    return (telling = end(id, reason));
  };

  return {
    view: () => view,
    tick: async () => {
      if (io.now() < nextAt) return;
      await once(() => (pass && view.at === 'on' && view.here ? beat(pass) : lookNow()));
    },
    look: () => once(lookNow),
    allow: async () => {
      const id = pass;
      const name = agent();
      if (!id || view.at !== 'asked') return;
      // The click that brings the window forward starts a look too: Allow waits for it, never drops.
      while (calling) await calling;
      await once(async () => {
        const allowed = await io.door.allow(id, io.page, io.air);
        // Stop or Publish may have come meanwhile.
        if (stopped(id)) return;
        if (allowed) {
          activeAt = io.now();
          // Read again whose it is: another page may have been let in while this one still showed the ask.
          await lookNow().catch((e) => { nextAt = 0; throw e; });
        } else {
          pass = null;
          show({ at: 'ended', agent: name, reason: 'lapsed' });
        }
      });
    },
    stop,
    beforePublish: async () => {
      // Publishing a published show again ends nothing (R15).
      if (!pass || io.air) return;
      const busy = running;
      const told = stop('published');
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all([busy, told]), new Promise((r) => { timer = setTimeout(r, PUBLISH_WAIT_MS); })]);
      clearTimeout(timer);
    },
    dismiss: () => {
      if (view.at === 'ended') show({ at: 'none' });
    },
    // The page can no longer show who operates it, nor Stop: a press on its way is answered as not run.
    close: () => {
      closed = true;
      pass = null;
      giveUp();
    },
  };
}

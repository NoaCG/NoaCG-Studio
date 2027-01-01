// THE HOLD OF A CUE THAT ASKS FIRST, ON THE EXPORTED CONTROLLER (docs/work-specs/dashboard-pages/new-button-rules.md
// A4). Every Take of that page goes through one function, which asks `goes` before it sends. The page carries this
// file's source, so it reads nothing outside its own body and uses no syntax the build lowers into a helper, as
// ./takeTurned.ts does. Runs in Node (scripts/ask-first.test.mjs).

interface PageHoldIo {
  page: Pick<Window, 'addEventListener' | 'setTimeout' | 'clearTimeout'> & { event?: Event };
  doc: Pick<Document, 'addEventListener' | 'elementFromPoint'> & { hidden?: boolean };
  now: () => number;
  /** How long a press is held. */
  ms: number;
  /** What a Take of this cue would be now: null for a cue that does not ask. */
  stateOf: (cueId: string) => string | null;
  /** Puts the line there: hold it, or press Take beside it. */
  line: (cueId: string, yes: () => void) => void;
  clear: () => void;
  /** It changed while it was held or asked about, so nothing was sent. */
  changed: () => void;
}

/** A button whose press takes a cue carries `data-takes` with its id. */
export function pageHold(io: PageHoldIo) {
  type Held = { by: number | string; id: string; state: string | null; el: HTMLElement | null; run: () => void; timer: number; from: number };
  let held: Held | null = null;
  let through: { id: string; state: string | null } | null = null;
  let spent = false;
  let late = 0;
  const wait = function (left: number) {
    late = io.page.setTimeout(function () { if (left > 1) wait(left - 1); else spent = false; }, 50);
  };
  const takesOf = function (at: EventTarget | null): HTMLElement | null {
    return at && (at as Element).closest ? (at as Element).closest('[data-takes]') : null;
  };
  const end = function () {
    if (!held) return;
    io.page.clearTimeout(held.timer);
    if (held.el) held.el.removeAttribute('data-holding');
    held = null;
  };
  const let_ = function (id: string, state: string | null, run: () => void) {
    // Another cue, or one that went on or off meanwhile: nothing is sent.
    if (io.stateOf(id) !== state) { io.changed(); return; }
    through = { id: id, state: state };
    try { run(); } finally { through = null; }
  };
  const start = function (by: number | string, id: string, el: HTMLElement | null, run: () => void) {
    end();
    const mine: Held = { by: by, id: id, state: io.stateOf(id), el: el, run: run, timer: 0, from: io.now() };
    held = mine;
    if (el) el.setAttribute('data-holding', '');
    mine.timer = io.page.setTimeout(function () {
      if (held !== mine) return;
      end();
      if (typeof by === 'number') spent = true;
      // One that runs late woke up with the page: nobody held anything meanwhile.
      if (io.now() - mine.from > io.ms + 2000) return;
      if (el && (el.getAttribute('data-takes') !== id || (el as HTMLButtonElement).disabled)) { io.changed(); return; }
      let_(id, mine.state, run);
    }, io.ms);
  };
  const on = function (type: string, run: (e: PointerEvent & KeyboardEvent) => void) { io.page.addEventListener(type, run as unknown as EventListener, true); };
  on('pointerdown', function (e) {
    io.page.clearTimeout(late);
    spent = false;
    const el = takesOf(e.target);
    if (!el || !e.isPrimary || e.button !== 0 || (el as HTMLButtonElement).disabled || io.stateOf(el.getAttribute('data-takes')!) === null) return;
    start(e.pointerId, el.getAttribute('data-takes')!, el, function () { el.click(); });
  });
  on('pointermove', function (e) {
    if (held && held.el && held.by === e.pointerId && takesOf(io.doc.elementFromPoint(e.clientX, e.clientY)) !== held.el) end();
  });
  const up = function (e: PointerEvent) {
    if (held && held.by === e.pointerId) end();
    // A release off the button brings no click, and must not cost the next one. On a phone the click comes late.
    // Half a second in which the page was free, as in components/home/ownClick.ts: a busy one hears the click late.
    if (spent) { io.page.clearTimeout(late); wait(10); }
  };
  on('pointerup', up);
  on('pointercancel', up);
  on('click', function (e) {
    // The release after a full hold is no press.
    // `detail` 0: a key's click, or a screen reader's.
    if (!e.isTrusted || !spent || e.detail === 0) return;
    spent = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  on('contextmenu', function (e) { if (held || spent) e.preventDefault(); });
  on('keydown', function (e) {
    const el = takesOf(e.target);
    if (!el || e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || io.stateOf(el.getAttribute('data-takes')!) === null) return;
    e.preventDefault();
    if (!e.repeat) start(e.code, el.getAttribute('data-takes')!, el, function () { el.click(); });
  });
  on('keyup', function (e) {
    if (!held || held.by !== e.code) return;
    const was = held;
    end();
    io.line(was.id, function () { let_(was.id, was.state, was.run); });
  });
  on('blur', end);
  io.doc.addEventListener('visibilitychange', function () { if (io.doc.hidden) end(); });
  return {
    /** Whether a Take of this cue may be sent. If not, its key counts from now, or the line is there. `again`: the same press. */
    goes: function (id: string, again: () => void): boolean {
      const state = io.stateOf(id);
      if (through) {
        if (through.id === id && through.state === state) return true;
        io.changed();
        return false;
      }
      if (state === null) return true;
      const e = io.page.event as KeyboardEvent | undefined;
      if (e && e.type === 'keydown') start(e.code, id, null, again);
      else io.line(id, function () { let_(id, state, again); });
      return false;
    },
    /** An Out: nothing of a hold or its line goes on. */
    end: function () { end(); io.clear(); },
  };
}

/** The rule as the page's script runs it. */
export const ASK_HOLD_PAGE_JS = `var pageHold = ${String(pageHold)};`;

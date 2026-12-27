// WHETHER A RANKING IS ORDERED BY HAND, for the boxes of a list (./useListRows.ts). A cue says it for
// everyone on its production (`ShowCue.handOrdered`, #4568); a list without a cue keeps it in this browser.
//
// A PRESS IS KEPT IN THE BROWSER UNTIL THE CUE HOLDS IT: what was chosen, and what the cue said at that
// moment. So the checkbox answers at once, and a reload or a save that failed loses nothing.
//
// A PRESS HAS LANDED once the cue agrees with it, or says anything else than it did then. From there the cue
// is right, so an old choice never hides a teammate's. It stays for `READ_MS` for the other tabs, which
// may still hold the cue from before: they follow it until they have read the cue. As their cue can be old,
// only the tab that made a press says that it landed, or any tab once every cue has been read since.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { pageLocal, pageSession } from '../../model/practicePage';

/** What the cue says, and how this page saves it; null where the page may not edit. */
export interface SharedOrder {
  byHand: boolean;
  /** The name a press is kept under: production, cue and field. */
  key: string;
  /** Answers whether the cue says so once the save has ended. */
  save: ((byHand: boolean) => Promise<boolean>) | null;
}

const KEPT = 'noacg-fixed-order:';
/** By then every tab in view has read a team's cue again (every 15 seconds, backend/teamProductions.ts);
 *  a hidden one reads it as it is shown. */
const READ_MS = 20_000;
const unstored = new Map<string, string>(); // for this tab, where the browser stores nothing or is full
/** The saves on their way, by list. The table and the picture of one list share them. */
const saving = new Map<string, number>();
/** The press on each list that this tab knows has landed. */
const landed = new Map<string, string>();

/** This tab, a reload of it included. One duplicated by the browser counts as the same. */
const TAB = (() => {
  const fresh = Math.random().toString(36).slice(2);
  try {
    const known = pageSession().getItem('noacg-tab') ?? fresh;
    pageSession().setItem('noacg-tab', known);
    return known;
  } catch {
    return fresh;
  }
})();

const read = (key: string): string | null => {
  const held = unstored.get(key);
  if (held !== undefined) return held;
  try {
    return pageLocal().getItem(KEPT + key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  unstored.delete(key);
  try {
    if (value !== null) pageLocal().setItem(KEPT + key, value);
    else pageLocal().removeItem(KEPT + key);
  } catch {
    if (value !== null) unstored.set(key, value);
  }
  tell();
};

// One list can be drawn twice, in its table and on the picture of the graphic: both follow one choice, in
// another tab of this browser too.
const hearing = new Set<() => void>();
const tell = () => { for (const heard of hearing) heard(); };
const hear = (heard: () => void) => {
  hearing.add(heard);
  window.addEventListener('storage', heard);
  return () => {
    hearing.delete(heard);
    window.removeEventListener('storage', heard);
  };
};

/** `over`: what the cue said at the press. `landedAt`: when a tab said that it landed. */
interface Press { byHand: boolean; over: boolean; id: string; tab: string; at: number; landedAt?: number }
/** Null for none, and for the mark `1` of a list without a cue. */
const pressOn = (key: string): Press | null => {
  try {
    const press = JSON.parse(read(key) ?? 'null') as Press | null;
    return typeof press?.byHand === 'boolean' && typeof press.over === 'boolean' ? press : null;
  } catch {
    return null;
  }
};
const keep = (key: string, byHand: boolean, over: boolean) =>
  write(key, JSON.stringify({ byHand, over, id: Math.random().toString(36).slice(2), tab: TAB, at: Date.now() } satisfies Press));
const since = (at: number) => Date.now() - at;

const now = (key: string, said: boolean): boolean => {
  const press = pressOn(key);
  if (!press) return said;
  if (saving.has(key)) return press.byHand;
  const over = landed.get(key) === press.id || (press.landedAt !== undefined && since(press.landedAt) > READ_MS);
  return !over && press.over === said ? press.byHand : said;
};

const stamp = (key: string, press: Press) => write(key, JSON.stringify({ ...press, landedAt: Date.now() }));
const send = (key: string, byHand: boolean, save: (byHand: boolean) => Promise<boolean>) => {
  const id = pressOn(key)?.id;
  saving.set(key, (saving.get(key) ?? 0) + 1);
  tell();
  // Started here and now: what follows a press is saved after it.
  void (async () => save(byHand))().catch(() => false).then((holds) => {
    const left = saving.get(key)! - 1;
    if (left) saving.set(key, left);
    else saving.delete(key);
    tell();
    // The list may not be drawn any more, and one that is may be a moment behind the cue.
    const press = pressOn(key);
    if (!holds || !press || press.id !== id) return;
    if (press.landedAt === undefined) stamp(key, press);
    setTimeout(() => { landed.set(key, press.id); tell(); }, 100);
  });
};

/** Whether the list is ordered by hand, and the press that says so. `mark`: the name a list without a cue
 *  is kept under, and every list was in the version before. */
export function useHandOrder(mark: string, ranks: boolean, shared: SharedOrder | undefined): [boolean, (byHand: boolean) => void] {
  const key = shared?.key ?? mark;
  const kept = useSyncExternalStore(hear, () => `${saving.has(key)} ${landed.get(key)} ${read(key)}`);
  const said = shared?.byHand, maySave = !!shared?.save;
  const [later, setLater] = useState(0);
  // One left by a reload, by a save that failed or by the version before goes to the cue as it is opened.
  // After this mount: a page opening on the cue starts its saves anew once its boxes stand.
  useEffect(() => {
    const save = shared?.save;
    if (!ranks || !shared || !save) return;
    const opened = setTimeout(() => {
      if (read(mark) !== null) {
        write(mark, null);
        if (read(key) === null) keep(key, true, false);
      }
      const press = pressOn(key);
      if (!press || press.landedAt || saving.has(key) || press.byHand === shared.byHand || now(key, shared.byHand) !== press.byHand) return;
      // Another tab's may be on its way.
      if (press.tab === TAB || since(press.at) > READ_MS) send(key, press.byHand, save);
    });
    return () => clearTimeout(opened);
    // Only as the list is opened: a choice made since is saved by its own press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ranks, maySave]);
  useEffect(() => {
    const press = pressOn(key);
    if (said === undefined || !press || saving.has(key)) return;
    const known = press.landedAt !== undefined || press.tab === TAB || since(press.at) > READ_MS;
    if (press.byHand === said || press.over !== said) {
      if (known) landed.set(key, press.id);
      if (known && press.landedAt === undefined) return stamp(key, press);
    } else if (press.landedAt === undefined) return;
    const wait = setTimeout(() => {
      if (press.landedAt !== undefined && pressOn(key)?.id === press.id) write(key, null);
      setLater((n) => n + 1);
    }, Math.max(0, READ_MS - since(press.landedAt ?? press.at)) + 1);
    return () => clearTimeout(wait);
  }, [key, said, kept, later]);
  return [said === undefined ? read(key) !== null : now(key, said), (byHand) => {
    if (!shared) return write(key, byHand ? '1' : null);
    if (now(key, shared.byHand) === byHand) return;
    keep(key, byHand, shared.byHand);
    if (shared.save) send(key, byHand, shared.save);
  }];
}

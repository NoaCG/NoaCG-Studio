// WHETHER A RANKING IS ORDERED BY HAND, for the boxes of a list (./useListRows.ts). A cue says it for
// everyone on its production (`ShowCue.handOrdered`, #4568); a list without a cue keeps it in this browser.
//
// A PRESS IS KEPT HERE UNTIL THE CUE HOLDS IT: what was chosen, and what the cue said at that moment. So
// the checkbox answers at once, and a reload or a save that failed loses nothing. Once the cue says
// anything else than it did then, the cue is right, so an old choice never hides a teammate's.
//
// ANOTHER TAB follows a press at once, and reads the cue up to 15 seconds later in a team. So it leaves a
// press it did not make alone (`mine`), and goes on with one that has landed until its own copy of the
// cue says so too (`followed`).

import { useEffect, useSyncExternalStore } from 'react';
import { pageLocal } from '../../model/practicePage';

/** What the cue says, and how this page saves it; null where the page may not edit. */
export interface SharedOrder {
  byHand: boolean;
  /** The name a press is kept under: production, cue and field. */
  key: string;
  save: ((byHand: boolean) => Promise<boolean>) | null;
}

const KEPT = 'noacg-fixed-order:';
const unstored = new Map<string, string>(); // for this tab, where the browser stores nothing or is full
/** The saves on their way, by list. The table and the picture of one list share them. */
const saving = new Map<string, number>();
/** The presses this tab made or took over, which it removes once the cue holds them. */
const mine = new Set<string>();
/** Presses of another tab that landed. */
const followed = new Map<string, Choice>();
/** By then every open tab has read the cue, so a press that no tab removed is nobody's. */
const NOBODYS_MS = 60_000;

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
  followed.delete(key);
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

interface Choice { byHand: boolean; over: boolean; at: number }
/** `1` is the mark of a list without a cue. */
const choiceOf = (raw: string | null): Choice | null => {
  if (raw === null) return null;
  try {
    const { byHand, over, at = 0 } = JSON.parse(raw) as Partial<Choice>;
    if (typeof byHand === 'boolean' && typeof over === 'boolean') return { byHand, over, at };
  } catch { /* the mark */ }
  return { byHand: true, over: false, at: 0 };
};
const press = (key: string, byHand: boolean, over: boolean) => {
  mine.add(key);
  write(key, JSON.stringify({ byHand, over, at: Date.now() }));
};
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => {
  if (!e.key?.startsWith(KEPT)) return;
  const key = e.key.slice(KEPT.length), was = choiceOf(e.oldValue);
  if (e.newValue === null && was) followed.set(key, was);
  else followed.delete(key);
});

const now = (key: string, shared: SharedOrder | undefined): boolean => {
  const kept = choiceOf(read(key));
  if (!shared) return kept?.byHand ?? false;
  if (kept && saving.has(key)) return kept.byHand;
  const choice = kept ?? followed.get(key);
  return choice?.over === shared.byHand ? choice.byHand : shared.byHand;
};

const send = (key: string, byHand: boolean, save: (byHand: boolean) => Promise<boolean>) => {
  saving.set(key, (saving.get(key) ?? 0) + 1);
  tell();
  // Started here and now: what follows a press is saved after it.
  void (async () => save(byHand))().catch(() => false).then(() => {
    const left = saving.get(key)! - 1;
    if (left) saving.set(key, left);
    else saving.delete(key);
    tell();
  });
};

/** Whether the list is ordered by hand, and the press that says so. `mark`: the name a list without a cue
 *  is kept under, and every list was in the version before. */
export function useHandOrder(mark: string, ranks: boolean, shared: SharedOrder | undefined): [boolean, (byHand: boolean) => void] {
  const key = shared?.key ?? mark;
  const kept = useSyncExternalStore(hear, () => `${saving.has(key)} ${read(key)}`);
  const said = shared?.byHand, maySave = !!shared?.save;
  // One left by a reload, by a save that failed or by the version before goes to the cue as it is opened.
  // After this mount: a page opening on the cue starts its saves anew once its boxes stand.
  useEffect(() => {
    const save = shared?.save;
    if (!ranks || !shared || !save) return;
    const said = shared.byHand;
    const opened = setTimeout(() => {
      if (read(mark) !== null) {
        write(mark, null);
        if (read(key) === null) press(key, true, false);
      }
      const choice = choiceOf(read(key));
      if (!choice || saving.has(key) || choice.over !== said || choice.byHand === said) return;
      mine.add(key);
      send(key, choice.byHand, save);
    });
    return () => clearTimeout(opened);
    // Only as the list is opened: a choice made since is saved by its own press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ranks, maySave]);
  // The cue holds it, or says something newer.
  useEffect(() => {
    if (said === undefined) return;
    const over = (choice: Choice) => choice.byHand === said || choice.over !== said;
    const choice = choiceOf(read(key)), other = followed.get(key);
    if (choice && !saving.has(key) && over(choice) && (mine.has(key) || Date.now() - choice.at > NOBODYS_MS)) {
      mine.delete(key);
      write(key, null);
    }
    if (other && over(other)) followed.delete(key);
  }, [key, said, kept]);
  return [now(key, shared), (byHand) => {
    if (!shared) return write(key, byHand ? '1' : null);
    if (now(key, shared) === byHand) return;
    press(key, byHand, shared.byHand);
    if (shared.save) send(key, byHand, shared.save);
  }];
}

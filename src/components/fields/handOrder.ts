// WHETHER A RANKING IS ORDERED BY HAND, for the boxes of a list (./useListRows.ts). A cue says it for
// everyone on its production (`ShowCue.handOrdered`, #4568); a list without a cue keeps it in this browser.
//
// A PRESS IS KEPT HERE UNTIL THE CUE HOLDS IT: what was chosen, and what the cue said at that moment. So
// the checkbox answers at once, and a reload or a save that failed loses nothing. Once the cue says
// anything else than it did then, the cue is right, so an old choice never hides a teammate's.

import { useEffect, useSyncExternalStore } from 'react';
import { pageLocal } from '../../model/practicePage';

/** What the cue says, and how this page saves it; null where the page may not edit. */
export interface SharedOrder {
  byHand: boolean;
  save: ((byHand: boolean) => Promise<boolean>) | null;
}

const KEPT = 'noacg-fixed-order:';
const unstored = new Map<string, string>(); // for this tab, where the browser stores nothing or is full
/** The saves on their way, by list. The table and the picture of one list share them. */
const saving = new Map<string, number>();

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

interface Choice { byHand: boolean; over: boolean }
/** `1` is the mark of a list without a cue, and of every list before the cue held the choice. */
const choiceOf = (raw: string | null): Choice | null => {
  if (raw === null) return null;
  try {
    const { byHand, over } = JSON.parse(raw) as Partial<Choice>;
    if (typeof byHand === 'boolean' && typeof over === 'boolean') return { byHand, over };
  } catch { /* the mark */ }
  return { byHand: true, over: false };
};

const now = (key: string, shared: SharedOrder | undefined): boolean => {
  const kept = choiceOf(read(key));
  if (!shared) return kept?.byHand ?? false;
  return kept && (saving.has(key) || kept.over === shared.byHand) ? kept.byHand : shared.byHand;
};

const send = (key: string, byHand: boolean, save: (byHand: boolean) => Promise<boolean>) => {
  saving.set(key, (saving.get(key) ?? 0) + 1);
  tell();
  void save(byHand).catch(() => false).then(() => {
    const left = saving.get(key)! - 1;
    if (left) saving.set(key, left);
    else saving.delete(key);
    tell();
  });
};

/** Whether the list is ordered by hand, and the press that says so. */
export function useHandOrder(key: string, ranks: boolean, shared: SharedOrder | undefined): [boolean, (byHand: boolean) => void] {
  const kept = useSyncExternalStore(hear, () => `${saving.has(key)} ${read(key)}`);
  const said = shared?.byHand, maySave = !!shared?.save;
  // One left by a reload, by a save that failed or by the version before goes to the cue as it is opened.
  // After this mount: a page opening on the cue starts its saves anew once its boxes stand.
  useEffect(() => {
    const save = shared?.save, said = shared?.byHand;
    if (!ranks || !save) return;
    const opened = setTimeout(() => {
      const choice = choiceOf(read(key));
      if (choice && !saving.has(key) && choice.over === said && choice.byHand !== said) send(key, choice.byHand, save);
    });
    return () => clearTimeout(opened);
    // Only as the list is opened: a choice made since is saved by its own press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ranks, maySave]);
  // The cue holds it, or says something newer.
  useEffect(() => {
    const choice = choiceOf(read(key));
    if (said !== undefined && choice && !saving.has(key) && (choice.byHand === said || choice.over !== said)) write(key, null);
  }, [key, said, kept]);
  return [now(key, shared), (byHand) => {
    if (!shared) return write(key, byHand ? '1' : null);
    if (now(key, shared) === byHand) return;
    write(key, JSON.stringify({ byHand, over: shared.byHand }));
    if (shared.save) send(key, byHand, shared.save);
  }];
}

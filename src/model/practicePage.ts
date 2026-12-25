// THE PRACTICE PAGE (docs/work-specs/practice-run/spec.md): `/app?practice#/production/<id>` runs a
// whole show and nothing reaches any equipment. A page is born practising or ordinary: app.html's
// first script decides it from the address, before anything else runs, and it never changes while the
// page lives (Q1). Everything that must behave differently asks here.

declare global {
  interface Window {
    /** Set by app.html, once and unchangeable: the production being practised, or 'leaving' while an
     *  address that cannot be practised is replaced by the ordinary one. */
    readonly __noacgPractice?: { readonly production: string; readonly copy?: boolean } | 'leaving';
  }
}

const born = typeof window === 'undefined' ? undefined : window.__noacgPractice;

/** The production this page practises; null on an ordinary page. */
export const practised: string | null = typeof born === 'object' ? born.production : null;

/** It is a copy made to be practised, because its show is published (Q12). */
export const practisesCopy = typeof born === 'object' && born.copy === true;

/** This document is being replaced by the ordinary app: nothing in it may start. */
export const leavingPractice = born === 'leaving';

/** What a page keeps in the browser, as much of `Storage` as the callers use. */
export type PageStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Storage that lives and dies with the page. `startFrom`: a key it does not hold yet is read once
 *  from there and is the page's own copy from then on. */
export function memoryStorage(startFrom: (key: string) => string | null = () => null): PageStorage {
  const kept = new Map<string, string | null>();
  return {
    getItem: (key) => {
      if (!kept.has(key)) kept.set(key, startFrom(key));
      return kept.get(key) ?? null;
    },
    setItem: (key, value) => void kept.set(key, String(value)),
    removeItem: (key) => void kept.set(key, null),
  };
}

/**
 * WHAT A PRACTICE STARTS FROM rather than from nothing: the live values and the audience's kept
 * messages and rooms, which are the show's content. What the equipment was sent, what was loaded and
 * what aired start empty.
 */
export const STARTS_FROM_THE_SHOW: ReadonlySet<string> = new Set([
  'spx-gfx-production-data',
  'spx-gfx-audience-inbox',
  'spx-gfx-audience-room',
]);

/**
 * WHERE THE PRODUCTION PAGE KEEPS WHAT ANOTHER PAGE WOULD ACT ON (Q5): what a folder owes, steps, live
 * values, leases, what was loaded or aired. An ordinary page's is the browser's own storage, under the
 * same keys as ever. A practice page's is memory: a reload, a crash or the end of the practice leaves
 * nothing for an ordinary page to send. The browser's storage is looked up at each call, because it
 * can throw where a browser refuses it, and the callers handle that.
 */
export function pageStorage(practising: boolean, browser: () => PageStorage): () => PageStorage {
  if (!practising) return browser;
  const memory = memoryStorage((key) => (STARTS_FROM_THE_SHOW.has(key) ? (browser()?.getItem(key) ?? null) : null));
  return () => memory;
}

// By their plain names: an output page in an old playout browser has no `globalThis`. Where there is no
// storage at all (a test, a worker) the caller gets none, as it always did.
export const pageLocal = pageStorage(practised !== null, () => (typeof localStorage === 'undefined' ? undefined! : localStorage));
export const pageSession = pageStorage(practised !== null, () => (typeof sessionStorage === 'undefined' ? undefined! : sessionStorage));

const OWN = practised === null ? '' : `noacg-practice:${Math.random().toString(36).slice(2)}:`;

/** The name of a lock, or of a channel between tabs. A practice page's is its own, so it takes no
 *  lock from an ordinary tab and hears and tells none. */
export const pageName = (name: string): string => OWN + name;

// WHEN THE CUE EDITOR SHOWS THE PICTURE TO TYPE ON (docs/work-specs/type-on-graphic/spec.md, "When the
// picture shows"): the setting, and the graphics that its person chose to open so. It is a look of this
// browser, never a part of the show.

import { loadPrefs, savePrefs } from './prefs.ts';

const TRIAL = 'noacg-picture-trial';
const OPEN = 'noacg-picture-open';
const STOPPED = 'noacg-picture-stopped';

/** On trial: shown only in a tab that was opened with `?picture` in the app's address. The tab remembers
 *  it, so a practice run started there, whose address carries nothing else, shows it too. */
export const pictureTrial: boolean = (() => {
  try {
    if (new URLSearchParams(location.search).has('picture')) sessionStorage.setItem(TRIAL, '1');
    return sessionStorage.getItem(TRIAL) !== null;
  } catch {
    return false;
  }
})();

/** Read once: a change in another tab does not move this page under its operator. */
let offered = loadPrefs().picture !== 'off';
/** Whether the cue editor offers "Edit on the graphic" at all. */
export const pictureOffered = (): boolean => offered;
export const offerPicture = (offer: boolean): void => {
  offered = offer;
  savePrefs({ picture: offer ? 'on' : 'off' });
};

const VERSION = 1;
const MOST = 500;

/** The graphics chosen to open with their picture, the last pressed at the end. Null: a newer build's
 *  record, which is left as it is. */
function readOpen(): string[] | null {
  try {
    const kept = JSON.parse(localStorage.getItem(OPEN) ?? 'null');
    if (typeof kept?.v === 'number' && kept.v > VERSION) return null;
    return Array.isArray(kept?.graphics) ? kept.graphics.filter((one: unknown) => typeof one === 'string') : [];
  } catch {
    return [];
  }
}
const open = new Set(readOpen() ?? []);

/** The pictures that stopped answering in this tab: they stay closed here until the button tries again. */
const stopped = new Set<string>((() => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(STOPPED) ?? '[]');
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
})());
const keepStopped = () => {
  try {
    sessionStorage.setItem(STOPPED, JSON.stringify([...stopped]));
  } catch {
    // This page keeps it.
  }
};

/** One choice for a library graphic, in every production that has it. */
export const pictureKey = (graphic: { id: string; graphicId?: string | null }): string => graphic.graphicId || graphic.id;
export const pictureOpen = (key: string): boolean => offered && open.has(key) && !stopped.has(key);
export const pictureStopped = (key: string): boolean => stopped.has(key);

/** The press on the button: the only thing that changes the choice. */
export function choosePicture(key: string, show: boolean): void {
  if (show) open.add(key);
  else open.delete(key);
  if (stopped.delete(key)) keepStopped();
  // Read again, so that what another tab chose for other graphics stays.
  const stored = readOpen();
  if (!stored) return;
  const graphics = [...stored.filter((one) => one !== key), ...(show ? [key] : [])].slice(-MOST);
  try {
    localStorage.setItem(OPEN, JSON.stringify({ v: VERSION, graphics }));
  } catch {
    // This page keeps it.
  }
}

export function pictureStops(key: string): void {
  stopped.add(key);
  keepStopped();
}

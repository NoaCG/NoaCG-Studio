// WHEN THE CUE EDITOR SHOWS THE PICTURE TO TYPE ON (docs/work-specs/type-on-graphic/spec.md, "When the
// picture shows"): the setting, and what the operator hid or showed for one graphic. It is a look of this
// page, never a part of the show.

import { loadPrefs, savePrefs, type PictureMode } from './prefs';

const TRIAL = 'noacg-picture-trial';
const PRESSED = 'noacg-picture-pressed';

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
let mode: PictureMode = (() => {
  const stored = loadPrefs().picture;
  return stored === 'on' || stored === 'off' ? stored : 'auto';
})();

/** What was pressed for single graphics, by id: shown or hidden, under the setting of then. */
let pressed: Record<string, boolean> = (() => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(PRESSED) ?? 'null');
    return kept?.mode === mode && kept.graphics ? kept.graphics : {};
  } catch {
    return {};
  }
})();
const keep = () => {
  try {
    sessionStorage.setItem(PRESSED, JSON.stringify({ mode, graphics: pressed }));
  } catch {
    // This page keeps it.
  }
};

export const pictureMode = (): PictureMode => mode;
export const setPictureMode = (next: PictureMode): void => {
  mode = next;
  pressed = {};
  keep();
  savePrefs({ picture: next });
};

/** Whether a graphic's picture is shown when its cue is opened. */
export const pictureShown = (graphic: string, fields: number, table: boolean): boolean =>
  mode !== 'off' && (pressed[graphic] ?? (mode === 'on' || fields >= 5 || table));
export const showPicture = (graphic: string, show: boolean): void => {
  pressed = { ...pressed, [graphic]: show };
  keep();
};

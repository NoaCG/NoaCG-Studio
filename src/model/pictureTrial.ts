// TYPING ON THE PICTURE OF THE GRAPHIC is on trial (docs/work-specs/type-on-graphic/spec.md): shown
// only in a tab that was opened with `?picture` in the app's address. The tab remembers it, so a
// practice run started there, whose address carries nothing else, shows it too.

const KEY = 'noacg-picture-trial';
const HIDDEN = 'noacg-picture-hidden';

export const pictureTrial: boolean = (() => {
  try {
    if (new URLSearchParams(location.search).has('picture')) sessionStorage.setItem(KEY, '1');
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
})();

/** The operator's choice to work without the picture, for every graphic, kept in this browser
 *  for its practice runs too: it is a look, not a part of the show. */
let hidden = false; // for this page, where the browser stores nothing or is full
export const pictureHidden = (): boolean => {
  try {
    return hidden || localStorage.getItem(HIDDEN) !== null;
  } catch {
    return hidden;
  }
};
export const hidePicture = (hide: boolean): void => {
  hidden = hide;
  try {
    if (hide) localStorage.setItem(HIDDEN, '1');
    else localStorage.removeItem(HIDDEN);
  } catch {
    // This page keeps the choice.
  }
};

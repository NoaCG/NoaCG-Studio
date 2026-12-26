// TYPING ON THE PICTURE OF THE GRAPHIC is on trial (docs/work-specs/type-on-graphic/spec.md): shown
// only in a tab that was opened with `?picture` in the app's address. The tab remembers it, so a
// practice run started there, whose address carries nothing else, shows it too.

const KEY = 'noacg-picture-trial';

export const pictureTrial: boolean = (() => {
  try {
    if (new URLSearchParams(location.search).has('picture')) sessionStorage.setItem(KEY, '1');
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
})();

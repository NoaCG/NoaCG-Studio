/** On trial (#4685): one compact card for a graphic's live controls, drawn only in a tab that was opened
 *  with `?livecard` in the app's address. The tab remembers it, so a practice run started there, whose
 *  address carries nothing else, shows it too. */
export const liveCardTrial: boolean = (() => {
  try {
    if (new URLSearchParams(location.search).has('livecard')) sessionStorage.setItem('noacg-live-card-trial', '1');
    return sessionStorage.getItem('noacg-live-card-trial') !== null;
  } catch {
    return false;
  }
})();

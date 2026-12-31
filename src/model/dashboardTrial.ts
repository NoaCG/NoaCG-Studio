/** Pages of buttons, not shown to everybody yet (#4868): only in a tab that was opened with `?dashboard`
 *  in the app's address. The tab remembers it, so a practice run started there shows them too. */
export const dashboardTrial: boolean = (() => {
  try {
    if (new URLSearchParams(location.search).has('dashboard')) sessionStorage.setItem('noacg-dashboard-trial', '1');
    return sessionStorage.getItem('noacg-dashboard-trial') !== null;
  } catch {
    return false;
  }
})();


deskClockAt = { hours: 'f2', way: 'f3', draw: 'place-clock' };
function deskBefore() {
  deskClock();
  deskHide('.place .desk-bar', !deskText('f0'));
  deskHide('.place .desk-sheet', !deskText('f1') && deskHours(deskText('f2')) === null);
}

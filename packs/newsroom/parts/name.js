
function deskBefore() {
  var none = !deskText('f0');
  var bare = !deskText('f1');
  deskHide('.name .desk-sheet, .name .desk-rule', none);
  deskHide('.name .desk-bar', none && bare);
  document.querySelector('.name .desk-bar').classList.toggle('is-bare', bare);
}

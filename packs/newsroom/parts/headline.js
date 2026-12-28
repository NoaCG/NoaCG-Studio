
function deskBefore() {
  var bare = !deskText('f0');
  var none = !deskText('f1');
  deskHide('.headline .desk-sheet, .headline .desk-rule', none);
  deskHide('.headline .desk-bar', none && bare);
  document.querySelector('.headline .desk-bar').classList.toggle('is-bare', bare);
}

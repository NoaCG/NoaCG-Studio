// A picture is measured when it is here. One that cannot be loaded leaves no empty place.
document.addEventListener('load', function (event) { if (event.target.tagName === 'IMG') deskDress(); }, true);
document.addEventListener('error', function (event) {
  if (event.target.tagName !== 'IMG') return;
  event.target.parentNode.classList.remove('has-image');
  deskDress();
}, true);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', deskDress); else deskDress();
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(deskDress);
  // An accented letter can bring a file of its own, later.
  if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', deskDress);
}

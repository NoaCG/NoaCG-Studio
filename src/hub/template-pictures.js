// THE TEMPLATE PICTURES' LOADER, inlined by scripts/catalog-pages.mjs before the pictures on the
// templates hub and on every template page. Inlined, so it is never one more request that can be
// refused; without JavaScript the pictures are ordinary `loading="lazy"` images.
//
// A browser's own lazy loading starts far below the screen: opening the hub asked for 110 pictures
// within a second and a scroll through it for several hundred, which the host's flood protection
// answers with refusals, and a refused picture stayed empty for good. This asks for the pictures
// near the screen only, a few at a time. After a refusal it waits, then tries one picture until one
// arrives.
(function () {
  if (!('IntersectionObserver' in window) || !('MutationObserver' in window)) return;
  var OWN = 'img[src^="/template-previews/"]';
  // An empty picture of the same shape: a browser marks one with no address, or a refused one, as broken.
  var EMPTY = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="120" height="63"/%3E';
  var AT_ONCE = 6;
  var SETTLE_MS = 250; // a picture scrolled past faster than this is never asked for
  var FIRST_WAIT_MS = 2000;
  var LONGEST_WAIT_MS = 15000;

  var near = new Map(); // near the screen and not loaded: since when, the next to ask for first
  var asked = new Set();
  var wait = 0; // the last pause after a refusal, 0 while pictures arrive
  var paused = false;
  var timer = 0;

  function ask() {
    clearTimeout(timer);
    timer = 0;
    paused = false;
    var settling = false;
    near.forEach(function (since, img) {
      if (asked.has(img)) return;
      if (performance.now() - since < SETTLE_MS) settling = true;
      else if (asked.size < (wait ? 1 : AT_ONCE)) {
        asked.add(img);
        img.loading = 'eager'; // or the browser may put it off again and answer neither way
        img.src = img.dataset.src;
      }
    });
    if (settling) askSoon();
  }
  function askSoon() {
    if (!timer) timer = setTimeout(ask, SETTLE_MS);
  }

  var watcher = new IntersectionObserver(
    function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) near.set(entry.target, performance.now());
        else near.delete(entry.target);
      });
      askSoon();
    },
    { rootMargin: '400px 0px' },
  );

  function hold(img) {
    img.dataset.src = img.getAttribute('src');
    img.src = EMPTY;
    watcher.observe(img);
  }

  // `load` and `error` do not bubble, so both are heard on the way down.
  document.addEventListener(
    'load',
    function (event) {
      var img = event.target;
      if (!asked.delete(img)) return;
      near.delete(img);
      watcher.unobserve(img);
      if (paused) return; // asked for before the refusal, so no sign that it is over
      wait = 0;
      ask();
    },
    true,
  );
  document.addEventListener(
    'error',
    function (event) {
      var img = event.target;
      if (asked.delete(img)) {
        img.src = EMPTY;
        if (near.delete(img)) near.set(img, 0); // behind the others
      } else if (img instanceof HTMLImageElement && img.matches(OWN)) {
        hold(img); // one the page asked for itself: a template page's large picture
      } else return;
      if (paused) return; // the rest of the same refusal
      paused = true;
      wait = Math.min(wait * 2 || FIRST_WAIT_MS, LONGEST_WAIT_MS);
      clearTimeout(timer);
      timer = setTimeout(ask, wait);
    },
    true,
  );

  // Take each lazy picture over as the parser adds it, before the browser asks for it.
  function take() {
    document.querySelectorAll(OWN + '[loading="lazy"]:not([data-src])').forEach(hold);
  }
  var parser = new MutationObserver(take);
  parser.observe(document, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', function () {
    take();
    parser.disconnect();
  });
})();

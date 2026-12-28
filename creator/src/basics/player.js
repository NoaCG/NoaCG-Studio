// pictureAddress(): the only addresses a picture field may set - a path in the package,
// http(s), a data:image payload, a blob or a local file. Anything else (a javascript: URL)
// comes back empty, so a value from a feed is never run or loaded as anything but a picture.
function pictureAddress(value) {
  var url = value == null ? '' : String(value).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
  var scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\t\n\r]/g, ''));
  if (!scheme) return url;
  var name = scheme[1].toLowerCase();
  if (name === 'http' || name === 'https' || name === 'blob' || name === 'file') return url;
  if (name === 'data' && /^data:image\//i.test(url)) return url;
  return '';
}

// Write one field value into its element. Text fields get plain
// text (operator input never runs as HTML); an <img id="fN"> gets the value as its image path.
function setFieldValue(el, value) {
  if (el.tagName === 'IMG') {
    var src = pictureAddress(value);
    if (src) { el.src = src; el.style.display = ''; }
    else { el.removeAttribute('src'); el.style.display = 'none'; }  // empty hides the image
    // The img's parent gets .has-image so the CSS can hide a placeholder mark, resize, etc.
    if (el.parentNode && el.parentNode.classList) el.parentNode.classList.toggle('has-image', !!src);
  } else if (el.tagName === 'image') {
    // An SVG picture slot (an imported design's own <image> layer): swap its href. Empty
    // restores the picture the designer drew, so an untouched field changes nothing.
    if (!el.hasAttribute('data-orig-href')) el.setAttribute('data-orig-href', el.getAttribute('href') || '');
    el.setAttribute('href', pictureAddress(value) || pictureAddress(el.getAttribute('data-orig-href')));
  } else {
    el.textContent = value;
  }
}

// update(data): SPX sends field values as JSON, e.g. {"f0":"Ada","f1":"Engineer"}.
// Each value is written into the element whose id matches the field name (f0 -> id="f0").
function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  for (var key in fields) {
    var el = document.getElementById(key);
    if (el) setFieldValue(el, fields[key]);
  }
  // The countdown reads its length again from the field that was just written.
  if (typeof clockDataUpdated === 'function') clockDataUpdated();
  basicsDress();
}

// play(): take the graphic on air — run the entrance timeline.
function play() {
  gsap.killTweensOf('*');          // stop any animation that is still running
  basicsDress();
  buildInTimeline();
}

// stop(): take the graphic off air — run the exit timeline.
function stop() {
  gsap.killTweensOf('*');
  buildOutTimeline();
}

// next(): SPX Continue — advance the graphic one step along its default path. Returns the
// timeline it started, or null when there is nothing to advance to (a single-step graphic, or
// a state machine that refused the move) — a playout wrapper must not move its own step
// pointer past a refusal.
function next() {
  return (typeof revealNextStep === 'function') ? revealNextStep() : null;
}

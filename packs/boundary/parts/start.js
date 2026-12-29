// ---- What SPX and NoaCG call ----
function update(data) {
  var fields = typeof data === 'string' ? JSON.parse(data) : data;
  for (var key in fields) {
    if (!/^f\d+$/.test(key) || !el(key)) { continue; }
    setFieldValue(el(key), fields[key]);
    if (typeof matchClockUpdate === 'function') { matchClockUpdate(key, fields[key] === null ? '' : String(fields[key])); }
  }
  dress();
}
function play() { gsap.killTweensOf('*'); dress(); return buildInTimeline(); }
function stop() { gsap.killTweensOf('*'); return buildOutTimeline(); }
function next() { return typeof revealNextStep === 'function' ? revealNextStep() : null; }

// A picture is measured when it is here, and one that cannot be fetched leaves its place.
document.addEventListener('load', function (event) { if (event.target.tagName === 'IMG') { dress(); } }, true);
document.addEventListener('error', function (event) {
  if (event.target.tagName === 'IMG') { event.target.parentNode.classList.remove('has-image'); dress(); }
}, true);
if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', dress); } else { dress(); }
if (document.fonts && document.fonts.ready) {
  // Both files are fetched up front: an accented letter that brings one later would be measured before it is here.
  document.fonts.forEach(function (face) { face.load().then(null, function () {}); });
  document.fonts.ready.then(dress);
  if (document.fonts.addEventListener) { document.fonts.addEventListener('loadingdone', dress); }
}
// A reset clears every size that was set here.
if (typeof noacgResetGraphic === 'function') {
  (function (reset) { noacgResetGraphic = function () { reset.apply(this, arguments); dress(); }; })(noacgResetGraphic);
}

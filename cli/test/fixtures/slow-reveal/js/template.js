// A two-step reveal for `noacg coverage`'s settled frame: the score's reveal runs 2.4 s, longer
// than the strip's fixed 1.5 s.
function update(data) {
  var fields = typeof data === 'string' ? JSON.parse(data) : data;
  for (var key in fields) {
    var el = document.getElementById(key);
    if (el) el.textContent = fields[key];
  }
}
function play() {
  gsap.set('.score', { opacity: 0 });
  gsap.to('.graphic', { opacity: 1, duration: 0.4 });
}
function next() {
  gsap.to('.score', { opacity: 1, duration: 2.4, ease: 'none' });
}
function stop() {
  gsap.to('.graphic', { opacity: 0, duration: 0.4 });
}

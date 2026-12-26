  var show = null;
  function one(id, name, note, c, seed) {
    if (!name) { el(id).innerHTML = ''; return; }
    el(id).innerHTML = '<svg class="cloud" viewBox="0 0 460 400" aria-hidden="true"><g class="drift">' + trail([[120, 170, 62], [210, 130, 74], [300, 180, 56], [70, 270, 66], [360, 270, 54], [140, 300, 78], [260, 310, 74]], 1, 24, c, seed) + '</g></svg>' +
      '<div class="bar plate"><div class="name line">' + esc(name) + '</div>' + (note ? '<div class="note line">' + esc(note) + '</div>' : '') + '</div>';
    fit(el(id).querySelector('.name'), 110, 48);
    if (note) { fit(el(id).querySelector('.note'), 50, 28); }
  }
  function paint() {
    one('one', val('f0'), val('f1'), SMOKE.orange, 3);
    one('two', val('f2'), val('f3'), SMOKE.blue, 8);
  }
  window.update = function (data) { write(data); paint(); if (living.length) { drift(); } };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root');
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 }, 0);
    var both = ['one', 'two'];
    for (var i = 0; i < 2; i += 1) {
      if (!el(both[i]).firstChild) { continue; }
      gather('#' + both[i], {}, i * 0.12, show);
      show.fromTo('#' + both[i] + ' .bar', { scaleX: 0, transformOrigin: '0 50%' }, { scaleX: 1, duration: 0.5, ease: 'power4.out' }, 0.3 + i * 0.12)
        .fromTo('#' + both[i] + ' .name, #' + both[i] + ' .note', { autoAlpha: 0, x: -40 }, { autoAlpha: 1, x: 0, duration: 0.35, ease: 'power3.out', stagger: 0.08 }, 0.55 + i * 0.12);
    }
    drift();
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline({ onComplete: still });
    if (document.querySelector('.bar')) {
      show.to('.name, .note', { autoAlpha: 0, duration: 0.15 }, 0).to('.bar', { scaleX: 0, duration: 0.35, ease: 'power3.in' }, 0.05);
    }
    clearOff('#root', show, 0.15);
    show.set('#root', { autoAlpha: 0 }, 0.85);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

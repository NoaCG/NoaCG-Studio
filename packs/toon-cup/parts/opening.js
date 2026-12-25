  var show = null;
  function player(name, race, alt) {
    var key = raceKey(val(race));
    var h = hue(key, alt);
    return '<div class="plate" style="background:' + h.base + ';color:' + h.text + '">' + token(key, alt) + '<span class="line">' + esc(val(name)) + '</span></div>';
  }
  function paint() {
    if (!el('sky').firstChild) {
      el('sky').innerHTML = space(960, 620, 880);
      el('crew').innerHTML = toon('protoss', 'three') + toon('terran', 'one') + toon('zerg', 'two');
    }
    el('event').textContent = val('f0');
    el('message').textContent = val('f1');
    el('message').parentNode.style.display = val('f1') ? '' : 'none';
    var html = '';
    if (val('f3') && val('f5')) {
      html = (val('f2') ? '<div class="plate round"><span class="line">' + esc(val('f2')) + '</span></div>' : '') + player('f3', 'f4', false) + player('f5', 'f6', raceKey(val('f4')) === raceKey(val('f6')));
    }
    el('nextup').innerHTML = html;
    var names = document.querySelectorAll('#nextup .plate:not(.round) .line');
    for (var i = 0; i < names.length; i += 1) { fit(names[i], 68, 36); }
    fit(el('event'), 230, 70);
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .toon');
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.35 }, 0)
      .fromTo('.one', { y: -900 }, { y: 0, duration: 0.55, ease: 'bounce.out' }, 0.3)
      .fromTo('.three', { y: -900 }, { y: 0, duration: 0.55, ease: 'bounce.out' }, 0.5)
      .fromTo('.two', { y: 700 }, { y: 0, duration: 0.5, ease: 'back.out(1.6)' }, 0.75)
      .fromTo('#event', { scale: 0.3, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.55, ease: 'back.out(1.8)' }, 0.7)
      .fromTo('.message', { scale: 0, rotation: 14, xPercent: -50, x: 0, autoAlpha: 1 }, { scale: 1, rotation: -2, duration: 0.5, ease: 'back.out(2)' }, 1.05)
      .fromTo('.nextup', { y: 280 }, { y: 0, duration: 0.5, ease: 'back.out(1.3)' }, 1.25);
    alive();
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline();
    show.to('.toon', { y: 760, duration: 0.4, ease: 'back.in(1.4)', stagger: 0.05 }, 0)
      .to('#event, .message', { autoAlpha: 0, duration: 0.2 }, 0.1)
      .to('.nextup', { y: 280, duration: 0.3, ease: 'power2.in' }, 0)
      .to('#root', { autoAlpha: 0, duration: 0.25 }, 0.45);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

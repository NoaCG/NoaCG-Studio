  var show = null;
  function paint() {
    if (!el('bandA').firstChild) {
      el('bandA').innerHTML = half('cutA', 'terran', RACES.terran.tints, 640);
      el('bandB').innerHTML = half('cutB', 'zerg', RACES.zerg.tints, 1280);
      el('bandC').innerHTML = half('cutC', 'protoss', RACES.protoss.tints, 2100);
      gsap.set('#bandB .drift', { x: 560 });
      el('bandB').querySelector('.drift').firstChild.setAttribute('x', '-1200');
      el('bandC').querySelector('.drift').setAttribute('data-shift', '1');
    }
    el('event').textContent = val('f0');
    el('message').textContent = val('f1');
    el('message').parentNode.style.display = val('f1') ? '' : 'none';
    var html = '';
    if (val('f3') && val('f5')) {
      html = (val('f2') ? '<div class="round line">' + esc(val('f2')) + '</div>' : '') + player('f3', 'f4', false) + player('f5', 'f6', raceKey(val('f4')) === raceKey(val('f6')));
    }
    el('nextup').innerHTML = html;
    var names = document.querySelectorAll('#nextup .who .line');
    for (var i = 0; i < names.length; i += 1) { fit(names[i], 76, 40); }
    fit(el('event'), 300, 80);
  }
  function player(name, race, second) {
    var key = raceKey(val(race));
    var r = look(key, second);
    return '<div class="who" style="background:' + r.base + ';color:' + r.text + '">' + mark(key) + '<span class="line">' + esc(val(name)) + '</span></div>';
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .drift');
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#bandA', { y: -1180 }, { y: 0, duration: 0.7, ease: 'expo.inOut' }, 0)
      .fromTo('#bandB', { y: 1180 }, { y: 0, duration: 0.7, ease: 'expo.inOut' }, 0.1)
      .fromTo('#bandC', { y: -1180 }, { y: 0, duration: 0.7, ease: 'expo.inOut' }, 0.2)
      .fromTo('.slab', { scaleY: 0 }, { scaleY: 1, duration: 0.4, ease: 'power3.out' }, 0.75)
      .fromTo('#event', { yPercent: 60, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.5, ease: 'power4.out' }, 0.95)
      .fromTo('.message', { xPercent: -50, x: 0, autoAlpha: 0, scale: 0.8 }, { autoAlpha: 1, scale: 1, duration: 0.4, ease: 'back.out(1.8)' }, 1.25)
      .fromTo('.nextup', { y: 260 }, { y: 0, duration: 0.5, ease: 'power4.out' }, 1.4);
    gsap.fromTo('#bandA .drift', { x: -16 }, { x: 16, duration: 14, ease: 'sine.inOut', yoyo: true, repeat: -1 });
    gsap.fromTo('#bandB .drift', { x: 545 }, { x: 575, duration: 16, ease: 'sine.inOut', yoyo: true, repeat: -1 });
    gsap.fromTo('#bandC .drift', { x: 1000 }, { x: 1030, duration: 18, ease: 'sine.inOut', yoyo: true, repeat: -1 });
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline();
    show.to('.slab, .message, .nextup', { autoAlpha: 0, duration: 0.25 }, 0)
      .to('#bandA, #bandC', { y: 1180, duration: 0.6, ease: 'expo.in' }, 0.1)
      .to('#bandB', { y: -1180, duration: 0.6, ease: 'expo.in' }, 0.1)
      .set('#root', { autoAlpha: 0 }).set('.slab, .message, .nextup', { autoAlpha: 1 });
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

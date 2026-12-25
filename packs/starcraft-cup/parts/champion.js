  var show = null;
  function paint() {
    var key = raceKey(val('f3'));
    var r = RACES[key];
    if (el('wash').getAttribute('data-for') !== key) {
      el('wash').setAttribute('data-for', key);
      el('wash').innerHTML = '<svg class="surface" viewBox="0 0 1920 1080" aria-hidden="true"><g class="drift">' + surface(key, r.tints) + '</g></svg>';
      el('giant').innerHTML = mark(key);
      el('giant').style.color = key === 'protoss' ? '#fff0c2' : SECOND[key].base;
    }
    document.querySelector('.words').style.color = r.text;
    el('event').textContent = val('f0');
    el('head').textContent = val('f1');
    el('name').textContent = val('f2');
    el('foot').textContent = [val('f4'), val('f5')].join(val('f4') && val('f5') ? ' \u00b7 ' : '');
    fit(el('name'), 480, 160);
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .drift');
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#wash', { yPercent: 100 }, { yPercent: 0, duration: 0.7, ease: 'expo.inOut' }, 0)
      .fromTo('#giant', { scale: 3.2, rotation: 40, autoAlpha: 0 }, { scale: 1, rotation: 0, autoAlpha: 1, duration: 0.9, ease: 'expo.out' }, 0.45)
      .fromTo('.event, .head', { x: -1200 }, { x: 0, duration: 0.6, ease: 'power4.out', stagger: 0.07 }, 0.7)
      .fromTo('.name', { x: -1900 }, { x: 0, duration: 0.8, ease: 'power4.out' }, 0.85)
      .fromTo('.foot', { autoAlpha: 0, y: 80 }, { autoAlpha: 1, y: 0, duration: 0.5, ease: 'power3.out' }, 1.35);
    drift();
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline();
    show.to('.words', { autoAlpha: 0, duration: 0.25 }, 0)
      .to('#giant', { scale: 0.6, autoAlpha: 0, duration: 0.4, ease: 'power2.in' }, 0)
      .to('#wash', { yPercent: -100, duration: 0.6, ease: 'expo.inOut' }, 0.15)
      .set('#root', { autoAlpha: 0 }).set('.words', { autoAlpha: 1 });
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

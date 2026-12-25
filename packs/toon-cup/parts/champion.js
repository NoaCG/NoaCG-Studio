  var show = null;
  function rays(h) {
    var s = '';
    for (var i = 0; i < 18; i += 1) {
      var a = i * Math.PI / 9;
      s += '<path fill="' + h.base + '" opacity=".5" d="M1420 560L' + (1420 + Math.cos(a) * 2000).toFixed(0) + ' ' + (560 + Math.sin(a) * 2000).toFixed(0) + 'L' + (1420 + Math.cos(a + 0.17) * 2000).toFixed(0) + ' ' + (560 + Math.sin(a + 0.17) * 2000).toFixed(0) + 'z"/>';
    }
    return '<svg class="space" viewBox="0 0 1920 1080" aria-hidden="true"><rect width="1920" height="1080" fill="' + h.deep + '"/><g class="rays">' + s + '</g><circle cx="1420" cy="560" r="430" fill="' + h.base + '" opacity=".6"/><g stroke="' + LINE + '" stroke-width="12"><ellipse cx="1420" cy="1500" rx="1300" ry="580" fill="#8677dc"/></g></svg>';
  }
  function trophy() {
    return '<svg viewBox="0 0 300 360" stroke="' + LINE + '" stroke-width="12" stroke-linejoin="round" aria-hidden="true">' + shape('M70 50H20q-6 110 84 120l10-34q-50-8-50-56zM230 50h50q6 110-84 120l-10-34q50-8 50-56z', '#e28e06') + shape('M62 20h176q0 200-88 206Q62 220 62 20z', '#ffc52e') + shape('M200 30q0 130-50 186 76-10 78-186z', '#e28e06', FLAT) + shape('M88 44q4 70 24 110', 'none', ' stroke="#fff0a6" stroke-width="16" stroke-linecap="round"') + shape('M132 222h36l12 60h-60z', '#ffc52e') + shape('M80 282h140v62H80z', '#46507e') + star(150, 100, 40, '#ffffff') + '</svg>';
  }
  function paint() {
    var key = raceKey(val('f3'));
    var h = hue(key);
    if (el('wash').getAttribute('data-for') !== key) {
      el('wash').setAttribute('data-for', key);
      el('wash').innerHTML = rays(h);
      el('hero').innerHTML = toon(key);
      el('cup').innerHTML = trophy();
      var c = ['#ffe25a', '#ff7d9d', '#5df2ff', '#ffffff', '#8ff5df'];
      var html = '';
      for (var i = 0; i < 44; i += 1) { html += '<i style="left:' + Math.round(noise(i + 3) * 1880) + 'px;top:' + Math.round(noise(i + 70) * 1000) + 'px;width:' + (16 + Math.round(noise(i) * 18)) + 'px;height:' + (12 + Math.round(noise(i + 7) * 12)) + 'px;background:' + c[i % 5] + ';transform:rotate(' + i * 47 % 180 + 'deg)' + (i % 3 ? '' : ';border-radius:50%') + '"></i>'; }
      el('bits').innerHTML = html;
    }
    el('event').textContent = val('f0');
    el('head').textContent = val('f1');
    el('name').textContent = val('f2');
    el('foot').textContent = [val('f4'), val('f5')].join(val('f4') && val('f5') ? ' \u00b7 ' : '');
    fit(el('name'), 300, 72);
    fit(el('foot'), 54, 32);
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .toon, #bits i, .rays');
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#wash', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0)
      .fromTo('#hero .toon', { y: -1200 }, { y: 0, duration: 0.7, ease: 'bounce.out' }, 0.25)
      .fromTo('#cup svg', { scale: 0, transformOrigin: '50% 100%' }, { scale: 1, duration: 0.55, ease: 'back.out(2.2)' }, 0.95)
      .fromTo('.event, .head', { x: -1300 }, { x: 0, duration: 0.5, ease: 'back.out(1.1)', stagger: 0.08 }, 0.6)
      .fromTo('.name', { scale: 0, transformOrigin: '0% 60%' }, { scale: 1, duration: 0.6, ease: 'back.out(1.7)' }, 0.95)
      .fromTo('.foot', { autoAlpha: 0, y: 60 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: 'back.out(1.6)' }, 1.4)
      .fromTo('#bits i', { y: -1150, autoAlpha: 1 }, { y: 0, duration: 1.3, ease: 'power2.out', stagger: { amount: 0.8, from: 'random' } }, 0.8);
    gsap.fromTo('.rays', { rotation: 0, svgOrigin: '1420 560' }, { rotation: 20, duration: 24, ease: 'none', repeat: -1 });
    alive();
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline();
    show.to('.words', { x: -1400, duration: 0.4, ease: 'back.in(1.1)' }, 0)
      .to('#hero .toon, #cup svg', { y: 1100, duration: 0.45, ease: 'back.in(1.2)' }, 0)
      .to('#root', { autoAlpha: 0, duration: 0.25 }, 0.4)
      .set('.words', { x: 0 }).set('#cup svg', { y: 0 });
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

  var show = null;
  var on = false;
  function paint() {
    var c = smokeOf(val('f3'));
    if (el('bank').getAttribute('data-for') !== c.b) {
      el('bank').setAttribute('data-for', c.b);
      el('bank').innerHTML = svg('<g class="back">' + floor(240, WHITE, 4) + '</g><g class="front">' + floor(170, c, 9) + '</g>');
      if (on) { drift(); }
    }
    el('words').style.color = c.t;
    el('event').textContent = val('f0');
    el('event').parentNode.style.display = val('f0') ? '' : 'none';
    fit(el('event'), 60, 32);
    el('heading').textContent = val('f1');
    fit(el('heading'), 120, 56);
    names('name', val('f2'), 330, 100);
    el('result').textContent = val('f4');
    fit(el('result'), 76, 40);
    var rows = lines('f5');
    var html = '';
    for (var i = 0; i < rows.length && i < 5; i += 1) { html += '<div class="plate"><div class="line">' + esc(rows[i].join(' ')) + '</div></div>'; }
    el('five').innerHTML = html;
    var row = el('five');
    for (var n = 68; n > 30; n -= 4) {
      var wide = 0;
      for (i = 0; i < row.children.length; i += 1) { row.children[i].style.fontSize = n + 'px'; row.children[i].style.flexShrink = '0'; }
      for (i = 0; i < row.children.length; i += 1) { wide += row.children[i].offsetWidth + 16; }
      if (wide <= 1720) { break; }
    }
    for (i = 0; i < row.children.length; i += 1) { row.children[i].style.flexShrink = '1'; }
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .event, .words > *');
    on = true;
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 }).set('.five', { y: 0 }, 0).fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0);
    gather('.back', { y: 1000 }, 0.05, show);
    gather('.front', { y: 1000 }, 0.4, show);
    show.fromTo('.name', { scale: 2.4, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.5, ease: 'power4.in' }, 0.85)
      .fromTo('#words', { y: 0 }, { y: 14, duration: 0.07, yoyo: true, repeat: 3 }, 1.35)
      .fromTo('.heading', { y: 90, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.45, ease: 'power4.out' }, 1.4)
      .fromTo('.result', { y: -60, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.45, ease: 'power4.out' }, 1.5)
      .fromTo('.event', { y: -260, xPercent: -50, x: 0 }, { y: 0, duration: 0.5, ease: 'power4.out' }, 1.4);
    var men = document.querySelectorAll('.five .plate');
    if (men.length) { show.fromTo(men, { y: 300 }, { y: 0, duration: 0.5, ease: 'back.out(1.3)', stagger: 0.08 }, 1.6); }
    drift();
  };
  window.next = function () {};
  window.stop = function () {
    on = false;
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline({ onComplete: still });
    show.to('.words > *', { autoAlpha: 0, duration: 0.25 }, 0)
      .to('.event', { y: -260, duration: 0.35, ease: 'power3.in' }, 0)
      .to('.five', { y: 300, duration: 0.35, ease: 'power3.in' }, 0)
      .to('.body', { y: 1000, duration: 0.5, ease: 'power3.in' }, 0.1);
    clearOff('#bank', show, 0.1);
    show.to('#root', { autoAlpha: 0, duration: 0.25 }, 0.6).set('.five', { y: 0 });
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

  var show = null;
  var on = false;
  function five(id, field) {
    var rows = lines(field);
    var html = '';
    for (var i = 0; i < rows.length && i < 5; i += 1) { html += '<div class="man"><b class="line">' + esc(rows[i].join(' ')) + '</b></div>'; }
    el(id).innerHTML = html;
    var men = el(id).querySelectorAll('b');
    for (i = 0; i < men.length; i += 1) { fit(men[i], 112, 44); }
  }
  function paint() {
    var c = pair(val('f2'), val('f4'));
    var key = c[0].b + c[1].b;
    if (el('bankA').getAttribute('data-for') !== key) {
      el('bankA').setAttribute('data-for', key);
      el('bankA').innerHTML = svg(wall(985, c[0], 7));
      el('bankB').innerHTML = svg(mirror(wall(985, c[1], 18)));
      if (on) { drift(); }
    }
    el('stage').textContent = val('f0');
    fit(el('stage'), 88, 44);
    names('teamA', val('f1'), 110, 42);
    names('teamB', val('f3'), 110, 42);
    el('sideA').style.color = c[0].t;
    el('sideB').style.color = c[1].t;
    five('fiveA', 'f5');
    five('fiveB', 'f6');
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .round, .team');
    on = true;
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 }).fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0);
    gather('#bankA', { x: -1000 }, 0.05, show);
    gather('#bankB', { x: -1000 }, 0.05, show);
    show.fromTo('.a .team', { x: -900 }, { x: 0, duration: 0.6, ease: 'power4.out' }, 0.5)
      .fromTo('.b .team', { x: 900 }, { x: 0, duration: 0.6, ease: 'power4.out' }, 0.5)
      .fromTo('.a .man', { x: -900 }, { x: 0, duration: 0.6, ease: 'power4.out', stagger: 0.08 }, 0.6)
      .fromTo('.b .man', { x: 900 }, { x: 0, duration: 0.6, ease: 'power4.out', stagger: 0.08 }, 0.6)
      .fromTo('.round', { y: -300, xPercent: -50, x: 0 }, { y: 0, duration: 0.55, ease: 'power4.out' }, 0.8);
    drift();
  };
  window.next = function () {};
  window.stop = function () {
    on = false;
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline({ onComplete: still });
    show.to('.a .team, .a .man', { x: -900, duration: 0.4, ease: 'power3.in', stagger: 0.02 }, 0)
      .to('.b .team, .b .man', { x: 900, duration: 0.4, ease: 'power3.in', stagger: 0.02 }, 0)
      .to('.round', { y: -300, duration: 0.35, ease: 'power2.in' }, 0)
      .to('.body', { x: -1000, duration: 0.45, ease: 'power3.in' }, 0.1);
    clearOff('#root', show, 0.1);
    show.to('#root', { autoAlpha: 0, duration: 0.25 }, 0.55);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

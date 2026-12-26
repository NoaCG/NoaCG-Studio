  var show = null;
  var on = false;
  function paint() {
    var c = pair(val('f5'), val('f7'));
    var both = !!(val('f4') && val('f6'));
    var key = both + c[0].b + c[1].b;
    if (el('bank').getAttribute('data-for') !== key) {
      el('bank').setAttribute('data-for', key);
      el('bank').innerHTML = svg('<g class="back">' + floor(560, WHITE, 3) + '</g>' +
        (both ? '<g class="left">' + heap(820, 420, c[0], 5) + '</g><g class="right">' + mirror(heap(820, 420, c[1], 16)) + '</g>' : ''));
      if (on) { drift(); }
    }
    names('event', val('f0'), 300, 96);
    el('message').textContent = val('f1');
    el('message').parentNode.style.display = val('f1') ? '' : 'none';
    el('next').style.display = both ? '' : 'none';
    el('teamA').style.color = c[0].t;
    el('teamB').style.color = c[1].t;
    names('teamA', val('f4'), 130, 44);
    names('teamB', val('f6'), 130, 44);
    el('round').textContent = val('f2');
    el('time').textContent = val('f3');
    fit(el('round'), 60, 32);
    fit(el('time'), 108, 60);
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root');
    on = true;
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .set('.next > *', { y: 0 }, 0)
      .fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0);
    gather('.back', { y: 700 }, 0.05, show);
    gather('.left', { x: -900 }, 0.35, show);
    gather('.right', { x: -900 }, 0.35, show);
    show.fromTo('#event', { y: -420 }, { y: 0, duration: 0.7, ease: 'power4.out' }, 0.45)
      .fromTo('.message', { scale: 0.4, autoAlpha: 0, xPercent: -50, x: 0 }, { scale: 1, autoAlpha: 1, duration: 0.45, ease: 'back.out(1.6)' }, 0.95)
      .fromTo('.team.a', { x: -800 }, { x: 0, duration: 0.6, ease: 'power4.out' }, 0.8)
      .fromTo('.team.b', { x: 800 }, { x: 0, duration: 0.6, ease: 'power4.out' }, 0.8)
      .fromTo('.when', { y: 260 }, { y: 0, duration: 0.55, ease: 'power4.out' }, 0.95);
    drift();
  };
  window.next = function () {};
  window.stop = function () {
    on = false;
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline({ onComplete: still });
    show.to('#event', { y: -420, duration: 0.4, ease: 'power3.in' }, 0)
      .to('.message', { autoAlpha: 0, scale: 0.6, duration: 0.25 }, 0)
      .to('.next > *', { y: 260, duration: 0.35, ease: 'power3.in' }, 0)
      .to('#bank .body', { y: 700, duration: 0.45, ease: 'power3.in' }, 0.05);
    clearOff('#bank', show, 0.1);
    show.to('#root', { autoAlpha: 0, duration: 0.25 }, 0.5)
      .set('.next > *', { y: 0 });
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

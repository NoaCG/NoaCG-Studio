  var show = null;
  var on = false;
  function paint() {
    var c = smokeOf(val('f3'));
    if (el('bank').getAttribute('data-for') !== c.b) {
      el('bank').setAttribute('data-for', c.b);
      el('bank').innerHTML = svg(wall(1010, c, 5));
      if (on) { drift(); }
    }
    el('card').style.color = c.t;
    el('heading').textContent = val('f0');
    el('heading').parentNode.style.display = val('f0') ? '' : 'none';
    fit(el('heading'), 56, 30);
    names('name', val('f1'), 170, 60);
    el('team').textContent = val('f2');
    fit(el('team'), 74, 36);
    var html = '';
    var what = ['Kills', 'Deaths', 'Damage per round'];
    for (var i = 0; i < 3; i += 1) { if (val('f' + (4 + i))) { html += '<div class="num"><b>' + what[i] + '</b><i>' + esc(val('f' + (4 + i))) + '</i></div>'; } }
    el('nums').innerHTML = html;
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, #card > *');
    on = true;
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 }, 0);
    gather('#bank', { x: -1000 }, 0, show);
    show.fromTo('#card > *', { x: -900 }, { x: 0, duration: 0.65, ease: 'power4.out', stagger: 0.1 }, 0.35);
    drift();
  };
  window.next = function () {};
  window.stop = function () {
    on = false;
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline({ onComplete: still });
    show.to('#card > *', { x: -900, duration: 0.4, ease: 'power3.in', stagger: 0.03 }, 0).to('.body', { x: -1100, duration: 0.45, ease: 'power3.in' }, 0.1);
    clearOff('#bank', show, 0.1);
    show.set('#root', { autoAlpha: 0 }, 0.8);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

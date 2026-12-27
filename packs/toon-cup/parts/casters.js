  var show = null;
  var SET = '<g class="headset"><path d="M126 214C112 70 200 8 300 8s188 62 174 206" fill="none" stroke-width="38"/><path d="M126 214C112 70 200 8 300 8s188 62 174 206" fill="none" stroke="#ff8b1e" stroke-width="17"/><rect x="92" y="180" width="58" height="104" rx="26" fill="#ff8b1e"/><rect x="450" y="180" width="58" height="104" rx="26" fill="#ff8b1e"/><path d="M122 280q6 78 96 82" fill="none" stroke-width="26"/><path d="M122 280q6 78 96 82" fill="none" stroke="#ff8b1e" stroke-width="8"/><ellipse cx="228" cy="362" rx="24" ry="17" fill="#46507e"/></g>';
  function buddy(id, key) {
    el(id).innerHTML = toon(key);
    var head = el(id).querySelector('.c-head');
    head.innerHTML += '<g transform="' + (key === 'zerg' ? 'translate(-42 118) scale(1.14)' : 'translate(0 16)') + '">' + SET + '</g>';
  }
  function paint() {
    if (!el('b1').firstChild) { buddy('b1', 'terran'); buddy('b2', 'zerg'); }
    for (var i = 0; i < 2; i += 1) {
      var name = val('f' + (i * 2));
      var note = val('f' + (i * 2 + 1));
      el('n' + (i + 1)).textContent = name;
      el('s' + (i + 1)).textContent = note;
      el('s' + (i + 1)).style.display = note ? '' : 'none';
      el('c' + (i + 1)).style.display = name ? '' : 'none';
      fit(el('n' + (i + 1)), 74, 40);
    }
    el('c2').style.left = val('f0') ? 84 + el('c1').offsetWidth + 56 + 'px' : '84px';
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('.caster .plate', { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: 0.45, ease: 'back.out(1.3)', stagger: 0.16 }, 0)
      .fromTo('.caster .name, .caster .note', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, stagger: 0.05 }, 0.3)
      .fromTo('.buddy .toon', { y: 260 }, { y: 0, duration: 0.5, ease: 'back.out(1.7)', stagger: 0.16 }, 0.3);
    alive();
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline();
    show.to('.buddy .toon', { y: 260, duration: 0.25, ease: 'back.in(1.5)' }, 0)
      .to('.caster .plate', { scaleX: 0, transformOrigin: '0% 50%', duration: 0.3, ease: 'power2.in' }, 0.18)
      .set('#root', { autoAlpha: 0 });
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

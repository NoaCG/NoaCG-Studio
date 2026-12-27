  var show = null;
  function paint() {
    var keys = ['terran', 'zerg', 'protoss'];
    var html = '';
    for (var i = 0; i < 3; i += 1) { html += '<div style="background:' + RACES[keys[i]].base + ';color:' + RACES[keys[i]].text + '">' + mark(keys[i]) + '</div>'; }
    el('marks').innerHTML = html;
    for (i = 0; i < 2; i += 1) {
      var name = val('f' + (i * 2));
      var note = val('f' + (i * 2 + 1));
      el('n' + (i + 1)).textContent = name;
      el('s' + (i + 1)).textContent = note;
      el('c' + (i + 1)).style.display = name ? '' : 'none';
      el('c' + (i + 1)).className = 'caster' + (note ? '' : ' alone');
      fit(el('n' + (i + 1)), 86, 48);
    }
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('.marks', { scaleY: 0, transformOrigin: '50% 100%' }, { scaleY: 1, duration: 0.35, ease: 'power3.out' }, 0)
      .fromTo('#c1', { xPercent: -105 }, { xPercent: 0, duration: 0.6, ease: 'power4.out' }, 0.2)
      .fromTo('#c2', { xPercent: -110 }, { xPercent: 0, duration: 0.6, ease: 'power4.out' }, 0.38);
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline();
    show.to('#c2', { xPercent: -110, duration: 0.35, ease: 'power3.in' }, 0)
      .to('#c1', { xPercent: -105, duration: 0.35, ease: 'power3.in' }, 0.1)
      .to('.marks', { scaleY: 0, transformOrigin: '50% 100%', duration: 0.25, ease: 'power2.in' }, 0.4)
      .set('#root', { autoAlpha: 0 });
  };
  whenPageReady(paint);

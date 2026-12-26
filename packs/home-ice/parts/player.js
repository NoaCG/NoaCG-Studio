  function paint() {
    var c = jerseyOf(val('f3'));
    jerseys = 0;
    el('hook').innerHTML = back(c, val('f1'), val('f2'), 620);
    fitBacks();
    el('head').textContent = val('f0');
    el('head').parentNode.style.display = val('f0') ? '' : 'none';
    fit(el('head'), 48, 28);
    var rows = lines('f4');
    var html = '';
    for (var i = 0; i < rows.length && i < 4; i += 1) {
      if (rows[i][1]) { html += '<div class="stat"><span class="what line">' + esc(rows[i][0]) + '</span><span class="much">' + esc(rows[i][1]) + '</span></div>'; }
    }
    el('rows').innerHTML = html;
    fitAll('.stat .what', 48, 28);
  }
  stage(paint, function (t) {
    t.fromTo('#hook .back', { y: -980, rotation: -7, transformOrigin: '50% 0%' }, { y: 0, duration: 0.65, ease: 'power3.out' }, 0)
      .to('#hook .back', { rotation: 3.2, duration: 0.45, ease: 'sine.inOut' }, 0.4)
      .to('#hook .back', { rotation: -1.4, duration: 0.45, ease: 'sine.inOut' }, 0.85)
      .to('#hook .back', { rotation: 0, duration: 0.4, ease: 'sine.inOut' }, 1.3)
      .fromTo('.head', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.4, ease: 'power3.out' }, 0.65);
    if (document.querySelector('.stat')) { t.fromTo('.stat', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.4, ease: 'power3.out', stagger: 0.09 }, 0.8); }
  }, function (t) {
    t.to('.head', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.25, ease: 'power2.in' }, 0);
    if (document.querySelector('.stat')) { t.to('.stat', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.25, ease: 'power2.in', stagger: 0.04 }, 0); }
    t.to('#hook .back', { y: -980, duration: 0.45, ease: 'power3.in' }, 0.12);
  }, '.head');

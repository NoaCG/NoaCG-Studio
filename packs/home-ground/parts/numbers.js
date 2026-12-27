  var turned = false;
  var step = null;
  function paint() {
    var c = pair(val('f2'), val('f3'), val('f6'), val('f7'));
    var show = c[0].b + c[1].b;
    if (el('sheet').__shown !== show) {
      el('sheet').__shown = show;
      el('sheet').innerHTML = '<svg viewBox="0 0 1920 1080" aria-hidden="true"><clipPath id="top"><path d="M0 0H1920V640H0z"/></clipPath><g fill="none" stroke="#e6d5b4" stroke-width="22" clip-path="url(#top)"><path d="M960 0V1080"/><circle cx="960" cy="390" r="470"/></g>' + tint(0, 0, 520, 634, '#e6d5b4', 'left') + tint(1400, 0, 540, 634, '#e6d5b4', 'right') + '</svg>';
    }
    el('name').textContent = val('f0');
    el('title').style.display = val('f0') ? '' : 'none';
    fit(el('name'), 64, 36);
    if (val('f0')) { ticket(el('title'), PAPER, 20, [30, el('title').offsetWidth - 30]); }
    for (var s = 0; s < 2; s += 1) {
      dress(el('team' + (s + 1)), c[s]);
      stack(el('team' + (s + 1)), val('f' + (1 + s * 4)), 110, 40, 410, 280);
      el('d' + (s + 1)).innerHTML = disc(c[s], val('f' + (4 + s * 4)), 400);
      var figures = val('f' + (4 + s * 4)).length;
      if (figures < 3) { el('d' + (s + 1)).querySelector('.in').style.fontSize = (figures > 1 ? 128 : 190) + 'px'; }
    }
    level(el('team1'), el('team2'));
    var rows = lines('f9');
    var mine = [[], []];
    for (var i = 0; i < rows.length; i += 1) { mine[rows[i][0] === '2' ? 1 : 0].push(rows[i]); }
    var most = Math.max(mine[0].length, mine[1].length);
    var high = Math.min(82, Math.floor(392 / Math.max(most, 1)));
    var html = '';
    for (s = 0; s < 2; s += 1) {
      html += mine[s].length ? '<div class="col ' + (s ? 'r' : '') + '" style="font-size:' + Math.round(high * 0.62) + 'px">' + mine[s].map(function (r) {
        return '<div class="goal" style="height:' + high + 'px"><svg width="' + high * 0.6 + '" height="' + high * 0.6 + '" viewBox="-102 -102 204 204">' + ball() + '</svg><span class="line">' + esc(r[1] || '') + '</span><span class="at">' + esc((r[2] || '').replace(/\d+(\+\d+)?/g, '$&\u2032')) + '</span></div>';
      }).join('') + '</div>' : '';
    }
    el('scorers').innerHTML = html;
    rows = lines('f10').filter(function (r) { return r[1] || r[2]; }).slice(0, 6);
    high = Math.min(82, Math.floor(392 / Math.max(rows.length, 1)));
    el('stats').innerHTML = rows.map(function (r) {
      var a = parseFloat(r[1]) || 0;
      var b = parseFloat(r[2]) || 0;
      var part = function (n) { return a + b ? (n / (a + b) * 100).toFixed(1) : 0; };
      var bar = function (n, k, side) { return '<div class="bar ' + side + '">' + (n ? '<i style="width:' + part(n) + '%;background:' + weave(c[k], 34) + '"></i>' : '') + '</div>'; };
      return '<div class="stat" style="height:' + high + 'px"><span class="n">' + esc(r[1]) + '</span>' + bar(a, 0, 'a') + '<span class="what line">' + esc(r[0]) + '</span>' + bar(b, 1, 'b') + '<span class="n r">' + esc(r[2]) + '</span></div>';
    }).join('');
    fitAll('.stat .what', 44, 26);
    fitAll('.stat .n', 54, 30);
    gsap.set('#scorers', { autoAlpha: turned ? 0 : 1 });
    gsap.set('#stats', { autoAlpha: turned ? 1 : 0 });
  }
  stage(function (live) { if (!live) { turned = false; } if (step) { step.progress(1).kill(); step = null; } paint(); }, function (t) {
    t.fromTo('#sheet', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0)
      .fromTo('#title', { y: -200, xPercent: -50, x: 0 }, { y: 0, duration: 0.45, ease: 'power3.out' }, 0.2)
      .fromTo('#d1', { x: -1000, rotation: -360 }, { x: 0, rotation: 0, duration: 0.8, ease: 'power3.out' }, 0.15)
      .fromTo('#d2', { x: 1000, rotation: 360 }, { x: 0, rotation: 0, duration: 0.8, ease: 'power3.out' }, 0.15)
      .fromTo('.club .press', { autoAlpha: 0, y: 50 }, { autoAlpha: 1, y: 0, duration: 0.35, ease: 'power3.out', stagger: 0.06 }, 0.7);
    if (document.querySelector('.goal')) { t.fromTo('.goal', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.4, ease: 'power3.out', stagger: 0.08 }, 0.9); }
  }, function (t) {
    if (step) { step.progress(1).kill(); step = null; }
    t.to('#scorers, #stats', { autoAlpha: 0, duration: 0.2 }, 0).to('.club .press', { autoAlpha: 0, duration: 0.2 }, 0)
      .to('#d1', { x: -1000, rotation: -360, duration: 0.5, ease: 'power3.in' }, 0.05).to('#d2', { x: 1000, rotation: 360, duration: 0.5, ease: 'power3.in' }, 0.05)
      .to('#title', { y: -200, duration: 0.3, ease: 'power3.in' }, 0.1).to('#sheet', { autoAlpha: 0, duration: 0.25 }, 0.45);
  }, '#sheet, #d1, #d2');
  window.next = function () {
    if (turned) { return; }
    turned = true;
    step = gsap.timeline();
    step.to('#scorers', { autoAlpha: 0, duration: 0.2 }, 0).set('#stats', { autoAlpha: 1 }, 0.2);
    if (document.querySelector('.stat')) {
      step.fromTo('.stat', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, stagger: 0.07 }, 0.2)
        .fromTo('.bar.a i', { scaleX: 0, transformOrigin: '100% 50%' }, { scaleX: 1, duration: 0.5, ease: 'power3.out', stagger: 0.07 }, 0.3)
        .fromTo('.bar.b i', { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: 0.5, ease: 'power3.out', stagger: 0.07 }, 0.3);
    }
  };

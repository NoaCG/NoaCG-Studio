  function paint() {
    if (!el('ice').firstChild) { ice(centre(1560, 420)); }
    el('title').textContent = val('f0');
    el('title').parentNode.style.display = val('f0') ? '' : 'none';
    fit(el('title'), 80, 44);
    var heads = val('f1').split(',');
    var h = function (i) { return esc(heads[i] || ''); };
    var rows = lines('f2').slice(0, 16);
    var high = Math.min(92, Math.floor(810 / Math.max(rows.length, 1)) - 6);
    var px = Math.round(high * 0.62);
    var html = '<div class="r heads" style="height:52px;font-size:' + Math.min(44, Math.max(30, px)) + 'px"><span class="place" style="width:' + (high + 20) + 'px"></span><span class="club"></span>';
    for (var k = 0; k < 5; k += 1) { html += '<span class="n">' + h(k) + '</span>'; }
    html += '<span class="n goals">' + h(5) + '</span><span class="points">' + h(6) + '</span></div>';
    for (var i = 0; i < rows.length; i += 1) {
      var r = rows[i];
      html += '<div class="r team' + (r[9] ? ' now neutral cloth' : '') + '" style="height:' + high + 'px;margin-bottom:6px;font-size:' + px + 'px"><span class="place" style="width:' + (high + 20) + 'px">' + (i + 1) + '</span><span class="club line" data-size="' + px + '">' + esc(r[0]) + '</span>';
      for (k = 1; k < 6; k += 1) { html += '<span class="n">' + esc(r[k] || '') + '</span>'; }
      html += '<span class="n goals">' + esc((r[6] || '') + (r[6] || r[7] ? '\u2013' : '') + (r[7] || '')) + '</span><span class="points">' + esc(r[8] || '') + '</span></div>';
    }
    el('rows').innerHTML = html;
    fitAll('.team .club', px, Math.round(px * 0.55));
  }
  stage(paint, function (t) {
    t.fromTo('#ice', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.35 }, 0).fromTo('.title', { x: -1500 }, { x: 0, duration: 0.5, ease: 'power3.out' }, 0.15)
      .fromTo('.heads', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0.6);
    if (document.querySelector('.team')) { t.fromTo('.team', { x: -1900 }, { x: 0, duration: 0.55, ease: 'power3.out', stagger: 0.055 }, 0.35); }
  }, function (t) {
    if (document.querySelector('.team')) { t.to('.team', { x: 1950, duration: 0.45, ease: 'power3.in', stagger: 0.03 }, 0); }
    t.to('.heads', { autoAlpha: 0, duration: 0.15 }, 0).to('.title', { x: -1500, duration: 0.35, ease: 'power3.in' }, 0.1).to('#ice', { autoAlpha: 0, duration: 0.3 }, 0.45);
  }, '#ice, .title');

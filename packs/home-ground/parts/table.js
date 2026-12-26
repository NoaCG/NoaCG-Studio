  function paint() {
    if (!el('sheet').firstChild) { el('sheet').innerHTML = '<svg viewBox="0 0 1920 1080" aria-hidden="true"><g fill="none" stroke="#e6d5b4" stroke-width="22"><path d="M1500 -20V400H1940M1720 -20V160H1940"/><path d="M1500 180A170 170 0 0 0 1660 400"/></g>' + tint(0, 760, 1920, 330, '#eadbbd', 'down') + '</svg>'; }
    el('title').innerHTML = press(val('f0'));
    fitPress(el('title').firstChild, 88, 44, 1600);
    var heads = val('f1').split(',');
    var h = function (i) { return esc(heads[i] || ''); };
    var rows = lines('f2').slice(0, 20);
    var high = Math.min(94, Math.floor(806 / Math.max(rows.length, 1)));
    var px = Math.round(high * 0.62);
    var html = '<div class="r heads" style="height:58px;font-size:' + Math.min(42, Math.max(30, px)) + 'px"><span class="place"></span><span class="club"></span>';
    for (var k = 0; k < 4; k += 1) { html += '<span class="n">' + h(k) + '</span>'; }
    html += '<span class="n goals">' + h(4) + '</span><span class="points">' + h(5) + '</span></div>';
    for (var i = 0; i < rows.length; i += 1) {
      var r = rows[i];
      html += '<div class="r team' + (r[8] ? ' now' : '') + '" style="height:' + high + 'px;font-size:' + px + 'px"><span class="place">' + (i + 1) + '</span><span class="club line">' + esc(r[0]) + '</span>';
      for (k = 1; k < 5; k += 1) { html += '<span class="n">' + esc(r[k] || '') + '</span>'; }
      html += '<span class="n goals">' + esc((r[5] || '') + (r[5] || r[6] ? '\u2013' : '') + (r[6] || '')) + '</span><span class="points">' + esc(r[7] || '') + '</span></div>';
    }
    el('rows').innerHTML = html;
    fitAll('.team .club', px, Math.round(px * 0.55));
  }
  stage(paint, function (t) {
    t.fromTo('#sheet', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0).fromTo('#title', { x: -1700 }, { x: 0, duration: 0.5, ease: 'power3.out' }, 0.15)
      .fromTo('.heads', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.4, ease: 'power3.out' }, 0.35);
    if (document.querySelector('.team')) { t.fromTo('.team', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.45, ease: 'power3.out', stagger: 0.05 }, 0.45); }
  }, function (t) {
    if (document.querySelector('.team')) { t.to('.team, .heads', { clipPath: 'inset(0% 0% 0% 100%)', duration: 0.35, ease: 'power3.in', stagger: 0.02 }, 0); }
    t.to('#title', { x: -1700, duration: 0.35, ease: 'power3.in' }, 0.1).to('#sheet', { autoAlpha: 0, duration: 0.25 }, 0.45);
  }, '#sheet, #title');

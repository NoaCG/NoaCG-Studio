  // X or 1 is a goal, O, 0 or - a miss; anything else between the kicks is ignored.
  function kicks(id) { return (val(id).toUpperCase().match(/[X1O0\u041e\u0425-]/g) || []).map(function (k) { return /[X1\u0425]/.test(k); }); }
  var drawn = null;
  function paint(live) {
    var c = pair(val('f1'), val('f2'), val('f5'), val('f6'));
    var all = [kicks('f3'), kicks('f7')];
    var many = Math.max(5, all[0].length, all[1].length);
    // A long shoot-out shows its last rounds.
    var from = Math.max(0, many - 9);
    var fresh = [];
    for (var s = 0; s < 2; s += 1) {
      var sum = 0;
      var html = disc(c[s], '', 78) + '<span class="short line">' + esc(val('f' + s * 4)) + '</span>';
      for (var i = 0; i < many; i += 1) {
        var k = all[s][i];
        if (k) { sum += 1; }
        if (i < from) { continue; }
        html += '<svg class="kick" viewBox="-106 -106 212 212" aria-hidden="true">' + (k === undefined ? '<circle r="34" fill="' + INK + '" opacity=".28"/>' : '<g class="k" id="k' + s + '-' + i + '">' + (k ? ball() : '<circle r="90" fill="none" stroke="' + INK + '" stroke-width="14" opacity=".35"/><path d="M-50 -50L50 50M50 -50L-50 50" stroke="#d92b22" stroke-width="30"/>') + '</g>') + '</svg>';
        if (live && drawn && k !== undefined && drawn[s][i] === undefined) { fresh.push('#k' + s + '-' + i); }
      }
      el('row' + (s + 1)).innerHTML = html + '<span class="sum">' + press(String(sum)) + '</span>';
      dress(el('row' + (s + 1)), c[s]);
    }
    drawn = all;
    fitAll('.short', 64, 30);
    el('name').textContent = val('f8');
    el('title').style.display = val('f8') ? '' : 'none';
    fit(el('name'), 48, 30);
    if (val('f8')) { ticket(el('title'), PAPER, 16); }
    ticket(el('slip'), PAPER, 24, [el('slip').offsetWidth - 176]);
    for (i = 0; i < fresh.length; i += 1) { gsap.fromTo(fresh[i], { scale: 0, rotation: -240, svgOrigin: '0 0' }, { scale: 1, rotation: 0, duration: 0.5, ease: 'back.out(1.8)' }); }
  }
  stage(paint, function (t) {
    t.fromTo('#slip', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.6, ease: 'power3.out' }, 0)
      .fromTo('#title', { y: 80, clipPath: 'inset(0% 0% 100% 0%)' }, { y: 0, clipPath: 'inset(0% 0% 0% 0%)', duration: 0.35, ease: 'power3.out' }, 0.4);
    if (document.querySelector('.k')) { t.fromTo('.k', { scale: 0, svgOrigin: '0 0' }, { scale: 1, duration: 0.35, ease: 'back.out(1.8)', stagger: 0.05 }, 0.35); }
  }, function (t) {
    t.to('#title', { y: 80, clipPath: 'inset(0% 0% 100% 0%)', duration: 0.2, ease: 'power2.in' }, 0).to('#slip', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.4, ease: 'power3.in' }, 0.1);
  }, '#slip, #title');

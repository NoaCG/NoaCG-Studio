  // The rink from above, 60 by 26 metres.
  function rink() {
    var x0 = 40, y0 = 160, w = 1840, h = 880, m = w / 60, y = y0 + h / 2;
    var X = function (n) { return (x0 + n * m).toFixed(1); };
    var ring = function (cx, cy) { return '<circle cx="' + cx + '" cy="' + cy + '" r="' + (4.5 * m).toFixed(0) + '" stroke="#cf2233" stroke-width="5"/><circle cx="' + cx + '" cy="' + cy + '" r="8" fill="#cf2233"/>'; };
    var s = '<defs><clipPath id="boards"><rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '" rx="230"/></clipPath></defs>' +
      '<rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '" rx="230" fill="#eaf3f7"/><g clip-path="url(#boards)"><g fill="none" opacity=".62">' +
      '<path d="M' + X(4) + ' ' + y0 + 'v' + h + 'M' + X(56) + ' ' + y0 + 'v' + h + '" stroke="#cf2233" stroke-width="5"/>' +
      '<path d="M' + X(22.9) + ' ' + y0 + 'v' + h + 'M' + X(37.1) + ' ' + y0 + 'v' + h + '" stroke="#2a5fb8" stroke-width="15"/>' +
      '<path d="M960 ' + y0 + 'v' + h + '" stroke="#cf2233" stroke-width="17"/><circle cx="960" cy="' + y + '" r="' + (4.5 * m).toFixed(0) + '" stroke="#2a5fb8" stroke-width="5"/><circle cx="960" cy="' + y + '" r="11" fill="#2a5fb8"/>' +
      ring(X(10), y - 7 * m) + ring(X(10), y + 7 * m) + ring(X(50), y - 7 * m) + ring(X(50), y + 7 * m) +
      '<path d="M' + X(4) + ' ' + (y - 56) + 'a56 56 0 0 1 0 112zM' + X(56) + ' ' + (y - 56) + 'a56 56 0 0 0 0 112z" stroke="#cf2233" stroke-width="4" fill="#9cc7ea"/></g>' + cuts(70, 7, 1920, 1080) + '</g>' +
      '<rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '" rx="230" fill="none" stroke="#ffffff" stroke-width="14"/><rect x="' + (x0 - 7) + '" y="' + (y0 - 7) + '" width="' + (w + 14) + '" height="' + (h + 14) + '" rx="236" fill="none" stroke="#f4b91f" stroke-width="5"/>';
    return '<svg viewBox="0 0 1920 1080" aria-hidden="true">' + s + '</svg>';
  }
  // Goalkeeper, two defenders, three forwards: where each stands on the left half. The other team
  // faces them, so its left side is at the bottom.
  var SPOTS = [[185, 600], [440, 385], [440, 815], [745, 330], [745, 600], [745, 870]];
  var KIT = { b: '', s: '', t: '', o: '' };
  function man(row, spot, c, right) {
    var x = right ? 1920 - spot[0] : spot[0];
    var y = right ? 1200 - spot[1] : spot[1];
    return '<div class="man" style="left:' + x + 'px;top:' + (y - 100) + 'px;' + vars(c) + '"><div class="mini">' + jersey(c) + '<div class="n">' + twill(row[1] || '') + '</div></div>' +
      '<div class="who"><span class="line">' + (row[0] ? '<span class="as">' + esc(row[0]) + '</span>' : '') + esc(row[2] || '') + '</span></div></div>';
  }
  function paint() {
    var c = pair(val('f1'), val('f3'));
    if (!el('ice').firstChild) { el('ice').innerHTML = rink(); }
    for (var s = 0; s < 2; s += 1) {
      wear(el('side' + (s + 1)), c[s]);
      el('name' + (s + 1)).innerHTML = twill(val('f' + s * 2));
      fitTwill(el('name' + (s + 1)).firstChild, 104, 48, 700);
    }
    var html = '';
    for (s = 0; s < 2; s += 1) {
      var rows = lines('f' + (4 + s));
      for (var i = 0; i < rows.length && i < 6; i += 1) { html += man(rows[i], SPOTS[i], c[s], s === 1); }
    }
    el('men').innerHTML = html;
    var all = document.querySelectorAll('.man .n .twill');
    for (i = 0; i < all.length; i += 1) { fitTwill(all[i], 76, 30, 78); }
    fitAll('.man .who .line', 40, 24);
  }
  stage(paint, function (t) {
    t.fromTo('#ice', { autoAlpha: 0, scale: 1.12 }, { autoAlpha: 1, scale: 1, duration: 0.7, ease: 'power3.out' }, 0)
      .fromTo('#side1', { x: -960 }, { x: 0, duration: 0.55, ease: 'power3.out' }, 0.25)
      .fromTo('#side2', { x: 960 }, { x: 0, duration: 0.55, ease: 'power3.out' }, 0.25);
    var men = document.querySelectorAll('.man');
    for (var i = 0; i < men.length; i += 1) {
      var right = parseFloat(men[i].style.left) > 960;
      t.fromTo(men[i], { x: right ? -520 : 520, y: i % 2 ? 60 : -60, autoAlpha: 0 }, { x: 0, y: 0, autoAlpha: 1, duration: 0.75, ease: 'power3.out' }, 0.6 + (i % 6) * 0.13);
    }
    if (men.length) { t.fromTo('.man .who', { autoAlpha: 0, y: -14 }, { autoAlpha: 1, y: 0, duration: 0.3, stagger: 0.04 }, 1.3); }
  }, function (t) {
    if (document.querySelector('.man')) { t.to('.man', { autoAlpha: 0, duration: 0.25, stagger: 0.015 }, 0); }
    t.to('#side1', { x: -960, duration: 0.4, ease: 'power3.in' }, 0.15).to('#side2', { x: 960, duration: 0.4, ease: 'power3.in' }, 0.15).to('#ice', { autoAlpha: 0, duration: 0.3 }, 0.35);
  }, '#ice, #side1, #side2');

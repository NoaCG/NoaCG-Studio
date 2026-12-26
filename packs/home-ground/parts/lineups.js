  var turned = false;
  var step = null;
  function field() {
    var s = '';
    for (var i = 0; i < 8; i += 2) { s += '<path d="M0 ' + i * 135 + 'H1220v135H0z" fill="#33804f"/>'; }
    var w = '<g fill="none" stroke="#f5ebd7" stroke-width="8"><path d="M60 -20V1040H1160V-20M330 1040V850H890V1040M480 1040V960H740V1040"/><path d="M500 850A130 130 0 0 1 720 850"/><circle cx="610" cy="0" r="190"/><path d="M60 1010A30 30 0 0 1 90 1040M1160 1010A30 30 0 0 0 1130 1040"/></g><circle cx="610" cy="900" r="9" fill="#f5ebd7"/>';
    return '<svg width="1220" height="1080" viewBox="0 0 1220 1080" aria-hidden="true">' + s + w + '</svg>';
  }
  // "4-3-3" as rows from the back; the goalkeeper stands alone behind them.
  // A row is listed from the team's right to its left, as line-ups are written: 2, 5, 4, 3.
  function rows(shape, count) {
    var out = (shape.match(/\d+/g) || []).map(Number).filter(function (n) { return n > 0; });
    var sum = out.reduce(function (a, b) { return a + b; }, 0);
    var men = Math.max(0, count - 1);
    if (!out.length || sum !== men || out.length > 5) { out = []; for (var left = men; left > 0; left -= 4) { out.push(Math.min(4, left)); } }
    return [1].concat(out);
  }
  function page(k, c) {
    var f = function (n) { return 'f' + (k * 7 + n); };
    var words = val('f14').split(',');
    var men = lines(f(4)).slice(0, 11);
    var subs = lines(f(5)).slice(0, 12);
    var left = '<div class="left" style="' + vars(c) + '"><div class="club"></div><div class="shape">' + (val(f(3)) ? '<i>' + esc(val(f(3))) + '</i>' : '') + '<b style="background:' + weave(c, 26) + '"></b></div>';
    if (subs.length) {
      // As tall as the list and the coach under it leave room for.
      var high = Math.min(56, Math.floor((val(f(6)) ? 424 : 560) / subs.length));
      left += '<h2>' + esc(words[0]) + '</h2><div class="subs">' + subs.map(function (r) { return '<div class="sub" style="height:' + high + 'px;font-size:' + Math.round(high * 0.76) + 'px"><b>' + esc(r[0]) + '</b><span class="line">' + esc(r[1] || '') + '</span></div>'; }).join('') + '</div>';
    }
    if (val(f(6))) { left += '<h2>' + esc(words[1] || '') + '</h2><div class="coach line">' + esc(val(f(6))) + '</div>'; }
    var shape = rows(val(f(3)), men.length);
    var up = Math.min(200, 860 / Math.max(1, shape.length - 1));
    var size = shape.length > 5 ? 96 : 112;
    var html = '';
    var i = 0;
    for (var r = 0; r < shape.length; r += 1) {
      for (var p = 0; p < shape[r] && i < men.length; p += 1) {
        var gap = Math.min(330, 1180 / shape[r]);
        var x = 610 - (p - (shape[r] - 1) / 2) * gap;
        // The wide players of a back line stand a little further up, as they do on grass.
        var y = 888 - r * up - (r && shape[r] > 3 && (p === 0 || p === shape[r] - 1) ? 22 : 0);
        html += '<div class="man" style="left:' + x + 'px;top:' + Math.round(y) + 'px;' + (gap < 300 ? 'width:' + Math.floor(gap - 6) + 'px;margin-left:' + -Math.floor(gap / 2 - 3) + 'px' : '') + '">' + disc(c, men[i][0], size) + '<div class="who"><span class="line">' + esc(men[i][1] || '') + '</span></div></div>';
        i += 1;
      }
    }
    el('page' + (k + 1)).innerHTML = left + '</div><div class="pitch">' + field() + html + '</div>';
    stack(document.querySelector('#page' + (k + 1) + ' .club'), val(f(0)), 112, 44, 530, 230);
  }
  function paint() {
    var c = pair(val('f1'), val('f2'), val('f8'), val('f9'));
    page(0, c[0]);
    page(1, c[1]);
    var who = document.querySelectorAll('.man .who');
    for (var i = 0; i < who.length; i += 1) { who[i].style.maxWidth = who[i].parentNode.offsetWidth - 4 + 'px'; }
    // A name too long for its place gives way to the last name.
    fitAll('.man .who .line', 38, 27);
    who = document.querySelectorAll('.man .who .line');
    for (i = 0; i < who.length; i += 1) { if (who[i].scrollWidth > who[i].clientWidth + 1) { who[i].textContent = lastName(who[i].textContent); fit(who[i], 38, 20); } }
    var subs = document.querySelectorAll('.sub .line');
    for (i = 0; i < subs.length; i += 1) { var px = parseFloat(subs[i].parentNode.style.fontSize); fit(subs[i], px, Math.min(px, 24)); }
    fitAll('.left .coach', 48, 28);
    gsap.set('#page1', { autoAlpha: turned ? 0 : 1 });
    gsap.set('#page2', { autoAlpha: turned ? 1 : 0 });
  }
  function enter(t, at, p) {
    t.fromTo(p + ' .pitch', { x: 1240 }, { x: 0, duration: 0.6, ease: 'power3.out' }, at)
      .fromTo(p + ' .left', { x: -700 }, { x: 0, duration: 0.55, ease: 'power3.out' }, at + 0.1);
    if (document.querySelector(p + ' .man')) { t.fromTo(p + ' .man', { y: 700, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.6, ease: 'power3.out', stagger: 0.06 }, at + 0.4); }
    if (document.querySelector(p + ' .sub')) { t.fromTo(p + ' .sub', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.15, stagger: 0.05 }, at + 0.6); }
  }
  stage(function (live) { if (!live) { turned = false; } if (step) { step.progress(1).kill(); step = null; } paint(); }, function (t) {
    t.fromTo('#sheet', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0);
    enter(t, 0.05, '#page1');
  }, function (t) {
    if (step) { step.progress(1).kill(); step = null; }
    var p = turned ? '#page2' : '#page1';
    t.to(p + ' .left', { x: -700, duration: 0.4, ease: 'power3.in' }, 0).to(p + ' .pitch', { x: 1240, duration: 0.45, ease: 'power3.in' }, 0).to('#sheet', { autoAlpha: 0, duration: 0.25 }, 0.35);
  }, '#sheet');
  window.next = function () {
    if (turned) { return; }
    turned = true;
    step = gsap.timeline();
    step.to('#page1 .left', { x: -700, duration: 0.35, ease: 'power3.in' }, 0).to('#page1 .pitch', { x: 1240, duration: 0.4, ease: 'power3.in' }, 0)
      .set('#page1', { autoAlpha: 0 }, 0.42).set('#page2', { autoAlpha: 1 }, 0.42);
    enter(step, 0.42, '#page2');
  };

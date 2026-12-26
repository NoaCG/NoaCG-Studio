  var listed = false;
  var step = null;
  function paint() {
    if (!el('ice').firstChild) { ice(centre(960, 330)); }
    var c = pair(val('f2'), val('f4'));
    var team = [val('f1'), val('f3')];
    el('title').textContent = val('f0');
    el('title').parentNode.style.display = val('f0') ? '' : 'none';
    fit(el('title'), 80, 44);
    var rows = lines('f5');
    var heads = '<div class="heads"><div class="club"></div>';
    var body = ['', ''];
    var sum = [0, 0];
    for (var i = 0; i < rows.length && i < 5; i += 1) {
      heads += '<div class="cell">' + esc(rows[i][0]) + '</div>';
      for (var s = 0; s < 2; s += 1) {
        var n = rows[i][1 + s] || '';
        sum[s] += parseInt(n, 10) || 0;
        body[s] += '<div class="cell' + (n === '' ? ' none' : '') + '">' + (n === '' ? '\u2013' : esc(n)) + '</div>';
      }
    }
    var html = heads + '<div class="total"></div></div>';
    for (s = 0; s < 2; s += 1) { html += '<div class="club2" style="' + vars(c[s]) + '"><div class="club cloth"><div class="cuff"></div>' + twill(team[s]) + '</div>' + body[s] + '<div class="total cloth">' + twill(String(sum[s])) + '</div></div>'; }
    el('board').innerHTML = html;
    var room = 1700 - 230 - Math.min(rows.length, 5) * 154 - 150;
    var clubs = document.querySelectorAll('.club .twill');
    for (i = 0; i < clubs.length; i += 1) { fitTwill(clubs[i], 112, 46, room); }

    rows = lines('f6');
    html = '';
    rows = rows.filter(function (r) { return r[1] || r[2]; }).slice(0, 5);
    var small = rows.length > 4;
    for (i = 0; i < rows.length; i += 1) {
      var a = parseFloat(rows[i][1]) || 0;
      var b = parseFloat(rows[i][2]) || 0;
      var part = a + b ? Math.max(4, Math.min(96, a / (a + b) * 100)) : 50;
      html += '<div class="stat"><span class="n">' + esc(rows[i][1]) + '</span><span class="what line">' + esc(rows[i][0]) + '</span><span class="n r">' + esc(rows[i][2]) + '</span><div class="pull"><i style="width:' + part.toFixed(1) + '%;background:' + (a + b ? c[0].b : '#b4c6d0') + '"></i><i style="flex:1;background:' + (a + b ? c[1].white ? '#93a9b6' : c[1].b : '#b4c6d0') + '"></i></div></div>';
    }
    el('stats').innerHTML = html;
    el('stats').className = small ? 'small' : '';
    fitAll('.stat .what', small ? 44 : 52, 30);

    // Each team's goals under it, as large as the longer list allows.
    rows = lines('f7');
    var mine = [[], []];
    for (i = 0; i < rows.length; i += 1) { mine[rows[i][1] === '2' ? 1 : 0].push(rows[i]); }
    var most = Math.max(mine[0].length, mine[1].length, 1);
    // A long list goes in two columns with last names only.
    var two = most > 8;
    if (two) { most = Math.ceil(most / 2); }
    var high = Math.min(78, Math.floor(420 / most) - 7);
    html = '';
    for (s = 0; s < 2; s += 1) {
      html += '<div class="list ' + (s ? 'r' : '') + (two ? ' two' : '') + '" style="' + vars(c[s]) + ';font-size:' + Math.round(high * 0.62) + 'px">';
      for (i = 0; i < mine[s].length; i += 1) {
        var g = mine[s][i];
        html += '<div class="g" style="height:' + high + 'px"><span class="when" style="width:' + Math.round(high * 2.6) + 'px">' + esc(g[0]) + '</span><span class="txt line">' + esc((g[2] ? g[2] + ' ' : '') + (two ? lastName(g[3] || '') : g[3] || '')) + (g[4] && !two ? '<span class="as">' + esc(g[4]) + '</span>' : '') + '</span>' + (g[5] ? '<span class="kind">' + esc(g[5]) + '</span>' : '') + '</div>';
      }
      html += '</div>';
    }
    el('goals').innerHTML = html;
  }
  stage(function (live) { paint(); if (!live) { listed = false; } }, function (t) {
    listed = false;
    if (step) { step.kill(); step = null; }
    t.set('#goals', { autoAlpha: 0 }, 0).set('#stats', { autoAlpha: 1 }, 0)
      .fromTo('#ice', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.35 }, 0)
      .fromTo('.title', { y: -240, xPercent: -50, x: 0 }, { y: 0, duration: 0.5, ease: 'back.out(1.2)' }, 0.2)
      .fromTo('.club2 .club', { x: -1400 }, { x: 0, duration: 0.6, ease: 'power3.out', stagger: 0.12 }, 0.25)
      .fromTo('.heads .cell', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2, stagger: 0.06 }, 0.7)
      .fromTo('.club2 .cell', { scaleY: 0, transformOrigin: '50% 0%' }, { scaleY: 1, duration: 0.3, ease: 'power2.out', stagger: 0.05 }, 0.65)
      .fromTo('.club2 .total', { x: 420 }, { x: 0, duration: 0.45, ease: 'power3.out', stagger: 0.1 }, 1)
      .fromTo('.club2 .total .twill', { scale: 1.8, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.35, ease: 'power3.in', stagger: 0.1 }, 1.2);
    if (document.querySelector('.stat')) { t.fromTo('.stat', { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 0.35, stagger: 0.1 }, 1.2).fromTo('.pull', { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: 'power3.out', stagger: 0.1 }, 1.3); }
  }, function (t) {
    if (step) { step.progress(1); step.kill(); step = null; }
    t.to('#stats, #goals', { autoAlpha: 0, duration: 0.2 }, 0)
      .to('.club2', { x: -2000, duration: 0.45, ease: 'power3.in', stagger: 0.06 }, 0.05).to('.heads', { autoAlpha: 0, duration: 0.2 }, 0)
      .to('.title', { y: -240, duration: 0.3, ease: 'power3.in' }, 0.1).to('#ice', { autoAlpha: 0, duration: 0.3 }, 0.4);
  }, '#ice, #stats, #goals');
  window.next = function () {
    if (listed) { return; }
    listed = true;
    step = gsap.timeline();
    step.to('#stats', { autoAlpha: 0, y: 40, duration: 0.25, ease: 'power2.in' }, 0).set('#goals', { autoAlpha: 1 }, 0.2);
    var all = document.querySelectorAll('.g');
    if (all.length) { step.fromTo(all, { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.4, ease: 'power3.out', stagger: 0.06 }, 0.25); }
  };

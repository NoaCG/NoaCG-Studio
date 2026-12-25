  var show = null;

  function paint() {
    if (!el('sky').firstChild) {
      el('sky').innerHTML = space(960, 300, 0);
      el('crew').innerHTML = toon('protoss', 'three') + toon('terran', 'one') + toon('zerg', 'two');
    }
    el('title').textContent = val('f0');
    fit(el('title'), 122, 60);
    var rows = lines('f1');
    var order = [];
    var by = {};
    var i;
    for (i = 0; i < rows.length; i += 1) {
      var g = rows[i][0];
      if (!by[g]) {
        if (order.length === 4) { continue; }
        by[g] = [];
        order.push(g);
      }
      by[g].push(rows[i]);
    }
    order.sort();
    var html = '';
    for (i = 0; i < order.length; i += 1) {
      var list = by[order[i]];
      list.sort(function (a, b) { return Number(a[1]) - Number(b[1]); });
      html += '<div class="group"><div class="letter big">' + esc(order[i]) + '</div>';
      for (var j = 0; j < list.length && j < 4; j += 1) {
        var p = list[j];
        var key = raceKey(p[3]);
        var h = hue(key);
        var on = !!p[8];
        html += '<div class="player plate"' + (on ? ' style="background:' + h.base + ';color:' + h.text + '"' : '') + '>' + token(key, 2) +
          '<div class="mid"><div class="name line">' + esc(p[2]) + '</div><div class="rec line">Maps ' + esc(p[6] || '0') + '\u2013' + esc(p[7] || '0') + '</div></div>' +
          '<div class="pts">' + esc(p[4] || '0') + '\u2013' + esc(p[5] || '0') + '</div></div>';
      }
      html += '</div>';
    }
    el('tables').className = order.length > 2 ? 'four' : 'wide';
    el('tables').innerHTML = html;
    var names = document.querySelectorAll('.player .name');
    for (i = 0; i < names.length; i += 1) { fit(names[i], order.length > 2 ? 50 : 70, 28); }
  }

  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .toon');
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.35 }, 0)
      .fromTo('.title', { y: -220 }, { y: 0, duration: 0.6, ease: 'power4.out' }, 0.1);
    var groups = document.querySelectorAll('.group');
    for (var i = 0; i < groups.length; i += 1) {
      show.fromTo(groups[i].querySelector('.letter'), { autoAlpha: 0, y: 60 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: 'power3.out' }, 0.25 + i * 0.1);
      show.fromTo(groups[i].querySelectorAll('.player'), { y: 1000 }, { y: 0, duration: 0.65, ease: 'back.out(1.1)', stagger: 0.07 }, 0.3 + i * 0.1);
    }
    show.fromTo('#crew .toon', { y: 420 }, { y: 0, duration: 0.5, ease: 'back.out(1.5)', stagger: 0.12 }, 0.9);
    alive();
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline();
    show.to('#crew .toon', { y: 420, duration: 0.25, ease: 'power2.in' }, 0)
      .to('.player, .letter', { y: 1000, duration: 0.45, ease: 'power3.in', stagger: 0.01 }, 0)
      .to('#root', { autoAlpha: 0, duration: 0.3 }, 0.35);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

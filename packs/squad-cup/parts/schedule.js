  var show = null;
  function paint() {
    if (!el('bank').firstChild) { el('bank').innerHTML = svg('<g class="back">' + floor(960, WHITE, 3) + '</g>'); }
    el('title').textContent = val('f0');
    fit(el('title'), 170, 70);
    var rows = lines('f1').slice(0, 8);
    var h = Math.min(120, 770 / Math.max(rows.length, 1) - 12);
    var html = '';
    for (var i = 0; i < rows.length; i += 1) {
      var r = rows[i];
      var c = [smokeOf(r[3]), smokeOf(r[6])];
      var n = [parseInt(r[4], 10), parseInt(r[7], 10)];
      var over = !r[8] && n[0] >= 0 && n[1] >= 0 && n[0] !== n[1];
      var who = function (s, cls) {
        var name = r[s ? 5 : 2];
        return '<div class="who ' + cls + '" style="' + (name ? 'background:' + c[s].b + ';color:' + c[s].t : '') + '"><span class="line' + (name ? '' : ' none') + '">' + (name ? esc(name) : 'To be decided') + '</span></div>';
      };
      html += '<div class="row plate' + (r[8] ? ' now' : '') + '" style="height:' + h.toFixed(0) + 'px;margin-bottom:12px;font-size:' + (h * 0.56).toFixed(0) + 'px"><div class="time">' + esc(r[0]) + '</div><div class="round" style="font-size:' + (h * 0.4).toFixed(0) + 'px"><span class="line">' + esc(r[1]) + '</span></div>' +
        who(0, 'a') + '<div class="pts' + (over && n[0] > n[1] ? ' won' : '') + '">' + esc(r[4]) + '</div><div class="pts' + (over && n[1] > n[0] ? ' won' : '') + '">' + esc(r[7]) + '</div>' + who(1, 'b') + '<div class="end"></div></div>';
    }
    el('rows').innerHTML = html;
    var names = document.querySelectorAll('.who span');
    for (i = 0; i < names.length; i += 1) { fit(names[i], h * 0.6, 24); }
  }
  window.update = function (data) { write(data); paint(); };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .title');
    paint();
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 }).fromTo('#sky', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0);
    gather('.back', { y: 700 }, 0.05, show);
    show.fromTo('.title', { x: -1900 }, { x: 0, duration: 0.65, ease: 'power4.out' }, 0.3);
    var rows = document.querySelectorAll('.row');
    if (rows.length) { show.fromTo(rows, { x: 2000 }, { x: 0, duration: 0.65, ease: 'power4.out', stagger: 0.07 }, 0.4); }
    drift();
  };
  window.next = function () {};
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    show = gsap.timeline({ onComplete: still });
    show.to('.title', { x: -1900, duration: 0.4, ease: 'power3.in' }, 0).to('.body', { y: 700, duration: 0.45, ease: 'power3.in' }, 0.05);
    var rows = document.querySelectorAll('.row');
    if (rows.length) { show.to(rows, { x: 2000, duration: 0.4, ease: 'power3.in', stagger: 0.02 }, 0); }
    clearOff('#bank', show, 0.1);
    show.to('#root', { autoAlpha: 0, duration: 0.25 }, 0.5);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });

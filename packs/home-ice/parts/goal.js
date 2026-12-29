  function ordinalPucks(n) {
    var s = '';
    for (var i = 0; i < n && i < 8; i += 1) { s += '<svg class="puck" viewBox="0 0 62 44" aria-hidden="true"><path d="M2 14v16c0 7 13 12 29 12s29-5 29-12V14z" fill="#0c141b"/><ellipse cx="31" cy="14" rx="29" ry="12" fill="#2c3a45"/><ellipse cx="31" cy="14" rx="29" ry="12" fill="none" stroke="#eaf3f7" stroke-width="2"/></svg>'; }
    return s;
  }
  var mine;
  function paint() {
    var c = pair(val('f9'), val('f12'));
    var side = val('f7') === '2' ? 1 : 0;
    mine = c[side];
    wear(el('num'), mine);
    wear(el('who'), mine);
    wear(el('moment'), mine);
    el('number').innerHTML = twill(val('f1') || '');
    fitTwill(el('number').firstChild, 184, 80, 220);
    el('name').innerHTML = twill(val('f2'));
    fitTwill(el('name').firstChild, 152, 56, 1050);
    el('time').textContent = val('f6');
    el('time').style.display = val('f6') ? '' : 'none';
    el('note').textContent = val('f5');
    el('note').style.display = val('f5') ? '' : 'none';
    el('assists').textContent = val('f4');
    fit(el('assists'), 52, 30);
    var rows = '';
    for (var s = 0; s < 2; s += 1) {
      rows += '<div class="row ' + (s ? 'two ' : '') + (s === side ? '' : 'off') + '" style="--side:' + c[s].b + '"><i class="line">' + esc(val('f' + (8 + s * 3))) + '</i>' + twill(val('f' + (10 + s * 3))) + '</div>';
    }
    el('score').innerHTML = rows;
    fitAll('.score .row i', 62, 34);
    var many = parseInt(val('f3'), 10) || 0;
    el('pucks').innerHTML = many > 1 ? ordinalPucks(many) : '';
    el('word').innerHTML = twill(val('f0'));
    fitTwill(el('word').firstChild, 400, 120, 1700);
    if (!el('lamp').firstChild) {
      var beam = function (a) { return '<path d="M0 0 1400 -760V760z" transform="rotate(' + a + ')" fill="url(#glow)"/>'; };
      el('lamp').innerHTML = '<svg viewBox="-1400 -1400 2800 2800" aria-hidden="true"><defs><radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1300"><stop offset="0" stop-color="#ff2b36" stop-opacity=".95"/><stop offset="1" stop-color="#ff2b36" stop-opacity="0"/></radialGradient></defs><g id="beams">' + beam(0) + beam(180) + '</g></svg>';
    }
  }
  // The celebration is this graphic without the card: it has no field for a number.
  if (!el('f1')) { el('card').className += ' none'; }
  var run = null;
  stage(paint, function (t) {
    run = t;
    var word = !!val('f0');
    var at = word ? 1.75 : 0;
    t.set('#moment', { autoAlpha: word ? 1 : 0 }, 0);
    if (word) {
      t.fromTo('#moment', { clipPath: 'inset(0% 50% 0% 50%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.35, ease: 'power3.out' }, 0)
        .fromTo('#beams', { rotation: -40, svgOrigin: '0 0' }, { rotation: 680, duration: 2.2, ease: 'none' }, 0)
        .fromTo('#word .twill', { scale: 2.6, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.32, ease: 'power4.in' }, 0.1)
        .fromTo('#word', { x: -10 }, { x: 10, duration: 0.05, yoyo: true, repeat: 7, ease: 'none' }, 0.42)
        .set('#word', { x: 0 }, 0.85)
        .to('#moment', { clipPath: 'inset(0% 0% 0% 100%)', duration: 0.4, ease: 'power3.in' }, 1.6)
        .set('#moment', { autoAlpha: 0 }, 2);
    }
    t.fromTo('#num', { x: -420 }, { x: 0, duration: 0.45, ease: 'power3.out' }, at + 0.1)
      .fromTo('#who', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.45, ease: 'power3.out' }, at + 0.25)
      .fromTo('.under', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.45, ease: 'power3.out' }, at + 0.38)
      .fromTo('#score', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.35, ease: 'power3.out' }, at + 0.55)
      .fromTo('.row:not(.off) .twill', { scale: 1.9, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.35, ease: 'back.out(1.5)' }, at + 0.8);
    if (el('pucks').firstChild) { t.fromTo('.puck', { x: 1500, autoAlpha: 0 }, { x: 0, autoAlpha: 1, duration: 0.6, ease: 'power3.out', stagger: 0.12 }, at + 0.7); }
  }, function (t) {
    t.to('#pucks', { autoAlpha: 0, duration: 0.15 }, 0)
      .to('#score, .under, #who', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.3, ease: 'power2.in', stagger: 0.05 }, 0)
      .to('#num', { x: -420, duration: 0.35, ease: 'power3.in' }, 0.25);
  }, '#num, #who, .under, #score, #pucks, #moment, #word');
  // …and it leaves by itself, so it says whether it is up: from its play to its last move, or its stop.
  if (!el('f1')) {
    var out = window.stop;
    window.stop = function () { run = null; out(); };
    window.noacgMachineState = function () { return { shown: !!run && run.progress() < 1 }; };
  }

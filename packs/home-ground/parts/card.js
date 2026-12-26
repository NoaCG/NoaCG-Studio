  var YELLOW = '#f8c61c';
  var RED = '#d92b22';
  function paint() {
    var c = pair(val('f7'), val('f8'), val('f10'), val('f11'));
    var side = val('f5') === '2' ? 1 : 0;
    var kind = val('f0').toLowerCase();
    var second = /second|2/.test(kind);
    var one = function (fill, turn, x) { return '<g transform="rotate(' + turn + ') translate(' + x + ' 0)"><rect x="-80" y="-118" width="160" height="236" rx="12" fill="' + fill + '" stroke="' + INK + '" stroke-width="9"/></g>'; };
    el('paper').innerHTML = '<g class="c">' + (second ? one(YELLOW, -16, -22) + one(RED, 8, 24) : one(/red/.test(kind) ? RED : YELLOW, 8, 0)) + '</g>';
    dress(el('slip'), c[side]);
    ticket(el('slip'), PAPER, 24);
    el('disc').innerHTML = disc(c[side], val('f1'), 104);
    el('name').innerHTML = press(val('f2'));
    fitPress(el('name').firstChild, 80, 38, 940);
    el('time').textContent = val('f3') + '\u2032';
    el('time').style.display = val('f3') ? '' : 'none';
    el('club').textContent = val(side ? 'f9' : 'f6');
    fit(el('club'), 46, 28);
    el('why').textContent = val('f4');
    fit(el('why'), 46, 28);
  }
  stage(paint, function (t) {
    t.fromTo('#paper', { y: 460, rotation: 40 }, { y: -70, rotation: -6, duration: 0.4, ease: 'power3.out' }, 0)
      .to('#paper', { y: 0, rotation: 0, duration: 0.3, ease: 'power2.inOut' }, 0.55)
      .fromTo('#slip', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.5, ease: 'power3.out' }, 0.7);
  }, function (t) {
    t.to('#slip', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.35, ease: 'power2.in' }, 0).to('#paper', { y: 460, rotation: 30, duration: 0.35, ease: 'power3.in' }, 0.2);
  }, '#paper, #slip');

  function paint() {
    var c = pair(val('f7'), val('f8'), val('f10'), val('f11'));
    var side = val('f5') === '2' ? 1 : 0;
    el('off').innerHTML = lamps(val('f0'), '#ff4a3a', 108);
    el('on').innerHTML = lamps(val('f2'), '#5ee57c', 108);
    dress(el('slip'), c[side]);
    ticket(el('slip'), PAPER, 24, [984]);
    var names = [['offname', 'f1'], ['onname', 'f3']];
    for (var i = 0; i < 2; i += 1) { el(names[i][0]).innerHTML = press(val(names[i][1])); fitPress(el(names[i][0]).firstChild, 68, 34, 820); }
    el('offname').firstChild.style.textShadow = 'none';
    el('disc').innerHTML = disc(c[side], '', 112);
    el('time').textContent = val('f4') + '\u2032';
    el('time').style.display = val('f4') ? '' : 'none';
  }
  stage(paint, function (t) {
    t.fromTo('#board', { y: 460 }, { y: 0, duration: 0.5, ease: 'back.out(1.3)' }, 0)
      .fromTo('#off svg g:last-child', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.05 }, 0.5)
      .fromTo('#on svg g:last-child', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.05 }, 0.75)
      .fromTo('#slip', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.5, ease: 'power3.out' }, 0.55)
      .fromTo('.row .out', { y: -40 }, { y: 0, duration: 0.35, ease: 'power3.out' }, 0.9)
      .fromTo('.row .in', { y: 40 }, { y: 0, duration: 0.35, ease: 'power3.out' }, 0.9);
  }, function (t) {
    t.to('#slip', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.35, ease: 'power2.in' }, 0).to('#board', { y: 460, duration: 0.35, ease: 'power3.in' }, 0.25);
  }, '#board, #slip');

  function paint() {
    var n = val('f0').replace(/^\+/, '');
    el('minutes').innerHTML = lamps(n ? '+' + n : '', '#5ee57c', n.length > 1 ? 136 : 166);
    el('words').textContent = val('f1');
    el('slip').style.display = val('f1') ? '' : 'none';
    fit(el('words'), 64, 36);
    if (val('f1')) { ticket(el('slip'), PAPER, 22); }
  }
  stage(paint, function (t) {
    t.fromTo('#board', { y: 460 }, { y: 0, duration: 0.5, ease: 'back.out(1.3)' }, 0)
      .fromTo('#minutes svg g:last-child', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.05 }, 0.55)
      .fromTo('#slip', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.45, ease: 'power3.out' }, 0.65);
  }, function (t) {
    t.to('#slip', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.3, ease: 'power2.in' }, 0).to('#board', { y: 460, duration: 0.35, ease: 'power3.in' }, 0.2);
  }, '#board, #slip');

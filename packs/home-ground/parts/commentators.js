  function paint() {
    for (var i = 0; i < 2; i += 1) {
      var box = el('who' + (i + 1));
      box.style.display = val('f' + i * 2) ? '' : 'none';
      if (!val('f' + i * 2)) { continue; }
      box.style.setProperty('--g', i ? '#74bfe3' : '#d63427');
      box.innerHTML = '<div class="name">' + press(val('f' + i * 2)) + '</div><div class="as line">' + esc(val('f' + (i * 2 + 1))) + '</div>';
      fitPress(box.querySelector('.press'), 66, 26, 660);
      fit(box.querySelector('.as'), 44, 28);
      ticket(box, PAPER, 24, [32]);
    }
  }
  stage(paint, function (t) {
    t.fromTo('#who1', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.5, ease: 'power3.out' }, 0)
      .fromTo('#who2', { clipPath: 'inset(0% 0% 0% 100%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.5, ease: 'power3.out' }, 0.12);
  }, function (t) {
    t.to('#who1', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.35, ease: 'power3.in' }, 0).to('#who2', { clipPath: 'inset(0% 0% 0% 100%)', duration: 0.35, ease: 'power3.in' }, 0.05);
  }, '#who1, #who2');

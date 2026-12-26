  function one(id, name, note, c) {
    if (!name) { el(id).innerHTML = ''; return; }
    el(id).innerHTML = '<div class="knit cloth" style="' + vars(c) + '"><div class="hem"></div><div class="name bar"><span class="line">' + esc(name) + '</span></div></div>' + (note ? '<div class="foot"><span class="note line">' + esc(note) + '</span></div>' : '');
    fit(el(id).querySelector('.name span'), 84, 40);
    if (note) { fit(el(id).querySelector('.note'), 46, 28); }
  }
  function paint() {
    one('one', val('f0'), val('f1'), JERSEY.red);
    one('two', val('f2'), val('f3'), JERSEY.blue);
  }
  stage(paint, function (t) {
    var tags = document.querySelectorAll('.knit');
    for (var i = 0; i < tags.length; i += 1) {
      var from = tags[i].parentNode.id === 'two' ? 1000 : -1000;
      t.fromTo(tags[i], { x: from }, { x: 0, duration: 0.5, ease: 'power3.out' }, i * 0.12)
        .fromTo(tags[i].querySelector('.name'), { scale: 0.6, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.35, ease: 'back.out(1.6)' }, 0.3 + i * 0.12);
      var foot = tags[i].parentNode.querySelector('.note');
      if (foot) { t.fromTo(foot, { y: -60, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.3 }, 0.55 + i * 0.12); }
    }
  }, function (t) {
    if (document.querySelector('.note')) { t.to('.note', { autoAlpha: 0, duration: 0.15 }, 0); }
    if (el('one').firstChild) { t.to('#one .knit', { x: -1000, duration: 0.4, ease: 'power3.in' }, 0.05); }
    if (el('two').firstChild) { t.to('#two .knit', { x: 1000, duration: 0.4, ease: 'power3.in' }, 0.05); }
  });

  // The two jerseys are laced together at the neck.
  function lace() {
    var s = '<path d="M938 0H982V1080H938z" fill="#0c141b"/>';
    var i;
    for (i = 0; i < 12; i += 1) { s += '<circle cx="908" cy="' + (30 + i * 94) + '" r="15" fill="#0c141b"/><circle cx="1012" cy="' + (30 + i * 94) + '" r="15" fill="#0c141b"/><circle cx="908" cy="' + (30 + i * 94) + '" r="15" fill="none" stroke="#c9d6de" stroke-width="5"/><circle cx="1012" cy="' + (30 + i * 94) + '" r="15" fill="none" stroke="#c9d6de" stroke-width="5"/>'; }
    var a = '';
    var b = '';
    for (i = 0; i < 12; i += 1) {
      var from = [i % 2 ? 1012 : 908, 30 + i * 94];
      var to = [i % 2 ? 908 : 1012, 30 + (i + 1) * 94];
      a += (i ? 'L' : 'M') + from.join(' ') + 'L' + to.join(' ');
      b += (i ? 'L' : 'M') + (1920 - from[0]) + ' ' + from[1] + 'L' + (1920 - to[0]) + ' ' + to[1];
    }
    var cord = function (d) { return '<path class="cord" d="' + d + '" stroke="#0c141b" stroke-opacity=".45" stroke-width="28"/><path class="cord" d="' + d + '" stroke="#ffffff" stroke-width="19"/>'; };
    return s + '<g fill="none" stroke-linejoin="round" stroke-linecap="round">' + cord(b) + cord(a) + '</g>';
  }
  function paint() {
    var c = pair(val('f4'), val('f6'));
    wear(el('left'), c[0]);
    wear(el('right'), c[1]);
    stack(el('team1'), val('f3'), 340, 90, 780, 590);
    stack(el('team2'), val('f5'), 340, 90, 780, 590);
    el('event').textContent = val('f0');
    el('eventbar').style.display = val('f0') ? '' : 'none';
    fit(el('event'), 76, 40);
    el('message').textContent = val('f1');
    el('messagebar').style.display = val('f1') ? '' : 'none';
    fit(el('message'), 84, 44);
    el('when').textContent = val('f2');
    el('when').style.display = val('f2') ? '' : 'none';
    if (!el('lace').firstChild) { el('lace').innerHTML = lace(); }
  }
  stage(paint, function (t) {
    var cords = document.querySelectorAll('.cord');
    t.fromTo('#left', { x: -960 }, { x: 0, duration: 0.7, ease: 'power3.out' }, 0)
      .fromTo('#right', { x: 960 }, { x: 0, duration: 0.7, ease: 'power3.out' }, 0)
      .fromTo('#lace', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.15 }, 0.5);
    for (var i = 0; i < cords.length; i += 1) {
      var long = Math.ceil(cords[i].getTotalLength());
      t.fromTo(cords[i], { strokeDasharray: long + ' ' + long, strokeDashoffset: long }, { strokeDashoffset: 0, duration: 1.1, ease: 'power2.inOut' }, 0.6 + (i > 1 ? 0.12 : 0));
    }
    t.fromTo('.team > div', { scale: 1.5, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.35, ease: 'power3.in', stagger: 0.07 }, 0.7)
      .fromTo('#eventbar', { y: -220, xPercent: -50, x: 0 }, { y: 0, duration: 0.5, ease: 'back.out(1.2)' }, 1.2)
      .fromTo('#messagebar', { y: 260 }, { y: 0, duration: 0.5, ease: 'back.out(1.2)' }, 1.3)
      .fromTo('#when', { y: 260 }, { y: 0, duration: 0.5, ease: 'back.out(1.2)' }, 1.4);
  }, function (t) {
    t.to('#eventbar', { y: -220, duration: 0.3, ease: 'power3.in' }, 0).to('#messagebar, #when', { y: 260, duration: 0.3, ease: 'power3.in' }, 0)
      .to('#lace', { autoAlpha: 0, duration: 0.2 }, 0.2)
      .to('#left', { x: -960, duration: 0.5, ease: 'power3.in' }, 0.3).to('#right', { x: 960, duration: 0.5, ease: 'power3.in' }, 0.3);
  }, '#left, #right, #lace, #messagebar, #when');

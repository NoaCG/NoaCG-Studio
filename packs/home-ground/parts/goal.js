  function paint() {
    var c = pair(val('f9'), val('f10'), val('f13'), val('f14'));
    var side = val('f7') === '2' ? 1 : 0;
    var mine = c[side];
    dress(el('card'), mine);
    el('disc').innerHTML = disc(mine, val('f1'), 250);
    ticket(el('slip'), PAPER, 24, [1110]);
    el('name').innerHTML = press(val('f2'));
    fitPress(el('name').firstChild, 84, 40, 940);
    el('time').textContent = val('f6') + "'";
    el('time').style.display = val('f6') ? '' : 'none';
    el('note').textContent = val('f5');
    el('assist').textContent = val('f4');
    fit(el('assist'), 46, 26);
    var html = '';
    for (var s = 0; s < 2; s += 1) { html += '<div class="one ' + (s === side ? '' : 'off') + '" style="--g:' + (s === side ? ghost(mine) : 'transparent') + '">' + press(val('f' + (11 + s * 4))) + '<span class="line">' + esc(val('f' + (8 + s * 4))) + '</span></div>'; }
    el('score').innerHTML = html;
    fitAll('.one .line', 44, 28);
    var many = Math.min(6, parseInt(val('f3'), 10) || 0);
    html = '';
    for (s = 0; many > 1 && s < many; s += 1) { html += '<g class="b"><g transform="translate(' + (32 + s * 70) + ' 32) scale(.29)">' + ball() + '</g></g>'; }
    el('balls').innerHTML = html;
    el('circle').style.background = weave(mine, 200);
    el('word').innerHTML = press(val('f0'));
    fitPress(el('word').firstChild, 400, 120, 1640);
    if (!el('roll').firstChild) { el('roll').innerHTML = '<g id="spin">' + ball() + '</g>'; }
  }
  // The celebration is this graphic without the card: it has no field for a number.
  if (!el('f1')) { el('card').className += ' none'; }
  var run = null;
  stage(paint, function (t) {
    run = t;
    var word = !!val('f0');
    var at = word ? 2.1 : 0;
    t.set('#moment', { autoAlpha: word ? 1 : 0, clipPath: 'inset(0px 0px 0px 0px)' }, 0).set('#roll', { autoAlpha: 0 }, 0);
    if (word) {
      t.fromTo('#circle', { scale: 0, transformOrigin: '50% 17%' }, { scale: 1, duration: 0.55, ease: 'power3.out' }, 0)
        .fromTo('#word .press', { scale: 0.2, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.45, ease: 'back.out(1.8)' }, 0.25)
        .fromTo('#word', { y: 0 }, { y: -34, duration: 0.16, yoyo: true, repeat: 3, ease: 'power2.out' }, 0.85)
        // The ball rolls over the picture and takes the word with it.
        .set('#roll', { autoAlpha: 1 }, 1.5)
        .fromTo('#roll', { x: -460 }, { x: 1940, duration: 0.85, ease: 'none' }, 1.5)
        .fromTo('#spin', { rotation: 0, svgOrigin: '0 0' }, { rotation: 690, duration: 0.85, ease: 'none' }, 1.5)
        .fromTo('#moment', { clipPath: 'inset(0px 0px 0px -240px)' }, { clipPath: 'inset(0px 0px 0px 2160px)', duration: 0.85, ease: 'none' }, 1.5)
        .set('#roll, #moment', { autoAlpha: 0 }, 2.36);
    }
    t.fromTo('#disc', { x: -400, rotation: -200 }, { x: 0, rotation: 0, duration: 0.55, ease: 'power3.out' }, at)
      .fromTo('#slip', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.5, ease: 'power3.out' }, at + 0.2)
      .fromTo('.one:not(.off) .press', { scale: 0.3 }, { scale: 1, duration: 0.4, ease: 'back.out(2)' }, at + 0.6);
    if (el('balls').firstChild) { t.fromTo('#balls .b', { y: -500, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.55, ease: 'bounce.out', stagger: 0.12 }, at + 0.6); }
  }, function (t) {
    t.to('#balls', { autoAlpha: 0, duration: 0.12 }, 0).to('#slip', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.35, ease: 'power2.in' }, 0)
      .to('#disc', { x: -400, rotation: -200, duration: 0.4, ease: 'power3.in' }, 0.2);
  }, '#disc, #slip, #balls, #moment, #word, #circle, #roll');
  // …and it leaves by itself, so it says whether it is up: from its play to its last move, or its stop.
  if (!el('f1')) {
    var out = window.stop;
    window.stop = function () { run = null; out(); };
    window.noacgMachineState = function () { return { shown: !!run && run.progress() < 1 }; };
  }

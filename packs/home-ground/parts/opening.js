  function paint() {
    var c = pair(val('f4'), val('f5'), val('f7'), val('f8'));
    var show = c[0].b + c[0].p + c[1].b + c[1].p;
    if (el('left').__shown !== show) {
      el('left').__shown = show;
      el('left').innerHTML = '<svg viewBox="0 0 960 760" aria-hidden="true">' + woven(c[0], 960, 760, 120) + '</svg>';
      el('right').innerHTML = '<svg viewBox="0 0 960 760" aria-hidden="true">' + woven(c[1], 960, 760, 120) + '</svg>';
      // The halfway line, the centre circle and the penalty boxes, seen from above.
      el('lines').innerHTML = '<g fill="none" stroke="' + PAPER + '" stroke-width="30"><circle cx="960" cy="380" r="330"/><path d="M960 0v740"/></g><g fill="none" stroke="' + INK + '" stroke-width="7"><circle cx="960" cy="380" r="347"/><circle cx="960" cy="380" r="313"/></g>';
    }
    dress(el('team1'), c[0]);
    dress(el('team2'), c[1]);
    stack(el('team1'), val('f3'), 190, 60, 800, 270);
    stack(el('team2'), val('f6'), 190, 60, 800, 270);
    level(el('team1'), el('team2'));
    el('message').textContent = val('f1');
    fit(el('message'), val('f2') ? 72 : 90, 34);
    el('message').style.marginTop = val('f2') ? '' : '200px';
    el('when').innerHTML = press(val('f2'));
    el('when').style.setProperty('--g', ghost(c[0]));
    fitPress(el('when').firstChild, 128, 60, 400);
    el('name').textContent = val('f0');
    el('event').style.display = val('f0') ? '' : 'none';
    fit(el('name'), 64, 36);
    if (val('f0')) { ticket(el('event'), PAPER, 20, [30, el('event').offsetWidth - 30]); }
  }
  stage(paint, function (t) {
    t.fromTo('#left', { x: -960 }, { x: 0, duration: 0.6, ease: 'power3.out' }, 0)
      .fromTo('#right', { x: 960 }, { x: 0, duration: 0.6, ease: 'power3.out' }, 0)
      .fromTo('#band', { y: 360 }, { y: 0, duration: 0.55, ease: 'power3.out' }, 0.15)
      .fromTo('#lines', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2 }, 0.55)
      .fromTo('#spot', { scale: 0 }, { scale: 1, duration: 0.55, ease: 'back.out(1.4)' }, 0.5)
      .fromTo('#team1 .press', { x: -900 }, { x: 0, duration: 0.6, ease: 'power3.out', stagger: 0.08 }, 0.55)
      .fromTo('#team2 .press', { x: 900 }, { x: 0, duration: 0.6, ease: 'power3.out', stagger: 0.08 }, 0.55)
      .fromTo('#event', { xPercent: -50, x: 0, scaleX: 0 }, { scaleX: 1, duration: 0.4, ease: 'power3.out' }, 1);
  }, function (t) {
    t.to('#event', { scaleX: 0, duration: 0.2, ease: 'power2.in' }, 0).to('#spot', { scale: 0, duration: 0.3, ease: 'power3.in' }, 0)
      .to('#lines', { autoAlpha: 0, duration: 0.15 }, 0.1)
      .to('#band', { y: 360, duration: 0.4, ease: 'power3.in' }, 0.15).to('#left', { x: -960, duration: 0.45, ease: 'power3.in' }, 0.2).to('#right', { x: 960, duration: 0.45, ease: 'power3.in' }, 0.2);
  }, '#left, #right, #lines, #band, #spot');

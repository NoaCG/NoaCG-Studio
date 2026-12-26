  function paint() {
    var c = pair(val('f7'), val('f9'))[val('f5') === '2' ? 1 : 0];
    wear(el('who'), c);
    el('much').textContent = val('f2');
    fit(el('much'), 142, 60);
    el('patch').style.display = val('f2') ? '' : 'none';
    el('name').innerHTML = (val('f0') ? twill(val('f0'), 'no') : '') + twill(val('f1'), 'nm');
    var no = el('name').querySelector('.no');
    if (no) { no.style.fontSize = '152px'; }
    fitTwill(el('name').querySelector('.nm'), 152, 56, 1030 - (no ? no.offsetWidth + 26 : 0));
    if (no) { no.style.fontSize = el('name').querySelector('.nm').style.fontSize; }
    el('time').textContent = val('f4');
    el('time').style.display = val('f4') ? '' : 'none';
    el('team').textContent = val(val('f5') === '2' ? 'f8' : 'f6');
    fit(el('team'), 52, 32);
    el('why').textContent = val('f3');
    fit(el('why'), 52, 30);
  }
  stage(paint, function (t) {
    t.fromTo('#stripes', { x: -420 }, { x: 0, duration: 0.4, ease: 'power3.out' }, 0)
      .fromTo('#patch', { scale: 0, rotation: -14 }, { scale: 1, rotation: 0, duration: 0.4, ease: 'back.out(1.7)' }, 0.3)
      .fromTo('#who', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.45, ease: 'power3.out' }, 0.2)
      .fromTo('.under', { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.45, ease: 'power3.out' }, 0.35);
  }, function (t) {
    t.to('.under, #who', { clipPath: 'inset(0% 100% 0% 0%)', duration: 0.3, ease: 'power2.in', stagger: 0.05 }, 0).to('#stripes', { x: -420, duration: 0.35, ease: 'power3.in' }, 0.2);
  }, '#stripes, #patch, #who, .under');

  // Colours, the token that stands for a race, and the space behind it all.
  var HUE = {
    terran: { name: 'Terran', base: '#3d7dff', deep: '#1c3fae', text: '#ffffff' },
    zerg: { name: 'Zerg', base: '#a33fe0', deep: '#5c1c98', text: '#ffffff' },
    protoss: { name: 'Protoss', base: '#ffc52e', deep: '#c06d00', text: '#170f33' },
    random: { name: 'Random', base: '#22b8a0', deep: '#0f7265', text: '#170f33' },
    none: { name: '', base: '#7a6fd0', deep: '#3b3192', text: '#ffffff' }
  };
  var HUE2 = {
    terran: { name: 'Terran', base: '#e8443f', deep: '#94202e', text: '#ffffff' },
    zerg: { name: 'Zerg', base: '#46b84f', deep: '#1a6b34', text: '#170f33' },
    protoss: { name: 'Protoss', base: '#dfe4f2', deep: '#5d6590', text: '#170f33' },
    random: { name: 'Random', base: '#ff7a3d', deep: '#a83f12', text: '#170f33' },
    none: HUE.none
  };
  function hue(key, alt) { return (alt ? HUE2 : HUE)[key]; }

  // The organiser's own logo when one is given, else the face from the cast.
  function token(key, alt) {
    var logo = logoOf(key);
    if (key === 'none') { return '<span class="token blank"></span>'; }
    return '<span class="token' + (logo ? ' logo' : '') + '" style="background:' + hue(key, alt).deep + '">' + (logo ? '<img src="' + esc(logo) + '" alt="">' : face(key, alt)) + '</span>';
  }

  function star(x, y, r, c) { return '<path fill="' + c + '" d="M' + x + ' ' + (y - r) + 'q' + r * 0.16 + ' ' + r * 0.84 + ' ' + r + ' ' + r + '-' + r * 0.84 + ' ' + r * 0.16 + '-' + r + ' ' + r + '-' + r * 0.16 + '-' + r * 0.84 + '-' + r + '-' + r + ' ' + r * 0.84 + '-' + r * 0.16 + ' ' + r + '-' + r + 'z"/>'; }
  function noise(a) { var n = Math.sin(a * 127.1) * 43758.5453; return n - Math.floor(n); }
  function planet(x, y, r, c, d, ring) {
    return '<g stroke="' + LINE + '" stroke-width="10"><circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '"/>' +
      '<path stroke="none" fill="' + d + '" d="M' + (x + r * 0.35) + ' ' + (y - r * 0.92) + 'A' + r * 0.97 + ' ' + r * 0.97 + ' 0 1 1 ' + (x - r * 0.78) + ' ' + (y + r * 0.58) + 'A' + r * 1.1 + ' ' + r * 1.1 + ' 0 0 0 ' + (x + r * 0.35) + ' ' + (y - r * 0.92) + 'z"/>' +
      (ring ? '<g transform="rotate(-18 ' + x + ' ' + y + ')"><path fill="none" stroke="' + LINE + '" stroke-width="' + r * 0.36 + '" d="M' + (x - r * 0.95) + ' ' + (y - r * 0.16) + 'C' + (x - r * 2.5) + ' ' + (y + r * 0.6) + ' ' + (x + r * 2.5) + ' ' + (y + r * 0.6) + ' ' + (x + r * 0.95) + ' ' + (y - r * 0.16) + '"/><path fill="none" stroke="' + ring + '" stroke-width="' + r * 0.2 + '" d="M' + (x - r * 0.95) + ' ' + (y - r * 0.16) + 'C' + (x - r * 2.5) + ' ' + (y + r * 0.6) + ' ' + (x + r * 2.5) + ' ' + (y + r * 0.6) + ' ' + (x + r * 0.95) + ' ' + (y - r * 0.16) + '"/></g>' : '') + '</g>';
  }
  // Bands of light round (cx, cy), stars, two planets and, when asked, a moon to stand on.
  function space(cx, cy, moon) {
    var s = '<rect width="1920" height="1080" fill="#1b1350"/>';
    var bands = [[900, '#221962'], [690, '#2b2076'], [500, '#36298c'], [320, '#4434a4']];
    var i;
    for (i = 0; i < 4; i += 1) { s += '<circle cx="' + cx + '" cy="' + cy + '" r="' + bands[i][0] + '" fill="' + bands[i][1] + '"/>'; }
    for (i = 1; i < 34; i += 1) { s += star(Math.round(noise(i) * 1920), Math.round(noise(i + 50) * 1000), 5 + Math.round(noise(i + 90) * 15), i % 4 ? '#8f83e6' : '#ffe9a8'); }
    s += planet(1770, 120, 92, '#ff7d9d', '#c94a78', '#ffd27a') + planet(66, 978, 130, '#35c3d8', '#1d86ac', '');
    if (moon) {
      s += '<g stroke="' + LINE + '" stroke-width="12"><ellipse cx="' + cx + '" cy="' + (moon + 620) + '" rx="1500" ry="640" fill="#8677dc"/></g><g fill="#6556bd"><ellipse cx="' + (cx - 420) + '" cy="' + (moon + 74) + '" rx="86" ry="18"/><ellipse cx="' + (cx + 380) + '" cy="' + (moon + 50) + '" rx="60" ry="13"/><ellipse cx="' + (cx + 120) + '" cy="' + (moon + 112) + '" rx="110" ry="20"/></g>';
    }
    return '<svg class="space" viewBox="0 0 1920 1080" aria-hidden="true">' + s + '</svg>';
  }

  // The cast breathes and blinks: small, slow, and never at the same moment.
  // Their endless moves are kept, because a character that is swapped out can no longer be found.
  var living = [];
  function alive() {
    while (living.length) { living.pop().kill(); }
    var all = document.querySelectorAll('.toon');
    for (var i = 0; i < all.length; i += 1) {
      living.push(gsap.fromTo(all[i].querySelector('.c-body'), { scaleY: 1, scaleX: 1, transformOrigin: '50% 100%' }, { scaleY: 1.022, scaleX: 0.992, duration: 1.1 + i * 0.13, ease: 'sine.inOut', yoyo: true, repeat: -1 }));
      var eyes = all[i].querySelector('.c-eyes');
      gsap.set(eyes, { transformOrigin: '50% 50%' });
      living.push(gsap.to(eyes, { keyframes: [{ scaleY: 0.08, duration: 0.07 }, { scaleY: 1, duration: 0.09 }], delay: 1.7 + i * 0.9, repeat: -1, repeatDelay: 3.2 + i * 1.3 }));
    }
  }
  function hop(node) {
    if (!node) { return; }
    gsap.timeline().to(node, { y: -110, duration: 0.24, ease: 'power2.out' }).to(node, { y: 0, duration: 0.26, ease: 'power2.in' }).to(node, { y: -46, duration: 0.17, ease: 'power2.out' }).to(node, { y: 0, duration: 0.18, ease: 'power2.in' });
  }

(function () {
  // Reading the fields, shared by both StarCraft II sets. ES5 for CasparCG.
  function trim(s) { return String(s === undefined || s === null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function esc(s) { return trim(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function el(id) { return document.getElementById(id); }
  function val(id) { var e = el(id); return e ? trim(e.textContent) : ''; }
  function raceKey(s) {
    var c = trim(s).toLowerCase().charAt(0);
    return c === 't' ? 'terran' : c === 'z' ? 'zerg' : c === 'p' ? 'protoss' : c === 'r' ? 'random' : 'none';
  }
  function lines(id) {
    var out = [];
    var raw = (el(id) ? el(id).textContent : '').split('\n');
    for (var i = 0; i < raw.length; i += 1) {
      if (!trim(raw[i])) { continue; }
      var cells = raw[i].split('|');
      for (var c = 0; c < cells.length; c += 1) { cells[c] = trim(cells[c]); }
      out.push(cells);
    }
    return out;
  }
  function write(data) {
    var parsed = typeof data === 'string' ? JSON.parse(data) : data;
    if (!parsed) { return; }
    for (var key in parsed) {
      if (/^f\d+$/.test(key) && el(key)) { el(key).textContent = parsed[key] === null ? '' : String(parsed[key]); }
    }
  }

  // Shrinks a line to its room; past the floor it ends in an ellipsis.
  function fit(node, size, floor) {
    if (!node) { return; }
    node.style.fontSize = size + 'px';
    var room = node.clientWidth;
    var need = node.scrollWidth;
    if (room > 0 && need > room) { node.style.fontSize = Math.max(floor, Math.floor(size * room / need * 0.985)) + 'px'; }
  }
  function whenFontsReady(run) { if (document.fonts && document.fonts.ready) { document.fonts.ready.then(run); } }
  function whenPageReady(run) {
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', run); } else { run(); }
  }

  // The cast, drawn for this set: a trooper, a beast, a warrior and a mystery crate. Each is
  // 600 x 700 and stands on y = 680. Classes name the parts that move: .c-body, .c-head, .c-arms.
  var LINE = '#170f33';
  function shape(d, fill, extra) { return '<path d="' + d + '" fill="' + fill + '"' + (extra || '') + '/>'; }
  function both(s) { return s + '<g transform="matrix(-1 0 0 1 600 0)">' + s + '</g>'; }
  var FLAT = ' stroke="none"';

  function trooper() {
    var B = '#3d7dff', D = '#2352c9', L = '#8fbcff', O = '#ff8b1e', G = '#46507e', K = '#2b3158';
    var leg = shape('M212 520h78v96h-86z', D) + shape('M196 596h100v66q0 18-18 18H186q-18 0-18-18 0-46 28-66z', B) + shape('M182 652h112', 'none') + shape('M206 612h34v26h-46q4-16 12-26z', L, FLAT);
    var pad = shape('M190 262c-64-34-150-4-160 72-6 50 18 88 62 92 44 4 98-22 112-66z', B) + shape('M46 340c-4 40 14 70 48 72 34 2 74-16 92-46-60 24-112 14-140-26z', D, FLAT) + shape('M70 296q30-34 84-28', 'none', ' stroke="' + L + '" stroke-width="16"') + shape('M92 330l40-12 12 34-40 14z', O);
    var chest = shape('M176 300q124-56 248 0l14 130q-20 104-138 112-118-8-138-112z', B) + shape('M164 440q34 84 136 90 102-6 136-90l-2 10q-24 84-134 92-110-8-134-92z', D, FLAT) + shape('M230 470h140l-14 54q-56 18-112 0z', G) + shape('M250 488h100M256 508h88', 'none', ' stroke-width="8"');
    var head = shape('M156 214C150 96 212 34 300 34s150 62 144 180c-4 74-60 112-144 112S160 288 156 214z', B) +
      shape('M176 250c18 50 64 74 124 74s106-24 124-74c-2 60-60 90-124 90s-122-30-124-90z', D, FLAT) +
      shape('M194 200c0-62 44-90 106-90s106 28 106 90c0 60-44 94-106 94s-106-34-106-94z', '#ffb547') +
      shape('M206 204c0-54 40-80 94-80s94 26 94 80c0 50-40 78-94 78s-94-28-94-78z', '#ffcf9e', FLAT) +
      shape('M206 204c0-54 40-80 94-80s94 26 94 80q-24-40-94-40t-94 40z', '#e79a63', FLAT) +
      shape('M212 232q20 50 88 50t88-50q-14 22-44 16l-44-10-44 10q-30 6-44-16z', '#c98455', FLAT) +
      '<g class="c-eyes"><ellipse cx="264" cy="204" rx="15" ry="18" fill="#fff"/><ellipse cx="338" cy="204" rx="15" ry="18" fill="#fff"/><circle cx="269" cy="206" r="7" fill="' + LINE + '"/><circle cx="343" cy="206" r="7" fill="' + LINE + '"/></g>' +
      shape('M238 178l46 8M362 170l-44 12', 'none', ' stroke-width="13"') +
      shape('M258 246q46 22 86-6-4 32-42 32-34 0-44-26z', '#fff') +
      shape('M218 150q20-22 52-26', 'none', ' stroke="#fff" stroke-width="13" opacity=".9"') +
      shape('M286 34h28l8 58h-44z', O) + both(shape('M160 186h-20q-12 0-12 14v42q0 14 12 14h26z', G)) + shape('M200 88q20-28 54-36', 'none', ' stroke="' + L + '" stroke-width="14"');
    var gun = '<g class="c-arms">' + shape('M96 408q-26 46 26 86l70 14 14-62z', B) + shape('M504 408q30 52-26 82l-62-6-6-54z', B) +
      '<g transform="rotate(-17 300 470)">' + shape('M96 452h96l22-26h206v18h104v34H424l-10 26H300l-16 58h-52l8-58h-46l-24 38h-76z', K) + shape('M224 440h166v20H214z', G, FLAT) + shape('M524 438h34v46h-34z', O) + shape('M322 504h46v52q-28 8-50-4z', G) + '</g>' +
      shape('M176 470q-34 14-24 50 14 26 52 18l22-26-14-38z', G) + shape('M396 414q-32 10-28 46 14 28 54 18l18-28-10-34z', G) + '</g>';
    return both(leg) + '<g class="c-body">' + chest + both(pad) + '<g class="c-head">' + head + '</g>' + gun + '</g>';
  }

  function beast() {
    var P = '#a33fe0', D = '#7423ab', L = '#d48bff', C = '#4a1686', T = '#ff86b4', Y = '#ffd83d', BONE = '#fff0d0';
    var scythe = shape('M150 380C60 340 26 220 70 92c8-26 24-46 46-62-10 48-6 96 22 140 26 42 62 78 84 130z', D) + shape('M116 30C60 90 40 190 76 268c16 36 40 58 66 72-46-84-58-200-26-310z', BONE) + shape('M96 120q-14 76 18 146', 'none', ' stroke="#e2c08a" stroke-width="9"');
    var legs = shape('M176 520c-60-20-112 10-120 66l-34 78q30 26 66 10l14-26 14 32q34 8 56-14l0-54 50-26z', D) + shape('M24 662l-10 20 34-4zM88 676l-2 14 28-8zM118 680l6 12 26-10z', BONE) + shape('M232 560l-26 84-20 34q34 18 72 4l30-90z', P) + shape('M190 676l-8 16 30-6zM226 684l2 10 26-6z', BONE);
    var crest = shape('M300 250L250 60l-26 96-74-84 8 110-96-32 58 104z', C) + shape('M300 250l-40-120-18 74-52-46 14 70z', D, FLAT);
    var body = shape('M170 440q130-60 260 0 34 90-20 150-110 60-220 0-54-60-20-150z', P) + shape('M214 520q86-24 172 0 14 44-20 74-66 24-132 0-34-30-20-74z', T) + shape('M222 548h156M232 574h136', 'none', ' stroke="#d85a90" stroke-width="8"');
    var head = both(crest) + shape('M122 316C118 214 200 170 300 170s182 44 178 146c-4 96-60 166-178 166s-174-70-178-166z', P) +
      shape('M130 352c14 74 70 118 170 118s156-44 170-118c4 88-66 142-170 142S126 440 130 352z', D, FLAT) +
      both(shape('M178 214q34-24 74-26', 'none', ' stroke="' + L + '" stroke-width="15"')) +
      shape('M156 374q144 44 288 0 6 92-144 98-150-6-144-98z', '#36104f') + shape('M218 446q82-36 164 0-24 28-82 28t-82-28z', T, FLAT) +
      both(shape('M168 380l20 50 24-40zM218 390l18 44 26-38zM268 396l16 34 18-34z', BONE)) + both(shape('M206 456l14-34 18 42zM258 470l12-30 18 32z', BONE)) +
      '<g class="c-eyes">' + both(shape('M156 268q66-14 110 40-22 44-62 36-46-10-48-76z', Y)) + '<ellipse cx="222" cy="312" rx="9" ry="22" fill="' + LINE + '"/><ellipse cx="378" cy="312" rx="9" ry="22" fill="' + LINE + '"/></g>' +
      both(shape('M146 252q72-10 126 50', 'none', ' stroke-width="17"')) + both(shape('M274 344q6-12 14-4', 'none', ' stroke-width="9"')) +
      both(shape('M206 222l14 8M236 208l8 14', 'none', ' stroke="' + C + '" stroke-width="12"'));
    return '<g class="c-arms">' + both(scythe) + '</g>' + both(legs) + '<g class="c-body">' + body + '<g class="c-head">' + head + '</g></g>';
  }

  function warrior() {
    var A = '#ffc52e', D = '#e28e06', L = '#fff0a6', S = '#3546c4', SD = '#232f91', E = '#5df2ff', EW = '#dcffff';
    var leg = shape('M224 470h70l-6 96-22 60h-60l-8-62z', S) + shape('M200 560q42-22 84 0l-4 56 24 46q0 18-18 18h-96q-20 0-14-20l30-48z', A) + shape('M186 654q50-14 112 2l4 22H180z', D, FLAT) + shape('M214 576q20-12 44-6', 'none', ' stroke="' + L + '" stroke-width="11"');
    var pad = shape('M208 288C150 206 86 190 22 214c22 20 26 36 22 62-18 6-30 16-38 36 60 6 116 40 186 60z', A) + shape('M8 312c60 6 114 40 184 60l6-34c-60-6-110-46-154-62-18 6-30 16-36 36z', D, FLAT) + shape('M74 222q56 4 96 46', 'none', ' stroke="' + L + '" stroke-width="13"') + '<circle cx="140" cy="294" r="17" fill="' + E + '"/>';
    var blade = shape('M88 470L24 150Q8 60 44 8q54 60 68 160l30 290z', E, ' stroke="#1fa9e8"') + shape('M100 440L50 160q-8-60 2-100 32 60 42 130l24 250z', EW, FLAT);
    var arm = blade + shape('M150 340q-40 50-32 118l56 14q14-60 34-92z', S) + shape('M78 432q42-22 86 4l10 74q-40 22-86 0z', A) + shape('M90 486q40 16 82 0l2 24q-40 22-86 0z', D, FLAT) + '<circle cx="124" cy="470" r="13" fill="' + E + '"/>';
    var torso = shape('M190 300q110-44 220 0l-30 160q-80 34-160 0z', S) + shape('M196 296q104-46 208 0l-18 80q-40 50-86 62-46-12-86-62z', A) + shape('M212 366q42 44 88 52 46-8 88-52l-4 18q-38 46-84 58-46-12-84-58z', D, FLAT) + shape('M300 322l30 38-30 44-30-44z', E) + shape('M228 314q26-12 50-14', 'none', ' stroke="' + L + '" stroke-width="12"') +
      shape('M212 452q88 34 176 0l8 34q-20 14-52 18l-16 92-28 24-28-24-16-92q-32-4-52-18z', A) + shape('M272 504h56l-10 78-18 16-18-16z', SD) + '<circle cx="300" cy="480" r="13" fill="' + E + '"/>';
    var head = shape('M262 262h76v54h-76z', SD) + both(shape('M214 196C150 168 116 110 118 40c40 46 72 60 116 72z', A) + shape('M134 80c26 50 50 76 84 94l6-30c-40-14-66-34-90-64z', D, FLAT)) +
      shape('M300 14c74 0 112 58 104 134-6 66-50 134-104 150-54-16-98-84-104-150C188 72 226 14 300 14z', S) + shape('M210 190c14 50 46 94 90 108 44-14 76-58 90-108-24 40-50 64-90 70-40-6-66-30-90-70z', SD, FLAT) +
      shape('M300 6c60 0 100 40 108 104l-70 26-38 78-38-78-70-26C200 46 240 6 300 6z', A) + shape('M300 214l-38-78-70-26 2-20 84 26 22 50 22-50 84-26 2 20-70 26z', D, FLAT) + shape('M300 30l22 40-22 44-22-44z', E) + both(shape('M222 66q12-22 34-32', 'none', ' stroke="' + L + '" stroke-width="12"')) +
      '<g class="c-eyes">' + both(shape('M216 150q36 2 58 40-40 8-58-40z', E)) + both(shape('M232 164q18 4 28 18', 'none', ' stroke="#fff" stroke-width="8"')) + '</g>' + both(shape('M282 244v26', 'none', ' stroke-width="8"'));
    return both(leg) + '<g class="c-body">' + '<g class="c-arms">' + both(arm) + '</g>' + torso + both(pad) + '<g class="c-head">' + head + '</g></g>';
  }

  function crate() {
    var A = '#22b8a0', D = '#148271', L = '#8ff5df', K = '#0d5a52';
    return '<g class="c-body">' + shape('M90 330h420v300q0 40-40 40H130q-40 0-40-40z', A) + shape('M90 580h420v50q0 40-40 40H130q-40 0-40-40z', D, FLAT) + shape('M90 330h420v70H90z', K) +
      '<g class="c-eyes"><ellipse cx="240" cy="352" rx="34" ry="38" fill="#fff"/><ellipse cx="360" cy="352" rx="34" ry="38" fill="#fff"/><circle cx="248" cy="356" r="14" fill="' + LINE + '"/><circle cx="368" cy="356" r="14" fill="' + LINE + '"/></g>' +
      shape('M90 392h420v238q0 40-40 40H130q-40 0-40-40z', A) + shape('M90 600h420v30q0 40-40 40H130q-40 0-40-40z', D, FLAT) + both(shape('M90 430h46v46H90zM90 590h46v46H90z', K)) +
      '<text x="300" y="640" text-anchor="middle" font-size="250" fill="#fff" stroke-width="20" paint-order="stroke">?</text>' + '</g>' +
      '<g class="c-head"><g transform="rotate(-9 300 250)">' + shape('M66 220q0-40 40-40h388q40 0 40 40v70H66z', A) + shape('M66 262h468v28H66z', D, FLAT) + shape('M112 208h120', 'none', ' stroke="' + L + '" stroke-width="16"') + shape('M260 180v-34h80v34z', K) + '</g></g>';
  }
  // The second player's outfit when both play the same race: colour by colour, from and to.
  var ALT = {
    terran: ['#3d7dff', '#e8443f', '#2352c9', '#a92430', '#8fbcff', '#ffa39a', '#ff8b1e', '#ffd23a'],
    zerg: ['#a33fe0', '#46b84f', '#7423ab', '#227f3c', '#d48bff', '#aef58f', '#4a1686', '#12512c'],
    protoss: ['#ffc52e', '#dfe4f2', '#e28e06', '#8d95b8', '#fff0a6', '#ffffff', '#3546c4', '#8b2fb8', '#232f91', '#5f1c86'],
    random: ['#22b8a0', '#ff7a3d', '#148271', '#c2491a', '#8ff5df', '#ffc9a3', '#0d5a52', '#7a2c0e']
  };
  function castFor(key, alt) {
    var s = key === 'terran' ? trooper() : key === 'zerg' ? beast() : key === 'protoss' ? warrior() : crate();
    var swap = alt ? ALT[key] || ALT.random : [];
    for (var i = 0; i < swap.length; i += 2) { s = s.split(swap[i]).join(swap[i + 1]); }
    return s;
  }
  // The face alone, for a small round token.
  var FACE = { terran: '118 16 364 364', zerg: '66 66 468 468', protoss: '112 -14 376 376' };
  function face(key, alt) {
    return '<svg class="face" viewBox="' + (FACE[key] || '60 130 480 480') + '" stroke="' + LINE + '" stroke-width="14" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + castFor(key, alt) + '</svg>';
  }
  function toon(key, cls, alt) {
    return '<svg class="toon ' + (cls || '') + '" data-race="' + key + '" viewBox="-20 -20 640 730" stroke="' + LINE + '" stroke-width="11" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + castFor(key, alt) + '</svg>';
  }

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
  function token(key, first, alt) {
    var at = { terran: 0, zerg: 1, protoss: 2 }[key];
    var logo = at === undefined ? '' : val('f' + (first + at));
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
  function alive() {
    gsap.killTweensOf('.toon .c-body, .toon .c-eyes, .toon .c-arms');
    var all = document.querySelectorAll('.toon');
    for (var i = 0; i < all.length; i += 1) {
      gsap.fromTo(all[i].querySelector('.c-body'), { scaleY: 1, scaleX: 1, transformOrigin: '50% 100%' }, { scaleY: 1.022, scaleX: 0.992, duration: 1.1 + i * 0.13, ease: 'sine.inOut', yoyo: true, repeat: -1 });
var eyes = all[i].querySelector('.c-eyes');
      gsap.set(eyes, { transformOrigin: '50% 50%' });
      gsap.to(eyes, { keyframes: [{ scaleY: 0.08, duration: 0.07 }, { scaleY: 1, duration: 0.09 }], delay: 1.7 + i * 0.9, repeat: -1, repeatDelay: 3.2 + i * 1.3 });
    }
  }
  function hop(node) {
    if (!node) { return; }
    gsap.timeline().to(node, { y: -110, duration: 0.24, ease: 'power2.out' }).to(node, { y: 0, duration: 0.26, ease: 'power2.in' }).to(node, { y: -46, duration: 0.17, ease: 'power2.out' }).to(node, { y: 0, duration: 0.18, ease: 'power2.in' });
  }

  var step = 0;
  var show = null;
  var before = '';

  function read() {
    var a = { name: val('f2'), key: raceKey(val('f3')), team: val('f4') };
    var b = { name: val('f5'), key: raceKey(val('f6')), team: val('f7') };
    var rows = lines('f8');
    var maps = [];
    var wins = [0, 0];
    var next = false;
    for (var i = 0; i < rows.length && maps.length < 9; i += 1) {
      var w = rows[i][1] || '';
      var side = w === '1' || (w && w === a.name) ? 1 : w === '2' || (w && w === b.name) ? 2 : 0;
      if (side) { wins[side - 1] += 1; }
      maps.push({ name: rows[i][0] || 'Game ' + (i + 1), side: side, next: !side && !next });
      if (!side) { next = true; }
    }
    b.alt = a.key === b.key;
    a.hue = hue(a.key, false);
    b.hue = hue(b.key, b.alt);
    return { a: a, b: b, maps: maps, wins: wins };
  }

  // Two skies that meet in a bolt, and the moon both stand on.
  function arena(a, b) {
    var bolt = '1010 -40 900 330 1000 360 880 740 990 700 890 1120';
    var rings = function (x, c) {
      var s = '';
      for (var i = 0; i < 4; i += 1) { s += '<circle cx="' + x + '" cy="520" r="' + (640 - i * 140) + '" fill="' + c + '" opacity=".26"/>'; }
      for (i = 0; i < 16; i += 1) { s += star(x - 460 + Math.round(noise(i + x) * 920), Math.round(noise(i + x + 40) * 760), 6 + Math.round(noise(i + 9) * 14), '#ffffff'); }
      return s;
    };
    return '<svg class="space" viewBox="0 0 1920 1080" aria-hidden="true"><defs><clipPath id="cutA"><path d="M-10-40 ' + bolt + 'V1120H-10z"/></clipPath></defs>' +
      '<rect width="1920" height="1080" fill="' + b.deep + '"/>' + rings(1560, b.base) +
      '<g clip-path="url(#cutA)"><rect width="1200" height="1080" fill="' + a.deep + '"/>' + rings(360, a.base) + '</g>' +
      '<polyline points="' + bolt + '" fill="none" stroke="' + LINE + '" stroke-width="44" stroke-linejoin="miter"/><polyline points="' + bolt + '" fill="none" stroke="#ffe25a" stroke-width="22" stroke-linejoin="miter"/>' +
      '<g stroke="' + LINE + '" stroke-width="12"><ellipse cx="960" cy="1400" rx="1500" ry="570" fill="#8677dc"/></g><g fill="#6556bd"><ellipse cx="820" cy="900" rx="90" ry="16"/><ellipse cx="1130" cy="1000" rx="70" ry="13"/></g></svg>';
  }

  function paint() {
    var m = read();
    var key = m.a.key + m.b.key;
    if (el('arena').getAttribute('data-for') !== key) {
      el('arena').setAttribute('data-for', key);
      el('arena').innerHTML = arena(m.a.hue, m.b.hue);
      el('fighterA').innerHTML = m.a.key === 'none' ? '' : toon(m.a.key, '', false);
      el('fighterB').innerHTML = m.b.key === 'none' ? '' : toon(m.b.key, '', m.b.alt);
      if (step) { alive(); }
    }
    el('event').textContent = val('f0');
    el('stage').textContent = val('f1');
    fit(el('stage'), 68, 38);
    el('score').textContent = m.wins[0] + m.wins[1] ? m.wins[0] + '\u2013' + m.wins[1] : 'VS';
    var both2 = [['plateA', m.a], ['plateB', m.b]];
    for (var i = 0; i < 2; i += 1) {
      var p = both2[i][1];
      var sub = [p.hue.name, p.team].join(p.hue.name && p.team ? ' \u00b7 ' : '');
      el(both2[i][0]).style.background = p.hue.base;
      el(both2[i][0]).style.color = p.hue.text;
      el(both2[i][0]).innerHTML = '<div class="name line">' + esc(p.name) + '</div><div class="sub line">' + esc(sub) + '</div>';
      fit(el(both2[i][0]).firstChild, 112, 50);
    }
    var n = m.maps.length;
    var tight = n > 6;
    var h = Math.min(92, Math.floor(484 / Math.max(n, 1)) - (tight ? 9 : 14));
    var html = '';
    for (i = 0; i < n; i += 1) {
      var g = m.maps[i];
      var won = g.side ? (g.side === 1 ? m.a : m.b) : null;
      html += '<div class="map plate ' + (won ? (g.side === 1 ? 'a' : 'b') : 'open' + (g.next ? ' next' : '')) + '" style="height:' + h + 'px' + (tight ? ';margin-bottom:9px;border-width:5px' : '') + (won ? ';background:' + won.hue.base + ';color:' + won.hue.text : '') + '">' +
        (won ? token(won.key, 9, won.alt) : '') + '<div class="label line">' + esc(g.name) + '</div></div>';
    }
    el('maps').innerHTML = html;
    var labels = document.querySelectorAll('.map .label');
    for (i = 0; i < labels.length; i += 1) { fit(labels[i], Math.min(52, h - (tight ? 16 : 26)), 20); }
    var tokens = document.querySelectorAll('.map .token');
    var t = Math.min(92, h + 18);
    for (i = 0; i < tokens.length; i += 1) { tokens[i].style.width = tokens[i].style.height = t + 'px'; tokens[i].style.marginTop = -t / 2 + 'px'; }
    return m;
  }

  window.update = function (data) {
    write(data);
    var m = paint();
    var now = '';
    for (var i = 0; i < m.maps.length; i += 1) { now += m.maps[i].side; }
    // A game that ends on air: its row pops in and the winner jumps for joy.
    if (step && before && now !== before) {
      var rows = document.querySelectorAll('.map');
      for (i = 0; i < rows.length; i += 1) {
        if (m.maps[i].side && now.charAt(i) !== before.charAt(i)) {
          gsap.fromTo(rows[i], { scale: 0.4 }, { scale: 1, duration: 0.5, ease: 'back.out(2.4)' });
          hop(el(m.maps[i].side === 1 ? 'fighterA' : 'fighterB'));
        }
      }
      gsap.fromTo('#score', { rotation: -9 }, { rotation: 0, duration: 0.6, ease: 'elastic.out(1.2,0.4)' });
    }
    before = now;
  };
  window.play = function () {
    if (show) { show.kill(); }
    gsap.killTweensOf('#root, .fighter, .score, .round, .who, .map');
    paint();
    step = 1;
    gsap.set('#maps', { autoAlpha: 0 });
    gsap.set('.score', { y: 0, scale: 1 });
    show = gsap.timeline();
    show.set('#root', { autoAlpha: 1 })
      .fromTo('#arena', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, 0)
      .fromTo('#fighterA', { x: -900, y: 0, rotation: -10 }, { x: 0, rotation: 0, duration: 0.6, ease: 'back.out(1.3)' }, 0.2)
      .fromTo('#fighterB', { x: 900, y: 0, rotation: 10 }, { x: 0, rotation: 0, duration: 0.6, ease: 'back.out(1.3)' }, 0.2)
      .fromTo('.who.a', { x: -900 }, { x: 0, duration: 0.5, ease: 'back.out(1.2)' }, 0.5)
      .fromTo('.who.b', { x: 900 }, { x: 0, duration: 0.5, ease: 'back.out(1.2)' }, 0.5)
      .fromTo('.round', { y: -300, xPercent: -50, x: 0 }, { y: 0, duration: 0.5, ease: 'back.out(1.4)' }, 0.65)
      .fromTo('.score', { scale: 3, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.4, ease: 'power3.in' }, 0.75);
    alive();
  };
  window.next = function () {
    if (step !== 1 || !lines('f8').length) { return; }
    step = 2;
    if (show) { show.progress(1); }
    show = gsap.timeline();
    show.to('.score', { y: -302, scale: 0.46, duration: 0.45, ease: 'back.inOut(1.2)' }, 0)
      .to('#fighterA', { x: -90, duration: 0.45, ease: 'power3.inOut' }, 0)
      .to('#fighterB', { x: 90, duration: 0.45, ease: 'power3.inOut' }, 0)
      .set('#maps', { autoAlpha: 1 }, 0.3)
      .fromTo('.map', { scale: 0, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.42, ease: 'back.out(1.7)', stagger: 0.08 }, 0.35);
  };
  window.stop = function () {
    if (show) { show.progress(1); show.kill(); }
    step = 0;
    show = gsap.timeline();
    show.to('#fighterA, .who.a', { x: -1000, duration: 0.45, ease: 'back.in(1.2)' }, 0)
      .to('#fighterB, .who.b', { x: 1000, duration: 0.45, ease: 'back.in(1.2)' }, 0)
      .to('.round', { y: -300, duration: 0.3, ease: 'power2.in' }, 0)
      .to('.score, #maps', { autoAlpha: 0, duration: 0.2 }, 0)
      .to('#root', { autoAlpha: 0, duration: 0.25 }, 0.4);
  };
  whenPageReady(paint);
  whenFontsReady(function () { whenPageReady(paint); });
})();

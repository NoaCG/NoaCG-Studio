  // Reading the fields, shared by both cup sets. ES5 for CasparCG.
  function trim(s) { return String(s === undefined || s === null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function esc(s) { return trim(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function el(id) { return document.getElementById(id); }
  function val(id) { var e = el(id); return e ? trim(e.textContent) : ''; }
  function raceKey(s) {
    var c = trim(s).toLowerCase().charAt(0);
    return c === 't' ? 'terran' : c === 'z' ? 'zerg' : c === 'p' ? 'protoss' : c === 'r' ? 'random' : 'none';
  }
  // The organiser's own logo for a race, when one is given. LOGOS is the first logo field, or -1.
  function logoOf(key) {
    var at = { terran: 0, zerg: 1, protoss: 2 }[key];
    return LOGOS < 0 || at === undefined ? '' : val('f' + (LOGOS + at));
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
  // Every face is fetched up front: the accented letters are in files of their own, and a name that
  // brings one later would be measured before its file is here.
  function whenFontsReady(run) {
    if (!document.fonts || !document.fonts.ready) { return; }
    document.fonts.forEach(function (face) { face.load().then(null, function () {}); });
    document.fonts.ready.then(run);
  }
  function whenPageReady(run) {
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', run); } else { run(); }
  }

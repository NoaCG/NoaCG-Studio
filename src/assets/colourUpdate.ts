// AN UPDATE THAT ONLY CHANGES A COLOR MUST NOT INTERRUPT WHAT RUNS (docs/work-specs/cue-colors/spec.md,
// phase 1, R11 to R14). A new color reaches an imported drawing as a variable on its root, and the browser
// paints it. Its own update() would also fit every text again and may start a clock over, for values that
// are already there. So the page that applies the command asks here whether update() has anything to do.
//
// It answers yes, as always, unless it is sure: the graphic is up, and every value sent is the one update()
// was last given. What an event wrote is not known until an update() gives it again, since an event writes the
// text alone and update() is what fits it. Only a drawing whose colors are named (blocks/paints.ts) carries it.
//
// As text, for preview/composeDocument.ts and control/localReceiver.ts. ES5 and no backtick or "${": it goes
// inline into pages for old playout browsers.
export const COLOUR_UPDATE_JS = `var colourUpdate = (function () {
  var told = {};       // what update() was last given, field by field; null once it was given what can't be read
  var played = false;
  var refitOwed = false;
  var passedOver = null;
  var has = Object.prototype.hasOwnProperty;
  function read(data) {
    var values = data;
    try { if (typeof data === 'string') values = JSON.parse(data); } catch (e) { return null; }
    return values && typeof values === 'object' && !Array.isArray(values) ? values : null;
  }
  function wrap(name, make) {
    var own = window[name];
    if (typeof own === 'function') window[name] = make(own);
  }
  wrap('update', function (own) {
    return function (data) {
      var values = read(data);
      if (!values) told = null;
      for (var k in values) if (told && has.call(values, k)) told[k] = JSON.stringify(values[k]);
      refitOwed = false;
      passedOver = null;
      var done = false;
      try { var out = own.apply(this, arguments); done = true; return out; } finally { if (!done && told) told = {}; }
    };
  });
  wrap('noacgApplyPayload', function (own) {
    return function (payload) {
      for (var k in payload) if (told && has.call(payload, k)) delete told[k];
      passedOver = null; // older than what the event writes
      return own.apply(this, arguments);
    };
  });
  wrap('noacgSnap', function (own) {
    return function (assignments) {
      if (told) told = {};
      passedOver = null;
      try { return own.apply(this, arguments); } finally { played = !!assignments; }
    };
  });
  wrap('play', function (own) {
    return function () {
      // A Take right behind such an Update starts from update(), as every Take does.
      if (passedOver !== null) window.update(passedOver);
      try { return own.apply(this, arguments); } finally { played = true; }
    };
  });
  wrap('stop', function (own) {
    return function () {
      played = false;
      return own.apply(this, arguments);
    };
  });
  function up() {
    if (!played) return false;
    if (typeof noacgMachine === 'undefined' || !noacgMachine || typeof noacgCurrent === 'undefined') return true;
    var main = noacgMachine.groups[0];
    return !main || noacgCurrent[main.id] !== main.initial;
  }
  return {
    // The style this Update came with moves text: only update() fits it.
    owe: function () { refitOwed = true; },
    // Whether update() has nothing to do for these values.
    nothingNew: function (data) {
      var values = read(data);
      if (!values || !told || refitOwed || !up()) return false;
      for (var k in values) if (has.call(values, k) && told[k] !== JSON.stringify(values[k])) return false;
      passedOver = data;
      return true;
    }
  };
})();`;

// CASPARCG'S XML DATA, for every package a CasparCG server can load: the single-file target
// (targets/casparcg.ts) and the folder packages (targets/spxStarter.ts), whose FIELDS.md and
// GETTING-ON-AIR.md give the XML form. The folder packages carried no reader until #4305, so the
// server answered "202 CG OK" and the graphic went on air with its default text.
//
// It is always its own script tag after the template's JS, never part of it: the import door strips
// it by its id, so a graphic that is exported again carries it once (#901).

import type { SpxTemplate } from '../model/types';

export const CASPAR_DATA_SCRIPT_ID = 'noacg-caspar-data';

// Wraps the template's own update() so CasparCG XML payloads work too. Teachable ES5,
// same voice as the generated template code.
export const CASPAR_DATA_SHIM = `// ── CasparCG data shim ────────────────────────────────────────────────────
// CasparCG clients send template data either as JSON ({"f0":"…"}) or as XML:
//   <templateData><componentData id="f0"><data id="text" value="…"/></componentData>…
// This wrapper converts the XML form into the JSON form the template understands.
// A \\n typed in the client arrives as a real line break in either form. XML reads one inside
// quotes as a space and JSON refuses it, so it is written the way each of them keeps it.
(function () {
  var jsonUpdate = window.update;
  if (typeof jsonUpdate !== 'function') return;
  window.update = function (raw) {
    if (typeof raw === 'string' && raw.replace(/^\\s+/, '').charAt(0) === '<') {
      var fields = {};
      var kept = raw.replace(/"[^"<]*"|'[^'<]*'/g, function (quoted) {
        return quoted.replace(/\\r\\n|\\r|\\n/g, '&#10;');
      });
      var doc = new DOMParser().parseFromString(kept, 'text/xml');
      var components = doc.getElementsByTagName('componentData');
      for (var i = 0; i < components.length; i++) {
        var id = components[i].getAttribute('id');
        var data = components[i].getElementsByTagName('data')[0];
        if (id && data) fields[id] = data.getAttribute('value') || '';
      }
      jsonUpdate(JSON.stringify(fields));
    } else {
      if (typeof raw === 'string') {
        try {
          JSON.parse(raw);
        } catch (error) {
          var mended = raw.replace(/"[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"/g, function (quoted) {
            return quoted.replace(/\\r\\n|\\r|\\n/g, '\\\\n');
          });
          try {
            JSON.parse(mended);
            raw = mended;
          } catch (still) {} // not JSON at all: the template's own update() decides
        }
      }
      jsonUpdate(raw);
    }
  };
})();`;

/** The script tag a folder package appends to the end of the template's body. None for an imported
 *  template that says it reads XML itself: turned into JSON, the data would never reach it. */
export const casparDataScript = (template: Pick<SpxTemplate, 'settings'>): string =>
  template.settings.dataformat === 'xml' ? '' : `<script id="${CASPAR_DATA_SCRIPT_ID}">\n${CASPAR_DATA_SHIM}\n</script>`;

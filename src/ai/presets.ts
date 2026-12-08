// Deterministic starting points used by the stub AI provider's generate().
// A "blank" SPX-valid template (clean runtime + empty definition) that blocks build upon.

import { replaceDefinitionInHtml } from '../model/spxDefinition';
import { setFieldValueJs } from '../model/graphicSourceContract';
import { DEFAULT_SETTINGS, type SpxField, type SpxSettings, type SpxTemplate } from '../model/types';
import { DEFAULT_GRAPHICS_FORMAT, DEFAULT_GRAPHICS_RESOLUTION } from '../model/projectFormat';

const BLANK_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>SPX graphic</title>

  <!-- GSAP animation library (bundled locally). -->
  <script src="js/gsap.min.js"></script>

  <!-- Template styles and logic. -->
  <link rel="stylesheet" href="css/template.css" />
  <script src="js/template.js"></script>

  <!-- SPX template definition (data fields shown to the operator). -->
  <script id="spx-template-definition" type="text/javascript">
  window.SPXGCTemplateDefinition = {
      "description": "SPX graphic",
      "playserver": "OVERLAY",
      "playchannel": "1",
      "playlayer": "1",
      "webplayout": "1",
      "out": "manual",
      "steps": "0",
      "dataformat": "json",
      "uicolor": "7",
      "DataFields": []
  };
  </script>
</head>
<body>

  <!-- Add graphic elements here. Each field "fN" maps to one element id="fN". -->
</body>
</html>
`;

const BLANK_CSS = `/* Reset and a transparent stage (broadcast graphics render over video). */
* { margin: 0; padding: 0; box-sizing: border-box; }

html, body {
  width: 1920px;
  height: 1080px;
  overflow: hidden;
  background: transparent;
  font-family: "Open Sans", Arial, sans-serif;
}
`;

const BLANK_JS = `// SPX calls these functions to control the graphic.

${setFieldValueJs}

// update(data): SPX sends field values as a JSON string, e.g. {"f0":"Hello"}.
// Each value is written into the element whose id matches the field name (f0 -> id="f0").
function update(data) {
  var fields = (typeof data === 'string') ? JSON.parse(data) : data;
  for (var key in fields) {
    var el = document.getElementById(key);
    if (el) setFieldValue(el, fields[key]);
  }
}

// play(): reveal/animate the graphic in.
function play() {
  gsap.fromTo('body', { opacity: 0 }, { opacity: 1, duration: 0.4 });
}

// stop(): animate the graphic out.
function stop() {
  gsap.to('body', { opacity: 0, duration: 0.4 });
}

// next(): used by multi-step templates.
function next() {}
`;

export function blankTemplate(name = 'SPX graphic', description = 'SPX graphic'): SpxTemplate {
  const settings: SpxSettings = { ...DEFAULT_SETTINGS, description };
  const fields: SpxField[] = [];
  const html = replaceDefinitionInHtml(BLANK_HTML, settings, fields);
  return {
    name,
    type: 'blank',
    resolution: DEFAULT_GRAPHICS_RESOLUTION,
    fps: DEFAULT_GRAPHICS_FORMAT.fps,
    html,
    css: BLANK_CSS,
    js: BLANK_JS,
    fields,
    settings,
    assets: [],
    layers: [],
  };
}

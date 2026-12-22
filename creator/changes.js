import { addTour } from './tour';
import { createGraphic, types } from './runtime';
import { setMotion, describeMotion } from './motion';
import {
  readRootVars,
  controlOf,
  writeRootVar,
  readRootSelector,
  readPlacement,
  writePlacement,
} from '../cli/src/preview/tune';
import {
  FONTS,
  fontStack,
  ensureFontFace,
  fontByStack,
  ensureNumericFontFace,
  numericFontStack,
} from '../src/model/fonts';
import { nameTemplate } from '../src/templates/types/recipeTemplate';
import { withPlayoutLayer } from '../src/export/targets/spxStarter';
import { scaffold } from '../src/bridge/bridgeApi';
import { replaceDefinitionInHtml } from '../src/model/spxDefinition';
import { fieldValue } from '../src/control/sheetSource';
import { bindable } from './data';
import { actionLabels, relabelActions } from './actionLabels';
import { checkedBoard, stageBoard, validateGraphic } from './delivery';
export const catalog = types();
export const looks = ['Minimal', 'Clean', 'Balanced', 'Bold', 'Super Hot'];
export const motions = ['Static', 'Essential', 'Alive', 'Cinematic'];
export { FONTS, describeMotion };
export const uuid = () => crypto.randomUUID();
export function newProject(title) {
  return {
    id: uuid(),
    title: title.trim(),
    rev: 0,
    graphics: [],
    tables: [],
    messages: [],
  };
}
const findType = (id) => catalog.find((t) => t.id === id);
const str = (value, max = 200) =>
  String(value ?? '')
    .trim()
    .slice(0, max);
const colors = /^#[0-9a-f]{6}$/i;
const selectorFor = (t, seed) => {
  if (!/^[.#][a-zA-Z_][\w-]{0,80}$/.test(seed)) return false;
  return !!new DOMParser().parseFromString(t.html, 'text/html').querySelector(seed);
};
const properties = new Set(
  'background background-color border border-color border-radius border-width box-shadow color font-size font-weight font-style letter-spacing line-height padding margin opacity text-shadow text-transform text-align text-decoration scale translate rotate width height max-width min-width'.split(
    ' ',
  ),
);
function style(t, selector, props, selection) {
  if (
    !(selection && selector === selection.selector && /^[\w#.:>() -]{1,512}$/.test(selector)) &&
    !selectorFor(t, selector)
  )
    throw Error('Choose an existing graphic element for the style change.');
  let entries = [];
  for (const [key, value] of Object.entries(props)) {
    const prop = key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()),
      val = String(value);
    if (
      !properties.has(prop) ||
      !/^[-\w .,()%#]+$/.test(val) ||
      val.length > 200 ||
      /(?:url|expression|element|image|attr|paint)\s*\(/i.test(val) ||
      !CSS.supports(prop, val)
    )
      throw Error('Unsupported style change: ' + prop + '. Choose a color, size or position.');
    if (prop === 'opacity') {
      // GSAP owns opacity, including transparent pre-roll and exit frames. Multiply
      // its output with an independent, non-important filter instead of replacing it.
      if (!/^(?:\d*\.)?\d+%?$/.test(val) || parseFloat(val) > (val.endsWith('%') ? 100 : 1))
        throw Error('Choose an opacity between 0 and 100%.');
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(t.css);
      const nodes = new DOMParser().parseFromString(t.html, 'text/html').querySelectorAll(selector);
      const conflict = (filter) => filter && filter !== 'none' && !/^opacity\([.0-9%]+\)$/.test(filter);
      for (const node of nodes) {
        if (
          conflict(node.style.filter) ||
          [...sheet.cssRules].some(
            (rule) => rule.selectorText && conflict(rule.style.filter) && node.matches(rule.selectorText),
          )
        )
          throw Error('This element already uses a filter. Select an inner element instead.');
      }
      entries.push('filter: opacity(' + val + ');');
    } else entries.push(prop + ': ' + val + ' !important;');
  }
  if (entries.length) t.css += '\n' + selector + ' { ' + entries.join(' ') + ' }\n';
}
export function adjustable(t) {
  const vars = readRootVars(t.css);
  const font = fontByStack(vars.find((v) => v.name === 'font-heading')?.value || '')?.id;
  const controls = vars
    .map((v) => ({ ...v, ...controlOf(v) }))
    .filter((v) => v.kind === 'color' || v.kind === 'number');
  const pos = readPlacement(t.css, readRootSelector(t.js) || '__none__', t.resolution);
  return { font, controls, pos };
}
export function normalize(project) {
  return {
    ...project,
    graphics: project.graphics.map((g) => {
      const t = g.template;
      if (Number(t.settings.webplayout) !== g.layer || Number(t.settings.playlayer) !== g.layer)
        return { ...g, template: withPlayoutLayer(t, g.layer) };
      const html = replaceDefinitionInHtml(t.html, t.settings, t.fields);
      return html === t.html ? g : { ...g, template: { ...t, html } };
    }),
  };
}
export function mapped(p, id, field) {
  return (p.tables || []).some((t) => t.links.some((l) => l.graphicId === id && l.field === field));
}
function putField(t, key, value) {
  const f = t.fields.find((f) => f.field === key);
  if (!f) throw Error('Unknown field ' + key + '. Select the value on the graphic and try again.');
  if (['image', 'filelist', 'function', 'button'].includes(f.ftype))
    throw Error('Add images via Upload files.');
  if (!['string', 'number'].includes(typeof value) || String(value).length > 6000)
    throw Error('Invalid value for ' + f.title + '.');
  const descriptor = bindable({ template: t }).find((d) => d.key === key);
  if (!descriptor) throw Error('This field is not editable in Creator.');
  const normalized = fieldValue(descriptor, String(value));
  if (normalized === null)
    throw Error(
      'Invalid value for ' +
        f.title +
        '. Use ' +
        (descriptor.options?.map((o) => o.value).join(', ') || 'a ' + descriptor.kind + ' value') +
        '.',
    );
  f.value = normalized;
}
function tint(t, name, value) {
  const change = writeRootVar(t.css, name, value);
  if (!change) throw Error('This design does not have an editable ' + name + ' setting.');
  t.css = change.css;
}
function typography(t, id) {
  const face = FONTS.find((f) => f.id === id || f.family.toLowerCase() === String(id).toLowerCase());
  if (!face) throw Error('Choose a typeface from the local library.');
  const vars = readRootVars(t.css);
  const head = vars.find((x) => x.name === 'font-heading');
  if (!head) throw Error('This graphic has no heading type control.');
  t.css = t.css.slice(0, head.start) + fontStack(face) + t.css.slice(head.end);
  const numeric = readRootVars(t.css).find((v) => v.name === 'font-numeric');
  if (numeric) t.css = t.css.slice(0, numeric.start) + numericFontStack(face) + t.css.slice(numeric.end);
  t.css = ensureFontFace(t.css, face);
  if (numeric) t.css = ensureNumericFontFace(t.css, face);
}
function nameFor(p, s, id) {
  let base = str(s, 68) || 'Untitled',
    name = base,
    n = 1;
  while (p.graphics.some((g) => g.id !== id && g.template.name.toLowerCase() === name.toLowerCase()))
    name = base + ' ' + ++n;
  return name;
}
// Anchors are relative to the animated artwork. Size the mark against the
// output resolution, since straps can be just a few percent of its height.
const locations = {
  above: 'bottom:calc(100% + 1vh);left:0;object-position:left bottom',
  below: 'top:calc(100% + 1vh);left:0;object-position:left top',
  right: 'left:calc(100% + 1vh);top:50%;transform:translateY(-50%);object-position:left center',
  left: 'right:calc(100% + 1vh);top:50%;transform:translateY(-50%);object-position:right center',
  corner: 'top:4vh;right:4vw;object-position:right top',
};
function placeLogo(g, c, exact) {
  const t = g.template;
  const doc = new DOMParser().parseFromString(t.html, 'text/html');
  const previous = doc.getElementById('creator-mark');
  const root = readRootSelector(t.js);
  const el = root && doc.querySelector(root);
  if (!el) throw Error('Choose a graphic with a supported root for this logo.');
  let mark = t.assets.find((a) => a.path === previous?.getAttribute('src'));
  t.assets = t.assets.filter((a) => !/^images\/creator-logo\.(png|webp|jpg)$/.test(a.path));
  previous?.remove();
  // Studio clears inline styles before replay. Keep the mark's geometry in
  // its own rule so it works after a cut, fade, wipe or retake.
  t.css = t.css.replace(/\n#creator-mark\[data-placement\]\{[^{}]*\}/g, '');
  if (c.logoPlacement === 'remove') {
    delete g.logoPlacement;
  } else {
    if (c.logo === true && exact) mark = { path: 'images/creator-logo.' + exact.ext, data: exact.url };
    if (!mark) throw Error('Upload an image to place a logo.');
    const placement =
      c.logoPlacement ||
      g.logoPlacement ||
      (g.kind === 'scoreboard'
        ? 'right'
        : ['holding-screen', 'title-card', 'winner-card'].includes(g.kind)
          ? 'corner'
          : 'above');
    if (!Object.hasOwn(locations, placement)) throw Error('Choose a logo position in Adjust.');
    const img = doc.createElement('img');
    img.id = 'creator-mark';
    img.alt = '';
    img.src = mark.path;
    img.dataset.placement = placement;
    t.css +=
      '\n#creator-mark[data-placement]{position:absolute;width:18vh;height:9vh;object-fit:contain;pointer-events:none;' +
      locations[placement] +
      '}';
    el.append(img);
    g.logoPlacement = placement;
    t.assets.push(mark);
  }
  t.html = '<!doctype html>\n' + doc.documentElement.outerHTML;
}
export async function makeDraft(project, changes, { selection, brand, exact, board } = {}) {
  const next = { ...project, graphics: [...project.graphics] },
    affected = [],
    warnings = [];
  for (const c of changes) {
    if (c.create === 'disc-golf') {
      const full = await addTour(next);
      affected.push(...full.graphics.slice(next.graphics.length).map((g) => g.id));
      Object.assign(next, full);
      continue;
    }
    let g;
    if (c.create) {
      const kind = findType(c.create),
        name = nameFor(next, c.name || kind?.label || 'Custom graphic');
      let template;
      if (kind) {
        let values = {};
        for (const [key, val] of Object.entries(c.values || {})) {
          const spec =
            kind.fields.find((f) => f.key === key) ||
            kind.fields.find((f) => f.label.toLowerCase() === key.toLowerCase()) ||
            (/^f\d+$/.test(key) && kind.fields[Number(key.slice(1))]);
          if (
            !spec ||
            !['string', 'number'].includes(typeof val) ||
            String(val).length > 6000 ||
            spec.kind === 'image'
          )
            throw Error('Check the ' + key + ' field in your brief.');
          values[spec.key] = String(val);
        }
        const design = c.design || kind.designs[0].id;
        if (!kind.designs.some((d) => d.id === design))
          throw Error('That design is unavailable. Use a catalog design.');
        template = await createGraphic(kind.id, name, { values, design });
        // Some Studio design variants transform values. Validate the supplied values
        // using the compiled fields without replacing a design's own initialization.
        const fields = bindable({ template });
        for (const [key, value] of Object.entries(values)) {
          const spec = kind.fields.find((f) => f.key === key);
          const d =
            fields.find((f) => f.label === spec.label) ||
            fields.find((f) => f.key === 'f' + kind.fields.indexOf(spec));
          if (d && fieldValue(d, value) === null)
            throw Error('Invalid value for ' + d.label + '. Check its ' + d.kind + ' setting.');
        }
      } else if (
        c.create === 'custom' &&
        Array.isArray(c.fields) &&
        c.fields.length > 0 &&
        c.fields.length <= 32
      ) {
        const fields = c.fields.map((f) => ({
          label: str(f.label, 50) || 'Text',
          value: str(f.value, 800),
          kind: 'text',
        }));
        template = (await scaffold({ fields, name })).template;
      } else throw Error('This graphic type is unavailable. Try a catalog type or a custom text panel.');
      let layer = 1;
      while (layer < 100 && next.graphics.some((x) => x.layer === layer)) layer++;
      g = {
        id: uuid(),
        kind: c.create,
        template,
        layer,
        segment: '',
        pinned: false,
      };
    } else {
      const existing = next.graphics.find((g) => g.id === c.id);
      if (!existing) throw Error("This graphic isn't in the project anymore.");
      g = structuredClone(existing);
      if (c.name) g.template = nameTemplate(g.template, nameFor(next, c.name, g.id));
      for (const [key, val] of Object.entries(c.values || {})) {
        const field = findType(g.kind)?.fields.findIndex((f) => f.key === key);
        const actualKey = field >= 0 ? 'f' + field : key;
        if (mapped(project, g.id, actualKey))
          throw Error('This value comes from a table. Change it in Connect data.');
        putField(g.template, actualKey, val);
      }
    }
    const t = g.template;
    if (c.css !== undefined) {
      if (g.kind !== 'custom') throw Error('Use custom layout CSS only with custom graphics.');
      const name = t.name;
      if (
        typeof c.css !== 'string' ||
        c.css.length > 20000 ||
        /[<>@\\]|\/\*|url\s*\(|image(?:-set)?\s*\(|(?:src|paint|element|expression)\s*\(/i.test(c.css)
      )
        throw Error('Use plain local CSS without external resources on ' + name + '.');
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(c.css);
      if (!sheet.cssRules.length) throw Error('No usable styles for ' + name + '.');
      if (!c.create) t.css += '\n' + c.css;
      else
        t.css +=
          '\n.graphic-box{display:block;max-width:none;padding:0;background:transparent;border-radius:0}.graphic-stack{display:block}.graphic-mask>span{font:inherit;color:inherit;line-height:inherit}\n' +
          c.css;
    }
    if (c.layer !== undefined) {
      if (!Number.isInteger(c.layer) || c.layer < 1 || c.layer > 100)
        throw Error('Choose an output layer between 1 and 100.');
      g.layer = c.layer;
    }
    if (c.pinned !== undefined) g.pinned = c.pinned === true;
    if (c.segment !== undefined) g.segment = str(c.segment, 60);
    const accent = c.accent || (c.create && brand?.accent);
    if (accent) {
      if (!colors.test(accent)) throw Error('Choose a six-digit hex color.');
      tint(t, 'accent', accent);
    }
    const font = c.font || (c.create && brand?.font);
    if (font) typography(t, font);
    for (const [name, value] of Object.entries(c.variables || {})) tint(t, name, String(value));
    for (const [axis, value] of Object.entries(c.position || {})) {
      const placement = writePlacement(
        t.css,
        readRootSelector(t.js) || '__none__',
        t.resolution,
        axis,
        Number(value),
      );
      if (!placement) throw Error('This graphic has fixed placement.');
      t.css = placement.css;
    }
    if (c.selectedStyle) {
      if (!selection || selection.graphicId !== g.id) throw Error('Reselect a detail on the canvas first.');
      style(t, selection.selector, c.selectedStyle, selection);
    }
    for (const rule of c.styles || []) style(t, rule.selector, rule.declarations);
    if (c.logo === true || c.logoPlacement) placeLogo(g, c, exact);
    const m = c.motion;
    if (m) {
      if (!motions.includes(m)) throw Error('Unknown motion setting.');
      g.template = setMotion(t, m);
      g.motion = m;
    }
    if (c.actionLabels) {
      g.template = relabelActions(g.template, c.actionLabels);
      warnings.push('Edited button labels are fixed text. Their original actions are unchanged.');
    }
    next.graphics = c.create ? [...next.graphics, g] : next.graphics.map((x) => (x.id === g.id ? g : x));
    affected.push(g.id);
  }
  if (board !== undefined) {
    Object.assign(next, stageBoard(next, board, true));
    if (next.board.map) {
      const ctx = document.createElement('canvas').getContext('2d');
      const areas = next.board.map.regions.map((r) => ({
        r,
        path: new Path2D(r.path),
      }));
      for (const { r, path } of areas) {
        if (
          !ctx ||
          ![
            [0, 0],
            [0.01, 0],
            [-0.01, 0],
            [0, 0.01],
            [0, -0.01],
          ].every(([dx, dy]) => ctx.isPointInPath(path, r.x + dx, r.y + dy))
        )
          throw Error(
            'Map label ' + r.short + ' needs a clickable region around it. Ask the agent to revise the map.',
          );
        const overlap = areas.find((other) => other.r !== r && ctx.isPointInPath(other.path, r.x, r.y));
        if (overlap)
          throw Error(
            'Map region ' +
              overlap.r.short +
              ' overlaps label ' +
              r.short +
              '. Separate the clickable regions.',
          );
      }
    }
    for (const g of next.graphics)
      if (next.board.controls.some((c) => c.graphic === g.template.name) && !affected.includes(g.id))
        affected.push(g.id);
  } else if (next.board) checkedBoard(next);
  const fixed = normalize(next);
  for (const g of fixed.graphics.filter((g) => affected.includes(g.id))) {
    const result = await validateGraphic(g.template);
    if (result.errors.length) throw Error(g.template.name + ': ' + result.errors.join(' ').slice(0, 480));
    warnings.push(...result.warnings);
  }
  if (
    JSON.stringify(fixed.graphics) === JSON.stringify(project.graphics) &&
    JSON.stringify(fixed.board) === JSON.stringify(project.board)
  )
    throw Error('That matches the current draft. No changes were made.');
  return { project: fixed, affected, warnings: [...new Set(warnings)] };
}
export function contextFor(
  project,
  selected,
  selection,
  { mode, motion, look, attachment, brand, designBoard },
) {
  const options = catalog.map((t) => [
    t.id,
    t.fields.map((f) => f.key).join(','),
    t.designs
      .slice(0, 3)
      .map((x) => x.id)
      .join(','),
  ]);
  const graphics = project.graphics.map((g) => {
    const brief = {
      id: g.id,
      type: g.kind,
      name: g.template.name,
      layer: g.layer,
      pinned: g.pinned,
      segment: g.segment,
      actionLabels: actionLabels(g.template),
      logoPlacement: g.logoPlacement,
    };
    if (selected.length && !selected.includes(g.id)) return brief;
    const doc = new DOMParser().parseFromString(g.template.html, 'text/html');
    const fields = bindable(g).map((f) => [
      f.key,
      f.label,
      str(f.defaultValue, 150),
      mapped(project, g.id, f.key) ? 'bound' : f.kind,
      f.options?.map((o) => o.value),
      doc.getElementById(f.key)?.className,
    ]);
    const selectors = [
      ...new Set(
        Array.from(doc.body.querySelectorAll('[class]')).flatMap((el) =>
          Array.from(el.classList, (c) => '.' + c),
        ),
      ),
    ].slice(0, 40);
    return {
      ...brief,
      ...(designBoard && g.kind === 'custom' && { layout: g.template.css.slice(-4500) }),
      fields,
      motion: describeMotion(g.template),
      selectors,
      tune: adjustable(g.template)
        .controls.map((v) => [v.name, v.value])
        .slice(0, 12),
    };
  });
  return {
    title: project.title,
    mode,
    look,
    motion,
    brand,
    attachment,
    selected,
    selection,
    graphics,
    catalog_type_fieldKeys_designs: options,
    fonts: FONTS.map((f) => f.id),
    recent: project.messages.slice(-6).map((x) => [x.role, x.text.slice(0, 400)]),
  };
}

// Base artwork edits share the existing source writers. Motion retains transform ownership.
import type { SpxTemplate } from '../model/types';
import { getTemplateParts, detectPrefix } from '../model/structure';
import { SVG_GROUP_PIVOT_ATTRIBUTE, SVG_GROUP_PIVOT_SELECTOR, SVG_GROUP_TRACK_CSS, SVG_GROUP_TRACK_DEFAULTS, SVG_GROUP_TRANSFORM, svgGroupOrigin } from '../model/svgGroupTransform';
import { parseTransform } from '../assets/svgGeometry';
import { locateAnimData, losslessAnimData, parseAnimData, type AnimLayerTracks, type AnimStep } from './animData';
import { canWriteAnchorData, hasSvgGroupRuntime, ORDINARY_ANCHOR_CHANNELS, writeAnimData } from '../templates/shared/animRuntime';
import { allTimelines } from './animMachine';
import { addCatalogLine, appendCss, cssDeclarations, cssVariableReads, findRuleBody, inspectCss, setCssDeclaration, type CssStyleSource } from './edit';
import { addPlacedLine, placedLines, placeLine, placementCss, setLineFit } from './designLayout';
import { artworkNode, artworkRange } from './artworkEdits';
import { ANIMATION_MARK_CLOSE, ANIMATION_MARK_OPEN } from '../templates/lowerThirds/animPresets';

export interface BaseValues {
  selector: string; target: string; mode: 'placed' | 'svg' | 'flow' | 'absolute';
  x: number; y: number; originX: number; originY: number; scaled: boolean;
  scaleX: number; scaleY: number; rotation: number;
  /** Independent placement avoids layout rounding inside transformed groups. */
  offsetPosition?: boolean;
  /** An authored group's stable source frame, in parent-local coordinates. */
  groupFrame?: { x: number; y: number; width: number; height: number };
  scaleReason: string | null;
  /** Why an anisotropic base resize cannot preserve the layer's own axes. */
  axisResizeReason: string | null;
  /** Why a base rotation would compete with motion on the base target, or null. */
  rotationReason: string | null;
  /** The declared anchor (R1.2b.1), in layer pixels from the top-left of the base target's box, or null
   *  where the CSS default (or a source declaration the editor does not own) places the pivot. */
  anchor: { x: number; y: number } | null;
  /** Why no anchor can be written exactly here, or null. */
  anchorReason: string | null;
  /** The imported SVG member's origin belongs to CSS rather than GSAP. */
  cssSvgAnchor?: boolean;
  /** A marked SVG group, with true for an intact generated transform owner. */
  svgGroupPivot?: boolean;
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const precise = (n: number) => Math.round(n * 1000) / 1000;
// Parent scaling can turn tiny local offsets into whole composition pixels.
const transformPrecision = (n: number) => Math.round(n * 1e9) / 1e9;
function declaration(css: string, selector: string, property: string): string | null {
  return cssDeclarations(findRuleBody(css, selector)?.body ?? '').find(({ name }) => name === property)?.value ?? null;
}
function number(css: string, selector: string, property: string, fallback = 0) {
  return parseFloat(declaration(css, selector, property) ?? '') || fallback;
}
function length(raw: string | null) {
  if (!raw) return null;
  if (raw === '0') return { value: 0, scaled: false };
  const match = raw.match(/^(?:calc\(\s*)?(-?[\d.]+)px(?:\s*\*\s*var\(--scale\)\s*\))?$/);
  return match ? { value: Number(match[1]), scaled: raw.includes('--scale') } : null;
}

/** Inspect matching authored rules without ever serializing CSSOM back into source.
 * Refuse competing constraints even in conditional rules: changing the viewport must
 * not silently change which placement or independent transform the editor owns. Each rule
 * says whether it sits inside a grouping rule (`@media`, `@supports`). */
function matchingRules(rules: CssStyleSource[], node: Element, potential: boolean | 'pivot' = false) {
  const matches = (selector: string) => {
    try {
      if (node.matches(selector)) return true;
      if (!potential) return false;
      if (potential === 'pivot') {
        const state = /::[\w-]+(?:\([^)]*\))?|:(?!(?:root|scope|is|where|not|has|(?:first|last|only|nth|nth-last)-(?:child|of-type))\b)[\w-]+(?:\([^)]*\))?/g;
        const host = selector.replace(state, '');
        if (host !== selector) return /:(?:is|where|not|has)\(/.test(selector) || node.matches(host || '*');
      }
      const withoutState = selector.replace(/:(?:hover|active|focus-visible|focus-within|focus|checked|target)\b/g, '');
      return withoutState !== selector && node.matches(withoutState || '*');
    } catch (cause) {
      if (!potential) throw cause;
      return true;
    }
  };
  return rules.filter(rule => rule.selectors.some(matches));
}
/** The rule, other than the target's own (the first top-level rule with exactly its selector, which
 *  `setCssDeclaration` writes), that sets `transform-origin`; or any rule whose `transform-box` measures
 *  an HTML element's origin from a box other than its border box. */
function originOwner(rules: CssStyleSource[], target: string, ownFillBox = false): string | null {
  const own = rules.find(rule => !rule.nested && rule.selectorText === target);
  return rules.find(rule => {
    const box = rule.style.getPropertyValue('transform-box');
    if (ownFillBox && rule === own && box === 'fill-box') return false;
    return box && !['border-box', 'view-box', 'stroke-box'].includes(box) || rule !== own && rule.style.getPropertyValue('transform-origin');
  })?.selectorText ?? null;
}

const anchorVariables = ['--base-anchor-x', '--base-anchor-y'];
function cssAnchorOrigin(scaled: boolean) {
  return anchorVariables.map(property => scaled ? `calc(var(${property}) * var(--scale, 1))` : `var(${property})`).join(' ');
}
const isPixelLength = (value: string) => /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?px$/i.test(value) && Number.isFinite(parseFloat(value));
const isFiniteNumber = (value: string) => /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value));
const compactCssValue = (value: string) => value.replace(/\/\*[\s\S]*?\*\/|\s+/g, '');
function cssMovesPivot(style: CSSStyleDeclaration, properties: string[]) {
  return style.getPropertyValue('all') || style.animationName && style.animationName !== 'none'
    || style.transitionDuration.split(',').some(value => parseFloat(value) > 0)
      && (style.transitionProperty || 'all').split(',').some(value => properties.includes(value.trim()));
}

/** The additional inherited values introduced by a canonical group, compared with a legacy group. */
const groupInheritedProperties = new Set(['--base-x', '--base-y', '--base-rotation', '--base-scale-x', '--base-scale-y', ...Object.values(SVG_GROUP_TRACK_CSS)]);
const keyedAnchorProperties = new Set(anchorVariables);
function ownedVariableRead(group: Element, sheets: ReturnType<typeof inspectCss>[], pivot?: { own: CssStyleSource | undefined; steps: AnimStep[] }): string | undefined {
  const rules = sheets.flatMap(sheet => sheet.rules);
  const keyframes = sheets.flatMap(sheet => sheet.keyframes);
  const properties = pivot ? keyedAnchorProperties : groupInheritedProperties;
  const reads = (source: string) => cssVariableReads(source).filter(name => properties.has(name));
  const cached = new Map<Element, { style: CSSStyleDeclaration; own: boolean; rule?: CssStyleSource }[]>();
  const stylesFor = (node: Element) => {
    let styles = cached.get(node);
    if (!styles) {
      styles = matchingRules(rules, node, pivot ? 'pivot' : true).map(rule => ({ style: rule.style, own: !rule.nested && rule.selectorText === '#' + node.id, rule }));
      if ((node as HTMLElement).style) styles.push({ style: (node as HTMLElement).style, own: true });
      cached.set(node, styles);
    }
    return styles;
  };
  const shielded = (node: Element, name: string, seen: string[] = []): boolean => {
    if (seen.includes(name)) return false;
    for (let current: Element | null = node; current && current !== group; current = current.parentElement) {
      const declarations = stylesFor(current).map(({ style, own }) => ({ value: style.getPropertyValue(name).trim(), own })).filter(({ value }) => value);
      if (!declarations.length) continue;
      const owner = current;
      if (pivot) {
        return declarations.some(({ own }) => own) && declarations.every(({ value }) => isPixelLength(value))
          && !stylesFor(owner).some(({ style }) => style.getPropertyValue('all') || style.animationName && style.animationName !== 'none')
          && tracksOn(pivot.steps, owner).every(tracks => (tracks[name] ?? []).every(key =>
            typeof key.value === 'number' && Number.isFinite(key.value)
            || typeof key.value === 'string' && isPixelLength(key.value)));
      }
      return declarations.some(({ own }) => own) && declarations.every(({ value }) => !/^(?:inherit|unset|revert(?:-layer)?)$/i.test(value)
        && reads(value).every(dependency => shielded(owner, dependency, [...seen, name])));
    }
    return false;
  };
  const findRead = (node: Element, allowShield: boolean) => {
    const styles = stylesFor(node);
    const animationNames = styles.flatMap(({ style }) => style.animationName.split(',').map(name => name.trim()));
    const unknownAnimation = pivot && styles.some(({ style }) => /var\(|\b(?:inherit|revert(?:-layer)?)\b/.test(style.getPropertyValue('animation') || style.animationName));
    const source = [...styles.map(({ style, rule }) => pivot && node === group && rule && rule === pivot.own
      ? cssDeclarations(style.cssText).filter(({ name }) => name !== 'transform-origin').map(({ value }) => value).join(';')
      : style.cssText), ...[...node.attributes].map(attribute => attribute.value),
      ...keyframes.filter(keyframe => unknownAnimation || animationNames.includes(keyframe.name)).map(keyframe => keyframe.css)];
    return source.flatMap(reads).find(name => !allowShield || !shielded(node, name));
  };
  for (const node of pivot ? [group, ...group.querySelectorAll('*')] : group.querySelectorAll('*')) {
    const property = findRead(node, node !== group);
    if (property) return property;
  }
  if (pivot) {
    const reference = (use: Element) => {
      const href = use.getAttribute('href') ?? use.getAttribute('xlink:href');
      return href?.startsWith('#') ? group.ownerDocument.getElementById(href.slice(1)) : null;
    };
    // A use outside the layer can paint another copy of the layer's own changed origin.
    const uses = [...group.ownerDocument.querySelectorAll('svg use')];
    const reachesOwner = (use: Element) => {
      const pending = [use], seen = new Set<Element>();
      for (const next of pending) {
        const target = reference(next);
        if (!target || seen.has(target)) continue;
        if (target.contains(group)) return true;
        seen.add(target);
        pending.push(...target.querySelectorAll('use'));
        if (target.localName === 'use') pending.push(target);
      }
      return false;
    };
    if (uses.some(use => !group.contains(use) && reachesOwner(use))) return 'SVG use';
    const pending = uses.filter(use => group.contains(use)), seen = new Set<Element>();
    for (const use of pending) {
      const target = reference(use);
      if (!target) return 'SVG use';
      if (target.contains(group)) return 'SVG use';
      if (seen.has(target)) continue;
      seen.add(target);
      for (const node of [target, ...target.querySelectorAll('*')]) {
        const property = findRead(node, false);
        if (property) return property;
        if (node.localName === 'use') pending.push(node);
      }
    }
    return undefined;
  }
  // A <use> can inherit into artwork whose selector matches are outside this parsed subtree.
  if (group.querySelector('use')) return [...rules.filter(rule => rule.selectorText !== '#' + group.id).map(rule => rule.style.cssText), ...keyframes.map(frame => frame.css),
    ...[...group.ownerDocument.querySelectorAll('svg *')].flatMap(node => [...node.attributes].map(attribute => attribute.value))].flatMap(reads)[0];
  return undefined;
}

/** Prove an ordinary keyed pivot has one source rule and that both axes drive the browser origin. */
function inspectAnchorCss(template: SpxTemplate, base: BaseValues, keyed: boolean): string | null {
  const node = artworkNode(template, base.selector), target = base.target;
  const origins = ['transform-origin', '-webkit-transform-origin'];
  const pivot = [...anchorVariables, ...origins, 'transform-box', 'all',
    ...(base.mode === 'svg' ? ['transform', '-webkit-transform', 'translate', 'rotate', 'scale'] : [])];
  const reason = 'This layer has competing pivot CSS. The graphic stays as it is.';
  const authored = inspectCss(template.css);
  const rules = matchingRules(authored.rules, node, true);
  const own = rules.find(rule => !rule.nested && rule.selectorText === target);
  const embedded = [...node.ownerDocument.querySelectorAll('style')].map(style => inspectCss(style.textContent ?? ''));
  const motion = parseAnimData(template.js), steps = motion ? allTimelines(motion) : [];
  if (keyed) {
    const consumer = ownedVariableRead(node, [authored, ...embedded], { own, steps });
    if (consumer) return 'This artwork uses its pivot value in other artwork CSS (' + consumer + '). The graphic stays as it is.';
    if (base.svgGroupPivot) return null;
  }
  const other = [...rules.filter(rule => rule !== own), ...embedded.flatMap(css => matchingRules(css.rules, node, true))];
  const hasPivot = (style: CSSStyleDeclaration) => pivot.some(property => style.getPropertyValue(property));
  if (other.some(rule => hasPivot(rule.style)) || hasPivot((node as HTMLElement).style)) return reason;
  if ([authored, ...embedded].some(css => css.unresolved || anchorVariables.some(property => css.registrations.has(property)))) return reason;
  const styles = [own?.style, (node as HTMLElement).style, ...other.map(rule => rule.style)];
  if (styles.some(style => style && cssMovesPivot(style, pivot))) return reason;

  const source = cssDeclarations(findRuleBody(template.css, target)?.body ?? '');
  const declaredOrigin = source.filter(({ name }) => origins.includes(name));
  const axis = anchorVariables.map(property => source.filter(({ name }) => name === property));
  const origin = declaredOrigin[0];
  if (declaredOrigin.length > 1 || origin?.name === '-webkit-transform-origin') return reason;
  if (axis.some(entries => entries.length) || origin?.value.includes('--base-anchor-')) {
    if (!own || !origin || compactCssValue(origin.value) !== compactCssValue(cssAnchorOrigin(base.mode === 'flow' || base.scaled))
      || compactCssValue(own.style.getPropertyValue('transform-origin')) !== compactCssValue(origin.value)
      || axis.some((entries, i) => entries.length !== 1 || entries[0].important || !isPixelLength(entries[0].value)
        || compactCssValue(own.style.getPropertyValue(anchorVariables[i])) !== entries[0].value)) return reason;
  } else if (origin) {
    const values = origin.value.split(/\s+/);
    if (!own?.style.transformOrigin || values.length > 2 || values.some(value => !/^(?:left|right|top|bottom|center|[+-]?(?:\d|\.\d)[\w.%+-]*)$/i.test(value))) return reason;
  }

  if (tracksOn(steps, node).some(tracks => ['svgOrigin', 'smoothOrigin', 'transform-origin'].some(key => tracks[key]?.length))) return reason;
  const writesOrigin = /transformOrigin|transform-origin|svgOrigin|smoothOrigin|--base-anchor-[xy]/;
  if (externalWrite(template.js, node, writesOrigin) || [...node.ownerDocument.querySelectorAll('script')].some(script => externalWrite(script.textContent ?? '', node, writesOrigin))) return reason;
  return null;
}
/** The tracks the animation data gives an element: under every data selector that names it. */
function tracksOn(steps: AnimStep[], node: Element): AnimLayerTracks[] {
  return steps.flatMap(step => Object.entries(step.layers).flatMap(([key, tracks]) => {
    try { return node.matches(key) ? [tracks] : []; } catch { return []; }
  }));
}
/** Source outside the known interpreter that names this artwork and a competing property. */
function externalWrite(js: string, node: Element, properties: RegExp): boolean {
  const start = js.indexOf(ANIMATION_MARK_OPEN), end = js.indexOf(ANIMATION_MARK_CLOSE), at = locateAnimData(js);
  const exterior = start >= 0 && end > start && at && at.start > start && at.end < end ? js.slice(0, start) + js.slice(end) : js;
  const script = exterior.replace(/^\s*\/\/[^\n]*/gm, '');
  if (!properties.test(script)) return false;
  return [node.id, ...Array.from(node.classList)].filter(Boolean).some(name => new RegExp('(?:^|[^\\w-])' + esc(name) + '(?![\\w-])').test(script));
}

// A gesture repeatedly inspects the same immutable document. Retain only its derived
// numbers, weakly, and invalidate on source replacement; never retain parsed DOM nodes.
const inspectionCache = new WeakMap<SpxTemplate, {
  html: string; css: string; js: string; fields: SpxTemplate['fields']; values: Map<string, BaseValues>; anchorReasons: Map<string, string | null>;
}>();
export function baseValues(template: SpxTemplate, selector: string): BaseValues {
  let cached = inspectionCache.get(template);
  if (!cached || cached.html !== template.html || cached.css !== template.css || cached.js !== template.js || cached.fields !== template.fields) {
    cached = { html: template.html, css: template.css, js: template.js, fields: template.fields, values: new Map(), anchorReasons: new Map() };
    inspectionCache.set(template, cached);
  }
  let value = cached.values.get(selector);
  if (!value) { value = inspectBaseValues(template, selector); cached.values.set(selector, value); }
  return { ...value };
}

export function anchorCssReason(template: SpxTemplate, base: BaseValues, keyed = false): string | null {
  const reasons = inspectionCache.get(template)?.anchorReasons;
  const key = (keyed ? 'keyed:' : 'static:') + base.selector;
  const cached = reasons?.get(key);
  if (cached !== undefined) return cached;
  const reason = inspectAnchorCss(template, base, keyed);
  reasons?.set(key, reason);
  return reason;
}

/** No inspection mutation: identifiers and all values are read from source. */
function inspectBaseValues(template: SpxTemplate, selector: string): BaseValues {
  const part = getTemplateParts(template.html, template.fields, true).find(p => p.selector === selector);
  const doc = new DOMParser().parseFromString(template.html, 'text/html');
  const nodes = doc.querySelectorAll(selector);
  if (!part || nodes.length !== 1) throw new Error('Select one uniquely addressable artwork layer.');
  const node = nodes[0];
  const groupFrame = node.hasAttribute('data-noacg-group') ? { x: Number(node.getAttribute('data-group-x')), y: Number(node.getAttribute('data-group-y')), width: Number(node.getAttribute('data-group-width')), height: Number(node.getAttribute('data-group-height')) } : undefined;
  if (groupFrame && (Object.values(groupFrame).some(value => !Number.isFinite(value)) || groupFrame.width <= 0 || groupFrame.height <= 0)) throw new Error('This group has no valid transform frame. The graphic stays as it is.');
  const placed = placedLines(template.html, template.css)[selector];
  const svg = node.namespaceURI === 'http://www.w3.org/2000/svg' && node.tagName.toLowerCase() !== 'svg';
  const target = placed ? '#' + placed.wrapperId : selector;
  // Read the exact source rule the base writer edits, without serializing CSSOM.
  const own = cssDeclarations(findRuleBody(template.css, target)?.body ?? '');
  const ownValue = (property: string) => own.find(({ name }) => name === property)?.value ?? null;
  const ownNumber = (property: string) => parseFloat(ownValue(property) ?? '') || 0;
  const left = length(ownValue('left')), top = length(ownValue('top'));
  // Panels and ordinary blocks (including Quiz answer rows) use the same guarded
  // flow offset as text. Their existing animation still owns transform.
  const mode = placed ? 'placed' : svg ? 'svg' : left && top ? 'absolute' : ['line', 'panel', 'block'].includes(part.kind) ? 'flow' : null;
  if (!mode) throw new Error('This layer’s place is set by the design, so it cannot be moved here. The graphic stays as it is.');
  const targetNode = doc.querySelector(target)!;
  const marked = svg && !!groupFrame && node.localName === 'g' && node.hasAttribute(SVG_GROUP_PIVOT_ATTRIBUTE);
  const fixedMarker = marked && node.matches(SVG_GROUP_PIVOT_SELECTOR);
  const parsedCss = inspectCss(template.css, fixedMarker);
  const rules = matchingRules(parsedCss.rules, targetNode), styles = rules.map(rule => rule.style);
  const motion = parseAnimData(template.js);
  const ownRule = rules.find(rule => !rule.nested && rule.selectorText === target);
  // The channels animated on the base target: a placed text's box, which its text's tracks never touch.
  const owned = new Set(tracksOn(motion?.steps ?? [], targetNode).flatMap(tracks => Object.keys(tracks)));
  const scaleReason = ['scale', 'scaleX', 'scaleY', 'transform'].some(key => owned.has(key))
    ? 'Scale is animated on this layer. Use its existing animation controls; base scaling would compete with that motion.' : null;
  const svgMatrix = svg ? parseTransform(node.getAttribute('transform')) : null;
  const rawTransforms = [...rules.filter(rule => !fixedMarker || rule !== ownRule).map(rule => rule.style.transform), (targetNode as HTMLElement).style.transform].filter(raw => raw && raw !== 'none');
  const mixed = svgMatrix && (Math.abs(svgMatrix.b) > 1e-8 || Math.abs(svgMatrix.c) > 1e-8) || rawTransforms.some(raw => {
    try { const matrix = new DOMMatrix(raw); return !matrix.is2D || Math.abs(matrix.b) > 1e-8 || Math.abs(matrix.c) > 1e-8 || Math.abs(matrix.e) > 1e-8 || Math.abs(matrix.f) > 1e-8; }
    catch { return true; }
  });
  const axisResizeReason = mixed ? selector + ': its own transform cannot resize along the local axes about the existing pivot exactly. The graphic stays as it is.' : null;
  const rotationReason = owned.has('rotation') ? 'Rotation is animated on this layer. Use its animation controls to preserve motion.'
    : owned.has('transform') ? `${selector} animates a raw transform string, which would replace a base rotation. The graphic stays as it is.` : null;
  if (svg && ['xPercent', 'yPercent', 'transform'].some(key => owned.has(key))) throw new Error('This SVG uses an unsupported position channel. The graphic stays as it is.');
  // Existing independent transforms are not ours to replace. Our declarations are marked
  // by the readable custom properties, so reopening requires no hidden metadata.
  for (const property of ['translate', 'scale', 'rotate']) {
    if (styles.some(style => {
      const raw = style.getPropertyValue(property);
      return raw && raw !== 'none' && !raw.includes('--base-') && !raw.includes('--layout-');
    })) {
      throw new Error('This layer already owns CSS ' + property + '. Edit its source to preserve that transform.');
    }
  }
  if (mode === 'flow') {
    for (const style of styles) {
      if (style.position && !['static', 'relative'].includes(style.position)) {
        throw new Error('This layer owns a competing position; its source placement is preserved.');
      }
      if (style.display && !['block', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid'].includes(style.display)) {
        throw new Error('This display mode does not support independent artwork scaling.');
      }
      for (const property of ['inset', 'inset-inline', 'inset-block', 'left', 'top', 'right', 'bottom']) {
        const raw = style.getPropertyValue(property);
        if (raw && raw !== 'auto' && !raw.includes('--layout-')) {
          throw new Error('This layer owns an inset constraint; its source placement is preserved.');
        }
      }
    }
  }
  if (doc.querySelector(target)?.getAttribute('style')?.match(/(?:^|;)\s*(?:translate|scale|rotate|left|top|right|bottom)\s*:/)) {
    throw new Error('Inline placement needs a source edit; no competing rule was written.');
  }
  const offsetPosition = !!groupFrame || !svg && (mode === 'absolute' || mode === 'placed') && (!!targetNode.parentElement?.closest('[data-noacg-group], [data-noacg-carrier]') || styles.some(style => style.translate.includes('--base-x')));
  let originX = 0, originY = 0;
  if (offsetPosition && !svg) { originX = left?.value ?? 0; originY = top?.value ?? 0; }
  if (svg) {
    const m = parseTransform(node.getAttribute('transform'));
    const x = parseFloat(node.getAttribute('x') ?? node.getAttribute('cx') ?? '0');
    const y = parseFloat(node.getAttribute('y') ?? node.getAttribute('cy') ?? '0');
    originX = m.a * x + m.c * y + m.e; originY = m.b * x + m.d * y + m.f;
  }
  // The anchor is the base target's transform-origin, ours where it names our custom properties, read
  // from the rule the writer writes (the first top-level rule with exactly the target's selector).
  const rawAnchor = ownValue('transform-origin')?.includes('--base-anchor-') ? { x: parseFloat(ownValue('--base-anchor-x') ?? '') || 0, y: parseFloat(ownValue('--base-anchor-y') ?? '') || 0 } : null;
  const anchor = rawAnchor && groupFrame && !svg ? { x: rawAnchor.x - groupFrame.x, y: rawAnchor.y - groupFrame.y } : rawAnchor;
  // A second declaration (or its -webkit- alias) later in the rule would win over the one written.
  const repeated = own.filter(({ name }) => name === 'transform-origin' || name === '-webkit-transform-origin').length > 1;
  // A placed text animates inside its box (keys name the text, base edits its wrapper), about its own centre.
  const textMotion = mode === 'placed' && tracksOn(motion?.steps ?? [], node).some(tracks => ['rotation', 'scale', 'scaleX', 'scaleY', 'transform'].some(channel => tracks[channel]?.length));
  const cssSvgAnchor = svg && !groupFrame && node.localName === 'text' && !!node.closest('svg.imported-design-art')
    && !node.hasAttribute('transform') && !rawTransforms.length && !Array.from(owned).some(channel => TRANSFORM_CHANNELS.includes(channel))
    && styles.every(style => {
      const box = style.getPropertyValue('transform-box');
      return !box || box === 'view-box' || !!rawAnchor && box === 'fill-box';
    })
    && (!ownValue('transform-origin') || !!rawAnchor) && canWriteAnchorData(template.js);
  const rival = svg && groupFrame ? null : originOwner(rules, target, cssSvgAnchor && !!rawAnchor);
  const ownedSvgPivot = svg && !!groupFrame && !!rawAnchor && !!motion && allTimelines(motion).every(step => {
    const keys = step.layers[selector]?.transformOrigin;
    return keys?.length === 1 && keys[0].time === 0 && keys[0].value === rawAnchor.x+'px '+rawAnchor.y+'px';
  });
  let svgGroupPivot: boolean | undefined = marked ? false : undefined;
  let inheritedProperty: string | undefined;
  if (fixedMarker && groupFrame) {
    const critical = ['transform', 'transform-box', 'transform-origin', '--base-anchor-x', '--base-anchor-y', '--base-x', '--base-y',
      '--base-rotation', '--base-scale-x', '--base-scale-y', ...Object.values(SVG_GROUP_TRACK_CSS)];
    const competing = [...critical, '-webkit-transform', '-webkit-transform-origin', 'translate', 'rotate', 'scale', 'display', 'all'];
    const groupRules = matchingRules(parsedCss.rules, node, true);
    const owner = groupRules.find(rule => !rule.nested && rule.selectorText === target);
    const embedded = [...doc.querySelectorAll('style')].map(style => inspectCss(style.textContent ?? ''));
    inheritedProperty = ownedVariableRead(node, [parsedCss, ...embedded]);
    const groupStyles = [...groupRules, ...embedded.flatMap(css => matchingRules(css.rules, node, true))];
    const competingRules = groupStyles.some(rule => cssMovesPivot(rule.style, competing)
      || rule !== owner && competing.some(key => rule.style.getPropertyValue(key)))
      || [parsedCss, ...embedded].some(css => css.unresolved || critical.some(key => css.registrations.has(key)));
    const inline = (node as SVGElement).style;
    const timelines = motion ? allTimelines(motion) : [];
    const transformTracks = new Set([...TRANSFORM_CHANNELS, ...competing, ...Object.values(ORDINARY_ANCHOR_CHANNELS), 'transformOrigin', 'svgOrigin', 'smoothOrigin']);
    const allowed = new Set<string>([...Object.keys(SVG_GROUP_TRACK_CSS), '--base-anchor-x', '--base-anchor-y']);
    const foreignMotion = timelines.some(step => Object.entries(step.layers).some(([name, tracks]) => {
      try { return node.matches(name) && Object.keys(tracks).some(prop => transformTracks.has(prop) && (name !== target || !allowed.has(prop))); }
      catch { return true; }
    }) || step.dynamics?.some(entry => entry.target && node.matches(entry.target)));
    svgGroupPivot = target === '#' + node.id && hasSvgGroupRuntime(template.js) && !!motion && !!owner && !competingRules && !foreignMotion && !inheritedProperty
      && !node.hasAttribute('transform') && !competing.some(key => inline.getPropertyValue(key)) && !cssMovesPivot(inline, competing)
      && !externalWrite(template.js, node, /transform|svgOrigin|smoothOrigin|--(?:base|noacg-group)-|\b(?:rotation|scale[XY]?|translate|rotate)\s*:/)
      && !['translate', 'rotate', 'scale', 'display', '-webkit-transform', '-webkit-transform-origin'].some(ownValue)
      && critical.every(key => owner.style.getPropertyValue(key) && !owner.style.getPropertyPriority(key)
        && own.filter(({ name }) => name === key).length === 1
        && (!key.startsWith('--') || compactCssValue(owner.style.getPropertyValue(key)) === compactCssValue(ownValue(key) ?? '')))
      && ['x', 'y', 'width', 'height'].every(key => node.getAttribute('data-group-' + key)?.trim())
      && [...anchorVariables, '--base-x', '--base-y'].every(property => isPixelLength(ownValue(property) ?? ''))
      && ['--base-rotation', '--base-scale-x', '--base-scale-y'].every(property => isFiniteNumber(ownValue(property) ?? ''))
      && Object.entries(SVG_GROUP_TRACK_DEFAULTS).every(([key, value]) => ownValue(key) === value)
      && ownValue('transform-box') === 'view-box' && ownValue('transform') === SVG_GROUP_TRANSFORM
      && ownValue('transform-origin') === svgGroupOrigin(groupFrame.x, groupFrame.y);
  }
  const originSet = tracksOn(motion ? allTimelines(motion) : [], targetNode).some(tracks => tracks.transformOrigin?.length)
    || externalWrite(template.js, targetNode, /transformOrigin|transform-origin|--base-anchor-[xy]/);
  const anchorReason = marked && !fixedMarker ? 'This SVG group has an unrecognized pivot format. The graphic stays as it is.'
    : inheritedProperty ? `This artwork inherits a group transform property (${inheritedProperty}). The graphic stays as it is.`
    : svgGroupPivot === false ? 'This SVG group has a conflicting pivot owner. The graphic stays as it is.'
    : svg && !groupFrame && !cssSvgAnchor ? 'This SVG member has a transform or source GSAP places independently. Its pivot is preserved.'
    : originSet && !ownedSvgPivot ? 'This graphic\'s script or animation data sets this layer\'s transformOrigin itself, which would replace an anchor written in CSS. The graphic stays as it is.'
    : rival ? `This layer's transform-origin is set by another rule, or measured from another box by transform-box (${rival}), so an anchor written here would not hold. The graphic stays as it is.`
    : repeated ? 'This layer\'s own rule declares transform-origin more than once, so an anchor written there would lose to the later one. The graphic stays as it is.'
    : /(?:^|;)\s*(?:transform-(?:origin|box)|--base-anchor-[xy])\s*:/.test(targetNode.getAttribute('style') ?? '') ? 'This layer\'s inline style sets its transform-origin, which another rule cannot override. The graphic stays as it is.'
    : textMotion ? `${selector} animates Rotation or Scale on its text inside its placed box, which turns about the text's own centre, so no anchor on the box can be its pivot. The graphic stays as it is.`
    : null;
  return { selector, target, mode, groupFrame, offsetPosition, scaleReason, axisResizeReason, rotationReason, scaled: placed?.scaled ?? left?.scaled ?? false,
    originX, originY, anchor, anchorReason, cssSvgAnchor: cssSvgAnchor && !anchorReason, svgGroupPivot,
    x: offsetPosition ? originX + ownNumber('--base-x') : placed?.x ?? left?.value ?? originX + ownNumber(svg ? '--base-x' : '--layout-x'),
    y: offsetPosition ? originY + ownNumber('--base-y') : placed?.y ?? top?.value ?? originY + ownNumber(svg ? '--base-y' : '--layout-y'),
    scaleX: Number(ownValue('--base-scale-x') ?? 1),
    scaleY: Number(ownValue('--base-scale-y') ?? 1),
    rotation: Number(ownValue('--base-rotation') ?? 0) };
}
/** The channels through which GSAP animates a layer's transform. */
export const TRANSFORM_CHANNELS: readonly string[] = ['x', 'y', 'xPercent', 'yPercent', 'scale', 'scaleX', 'scaleY', 'rotation', 'skewX', 'skewY', 'transform'];
/**
 * An SVG layer's base offset is a CSS translate, which adds to the layer's own transform attribute
 * only while nothing animates its transform. Once GSAP animates it, GSAP takes that attribute as the
 * whole pose and clears the translate, so the layer jumps back to where it was drawn (#2062; without
 * an attribute GSAP folds the translate in and nothing is lost). Moving the offset into the attribute,
 * a translate ahead of the layer's own in the same parent units, keeps the layer where it shows.
 * Returns the template and the offset moved, by which GSAP's x and y readings grow.
 */
export function settleSvgOffset(template: SpxTemplate, selector: string, keep = { x: 0, y: 0 }): { template: SpxTemplate; x: number; y: number } {
  const unchanged = { template, x: 0, y: 0 };
  let base: BaseValues;
  try { base = baseValues(template, selector); } catch { return unchanged; }
  // `keep` stays in the CSS: an offset GSAP already hid before this change, which moving now would jump.
  const dx = number(template.css, base.target, '--base-x') - keep.x, dy = number(template.css, base.target, '--base-y') - keep.y;
  if (base.mode !== 'svg' || !dx && !dy) return unchanged;
  const node = artworkNode(template, selector);
  if (!node.hasAttribute('transform')) return unchanged;
  const range = artworkRange(template.html, node), opening = template.html.slice(range.start, range.content);
  const attr = /(\stransform\s*=\s*)(["'])(.*?)\2/;
  if (!attr.test(opening)) throw new Error('This SVG uses an unsupported transform attribute. The graphic stays as it is.');
  // A leading translate takes the offset into its own numbers, so repeated moves stay one translate.
  const changed = opening.replace(attr, (_, lead: string, quote: string, own: string) => {
    const first = own.match(/^\s*translate\(\s*(-?[\d.]+(?:e-?\d+)?)(?:[\s,]+(-?[\d.]+(?:e-?\d+)?))?\s*\)\s*/);
    const offset = (x: number, y: number) => 'translate(' + transformPrecision(x) + ' ' + transformPrecision(y) + ')';
    return lead + quote + (first ? offset(Number(first[1]) + dx, Number(first[2] ?? 0) + dy) + (own.length > first[0].length ? ' ' + own.slice(first[0].length) : '') : offset(dx, dy) + ' ' + own) + quote;
  });
  let css = setCssDeclaration(template.css, base.target, '--base-x', transformPrecision(keep.x) + 'px');
  css = setCssDeclaration(css, base.target, '--base-y', transformPrecision(keep.y) + 'px');
  const next = { ...template, html: template.html.slice(0, range.start) + changed + template.html.slice(range.content), css };
  const after = baseValues(next, selector);
  if (Math.abs(after.x - base.x) > 1e-6 || Math.abs(after.y - base.y) > 1e-6) throw new Error('This SVG base offset cannot move into its transform exactly. The graphic stays as it is.');
  return { template: next, x: dx, y: dy };
}
/** Base values a source edit writes. The anchor (R1.2b.1) is written as a pair, in layer pixels. */
export interface BasePatch { x?: number; y?: number; scaleX?: number; scaleY?: number; rotation?: number; anchorX?: number; anchorY?: number }
/** The base values that are also transform controls (Position, Scale, Rotation). */
export type TransformPatch = Omit<BasePatch, 'anchorX' | 'anchorY'>;
export function editBase(template: SpxTemplate, selector: string, patch: BasePatch): SpxTemplate {
  if (!Object.keys(patch).length || Object.values(patch).some(n => !Number.isFinite(n) || Math.abs(n!) > 100000)) {
    throw new Error('Enter finite artwork coordinates and scale.');
  }
  const base = baseValues(template, selector);
  if (base.svgGroupPivot === false) throw new Error(base.anchorReason!);
  const changeScale = patch.scaleX !== undefined && patch.scaleX !== base.scaleX || patch.scaleY !== undefined && patch.scaleY !== base.scaleY;
  if (changeScale && base.scaleReason) throw new Error(base.scaleReason);
  if (patch.rotation !== undefined && base.rotationReason) throw new Error(base.rotationReason);
  const anchored = patch.anchorX !== undefined || patch.anchorY !== undefined;
  if (anchored && (patch.anchorX === undefined || patch.anchorY === undefined)) throw new Error('Set both anchor coordinates.');
  if (anchored && base.anchorReason) throw new Error(base.anchorReason);
  if (anchored && base.cssSvgAnchor) {
    const reason = anchorCssReason(template, base);
    if (reason) throw new Error(reason);
  }
  const unchanged = (key: string, value: number | undefined) => key === 'anchorX' ? base.anchor?.x === value : key === 'anchorY' ? base.anchor?.y === value : value === base[key as keyof BaseValues];
  if (Object.entries(patch).every(([key, value]) => unchanged(key, value))) return template;
  const x = transformPrecision(patch.x ?? base.x), y = transformPrecision(patch.y ?? base.y);
  let html = template.html;
  const svgMotion = base.mode === 'svg' && !base.svgGroupPivot && parseAnimData(template.js)?.steps.some(step => step.layers[selector]?.x?.length || step.layers[selector]?.y?.length);
  if (svgMotion && (patch.x !== undefined || patch.y !== undefined)) {
    // Numeric SVG geometry remains independent of GSAP's transform channels.
    // Moving its authored coordinates preserves motion instead of writing a CSS
    // translate that GSAP would fold into (and then overwrite in) its own matrix.
    const node = artworkNode(template, selector), tag = node.tagName.toLowerCase();
    if (!['rect', 'text', 'image', 'circle', 'ellipse'].includes(tag)) throw new Error('Base offsets on this animated SVG shape require a geometry adapter. The graphic stays as it is.');
    const axes = tag === 'circle' || tag === 'ellipse' ? ['cx', 'cy'] : ['x', 'y'];
    const values = axes.map(axis => node.getAttribute(axis) ?? '0');
    if (values.some(value => !/^-?(?:\d+\.?\d*|\.\d+)$/.test(value))) throw new Error('This SVG uses nonnumeric or multiple placement coordinates. The graphic stays as it is.');
    const matrix = parseTransform(node.getAttribute('transform')), determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    if (Math.abs(determinant) < 1e-8) throw new Error('This SVG transform is singular. Restore a nonzero scale first.');
    const dx = x - base.x, dy = y - base.y;
    const local = [(matrix.d * dx - matrix.c * dy) / determinant, (-matrix.b * dx + matrix.a * dy) / determinant];
    const range = artworkRange(html, node);
    const opening = html.slice(range.start, range.content);
    let changed = opening;
    axes.forEach((axis, index) => {
      const value = String(transformPrecision(Number(values[index]) + local[index]));
      const attr = new RegExp('(\\s' + axis + '\\s*=\\s*)(["\'])(.*?)\\2');
      if (node.hasAttribute(axis) && !attr.test(changed)) throw new Error('This SVG uses an unsupported coordinate attribute. The graphic stays as it is.');
      changed = attr.test(changed) ? changed.replace(attr, '$1"' + value + '"') : changed.replace(/\s*\/?>$/, match => ' ' + axis + '="' + value + '"' + match);
    });
    html = html.slice(0, range.start) + changed + html.slice(range.content);
  }
  let css = template.css;
  if (!new RegExp(esc(base.target) + '\\s*\\{').test(css)) {
    css = appendCss(css, 'Base artwork placement; animation keeps ownership of transform.', base.target + ' {}');
  }
  if (!svgMotion && (patch.x !== undefined || patch.y !== undefined)) {
    if (base.offsetPosition) {
      css = setCssDeclaration(css, base.target, '--base-x', transformPrecision(x - base.originX) + 'px');
      css = setCssDeclaration(css, base.target, '--base-y', transformPrecision(y - base.originY) + 'px');
      const offset = (axis: string) => base.scaled ? `calc(var(--base-${axis}) * var(--scale, 1))` : `var(--base-${axis})`;
      if (!base.svgGroupPivot) css = setCssDeclaration(css, base.target, 'translate', offset('x') + ' ' + offset('y'));
    } else if (base.mode === 'placed' || base.mode === 'absolute') {
      css = setCssDeclaration(css, base.target, 'left', placementCss(x, base.scaled));
      css = setCssDeclaration(css, base.target, 'top', placementCss(y, base.scaled));
    } else {
      if (base.mode === 'svg') {
        css = setCssDeclaration(css, base.target, '--base-x', transformPrecision(x - base.originX) + 'px');
        css = setCssDeclaration(css, base.target, '--base-y', transformPrecision(y - base.originY) + 'px');
        css = setCssDeclaration(css, base.target, 'translate', 'var(--base-x) var(--base-y)');
      } else {
        css = setCssDeclaration(css, base.target, '--layout-x', x + 'px');
        css = setCssDeclaration(css, base.target, '--layout-y', y + 'px');
        css = setCssDeclaration(css, base.target, 'position', 'relative');
        css = setCssDeclaration(css, base.target, 'left', 'calc(var(--layout-x) * var(--scale, 1))');
        css = setCssDeclaration(css, base.target, 'top', 'calc(var(--layout-y) * var(--scale, 1))');
      }
    }
  }
  if (changeScale) {
    // A one-pixel resize of wide artwork also needs fine transform precision.
    css = setCssDeclaration(css, base.target, '--base-scale-x', String(transformPrecision(patch.scaleX ?? base.scaleX)));
    css = setCssDeclaration(css, base.target, '--base-scale-y', String(transformPrecision(patch.scaleY ?? base.scaleY)));
    if (!base.svgGroupPivot) css = setCssDeclaration(css, base.target, 'scale', 'var(--base-scale-x) var(--base-scale-y)');
  }
  if (patch.rotation !== undefined) {
    css = setCssDeclaration(css, base.target, '--base-rotation', String(precise(patch.rotation)));
    if (!base.svgGroupPivot) css = setCssDeclaration(css, base.target, 'rotate', 'calc(var(--base-rotation) * 1deg)');
  }
  if (anchored) {
    // Rotation and scale, base and animated alike, turn about transform-origin. A layer whose placement
    // scales with the design measures its anchor in the same units, as its Layout offset does.
    css = setCssDeclaration(css, base.target, '--base-anchor-x', transformPrecision(patch.anchorX! + (base.mode === 'svg' ? 0 : base.groupFrame?.x ?? 0)) + 'px');
    css = setCssDeclaration(css, base.target, '--base-anchor-y', transformPrecision(patch.anchorY! + (base.mode === 'svg' ? 0 : base.groupFrame?.y ?? 0)) + 'px');
    if (!base.svgGroupPivot) css = setCssDeclaration(css, base.target, 'transform-origin', cssAnchorOrigin(base.mode === 'flow' || base.scaled));
    if (base.cssSvgAnchor) css = setCssDeclaration(css, base.target, 'transform-box', 'fill-box');
  }
  let js = template.js;
  if (anchored && base.groupFrame && base.mode === 'svg' && !base.svgGroupPivot) {
    const data = losslessAnimData(js);
    if (!data) throw new Error('This SVG group has no supported pivot initializer. The graphic stays as it is.');
    for (const step of allTimelines(data)) if (step.layers[selector]?.transformOrigin) step.layers[selector].transformOrigin = [{time:0,value:transformPrecision(patch.anchorX!)+'px '+transformPrecision(patch.anchorY!)+'px'}];
    const changed = writeAnimData(js, data); if (!changed) throw new Error('The group pivot initializer cannot be written.'); js = changed;
  }
  // With its transform already animated (Rotation, Scale), GSAP would clear a CSS translate here too,
  // so the move goes into the transform attribute. Only this move: an offset already in the CSS,
  // which GSAP already hides on a graphic saved before #2062, stays where it is.
  const motion = base.mode === 'svg' && !base.svgGroupPivot && !svgMotion && (patch.x !== undefined || patch.y !== undefined) ? parseAnimData(template.js) : null;
  const transformed = !!motion && allTimelines(motion).some(step => TRANSFORM_CHANNELS.some(channel => step.layers[selector]?.[channel]?.length));
  const kept = { x: number(template.css, base.target, '--base-x'), y: number(template.css, base.target, '--base-y') };
  return transformed ? settleSvgOffset({ ...template, html, css, js }, selector, kept).template : { ...template, html, css, js };
}

export type CreationKind = 'text' | 'rectangle' | 'ellipse';
export interface Creation { shape: CreationKind; x: number; y: number; width: number; height: number; box?: boolean }
export function creationParent(template: SpxTemplate): string {
  const prefix = detectPrefix(template.html);
  if (!prefix) throw new Error('Drawing requires a supported graphic container.');
  // The panel may own a clip-path entrance. New artwork belongs to the graphic root,
  // so drawing outside that panel does not silently create clipped/invisible layers.
  return '.' + prefix;
}
/** Insert into a known unique HTML container without serializing the imported document. */
function elementRange(html: string, selector: string): { start: number; close: number; end: number } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const matches = doc.querySelectorAll(selector);
  if (matches.length !== 1) throw new Error('The graphic container is ambiguous.');
  const wanted = matches[0];
  const tags = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?([\w:-]+)\b[^>]*>/gi;
  let depth = 0, found = false, start = 0;
  for (const match of html.matchAll(tags)) {
    if (!match[2] || match[2].toLowerCase() !== wanted.tagName.toLowerCase()) continue;
    const closing = match[0].startsWith('</');
    if (!found && !closing) {
      const tag = new DOMParser().parseFromString(match[0] + '</' + match[2] + '>', 'text/html').body.firstElementChild;
      if (tag?.matches(selector)) { found = true; depth = 1; start = match.index; }
    } else if (found) {
      depth += closing ? -1 : 1;
      if (!depth) return { start, close: match.index, end: match.index + match[0].length };
    }
  }
  throw new Error('The graphic container cannot be patched without rewriting source.');
}
export function insertArtworkChild(html: string, selector: string, snippet: string): string {
  const { close } = elementRange(html, selector);
  return html.slice(0, close) + snippet + '\n' + html.slice(close);
}
export function createArtwork(template: SpxTemplate, spec: Creation): { template: SpxTemplate; selector: string } {
  if (!['text', 'rectangle', 'ellipse'].includes(spec.shape) ||
      ![spec.x, spec.y, spec.width, spec.height].every(n => Number.isFinite(n) && Math.abs(n) <= 100000) || spec.width <= 0 || spec.height <= 0) {
    throw new Error('Draw a positive, finite artwork size.');
  }
  const parent = creationParent(template);
  let next: SpxTemplate, selector: string;
  if (spec.shape === 'text') {
    const added = addPlacedLine(template, { title: 'Text', text: 'New text', ftype: 'textfield',
      at: { x: spec.x, y: spec.y }, fontSize: 48 }) ?? addCatalogLine(template, { title: 'Text', ftype: 'textfield' });
    if (!added) throw new Error('This source has no supported operator-text binding.');
    next = added.template; selector = '#' + added.fieldId;
    let place = placedLines(next.html, next.css)[selector];
    if (!place) {
      const wrapper = 'fw' + added.fieldId.slice(1);
      next = { ...next, html: next.html.replace(new RegExp('(<div\\b[^>]*)(>\\s*<span id="' + added.fieldId + '")'), '$1 id="' + wrapper + '"$2'),
        css: appendCss(next.css, 'Placed text; independent of sibling flow.', '#' + wrapper + ' { position: absolute; left: 0px; top: 0px; overflow: visible; }') };
      place = placedLines(next.html, next.css)[selector];
    }
    if (!place) throw new Error('The new text could not be placed.');
    // Reuse the field writer, but lift only its new wrapper out of the existing panel.
    // Neither the original artwork nor its masks are serialized or reparented.
    const range = elementRange(next.html, '#' + place.wrapperId);
    const markup = next.html.slice(range.start, range.end);
    next = { ...next, html: insertArtworkChild(next.html.slice(0, range.start) + next.html.slice(range.end), parent, markup) };
    // Drawing coordinates are CSS pixels of the containing block. Existing artwork may
    // multiply its authored units by --scale; the new layer's placement is explicit.
    next = placeLine(next, place.wrapperId, spec.x, spec.y, false);
    next = { ...next, css: setCssDeclaration(next.css, selector, 'font-size', placementCss(48, place.scaled)) };
    next = setLineFit(next, added.fieldId, { mode: spec.box ? 'wrap' : 'overflow', maxWidth: spec.width }) ?? next;
    let css = next.css;
    css = setCssDeclaration(css, '#' + place.wrapperId, 'overflow', 'visible');
    if (spec.box) {
      css = setCssDeclaration(css, '#' + place.wrapperId, 'max-width', spec.width + 'px');
      css = setCssDeclaration(css, '#' + place.wrapperId, 'width', spec.width + 'px');
      css = setCssDeclaration(css, '#' + place.wrapperId, 'height', spec.height + 'px');
    }
    next = { ...next, css };
  } else {
    let n = 1;
    const doc = new DOMParser().parseFromString(template.html, 'text/html');
    while (doc.getElementById(spec.shape + '-' + n)) n++;
    selector = '#' + spec.shape + '-' + n;
    const html = insertArtworkChild(template.html, parent, '\n<!-- Editable ' + spec.shape + ' -->\n<div id="' + selector.slice(1) + '" data-gfx></div>');
    next = { ...template, html, css: appendCss(template.css, 'Editable ' + spec.shape + '; base geometry in parent pixels.',
      selector + ' {\n  position: absolute;\n  left: ' + precise(spec.x) + 'px;\n  top: ' + precise(spec.y) + 'px;\n  width: ' + precise(spec.width) + 'px;\n  height: ' + precise(spec.height) + 'px;\n  background: #8bd5f6;\n  border-radius: ' + (spec.shape === 'ellipse' ? '50%' : '0') + ';\n}') };
  }
  return { template: next, selector };
}

/** Creator is a client of Studio's actual type compiler and playout document.
 * Only element selection and the sandbox policy are authoring-time decorations. */
import { withFrameClient, type Selected } from '../cli/src/preview/frame';
import { inlineAssetRefs } from '../src/assets/assetUtils';
import { scaffold, type ScaffoldStyle } from '../src/bridge/bridgeApi';
import { inlineBundledFonts, referencedFontFiles } from '../src/export/bundledFonts';
import { upgradeFontCss } from '../src/model/fonts';
import type { SpxTemplate } from '../src/model/types';
import { paletteById } from '../src/model/wizard';
import { composeDocument } from '../src/preview/composeDocument';
import { gt04 } from '../src/templates/gameTimers/gt04';
import { countdownType } from '../src/templates/types/clocks';
import { variantFromType } from '../src/templates/types/graphicType';
import { designValueOptions, nameTemplate } from '../src/templates/types/recipeTemplate';
import { TYPES } from '../src/templates/types/registry';

const essentials = [
  'lower-third', 'scoreboard', 'countdown', 'quiz-board', 'title-card', 'ticker',
  'process-steps', 'winner-card', 'holding-screen', 'quiz-show',
];
const rank = (id: string) => essentials.includes(id) ? essentials.indexOf(id) : essentials.length;

export function types() {
  return TYPES.filter(t => t.designs.length).sort((a, b) => rank(a.id) - rank(b.id)).map(t => {
    const designs = t.designs.map(({ id, name, styleTag }) => ({ id, name, styleTag }));
    if (t.id === countdownType.id) designs.unshift({ id: gt04.id, name: gt04.name, styleTag: gt04.styleTag });
    return {
      id: t.id, label: t.name, description: t.description,
      fields: t.fields.map(({ key, label, kind, value }) => ({ key, label, kind, value })),
      designs,
    };
  });
}

interface GraphicOptions {
  design?: string;
  style?: ScaffoldStyle;
  values?: Record<string, string>;
}

export async function createGraphic(type: string, name: string, options: GraphicOptions = {}): Promise<SpxTemplate> {
  const { design, style, values } = options;
  // Stage Ring is a Studio catalog design outside the type registry. Use Studio's
  // extra-design compiler so the countdown's real pause, resume and +/-1 controls
  // travel with the graphic. There is no Creator-side interval or ring animation.
  if (type === countdownType.id && (!design || design === gt04.id)) {
    const variant = variantFromType(countdownType, {
      id: gt04.id, name: gt04.name, description: gt04.description, styleTag: gt04.styleTag,
      fontId: gt04.defaultFontId, palette: gt04.defaultPalette, defaultZone: gt04.defaultZone,
      animationPresets: gt04.animationPresets, logo: gt04.logo, create: (_, o) => gt04.create(o),
    });
    const template = variant.create({
      ...designValueOptions(countdownType, values ?? {}),
      ...(style?.palette ? { palette: paletteById(style.palette) } : {}),
      ...(style?.fontId ? { fontId: style.fontId } : {}),
      ...(style?.zone ? { zone: style.zone } : {}),
      ...(style?.sizeScale ? { sizeScale: style.sizeScale } : {}),
      ...(style?.typeScale ? { typeScale: style.typeScale } : {}),
      ...(style?.fps ? { fps: style.fps } : {}),
    });
    return name ? nameTemplate(template, name) : template;
  }
  return (await scaffold({ type, name, values, design, style })).template;
}

// The embedding iframe must also have sandbox="allow-scripts" only. Authoring
// previews require no external network, navigation targets or user credentials.
const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'">`;

/** Prepare a transient, local-only copy for both the canvas and Studio's output stage. */
export async function prepareGraphic(template: SpxTemplate): Promise<SpxTemplate> {
  const source = inlineAssetRefs(upgradeFontCss(template.css), template.assets);
  if (referencedFontFiles(source).some(file => file.includes('/'))) {
    throw new Error('Supply any custom font files in the graphic assets.');
  }
  const { css } = await inlineBundledFonts(source);
  const html = template.html.replace(/^(\s*<!doctype\s+html\s*>)?/i, match => match + policy);
  return { ...template, css, html };
}

export async function renderGraphic(template: SpxTemplate, pick = false): Promise<string> {
  const doc = composeDocument(await prepareGraphic(template), { liveControl: true });
  return pick ? withFrameClient(doc, location.origin) : doc;
}

export type CreatorPick = Pick<Selected, 'selector' | 'text' | 'tag' | 'box'> & {
  type: 'creator-pick'; field: string | null;
};

/** Use in the parent's message listener. Undefined means ignore, null is an
 * intentional deselection. Never let a different frame attach a selection. */
export function selectedElement(event: MessageEvent, frame?: HTMLIFrameElement | null): CreatorPick | null | undefined {
  if (!frame?.contentWindow || event.source !== frame.contentWindow || event.data?.noacgPreview !== 1) return;
  if (event.data.ready === true) {
    const scale = frame.getBoundingClientRect().width / (frame.offsetWidth || 1920);
    frame.contentWindow.postMessage({ noacgPreview: 1, select: null, scale }, '*');
    return;
  }
  if (event.data.acted !== true) return;
  const item: Selected | null | undefined = event.data.seen?.selected;
  if (item === null) return null;
  if (!item || typeof item.selector !== 'string' || typeof item.text !== 'string' || typeof item.tag !== 'string') return;
  const box = item.box;
  if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) return;
  return {
    type: 'creator-pick',
    selector: item.selector.slice(0, 512), tag: item.tag.slice(0, 48), text: item.text.slice(0, 160),
    field: typeof item.field?.id === 'string' ? item.field.id.slice(0, 128) : null,
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
  };
}

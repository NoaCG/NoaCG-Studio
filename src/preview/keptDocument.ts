import type { SpxTemplate } from '../model/types.ts';

/** The parts of a template a preview document is made of (`composeDocument`). */
type Composed = Pick<SpxTemplate, 'html' | 'css' | 'js' | 'assets' | 'resolution'>;

/**
 * Keeps the last few documents `compose` made and gives one again while every part it was made of is
 * the same: PREVIEW goes back and forth between a few graphics, and a document holds the graphic's
 * pictures, so making one is the longest single piece of work in picking a cue.
 */
export function keptDocuments<T extends Composed>(compose: (template: T) => string, keep = 8): (template: T) => string {
  let kept: { of: T; assets: T['assets']; doc: string }[] = [];
  return (template) => {
    const found = kept.find((k) => sameParts(k, template));
    const entry = found ?? { of: { ...template }, assets: template.assets.map((a) => ({ ...a })), doc: compose(template) };
    kept = [entry, ...kept.filter((k) => k !== found)].slice(0, keep);
    return entry.doc;
  };
}

function sameParts({ of, assets }: { of: Composed; assets: Composed['assets'] }, to: Composed): boolean {
  return of.js === to.js && of.html === to.html && of.css === to.css
    && of.resolution.width === to.resolution.width && of.resolution.height === to.resolution.height
    && assets.length === to.assets.length
    && assets.every((a, i) => a.path === to.assets[i].path && a.data === to.assets[i].data && a.audio?.hash === to.assets[i].audio?.hash);
}

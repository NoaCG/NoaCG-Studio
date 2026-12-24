// The ink for words printed on an accent-filled surface, checked against the chosen palette.
//
// The family token (`--accent-ink`) is usually the panel's colour, which is what makes a two-colour
// design read as one print. It fails with a see-through panel (no ink left at all) and with a palette
// whose panel sits close to its accent. A design that carries real content on its accent takes the
// token only where it reads, and otherwise the palette's text colour or plain
// black or white, one of which always does.

import type { Palette } from '../contract';
import { contrastRatio, parseCssColor } from '../../model/cssVars';

/** Small text needs this much (the usual 4.5:1). */
const READS = 4.5;

/** `usual`: the family's own ink, kept (as the variable) whenever it reads on the accent. */
export function accentInkFor(palette: Palette, usual: 'panel' | 'text', floor = READS): string {
  const accent = parseCssColor(palette.accent);
  const inks = usual === 'panel' ? [
    ['var(--panel-bg)', palette.panel],
    ['var(--text-color)', palette.text],
  ] : [
    ['var(--text-color)', palette.text],
    ['var(--panel-bg)', palette.panel],
  ];
  inks.push(['#000000', '#000000'], ['#ffffff', '#ffffff']);
  if (!accent) return inks[0][0];
  const ratios = inks.map(([, value]) => {
    const ink = parseCssColor(value);
    // A see-through ink would show the accent through the letters.
    return ink && ink.a >= 0.8 ? contrastRatio(ink, accent) : 0;
  });
  const first = ratios.findIndex((r) => r >= floor);
  return inks[first >= 0 ? first : ratios.indexOf(Math.max(...ratios))][0];
}

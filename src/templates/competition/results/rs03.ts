// rs03 "Clean Line-up" — the minimal roster, sibling of lt01 Hairline. No panel: the names run
// down a hairline column with their roles set small beside them, and the spotlight is an accent
// rule rather than a block. Reads as a caption over a wide shot instead of a board on top of it.

import { paletteById, type ResolvedOptions, type TemplateVariant } from '../../../model/wizard';
import type { TypeField } from '../../types/graphicType';
import { compFieldsFor } from '../shared';
import {
  P,
  ROSTER_FIELDS,
  ROSTER_RUNTIME_JS,
  boardStructureCss,
  defineResultsVariant,
  rosterMarkup,
} from './shared';

export const rs03: TemplateVariant = defineResultsVariant(
  {
    id: 'rs03',
    category: 'results-board',
    name: 'Clean Line-up',
    styleTag: 'minimal',
    description: 'A panel-free line-up: hairline rows, roles in small caps, a quiet spotlight.',
    maxLines: 2,
    suggestedLines: [
      { title: 'Title', sample: 'STARTING LINE-UP' },
      { title: 'Team', sample: 'TEAM LIQUID' },
    ],
    logo: 'none',
    animationPresets: ['comp-cascade', 'comp-rise', 'comp-bloom'],
    defaultPalette: paletteById('ivory'),
    defaultFontId: 'inter',
    defaultZone: 'mid-left',
  },
  {
    name: 'Clean Line-up',
    description:
      'The quiet roster board: no panel, hairline-separated player rows with roles in small ' +
      'caps, and a spotlight said with an accent rule rather than a filled block.',
    uicolor: '7',
  },
  (o) => cleanRosterDesign(o),
);

/** The minimal roster look is also useful for tabletop order, whose field shape is identical. */
export function cleanRosterDesign(o: ResolvedOptions, fields: TypeField[] = ROSTER_FIELDS) {
  return {
    html: rosterMarkup(o, fields),
    fields: compFieldsFor(fields, o),
    hasAccent: true,
    // The stage: the width this design holds a full-length value at, so the panel
    // stops re-sizing itself between one piece of content and the next.
    stageWidth: 1000,
    runtimeExtraJs: ROSTER_RUNTIME_JS,
    css: `${boardStructureCss()}

/* No panel — type on a rule, with a soft scrim only where it is needed for legibility. */
.${P}-box {
  display: flex;
  flex-direction: column;
  gap: calc(20px * var(--scale));
  padding-left: calc(25px * var(--scale));
  min-width: calc(1000px * var(--scale));  /* footprint floor — a board reads as data at a glance, never as a note */
  text-shadow: 0 calc(3px * var(--scale)) calc(15px * var(--scale)) rgba(0, 0, 0, 0.55);
}

/* The accent — a hairline rule between the heading and the line-up. */
.${P}-accent {
  height: var(--accent-weight);
  background: var(--accent);
  transform-origin: left center;
}

/* The heading. */
.${P}-kicker {
  font-family: var(--font-label);
  font-size: calc(20px * var(--scale) * var(--type-scale));
  font-weight: 600;
  letter-spacing: var(--label-tracking);
  text-transform: uppercase;
  color: var(--label-color);
}

.${P}-title {
  font-size: calc(40px * var(--scale) * var(--type-scale));
  font-weight: var(--display-weight);
  line-height: 1.08;
  letter-spacing: var(--display-tracking);
  color: var(--text-color);
}

/* The crest slot — plateless; empty shows nothing at all. */
.${P}-logo {
  width: calc(65px * var(--scale));
  height: calc(65px * var(--scale));
}

/* One player row — separated by a hairline instead of boxed. */
.${P}-row {
  padding: calc(9px * var(--scale)) 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.14);
}

.${P}-row-index {
  min-width: calc(25px * var(--scale));
  font-size: calc(20px * var(--scale) * var(--type-scale));
  font-weight: 600;
  color: var(--text-dim);
}

.${P}-row-name {
  font-size: calc(29px * var(--scale) * var(--type-scale));
  font-weight: var(--display-weight);
  line-height: 1.14;
  color: var(--text-color);
}

.${P}-row-note {
  flex-shrink: 0;
  font-size: calc(20px * var(--scale) * var(--type-scale));
  font-weight: 600;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--text-dim);
}

/* ── The spotlight (applied by the machine's state, never by a data update). ── */

.${P}-lit .${P}-row {
  opacity: 0.4;
}

/* The spotlit row keeps its light and takes an accent rule under it. */
.${P}-lit .${P}-row-on {
  opacity: 1;
  border-bottom-color: var(--accent);
}

.${P}-lit .${P}-row-on .${P}-row-index,
.${P}-lit .${P}-row-on .${P}-row-note {
  color: var(--accent);
}`,
  };
}

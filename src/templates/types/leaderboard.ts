// LEADERBOARD: a quiz's points as a ranked list of approved nicknames (docs/work-specs/
// audience-question-types/spec.md AC-8), a top five lower third and a top ten full board. Each row
// is `Name N` and `Points N`, the ranking recipe's own titles (behaviours/ranking.ts), which quiz
// staging fills by title best first; the place is drawn from the points, never a field. Two types
// because a type declares one field list (types/AGENTS.md) and the two hold five and ten rows.
//
// NO MACHINE: it comes on and goes off. New points are an update(), never a state.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { lb01, lb02 } from '../audience/leaderboard';
import { LEADERBOARD_FULL_FORM, LEADERBOARD_LOWER_FORM, type AudienceForm } from '../audience/shared';
import type { GraphicType } from './graphicType';

/** What the two share: everything but the id, the name and the description. */
function leaderboardBase(
  form: AudienceForm,
  design: TemplateVariant,
  zone: 'bottom-left' | 'mid-center',
): Omit<GraphicType, 'id' | 'name' | 'description'> {
  return {
    structure: {
      prefix: 'audience',
      category: 'audience',
      parts: [
        { id: 'box', selector: '.audience-box', kind: 'panel', required: true },
        { id: 'title', selector: '.audience-kicker', kind: 'block', required: true },
        { id: 'board', selector: '.audience-board', kind: 'block', required: true },
      ],
    },
    // Title, then Name 1, Points 1, Name 2, ... in emission order (f0, f1, f2, ...).
    fields: form.lines.map((line) => ({
      key: line.title.replace(/\s+/g, '').replace(/^(.)/, (c) => c.toLowerCase()),
      label: line.title,
      kind: 'text' as const,
      value: line.sample,
      role: 'line' as const,
    })),
    machine: {},
    controls: [],
    capabilities: {
      maxLines: form.lines.length,
      logo: 'none',
      animationPresets: ['audience-rise', 'audience-slide'],
      defaultZone: zone,
    },
    designs: [
      {
        id: design.id,
        name: design.name,
        description: design.description,
        styleTag: 'noacg',
        palette: paletteById('noacg'),
        fontId: 'space-grotesk',
        create: (_t, o) => design.create(o),
      },
    ],
  };
}

/** The top five, as a lower third. */
export const leaderboardLowerType: GraphicType = {
  ...leaderboardBase(LEADERBOARD_LOWER_FORM, lb01, 'bottom-left'),
  id: 'leaderboard-lower',
  name: 'Leaderboard, top five',
  description: 'A quiz’s top five by points on a lower-third band, ties sharing a place.',
};

/** The top ten, on a full board. */
export const leaderboardFullType: GraphicType = {
  ...leaderboardBase(LEADERBOARD_FULL_FORM, lb02, 'mid-center'),
  id: 'leaderboard-full',
  name: 'Leaderboard, top ten',
  description: 'A quiz’s top ten by points on a full board, ties sharing a place.',
};

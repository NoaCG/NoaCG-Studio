// RATING RESULT BOARD: a rating's result (docs/work-specs/audience-question-types/spec.md D2, D5,
// `poll/results.ts`): the result board's Columns layout drawn for a scale, with the average. The
// vote's arc, buttons, structure and five fields, plus two: Average, which result staging fills by
// title, and the word shown before it. A type of its own because a type declares one field list
// (types/AGENTS.md), and the result board's is five. Listing the designs here is what gives them
// the vote's machine: the catalog replaces a hand-written design by a typed one of the same id.

import { paletteById } from '../../model/wizard';
import { RATING_BOARD_GRID, RATING_BOARD_SAMPLE_AVERAGE, RATING_BOARD_SAMPLES, RESULT_BOARD_GRID, RESULT_BOARDS_CATALOG } from '../poll/results';
import type { GraphicType } from './graphicType';
import { CLOSED_BADGE_FIELD } from './livePoll';
import { resultBoardType } from './resultBoard';

export const ratingBoardType: GraphicType = {
  id: 'rating-board',
  name: 'Rating results',
  description: 'A rating’s result as columns for its scale, with the average, as a lower third or full screen.',
  structure: resultBoardType.structure,
  fields: [
    ...resultBoardType.fields.filter((f) => f !== CLOSED_BADGE_FIELD).map((f) => (f.role === 'line' ? { ...f, value: RATING_BOARD_SAMPLES[f.key as 'question' | 'options' | 'footnote' | 'cue'] } : f)),
    { key: 'average', label: 'Average', kind: 'text', value: RATING_BOARD_SAMPLE_AVERAGE, role: 'data' },
    { key: 'averageLabel', label: 'Average label', kind: 'text', value: RATING_BOARD_SAMPLES.averageLabel, role: 'data' },
    CLOSED_BADGE_FIELD,
  ],
  machine: resultBoardType.machine,
  controls: resultBoardType.controls,
  capabilities: resultBoardType.capabilities,
  designs: RATING_BOARD_GRID.map((g, i) => {
    // The rating boards follow the nine result boards in the catalog list (poll/results.ts).
    const variant = RESULT_BOARDS_CATALOG[RESULT_BOARD_GRID.length + i];
    return {
      id: g.id,
      name: variant.name,
      description: variant.description,
      styleTag: 'noacg' as const,
      palette: paletteById('noacg'),
      fontId: 'space-grotesk',
      samples: RATING_BOARD_SAMPLES,
      defaultZone: variant.defaultZone,
      create: (_type, options) => variant.create(options),
    };
  }),
};

// QUIZ RESULT BOARD: a quiz's result (docs/work-specs/audience-question-types/spec.md D3, D5, AC-4,
// `poll/results.ts`): the result board's Bars layout with the correct option marked once revealed.
// The vote's arc, buttons, structure and five fields, plus two that result staging fills by title
// only after the operator's Reveal: Correct answer (the option's letter, a hidden source) and
// Correct (its share right). A type of its own because a type declares one field list
// (types/AGENTS.md). Listing the designs here is what gives them the vote's machine: the catalog
// replaces a hand-written design by a typed one of the same id.

import { paletteById } from '../../model/wizard';
import { QUIZ_CORRECT_TITLE, QUIZ_RIGHT_TITLE } from '../../model/quizCues';
import { QUIZ_BOARD_GRID, QUIZ_BOARD_SAMPLES, RATING_BOARD_GRID, RESULT_BOARD_GRID, RESULT_BOARDS_CATALOG } from '../poll/results';
import type { GraphicType } from './graphicType';
import { CLOSED_BADGE_FIELD } from './livePoll';
import { resultBoardType } from './resultBoard';

export const quizResultBoardType: GraphicType = {
  id: 'quiz-result-board',
  name: 'Quiz results',
  description: 'A quiz’s result as bars, the correct option marked with its share right once revealed, as a lower third or full screen.',
  structure: resultBoardType.structure,
  fields: [
    ...resultBoardType.fields.filter((f) => f !== CLOSED_BADGE_FIELD).map((f) => (f.role === 'line' ? { ...f, value: QUIZ_BOARD_SAMPLES[f.key as 'question' | 'options' | 'footnote' | 'cue'] } : f)),
    // Empty in every sample: no board shows an answer until staging writes one after the Reveal.
    { key: 'correctAnswer', label: QUIZ_CORRECT_TITLE, kind: 'text', value: '', role: 'data' },
    { key: 'correctShare', label: QUIZ_RIGHT_TITLE, kind: 'text', value: '', role: 'data' },
    CLOSED_BADGE_FIELD,
  ],
  machine: resultBoardType.machine,
  controls: resultBoardType.controls,
  capabilities: resultBoardType.capabilities,
  designs: QUIZ_BOARD_GRID.map((g, i) => {
    // The quiz boards follow the nine result boards and the two rating boards in the catalog list.
    const variant = RESULT_BOARDS_CATALOG[RESULT_BOARD_GRID.length + RATING_BOARD_GRID.length + i];
    return {
      id: g.id,
      name: variant.name,
      description: variant.description,
      styleTag: 'noacg' as const,
      palette: paletteById('noacg'),
      fontId: 'space-grotesk',
      samples: QUIZ_BOARD_SAMPLES,
      defaultZone: variant.defaultZone,
      create: (_type, options) => variant.create(options),
    };
  }),
};

// AUDIENCE QUESTIONS WITH THEIR UPVOTES (docs/work-specs/audience-question-types/spec.md AC-6): one
// question on a lower-third band, and the top five on a full board. Questions staging
// (control/answerStaging.ts, control/questionStaging.ts) fills both by field title. Two types because
// a type declares one field list (types/AGENTS.md).
//
// NO MACHINE: each comes on and goes off. Another question or a new count is an update(), never a state.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { TOP_QUESTIONS_FORM, UPVOTED_QUESTION_FORM, type AudienceForm } from '../audience/shared';
import { uq01, uq02 } from '../audience/topQuestions';
import type { GraphicType } from './graphicType';

/** What the two share: everything but the id, the name, the description and the parts. */
function questionsBase(form: AudienceForm, design: TemplateVariant, zone: 'bottom-left' | 'mid-center'): Omit<GraphicType, 'id' | 'name' | 'description' | 'structure'> {
  return {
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

/** One question, on a lower-third band. */
export const upvotedQuestionType: GraphicType = {
  ...questionsBase(UPVOTED_QUESTION_FORM, uq01, 'bottom-left'),
  id: 'upvoted-question',
  name: 'Audience question with upvotes',
  description: 'One question from the audience on a lower-third band, with its upvotes.',
  structure: {
    prefix: 'audience',
    category: 'audience',
    parts: [
      { id: 'box', selector: '.audience-box', kind: 'panel', required: true },
      { id: 'label', selector: '.audience-kicker', kind: 'block', required: true },
      { id: 'message', selector: '.audience-mask', kind: 'block', required: true },
      { id: 'byline', selector: '.audience-by', kind: 'block', required: true },
      { id: 'votes', selector: '.audience-votes', kind: 'block', required: true },
    ],
  },
};

/** The top five, on a full board. */
export const topQuestionsType: GraphicType = {
  ...questionsBase(TOP_QUESTIONS_FORM, uq02, 'mid-center'),
  id: 'top-questions',
  name: 'Top audience questions',
  description: 'The audience’s five most upvoted questions on a full board.',
  structure: {
    prefix: 'audience',
    category: 'audience',
    parts: [
      { id: 'box', selector: '.audience-box', kind: 'panel', required: true },
      { id: 'label', selector: '.audience-kicker', kind: 'block', required: true },
      { id: 'heading', selector: '.audience-mask', kind: 'block', required: true },
      { id: 'board', selector: '.audience-board', kind: 'block', required: true },
    ],
  },
};

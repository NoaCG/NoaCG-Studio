// THE ANSWER-BOARD FAMILY — one question, n answers, a locked-in pick, and the reveal.
//
// Two, three and four answers are the SAME graphic with a different number of rows, so they
// share this file's machine rather than each restating it. That sharing is only possible
// because of the model's central rule: the pick is DATA. There is one `selected` state and a
// `selectedAnswer` field, so the arc below is literally identical whether the board offers two
// options or four — adding a row adds a field, never a state.
//
// The other half of the rule is that "locked" is STRUCTURAL. Nothing evaluates a condition to
// reject a late selection — there simply is no `select` arrow leaving `locked`, so the event
// finds no transition and is dropped along with its payload. That is the entire guard, and it
// is the same guard on all three boards.
//
// The FOUR-answer board (quizBoard.ts) is the flagship and keeps its own file; it imports the
// machine from here so the three boards can never drift apart.

import { paletteById } from '../../model/wizard';
import { qz05 } from '../quiz/qz05';
import { qz06 } from '../quiz/qz06';
import { qz07 } from '../quiz/qz07';
import { qz08 } from '../quiz/qz08';
import { qz09 } from '../quiz/qz09';
import { qz10 } from '../quiz/qz10';
import { qz11 } from '../quiz/qz11';
import { qz12 } from '../quiz/qz12';
import type { GraphicType, TypeControlEvent, TypeEdge, TypeMachine, TypeOption, TypeStructure } from './graphicType';

/**
 * The selection arc, shared by every answer board.
 *
 * The walk is question -> reveal -> out, so `next` alone still runs the whole thing: a board
 * dropped into any playout server without a control page degrades to "show the question,
 * reveal the answer, take it off" and nothing breaks.
 */
export const ANSWER_BOARD_MACHINE: TypeMachine = {
  main: {
    pathEvents: ['judge'],
    branches: [
      {
        id: 'selected',
        name: 'Answer selected',
        // Entering (or RE-entering) this state repaints the highlight from the data, which is
        // what makes "change the selection freely" a self-transition rather than a state.
        timeline: {
          name: 'Select',
          duration: 0.25,
          ease: 'in',
          calls: [{ time: 0, call: 'applySelection' }],
          layers: {},
        },
        edges: [
          { from: { waypoint: 0 }, to: 'selected', trigger: 'operator', event: 'select' },
          { from: 'selected', to: 'selected', trigger: 'operator', event: 'select' },
        ],
      },
      {
        id: 'locked',
        name: 'Locked in',
        // Both painters: this state is entered from `selected` (pick already showing) AND from
        // `sealed` via revealChoice (pick hidden until now) — either way, entering means "the
        // pick is visible and final", so the entry paints the whole moment.
        timeline: {
          name: 'Lock',
          duration: 0.25,
          ease: 'in',
          calls: [
            { time: 0, call: 'applySelection' },
            { time: 0, call: 'applyLock' },
          ],
          layers: {},
        },
        edges: [
          { from: 'selected', to: 'locked', trigger: 'operator', event: 'lock' },
          // From here the ONLY way on is the reveal. No `select` arrow leaves this state,
          // which is what makes a late selection impossible rather than merely refused.
          { from: 'locked', to: { waypoint: 1 }, trigger: 'operator', event: 'judge' },
          // And the rejoin, so an operator who locked in can still just press Next.
          { from: 'locked', to: { waypoint: 1 }, trigger: 'operator', event: 'next' },
        ],
      },
      {
        // THE HIDDEN-PICK FLOW (docs/INTERACTIVE_PLAYOUT_PLAN.md, quiz pilot): the operator
        // types the contestant's answer into the field (data — nothing paints), locks it
        // STRAIGHT from the question state, and reveals the choice as its own deliberate beat.
        // A separate state, not a flag: "locked with the pick showing" and "locked with the
        // pick hidden" are two different on-air moments, and which one you are in must never
        // depend on how you got there.
        id: 'sealed',
        name: 'Locked, choice hidden',
        timeline: {
          name: 'Seal',
          duration: 0.25,
          ease: 'in',
          calls: [{ time: 0, call: 'applyLock' }],
          layers: {},
        },
        edges: [
          { from: { waypoint: 0 }, to: 'sealed', trigger: 'operator', event: 'lock' },
          { from: 'sealed', to: 'locked', trigger: 'operator', event: 'revealChoice' },
          // The verdict inherently shows the pick (the wrong-pick treatment), so judging
          // straight from sealed is legal — the choice reveal is optional drama, not a gate.
          { from: 'sealed', to: { waypoint: 1 }, trigger: 'operator', event: 'judge' },
          { from: 'sealed', to: { waypoint: 1 }, trigger: 'operator', event: 'next' },
        ],
      },
      {
        // THE AUDIENCE RESULT: per-answer percentages (one hidden field, "34 | 52 | 9 | 5")
        // painted as chips on the rows — after the verdict, as its own operator beat. Off the
        // default path, so SPX's dumb-stepping walk is untouched.
        id: 'audience',
        name: 'Audience result',
        timeline: {
          name: 'Audience',
          duration: 0.3,
          ease: 'out',
          calls: [{ time: 0, call: 'applyAudienceResult' }],
          layers: {},
        },
        edges: [
          { from: { waypoint: 1 }, to: 'audience', trigger: 'operator', event: 'audience' },
          { from: 'audience', to: { waypoint: -1 }, trigger: 'operator', event: 'next' },
        ],
      },
    ],
  },
};

/**
 * THE TWO ANSWER MODELS, NAMED WHERE THE OPERATOR READS THEM. A board picks with the letter chosen
 * in the cue plus Select answer, and has a lock beat; a show board (quizShow.ts) picks in one press
 * per letter and has none. Both stay, because they are two show formats rather than one drifted
 * into two: the lock is a beat the designer drew (the sealed pick, the audience result after the
 * verdict), and a buzzer-speed show would only be slowed by it (
 * https://github.com/NoaCG/NoaCG-Studio/issues/783, 2026-09-27). So the first section's
 * heading says which model this is - "Pick, then lock" here, "Pick, one press" there - and the
 * reveal sits under the same "Reveal" heading on both.
 */
export const ANSWER_PICK_SECTION = 'Pick, then lock';
/** The same heading on an imported quiz whose lock option is off: Reveal works straight from a
 *  pick, so the lock is there but optional (behaviours/quiz.ts). */
export const ANSWER_PICK_LOCK_OPTIONAL_SECTION = 'Pick, lock optional';

/** The buttons every answer board's control page carries, in the sequence an operator runs. */
export const ANSWER_BOARD_CONTROLS: TypeControlEvent[] = [
  { event: 'select', label: 'Select answer', section: ANSWER_PICK_SECTION, order: 1, payload: ['selectedAnswer'] },
  { event: 'lock', label: 'Lock it in', section: ANSWER_PICK_SECTION, order: 2 },
  { event: 'revealChoice', label: 'Reveal choice', section: ANSWER_PICK_SECTION, order: 3 },
  // The reveal CARRIES the answer key, the way Select carries the pick: the key the operator can
  // see in the cue is the one that lights, even when it was corrected on air and never sent with
  // Update (owner, 2026-09-22: a key changed live "does not always update the live graphic").
  // It stays a setup value in the wizard, because `judge` is on the default path (setupFields).
  { event: 'judge', label: 'Reveal correct', section: 'Reveal', order: 4, payload: ['correctAnswer'] },
  { event: 'audience', label: 'Audience result', section: 'Reveal', order: 5, payload: ['audienceResults'] },
];

/** The reveal straight from a pick: the one arrow a board whose lock is optional adds. */
export const JUDGE_FROM_PICK: TypeEdge = { from: 'selected', to: { waypoint: 1 }, trigger: 'operator', event: 'judge' };

/** A board's buttons when its lock is optional: the same buttons, with the pick heading saying so. */
export function lockOptionalControls(controls: TypeControlEvent[]): TypeControlEvent[] {
  return controls.map((c) => (c.section === ANSWER_PICK_SECTION ? { ...c, section: ANSWER_PICK_LOCK_OPTIONAL_SECTION } : c));
}

/** The answer boards' setup option, worded as the imported quiz words it (behaviours/quiz.ts).
 *  On by default, so a board built without choosing is the board it always was. */
export const ANSWER_BOARD_OPTIONS: TypeOption[] = [
  { key: 'lock', label: 'Require lock before reveal', hint: 'Off, and Reveal correct works straight from a pick.', default: true },
];

/** Lock off adds the reveal from the pick to the board's own machine. Lock it in, Reveal choice
 *  and the hidden-pick flow stay, so a show that wants the beat still has it; Next from a pick
 *  stays a no-op, as it is with the imported quiz's same option. */
export function answerBoardWithOptions(chosen: Record<string, boolean>, type: GraphicType): Pick<GraphicType, 'machine' | 'controls'> {
  if (chosen.lock !== false || !type.machine.main) return { machine: type.machine, controls: type.controls };
  const main = type.machine.main;
  return {
    machine: {
      ...type.machine,
      main: { ...main, branches: (main.branches ?? []).map((b) => (b.id === 'selected' ? { ...b, edges: [...b.edges, JUDGE_FROM_PICK] } : b)) },
    },
    controls: lockOptionalControls(type.controls),
  };
}

/** Every answer board promises the same three parts, whatever its row count. */
export const ANSWER_BOARD_STRUCTURE: TypeStructure = {
  prefix: 'quiz',
  category: 'quiz',
  parts: [
    { id: 'box', selector: '.quiz-box', kind: 'panel', required: true },
    { id: 'question', selector: '#f0', kind: 'line', required: true },
    { id: 'options', selector: '.quiz-options', kind: 'block', required: true },
  ],
};

/** The board's two dropdowns. Four letters is a genuinely constrained choice, which is exactly
 *  what the broadcast field policy's dropdown exception is for. */
function answerDropdowns(letters: string[]): GraphicType['fields'] {
  const options = letters.map((letter) => ({ label: letter, value: letter }));
  return [
    { key: 'correctAnswer', label: 'Correct answer', kind: 'select', value: letters[1], role: 'data', options },
    {
      key: 'selectedAnswer',
      label: 'Selected answer',
      kind: 'select',
      value: '',
      role: 'data',
      options: [{ label: '—', value: '' }, ...options],
    },
    // Per-answer audience percentages in row order ("34 | 52 | 9 | 5"), painted as chips by
    // the `audience` state. Data like the two above: filled by hand or, later, by the poll
    // backend — the state is what shows it, never the arrival of the numbers.
    { key: 'audienceResults', label: 'Audience results', kind: 'text', value: '', role: 'data' },
  ];
}

// ── The two-answer board ─────────────────────────────────────────────────────

/** TWO-ANSWER BOARD — true/false, this-or-that, an A/B call. The commonest audience question
 *  there is, and the one that reads as a CHOICE rather than a list: its designs put the two
 *  answers side by side instead of stacking them. */
export const twoAnswerBoardType: GraphicType = {
  id: 'answer-board-2',
  name: 'Two-answer board',
  description: 'A question and two answers — true/false, this or that — with the locked-in pick and the reveal.',
  structure: ANSWER_BOARD_STRUCTURE,
  fields: [
    { key: 'question', label: 'Question', kind: 'text', value: 'The human body has 206 bones.', role: 'line' },
    { key: 'answerA', label: 'Answer A', kind: 'text', value: 'True', role: 'line' },
    { key: 'answerB', label: 'Answer B', kind: 'text', value: 'False', role: 'line' },
    ...answerDropdowns(['A', 'B']),
  ],
  machine: ANSWER_BOARD_MACHINE,
  controls: ANSWER_BOARD_CONTROLS,
  options: ANSWER_BOARD_OPTIONS,
  withOptions: answerBoardWithOptions,
  capabilities: {
    maxLines: 1,
    logo: 'none',
    animationPresets: ['quiz-reveal'],
    defaultZone: 'mid-center',
  },
  designs: [
    {
      id: 'qz05',
      name: 'Arena Split',
      description: 'A leaning sport board for two answers: the question over two equal accent slabs.',
      styleTag: 'sport',
      palette: paletteById('volt'),
      fontId: 'oswald',
      create: (_type, options) => qz05.create(options),
    },
    {
      id: 'qz06',
      name: 'House Split',
      description: 'The house board for two answers: a void panel, amber edge, two equal answer blocks.',
      styleTag: 'noacg',
      palette: paletteById('noacg'),
      fontId: 'space-grotesk',
      create: (_type, options) => qz06.create(options),
    },
    {
      id: 'qz07',
      name: 'Glass Split',
      description: 'A frosted board for two answers: the question over two equal glass answer blocks.',
      styleTag: 'glass',
      palette: paletteById('frost'),
      fontId: 'manrope',
      create: (_type, options) => qz07.create(options),
    },
    {
      id: 'qz08',
      name: 'Clean Split',
      description: 'A quiet board for two answers: the question over two halves split by a hairline.',
      styleTag: 'minimal',
      palette: paletteById('ivory'),
      fontId: 'inter',
      create: (_type, options) => qz08.create(options),
    },
  ],
};

// ── The three-answer board ───────────────────────────────────────────────────

/** THREE-ANSWER BOARD — the shape most audience polls and pub-quiz rounds actually take. It
 *  earns the room the fourth row would have used: its designs stand the rows taller and step
 *  the answer type up, so the board reads from further back. */
export const threeAnswerBoardType: GraphicType = {
  id: 'answer-board-3',
  name: 'Three-answer board',
  description: 'A question and three answers, with the locked-in pick and the reveal.',
  structure: ANSWER_BOARD_STRUCTURE,
  fields: [
    { key: 'question', label: 'Question', kind: 'text', value: 'Which ocean is the largest?', role: 'line' },
    { key: 'answerA', label: 'Answer A', kind: 'text', value: 'Atlantic', role: 'line' },
    { key: 'answerB', label: 'Answer B', kind: 'text', value: 'Pacific', role: 'line' },
    { key: 'answerC', label: 'Answer C', kind: 'text', value: 'Indian', role: 'line' },
    ...answerDropdowns(['A', 'B', 'C']),
  ],
  machine: ANSWER_BOARD_MACHINE,
  controls: ANSWER_BOARD_CONTROLS,
  options: ANSWER_BOARD_OPTIONS,
  withOptions: answerBoardWithOptions,
  capabilities: {
    maxLines: 1,
    logo: 'none',
    animationPresets: ['quiz-reveal'],
    defaultZone: 'mid-center',
  },
  designs: [
    {
      id: 'qz09',
      name: 'Sport Triple',
      description: 'A leaning sport board for three answers: tall lettered rows under the question.',
      styleTag: 'sport',
      palette: paletteById('volt'),
      fontId: 'oswald',
      create: (_type, options) => qz09.create(options),
    },
    {
      id: 'qz10',
      name: 'House Triple',
      description: 'The house board for three answers: a void panel, amber edge, three tall lettered rows.',
      styleTag: 'noacg',
      palette: paletteById('noacg'),
      fontId: 'space-grotesk',
      create: (_type, options) => qz10.create(options),
    },
    {
      id: 'qz11',
      name: 'Glass Triple',
      description: 'A frosted board for three answers: the question over three tall glass answer chips.',
      styleTag: 'glass',
      palette: paletteById('frost'),
      fontId: 'manrope',
      create: (_type, options) => qz11.create(options),
    },
    {
      id: 'qz12',
      name: 'Clean Triple',
      description: 'A quiet board for three answers: a question over a keyline, three hairline-split rows.',
      styleTag: 'minimal',
      palette: paletteById('ivory'),
      fontId: 'inter',
      create: (_type, options) => qz12.create(options),
    },
  ],
};

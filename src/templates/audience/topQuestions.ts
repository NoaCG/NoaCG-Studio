// AUDIENCE QUESTIONS WITH THEIR UPVOTES (audience-question-types spec AC-6): one chosen question on a
// lower-third band, and the top five on a full board.
//
// Every value is an ordinary field: "Show" in Interaction writes the band's Question, Asked by and
// Upvotes, and "Add top questions to rundown" writes `Question N` and `Upvotes N` best first, empty past the last
// one. The order is the writer's; the runtime (audienceRuntime.ts `audienceQuestionsPaint`) only
// leaves out what is empty, so a cue prepared before anyone asked airs no sample and no zero.
//
// The two are siblings of the house question card and leaderboard: the void panel, the amber edge,
// the mono label chip. The upvote mark is a drawn triangle, so no font has to hold the glyph.

import { CLAMP_TRIM_CSS } from '../shared/revealMask';
import { paletteById, type ResolvedOptions, type TemplateVariant } from '../../model/wizard';
import { NUMERIC_FIGURES } from '../shared/numerals';
import { bylineCss, kickerCss, labelFace, panelCss } from './familyCss';
import { defineAudienceVariant, formLines, TOP_QUESTIONS_FORM, UPVOTED_QUESTION_FORM, type AudienceForm } from './shared';

const textOf = (form: AudienceForm, o: ResolvedOptions) => (i: number) => o.lines[i]?.sample ?? form.lines[i].sample;

function lowerHtml(o: ResolvedOptions): string {
  const text = textOf(UPVOTED_QUESTION_FORM, o);
  return `    <!-- Audience question: the label, the question and who asked it, with its upvotes beside them. -->
    <div class="audience-box">
      <!-- The accent edge: the house amber bar, fused to the panel's left side. -->
      <div class="audience-accent"></div>
      <div class="audience-said">
        <!-- What this is: an operator FIELD, in the production's own language. -->
        <div class="audience-kicker"><span id="f0">${text(0)}</span></div>
        <!-- The question: slides up from behind this mask, and ends in an ellipsis when too long. -->
        <div class="audience-mask"><span class="audience-question" id="f1">${text(1)}</span></div>
        <!-- Who asked. An empty name shows the stand-in instead. -->
        <div class="audience-by">
          <span class="audience-asker" id="f2">${text(2)}</span>
          <span class="audience-anon">Anonymous</span>
        </div>
      </div>
      <!-- How many phones upvoted it. Empty Upvotes draws no column. -->
      <div class="audience-votes"><span class="audience-votes-count" id="f3">${text(3)}</span></div>
    </div>`;
}

function fullHtml(o: ResolvedOptions): string {
  const text = textOf(TOP_QUESTIONS_FORM, o);
  const rows = (TOP_QUESTIONS_FORM.lines.length - 2) / 2;
  const rowHtml = Array.from({ length: rows }, (_, r) => {
    const at = 2 + r * 2;
    return `        <div class="audience-top">
          <span class="audience-top-question" id="f${at}">${text(at)}</span>
          <span class="audience-votes"><span class="audience-votes-count" id="f${at + 1}">${text(at + 1)}</span></span>
        </div>`;
  }).join('\n');
  return `    <!-- Top questions: the heading above, one row per question below, best first. -->
    <div class="audience-box">
      <!-- The accent edge: the house amber bar, fused to the panel's left side. -->
      <div class="audience-accent"></div>
      <!-- What this is: an operator FIELD, in the production's own language. -->
      <div class="audience-kicker"><span id="f0">${text(0)}</span></div>
      <!-- What the audience was asked to send questions about. -->
      <div class="audience-mask"><span class="audience-question" id="f1">${text(1)}</span></div>
      <!-- The rows: a question and its upvotes. A row with no question is not drawn. -->
      <div class="audience-board">
${rowHtml}
      </div>
    </div>`;
}

/** The upvote count and its mark, at a design's own size. */
function votesCss(size: number, mark: number): string {
  return `/* The count: figures of one width, so a new count never moves them. */
.audience-votes-count {
  font-size: calc(${size}px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1.1;
  ${NUMERIC_FIGURES}
  font-variant-numeric: lining-nums tabular-nums;
}
/* The upvote mark: a triangle drawn by CSS, so no typeface has to hold it. */
.audience-votes::before {
  content: '';
  flex: none;
  width: calc(${mark}px * var(--scale));
  height: calc(${Math.round(mark * 0.8)}px * var(--scale));
  background: var(--accent);
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}
/* No count (upvotes are off): neither the figure nor the mark. */
.audience-votes-empty {
  display: none;
}`;
}

const LOWER = {
  id: 'uq01',
  name: 'Audience Question Lower',
  // "lower-third band", for the reason lb01's words give (leaderboard.ts).
  blurb: 'One question from the audience on a lower-third band, with who asked it and how many upvotes it has.',
};

export const uq01: TemplateVariant = defineAudienceVariant(
  {
    id: LOWER.id,
    category: 'audience',
    name: LOWER.name,
    styleTag: 'noacg',
    description: LOWER.blurb,
    maxLines: UPVOTED_QUESTION_FORM.lines.length,
    suggestedLines: formLines(UPVOTED_QUESTION_FORM),
    logo: 'none',
    animationPresets: ['audience-rise', 'audience-slide'],
    defaultPalette: paletteById('noacg'),
    defaultFontId: 'space-grotesk',
    defaultZone: 'bottom-left',
  },
  { name: LOWER.name, description: LOWER.blurb, uicolor: '4' },
  UPVOTED_QUESTION_FORM,
  (o) => ({
    html: lowerHtml(o),
    css: `${labelFace('noacg')}${panelCss('noacg', 'calc(24px * var(--scale)) calc(38px * var(--scale)) calc(22px * var(--scale)) calc(42px * var(--scale))')}

${kickerCss('noacg')}

/* The band: what was said takes the room, the count stands at the right end. */
.audience-box {
  display: flex;
  align-items: stretch;
  gap: calc(38px * var(--scale));
}
.audience-said {
  flex: 1 1 auto;
  min-width: 0;                    /* the question wraps rather than pushing the count out */
}

/* The question: the loudest words on the band. */
.audience-question {
  --message-lines: 3;              /* a band, not a card: three lines, then an ellipsis */
  font-size: calc(33px * var(--scale) * var(--type-scale));
  font-weight: var(--display-weight);
  line-height: 1.25;
  text-wrap: balance;              /* no last word alone on a line */
  letter-spacing: var(--display-tracking);
  color: var(--text-color);
}

${bylineCss('noacg')}

/* The upvotes: the mark over the figure, behind a hairline. */
.audience-votes {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(10px * var(--scale));
  min-width: calc(84px * var(--scale));
  padding-left: calc(38px * var(--scale));
  border-left: 1px solid color-mix(in srgb, var(--text-color) 18%, transparent);
  color: var(--text-color);
}
${votesCss(50, 28)}

/* No question yet: nothing is drawn, so a cue prepared early airs no empty band. */
.audience-question-empty .audience-box {
  visibility: hidden;
}`,
    hasAccent: true,
    stageWidth: 1080,
  }),
);

const FULL = {
  id: 'uq02',
  name: 'Top Questions Full',
  blurb: 'The audience’s five most upvoted questions on a full board, each with its count.',
};

export const uq02: TemplateVariant = defineAudienceVariant(
  {
    id: FULL.id,
    category: 'audience',
    name: FULL.name,
    styleTag: 'noacg',
    description: FULL.blurb,
    maxLines: TOP_QUESTIONS_FORM.lines.length,
    suggestedLines: formLines(TOP_QUESTIONS_FORM),
    logo: 'none',
    animationPresets: ['audience-rise', 'audience-slide'],
    defaultPalette: paletteById('noacg'),
    defaultFontId: 'space-grotesk',
    defaultZone: 'mid-center',
  },
  { name: FULL.name, description: FULL.blurb, uicolor: '6' },
  TOP_QUESTIONS_FORM,
  (o) => ({
    html: fullHtml(o),
    css: `${labelFace('noacg')}${panelCss('noacg', 'calc(40px * var(--scale)) calc(56px * var(--scale)) calc(34px * var(--scale)) calc(56px * var(--scale))')}

${kickerCss('noacg')}

/* The heading over the rows. */
.audience-question {
  --message-lines: 2;
  font-size: calc(48px * var(--scale) * var(--type-scale));
  font-weight: var(--display-weight);
  line-height: 1.3;               /* tall enough for the face's own glyph box under the clamp */
  letter-spacing: var(--display-tracking);
  color: var(--text-color);
}

/* The rows: a question at the left, its upvotes at the right, a hairline between two rows. */
.audience-board {
  margin-top: calc(18px * var(--scale));
}
.audience-top {
  display: flex;
  align-items: center;
  gap: calc(40px * var(--scale));
  padding: calc(20px * var(--scale)) 0;
}
.audience-top + .audience-top {
  border-top: 1px solid color-mix(in srgb, var(--text-color) 16%, transparent);
}
.audience-top-question {
  flex: 1 1 auto;
  min-width: 0;
  display: -webkit-box;            /* two lines, then an ellipsis */
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
${CLAMP_TRIM_CSS}
  overflow-wrap: break-word;
  font-size: calc(36px * var(--scale) * var(--type-scale));
  font-weight: 500;
  line-height: 1.25;
  color: var(--text-color);
}
.audience-votes {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;  /* the marks start and the figures end on one line each */
  gap: calc(14px * var(--scale));
  min-width: calc(118px * var(--scale));  /* three figures */
  color: var(--text-color);
}
${votesCss(42, 22)}

/* The most upvoted (all of them on a tie): the count in the accent. */
.audience-top-most .audience-votes {
  color: var(--accent);
}

/* A row with no question is out of the layout, so the board is as tall as the questions there are. */
.audience-top-empty {
  display: none;
}
/* No questions yet: the heading alone. */
.audience-board-empty .audience-board {
  display: none;
}`,
    hasAccent: true,
    stageWidth: 1500,
  }),
);

// ANSWER WALL: an Open question's approved answers as cards on a full-screen wall (issue #3425).
//
// The answers are DATA in one hidden field, Answer cards, one `answer | name` line each, oldest
// first: "Add answer wall to rundown" in Interaction writes the answers the operator approved, and
// an operator can type the lines by hand for a rehearsal. The runtime draws them
// (audienceRuntime.ts `audienceWallPaint`), at most twelve, the grid and the type size following
// how many there are; empty Answer cards draws no wall.

import { CLAMP_TRIM_CSS, ONE_LINE_TRIM_CSS } from '../shared/revealMask';
import { paletteById, type ResolvedOptions, type TemplateVariant } from '../../model/wizard';
import { kickerCss, labelFace, panelCss } from './familyCss';
import { defineAudienceVariant, formLines, WALL_FORM } from './shared';

const FORM = WALL_FORM;
const S = FORM.lines;

function wallHtml(o: ResolvedOptions): string {
  return `    <!-- Answer wall: the question above, the answers below, one card each. -->
    <div class="audience-box">
      <!-- The accent edge: the house amber bar, fused to the panel's left side. -->
      <div class="audience-accent"></div>
      <!-- What this is: an operator FIELD, in the production's own language. -->
      <div class="audience-kicker"><span id="f0">${o.lines[0]?.sample ?? S[0].sample}</span></div>
      <!-- The question the audience answered. -->
      <div class="audience-mask"><span class="audience-question" id="f1">${o.lines[1]?.sample ?? S[1].sample}</span></div>
      <!-- The cards, drawn here from the Answer cards field by the runtime. -->
      <div class="audience-wall"></div>
    </div>`;
}

const WALL_CSS = `/* The question is a heading over the wall; the wall is a fixed box the cards share, so the panel
   is the same size on air whatever the audience sent. */
.audience-question {
  --message-lines: 2;              /* a question is a line or two */
  font-size: calc(44px * var(--scale) * var(--type-scale));
  font-weight: var(--display-weight);
  line-height: 1.15;
  letter-spacing: var(--display-tracking);
  color: var(--text-color);
}

/* The wall: a grid whose column count the runtime sets from how many cards there are. */
.audience-wall {
  --wall-cols: 3;
  display: grid;
  grid-template-columns: repeat(var(--wall-cols), minmax(0, 1fr));
  grid-auto-rows: 1fr;             /* every row the same height */
  gap: calc(18px * var(--scale));
  height: calc(700px * var(--scale));
  margin-top: calc(28px * var(--scale));
  overflow: hidden;                /* never paints past the panel */
}
.audience-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;  /* the answer at the top, the name at the foot */
  gap: calc(10px * var(--scale));
  min-height: 0;
  padding: calc(20px * var(--scale)) calc(24px * var(--scale));
  border-left: calc(4px * var(--scale)) solid var(--accent);
  background: rgba(255, 255, 255, 0.06);
  overflow: hidden;
}
.audience-card-text {
  /* A long answer is clamped to its card rather than overflowing it. */
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 5;
  line-clamp: 5;
${CLAMP_TRIM_CSS}
  font-size: calc(30px * var(--scale) * var(--type-scale));
  line-height: 1.25;
  color: var(--text-color);
}
/* Fewer cards read larger. */
.audience-wall[data-cards="1"] .audience-card-text,
.audience-wall[data-cards="2"] .audience-card-text { font-size: calc(46px * var(--scale) * var(--type-scale)); }
.audience-wall[data-cards="3"] .audience-card-text,
.audience-wall[data-cards="4"] .audience-card-text { font-size: calc(38px * var(--scale) * var(--type-scale)); }
.audience-card-name {
  -webkit-line-clamp: 1;
  line-clamp: 1;
${ONE_LINE_TRIM_CSS}
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: calc(22px * var(--scale) * var(--type-scale));
  color: var(--text-dim);
}
/* Empty Answer cards draws no wall. */
.audience-wall-empty .audience-wall {
  display: none;
}`;

const SPEC = {
  id: 'ow01',
  name: 'House Answer Wall',
  blurb: 'The answers an Open question gathered and the operator approved, one card each on a full-screen wall.',
};

export const ow01: TemplateVariant = defineAudienceVariant(
  {
    id: SPEC.id,
    category: 'audience',
    name: SPEC.name,
    styleTag: 'noacg',
    description: SPEC.blurb,
    maxLines: FORM.lines.length,
    suggestedLines: formLines(FORM),
    logo: 'none',
    animationPresets: ['audience-rise', 'audience-slide'],
    defaultPalette: paletteById('noacg'),
    defaultFontId: 'space-grotesk',
    defaultZone: 'mid-center',
  },
  { name: SPEC.name, description: SPEC.blurb, uicolor: '6' },
  FORM,
  (o) => ({
    html: wallHtml(o),
    css: `${labelFace('noacg')}${panelCss('noacg', 'calc(36px * var(--scale)) calc(52px * var(--scale)) calc(40px * var(--scale)) calc(48px * var(--scale))')}

${kickerCss('noacg')}

${WALL_CSS}`,
    hasAccent: true,
    stageWidth: 1700,
  }),
);

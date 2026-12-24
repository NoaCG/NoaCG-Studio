// LEADERBOARD: a quiz's points as a ranked list of approved nicknames (audience-question-types
// spec AC-8), a top five lower third and a top ten full board.
//
// Every row is two ordinary fields, `Name N` and `Points N` - the ranking recipe's own titles
// (behaviours/ranking.ts) - which "Add results to rundown" fills best first, empty past the last
// player. The PLACE is not a field: the runtime (audienceRuntime.ts `audienceRankPaint`) derives it
// from the points, ties sharing one (1, 1, 3), and leaves out a row with no name, so a cue written
// before the first reveal shows its title and no rows.
//
// The two are siblings of the house word cloud and answer wall: the void panel, the amber edge, the
// mono label chip. The place is a chip too, solid amber for whoever leads.

import { ONE_LINE_TRIM_CSS } from '../shared/revealMask';
import { paletteById, type ResolvedOptions, type TemplateVariant } from '../../model/wizard';
import { NUMERIC_FIGURES } from '../shared/numerals';
import { kickerCss, labelFace, panelCss } from './familyCss';
import { defineAudienceVariant, formLines, LEADERBOARD_FULL_FORM, LEADERBOARD_LOWER_FORM, type AudienceForm } from './shared';

function boardHtml(form: AudienceForm, o: ResolvedOptions): string {
  const text = (i: number) => o.lines[i]?.sample ?? form.lines[i].sample;
  const rows = (form.lines.length - 1) / 2;
  const rowHtml = Array.from({ length: rows }, (_, r) => {
    const name = 1 + r * 2;
    return `        <div class="audience-rank">
          <span class="audience-rank-place"></span>
          <span class="audience-rank-name" id="f${name}">${text(name)}</span>
          <span class="audience-rank-points" id="f${name + 1}">${text(name + 1)}</span>
        </div>`;
  }).join('\n');
  return `    <!-- Leaderboard: the title above, one row per player below, best first. -->
    <div class="audience-box">
      <!-- The accent edge: the house amber bar, fused to the panel's left side. -->
      <div class="audience-accent"></div>
      <!-- What this is: an operator FIELD, in the production's own language. -->
      <div class="audience-kicker"><span id="f0">${text(0)}</span></div>
      <!-- The rows: place (from the points), name, points. A row with no name is not drawn. -->
      <div class="audience-board">
${rowHtml}
      </div>
    </div>`;
}

/** The rows, at a design's own sizes. */
function boardCss(s: { name: number; place: number; chip: number; rowGap: number; gap: number }): string {
  return `/* The board: three columns shared by every row - place, name, points - so the names start on
   one line and the points end on one. Each row is display: contents, its three cells the grid's. */
.audience-board {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: calc(${s.rowGap}px * var(--scale)) calc(${s.gap}px * var(--scale));
}
.audience-rank {
  display: contents;               /* its cells sit in the board's columns */
}

/* The place: a mono chip keylined in the accent; the leader's is solid amber with dark ink. */
.audience-rank-place {
  min-width: calc(${s.chip}px * var(--scale));
  padding: calc(2px * var(--scale)) calc(8px * var(--scale));
  border-radius: calc(6px * var(--scale));  /* the house chip radius */
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);  /* a thin accent keyline */
  text-align: center;
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(${s.place}px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1.4;
  font-variant-numeric: lining-nums tabular-nums;
  color: var(--label-color);
}
.audience-rank-top > .audience-rank-place {
  background: var(--accent);       /* whoever leads: a solid amber chip */
  box-shadow: none;
  color: var(--accent-ink);        /* dark ink on amber */
}

/* The name: one line, an ellipsis rather than a second row. */
.audience-rank-name {
  font-size: calc(${s.name}px * var(--scale) * var(--type-scale));
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
${ONE_LINE_TRIM_CSS}
  text-overflow: ellipsis;
  color: var(--text-color);
}

/* The points: right-aligned figures of one width, so a new score never moves the column. */
.audience-rank-points {
  text-align: right;
  font-size: calc(${s.name}px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1.2;
  ${NUMERIC_FIGURES}
  font-variant-numeric: lining-nums tabular-nums;
  color: var(--text-color);
}
.audience-rank-top > .audience-rank-points {
  color: var(--accent);            /* the leader's points in the accent */
}

/* A row with no name is out of the layout, so the board is as tall as the players there are. */
.audience-rank-empty {
  display: none;
}
/* No players yet: the title alone. */
.audience-board-empty .audience-board {
  display: none;
}
.audience-board-empty .audience-kicker {
  margin-bottom: 0;
}`;
}

const LOWER = {
  id: 'lb01',
  name: 'Leaderboard Lower',
  // "lower-third band", as the result boards say it: the plain words would put a leaderboard among
  // the lower thirds for an English search and nowhere for the Swedish and Finnish words for one.
  blurb: 'A quiz’s top five by points on a lower-third band: place, nickname and points, ties sharing a place.',
};

export const lb01: TemplateVariant = defineAudienceVariant(
  {
    id: LOWER.id,
    category: 'audience',
    name: LOWER.name,
    styleTag: 'noacg',
    description: LOWER.blurb,
    maxLines: LEADERBOARD_LOWER_FORM.lines.length,
    suggestedLines: formLines(LEADERBOARD_LOWER_FORM),
    logo: 'none',
    animationPresets: ['audience-rise', 'audience-slide'],
    defaultPalette: paletteById('noacg'),
    defaultFontId: 'space-grotesk',
    defaultZone: 'bottom-left',
  },
  { name: LOWER.name, description: LOWER.blurb, uicolor: '6' },
  LEADERBOARD_LOWER_FORM,
  (o) => ({
    html: boardHtml(LEADERBOARD_LOWER_FORM, o),
    css: `${labelFace('noacg')}${panelCss('noacg', 'calc(24px * var(--scale)) calc(36px * var(--scale)) calc(22px * var(--scale)) calc(40px * var(--scale))')}

${kickerCss('noacg')}

/* The strap hugs its longest name, never narrower than a readable row. */
.audience-box {
  min-width: calc(440px * var(--scale));
}

${boardCss({ name: 30, place: 20, chip: 40, rowGap: 10, gap: 20 })}`,
    hasAccent: true,
  }),
);

const FULL = {
  id: 'lb02',
  name: 'Leaderboard Full',
  blurb: 'A quiz’s top ten by points on a full board: place, nickname and points, ties sharing a place.',
};

export const lb02: TemplateVariant = defineAudienceVariant(
  {
    id: FULL.id,
    category: 'audience',
    name: FULL.name,
    styleTag: 'noacg',
    description: FULL.blurb,
    maxLines: LEADERBOARD_FULL_FORM.lines.length,
    suggestedLines: formLines(LEADERBOARD_FULL_FORM),
    logo: 'none',
    animationPresets: ['audience-rise', 'audience-slide'],
    defaultPalette: paletteById('noacg'),
    defaultFontId: 'space-grotesk',
    defaultZone: 'mid-center',
  },
  { name: FULL.name, description: FULL.blurb, uicolor: '6' },
  LEADERBOARD_FULL_FORM,
  (o) => ({
    html: boardHtml(LEADERBOARD_FULL_FORM, o),
    css: `${labelFace('noacg')}${panelCss('noacg', 'calc(36px * var(--scale)) calc(56px * var(--scale)) calc(36px * var(--scale)) calc(52px * var(--scale))')}

${kickerCss('noacg')}

.audience-kicker {
  margin-bottom: calc(22px * var(--scale));  /* the board's title stands clear of the rows */
}

${boardCss({ name: 42, place: 26, chip: 56, rowGap: 18, gap: 28 })}`,
    hasAccent: true,
    stageWidth: 1100,
  }),
);

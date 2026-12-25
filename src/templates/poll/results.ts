// THE RESULT BOARDS (interaction spec, AC-12): the vote's result in three LAYOUTS - bars across,
// bars up and a donut - each drawn for three PLACEMENTS - full screen, a lower third and a side
// card. Nine designs, one house family, one runtime, so a production picks the shape its picture
// needs and every one of them follows the look (the family tokens, never a fixed colour).
//
// What makes them result templates rather than more vote boards: the FIGURES field (percent,
// count or both, `shared.ts PollDesign.figures`), room for two to eight options, and a long
// option name that wraps to two lines and then ends in an ellipsis instead of pushing the board
// out of its stage. Everything else is the live vote: the same four fields first, so result
// staging (control/resultStaging.ts `pollFieldMap`) fills them by title, the same arc and
// buttons, the same growth builder and winner call.
//
// The three layouts share the growth builder by sharing its one contract: a `.poll-bar-fill`
// whose WIDTH grows to its share. Bars up turn that track a quarter turn, so the width the
// builder grows reads as height; the donut keeps a hidden track per option and paints its ring
// from those widths as they grow (`pollDonutPaint`), so the ring sweeps with the same timing and
// a snap to the result shows the finished ring.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { fontById, labelFontFaceCss } from '../../model/fonts';
import { NUMERIC_FIGURES } from '../shared/numerals';
import { CLAMP_TRIM_CSS } from '../shared/revealMask';
import { definePollVariant, pollCuesHtml } from './shared';
import { DATA_SOURCE_CLASS } from '../shared/base';
import { QUIZ_CORRECT_TITLE, QUIZ_RIGHT_TITLE } from '../../model/quizCues';
import { RATING_LABEL_JOIN, ratingAverage } from '../../model/questions';
import { BAR_GROW, BAR_STAGGER } from './pollMotion';

export type ResultLayout = 'across' | 'up' | 'donut';
export type ResultPlacement = 'full' | 'lower' | 'side';

const LAYOUT_NAMES: Record<ResultLayout, string> = { across: 'Bars', up: 'Columns', donut: 'Donut' };
const PLACEMENT_NAMES: Record<ResultPlacement, string> = { full: 'Full', lower: 'Lower', side: 'Side' };
const LAYOUT_WORDS: Record<ResultLayout, string> = {
  across: 'bars across',
  up: 'bars up',
  donut: 'a donut with its legend',
};
const PLACEMENT_WORDS: Record<ResultPlacement, string> = {
  full: 'a full-screen board',
  lower: 'a lower-third band',
  side: 'a side card',
};

/** The room each placement was drawn for, in px at 1080p, and where it sits by default. */
const STAGE: Record<ResultPlacement, { width: number; zone: 'mid-center' | 'bottom-center' | 'mid-left' }> = {
  full: { width: 1560, zone: 'mid-center' },
  lower: { width: 1600, zone: 'bottom-center' },
  side: { width: 660, zone: 'mid-left' },
};

/** A rating's sample (audience-question-types D5): a 1 to 5 scale with its end labels, and its
 *  average to one decimal, as result staging writes them (control/resultStaging.ts). */
export const RATING_BOARD_SAMPLES = {
  question: 'How was tonight’s show?',
  options: '1 · Poor | 120\n2 | 340\n3 | 1210\n4 | 2480\n5 · Great | 1930',
  footnote: '6,080 votes · voting closed',
  cue: 'RATE NOW',
  averageLabel: 'Average',
};

/** A quiz's sample (D3, D5): four options and their counts. Its answer fields start empty, so the
 *  catalog, an export and a seeded cue show no answer until result staging writes one. */
export const QUIZ_BOARD_SAMPLES = {
  question: 'Which planet is the largest?',
  options: 'Mars | 410\nJupiter | 2480\nSaturn | 1120\nVenus | 230',
  footnote: '4,240 votes · voting closed',
  cue: 'ANSWER NOW',
};

/** The quiz board's answer: the row whose letter is in Correct answer (f5) marked, the others
 *  dimmed, and nothing marked while it is empty, so the board shows no answer before the reveal.
 *  Read from what is ON the board, after every rebuild, the way the layout watcher reads it. */
const QUIZ_JS = `// quizMark(): the row of the letter in the hidden Correct answer source (A is the first row)
// marked correct and the others dimmed; an empty or unknown letter marks nothing.
function quizMark() {
  var source = document.getElementById('f5');
  var letter = source ? source.textContent.trim().toUpperCase() : '';
  var rows = document.querySelectorAll('#poll-rows .poll-row');
  var index = letter.length === 1 ? letter.charCodeAt(0) - 65 : -1;
  var marked = index >= 0 && index < rows.length;
  var box = document.querySelector('.poll-box');
  if (box) box.classList.toggle('poll-answered', marked);
  for (var i = 0; i < rows.length; i++) {
    rows[i].classList.toggle('poll-row-correct', marked && i === index);
    rows[i].classList.toggle('poll-row-dim', marked && i !== index);
  }
}
var quizRebuildBase = pollRebuild;
pollRebuild = function () { quizRebuildBase(); quizMark(); };
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', quizMark);
} else {
  quizMark();
}`;

const SAMPLE = {
  question: 'Which song closes the show?',
  options: 'The long way home | 4120\nNorthern lights | 2675\nStill standing | 1840\nOne more night | 905',
  footnote: '9,540 votes · voting closed',
  cue: 'RESULT',
};

// ── Rows: one markup per layout, the figures shared ─────────────────────────────────────────

const FIGURES_JS = `// pollFiguresHtml(row): the row's figure as the Figures field asks. Each row keeps exactly one
// .poll-row-value, the share the growth builder counts up and fades in with its bar; a count-only
// row hides it and shows its count instead, and both show the share, then the count. The count
// is not a .poll-row-value, so it is faded in with its own row (pollBarsGrow, below).
function pollFiguresHtml(row) {
  var mode = pollFiguresMode();
  var p = escapeHtml(row.percentText);
  var c = escapeHtml(pollCountText(row.count));
  var share = '<span class="poll-row-value' + (mode === 'count' ? ' poll-row-tally' : '') + '" data-target="' + p + '">' + p + '</span>';
  var count = mode === 'percent' ? '' : '<span class="poll-row-count' + (mode === 'both' ? ' poll-row-second' : '') + '" data-target="' + c + '">' + c + '</span>';
  return '<span class="poll-row-figures">' + share + count + '</span>';
}`;

const ROW_JS: Record<ResultLayout, string> = {
  across: `// renderPollRow(row): one option on one line - its label, its track, its figures.
function renderPollRow(row) {
  return '<div class="poll-row">'
       +   '<span class="poll-row-label">' + escapeHtml(row.label) + '</span>'
       +   '<div class="poll-bar"><div class="poll-bar-fill" data-value="' + row.percent + '"></div></div>'
       +   pollFiguresHtml(row)
       + '</div>';
}`,
  up: `// renderPollRow(row): one option as a column - its figures, its upright track, its label.
function renderPollRow(row) {
  return '<div class="poll-row">'
       +   pollFiguresHtml(row)
       +   '<div class="poll-col"><div class="poll-bar"><div class="poll-bar-fill" data-value="' + row.percent + '"></div></div></div>'
       +   '<span class="poll-row-label">' + escapeHtml(row.label) + '</span>'
       + '</div>';
}`,
  donut: `// renderPollRow(row): one legend entry - its swatch, its label, its figures - and the hidden
// track whose width the ring is painted from.
function renderPollRow(row) {
  return '<div class="poll-row">'
       +   '<span class="poll-swatch"></span>'
       +   '<span class="poll-row-label">' + escapeHtml(row.label) + '</span>'
       +   pollFiguresHtml(row)
       +   '<div class="poll-bar"><div class="poll-bar-fill" data-value="' + row.percent + '"></div></div>'
       + '</div>';
}`,
};

/** A rating's columns (D5): the number under its column, and a scale end's own word ("1 · Poor")
 *  under its number, so the board reads as a scale rather than as eight named options. */
const JOIN = JSON.stringify(RATING_LABEL_JOIN);
const RATING_ROW_JS = `// renderPollRow(row): one number of the scale as a column - its figures, its upright track,
// the number, and under the first and the last number the scale's end word.
function renderPollRow(row) {
  var parts = String(row.label).split(${JOIN});
  var end = parts.length > 1 ? '<span class="poll-row-end">' + escapeHtml(parts.slice(1).join(${JOIN})) + '</span>' : '';
  return '<div class="poll-row">'
       +   pollFiguresHtml(row)
       +   '<div class="poll-col"><div class="poll-bar"><div class="poll-bar-fill" data-value="' + row.percent + '"></div></div></div>'
       +   '<span class="poll-row-label"><span class="poll-row-number">' + escapeHtml(parts[0]) + '</span>' + end + '</span>'
       + '</div>';
}`;

/** The layout watcher: the row count as an attribute the stylesheet can read (a lower third
 *  turns five or more options into two columns), and the donut's ring repainted from its tracks
 *  whenever a track moves. A MutationObserver rather than a frame loop, so a renderer that never
 *  ticks animation frames (a thumbnail, a snapped preview) still paints the finished ring. */
const WATCH_JS = `// pollDonutPaint(): the ring, from the hidden tracks' current widths - one arc per option in
// row order, a hair of gap between arcs, in the segment colours the stylesheet derives from the
// look. Painted from what the tracks show, so it sweeps as they grow and stands still with them.
function pollDonutPaint() {
  var ring = document.querySelector('.poll-donut');
  if (!ring) return;
  var fills = document.querySelectorAll('#poll-rows .poll-bar-fill');
  var at = 0, stops = [];
  for (var i = 0; i < fills.length; i++) {
    var share = parseFloat(fills[i].style.width) || 0;
    if (share <= 0) continue;
    var end = Math.min(100, at + share);
    var cut = Math.max(at, end - 0.4);
    stops.push('var(--poll-seg-' + (i % 8) + ') ' + at + '% ' + cut + '%');
    stops.push('transparent ' + cut + '% ' + end + '%');
    at = end;
  }
  ring.style.backgroundImage = stops.length ? 'conic-gradient(' + stops.join(', ') + ', transparent ' + at + '% 100%)' : 'none';
}

// pollLayout(): the row count, on the rows and on the board, for the stylesheet (two columns,
// one-line names, a smaller ring), and the ring. Called inside every rebuild, before update()
// fits the text, so the fit measures the layout the rows will have.
var pollLayoutAwaitsFonts = false, pollLayoutAwaitsPage = null;
function pollLayout() {
  var host = document.getElementById('poll-rows');
  if (!host) return;
  var n = String(host.querySelectorAll('.poll-row').length);
  if (host.getAttribute('data-rows') !== n) host.setAttribute('data-rows', n);
  var box = host.closest ? host.closest('.poll-box') : null;
  if (box && box.getAttribute('data-rows') !== n) box.setAttribute('data-rows', n);
  // One width for every row's figures, the widest, so every track has the same length and the
  // bars compare: a count of 1 000 beside one of 999 must not shorten its own track. Measured
  // with each share's final text, as a count-up running meanwhile shows a shorter one.
  host.style.removeProperty('--poll-fig-w');
  var values = host.querySelectorAll('.poll-row-value, .poll-row-count'), shown = [];
  for (var v = 0; v < values.length; v++) {
    shown[v] = values[v].textContent;
    values[v].textContent = values[v].getAttribute('data-target') || shown[v];
  }
  var figures = host.querySelectorAll('.poll-row-figures'), widest = 0;
  for (var i = 0; i < figures.length; i++) widest = Math.max(widest, figures[i].getBoundingClientRect().width);
  for (var w = 0; w < values.length; w++) values[w].textContent = shown[w];
  if (widest > 0) host.style.setProperty('--poll-fig-w', Math.ceil(widest) + 'px');
  pollDonutPaint();
  // A graphic loaded before it is shown has no widths to measure yet: lay out again once the rows
  // are on the page.
  if (widest > 0 && pollLayoutAwaitsPage) {
    pollLayoutAwaitsPage.disconnect();
    pollLayoutAwaitsPage = null;
  } else if (figures.length && !widest && !pollLayoutAwaitsPage && typeof ResizeObserver === 'function') {
    pollLayoutAwaitsPage = new ResizeObserver(pollLayout);
    pollLayoutAwaitsPage.observe(host);
  }
  // A face still loading measured the fallback's figures, so the column, and every track with
  // it, would depend on how fast the face arrived: lay out again once it is in. An old player
  // whose font set has no ready promise keeps the first measure.
  if (!pollLayoutAwaitsFonts && document.fonts && document.fonts.status === 'loading'
      && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
    pollLayoutAwaitsFonts = true;
    document.fonts.ready.then(function () { pollLayoutAwaitsFonts = false; pollLayout(); });
  }
}

// The board's three moments that touch the figures, extended for this layout: a rebuild lays the
// rows out at once, the result fades each row's count in with its own bar, and a repaint or a
// reset puts the counts where the shares are. The originals are the category's (pollMotion.ts).
var pollRebuildBase = pollRebuild;
pollRebuild = function () { pollRebuildBase(); pollLayout(); };
var pollBarsGrowBase = pollBarsGrow;
pollBarsGrow = function (target, opts) {
  var tl = pollBarsGrowBase(target, opts);
  if (!tl) return tl;
  var speed = motionSpeed();
  var rows = document.querySelectorAll('#poll-rows .poll-row');
  for (var i = 0; i < rows.length; i++) {
    var count = rows[i].querySelector('.poll-row-count');
    if (count) tl.fromTo(count, { opacity: 0 }, { opacity: 1, duration: ${BAR_GROW} * 0.55 / speed, ease: 'power2.out' }, i * ${BAR_STAGGER} / speed);
  }
  return tl;
};
var pollPaintStateBase = pollPaintState;
pollPaintState = function () {
  pollPaintStateBase();
  var counts = document.querySelectorAll('.poll-row-count');
  for (var i = 0; i < counts.length; i++) counts[i].style.opacity = pollRevealed ? 1 : '';
  pollDonutPaint();
};
var pollResetBoardBase = pollResetBoard;
pollResetBoard = function () {
  pollResetBoardBase();
  var counts = document.querySelectorAll('.poll-row-count');
  for (var i = 0; i < counts.length; i++) counts[i].style.opacity = '';
  pollDonutPaint();
};

// pollLayoutWatch(): lay out at load (pollLayout itself again once the faces land); a donut also
// repaints its ring whenever a track moves.
function pollLayoutWatch() {
  var host = document.getElementById('poll-rows');
  if (!host || host.pollWatched) return;
  host.pollWatched = true;
  if (document.querySelector('.poll-donut') && typeof MutationObserver === 'function') {
    new MutationObserver(pollDonutPaint).observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  }
  pollLayout();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', pollLayoutWatch);
} else {
  pollLayoutWatch();
}`;

// ── Markup ──────────────────────────────────────────────────────────────────────────────────

/** A rating board's sample average, from its sample Options lines ("1 · Poor | 120"), so an
 *  edited sample never shows an average its counts do not make. */
function sampleAverage(options: string): string {
  const rows = options.split('\n').map((line) => {
    const at = line.lastIndexOf('|');
    return at < 0 ? { label: line.trim(), count: 0 } : { label: line.slice(0, at).trim(), count: Number(line.slice(at + 1).trim()) || 0 };
  });
  return ratingAverage(rows.map((r) => r.label), rows.map((r) => r.count));
}

function html(layout: ResultLayout, placement: ResultPlacement, lines: { sample: string }[], average: string | null = null, quiz = false): string {
  const rating = average !== null;
  const sample = rating ? RATING_BOARD_SAMPLES : quiz ? QUIZ_BOARD_SAMPLES : SAMPLE;
  // The average comes first in the markup so an empty one (no votes yet) also hides its word:
  // \`.poll-avg-value:empty ~ .poll-avg-label\`. The row order puts the word first on screen.
  const averageHtml = rating ? `
        <!-- The average: a rating's one figure, filled by result staging (field Average). -->
        <div class="poll-avg"><span id="f5" class="poll-avg-value">${average}</span><span id="f6" class="poll-avg-label">${RATING_BOARD_SAMPLES.averageLabel}</span></div>` : quiz ? `
        <!-- A quiz's answer, filled by result staging only after the operator's Reveal: the
             correct option's letter (hidden source, field Correct answer) and its share right. -->
        <div id="f5" class="${DATA_SOURCE_CLASS}"></div>
        <div id="f6" class="poll-right"></div>` : '';
  const donut = layout === 'donut' ? `
        <!-- The ring: painted from the options' shares by pollDonutPaint(). -->
        <div class="poll-donut" aria-hidden="true"></div>` : '';
  return `    <!-- Result board: ${LAYOUT_WORDS[layout]} as ${PLACEMENT_WORDS[placement]}. -->
    <div class="poll-box poll-at-${placement} poll-lay-${layout}">
      <!-- The accent edge - the house amber bar. -->
      <div class="poll-accent"></div>
      <div class="poll-head">
${pollCuesHtml(lines[3]?.sample || sample.cue, '        ')}
        <!-- The question - slides up from behind this overflow mask on entrance. -->
        <div class="poll-mask"><span id="f0">${lines[0]?.sample || sample.question}</span></div>
        <!-- The count line: how many voted. Plain operator text. -->
        <div class="poll-foot"><span id="f2">${lines[2]?.sample || sample.footnote}</span></div>${averageHtml}
      </div>
      <div class="poll-chart">${donut}
        <!-- The options - rendered by pollRebuild() from the hidden source below the box. -->
        <div id="poll-rows"></div>
      </div>
    </div>`;
}

// ── Style ───────────────────────────────────────────────────────────────────────────────────

/** Sizes per placement, in px at 1080p: question, label, figure, badge, foot. */
const TYPE: Record<ResultPlacement, { q: number; label: number; fig: number; cue: number; foot: number }> = {
  full: { q: 56, label: 30, fig: 32, cue: 22, foot: 22 },
  lower: { q: 38, label: 22, fig: 24, cue: 20, foot: 20 },
  side: { q: 36, label: 22, fig: 24, cue: 20, foot: 20 },
};

function baseCss(placement: ResultPlacement): string {
  const t = TYPE[placement];
  const wide = placement !== 'side';
  return `${labelFontFaceCss(fontById('jetbrains-mono'))}

/* The board - the house void panel. */
.poll-box {
  position: relative;              /* anchors the accent edge */
  text-align: left;                /* a results board reads from its left edge */
  padding: calc(${placement === 'full' ? 48 : 30}px * var(--scale)) calc(${placement === 'full' ? 64 : 44}px * var(--scale)) calc(${placement === 'full' ? 48 : 30}px * var(--scale)) calc(${placement === 'full' ? 70 : 50}px * var(--scale));
  background: var(--panel-bg);     /* the family's panel, translucent over the picture */
  backdrop-filter: var(--panel-blur);
  -webkit-backdrop-filter: var(--panel-blur);
  box-shadow: var(--panel-shadow);
${wide ? `  /* The category's wrap cap is drawn for a card; this board is wider. Lifted to its own stage,
     keeping the safe-area limit the cap also carries. */
  max-width: 1680px;               /* fallback: no CSS min() before Chromium 79 */
  max-width: min(calc(var(--stage-width) * var(--scale)), 1680px);
` : ''}}

/* The accent edge, fused to the board's left side. */
.poll-accent {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: var(--accent-weight);
  background: var(--accent);
  box-shadow: var(--accent-glow);
}

/* The badge - the house mono label. */
.poll-cue, .poll-closed {
  display: inline-block;
  margin-bottom: calc(12px * var(--scale));
  will-change: transform, opacity; /* the two trade places when voting closes */
}
.poll-cue-text {
  font-family: var(--font-label);
  font-size: calc(${t.cue}px * var(--scale) * var(--type-scale));
  font-weight: 700;
  letter-spacing: var(--label-tracking);
  text-transform: uppercase;
  color: var(--label-color);
}

/* The closed label - the accent taken out: nothing is live any more. */
.poll-closed .poll-cue-text {
  color: var(--text-color);        /* still read at a glance, no longer a call to act */
}

/* The question - the loudest words on the board. */
.poll-mask > span {
  font-size: calc(${t.q}px * var(--scale) * var(--type-scale));
  font-weight: var(--display-weight);
  line-height: 1.22;               /* room in the mask for a descender at full-screen size */
  letter-spacing: var(--display-tracking);
  color: var(--text-color);
}

/* The count line - quiet, under the question. */
.poll-foot {
  margin-top: calc(12px * var(--scale));
  font-family: var(--font-label);
  font-size: calc(${t.foot}px * var(--scale) * var(--type-scale));
  letter-spacing: var(--label-tracking);
  text-transform: uppercase;
  color: var(--text-dim);
}

/* An option's name: two lines at most, then an ellipsis - a long name never pushes the board
   out of its stage or a figure off its row. */
.poll-row-label {
  font-size: calc(${t.label}px * var(--scale) * var(--type-scale));
  font-weight: 500;
  line-height: 1.2;
  color: var(--text-color);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
${CLAMP_TRIM_CSS}
}

/* The figures - the share, the count, or both. */
.poll-row-figures {
  display: flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: calc(10px * var(--scale));
  white-space: nowrap;
}
.poll-row-value {
  ${NUMERIC_FIGURES}
  font-size: calc(${t.fig}px * var(--scale) * var(--type-scale));
  font-weight: 700;
  color: var(--accent);
}
/* The share the builder counts up, kept out of sight when only the count shows. */
.poll-row-tally { display: none; }
/* The count: the share's figure style, hidden until the result like the share. */
.poll-row-count {
  ${NUMERIC_FIGURES}
  font-size: calc(${t.fig}px * var(--scale) * var(--type-scale));
  font-weight: 700;
  color: var(--accent);
  opacity: 0;
}
/* The count beside a share: the quieter of the two. */
.poll-row-second {
  font-weight: 500;
  color: var(--text-dim);
}

/* The tracks - a faint groove the fill grows along. */
.poll-bar {
  background: color-mix(in srgb, var(--text-color) 10%, transparent);
  overflow: hidden;
}
.poll-bar-fill {
  height: 100%;
  background: var(--accent);
}

/* The called leader - the house glow and weight, never a second colour. */
.poll-winner .poll-bar-fill { box-shadow: var(--accent-glow); }
.poll-winner .poll-row-label {
  color: var(--accent);
  font-weight: 700;
}

/* Tied - nobody leads, so nobody is marked. */
.poll-tied .poll-foot::after {
  content: ' · too close to call';
  color: var(--accent);
}`;
}

/** Where the question sits against the chart: above it on a card or a full board, beside it on
 *  a lower third, which has to stay short. */
function placementCss(placement: ResultPlacement): string {
  if (placement === 'lower') {
    return `/* A lower third: the ask in a fixed left column, the chart taking the rest. */
.poll-box {
  display: grid;
  grid-template-columns: calc(440px * var(--scale)) minmax(0, 1fr);
  column-gap: calc(44px * var(--scale));
  align-items: center;
}
.poll-head {
  align-self: stretch;
  padding-right: calc(40px * var(--scale));
  border-right: 1px solid color-mix(in srgb, var(--text-color) 16%, transparent);
}
.poll-chart { min-width: 0; }`;
  }
  return `/* The ask above the chart. */
.poll-chart {
  margin-top: calc(${placement === 'full' ? 40 : 24}px * var(--scale));
  min-width: 0;
}`;
}

function layoutCss(layout: ResultLayout, placement: ResultPlacement): string {
  const label = { full: 420, lower: 220, side: 190 }[placement];
  const track = { full: 26, lower: 14, side: 14 }[placement];
  const colHeight = { full: 420, lower: 150, side: 240 }[placement];
  const colWidth = { full: 64, lower: 34, side: 30 }[placement];
  const ring = { full: 440, lower: 196, side: 300 }[placement];
  const gap = { full: 22, lower: 12, side: 14 }[placement];
  if (layout === 'across') {
    return `/* Bars across: one line per option - label, track, figures - every track starting at the
   same x, so the bars compare at a glance. */
#poll-rows {
  display: flex;
  flex-direction: column;
  gap: calc(${gap}px * var(--scale));
}
.poll-row {
  display: grid;
  grid-template-columns: calc(${label}px * var(--scale)) minmax(0, 1fr) var(--poll-fig-w, auto);
  align-items: center;
  column-gap: calc(18px * var(--scale));
}
.poll-bar { height: calc(${track}px * var(--scale)); }
${placement === 'full' ? `/* Six or more options full screen: one line per name, so eight rows and a two-line question
   stay inside the safe area. */
#poll-rows[data-rows="6"] .poll-row-label, #poll-rows[data-rows="7"] .poll-row-label, #poll-rows[data-rows="8"] .poll-row-label {
  -webkit-line-clamp: 1;
}` : ''}
${placement === 'lower' ? `/* Five or more options in a lower third run in two columns, so the band stays short. */
#poll-rows[data-rows="5"], #poll-rows[data-rows="6"], #poll-rows[data-rows="7"], #poll-rows[data-rows="8"] {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  grid-template-rows: repeat(4, auto);
  grid-auto-flow: column;
  column-gap: calc(40px * var(--scale));
  row-gap: calc(8px * var(--scale));
}
#poll-rows[data-rows="5"] .poll-row, #poll-rows[data-rows="6"] .poll-row, #poll-rows[data-rows="7"] .poll-row, #poll-rows[data-rows="8"] .poll-row {
  grid-template-columns: calc(150px * var(--scale)) minmax(0, 1fr) var(--poll-fig-w, auto);
}` : ''}`;
  }
  if (layout === 'up') {
    return `/* Bars up: one column per option, standing on one baseline - figures over the column, the
   name under it. The track is turned a quarter, so the width the builder grows reads as height. */
#poll-rows {
  display: flex;
  align-items: flex-end;
  gap: calc(${gap}px * var(--scale));
  --poll-col-h: calc(${colHeight}px * var(--scale));
}
.poll-row {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(8px * var(--scale));
}
.poll-row .poll-row-figures {
  flex-direction: column;
  align-items: center;
  gap: 0;
}
.poll-row-label {
  align-self: stretch;
  text-align: center;
  min-height: 2.4em;               /* two lines kept for every name, so a short name and a long one
                                      leave their columns on one baseline */
}
.poll-col {
  position: relative;
  width: calc(${colWidth}px * var(--scale));
  height: var(--poll-col-h);
}
.poll-col .poll-bar {
  position: absolute;
  left: 0;
  bottom: 0;
  width: var(--poll-col-h);
  height: calc(${colWidth}px * var(--scale));
  transform-origin: 0 100%;
  transform: rotate(-90deg) translateY(100%);
}${placement === 'side' ? `
/* Six or more columns on a side card: the narrowest room any board here has, so the columns,
   their names and their figures step down a size. */
#poll-rows[data-rows="6"], #poll-rows[data-rows="7"], #poll-rows[data-rows="8"] {
  gap: calc(8px * var(--scale));
}
#poll-rows[data-rows="6"] .poll-row-label, #poll-rows[data-rows="7"] .poll-row-label, #poll-rows[data-rows="8"] .poll-row-label {
  font-size: calc(15px * var(--scale) * var(--type-scale));
}
#poll-rows[data-rows="6"] .poll-row-value, #poll-rows[data-rows="7"] .poll-row-value, #poll-rows[data-rows="8"] .poll-row-value {
  font-size: calc(17px * var(--scale) * var(--type-scale));
}
#poll-rows[data-rows="6"] .poll-col, #poll-rows[data-rows="7"] .poll-col, #poll-rows[data-rows="8"] .poll-col {
  width: calc(22px * var(--scale));
}
#poll-rows[data-rows="6"] .poll-col .poll-bar, #poll-rows[data-rows="7"] .poll-col .poll-bar, #poll-rows[data-rows="8"] .poll-col .poll-bar {
  height: calc(22px * var(--scale));
}` : ''}`;
  }
  return `/* A donut: the ring, and beside it (under it on a side card) the legend - a swatch in the
   ring's colour, the name, the figures. The legend's tracks only carry the shares. */
.poll {
  --poll-seg-0: var(--accent);
  --poll-seg-1: color-mix(in srgb, var(--text-color) 82%, transparent);
  --poll-seg-2: color-mix(in srgb, var(--accent) 50%, var(--text-color));
  --poll-seg-3: color-mix(in srgb, var(--text-color) 45%, transparent);
  --poll-seg-4: color-mix(in srgb, var(--accent) 55%, transparent);
  --poll-seg-5: color-mix(in srgb, var(--text-color) 28%, transparent);
  --poll-seg-6: color-mix(in srgb, var(--accent) 30%, var(--text-color));
  --poll-seg-7: color-mix(in srgb, var(--text-color) 16%, transparent);
}
.poll-chart {
  display: flex;
  ${placement === 'side' ? 'flex-direction: column;\n  align-items: stretch;' : 'align-items: center;'}
  gap: calc(${placement === 'full' ? 64 : 36}px * var(--scale));
}
.poll-donut {
  flex: none;
  ${placement === 'side' ? 'align-self: center;\n  ' : ''}width: calc(${ring}px * var(--scale));
  height: calc(${ring}px * var(--scale));
  border-radius: 50%;
  background-color: color-mix(in srgb, var(--text-color) 8%, transparent);
  -webkit-mask: radial-gradient(circle closest-side, transparent 58%, #000 calc(58% + 1px));
  mask: radial-gradient(circle closest-side, transparent 58%, #000 calc(58% + 1px));
}
#poll-rows {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: calc(${gap}px * var(--scale));
}
.poll-row {
  display: grid;
  grid-template-columns: calc(${placement === 'full' ? 22 : 16}px * var(--scale)) minmax(0, 1fr) auto;
  align-items: center;
  column-gap: calc(14px * var(--scale));
}
.poll-swatch {
  width: calc(${placement === 'full' ? 22 : 16}px * var(--scale));
  height: calc(${placement === 'full' ? 22 : 16}px * var(--scale));
  border-radius: 50%;
}
.poll-row .poll-bar { display: none; }
${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `.poll-row:nth-child(${i + 1}) .poll-swatch { background: var(--poll-seg-${i}); }`).join('\n')}
${placement === 'side' ? `/* Six or more options on a side card: a smaller ring and one line per name, so the card stays
   inside the picture's safe area. */
#poll-rows[data-rows="6"], #poll-rows[data-rows="7"], #poll-rows[data-rows="8"] {
  gap: calc(8px * var(--scale));
}
#poll-rows[data-rows="6"] .poll-row-label, #poll-rows[data-rows="7"] .poll-row-label, #poll-rows[data-rows="8"] .poll-row-label {
  -webkit-line-clamp: 1;
}
.poll-box[data-rows="6"] .poll-donut, .poll-box[data-rows="7"] .poll-donut, .poll-box[data-rows="8"] .poll-donut {
  width: calc(220px * var(--scale));
  height: calc(220px * var(--scale));
}` : `/* Five or more options run the legend in two columns, so the board stays as tall as its ring. */
#poll-rows[data-rows="5"], #poll-rows[data-rows="6"], #poll-rows[data-rows="7"], #poll-rows[data-rows="8"] {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  grid-template-rows: repeat(4, auto);
  grid-auto-flow: column;
  column-gap: calc(36px * var(--scale));
}`}`;
}

/** A quiz board's own style: the share right under the count line, the correct row in the accent
 *  with a tick, the others faded. The FACES fade, never the row: the entrance owns its opacity. */
function quizCss(placement: ResultPlacement): string {
  const right = placement === 'full' ? 40 : 28;
  return `/* The share right: empty (before the reveal), it takes no room. */
.poll-right {
  margin-top: calc(${placement === 'full' ? 12 : 6}px * var(--scale));
  font-size: calc(${right}px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1;
  color: var(--accent);
  ${NUMERIC_FIGURES}
}
.poll-right:empty { display: none; }
.poll-row-correct .poll-row-label { color: var(--accent); font-weight: 700; }
.poll-row-correct .poll-row-label::after { content: ' \\2713'; }
.poll-row-dim .poll-row-label, .poll-row-dim .poll-bar, .poll-row-dim .poll-row-figures { opacity: 0.38; }`;
}

/** A rating board's own style: the average beside the count line, the end words under their
 *  numbers. Sizes per placement, in px at 1080p. */
function ratingCss(placement: ResultPlacement): string {
  const value = placement === 'full' ? 64 : 40;
  const word = placement === 'full' ? 22 : 20;
  const end = placement === 'full' ? 24 : 20;
  return `/* The average: the scale's one figure, its word before it. Hidden while voting is open, like the
   figures, and faded in by the Result step. Empty (no votes yet), both go. */
.poll-avg {
  opacity: 0;
  display: flex;
  align-items: baseline;
  gap: calc(14px * var(--scale));
  margin-top: calc(${placement === 'full' ? 14 : 8}px * var(--scale));
}
.poll-avg-label {
  order: -1;                       /* the word reads first; the markup puts the figure first */
  font-family: var(--font-label);
  font-size: calc(${word}px * var(--scale) * var(--type-scale));
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-dim);
  font-variant-numeric: lining-nums tabular-nums;
}
.poll-avg-value {
  font-size: calc(${value}px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1;
  color: var(--accent);
  ${NUMERIC_FIGURES}
}
.poll-avg-value:empty, .poll-avg-value:empty ~ .poll-avg-label { display: none; }
/* A number under its column, and a scale end's word under its number. */
.poll-row-number {
  display: block;
  font-weight: 700;
  ${NUMERIC_FIGURES}
}
.poll-row-end {
  display: block;
  font-size: calc(${end}px * var(--scale) * var(--type-scale));
  color: var(--text-dim);
}`;
}

// ── The nine designs ────────────────────────────────────────────────────────────────────────

function resultBoard(id: string, layout: ResultLayout, placement: ResultPlacement, kind: 'vote' | 'rating' | 'quiz' = 'vote'): TemplateVariant {
  const rating = kind === 'rating';
  const quiz = kind === 'quiz';
  const name = rating ? `Rating ${PLACEMENT_NAMES[placement]}` : quiz ? `Quiz ${PLACEMENT_NAMES[placement]}` : `Result ${LAYOUT_NAMES[layout]} ${PLACEMENT_NAMES[placement]}`;
  const description = rating
    ? `A rating's result as columns on ${PLACEMENT_WORDS[placement]}: a scale of 1 to 3 up to 1 to 8, each number's share or count, and the average.`
    : quiz
      ? `A quiz's result as bars on ${PLACEMENT_WORDS[placement]}: each option's share or count, then the correct option marked with its share right once revealed.`
      : `The vote's result as ${LAYOUT_WORDS[layout]} on ${PLACEMENT_WORDS[placement]}: two to eight options, the share, the count or both.`;
  const sample = rating ? RATING_BOARD_SAMPLES : quiz ? QUIZ_BOARD_SAMPLES : SAMPLE;
  return definePollVariant(
    {
      id,
      category: 'poll',
      name,
      styleTag: 'noacg',
      description,
      maxLines: 4,
      suggestedLines: [
        { title: 'Question', sample: sample.question },
        { title: 'Options', sample: sample.options },
        { title: 'Vote count', sample: sample.footnote },
        { title: 'Vote badge', sample: sample.cue },
      ],
      logo: 'none',
      animationPresets: ['poll-open'],
      defaultPalette: paletteById('noacg'),
      defaultFontId: 'space-grotesk',
      defaultZone: STAGE[placement].zone,
    },
    { name, description, uicolor: '4' },
    (o) => {
      const average = rating ? sampleAverage(o.lines[1]?.sample || RATING_BOARD_SAMPLES.options) : null;
      return {
      // Columns at the side need the most width per option: eight of them with their figures.
      stageWidth: layout === 'up' && placement === 'side' ? 780 : STAGE[placement].width,
      html: html(layout, placement, o.lines, average, quiz),
      css: `${baseCss(placement)}

${placementCss(placement)}

${layoutCss(layout, placement)}${rating ? `\n\n${ratingCss(placement)}` : quiz ? `\n\n${quizCss(placement)}` : ''}`,
      rowBuilderJs: `${FIGURES_JS}

${rating ? RATING_ROW_JS : ROW_JS[layout]}`,
      extraJs: quiz ? `${WATCH_JS}\n\n${QUIZ_JS}` : WATCH_JS,
      hasAccent: true,
      figures: true,
      // The average and its word (D2, D5): staging fills Average by title.
      ...(rating
        ? {
            revealOnResult: ['.poll-avg'],
            extraFields: [
              { field: 'f5', ftype: 'textfield' as const, title: 'Average', value: average ?? '' },
              { field: 'f6', ftype: 'textfield' as const, title: 'Average label', value: RATING_BOARD_SAMPLES.averageLabel },
            ],
          }
        : quiz
          ? {
              // The answer (D3, D5): staging fills both by title, and only after the Reveal.
              extraFields: [
                { field: 'f5', ftype: 'textfield' as const, title: QUIZ_CORRECT_TITLE, value: '' },
                { field: 'f6', ftype: 'textfield' as const, title: QUIZ_RIGHT_TITLE, value: '' },
              ],
            }
          : {}),
      };
    },
  );
}

export const RESULT_BOARD_SAMPLES = SAMPLE;

/** The rating boards' sample average, from their sample counts. */
export const RATING_BOARD_SAMPLE_AVERAGE = sampleAverage(RATING_BOARD_SAMPLES.options);

/** Every layout in every placement, by id: pl06..pl14. */
export const RESULT_BOARD_GRID: readonly { id: string; layout: ResultLayout; placement: ResultPlacement }[] = [
  { id: 'pl06', layout: 'across', placement: 'full' },
  { id: 'pl07', layout: 'across', placement: 'lower' },
  { id: 'pl08', layout: 'across', placement: 'side' },
  { id: 'pl09', layout: 'up', placement: 'full' },
  { id: 'pl10', layout: 'up', placement: 'lower' },
  { id: 'pl11', layout: 'up', placement: 'side' },
  { id: 'pl12', layout: 'donut', placement: 'full' },
  { id: 'pl13', layout: 'donut', placement: 'lower' },
  { id: 'pl14', layout: 'donut', placement: 'side' },
];

/** The rating boards (audience-question-types D5): the columns layout drawn for a scale, with its
 *  average, as a lower third and full screen. */
export const RATING_BOARD_GRID: readonly { id: string; placement: ResultPlacement }[] = [
  { id: 'pl15', placement: 'lower' },
  { id: 'pl16', placement: 'full' },
];

/** The quiz result boards (D5, AC-4): the bars layout with the correct option marked after the
 *  reveal and its share right, as a lower third and full screen. */
export const QUIZ_BOARD_GRID: readonly { id: string; placement: ResultPlacement }[] = [
  { id: 'pl17', placement: 'lower' },
  { id: 'pl18', placement: 'full' },
];

export const RESULT_BOARDS_CATALOG: TemplateVariant[] = [
  ...RESULT_BOARD_GRID.map((g) => resultBoard(g.id, g.layout, g.placement)),
  ...RATING_BOARD_GRID.map((g) => resultBoard(g.id, 'up', g.placement, 'rating')),
  ...QUIZ_BOARD_GRID.map((g) => resultBoard(g.id, 'across', g.placement, 'quiz')),
];

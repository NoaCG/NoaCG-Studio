// TICKER — the type that has to advance BY ITSELF, which is what makes it the interesting one.
//
// The reference formats want a ticker in 8 of 60, but its real job here is to prove that a
// graphic can move without an operator: items cycle on a timer, and the operator can still
// take hold of it.
//
// Why this type is a ROTATOR and not the classic scrolling marquee: a timer arms when its
// state's entry timeline ends, and a marquee's timeline never ends (it is an endless
// repeat). Verified against GSAP directly — a call scheduled at an endless timeline's
// duration never fires — and now guarded by validateMachine, so the mistake reports itself
// rather than producing a ticker that silently sits still.
//
// So the machine IS the cycle: each beat slides one item out and the next one in with real,
// editable keyframes, and a zero-duration call advances the index. The index stays runtime
// data — never a state per item, which is the model's "parameterize with data" rule at its
// most literal. The marquee remains a catalog variant with no machine, unchanged.

import { paletteById } from '../../model/wizard';
import { tk07 } from '../tickers/tk07';
import { tk08 } from '../tickers/tk08';
import { tk09 } from '../tickers/tk09';
import { tk10 } from '../tickers/tk10';
import { tk18 } from '../tickers/tk18';
import { tk19 } from '../tickers/tk19';
import { tk21, TK21_ITEMS_SAMPLE } from '../tickers/tk21';
import type { GraphicType, TypeTimeline } from './graphicType';

const ITEMS_SAMPLE = [
  'Welcome to tonight’s live show',
  'Guest lineup announced for next week',
  'Send your questions with #ontheair',
  'Tickets for the summer tour are on sale now',
].join('\n');

/** How long each item holds before the next one takes over (speed-relative seconds). */
const HOLD = 3.2;

/** One change of item: the showing item lifts away, the next one rises in its place. The swap
 *  happens at the midpoint, while nothing is visible. */
const BEAT: TypeTimeline = {
  name: 'Advance',
  duration: 0.6,
  ease: 'in',
  calls: [
    { time: 0, call: 'tickerStartChange' },
    { time: 0.3, call: 'tickerShowNext' },
  ],
  layers: {
    track: {
      y: [
        { time: 0, value: 0 },
        { time: 0.3, value: -18 },
        { time: 0.3, value: 18 },
        { time: 0.6, value: 0 },
      ],
      opacity: [
        { time: 0, value: 1 },
        { time: 0.3, value: 0 },
        { time: 0.6, value: 1 },
      ],
    },
  },
};

export const tickerType: GraphicType = {
  id: 'ticker',
  name: 'Ticker',
  description: 'A strip that cycles through its items on its own, pausable on air.',
  frequency: 8,
  structure: {
    prefix: 'ticker',
    category: 'ticker',
    parts: [
      { id: 'box', selector: '.ticker-box', kind: 'panel', required: true },
      { id: 'track', selector: '#ticker-track', kind: 'block', required: true },
    ],
  },
  fields: [
    { key: 'items', label: 'Ticker items', kind: 'lines', value: ITEMS_SAMPLE, role: 'line' },
    { key: 'label', label: 'Label', kind: 'text', value: 'ON AIR', role: 'line' },
  ],
  machine: {
    main: {
      branches: [
        {
          id: 'advance',
          name: 'Next item',
          timeline: BEAT,
          edges: [
            // On air, wait, then start cycling — no operator input at all.
            { from: { waypoint: 0 }, to: 'advance', trigger: 'timer', after: HOLD },
            // Then keep going: a self-transition replays the beat for as long as it runs.
            { from: 'advance', to: 'advance', trigger: 'timer', after: HOLD },
            // The operator can always jump ahead, from the first item and from every later one;
            // the wait for the following item starts again.
            { from: { waypoint: 0 }, to: 'advance', trigger: 'operator', event: 'skip' },
            { from: 'advance', to: 'advance', trigger: 'operator', event: 'skip' },
          ],
        },
        {
          // Nothing moves: its one call puts up the item a change was bringing in, if Pause was
          // pressed in the middle of one. Pausing IS entering it — the machine cancels
          // the armed timer on the way out of the cycling state, and nothing re-arms it.
          id: 'paused',
          name: 'Paused',
          timeline: {
            name: 'Pause',
            duration: 0.01,
            ease: 'in',
            calls: [{ time: 0, call: 'tickerFinishChange' }],
            layers: {},
          },
          edges: [
            { from: { waypoint: 0 }, to: 'paused', trigger: 'operator', event: 'pause' },
            { from: 'advance', to: 'paused', trigger: 'operator', event: 'pause' },
            { from: 'paused', to: 'advance', trigger: 'operator', event: 'resume' },
          ],
        },
        {
          // Next item while paused: the same beat, and no timer, so the ticker stays paused.
          id: 'paused-next',
          name: 'Paused on next item',
          timeline: BEAT,
          edges: [
            { from: 'paused', to: 'paused-next', trigger: 'operator', event: 'skip' },
            { from: 'paused-next', to: 'paused-next', trigger: 'operator', event: 'skip' },
            { from: 'paused-next', to: 'advance', trigger: 'operator', event: 'resume' },
          ],
        },
      ],
    },
  },
  controls: [
    { event: 'pause', label: 'Pause', section: 'Ticker', order: 1 },
    { event: 'resume', label: 'Resume', section: 'Ticker', order: 2 },
    { event: 'skip', label: 'Next item', section: 'Ticker', order: 3 },
  ],
  capabilities: {
    maxLines: 2,
    logo: 'none',
    // Only the rotate preset can carry this machine: the other two animate forever, and a
    // timer never arms on a timeline that never ends.
    animationPresets: ['ticker-rotate'],
    defaultZone: 'bottom-center',
  },
  designs: [
    {
      // A design of its OWN rather than the marquee's: promoting tk05 would have turned the
      // house news wire into a rotator, and the marquee is a graphic people chose on purpose.
      id: 'tk07',
      name: 'House Rotator',
      description: 'The house strip, one story at a time — timed, and pausable on air.',
      styleTag: 'noacg',
      palette: paletteById('noacg'),
      fontId: 'space-grotesk',
      // The house wire's own copy. Without these the wizard offered the type's generic
      // "Welcome to tonight's live show" while the graphic renders the newsroom lines it was
      // written around.
      samples: {
        items: [
          'Parliament passes 2026 budget after all-night session',
          'Central bank holds rate at 3.25%',
          'National team qualifies for the final',
          'Storm warning issued for the coast',
        ].join('\n'),
        label: 'News',
      },
      create: (_type, options) => tk07.create(options),
    },
    {
      // Designed FOR this cell as a rotator. tk01 / tk02 / tk03 are NOT promotable here, for the
      // same reason tk05 is not: they are classic MARQUEES (or, in tk03's case, a flip whose
      // items stack absolutely). This type's machine cycles on a timer armed at the end of the
      // entry timeline — a marquee's measured, endlessly repeating motion never reaches that
      // point, so the cycle would silently never fire. validateMachine catches it. So the
      // glass / sport / minimal rotators are DESIGNED as rotators — each a strip that holds one
      // story long enough to read, the sibling of its family's lower third.
      id: 'tk08',
      name: 'Glass Rotator',
      description: 'A frosted strip that holds one story at a time — timed, and pausable on air.',
      styleTag: 'glass',
      palette: paletteById('frost'),
      fontId: 'manrope',
      // Its items match the type's default; only its label differs.
      samples: { label: 'NOW' },
      create: (_type, options) => tk08.create(options),
    },
    {
      id: 'tk09',
      name: 'Sport Rotator',
      description: 'A dark rail with a leaning accent chip, holding one story at a time — pausable on air.',
      styleTag: 'sport',
      palette: paletteById('volt'),
      fontId: 'oswald',
      samples: {
        items: [
          'HOME SIDE TAKES THE LEAD IN THE 62ND MINUTE',
          'SUBSTITUTION: NUMBER 9 ON FOR NUMBER 11',
          'YELLOW CARD SHOWN FOR A LATE CHALLENGE',
          'FIVE MINUTES OF STOPPAGE TIME SIGNALLED',
        ].join('\n'),
        label: 'LIVE',
      },
      create: (_type, options) => tk09.create(options),
    },
    {
      id: 'tk10',
      name: 'Wire Rotator',
      description: 'A quiet strip that holds one story at a time, split by a thin accent keyline.',
      styleTag: 'minimal',
      palette: paletteById('ivory'),
      fontId: 'inter',
      samples: {
        items: [
          'Markets close higher for a third straight session',
          'Central bank signals no change to rates this quarter',
          'Unemployment holds steady at a four-year low',
          'Energy prices ease as supply concerns fade',
        ].join('\n'),
        label: 'NEWS',
      },
      create: (_type, options) => tk10.create(options),
    },
    {
      id: 'tk21',
      name: 'Editorial Desk',
      description: 'A printed news strip that holds one story at a time beside a fine rule.',
      styleTag: 'editorial',
      palette: paletteById('vermilion'),
      fontId: 'archivo',
      samples: {
        items: TK21_ITEMS_SAMPLE,
        label: 'THE EVENING DESK',
      },
      animationPresets: ['ticker-rotate'],
      defaultZone: 'bottom-center',
      create: (_type, options) => tk21.create(options),
    },
    {
      // A SECOND noacg rotator, and a deliberate one. tk07 rotates a newsroom's stories;
      // this one rotates public advisories, which is the same machine doing a different job —
      // bigger type, no travel to catch a word in, and a strip sized so a wrapped notice is
      // normal rather than an accident. Packs resolve a family to its FIRST design, so tk07
      // stays the noacg cell and this is an explicit choice in the browse grid.
      id: 'tk19',
      name: 'Advisory Rotator',
      description: 'Public advisories one at a time — timed, holdable, and read in full.',
      styleTag: 'noacg',
      palette: paletteById('noacg'),
      fontId: 'space-grotesk',
      samples: {
        items: [
          'Residents of the harbour district should stay indoors until further notice',
          'The coast road is closed between the ferry terminal and the north pier',
          'Emergency shelters are open at the sports hall and the community centre',
          'Keep emergency lines free — call 116 117 for health advice',
        ].join('\n'),
        label: 'Advisory',
      },
      semantics:
        'Its lines carry public advisories rather than a programme’s stories, but the graphic ' +
        'is the same one: a strip that holds one item at a time on its own timer and answers ' +
        'to pause / resume / next. The type is the behaviour; the copy is the design’s.',
      create: (_type, options) => tk19.create(options),
    },
    {
      id: 'tk18',
      name: 'Status Rotator',
      description: 'Service statuses one at a time — timed, pausable, and split into a name column.',
      styleTag: 'minimal',
      palette: paletteById('ivory'),
      fontId: 'inter',
      samples: {
        items: [
          'Northern line: delays of up to 20 minutes',
          'Harbour ferry: running to timetable',
          'Airport shuttle: suspended until 14:00',
          'City buses: running to timetable',
        ].join('\n'),
        label: 'Service status',
      },
      semantics:
        'A second minimal rotator beside tk10: same machine, but its items carry a KICKER ' +
        '(docs/TICKERS.md) the design draws as a name column, which is a different graphic to ' +
        'an operator even though it is the same type underneath.',
      create: (_type, options) => tk18.create(options),
    },
  ],
};

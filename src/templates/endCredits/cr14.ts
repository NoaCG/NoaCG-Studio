// cr14 "Team Roll" - the student-production roll: a logo opens it, every team in bold capitals
// over its people at the SAME size, and the closing logo rolls up behind the last name and stops
// in the middle of the frame. Nothing else: one white column on the programme background.
//
// Two things set it apart from cr01 Classic Roll. A team and its people are one size, told apart
// by weight alone, so the roll reads as one even column. And both marks belong to the list: the
// opening logo leaves with the first teams, and the closing one arrives at the list's own pace
// rather than as a separate beat (creditsRoll's ride-end, creditsMotion.ts).

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { defineCreditsVariant } from './shared';

// Written the way a production's own text file arrives: a team in capitals, its people beneath,
// a blank line before the next team. With no colon anywhere, capitals mark the team
// (parseCredits in shared.ts, docs/END_CREDITS.md). "Team:" with a colon reads the same.
const SAMPLE = [
  'HOST',
  'Alex Rivera',
  '',
  'CAMERA OPERATORS',
  'Jonas Berg',
  'Lena Fors',
  'Petri Salo',
  '',
  'SOUND',
  'Maria Santos',
  '',
  'PRODUCER',
  'Sam Chen',
].join('\n');

export const cr14: TemplateVariant = defineCreditsVariant(
  {
    id: 'cr14',
    category: 'end-credits',
    name: 'Team Roll',
    styleTag: 'minimal',
    description: 'Opening logo, teams in bold capitals over their people, and a closing logo that rolls up and stops.',
    maxLines: 2,
    suggestedLines: [
      { title: 'Credits', sample: SAMPLE },
      { title: 'Year / copyright', sample: '2026' },
    ],
    // Both marks hang off the one logo capability: switching it off removes the start AND the
    // end logo fields, and the roll is the list alone.
    logo: 'optional',
    defaultLogo: true,
    animationPresets: ['credits-roll'],
    defaultPalette: paletteById('ivory'),
    defaultFontId: 'manrope',
    defaultZone: 'mid-center',
  },
  {
    name: 'Team Roll',
    description:
      'A production roll in one even white column: the show logo first, then every team in ' +
      'bold capitals over the people in it, team and names at one size, and a closing logo ' +
      'that rolls up behind the last name and stops in the middle of the frame. Paste the list ' +
      'from a text file - a line in capitals is a team.',
    uicolor: '1',
  },
  (o) => ({
    startLogo: true,
    html: `    <!-- Team Roll structure: one masked viewport; rebuildCredits() fills the track with the
         opening logo, the teams, and the closing logo. "credits-box--ride-end" makes the closing
         logo roll up with the list and stop in the middle (creditsRoll). -->
    <div class="credits-box credits-box--ride-end"><div id="credits-track"></div></div>`,
    css: `/* The viewport - the whole frame's height, so the list enters at the bottom edge and the
   closing logo stops in the frame's middle. */
.credits-box {
  width: calc(1700px * var(--scale));   /* wide enough for a long team name on one line */
  height: calc(1080px * var(--scale));  /* the full frame: rows appear at the very bottom */
  overflow: hidden;                    /* the mask */
}

/* The track - every row lives here; the roll moves it. */
#credits-track {
  text-align: center;                  /* one centred column */
  will-change: transform;
}

/* The opening logo, drawn above the first team. Big on purpose: it is the show's title card. */
.credits-start {
  padding-bottom: calc(150px * var(--scale));  /* air between the logo and the first team */
}

/* Both logos have a FIXED height, so the list is as long before a picture has loaded as after:
   SPX sends the data and takes at once, and the roll measures where the closing logo stops at
   that moment. A mark of another shape is fitted inside the box, never stretched. */
.credits-start-logo {
  height: calc(450px * var(--scale));      /* the opening mark's height */
  width: auto;
  max-width: calc(900px * var(--scale));   /* a wide mark fits inside this width */
  object-fit: contain;
  display: block;
  margin: 0 auto;
}

/* One section per blank-line block of the pasted list. Between sections: one empty line. */
.credits-page + .credits-page {
  margin-top: calc(86px * var(--scale));
}

/* A team and its people - one block, no gap inside it but the line spacing. */
.credits-group + .credits-group {
  margin-top: calc(86px * var(--scale));   /* a team written straight after the last one's names */
}

/* Team and name share one size and one line height; weight alone tells them apart. */
.credits-role,
.credits-name,
.credits-entry,
.credits-heading {
  font-size: calc(72px * var(--scale) * var(--type-scale));
  line-height: 1.2;                    /* 86px at the authored size - the roll's one line step */
  color: var(--text-color);
  overflow-wrap: break-word;           /* a very long unbroken name breaks rather than overflows */
}

.credits-role,
.credits-heading {
  font-weight: 800;                    /* the team: ExtraBold */
  text-transform: uppercase;           /* a team typed "Camera:" still reads as a team */
}

.credits-name,
.credits-entry {
  font-weight: 600;                    /* the people: SemiBold */
}

/* The end block - the closing logo, then the year. It rolls up behind the last name and stops
   with its middle in the middle of the frame. */
.credits-end {
  padding-top: calc(200px * var(--scale));     /* the gap after the last name */
}

${o.logoEnabled ? `.credits-logo {
  height: calc(140px * var(--scale));      /* fixed, like the opening mark (see above) */
  width: auto;
  max-width: calc(600px * var(--scale));
  object-fit: contain;
  display: block;
  margin: 0 auto;
}

/* Logo placeholder - shown until a logo is picked. */
.credits-logo-slot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(400px * var(--scale));
  height: calc(140px * var(--scale));
  border: 1px dashed var(--text-dim);
  font-size: calc(22px * var(--scale) * var(--type-scale));
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--text-dim);
}` : ''}

/* The year - under the closing logo, in the names' voice. Empty draws nothing. */
.credits-year {
  margin-top: calc(40px * var(--scale));
  font-size: calc(48px * var(--scale) * var(--type-scale));
  font-weight: 600;
  color: var(--text-color);
}

.credits-year:empty {
  display: none;
}`,
    rowBuilderJs: `// ── Team Roll row builders - rebuildCredits() calls these ──

// renderStartBlock(logoSrc): the opening logo above the first team. No logo picked draws
// nothing, so a show without an opening mark simply starts on its first team.
function renderStartBlock(logoSrc) {
  if (!logoSrc) return '';
  return '<div class="credits-start"><img class="credits-start-logo" src="' + logoSrc + '" alt="Logo"></div>';
}

// renderCreditGroup(group): a team in capitals, and every person in it on a line of their own.
function renderCreditGroup(group) {
  var names = '';
  group.names.forEach(function (name) {
    names += '<div class="credits-name">' + name + '</div>';
  });
  return '<div class="credits-group">' +
           '<div class="credits-role">' + group.role + '</div>' +
           names +
         '</div>';
}

// renderCreditRow(entry): a heading, or a line belonging to no team (a closing "2026").
function renderCreditRow(entry) {
  if (entry.type === 'heading') return '<div class="credits-heading">' + entry.text + '</div>';
  if (entry.type === 'entry') return '<div class="credits-entry">' + entry.text + '</div>';
  return renderCreditGroup({ role: entry.role, names: [entry.name] });
}

// renderEndBlock(yearHtml${o.logoEnabled ? ', logoSrc' : ''}): the closing logo and the year.
function renderEndBlock(yearHtml${o.logoEnabled ? ', logoSrc' : ''}) {${o.logoEnabled ? `
  var logo = logoSrc
    ? '<img class="credits-logo" src="' + logoSrc + '" alt="Logo">'
    : '<div class="credits-logo-slot">Your logo</div>';` : `
  var logo = '';`}
  return '<div class="credits-end">' + logo + '<div class="credits-year">' + yearHtml + '</div></div>';
}`,
  }),
);

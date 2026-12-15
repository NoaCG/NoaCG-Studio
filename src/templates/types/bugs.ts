// The two persistent BUG types — small marks that sit on screen while other graphics come
// and go. Neither needs a state machine: a bug's whole job is to persist, stop() removes it,
// and the derived linear machine already describes that exactly.

import { paletteById } from '../../model/wizard';
import { bug01 } from '../cornerBug/bug01';
import { bug02 } from '../cornerBug/bug02';
import { bug03 } from '../cornerBug/bug03';
import { bug04 } from '../cornerBug/bug04';
import { lt14 } from '../lowerThirds/lt14';
import { lt16 } from '../lowerThirds/lt16';
import { lt17 } from '../lowerThirds/lt17';
import { lt18 } from '../lowerThirds/lt18';
import type { GraphicType } from './graphicType';

/** SPONSOR / LOGO BUG — 37 of the 60 reference formats want one (sponsor bug, partner logo,
 *  brand bug, logo strip). Second only to the lower third. */
export const sponsorBugType: GraphicType = {
  id: 'sponsor-bug',
  name: 'Sponsor bug',
  description: 'A logo and a caption, parked in a corner for as long as the segment runs.',
  frequency: 37,
  structure: {
    prefix: 'corner-bug',
    category: 'corner-bug',
    parts: [
      { id: 'box', selector: '.corner-bug-box', kind: 'panel', required: true },
      { id: 'caption', selector: '#f0', kind: 'line', required: true },
    ],
  },
  fields: [
    { key: 'caption', label: 'Caption', kind: 'text', value: 'On Air', role: 'line' },
    // The logo compiles LAST — the shared slot derives its id from the count of everything else.
    { key: 'logo', label: 'Logo', kind: 'image', value: '', role: 'logo' },
  ],
  machine: {},
  controls: [],
  capabilities: {
    maxLines: 1,
    logo: 'built-in',
    animationPresets: ['fade', 'slide-up', 'blur-in', 'pop-spring'],
    defaultZone: 'top-left',
  },
  designs: [
    {
      id: 'bug02',
      name: 'House Clock',
      description: 'The NoaCG house bug: the mark over a mono caption and a live accent clock.',
      styleTag: 'noacg',
      palette: paletteById('noacg'),
      fontId: 'space-grotesk',
      // The house bug rises into its corner; the type's list leads with a plain fade.
      animationPresets: ['slide-up', 'blur-in', 'pop-spring', 'fade', 'slide-down', 'flip-3d'],
      create: (_type, options) => bug02.create(options),
    },
    {
      id: 'bug01',
      name: 'Glass Mark',
      description: 'A small frosted tile with a logo slot and a tiny caption — the persistent on-air mark.',
      styleTag: 'glass',
      palette: paletteById('frost'),
      fontId: 'manrope',
      // This type declares "On Air" (bug02's caption); bug01 has always suggested "LIVE".
      samples: { caption: 'LIVE' },
      // The frosted tile resolves out of a blur — that IS the glass entrance.
      animationPresets: ['blur-in', 'pop-spring', 'slide-up', 'fade', 'slide-down', 'flip-3d'],
      // Drawn for the top-right safe area; the house bug is the one that sits top-left.
      defaultZone: 'top-right',
      create: (_type, options) => bug01.create(options),
    },
    {
      // Designed FOR this cell, not promoted: no sport corner bug existed. A solid slab with
      // the accent fused to its left edge — the corner-scale sibling of lt05/lt06.
      id: 'bug03',
      name: 'Slab Bug',
      description: 'A solid slab with a chunky accent edge, holding a logo and a heavy caps caption.',
      styleTag: 'sport',
      palette: paletteById('volt'),
      fontId: 'oswald',
      samples: { caption: 'LIVE' },
      animationPresets: ['pop-spring', 'slide-up', 'slide-down', 'fade', 'blur-in', 'flip-3d'],
      defaultZone: 'top-right',
      create: (_type, options) => bug03.create(options),
    },
    {
      // Designed FOR this cell: the panel-free minimal bug — a logo over a short accent
      // underline and a tiny caption, the sibling of lt01 Hairline / lt02 Underline.
      id: 'bug04',
      name: 'Hairline Bug',
      description: 'A panel-free logo mark over a short accent underline and a tiny caps caption.',
      styleTag: 'minimal',
      palette: paletteById('signal'),
      fontId: 'inter',
      samples: { caption: 'LIVE' },
      animationPresets: ['fade', 'slide-up', 'slide-down', 'blur-in', 'flip-3d'],
      defaultZone: 'top-right',
      create: (_type, options) => bug04.create(options),
    },
  ],
};

/** SOCIAL HANDLE BUG — 17 of the 60 formats ask for handles or a hashtag on screen, and
 *  nothing in the catalog was shaped for it. The one genuinely NEW type of the set, which
 *  makes it the honest measure of what a type costs: a field list and a design. */
export const socialBugType: GraphicType = {
  id: 'social-bug',
  name: 'Social handle',
  description: 'A handle and its platform, small and persistent — the follow-me mark.',
  frequency: 17,
  structure: {
    prefix: 'lower-third',
    category: 'lower-third',
    parts: [
      { id: 'accent', selector: '.lower-third-accent', kind: 'accent', required: true },
      { id: 'box', selector: '.lower-third-box', kind: 'panel', required: true },
      { id: 'handle', selector: '#f0', kind: 'line', required: true },
      { id: 'platform', selector: '#f1', kind: 'line', required: true },
    ],
  },
  fields: [
    { key: 'handle', label: 'Handle', kind: 'text', value: '@noacg', role: 'line' },
    // Platform stays free TEXT, not a dropdown: platforms are open-ended, and the field policy
    // keeps dropdowns for genuinely constrained choices.
    { key: 'platform', label: 'Platform', kind: 'text', value: 'INSTAGRAM', role: 'line' },
  ],
  machine: {},
  controls: [],
  capabilities: {
    maxLines: 2,
    // A SOCIAL BUG TAKES A MARK - and of all the types that declined one this is the oddest,
    // because the graphic's whole job is to say WHOSE handle this is. It is drawn on the
    // lower-third chassis, so the shared assembler already injects the slot BESIDE the words on
    // `logoEnabled` (the strap rule: a strap spends width, never height) - nothing to teach here,
    // unlike the countdown and the holding screen (docs/MARK_CAPABILITY_AUDIT.md, 2026-08-21).
    //
    // The type PERMITS; each design says whether it draws one. All four decline today, for the
    // honest reason: they are compact strips authored around two lines, and placing a mark in one
    // is a drawing decision nobody has made.
    logo: 'optional',
    animationPresets: ['slide-up', 'fade', 'line-reveal', 'mask-wipe', 'blur-in'],
    defaultZone: 'bottom-right',
  },
  designs: [
    {
      id: 'lt14',
      // DECLINES, measured: a mark makes this strip 6% taller and a strap may not spend height.
      // See lt14.ts for the numbers and what opting in would take.
      logo: 'none',
      name: 'House Handle',
      description: 'The house social mark: compact void strip, amber bar, mono platform label.',
      styleTag: 'noacg',
      palette: paletteById('noacg'),
      fontId: 'space-grotesk',
      create: (_type, options) => lt14.create(options),
    },
    {
      // Designed FOR this cell. No general lower third can be PROMOTED here, and the reason is
      // worth stating because nothing structural stops it: this type shares the lower-third
      // prefix, category, parts AND field count, so lt01 and lt05 compiled cleanly and passed
      // every shape check. They are still the wrong graphic — their fields mean name/title, not
      // handle/platform, and promotion replaces a catalog variant BY ID, so claiming lt01 would
      // turn the catalog's default lower third into a handle bug. So the glass/sport/minimal
      // handles are DESIGNED as compact handle strips instead — small siblings of the lower
      // thirds in each family, each carrying a real accent element this type requires.
      id: 'lt16',
      // AUTHORED WITHOUT A MARK. The type permits one and the strap chassis would place it
      // beside the words; nobody has drawn it into this compact strip yet.
      logo: 'none',
      name: 'Glass Handle',
      description: 'A compact frosted social strip: a handle over its platform, led by an accent dot.',
      styleTag: 'glass',
      palette: paletteById('frost'),
      fontId: 'manrope',
      samples: { handle: '@lunamakes', platform: 'INSTAGRAM' },
      animationPresets: ['blur-in', 'pop-spring', 'fade', 'slide-down', 'flip-3d'],
      create: (_type, options) => lt16.create(options),
    },
    {
      id: 'lt17',
      // AUTHORED WITHOUT A MARK. The type permits one and the strap chassis would place it
      // beside the words; nobody has drawn it into this compact strip yet.
      logo: 'none',
      name: 'Sport Handle',
      description: 'A compact sport strip with an accent edge — a handle in heavy caps over its platform.',
      styleTag: 'sport',
      palette: paletteById('volt'),
      fontId: 'oswald',
      samples: { handle: '@TEAMVOLTA', platform: 'TIKTOK' },
      animationPresets: ['slide-up', 'mask-wipe', 'fade', 'slide-down', 'flip-3d'],
      create: (_type, options) => lt17.create(options),
    },
    {
      id: 'lt18',
      // AUTHORED WITHOUT A MARK. The type permits one and the strap chassis would place it
      // beside the words; nobody has drawn it into this compact strip yet.
      logo: 'none',
      name: 'Line Handle',
      description: 'A panel-free social mark: a handle over its platform beside a thin accent hairline.',
      styleTag: 'minimal',
      palette: paletteById('signal'),
      fontId: 'inter',
      samples: { handle: '@marcuschen', platform: 'YOUTUBE' },
      animationPresets: ['line-reveal', 'slide-up', 'fade', 'slide-down', 'flip-3d'],
      create: (_type, options) => lt18.create(options),
    },
  ],
};

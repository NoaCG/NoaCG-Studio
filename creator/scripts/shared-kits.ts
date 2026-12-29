// NoaCG's kits as data: which graphics each one starts with. The graphics themselves are made by
// `noacg scaffold`'s own route, by type and design. The sets of NoaCG's own events are packs on
// noacg.studio, and one Excel file fills all graphics of a set. scripts/build-shared.mjs runs this.
import boundary from '../../public/packs/boundary.noacgpack.json';
import duelCup from '../../public/packs/duel-cup.noacgpack.json';
import electionNight from '../../public/packs/election-night.noacgpack.json';
import homeGround from '../../public/packs/home-ground.noacgpack.json';
import fullCourt from '../../public/packs/full-court.noacgpack.json';
import homeIce from '../../public/packs/home-ice.noacgpack.json';
import newsroom from '../../public/packs/newsroom.noacgpack.json';
import squadCup from '../../public/packs/squad-cup.noacgpack.json';
import toonCup from '../../public/packs/toon-cup.noacgpack.json';
import eveningTalk from '../../public/packs/evening-talk.noacgpack.json';
import { paletteById } from '../../src/model/wizard';
import { PACKS, resolvePack } from '../../src/templates/packs';
import { emitAnimRegion } from '../../src/templates/shared/animRuntime';
import { clockRuntimeJs } from '../../src/templates/shared/clock';
import { typeById } from '../../src/templates/types/registry';

/** The kits that look best stand first. */
const BEST = ['sticker-quiz', 'showtime-quiz', 'arcade-quiz', 'election'];
const rank = ({ id }: { id: string }) => (BEST.includes(id) ? BEST.indexOf(id) : BEST.length);

const notConnected = (publisher: string) => `Drawn by NoaCG. Not connected to or endorsed by ${publisher}.`;
/** Each with the place of its Excel file, as in src/control/kitSheets.ts. An `id` where a kit has the set's already. */
const SETS = [
  { id: 'news-desk', set: 'newsroom', pack: newsroom },
  { set: 'duel-cup', pack: duelCup, sheet: 'duel-cup/cup-sheet', note: notConnected('Blizzard Entertainment') },
  { set: 'toon-cup', pack: toonCup, sheet: 'duel-cup/cup-sheet', note: notConnected('Blizzard Entertainment') },
  { set: 'evening-talk', pack: eveningTalk },
  { set: 'squad-cup', pack: squadCup, sheet: 'squad-cup/squad-sheet', note: notConnected('Valve') },
  { set: 'election-night', pack: electionNight, sheet: 'election-night/election-night-sheet' },
  { set: 'home-ground', pack: homeGround, sheet: 'home-ground/home-ground-sheet' },
  { set: 'full-court', pack: fullCourt, sheet: 'full-court/full-court-sheet' },
  { set: 'home-ice', pack: homeIce, sheet: 'home-ice/home-ice-sheet' },
  { set: 'boundary', pack: boundary, sheet: 'boundary/boundary-sheet' },
];
const sets = SETS.map(({ set, id = set, pack, sheet, note }) => ({
  id, name: pack.name, description: pack.description, set, sheet, ...(note && { note }),
  graphics: pack.graphics.map(({ name, type }) => ({ type, design: `${set}/${name}`, name, starter: true })),
}));

const made = [...PACKS].sort((a, b) => rank(a) - rank(b)).map((pack) => {
  // As the wizard does it: the kit's colors only where they are drawn for its designs.
  const palette = pack.paletteId && paletteById(pack.paletteId).styleTags.includes(pack.family) ? pack.paletteId : undefined;
  const graphics = resolvePack(pack).map(({ typeId, designId }) => ({ type: typeId, design: designId, name: typeById(typeId)!.name, starter: pack.starter.includes(typeId) }));
  // The starter's own order first: its first graphic is the picture of the kit.
  const place = (one: { type: string }) => (pack.starter.includes(one.type) ? pack.starter.indexOf(one.type) : pack.starter.length);
  return { id: pack.id, name: pack.name, description: pack.description, ...(palette && { palette }), graphics: graphics.sort((a, b) => place(a) - place(b)) };
});
export const kits = [...made.slice(0, BEST.length), ...sets, ...made.slice(BEST.length)];

/** What the graphics of Basics (../src/basics) take from NoaCG as it is: the code that plays an
 *  animation, with a place for the graphic's own, and the countdown of its starting screen. */
export const basics = {
  'animation.js': `${emitAnimRegion({ version: 2, root: '', steps: [] }).replace(/^var NOACG_ANIM = \{[\s\S]*?^\};$/m, '/* ANIMATION DATA */')}\n`,
  'clock.js': `${clockRuntimeJs('starting-soon', 'f2').trim()}\n`,
};

// NoaCG's kits as data: which graphics each one starts with. The graphics themselves are made by
// `noacg scaffold`'s own route, by type and design. scripts/build-shared.mjs runs this.
import { paletteById } from '../../src/model/wizard';
import { PACKS, resolvePack } from '../../src/templates/packs';
import { typeById } from '../../src/templates/types/registry';

/** The kits that look best stand first. */
const BEST = ['sticker-quiz', 'showtime-quiz', 'arcade-quiz', 'election'];
const rank = ({ id }: { id: string }) => (BEST.includes(id) ? BEST.indexOf(id) : BEST.length);

export const kits = [...PACKS].sort((a, b) => rank(a) - rank(b)).map((pack) => {
  // As the wizard does it: the kit's colors only where they are drawn for its designs.
  const palette = pack.paletteId && paletteById(pack.paletteId).styleTags.includes(pack.family) ? pack.paletteId : undefined;
  const graphics = resolvePack(pack).map(({ typeId, designId }) => ({ type: typeId, design: designId, name: typeById(typeId)!.name, starter: pack.starter.includes(typeId) }));
  // The starter's own order first: its first graphic is the picture of the kit.
  const place = (one: { type: string }) => (pack.starter.includes(one.type) ? pack.starter.indexOf(one.type) : pack.starter.length);
  return { id: pack.id, name: pack.name, description: pack.description, ...(palette && { palette }), graphics: graphics.sort((a, b) => place(a) - place(b)) };
});

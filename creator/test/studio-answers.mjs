// Stand-in answers of NoaCG Studio for the journey in window.mjs: nothing is sent anywhere. They take the
// place of the `noacg` command, so that the rest is the real thing.
// "Late show" is there already and has the first graphic with one more field. "Live show" is published.
// Any other name is a new production.
import fs from 'node:fs';
import path from 'node:path';
import { Studio } from '../src/studio.mjs';

export const THERE = 'Late show';
export const LIVE = 'Live show';

/** As Studio names them: by the title of the graphic. */
const titled = { 'lower-third': 'Strap', reporter: 'Reporter', upright: 'Reporter upright', table: 'Table' };

const rundownIn = (args) => { const at = args.indexOf('--rundown'); return at < 0 ? [] : JSON.parse(fs.readFileSync(args[at + 1], 'utf8')).cues ?? []; };
/** The rundown's cues of these graphics in its order, then one for each graphic that it does not name. */
function cuesOf(args, graphics) {
  const rows = rundownIn(args).filter(({ graphic }) => graphics.includes(graphic));
  return [...rows.map(({ graphic, label }) => ({ graphic, label })), ...graphics.filter((name) => !rows.some(({ graphic }) => graphic === name)).map((name) => ({ graphic: name, label: name }))];
}

/** @param {string} root what was added is written to studio.json there */
export function studioAnswers(root) {
  let signedIn = false;
  const is = { [THERE]: { id: 'p1', name: THERE, isNew: false }, [LIVE]: { id: 'p2', name: LIVE, isNew: false, published: true } };
  return new Studio({
    scratch: path.join(root, 'data', 'studio'),
    reach: async () => true,
    answer: async ([command, ...args], { onLine } = {}) => {
      if (command === 'whoami') return { ok: true, loggedIn: signedIn };
      if (command === 'login') { onLine('https://noacg.studio/app?agent=1'); signedIn = true; return { ok: true }; }
      if (command === 'productions') return args.length ? { ok: true, production: { graphics: [{ name: 'lower-third', fields: [{ id: 'f0', title: 'Name' }, { id: 'f9', title: 'Company' }] }] } } : { ok: true, productions: [{ name: 'Morning show', published: false }] };
      const at = args.indexOf('--production');
      const production = Object.values(is).find(({ id, name }) => [id, name].includes(args[at + 1])) ?? { name: args[at + 1], isNew: true };
      const repeat = args.includes('--update') ? 'update' : args.includes('--again') ? 'add' : null;
      if (!args.includes('--plan')) {
        const half = path.join(root, 'half.txt');
        if (fs.existsSync(half)) {
          fs.rmSync(half);
          return { ok: false, reason: 'unverified', production: { id: 'p1', name: THERE, url: 'https://noacg.studio' }, graphics: [{ id: 'g2', input: args[1], name: path.basename(args[1]) }], error: '"lower-third": NoaCG Studio did not answer. Done before it: "reporter". Run the same command again to finish the rest.' };
        }
        fs.writeFileSync(path.join(root, 'studio.json'), JSON.stringify({ production: production.name, repeat, graphics: args.slice(0, at), cues: rundownIn(args) }));
        return { ok: true, production: { name: production.name, url: 'https://noacg.studio' }, updated: repeat === 'update' ? [{ name: 'lower-third', dropped: ['f9'], alsoIn: ['Morning show'] }] : [] };
      }
      fs.writeFileSync(path.join(root, 'planned.txt'), production.name);
      const graphics = args.slice(0, at).map((folder) => path.basename(folder)).map((name, i) => ({
        name: titled[name] ?? name, poolName: name, layer: 20 + i,
        action: production.isNew || i ? 'add' : repeat ?? 'ask',
        ...(!production.isNew && !i && repeat === 'update' && { alsoIn: ['Morning show'] }),
      }));
      return {
        ...(!production.isNew && !repeat ? { ok: false, reason: 'already-there', error: 'It is there already.' } : { ok: true }),
        plan: {
          production, graphics,
          cues: cuesOf(args, graphics.filter((one) => one.action === 'add').map(({ name }) => name)),
          ...(!production.isNew && { position: { place: 'last', beside: 'Goodbye' } }),
          storage: { used: 0, limit: 50 * 1024 * 1024, adds: 0 },
        },
      };
    },
  });
}

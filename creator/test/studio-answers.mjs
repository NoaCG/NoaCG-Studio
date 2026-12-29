// Stand-in answers of NoaCG Studio for the journey in window.mjs: nothing is sent anywhere. They take the
// place of the `noacg` command, so that the rest is the real thing.
// "Late show" is there already and has the first graphic with one more field. "Live show" is published.
// Any other name is a new production, and it is there from then on.
import fs from 'node:fs';
import path from 'node:path';
import { readPreviewPackage } from '@noacg/cli/dist/preview/server.js';
import { rowsInStudio } from '../src/show.mjs';
import { Studio } from '../src/studio.mjs';
import { sameName } from '../src/where.mjs';

export const THERE = 'Late show';
export const LIVE = 'Live show';

/** @param {string} root what was added is written to studio.json there */
export function studioAnswers(root) {
  let signedIn = false;
  const is = { [THERE]: { id: 'p1', name: THERE, isNew: false }, [LIVE]: { id: 'p2', name: LIVE, isNew: false, published: true }, 'Morning show': { id: 'p3', name: 'Morning show', isNew: false } };
  return new Studio({
    scratch: path.join(root, 'data', 'studio'),
    reach: async () => true,
    answer: async ([command, ...args], { onLine } = {}) => {
      if (command === 'whoami') return { ok: true, loggedIn: signedIn, ...(signedIn && { url: 'https://noacg.studio', account: { id: 'a1', email: 'anna@example.org' }, key: { prefix: 'k' } }) };
      if (command === 'login') { onLine('https://noacg.studio/app?agent=1'); signedIn = true; return { ok: true }; }
      if (command === 'logout') { const was = signedIn; signedIn = false; return { ok: true, revoked: false, forgotten: was, ...(was && { source: 'file' }) }; }
      if (command === 'productions') return args.length ? { ok: true, production: { graphics: [{ name: 'lower-third', fields: [{ id: 'f0', title: 'Guest', type: 'textfield' }, { id: 'f9', title: 'Company' }] }], rundown: [{ graphic: 'lower-third', values: { f0: 'Maya' } }] } } : { ok: true, productions: Object.values(is).map(({ id, name, published = false }) => ({ id, name, published, updatedAt: '2026-12-27T10:00:00Z', ...(name === 'Morning show' && { team: 'Sports' }) })) };
      const at = args.indexOf('--production');
      if (at < 0) {
        const folders = args.filter((one) => path.isAbsolute(one));
        onLine('Saving under operation 00000000-0000-4000-8000-000000000000…');
        fs.writeFileSync(path.join(root, 'studio.json'), JSON.stringify({ production: null, repeat: args.includes('--again') ? 'add' : null, graphics: folders }));
        return { ok: true, graphics: folders.map((input, i) => ({ id: `l${i}`, input, name: path.basename(input) })) };
      }
      const production = Object.values(is).find(({ id, name }) => id === args[at + 1] || sameName(name, args[at + 1])) ?? { name: args[at + 1], isNew: true };
      const repeat = args.includes('--update') ? 'update' : args.includes('--again') ? 'add' : null;
      if (!args.includes('--plan')) {
        const half = path.join(root, 'half.txt');
        if (fs.existsSync(half)) {
          fs.rmSync(half);
          return { ok: false, reason: 'unverified', production: { id: 'p1', name: THERE, url: 'https://noacg.studio' }, graphics: [{ id: 'g2', input: args[1], name: path.basename(args[1]) }], error: '"lower-third": NoaCG Studio did not answer. Done before it: "reporter". Run the same command again to finish the rest.' };
        }
        fs.writeFileSync(path.join(root, 'studio.json'), JSON.stringify({ production: production.name, repeat, graphics: args.slice(0, at), cues: args.includes('--rundown') ? JSON.parse(fs.readFileSync(args[args.indexOf('--rundown') + 1], 'utf8')).cues : [] }));
        const { id } = is[production.name] ??= { id: `n${Object.keys(is).length}`, name: production.name, isNew: false };
        return { ok: true, production: { id, name: production.name, url: 'https://noacg.studio' }, graphics: args.slice(0, at).slice(repeat === 'update' ? 1 : 0).map((input, i) => ({ id: `${id}-${i}`, input, name: path.basename(input) })), updated: repeat === 'update' ? [{ name: 'lower-third', dropped: ['f9'], alsoIn: ['Morning show'] }] : [] };
      }
      fs.writeFileSync(path.join(root, 'planned.txt'), production.name);
      // With a running order the names are the real ones, because its rows go by them.
      const file = args.indexOf('--rundown');
      const rundown = file < 0 ? null : JSON.parse(fs.readFileSync(args[file + 1], 'utf8'));
      const titles = await Promise.all(args.slice(0, at).map(async (folder) => (await readPreviewPackage(folder)).name));
      const graphics = args.slice(0, at).map((folder, i) => (rundown ? titles[i] : path.basename(folder))).map((name, i) => ({
        name, poolName: name, layer: 20 + i,
        action: production.isNew || i ? 'add' : repeat ?? 'ask',
        ...(!production.isNew && !i && repeat === 'update' && { alsoIn: ['Morning show'] }),
      }));
      return {
        ...(!production.isNew && !repeat ? { ok: false, reason: 'already-there', error: 'It is there already.' } : { ok: true }),
        plan: {
          production, graphics,
          cues: production.isNew ? rowsInStudio(rundown ?? { cues: [] }, titles).map(({ graphic, label, duration, needs }) => ({ graphic, label, duration, needs })) : graphics.filter((one) => one.action === 'add').map(({ name }) => ({ graphic: name, label: name })),
          ...(!production.isNew && { position: { place: 'last', beside: 'Goodbye' } }),
          storage: { used: 0, limit: 50 * 1024 * 1024, adds: 0 },
        },
      };
    },
  });
}

// Stand-in answers of NoaCG Studio for the journey in window.mjs: nothing is sent anywhere.
// "Late show" is there already and has the first graphic. Any other name is a new production.
import fs from 'node:fs';
import path from 'node:path';

export const THERE = 'Late show';

/** @param {string} root what was added is written to studio.json there */
export function studioAnswers(root) {
  let signedIn = false;
  return {
    account: async () => ({ signedIn }),
    signIn: async (onPage) => { onPage('https://noacg.studio/app?agent=1'); signedIn = true; return { signedIn }; },
    plan: async ({ graphics, production, repeat }) => {
      const isNew = production !== THERE;
      const planned = graphics.map((name, i) => ({
        name, poolName: name, layer: 20 + i,
        action: isNew || i ? 'add' : { update: 'update', add: 'add' }[repeat] ?? 'ask',
        ...(!isNew && !i && { alsoIn: repeat === 'update' ? ['Morning show'] : [] }),
      }));
      const ask = !isNew && !repeat;
      return {
        ask, ...(ask && { error: 'It is there already.' }), leftOut: [],
        plan: {
          production: { name: production, isNew, published: !isNew }, graphics: planned,
          cues: planned.filter((one) => one.action === 'add').map(({ name }) => ({ graphic: name, label: name })),
          ...(!isNew && { position: { place: 'last', beside: 'Goodbye' } }),
          storage: { used: 0, limit: 50 * 1024 * 1024, adds: 0 },
        },
      };
    },
    add: async (asked) => {
      fs.writeFileSync(path.join(root, 'studio.json'), JSON.stringify(asked));
      return { ok: true, message: 'Added. Nothing is on air until you press Take.', production: asked.production, url: 'https://noacg.studio' };
    },
  };
}

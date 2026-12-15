// GET /api/me/profile (docs/work-specs/account-style-profile/spec.md AC-2): only a credential holding
// `profile:read` reads it, a key minted before it is told to log in again, the view is the profile
// the studio wrote, and a favourite is copied with its files.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createProfileHandler, MAX_FAVOURITE_COPY_CHARS, pickFavourite, profileView, type ProfileStore } from './profile.js';
import { memoryAgentAccessStore } from '../agentAccessStore.js';
import { sha256 } from '../http.js';
import { AGENT_KEY_PREFIX } from '../../../src/entitlements/permissions.js';

const ENV = ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'AGENT_DELIVERIES_RATE_MAX'] as const;
const original = new Map(ENV.map((name) => [name, process.env[name]]));
beforeEach(() => {
  for (const name of ENV) delete process.env[name];
  process.env.AGENT_DELIVERIES_RATE_MAX = '1000';
});
afterEach(() => {
  for (const [name, value] of original) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const USER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const OTHER = '6c1d2e3f-4a5b-4c6d-8e7f-8091a2b3c4d5';
const KEY = `${AGENT_KEY_PREFIX}${'ab'.repeat(32)}`;
const OLD_KEY = `${AGENT_KEY_PREFIX}${'cd'.repeat(32)}`;
const OTHER_KEY = `${AGENT_KEY_PREFIX}${'ef'.repeat(32)}`;
const AT = '2026-12-15T10:00:00.000Z';

const PROFILE = {
  version: 1,
  id: 'p1',
  mode: 'interview',
  modeAt: AT,
  defaultBrandId: 'look-gold',
  defaultBrandAt: AT,
  favourites: [
    { graphicId: 'g-winner', note: 'keep the gold edge', at: AT },
    { graphicId: 'g-gone', note: 'deleted since', at: AT },
    { graphicId: 'g-unstarred', note: '', at: AT, removed: true },
  ],
  updatedAt: AT,
};

function store(): ProfileStore & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async profile(userId) {
      asked.push(`profile:${userId}`);
      return userId === USER ? PROFILE : null;
    },
    async brands(userId) {
      if (userId !== USER) return [];
      return [
        { id: 'look-gold', name: 'Club gold', palette: { accent: '#d4a017', text: '#ffffff', panel: '#101114', textDim: '#999' }, fontId: 'oswald', customFont: null, logo: true, notes: 'Calm, no exclamation marks' },
        { id: 'look-plain', name: 'Plain', palette: null, fontId: null, customFont: null, logo: false, notes: null },
      ];
    },
    async graphics(userId, ids) {
      asked.push(`graphics:${userId}:${[...ids].join(',')}`);
      const all = [{ id: 'g-winner', name: 'Winner card', type: 'lower-third' }, { id: 'g-unstarred', name: 'Old', type: 'bug' }];
      return userId === USER ? all.filter((g) => ids.includes(g.id)) : [];
    },
    async template(userId, id) {
      if (userId !== USER || id !== 'g-winner') return null;
      return { name: 'Winner card', type: 'lower-third', html: '<div id="f0"></div>', assets: [{ path: 'images/edge.png', data: `spx-storage:${USER}/doc/abc` }] };
    },
    async asset(_userId, key) {
      return key === `${USER}/doc/abc` ? 'data:image/png;base64,AAAA' : null;
    },
  };
}

async function world() {
  const keys = memoryAgentAccessStore();
  await keys.createKey({ userId: USER, name: 'Claude Code', keyHash: sha256(KEY), prefix: 'a', scopes: ['graphics:create', 'profile:read'] });
  await keys.createKey({ userId: USER, name: 'Older key', keyHash: sha256(OLD_KEY), prefix: 'b', scopes: ['graphics:create'] });
  await keys.createKey({ userId: OTHER, name: 'Someone else', keyHash: sha256(OTHER_KEY), prefix: 'c', scopes: ['graphics:create', 'profile:read'] });
  const profiles = store();
  const handler = createProfileHandler({ store: keys, profiles, configured: () => true });
  const get = (query = '', token: string | null = KEY) =>
    handler.fetch(new Request(`https://noacg.test/api/me/profile${query}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  return { get, profiles };
}

test('only a credential holding profile:read reads the profile; an older key is told to log in again', async () => {
  const { get, profiles } = await world();
  assert.equal((await get('', null)).status, 401);
  const old = await get('', OLD_KEY);
  assert.equal(old.status, 403);
  assert.match(((await old.json()) as { error: { message: string } }).error.message, /Run `noacg login` again/);
  assert.deepEqual(profiles.asked, [], 'a refused credential reads nothing');
  const post = await (await world()).get('', KEY);
  assert.equal(post.status, 200);
});

test('the view is the profile the studio wrote: mode, default brand, brands with notes, live favourites', async () => {
  const { get } = await world();
  const view = await (await get()).json();
  assert.deepEqual(view, {
    mode: 'interview',
    modeChosen: true,
    defaultBrand: { id: 'look-gold', name: 'Club gold' },
    brands: [
      { id: 'look-gold', name: 'Club gold', notes: 'Calm, no exclamation marks', colors: { accent: '#d4a017', text: '#ffffff', panel: '#101114' }, font: 'oswald', logo: true },
      { id: 'look-plain', name: 'Plain' },
    ],
    favourites: [{ id: 'g-winner', name: 'Winner card', type: 'lower-third', note: 'keep the gold edge' }],
  });
});

test('another account reads its own profile, which is empty: the default mode, no brands, no favourites', async () => {
  const { get } = await world();
  assert.deepEqual(await (await get('', OTHER_KEY)).json(), { mode: 'just-do-it', modeChosen: false, defaultBrand: null, brands: [], favourites: [] });
});

test('a favourite is copied by name or id with its files inlined; an unknown name lists the favourites', async () => {
  const { get } = await world();
  const copy = (await (await get('?favourite=winner%20CARD')).json()) as { graphic: { id: string }; template: { assets: Array<{ data: string }> } };
  assert.equal(copy.graphic.id, 'g-winner');
  assert.equal(copy.template.assets[0].data, 'data:image/png;base64,AAAA');
  assert.equal((await get('?favourite=g-winner')).status, 200);
  const unknown = await get('?favourite=Old');
  assert.equal(unknown.status, 404, 'an unstarred graphic is not a favourite');
  assert.match(((await unknown.json()) as { error: { message: string } }).error.message, /"Winner card" \(g-winner\)/);
  assert.equal((await get('?favourite=Winner%20card', OTHER_KEY)).status, 404, "another account's favourite is never copied");
});

test('two favourites with one name are refused by name and picked by id', () => {
  const twins = [{ id: 'a', name: 'Card', type: 'bug' }, { id: 'b', name: 'card', type: 'bug' }];
  assert.match((pickFavourite(twins, 'Card') as { refused: string }).refused, /Several favourites/);
  assert.deepEqual(pickFavourite(twins, 'b'), { found: twins[1] });
});

test('a pure view of no profile at all is the default, and a copy limit stays under the platform response cap', () => {
  assert.deepEqual(profileView(null, [], []), { mode: 'just-do-it', modeChosen: false, defaultBrand: null, brands: [], favourites: [] });
  assert.ok(MAX_FAVOURITE_COPY_CHARS < 4_500_000);
});

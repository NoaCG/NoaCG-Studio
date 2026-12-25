// GET /api/me/productions: only a credential holding `productions:read` reads it, an account sees its
// own productions and its teams' and nobody else's, the answer carries what the production page
// shows and never an address, key or device message, and what is on air is merged from the published
// row and its command head by the page's own rule.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { airOf, createProductionsHandler, MAX_CUE_VALUE_CHARS, onAirOf, productionDetail, PRODUCTIONS_MAX_ROWS, type AirRow, type ProductionsStore } from './productions.js';
import type { ProductionDetailRow } from './connectorTools.js';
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
const TEAM = '0a0a0a0a-1111-4111-8111-111111111111';
const KEY = `${AGENT_KEY_PREFIX}${'ab'.repeat(32)}`;
const OLD_KEY = `${AGENT_KEY_PREFIX}${'cd'.repeat(32)}`;
const OTHER_KEY = `${AGENT_KEY_PREFIX}${'ef'.repeat(32)}`;
const NEWS = 'aaaaaaaa-1111-4111-8111-111111111111';
const DRAFT = 'bbbbbbbb-2222-4222-8222-222222222222';
const MATCH = 'cccccccc-3333-4333-8333-333333333333';
const AT = '2026-12-24T10:00:00.000Z';
const SECRET = 'hunter2-secret';

const news: ProductionDetailRow = {
  id: NEWS,
  name: 'Evening news',
  updatedAt: AT,
  brandId: null,
  graphics: [
    { id: 'g1', name: 'Name', type: 'lower-third', layer: 5, template: { html: '<b>code</b>', fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: 'Sample' }] } },
    { id: 'g2', name: 'Score', type: 'scoreboard', layer: 7, template: { fields: [{ field: 'f1', ftype: 'number', title: 'Home', value: '0' }] } },
  ],
  folders: [{ id: 'fold', name: 'Opening', mode: 'manual' }],
  bindings: { Score: { f1: 'match.home' } },
  cues: [
    { id: 'c1', sourceId: 'g1', label: 'Anna', values: { f0: 'Anna Andersson', f7: 'data:image/png;base64,AAAA', f8: 'x'.repeat(MAX_CUE_VALUE_CHARS + 1) }, note: 'After the headline', folderId: 'fold', auto: { after: 8, then: 'out' } },
    { id: 'c2', sourceId: 'g2', label: 'Board', values: { f1: '2' }, selection: { v: 1 } },
    { id: 'c3', sourceId: 'item', source: 'playout', label: 'Intro clip', values: {} },
    { id: 'c4', sourceId: '', source: 'control', label: 'Lights', values: {}, control: { v: 1, kind: 'http', method: 'POST', url: `http://desk.local/?token=${SECRET}` } },
    { id: 'c6', sourceId: '', source: 'control', label: 'Horn', values: {}, control: { v: 1, kind: 'held', message: { v: 1, kind: 'http', method: 'POST', url: `http://desk.local/?token=${SECRET}` } } },
    { id: 'c5', sourceId: '', source: 'control', label: 'Opening', values: {}, control: { v: 1, kind: 'wanted', file: 'clip', name: 'The opening' } },
  ],
};

const air = (over: Partial<AirRow> = {}): AirRow => ({
  id: NEWS,
  ownerId: USER,
  teamId: null,
  publishedAt: AT,
  outputSeenAt: AT,
  liveCue: { v: 2, layers: { Name: { cue: 'c1' } } },
  live: { Name: { data: { f0: 'Older' }, at: '2026-12-24T09:00:00.000Z' } },
  headGraphics: { Name: { rev: 1, on: true, cue: 'c1', by: 'x', press: 1 } },
  headLive: { Name: { data: { f0: 'Anna Andersson' }, at: AT, seq: 4 } },
  ...over,
});

function store(rows: AirRow[] = [air()]): ProductionsStore & { asked: string[] } {
  const asked: string[] = [];
  const own = [
    { id: NEWS, name: 'Evening news', updatedAt: AT, brandId: null },
    { id: DRAFT, name: 'Draft', updatedAt: '2026-12-20T10:00:00.000Z', brandId: null },
    // The personal record a production moved into a team leaves behind.
    { id: MATCH, name: 'Match day', updatedAt: '2026-12-01T10:00:00.000Z', brandId: null },
  ];
  return {
    asked,
    async productions(userId) {
      asked.push(`productions:${userId}`);
      if (userId !== USER) return { productions: [], teams: [] };
      return { productions: [{ id: MATCH, name: 'Match day', updatedAt: '2026-12-22T10:00:00.000Z', brandId: null, teamId: TEAM }, ...own], teams: [{ id: TEAM, name: 'Sports', role: 'member' }] };
    },
    async production(userId, id) {
      asked.push(`production:${userId}:${id}`);
      if (userId !== USER) return null;
      if (id === NEWS) return news;
      if (id === DRAFT) return { ...own[1], graphics: [], cues: [] };
      return null;
    },
    async air(ids) {
      asked.push(`air:${ids.length}`);
      return rows.filter((r) => ids.includes(r.id)).map((r) => ({ ...r, live: undefined, headLive: undefined }));
    },
    async airWithReports(id) {
      asked.push(`reports:${id}`);
      return rows.filter((r) => r.id === id);
    },
  };
}

interface Answer {
  error: { message: string };
  productions: unknown[];
  more?: number;
  onAirNote?: string;
  production: { id: string; published: boolean; graphics: unknown; rundown: unknown; onAir: unknown; onAirNote: string };
}

async function world(rows?: AirRow[]) {
  const keys = memoryAgentAccessStore();
  await keys.createKey({ userId: USER, name: 'Codex', keyHash: sha256(KEY), prefix: 'a', scopes: ['graphics:create', 'productions:read'] });
  await keys.createKey({ userId: USER, name: 'Older key', keyHash: sha256(OLD_KEY), prefix: 'b', scopes: ['graphics:create', 'graphics:read', 'productions:edit', 'profile:read'] });
  await keys.createKey({ userId: OTHER, name: 'Someone else', keyHash: sha256(OTHER_KEY), prefix: 'c', scopes: ['graphics:create', 'productions:read'] });
  const productions = store(rows);
  const handler = createProductionsHandler({ store: keys, productions, configured: () => true });
  const get = async (query = '', token: string | null = KEY, method = 'GET') => {
    const res = await handler.fetch(new Request(`https://noacg.test/api/me/productions${query}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} }));
    return { status: res.status, body: (await res.json()) as Answer };
  };
  return { get, productions };
}

test('only a credential holding productions:read reads them; an older key is told to log in again', async () => {
  const { get, productions } = await world();
  assert.equal((await get('', null)).status, 401);
  for (const query of ['', `?id=${NEWS}`]) {
    const old = await get(query, OLD_KEY);
    assert.equal(old.status, 403);
    assert.match(old.body.error.message, /Run `noacg login` again/);
  }
  assert.equal((await get('', KEY, 'POST')).status, 405);
  assert.deepEqual(productions.asked, [], 'a refused request reads nothing');
});

test('the list holds the account\'s own and team productions once each, newest first, with what is on air', async () => {
  const { get } = await world();
  const { status, body } = await get();
  assert.equal(status, 200);
  assert.deepEqual(body, {
    productions: [
      { id: NEWS, name: 'Evening news', updatedAt: AT, published: true, publishedAt: AT, outputSeenAt: AT, onAir: ['Name'] },
      { id: MATCH, name: 'Match day', team: 'Sports', updatedAt: '2026-12-22T10:00:00.000Z', published: false },
      { id: DRAFT, name: 'Draft', updatedAt: '2026-12-20T10:00:00.000Z', published: false },
    ],
    onAirNote: body.onAirNote,
  });
  assert.match(String(body.onAirNote), /only the open production page knows/);
  assert.deepEqual((await get('', OTHER_KEY)).body, { productions: [] });
});

test('a long list is cut and says how many more there are', async () => {
  const { get, productions } = await world();
  productions.productions = async () => ({
    productions: Array.from({ length: PRODUCTIONS_MAX_ROWS + 3 }, (_, i) => ({ id: `id-${i}`, name: `Show ${i}`, updatedAt: AT, brandId: null })),
    teams: [],
  });
  const { body } = await get();
  assert.equal(body.productions.length, PRODUCTIONS_MAX_ROWS);
  assert.equal(body.more, 3);
});

test('one production answers its graphics, its rundown in order and what is on air', async () => {
  const { get } = await world();
  const { status, body } = await get(`?id=${NEWS}`);
  assert.equal(status, 200);
  assert.deepEqual(body.production.graphics, [
    { id: 'g1', name: 'Name', type: 'lower-third', layer: 5, fields: [{ id: 'f0', title: 'Name', type: 'textfield', value: 'Sample' }] },
    { id: 'g2', name: 'Score', type: 'scoreboard', layer: 7, fields: [{ id: 'f1', title: 'Home', type: 'number', value: '0' }], fromData: ['f1'] },
  ]);
  assert.deepEqual(body.production.rundown, [
    { id: 'c1', label: 'Anna', kind: 'graphic', graphic: 'Name', values: { f0: 'Anna Andersson' }, files: ['f7'], longValues: ['f8'], note: 'After the headline', folder: 'Opening', endsAfterSeconds: 8, then: 'out' },
    { id: 'c2', label: 'Board', kind: 'graphic', graphic: 'Score', values: { f1: '2' }, followsData: true },
    { id: 'c3', label: 'Intro clip', kind: 'server item' },
    { id: 'c4', label: 'Lights', kind: 'device cue' },
    { id: 'c6', label: 'Horn', kind: 'device cue, locked' },
    { id: 'c5', label: 'Opening', kind: 'clip with no file yet' },
  ]);
  assert.deepEqual(body.production.onAir, [{ graphic: 'Name', cue: { id: 'c1', label: 'Anna' }, showing: { f0: 'Anna Andersson' }, reportedAt: AT }]);
  assert.match(body.production.onAirNote, /NoaCG Bridge/);
});

test('nothing up reads as no graphics, never as nothing on air, and typed data hides the texts it replaces', () => {
  const typed = { ...news, cues: [{ id: 'c1', sourceId: 'g1', label: 'Typed', values: { f0: 'Waits unused' }, typed: { v: 1 } }] };
  const view = productionDetail(typed, air({ liveCue: null, headGraphics: null }));
  assert.deepEqual(view.onAir, []);
  assert.match(String(view.onAirNote), /NoaCG Bridge/);
  assert.deepEqual(view.rundown, [{ id: 'c1', label: 'Typed', kind: 'graphic', graphic: 'Name', typedData: true }]);
});

test('no template code and no device cue message leaves', () => {
  const body = JSON.stringify(productionDetail(news, air()));
  assert.ok(!body.includes(SECRET) && !body.includes('desk.local'), 'a device cue\'s message can hold a password');
  assert.ok(!body.includes('<b>code</b>') && !body.includes('base64'));
});

test('a production is found by name, a shared name asks for the id, and an unknown or foreign one is not found', async () => {
  const { get, productions } = await world();
  assert.equal((await get('?id=%20evening%20NEWS')).body.production.id, NEWS);
  assert.equal((await get('?id=')).status, 400);
  assert.equal((await get('?id=Nothing')).status, 404);
  assert.equal((await get(`?id=${NEWS}`, OTHER_KEY)).status, 404);
  productions.productions = async () => ({ productions: [NEWS, DRAFT].map((id) => ({ id, name: 'Same', updatedAt: AT, brandId: null })), teams: [] });
  const twice = await get('?id=same');
  assert.equal(twice.status, 404);
  assert.ok(twice.body.error.message.includes(NEWS) && twice.body.error.message.includes(DRAFT));
});

test('a published row counts only when the account or the holding team has it', async () => {
  const own = { id: NEWS, name: 'n', updatedAt: AT, brandId: null };
  assert.ok(airOf([air()], own, USER));
  assert.equal(airOf([air({ ownerId: OTHER })], own, USER), null, 'an id is supplied by whoever publishes');
  assert.equal(airOf([air({ ownerId: OTHER, teamId: TEAM })], own, USER), null);
  assert.ok(airOf([air({ ownerId: OTHER, teamId: TEAM })], { ...own, teamId: TEAM }, USER), 'a teammate published it');
  assert.equal(airOf([air({ teamId: TEAM })], own, USER), null, 'its publisher left the team and kept a personal record of the id');
  const { get } = await world([air({ ownerId: OTHER })]);
  const { body } = await get(`?id=${NEWS}`);
  assert.equal(body.production.published, false);
  assert.equal(body.production.onAir, null);
  assert.match(body.production.onAirNote, /Not published/);
});

test('what is on air follows the head where it knows, and the stored row where it does not', () => {
  const up = (over: Partial<AirRow>) => onAirOf(air(over)).map((g) => [g.graphic, g.cueId]);
  assert.deepEqual(up({}), [['Name', 'c1']]);
  assert.deepEqual(up({ headGraphics: undefined, headLive: undefined }), [['Name', 'c1']], 'a row with no head');
  assert.deepEqual(up({ headGraphics: { Name: { cue: null, on: false } } }), [], 'Out');
  assert.deepEqual(up({ headGraphics: { Name: { cue: 'c9', on: true } } }), [['Name', 'c9']], 'the next cue on the same graphic');
  assert.deepEqual(up({ liveCue: null, headGraphics: { Score: { on: true, step: 0 } } }), [['Score', null]], 'played without a cue');
  assert.deepEqual(up({ liveCue: { graphic: 'Name', cue: 'c1' }, headGraphics: {} }), [['Name', 'c1']], 'the first stored format');
  assert.deepEqual(up({ liveCue: null, headGraphics: null }), []);
  const newer = onAirOf(air({ live: { Name: { data: { f0: 'Newest' }, at: '2026-12-24T11:00:00.000Z' } } }));
  assert.deepEqual(newer[0].report.data, { f0: 'Newest' }, 'the newer report wins');
});

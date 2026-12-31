// guards: src/backend/libraryForm.ts
//
// Which form a library is asked into, for which account, and what is said about it (#5262). The server and the
// move itself are stood in for: the move is scripts/library-format.test.mjs, the answer is migration 0210's
// own check, and both together in a real browser e2e/library-format.spec.ts.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const world = globalThis.world = {};
const standIns = {
  '../backend/auth': 'export const getSignedInUserId = async () => world.user();',
  '../backend/supabase': 'export const getSupabase = async () => ({ rpc: async (name, args) => { world.asked.push([name, args.p_result]); return world.answer(); } });',
  '../model/accountScope': 'export const accountKey = (key, account) => `${key}.${account}`;',
  '../model/durableStore': `export const libraryFormat = () => world.typed;
    export const libraryInUse = () => world.library;
    export const moveLibrary = async (form, may) => { world.may = may; world.moves.push(form); return world.move(form, may); };`,
};
const bundle = await rolldown({
  input: fileURLToPath(new URL('../src/backend/libraryForm.ts', import.meta.url)),
  platform: 'node',
  plugins: [{ name: 'stand-ins', resolveId: (id) => (id in standIns ? `\0${id}` : null), load: (id) => (id.startsWith('\0') ? standIns[id.slice(1)] : null) }],
});
const { output } = await bundle.generate({ format: 'esm' });
await bundle.close();
const source = output[0].code;
let pages = 0;
/** A page that was just loaded. */
const load = async () => (await import(`data:text/javascript,${encodeURIComponent(`${source}\n// ${pages++}`)}`));

const settings = new Map();
globalThis.localStorage = { getItem: (key) => settings.get(key) ?? null, setItem: (key, value) => settings.set(key, value) };
const says = (data) => () => ({ data, error: null });
beforeEach(() => {
  settings.clear();
  Object.assign(world, { library: 'me', typed: null, asked: [], moves: [], user: () => 'me', answer: says('stay'), move: () => 'done' });
});
let clock = Date.now();
/** Home is shown, long after the last time. */
const home = async (page, onHome = () => true) => { clock += page.ASK_EVERY_MS; await page.followLibraryForm(onHome, clock); };

for (const [answer, typed, moved] of [
  ['stay', null, null], ['stay', 'records', 'records'], ['stay', 'text', 'text'],
  ['records', null, 'records'], ['records', 'records', 'records'], ['records', 'text', 'text'],
  ['text', null, 'text'], ['text', 'records', 'text'], ['text', 'text', 'text'],
  ['other', null, null], ['other', 'records', null], [null, 'text', null], [{ form: 'text' }, 'records', null],
]) {
  test(`the server says ${JSON.stringify(answer)} and the browser was asked for ${typed}: ${moved ?? 'nothing moves'}`, async () => {
    Object.assign(world, { answer: says(answer), typed });
    await home(await load());
    assert.deepEqual(world.moves, moved ? [moved] : []);
  });
}

test('no answer moves nothing, also not a choice typed in the browser', async () => {
  world.typed = 'records';
  for (const answer of [() => ({ data: null, error: { code: 'PGRST202' } }), () => { throw new Error('offline'); }]) {
    world.answer = answer;
    await home(await load());
  }
  assert.equal(world.asked.length, 2);
  assert.deepEqual(world.moves, []);
});

test('the signed-out library follows only the typed choice, and nothing is asked', async () => {
  Object.assign(world, { library: null, answer: says('records'), user: () => 'me' });
  await home(await load());
  assert.deepEqual(world.moves, []);
  world.typed = 'records';
  await home(await load());
  assert.deepEqual([world.moves, world.asked], [['records'], []]);
});

test('nothing is asked for a library that is not the signed-in account\'s own', async () => {
  world.typed = 'records';
  for (const user of ['another', null]) {
    world.user = () => user;
    await home(await load());
  }
  assert.deepEqual([world.asked, world.moves], [[], []]);
});

test('a move stops once Home is left or the account changes', async () => {
  let onHome = true;
  world.answer = says('records');
  world.move = async (_form, may) => {
    assert.equal(await may(), true);
    world.user = () => 'another';
    assert.equal(await may(), false);
    world.user = () => 'me';
    onHome = false;
    assert.equal(await may(), false);
    return 'busy';
  };
  await home(await load(), () => onHome);
  assert.deepEqual(world.moves, ['records']);
  assert.equal(settings.size, 0, 'held up is no result');
});

test('asked on Home only, once at a time, and at most every ten minutes', async () => {
  const page = await load(), at = clock += 1e9;
  await page.followLibraryForm(() => false, at);
  assert.equal(world.asked.length, 0);
  await Promise.all([page.followLibraryForm(() => true, at), page.followLibraryForm(() => true, at)]);
  await page.followLibraryForm(() => true, at + page.ASK_EVERY_MS - 1);
  assert.equal(world.asked.length, 1);
  await page.followLibraryForm(() => true, at + page.ASK_EVERY_MS);
  assert.equal(world.asked.length, 2);
});

test('a move that was held up is tried again, one that failed waits for a new page, and the other way is open', async () => {
  world.answer = says('records');
  const page = await load();
  world.move = () => 'busy';
  await home(page);
  world.move = () => 'failed';
  await home(page);
  await home(page);
  assert.deepEqual(world.moves, ['records', 'records']);
  world.answer = says('text');
  world.move = () => 'done';
  await home(page);
  assert.deepEqual(world.moves, ['records', 'records', 'text']);
  world.answer = says('records');
  await home(await load());
  assert.equal(world.moves.length, 4);
});

test('a result goes with the next question, once, and again only when it changes or was not heard', async () => {
  world.answer = says('records');
  const page = await load();
  const told = async () => { world.asked = []; await home(page); return world.asked[0][1]; };
  assert.equal(await told(), null);
  world.answer = () => ({ data: null, error: { message: 'offline' } });
  assert.equal(await told(), 'records done');
  world.answer = says('records');
  world.move = () => null;
  assert.equal(await told(), 'records done');
  assert.equal(await told(), null, 'and nothing where no list had to move');
  world.move = () => 'done';
  await told();
  assert.equal(await told(), null, 'the same again');
  world.answer = says('text');
  world.move = () => 'no-room';
  await told();
  assert.equal(await told(), 'text no-room');
  assert.equal(await told(), null);
});

test('a result is told for the account it belongs to', async () => {
  world.answer = says('records');
  await home(await load());
  Object.assign(world, { library: 'you', user: () => 'you', asked: [], move: () => null });
  await home(await load());
  assert.deepEqual(world.asked, [['library_form', null]]);
});

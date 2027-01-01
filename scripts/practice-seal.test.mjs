// guards: src/**, app.html
// The practice page's seal, its pure half (docs/work-specs/practice-run/spec.md Q1 to Q5, AC-2, AC-3,
// AC-4): what a page keeps and under which names, when the start check counts as passed, what the
// pretend Bridge answers and to whom, what is never asked of the server, and THE DOOR: which modules
// the production page is made of may reach a local address, open a socket or use the browser's
// storage, locks and channels directly. And what presses change in a practice (Q6), which stays out of the show. The browser half runs in e2e/practice-run.spec.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import './lib/tsResolve.mjs';
import { importClosure } from './e2e-affected.mjs';

const { memoryStorage, pageStorage, pageName, pageLocal, pageSession, practised } = await import('../src/model/practicePage.ts');
const { sealHolds, practiceProof, provePractice } = await import('../src/control/practiceSeal.ts');
const { pretendBridge, PRETEND_ADDRESS } = await import('../src/control/pretendBridge.ts');
const { createPracticeLayer, practisedCues, practisedItems } = await import('../src/control/practiceLayer.ts');
const { createCueDraft } = await import('../src/control/cueDraft.ts');
const { DEPLOYED_BRIDGE_FILES } = await import('./deploy-affecting-paths.mjs');
const { reachesAShow } = await import('../src/backend/practiceGuard.ts');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const browserStorage = (start = {}) => {
  const kept = new Map(Object.entries(start));
  return { kept, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };
};

test('an ordinary page keeps everything where it always did, under the same names', () => {
  assert.equal(practised, null);
  assert.equal(pageName('spx-gfx-audience-room'), 'spx-gfx-audience-room');
  const real = browserStorage();
  assert.equal(pageStorage(false, () => real)(), real, 'the browser\'s own storage, nothing around it');
  globalThis.localStorage = browserStorage();
  globalThis.sessionStorage = browserStorage();
  try {
    assert.equal(pageLocal(), globalThis.localStorage);
    assert.equal(pageSession(), globalThis.sessionStorage);
  } finally {
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
  }
});

test('a practice starts from the live values, and writes nothing the browser keeps', () => {
  const real = browserStorage({ 'spx-gfx-production-data': 'score 2', 'noacg-osc-owed': 'the lights' });
  const own = pageStorage(true, () => real)();
  assert.equal(own.getItem('spx-gfx-production-data'), 'score 2');
  assert.equal(own.getItem('noacg-osc-owed'), null, 'what a real run left owing is not the practice\'s');
  own.setItem('spx-gfx-production-data', 'score 3');
  own.setItem('noacg-osc-owed', 'the sound');
  assert.equal(own.getItem('spx-gfx-production-data'), 'score 3');
  real.setItem('spx-gfx-production-data', 'score 9');
  assert.equal(own.getItem('spx-gfx-production-data'), 'score 3', 'its own copy from the first reading on');
  own.removeItem('spx-gfx-production-data');
  assert.equal(own.getItem('spx-gfx-production-data'), null);
  assert.deepEqual([...real.kept], [['spx-gfx-production-data', 'score 9'], ['noacg-osc-owed', 'the lights']]);
});

test('memory storage answers as the browser\'s does', () => {
  const own = memoryStorage();
  assert.equal(own.getItem('a'), null);
  own.setItem('a', 1);
  assert.equal(own.getItem('a'), '1');
});

test('the start check passes only when the page and the frame both saw the refusal in time', async () => {
  const never = () => new Promise(() => {});
  const yes = async () => true;
  const no = async () => false;
  const broken = async () => { throw new Error('no frame'); };
  const holds = (page, frame, wait = never) => sealHolds({ page, frame, wait });
  assert.equal(await holds(yes, yes), true);
  for (const [page, frame] of [[no, yes], [yes, no], [broken, yes], [yes, broken], [async () => 'yes', yes]]) {
    assert.equal(await holds(page, frame), false);
  }
  assert.equal(await holds(yes, never, async () => {}), false, 'no answer is no');
});

test('the pretend Bridge answers nobody without the proof, and an ordinary page can make none', async () => {
  assert.equal(await provePractice(), false);
  assert.equal(practiceProof(), null);
  await assert.rejects(pretendBridge(`${PRETEND_ADDRESS}/health`));
  await assert.rejects(pretendBridge(`${PRETEND_ADDRESS}/osc`, { method: 'POST', body: '{}' }));
});

test('with the proof it is a Bridge that holds no equipment', async () => {
  const proof = {};
  const read = async (path) => (await pretendBridge(PRETEND_ADDRESS + path, {}, proof)).json();
  assert.partialDeepStrictEqual(await read('/health'), { ok: true, agent: 'noacg-bridge', adapters: [], features: [] });
  for (const path of ['/osc', '/http', '/midi', '/act', '/state', '/list']) {
    assert.partialDeepStrictEqual(await read(path), { ok: false, error: { hop: 'target' } });
  }
});

test('a practice page asks the server nothing that reaches a show', () => {
  for (const [path, method] of [
    ['/rest/v1/rpc/control_send', 'POST'], ['/rest/v1/rpc/control_source_lease', 'POST'], ['/rest/v1/rpc/control_snapshot', 'GET'],
    ['/rest/v1/rpc/panel_release', 'POST'], ['/rest/v1/rpc/audience_open_room', 'POST'], ['/rest/v1/control_shows', 'PATCH'],
    ['/rest/v1/audience_rooms?id=eq.1', 'delete'], ['/api/data/patch', 'POST'], ['/api/data/patch/', 'POST'],
  ]) assert.equal(reachesAShow(path, method), true, `${method} ${path}`);
  for (const [path, method] of [
    ['/rest/v1/rpc/agent_pass_heartbeat', 'POST'], ['/rest/v1/documents', 'POST'], ['/rest/v1/control_shows', 'GET'], ['/auth/v1/token', 'POST'],
  ]) assert.equal(reachesAShow(path, method), false, `${method} ${path}`);
});

test('modules loaded in a practice page keep to it', () => {
  // A process of its own: whether a page practises is read once, as the modules load.
  const answer = execFileSync(process.execPath, ['--input-type=module', '-e', `
    const kept = new Map([['spx-gfx-shows', JSON.stringify([{ id: 'gone', name: 'Gone', deleted: true, updatedAt: '2020-01-01T00:00:00.000Z', graphics: [] }])]]);
    const writes = [];
    const storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { writes.push(k); kept.set(k, v); }, removeItem: (k) => { writes.push(k); kept.delete(k); } };
    globalThis.localStorage = storage;
    globalThis.sessionStorage = storage;
    globalThis.window = { __noacgPractice: Object.freeze({ production: 'one' }), addEventListener() {}, dispatchEvent() {}, localStorage: storage, sessionStorage: storage };
    await import('./scripts/lib/tsResolve.mjs');
    const { pageName, practised } = await import('./src/model/practicePage.ts');
    const { claimChatRead } = await import('./src/audience/chatIntake.ts');
    const { allowLockedCues, fillWantedFile, purgeOldShowTombstones, recordCueTest } = await import('./src/model/shows.ts');
    const { askDataFile, loadPlayoutSettings } = await import('./src/control/playoutLink.ts');
    kept.set('spx-gfx-playout-settings', JSON.stringify({ host: '', agentToken: 'the real one' }));
    writes.length = 0;
    const refused = [recordCueTest('one', 'c', 'take', {}), allowLockedCues('one', [{}]), fillWantedFile('one', 'c', {})].map((r) => r.error);
    const settings = loadPlayoutSettings();
    const file = await askDataFile('read', { production: 'one', source: 's' });
    const claimed = claimChatRead('chat');
    console.log(JSON.stringify({ practised, own: pageName('a') !== 'a', claimed, purged: purgeOldShowTombstones('2026-01-01T00:00:00.000Z'), writes, refused, server: [settings.host, settings.agentToken], file: file.refused.fix }));
  `], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  assert.deepEqual(JSON.parse(answer.trim().split('\n').at(-1)), { practised: 'one', own: true, claimed: true, purged: [], writes: [],
    refused: Array(3).fill('This cannot be done in practice.'), server: ['127.0.0.1', 'practice'], file: 'The last values stay.',
  });
});

test('what a press gives a cue is drawn and sent, and a save holds only what was typed', () => {
  const stored = { c: { name: 'Ann', score: '0', side: 'home' } };
  const cues = [{ id: 'c', values: stored.c }, { id: 'd', values: {} }];
  const layer = createPracticeLayer((id) => stored[id], true);
  const drawn = () => practisedCues(cues, layer.part.get());
  assert.equal(drawn(), cues, 'the same list until something is pressed');
  layer.pressed('c', { score: '3' });
  assert.deepEqual(drawn()[0].values, { name: 'Ann', score: '3', side: 'home' });
  assert.equal(drawn()[1], cues[1]);

  const text = (values) => ({ label: 'C', note: null, values });
  assert.deepEqual(layer.typing(drawn()[0]).values, stored.c, 'the history compares the stored text');
  layer.typed('c', ['name']);
  assert.deepEqual(layer.toSave('c', text({ name: 'Anna', score: '3', side: 'home' })).values, { name: 'Anna', score: '0', side: 'home' });
  layer.pressed('c', { score: '4' });
  assert.deepEqual(layer.toSave('c', text({ name: 'Anna', score: '3', side: 'home' })).values.score, '0', 'a press while typing changes nothing of that');
  assert.equal(drawn()[0].values.score, '4');

  // Typed over: the person's figure is the show's from here on, typed back to the old one or not.
  layer.typed('c', ['score']);
  assert.equal(layer.toSave('c', text({ name: 'Anna', score: '5', side: 'home' })).values.score, '5');
  assert.equal(drawn()[0].values.score, '0', 'the practised figure is gone, the stored one shows');
  assert.equal(layer.toSave('c', text({ name: 'Anna', score: '3', side: 'home' })).values.score, '3');

  const same = text({ score: '9' });
  assert.equal(layer.toSave('elsewhere', same), same, 'a text of a cue nobody typed in here is left alone');
  const ordinary = createPracticeLayer((id) => stored[id], false);
  assert.equal(ordinary.typing(cues[0]), cues[0]);
  assert.equal(ordinary.toSave('c', same), same, 'and on an ordinary page every text is');
});

test('typing in a practice, by the cue draft itself: queued saves and a page that goes', () => {
  const store = { A: { id: 'A', label: 'A', note: null, values: { name: 'Ann', score: '0' } }, B: { id: 'B', label: 'B', note: null, values: { name: 'Bob' } } };
  const layer = createPracticeLayer((id) => store[id]?.values, true);
  let part = null;
  const session = { alive: () => true, onDispose() {}, draft: { get: () => part }, apply: (fold) => { part = fold({ draft: part }).draft; } };
  const drawn = (id) => practisedCues([store[id]], layer.part.get())[0];
  const saves = [];
  let owed = null;
  let hide;
  const draft = createCueDraft(session, {
    canWrite: () => true, editing: (_group, cue) => void layer.typing(cue), practice: layer, record: drawn,
    writeCue: (id, fields) => { saves.push([id, fields.values]); return new Promise(() => {}); },
    retainCue: () => true, owed: { keep: (edit) => { owed = structuredClone(edit); }, read: () => owed, forget: () => { owed = null; } },
    setTimeout: () => 1, clearTimeout() {},
  });
  draft.listen({ onPageHide: (run) => { hide = run; return () => {}; }, onPageShown: () => () => {}, onFlushAsked: () => () => {}, onSendsFirstPress: () => () => {} });
  layer.pressed('A', { score: '3' });
  draft.edit(drawn('A'), { values: { name: 'Anna' } });
  assert.deepEqual(draft.view(store.A).values, { name: 'Anna', score: '3' }, 'the person sees both');

  // The page may go before the save commits: the next visit applies the name over the stored text.
  hide(true);
  assert.deepEqual(owed.fields.values, { name: 'Anna', score: '0' });
  assert.deepEqual(owed.bases.map((b) => b.values), [{ name: 'Ann', score: '0' }]);

  // Typed over and back before any save: it is still what the person typed.
  layer.pressed('B', { name: 'Bill' });
  draft.edit(drawn('B'), { values: { name: 'Bi' } });
  draft.edit(drawn('B'), { values: { name: 'Bill' } });
  void draft.flush();
  assert.deepEqual(saves.pop(), ['B', { name: 'Bill' }]);
  draft.cancel();

  // A graphic can have a field that its older cues lack: one a press gave is in no save that the person did not type it into.
  draft.edit(drawn('B'), { values: { name: 'Bob' } });
  draft.cancel();
  layer.pressed('B', { name: 'Bob', time: '38.42' });
  draft.edit(drawn('B'), { label: 'Bella' });
  assert.equal(draft.view(store.B).values.time, '38.42');
  hide(true);
  assert.deepEqual([owed.fields, owed.bases], [{ label: 'Bella', note: null, values: { name: 'Bob' } }, [{ label: 'B', note: null, values: { name: 'Bob' } }]]);
  draft.edit(drawn('B'), { values: { time: '40' } });
  void draft.flush();
  assert.deepEqual(saves.pop(), ['B', { name: 'Bob', time: '40' }]);
  draft.cancel();

  // A's save waits in the history's queue while B is typed in.
  draft.edit(drawn('A'), { values: { name: 'Annika' } });
  void draft.flush();
  draft.cancel();
  draft.edit(drawn('B'), { values: { name: 'Bo' } });
  assert.deepEqual(saves, [['A', { name: 'Annika', score: '0' }]]);
});

test('a length the pretend server told is drawn, and fills only what the show does not know', () => {
  const items = [{ id: 'a', kind: 'media', name: 'A' }, { id: 'b', kind: 'media', name: 'B', mediaKind: 'audio', frames: 50, fps: 25 }];
  const layer = createPracticeLayer(() => undefined, true);
  assert.equal(practisedItems(items, layer.part.get()), items);
  layer.learnt(new Map(['a', 'b'].map((id) => [id, { mediaKind: 'movie', frames: 500, fps: 50 }])));
  assert.deepEqual(practisedItems(items, layer.part.get()), [{ ...items[0], mediaKind: 'movie', frames: 500, fps: 50 }, items[1]]);
});

test('a practice page in Safari needs no window to the Bridge, and an ordinary one does', () => {
  const needs = (practice) => execFileSync(process.execPath, ['--input-type=module', '-e', `
    globalThis.window = { ${practice ? "__noacgPractice: Object.freeze({ production: 'one' })," : ''} addEventListener() {}, location: { protocol: 'https:', origin: 'https://noacg.studio' } };
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/27.2 Safari/605.1.15' } });
    await import('./scripts/lib/tsResolve.mjs');
    const { mayNeedBridgeWindow } = await import('./src/control/bridgeWindow.ts');
    console.log(mayNeedBridgeWindow('http://127.0.0.1:8899'));
  `], { cwd: ROOT, encoding: 'utf8', windowsHide: true }).trim().split('\n').at(-1);
  assert.deepEqual([needs(true), needs(false)], ['false', 'true']);
});

// ── The door ────────────────────────────────────────────────────────────────────────────────────

const read = (file) => {
  const at = path.join(ROOT, file);
  return statSync(at, { throwIfNoEntry: false })?.isFile() ? readFileSync(at, 'utf8') : null;
};
/** The lines of code, whole-line comments left out. */
const code = (file) => (read(file) ?? '').split('\n').filter((line) => !/^\s*(\/\/|\/?\*)/.test(line));
const page = [...importClosure('src/components/home/ProductionPage.tsx', read)].filter((file) => file.startsWith('src/')).sort();
const using = (pattern) => page.filter((file) => code(file).some((line) => pattern.test(line)));

/** Text that runs somewhere else: in an exported file, a receiver, a graphic or the render machine. */
const ELSEWHERE = [
  'src/assets/graphicSound.ts', 'src/assets/graphicSoundRuntime.ts', 'src/assets/graphicSoundRuntimeV1.ts', 'src/assets/lottie.min.js', 'src/assets/soundBridge.ts',
  'src/control/controlPanelHtml.ts', 'src/control/hostedReceiver.ts', 'src/control/liveData.ts', 'src/control/localReceiver.ts',
  'src/control/fieldTablePageJs.ts', 'src/control/matchClockPageJs.ts', 'src/control/productionControllerHtml.ts', 'src/control/receiverScript.ts',
  'src/export/dataFile.ts', 'src/export/local-relay/relay.ps1', 'src/export/local-relay/relay.py', 'src/export/localControl.ts', 'src/export/onAirGuide.ts',
  'src/export/showExport.ts', 'src/export/targets/htmlOverlay.ts', 'src/export/targets/ograf.ts', 'src/render/runtimeScript.ts',
  'src/validation/networkGuard.ts', 'src/validation/templateBench.ts',
];

/** `found` is exactly what `allowed` names, each with its reason. */
function onlyThese(found, allowed, what) {
  const here = found.filter((file) => !ELSEWHERE.includes(file));
  assert.deepEqual(here.filter((file) => !(file in allowed)), [], `${what} A practice run would not know of it (docs/work-specs/practice-run/spec.md AC-2, Q5).`);
  assert.deepEqual(Object.keys(allowed).filter((file) => !here.includes(file)), [], 'No longer needed in the list.');
}

test('the walk finds the page', () => {
  assert.ok(page.length > 500);
  for (const file of ELSEWHERE) assert.ok(page.includes(file), `${file} is no longer part of the page`);
});

test('only named modules know a local address or open a socket', () => {
  onlyThese(using(/127\.0\.0\.1|localhost/), {
    'src/components/PlayoutSettingsPanel.tsx': 'the examples in the address boxes',
    'src/components/home/CompanionCueEditor.tsx': 'the help text',
    'src/control/localNetwork.ts': 'tells whether an address is a local one, and reaches none',
    'src/control/playoutLink.ts': 'the Bridge\'s own address and pairing, behind the door',
    'src/control/practiceList.ts': 'the word, so that it does not count as a name to look up',
    'src/control/practiceSeal.ts': 'the start check',
    'src/model/controlCue.ts': 'Companion\'s address as the Bridge reaches it',
  }, 'This module names a local address. Reach equipment through playoutLink.ts callBridge.');
  onlyThese(using(/new (WebSocket|EventSource|RTCPeerConnection|XMLHttpRequest)|\.sendBeacon\(/), {
    'src/audience/twitchChat.ts': 'chat, over wss',
    'src/control/realtimeControl.ts': 'the published show\'s channel, over the backend\'s address',
  }, 'This module opens a connection of its own.');
});

test('only callBridge reaches the Bridge, and only an ordinary page\'s door is fetch', () => {
  const link = code('src/control/playoutLink.ts');
  const fetches = link.filter((line) => /\bfetch\(/.test(line));
  assert.equal(fetches.length, 1, 'playoutLink.ts makes one request, in the door');
  assert.match(fetches[0], /^const bridgeDoor.* = practised === null \? \(url, init\) => fetch\(url, init\) : \(url, init\) => pretendBridge\(url, init\);$/);
  assert.equal(link.filter((line) => /\bbridgeDoor\(/.test(line)).length, 1, 'and goes through it in one place');
  const byWindow = page.filter((file) => file !== 'src/control/bridgeWindow.ts').flatMap((file) => code(file).filter((line) => /\bbridgeWindowAt\([^)]*\)\.request\(/.test(line)).map((line) => `${file}: ${line.trim()}`));
  assert.deepEqual(byWindow, ['src/control/playoutLink.ts: const response = await (byWindow ? bridgeWindowAt(url).request(url, init) : bridgeDoor(url, init));'], 'Safari\'s window carries requests from the same place alone');
  const both = page.filter((file) => file !== 'src/control/playoutLink.ts' && /\bagentToken\b/.test(code(file).join('\n')) && /\bfetch\b/.test(code(file).join('\n')));
  assert.deepEqual(both, ['src/components/home/ProductionPage.tsx'], 'a module that holds the pairing makes no request of its own');
  assert.deepEqual(code(both[0]).filter((line) => /\bfetch\(/.test(line)).map((line) => line.trim()), ['fetch: (url, init) => fetch(url, init),'], 'but the page\'s one, for the reader of data sources');
  const pretend = [
    'src/control/pretendBridge.ts', 'src/control/pretendStudio.ts', 'src/control/pretendCaspar.ts', 'src/control/pretendVmix.ts', 'src/control/pretendObs.ts',
    'src/control/pretendOgraf.ts', 'src/control/practiceStudio.ts',
    'src/control/practiceCues.ts', 'src/control/practiceLayer.ts', 'src/control/practiceList.ts', ...DEPLOYED_BRIDGE_FILES,
  ];
  for (const file of pretend) assert.doesNotMatch(code(file).join('\n'), /\bfetch\b|import\(|\bWebSocket\b|new Image|XMLHttpRequest|sendBeacon|from 'node:/, `${file} can make no request`);
});

test('only named modules use the browser\'s storage, locks and channels directly', () => {
  // A module a press or a live value reaches keeps it through practicePage.ts `pageLocal`,
  // `pageSession` and `pageName`. These hold nothing another page would send.
  const LOOKS = 'how this browser likes the app to look';
  const ACCOUNT = 'the account and its library, the same in practice';
  const PUBLISHED = 'only a published show, which cannot be practised';
  const FILES = 'the person\'s own files and jobs';
  onlyThese(using(/\b(localStorage|sessionStorage|indexedDB)\b|navigator\.locks|\bnew BroadcastChannel\b/), {
    'src/ai/consent.ts': ACCOUNT,
    'src/app/deploySkew.ts': 'when this tab last reloaded for a new version',
    'src/audience/chatIntake.ts': 'the YouTube key and its daily limit, which a practice uses too',
    'src/backend/adMeasurement.ts': ACCOUNT,
    'src/backend/events.ts': ACCOUNT,
    'src/backend/sync.ts': ACCOUNT,
    'src/backend/syncController.ts': ACCOUNT,
    'src/backend/teamProductions.ts': ACCOUNT,
    'src/components/SyncStatus.tsx': ACCOUNT,
    'src/components/home/AgentBar.tsx': 'the passes a person stopped, which must stay stopped after the practice',
    'src/components/home/FirstTour.tsx': 'that this person had the first-time tour, which a practice never shows',
    'src/components/home/ProductionAudienceWorkspace.tsx': 'YouTube\'s daily limit, shown',
    'src/components/home/ProductionPage.tsx': 'measured boxes, and locks named by pageName',
    'src/components/home/signInBringNote.ts': ACCOUNT,
    'src/components/home/useAutoPublish.ts': PUBLISHED,
    'src/components/home/useGraphicsOnAir.ts': 'a channel named by pageName',
    'src/components/home/useProductionOpen.ts': 'a lock that keeps the library in its form while a production is open, in practice too',
    'src/components/home/useSignInBring.ts': ACCOUNT,
    'src/components/home/useSignInCarry.ts': ACCOUNT,
    'src/control/audioJobs.ts': FILES,
    'src/control/bridgeWindow.ts': 'whether this tab had Safari\'s window to the Bridge, which a practice never needs',
    'src/control/fileHandles.ts': FILES,
    'src/control/playoutLink.ts': 'the studio\'s settings, read and never written in practice',
    'src/control/realtimeControl.ts': PUBLISHED,
    'src/control/typedFollow.ts': PUBLISHED,
    'src/control/webLockLead.ts': 'the lock it is given by name',
    'src/model/accountProfile.ts': ACCOUNT,
    'src/model/accountScope.ts': ACCOUNT,
    'src/model/brand.ts': ACCOUNT,
    'src/model/closingSaves.ts': 'library edits a closing page may not have stored, the same in practice as the library',
    'src/model/dashboardView.ts': LOOKS,
    'src/model/docKind.ts': ACCOUNT,
    'src/model/durableStore.ts': ACCOUNT,
    'src/model/folderCollapse.ts': LOOKS,
    'src/model/generationSpec.ts': ACCOUNT,
    'src/model/owedCueEdit.ts': 'typed text not saved yet, which is an edit of the show',
    'src/model/myKeys.ts': 'the person\'s own keys, the same in practice, so that what is rehearsed is what acts on air',
    'src/model/ownReaderHolds.ts': PUBLISHED,
    'src/model/pictureChoice.ts': LOOKS,
    'src/model/practicePage.ts': 'the module that chooses',
    'src/model/prefs.ts': LOOKS,
    'src/model/project.ts': ACCOUNT,
    'src/model/shyCues.ts': LOOKS,
    'src/model/storageHealth.ts': ACCOUNT,
  }, 'This module keeps something in the browser that an ordinary page would find.');
});

test('in the production page and the Bridge link, every direct use is one of these', () => {
  const uses = (file) => code(file).filter((line) => /\b(localStorage|sessionStorage)\b|navigator\.locks|\bnew BroadcastChannel\b/.test(line));
  const known = {
    'src/components/home/ProductionPage.tsx': [/typeof sessionStorage/, /noacg-measure-multiview-off/, /[gs]etItem: \(k(, v)?\) => localStorage/, /pageName\(/],
    'src/control/playoutLink.ts': [/STORE_KEY/, /new BroadcastChannel\(pageName\(/],
  };
  for (const [file, allowed] of Object.entries(known)) {
    assert.deepEqual(uses(file).filter((line) => !allowed.some((pattern) => pattern.test(line))), [], file);
  }
  // The YouTube key is the browser's; which tab reads a chat is not a practice's to claim.
  const claims = code('src/audience/chatIntake.ts').filter((line) => /Item\(CHAT_CLAIM_KEY/.test(line));
  assert.equal(claims.length, 2);
  for (const line of claims) assert.match(line, /\bpageLocal\(\)/);
});

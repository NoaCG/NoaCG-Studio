// NoaCG Creator's window. It holds no logic of its own: src/workbench.mjs does the work, the page in
// ui/ draws it. The page has no access to files or programs, only to the actions listed here.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, powerSaveBlocker, protocol, safeStorage, screen, session, shell } from 'electron';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMotionParts } from '@noacg/cli/dist/preview/motion.js';
import { GROUNDS } from '@noacg/cli/dist/preview/page.js';
import { agentEnv, AGENTS, codexLevel, keepSignInIn, readLevels, readSignedIn } from '../src/agents.mjs';
import { hasBrowser, noacg, wentWrong } from '../src/check.mjs';
import { saveAll } from '../src/closing.mjs';
import { connect, look, signIn } from '../src/connect.mjs';
import { Log } from '../src/log.mjs';
import { whereTo } from '../src/newer.mjs';
import { tidyClaude } from '../src/claude.mjs';
import { KEYS_PAGE, OwnKey, SPENT_PAGE } from '../src/own-key.mjs';
import { freshPage, keepPagesIn, readyPages } from '../src/page.mjs';
import { getPart, keepPartsIn } from '../src/part.mjs';
import { findPath } from '../src/shell-path.mjs';
import { Stage } from '../src/stage.mjs';
import { CHOICES } from '../src/style.mjs';
import { inWords } from '../src/trouble.mjs';
import { Updates } from '../src/update.mjs';
import { Workbench } from '../src/workbench.mjs';
import { clickAt, clickedMore, firstPlay, hearClicks, measure, nowShown, panelLook, pressPanel, showCue, shapesOf, wearing, within, wordsOf } from './frames.mjs';
import { dictationActions } from './dictation.mjs';
import { macMenu } from './mac-menu.mjs';
import { materialActions } from './material.mjs';
import { Notices } from './notice.mjs';
import { fitting, LEAST, Place, readPlace, sizeKey } from './place.mjs';
import { rowsFor } from './right-click.mjs';
import { studioActions } from './studio.mjs';
import { STUCK, Templates } from './outside.mjs';
import { readPage, SCHEME as PAGES } from './pages.mjs';
import { closed, listener, outOfSight, Thumbnails } from './thumbnails.mjs';
import { answerOf, living, Watch } from './watch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ORIGIN = 'noacg-creator://app';
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png' };
const POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
  "img-src 'self' data:", 'frame-src http://127.0.0.1:*',
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

/** The live preview's rows for changing values, which this page shows too. */
const ROWS = new Set(['tune-rows.js', 'motion.js', 'tune.js']);

/** The page's own files, and nothing else on the disk. */
async function page(request) {
  const { pathname } = new URL(request.url);
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!/^[\w-]+\.\w+$/.test(name)) return new Response('Not found', { status: 404 });
  const bytes = await fs.readFile(ROWS.has(name) ? fileURLToPath(import.meta.resolve(`@noacg/cli/dist/preview/${name}`)) : path.join(HERE, 'ui', name)).catch(() => null);
  return bytes ? new Response(bytes, { headers: { 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream', 'content-security-policy': POLICY } }) : new Response('Not found', { status: 404 });
}

/** Windows shows messages only for a program that it knows from the Start menu. It also remembers the picture in the
 *  taskbar by this name: "studio.noacg.creator" belongs to the first test builds, which still had Electron's. */
const ID = 'NoaCG.Creator';
const CONTACT = 'mailto:contact.noacg@gmail.com';
function inStartMenu() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const link = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'NoaCG Creator.lnk');
  let there = null;
  try { there = shell.readShortcutLink(link); } catch { /* the first start */ }
  // The folder of the program can have moved.
  if (there?.target !== process.execPath || there.appUserModelId !== ID) shell.writeShortcutLink(link, there ? 'replace' : 'create', { target: process.execPath, cwd: path.dirname(process.execPath), appUserModelId: ID, description: 'NoaCG Creator' });
}

/** Whether this is the copy that the installer for Windows made. A folder that somebody unpacked stays as it is. */
const installed = () => process.platform === 'win32' && app.isPackaged && path.dirname(process.execPath).toLowerCase() === path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'NoaCG Creator').toLowerCase();

/** The commit that this copy was made from, and its day. A developer's own has none. */
function madeFrom() {
  try { return JSON.parse(readFileSync(path.join(HERE, '..', 'build.json'), 'utf8')); } catch { return null; }
}

/** The texts of the licences. On a Mac they lie inside the program, which is moved to another folder. */
const LICENCES = { creator: 'LICENSE.txt', parts: 'Licences.txt', electron: 'LICENSE.electron.txt', chromium: 'LICENSES.chromium.html' };
const licence = (which) => path.join(process.platform === 'darwin' ? path.join(process.resourcesPath, 'licences') : path.dirname(process.resourcesPath), LICENCES[which]);

/** So many times in a minute the page of the window is loaded again without a question. */
const RELOADS = 3;

/** @param {object} options replaces parts of the workbench, for the tests. With `trial` it only shows that it can
 *  start: out of sight, in the folder `data`, without a look at the computer or the internet. */
export async function start(options = {}) {
  app.setName('NoaCG Creator');
  app.setAppUserModelId(ID);
  if (options.data) app.setPath('userData', options.data);
  // Two windows on one project would undo each other's work.
  if (!app.requestSingleInstanceLock()) return app.quit();
  protocol.registerSchemesAsPrivileged([{ scheme: 'noacg-creator', privileges: { standard: true, secure: true } }, { scheme: PAGES, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
  // Electron fetches a dictionary from Google for each session as soon as it is there.
  app.on('session-created', (one) => one.setSpellCheckerLanguages([]));
  // A graphic could tell a stranger's server something by the names that it has looked up, which no policy holds back.
  app.commandLine.appendSwitch('blink-settings', 'dnsPrefetchingEnabled=false');
  await app.whenReady();
  if (!options.trial) inStartMenu();
  // A developer starts it in a terminal, which has them already.
  let finding = null;
  const folders = () => (finding ??= app.isPackaged ? findPath().catch(() => {}).finally(() => { finding = null; }) : null);
  // On Windows it has the newest ones when it starts.
  const ready = process.platform === 'win32' ? null : folders();

  // In memory: what a graphic's own pages store is gone when Creator closes.
  const own = session.fromPartition('creator');
  own.protocol.handle('noacg-creator', page);
  // Asked for only when a page loads, and then the workbench is there.
  const origins = () => bench.graphics.map((one) => one.origin);
  closed(own, origins);

  const data = app.getPath('userData');
  const placeFile = path.join(data, 'window.json');
  const { bounds, maximized, zoom } = fitting(options.trial ? null : readPlace(placeFile), [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map(({ workArea }) => workArea));
  const window = new BrowserWindow({
    ...bounds, minWidth: LEAST.width, minHeight: LEAST.height, show: false,
    backgroundColor: '#0d0f13', autoHideMenuBar: true, title: 'NoaCG Creator',
    // The program for Windows has the icon in every size, which is sharper than one picture made smaller.
    ...(!(app.isPackaged && process.platform === 'win32') && { icon: path.join(HERE, 'ui', 'icon.png') }),
    webPreferences: { session: own, preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  const { webContents } = window;
  window.removeMenu();
  // Once more: between two screens with another scale, Windows takes the first size for that of the other one.
  if (bounds.x !== undefined) window.setBounds(bounds);
  const place = options.trial ? null : new Place({ file: placeFile, window, zoom });
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate(macMenu(webContents, (step) => place?.size(step))));
  // Also while the cursor is in a graphic's own page.
  webContents.on('before-input-event', (event, input) => {
    const step = sizeKey(input);
    if (step === null) return;
    event.preventDefault();
    place?.size(step);
  });
  webContents.on('zoom-changed', (_event, way) => place?.size(way === 'in' ? 1 : -1));
  webContents.on('did-finish-load', () => place?.show());
  webContents.on('context-menu', (_event, on) => {
    const rows = rowsFor(on, (text) => clipboard.writeText(text));
    if (rows.length) Menu.buildFromTemplate(rows).popup({ window, frame: on.frame });
  });
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event) => event.preventDefault());
  // A graphic stays on its own address: another program can listen on this computer too.
  webContents.on('will-frame-navigate', (event) => {
    const from = event.initiator?.url ?? '';
    if (from.startsWith('http') && new URL(from).origin !== new URL(event.url, from).origin) event.preventDefault();
  });

  const fetch = (...request) => net.fetch(...request);
  keepPagesIn(path.join(data, 'page'), fetch);
  // The installer brings the first one, which is in its place before any check begins.
  await readyPages(path.join(HERE, '..', 'page')).catch(() => {});
  if (!options.trial) void freshPage({ ask: true });
  // Not where the copies for Studio lie: that folder is emptied at every start.
  keepSignInIn(path.join(data, 'sign-in'));
  const version = options.version ?? app.getVersion();
  const build = options.build ?? madeFrom();
  const system = { win32: 'Windows', darwin: 'macOS' }[process.platform] ?? 'Linux';
  const reveal = options.reveal ?? ((file) => shell.showItemInFolder(file));
  const log = options.trial ? null : new Log({ folder: data, own: [`${ORIGIN}/`, pathToFileURL(path.join(HERE, '..')).href] });
  if (log) {
    log.start({ version, build: build?.commit.slice(0, 7), system, release: /^[\d.]*\d/.exec(process.getSystemVersion())?.[0], processor: process.arch });
    process.on('uncaughtExceptionMonitor', (error) => log.fault('program fault', error));
    process.on('unhandledRejection', (error) => { log.fault('program fault', Object(error)); console.warn(error); });
    app.on('child-process-gone', (_event, { type, reason }) => log.write('part died', { type: type.replaceAll(' ', '-'), reason }));
    webContents.on('unresponsive', () => log.write('window hangs'));
  }
  let planned = null;
  let last = Promise.resolve();
  const tell = () => {
    // An answer arrives word by word, so the page hears of it a few times a second. One look after another:
    // an older one that took longer would come last, and stay on the screen.
    dictation.follow();
    planned ??= setTimeout(() => {
      last = last.then(async () => {
        planned = null;
        thumbnails.follow(bench.graphics);
        templates.follow(bench.graphics);
        const now = await view().catch(() => null);
        if (!now || webContents.isDestroyed()) return;
        log?.follow(now);
        log?.change('update', { step: now.release.newer ? now.release.step : 'none', newer: now.release.newer, withdrawn: now.release.withdrawn });
        webContents.send('view', now);
        notices.follow(now, window.isFocused());
      }).catch(() => {});
    }, 80);
  };
  const hidden = outOfSight(origins);
  const thumbnails = new Thumbnails(tell, hidden, {
    play: (page, graphic) => templates.playOnce(page, graphic),
    typed: ({ name }) => bench.typedIn(name).fields,
    // A project that was left in the meantime has no pictures to show any more.
    words: ({ name }) => bench.valuesSeen(name).catch(() => null),
  });
  // What an earlier start left there is of no use.
  const pictures = path.join(data, 'pictures');
  await fs.rm(pictures, { recursive: true, force: true }).catch(() => {});
  const templates = new Templates({ frame: (name) => frame(name), window: hidden, ear: listener(origins), folder: pictures, onChange: tell });
  const notices = new Notices({
    show: options.notify ?? ((title, body) => {
      const message = new Notification({ title, body, silent: true });
      message.on('click', () => { if (window.isMinimized()) window.restore(); window.show(); window.focus(); });
      message.show();
      // Seen also where the system shows no messages.
      window.flashFrame(true);
      return () => { message.close(); if (!window.isDestroyed()) window.flashFrame(false); };
    }),
    tell: (news) => webContents.send('news', news),
    sound: (kind) => webContents.send('sound', kind),
    awake: () => { const id = powerSaveBlocker.start('prevent-app-suspension'); return () => powerSaveBlocker.stop(id); },
  });
  // Someone who signed in to an agent comes back to the window.
  window.on('focus', () => { notices.seen(); void bench.askAgain().catch(() => {}); });
  keepPartsIn(path.join(data, 'parts'));
  // On Linux without a keyring the words that it encrypts with are known to everybody.
  const able = () => safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  const key = new OwnKey({ file: path.join(data, 'claude-key'), fetch, crypt: { able, encrypt: (text) => safeStorage.encryptString(text), decrypt: (bytes) => safeStorage.decryptString(bytes) } });
  const keyed = { key, folder: path.join(data, 'claude'), get: (how) => getPart({ fetch, ...how }) };
  tidyClaude(keyed);
  const bench = new Workbench({
    data,
    documents: path.join(options.trial ? data : app.getPath('documents'), 'NoaCG Creator'),
    agents: Object.values(AGENTS),
    look: async (agent) => { await ready; return look(agent); },
    connect: async (request) => { await ready; return connect(request); },
    signIn,
    signedIn: (agent, file, key) => readSignedIn(agent, file, agentEnv(process.env, key ? agent : null, agent).env),
    levels: (agent, file) => readLevels(agent, file),
    ownLevel: (agent) => (agent.id === 'codex' ? codexLevel() : agent.ownKey ? null : undefined),
    keyed,
    validate: (folder, signal) => noacg(['validate', folder], { signal }),
    tryOut: async (graphic) => { const { ok, output } = await templates.tryOut(graphic); return { ok, output }; },
    picture: (graphic) => templates.picture(graphic),
    addTypeface: async (family, folder) => {
      const result = await noacg(['fonts', 'add', family, folder]);
      if (!result.ok) throw new Error(`The typeface could not be added. ${wentWrong(result)}`);
    },
    shrink: (picture) => {
      const whole = nativeImage.createFromBuffer(picture);
      return whole.isEmpty() ? null : `data:image/jpeg;base64,${whole.resize({ width: Math.min(640, whole.getSize().width) }).toJPEG(80).toString('base64')}`;
    },
    stage: ({ project, onChange, onLost }) => new Stage({ project, onChange, onLost, embedIn: ORIGIN, state: path.join(data, 'preview') }),
    ...options.bench,
    own: { page: readPage, ...options.bench?.own },
    onChange: tell,
  });
  const updates = new Updates({ version, folder: path.join(data, 'update'), able: installed(), fetch, onChange: tell, ...options.updates });
  /** Closing leads to a new start: the person pressed "Restart now", or opened Creator again while it closed. */
  let again = false;
  /** From the press of "Restart now" until GitHub has answered. */
  let restarting = null;
  const view = async () => {
    const now = await bench.view();
    const [stuck, shown] = [true, false].map((is) => now.graphics.filter((one) => watch.stuck(one) === is));
    return {
      ...now, version, build, release: updates.release, updates: updates.able ? now.updates : null, ...material.also(now), ...dictation.also(), ...studio.also(), browser: hasBrowser(), choices: CHOICES, grounds: GROUNDS,
      graphics: shown.map(({ missing, ...one }) => ({ ...one, thumbnail: thumbnails.of(one), ...(one.elsewhere && { elsewhere: templates.of({ ...one, missing }) }) })),
      cannot: [...now.cannot, ...stuck.map(({ name }) => ({ name, why: STUCK }))],
    };
  };
  const watch = new Watch({
    frames: () => webContents.mainFrame.frames, graphics: () => bench.graphics, onChange: tell,
    // The window has a process apart from every graphic. Were it ever the same one, a hung graphic is the smaller harm.
    end: (pid) => { if (pid !== webContents.mainFrame.osProcessId) process.kill(pid); },
  });
  void watch.run();

  const pages = () => webContents.mainFrame.frames.filter(living);
  const frame = (name) => {
    const one = bench.graphics.find((graphic) => graphic.name === name);
    return one && pages().find((child) => child.url.split('?')[0] === one.address);
  };
  /** One of the graphics that were made elsewhere, or undefined. */
  const foreign = (name) => bench.graphics.find((one) => one.name === name && one.elsewhere);

  const panelOf = (name) => pages().find((child) => child.url.startsWith(`${bench.graphics.find((one) => one.name === name)?.origin}/controlpanel.html`));
  /** What stands in the boxes of a graphic: by the word of its panel, and by what Creator knows. */
  const boxesOf = async (graphic) => {
    const files = await bench.valuesOf(graphic);
    const told = await answerOf(panelOf(graphic), nowShown());
    return [told, { ...bench.typedIn(graphic), files }];
  };
  const material = materialActions({ bench, window, ...options.material });
  const studio = studioActions({
    bench, scratch: path.join(data, 'studio'), onChange: tell, open: (url) => shell.openExternal(url),
    // Once more when the panel loaded again in between: it kept what was typed.
    shown: async (name) => await answerOf(panelOf(name), nowShown()) ?? answerOf(panelOf(name), nowShown()),
    where: async (name) => (await dialog.showSaveDialog(window, { defaultPath: name, filters: [{ name: path.extname(name).slice(1).toUpperCase(), extensions: [path.extname(name).slice(1)] }] })).filePath || null,
    sound: async () => (await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Sound (WAV)', extensions: ['wav'] }] })).filePaths[0] ?? null,
    copy: (text) => clipboard.writeText(text), reveal,
    ...options.studio,
  });
  const dictation = dictationActions({
    window, session: own, origin: ORIGIN, folder: path.join(data, 'speech'), fetch, project: () => bench.project?.id, system: material.also({}).dictation,
    choice: { get: () => bench.dictates, set: (how) => bench.setDictates(how) }, onChange: tell, ...options.dictation,
  });
  /** A question of a window that is minimized would stay out of sight with it. */
  const ask = async (question) => {
    if (window.isMinimized()) window.restore();
    return (await dialog.showMessageBox(window, { cancelId: 1, noLink: true, ...question })).response === 0;
  };
  let asking = null;
  /** Whether the agents may be cut off: yes, no, or null when the computer shuts down before there is an answer. */
  const sure = async (button) => {
    if (!bench.cutsOff) return true;
    asking = new AbortController();
    const { signal } = asking;
    const yes = await ask({ message: `An agent is not done yet. ${button} anyway?`, detail: 'It stops where it is. What it has made so far is kept.', buttons: [button, 'Cancel'], defaultId: 1, signal }).catch(() => true);
    asking = null;
    return signal.aborted ? null : yes;
  };
  const actions = {
    ...material.actions,
    ...dictation.actions,
    ...studio.actions,
    view,
    create: (name) => bench.create(String(name)),
    open: (id) => bench.open(String(id)),
    close: () => bench.close(),
    folder: async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
      if (!canceled) await bench.adopt(filePaths[0]);
    },
    find: async (id) => {
      const { canceled, filePaths } = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
      if (!canceled) { await bench.projects.moved(String(id), filePaths[0]); await bench.open(String(id)); }
    },
    // An agent that was installed just now can stand in a folder that is new too.
    agents: async () => { await folders(); await bench.findAgents(); },
    agent: (id) => bench.pickAgent(String(id)),
    models: () => bench.askModels(),
    model: (value) => bench.pickModel(String(value)),
    level: (value) => bench.pickLevel(String(value)),
    fresh: async () => { await bench.newChat(); return true; },
    savekey: (text) => bench.saveKey(String(text)),
    removekey: () => bench.removeKey(),
    keylimit: (dollars) => bench.setLimit(Number(dollars)),
    getprogram: () => bench.getProgram(),
    keypage: () => shell.openExternal(KEYS_PAGE),
    spentpage: () => shell.openExternal(SPENT_PAGE),
    signin: (id, way = 0) => bench.signInTo(id && String(id), Number(way)),
    renameproject: (id, name) => bench.renameProject(String(id), String(name)),
    removeproject: (id) => bench.removeProject(String(id)),
    rename: (graphic, name) => bench.renameGraphic(String(graphic), String(name)),
    unsay: (text) => bench.unsay(String(text)),
    duplicate: (graphic) => bench.duplicate(String(graphic)),
    arrange: (graphic, before) => bench.arrange(String(graphic), before === null ? null : String(before)),
    remove: (names) => bench.removeGraphics([names].flat().map(String)),
    keepversion: (graphic) => bench.keepVersion(String(graphic)),
    datafolder: () => shell.openPath(data),
    /** What the button in the notice about a newer version says. */
    getnewer: async () => {
      const { step } = updates.release;
      if (step === 'link') return shell.openExternal(await whereTo('get', fetch));
      if (step === 'offered') return updates.get();
      if (step !== 'ready') return;
      if (asking || restarting) return;
      const mine = restarting = {};
      try {
        if (!await sure('Restart')) return;
        // Asked before the window goes: without an answer there is nothing to restart for.
        if (!await updates.stillGood()) { if (updates.release.step === 'ready') throw new Error('GitHub did not answer, so the new version was not installed. Creator tries again when you close it.'); return; }
        // Closing was pressed meanwhile, and that has asked for itself.
        if (restarting !== mine) return;
        again = true;
        window.close();
      } finally { if (restarting === mine) restarting = null; }
    },
    report: async () => shell.openExternal(await whereTo('report', fetch)),
    whatsnew: async () => shell.openExternal(await whereTo('changes', fetch)),
    guide: async () => shell.openExternal(await whereTo('guide', fetch)),
    /** What helps with a fault, for the person to paste where they like. */
    details: async () => {
      const { agents } = await bench.view();
      clipboard.writeText([
        `NoaCG Creator ${version}${build ? ` (${build.commit.slice(0, 7)}, ${build.date})` : ''}`,
        `${system} ${process.getSystemVersion()}, ${process.arch}`,
        ...agents.map(({ name, version: has }) => `${name}: ${has ?? 'not found'}`),
        `Chrome or Edge: ${hasBrowser() ? 'found' : 'not found'}`,
      ].join('\n'));
      return true;
    },
    showlog: () => reveal(log.file),
    licence: async (which) => {
      if (!Object.hasOwn(LICENCES, which)) return;
      if (!app.isPackaged) throw new Error('Only a finished copy of Creator has this file');
      const wrong = await shell.openPath(licence(which));
      if (wrong) throw new Error(wrong);
    },
    /** Shown, never opened: on a Mac a folder can be a program. */
    showfolder: async (id) => {
      const one = (await bench.projects.list()).find((project) => project.id === String(id));
      if (one && !one.missing) reveal(one.folder);
    },
    /** A fault of the page itself. */
    fault: (error) => log?.fault('page fault', Object(error)),
    help: (id) => { const agent = Object.values(AGENTS).find((one) => one.id === id); if (agent) return shell.openExternal(agent.install); },
    /** A link in an answer or in the page, in the person's own browser. */
    link: (url) => (/^https?:\/\//i.test(url) || url === CONTACT ? shell.openExternal(new URL(url).href) : undefined),
    rule: (was, rule) => bench.house.set(was === null ? null : String(was), String(rule)),
    rules: (text, follow) => bench.house.take(String(text), follow === true),
    style: (name, value) => bench.setStyle({ [String(name)]: String(value) }),
    send: async (text, points = [], versions = false, { fresh = false, like = null, on = null, again = null } = {}, project) => {
      return await bench.send(String(text), points.map(({ graphic, selector, text: shows }) => ({ graphic: String(graphic), selector: String(selector), text: String(shows) })), versions === true || (Array.isArray(versions) && versions.length === 3 && versions.map(({ agent, model }) => ({ agent: String(agent), ...(model && { model: String(model) }) }))), { fresh: fresh === true, like: like && String(like), on: on && String(on), again: again && String(again) }, project === undefined ? undefined : String(project)) !== false;
    },
    resend: (id, number = null, agent = null) => bench.resend(String(id), { number: number === null ? null : Number(number), agent: agent && String(agent) }),
    letgo: (id, number) => bench.letGo(String(id), number === undefined || number === null ? undefined : Number(number)),
    draft: (id, text) => bench.keepDraft(String(id), String(text)),
    shown: (id, graphic) => bench.keepShown(String(id), String(graphic)),
    back: (id) => bench.takeBack(String(id)),
    sendwaiting: (id) => bench.sendWaiting(String(id)),
    answer: (id, answer) => bench.answer(String(id), answer === 'allow' ? answer : 'refuse'),
    auto: (on) => bench.setAuto(on === true),
    news: async (what, on) => {
      // First, so that "off" counts at once, also when the disk does not take the choice.
      if (what === 'updates') void updates.setAuto(on === true);
      await bench.setNews(String(what), on === true);
      return true;
    },
    place: async (name) => { await bench.setPlace(String(name)); return true; },
    key: (id, on) => bench.setKey(String(id), on === true),
    /** The answers to a question of the agent's own, or null for none. */
    reply: (id, answers) => bench.answer(String(id), answers && typeof answers === 'object' ? answers : null),
    stop: () => bench.stop(),
    undo: (at) => boxed(() => bench.undo(at === undefined ? undefined : String(at))),
    redo: (below) => boxed(() => bench.redo(Number.isInteger(below) ? below : undefined)),
    /** Clicks the first of these graphics that shows something at this place. */
    click: async (names, x, y) => {
      for (const name of names) if (await answerOf(frame(name), clickAt(x, y))) return name;
    },
    /** The parts of these graphics that lie in a box. */
    within: async (names, box) => (await Promise.all(names.map(async (name) => (await answerOf(frame(name), within(box)) ?? []).map((part) => ({ ...part, graphic: name }))))).flat(),
    /** Where the parts of a graphic are, or nothing for one that was made elsewhere. */
    shapes: (name) => (foreign(name) ? null : answerOf(frame(name), shapesOf())),
    more: (name) => answerOf(frame(name), clickedMore()),
    /** Presses Play, Next, Update or Stop below the picture. */
    press: (name, button, key) => (foreign(name) ? templates.press(foreign(name), button, key) : answerOf(panelOf(name), pressPanel(button))),
    /** Shows a cue of a graphic on its picture. Nothing is written, and the boxes below keep what is in them. */
    showcue: async (name, at, saw) => {
      const values = await bench.valuesOfCue(String(name), Number(at), saw);
      return Boolean(values && await answerOf(panelOf(name), showCue(values)));
    },
    /** A field that the person names, or takes away again. */
    field: (name, field, there) => bench.nameField(String(name), String(field), there === true),
    /** What the person typed for a graphic that was made elsewhere. */
    type: (name, key, value) => { if (foreign(name)) templates.type(foreign(name), String(key), typeof value === 'boolean' ? value : String(value)); },
    /** What can be edited of the selected element, and how it looks now. */
    about: async (graphic, selector) => {
      if (foreign(graphic)) return null;
      const looks = await answerOf(frame(graphic), measure(selector));
      if (!looks) return null;
      const { shows, ...how } = looks;
      const known = await bench.about(graphic, selector);
      const { text } = wordsOf(selector, known.text, ...await boxesOf(graphic));
      // A clock is set by the script of the graphic. What is typed into it here would be gone with its next step.
      return { ...how, ...known, text, ...((shows === null || (text !== shows && /^[-+]?\d{1,3}([:.]\d\d?){1,3}$/.test(shows))) && { text: null }) };
    },
    text: async (graphic, selector, text) => {
      const known = foreign(graphic) ? null : (await bench.about(graphic, selector)).text;
      const { field, over } = wordsOf(selector, known, ...known === null ? [null] : await boxesOf(graphic));
      return boxed(() => bench.setText({ graphic, selector, text: String(text), field, over }));
    },
    typeface: (graphic, selector, family) => bench.setTypeface({ graphic, selector, family: String(family), wear: () => answerOf(frame(graphic), wearing(String(family))) }),
    color: (graphic, selector, color) => bench.setColor({ graphic, selector, color: String(color) }),
    /** What can be changed of a graphic with sliders and lists, and one such change. */
    tuned: (graphic) => bench.tuned(String(graphic)),
    tune: async (graphic, change, everywhere) => { await bench.tune(String(graphic), Object(change), everywhere === true); return true; },
    face: async (graphic, name, family) => (await bench.setFace({ graphic: String(graphic), name: String(name), family: String(family), wear: () => answerOf(frame(String(graphic)), wearing(String(family))) })).kept,
    tuneBack: async (graphic, keys, everywhere, parts) => { await bench.tuneBack(String(graphic), Array.isArray(keys) ? keys.map(String) : null, everywhere === true, isMotionParts(parts) ? parts : []); return true; },
    size: (graphic, selector, pixels) => bench.setSize({ graphic, selector, pixels: Number(pixels) }),
  };
  const answer = async (event, name, work, ...args) => {
    // Only the page itself, never a graphic in one of its frames.
    if (event.senderFrame !== webContents.mainFrame || !work) throw new Error('Refused');
    try { return { value: await work(...args) ?? null }; } catch (error) { log?.fault(`could not ${name}`, error); return { error: inWords(error) }; }
  };
  ipcMain.handle('do', (event, name, ...args) => answer(event, name, Object.hasOwn(actions, name) && actions[name], ...args));
  ipcMain.handle('take', (event, files) => answer(event, 'take', material.take, files));

  // The graphic loads again whenever its files change, by an edit, an undo or an agent. Its panel then
  // hears which values the files hold now. One look at the files after another: an older answer that
  // came last would put the old values back.
  let looks = Promise.resolve();
  const passOn = async () => {
    for (const child of pages()) {
      const one = bench.graphics.find(({ origin }) => child.url.startsWith(`${origin}/`));
      if (!one) continue;
      if (one.elsewhere) { void answerOf(child, hearClicks()); void templates.loaded(one).catch(() => { /* it is gone */ }); continue; }
      if (child.url.startsWith(`${one.origin}/controlpanel.html`)) {
        // Without the files' values nobody knows whether the typed ones still fit. It is asked again when it has loaded again.
        const about = await bench.valuesOf(one.name).then((files) => [files, bench.typedIn(one.name)]).catch(() => [{}]);
        void answerOf(child, panelLook(...about));
      }
      else {
        void answerOf(child, hearClicks());
        if (!one.panel) void answerOf(child, firstPlay());
      }
    }
  };
  let queued = false;
  const lookAgain = () => {
    // One that has not begun yet sees this frame too.
    if (queued) return;
    queued = true;
    looks = looks.then(() => { queued = false; return passOn(); }).catch(() => {});
  };
  webContents.on('did-frame-finish-load', lookAgain);
  /** Something that can put a word back into a box below the picture, also when no file changed and nothing loads again. */
  async function boxed(work) {
    const { renewals } = bench;
    try { return await work(); } finally { if (bench.renewals !== renewals) lookAgain(); }
  }

  let closing = false;
  // The computer shuts down, or the person signs out: no time to install anything.
  let ending = false;
  const shutdown = new AbortController();
  /** The question about what could not be saved stands. */
  let unsaved = false;
  const shutsDown = () => { ending = true; asking?.abort(); if (closing) shutdown.abort(); };
  for (const what of ['query-session-end', 'session-end']) window.on(what, shutsDown);
  // Only Windows tells it to a window.
  powerMonitor.on('shutdown', shutsDown);
  // Somebody works here again, so the computer did not shut down after all.
  window.on('focus', () => { if (!closing) ending = false; });
  window.on('close', (event) => {
    // While it saves or asks, a second try to close does not go past that. A computer that shuts down does.
    if (closing && ending) return;
    event.preventDefault();
    if (!closing) void leave();
  });
  const leave = async () => {
    if (asking) return;
    restarting = null;
    // "Restart now" has asked already.
    const yes = again || ending || await sure('Close');
    if (yes === false || closing) return;
    closing = true;
    // The question goes, and the window under it gets the focus: that is no person who works here again.
    if (yes === null) ending = true;
    if (ending) shutdown.abort();
    place?.keep();
    dictation.close();
    window.hide();
    notices.close();
    thumbnails.close();
    watch.close();
    studio.end();
    // The window comes back for the question alone: everything in it has ended.
    const askOn = async (question, signal) => {
      unsaved = true;
      window.show();
      const on = await ask({ ...question, cancelId: 0, defaultId: 0, signal }).catch(() => false);
      unsaved = false;
      if (!window.isDestroyed()) window.hide();
      return on;
    };
    void (async () => {
      const kept = await saveAll({ save: () => bench.end(), ask: askOn, shutdown: shutdown.signal });
      const restart = again;
      // Only when everything is on the disk. Opened again meanwhile, it opens at once instead.
      const runs = kept && !ending && await updates.install({ again: restart, wanted: () => !ending && again === restart }).catch(() => false);
      if (again && !runs && !ending) app.relaunch();
      log?.end();
      window.destroy();
    })();
  };
  app.on('second-instance', () => { if (closing && !unsaved) { again = true; return; } if (window.isMinimized()) window.restore(); window.focus(); });
  app.on('window-all-closed', () => app.quit());

  if (!options.trial) {
    const died = [];
    webContents.on('render-process-gone', async (_event, { reason }) => {
      log.write('window died', { reason });
      if (closing || reason === 'clean-exit') return;
      const now = Date.now();
      died.push(now);
      if (died.filter((at) => now - at < 60_000).length > RELOADS) {
        const yes = await ask({ message: 'The window of Creator keeps failing.', detail: 'Your projects are kept.', buttons: ['Try again', 'Close Creator'], defaultId: 0 });
        if (closing) return;
        if (!yes) return void window.close();
        died.length = 0;
      }
      await window.loadURL(`${ORIGIN}/`).then(() => webContents.send('news', { kind: 'failed', title: 'The window failed and was opened again', body: 'Your projects are kept' }), (error) => log.fault('window not loaded', error));
    });
  }
  // A page that dies already here is loaded again, and needs its window.
  await window.loadURL(`${ORIGIN}/`).catch((error) => { if (options.trial) throw error; log.fault('window not loaded', error); });
  if (options.trial) return { window, bench };
  if (maximized) window.maximize();
  window.show();
  void bench.findAgents();
  // Only a packaged program is a version that was released.
  if (app.isPackaged || options.updates) void bench.choicesRead().then((chosen) => updates.look(chosen.updates)).catch(() => { /* the next start looks again */ });
  return { window, bench };
}

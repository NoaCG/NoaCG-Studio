// Dictation on this computer, for the window: who may open the microphone and when, the engine in a process of its own,
// and everything that ends listening. src/speech.mjs keeps the course of it, app/ui/speak.mjs has the microphone.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { powerMonitor, shell, utilityProcess } from 'electron';
import { isPress, Speech } from '../src/speech.mjs';
import { SpeechParts } from '../src/speech-parts.mjs';

const LIST = JSON.parse(readFileSync(new URL('../src/speech.json', import.meta.url), 'utf8'));

/** The engine, which gets sound and gives words. It has nothing of the person's: no settings, no keys. */
function engineOf({ engine, model }) {
  const own = ['SystemRoot', 'TEMP', 'TMP'];
  const child = utilityProcess.fork(fileURLToPath(new URL('../src/speech-engine.mjs', import.meta.url)), [engine, model], {
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => own.includes(name))), stdio: 'ignore', serviceName: 'NoaCG Creator dictation',
  });
  return {
    post: (message) => child.postMessage(message),
    end: () => child.kill(),
    onMessage: (hear) => child.on('message', hear),
    onEnd: (then) => child.once('exit', () => then()),
  };
}

/** @param {{ window: import('electron').BrowserWindow, session: import('electron').Session, origin: string, folder: string, fetch: typeof fetch,
 *            project: () => string | undefined, choice: { get: () => string | undefined, set: (how: string) => Promise<void> }, system: boolean, onChange: () => void,
 *            list?: object, platform?: string, engine?: (parts: { engine: string, model: string }) => object, times?: object }} parts
 *  `system` is whether the computer has a dictation of its own that Creator can start */
export function dictationActions({ window, session, origin, folder, fetch, project, choice, system, onChange, list = LIST, platform, engine = engineOf, times }) {
  const { webContents } = window;
  const parts = new SpeechParts({ folder, list, fetch, platform });
  let [done, told] = [0, 0];
  let looked = 0;
  let trouble = null;
  /** The project that listening belongs to, and whether the page may ask for the microphone, once. */
  let [at, may] = [null, false];
  const speech = new Speech({
    times,
    // One that is not right is gone then, and the next press asks for the download.
    start: async () => { try { await parts.checkEngine(); } finally { onChange(); } return engine(parts); },
    tell: (what) => {
      if (what.state !== 'starting') may = false;
      if (!webContents.isDestroyed()) webContents.send('speech', what);
    },
  });
  /** What is said for one project never comes into another. */
  const follow = () => { if (speech.state !== 'off' && project() !== at) speech.leave(); };

  const wanted = isPress(webContents, origin);
  session.setPermissionRequestHandler((contents, permission, answer, details) => {
    const yes = may && speech.state === 'starting' && wanted(contents, permission, details);
    if (yes) may = false;
    answer(yes);
  });

  for (const event of ['blur', 'hide', 'minimize']) window.on(event, () => { if (speech.state === 'listening' || event !== 'blur') speech.end('away'); });
  for (const event of ['lock-screen', 'suspend']) powerMonitor.on(event, () => speech.end('away'));
  // The page hears no key that was pressed in a graphic.
  webContents.on('before-input-event', (_event, { type, key }) => { if (type === 'keyDown' && key === 'Escape' && webContents.focusedFrame !== webContents.mainFrame) speech.end(); });
  webContents.on('render-process-gone', () => speech.leave());

  return {
    follow,
    close: () => { parts.stop(); speech.close(); },
    /** What the page has to know. Nothing where there is no engine for this computer. */
    also: () => ({ speech: parts.can ? { has: parts.has, size: parts.size, done: parts.getting ? done : null, trouble, how: choice.get() ?? null, system } : null }),
    actions: {
      /** The press that begins. Everything until the page hears the number happens at once, so an end comes after it. */
      hear: () => {
        if (!parts.has || !project()) throw new Error('Dictation is not ready yet.');
        // The last words of the press before are still coming.
        if (speech.state === 'writing') return null;
        at = project();
        const number = speech.begin();
        may = speech.state === 'starting';
        return number;
      },
      /** The page has the microphone. No means that it closes it at once. */
      hearing: (number) => {
        follow();
        // The question of the system can stand there while the person is somewhere else already.
        if (!window.isFocused()) speech.end('away');
        return speech.opened(number);
      },
      heard: (number, sound) => {
        follow();
        // Linux does not tell when the screen is locked, so it is asked.
        if (process.platform === 'linux' && Date.now() - looked > 1000) { looked = Date.now(); if (powerMonitor.getSystemIdleState(60) === 'locked') speech.end('away'); }
        return sound instanceof Float32Array && speech.sound(number, sound);
      },
      hearend: () => speech.end(),
      /** Downloads it. The person has seen how large it is. */
      getspeech: async () => {
        trouble = null;
        const getting = parts.get((now) => { done = now; if (Date.now() - told > 500) { told = Date.now(); onChange(); } });
        await choice.set('here');
        onChange();
        // A stop is no fault. What went wrong stays until the next try, however long the download took.
        await getting.catch((error) => { if (error.name !== 'AbortError') trouble = error.message; });
        onChange();
      },
      stopspeech: () => parts.stop(),
      removespeech: async () => { speech.close(); await parts.remove(); onChange(); },
      dictateby: async (how) => { if (['here', 'computer'].includes(how)) await choice.set(how); },
      microphones: () => (process.platform === 'win32' ? shell.openExternal('ms-settings:privacy-microphone') : undefined),
    },
  };
}

// The checks of the graphic itself: this program runs `noacg validate`, whatever the agent said.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { agentEnv, AS_NODE, noacgEntry, ownSignIn } from './agents.mjs';
import { snapshot } from './files.mjs';
import { freshPage } from './page.mjs';

/** The line in which the command names the page that it worked with (cli/src/bridgeClient.ts). */
const PAGE = /^Page: (site|kept), .*made (\S+)\r?\n?/gm;

/** Whether Google Chrome or Microsoft Edge is where they install themselves, which is where the command looks for them
 *  (cli/src/browser.ts). Every check needs one of the two. */
export function hasBrowser(env = process.env, platform = process.platform) {
  const places = {
    win32: [env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']].filter(Boolean).flatMap((base) => [path.win32.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.win32.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]),
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  }[platform] ?? ['/opt/google/chrome/chrome', '/opt/microsoft/msedge/msedge'];
  return Boolean(env.NOACG_BROWSER) || places.some((file) => fs.existsSync(file));
}

/** One `noacg` command. `said` is its answer alone, for `--json`. `kept` is the date of the page it worked with, when noacg.studio could not be reached. */
export const noacg = (args, { cwd, env = { ...agentEnv().env, ...ownSignIn() }, timeout = 180_000, signal } = {}) => new Promise((resolve) => {
  execFile(process.execPath, [noacgEntry(), ...args], { cwd, env: { ...env, ...AS_NODE }, timeout, signal, windowsHide: true, maxBuffer: 16e6 }, (error, stdout, stderr) => {
    const kept = [...stderr.matchAll(PAGE)].find(([, from]) => from === 'kept')?.[2];
    const output = `${stdout}${stderr.replace(PAGE, '')}`.trim();
    const away = error && missing(output, error);
    void freshPage();
    resolve({ ok: !error, output, said: stdout, ...(away ? { away } : kept && { kept }) });
  });
});
/** Why the command could not do its work, or null. Then nothing was checked, so nothing was found either:
 *  it works with a page of noacg.studio in Chrome or Edge.
 *  @returns {'studio'|'browser'|'blocked'|'old'|'photoshop'|'slow'|null} */
function missing(output, error) {
  if (/No NoaCG bridge at/.test(output)) return 'studio';
  if (/No Chromium found/.test(output)) return 'browser';
  if (/is installed but could not start here/.test(output)) return 'blocked';
  if (/This NoaCG speaks bridge v/.test(output)) return 'old';
  if (/cannot read Photoshop files yet/.test(output)) return 'photoshop';
  return error?.killed && !error.code ? 'slow' : null;
}
/** The same in words, for the person. */
export const SAID = {
  studio: 'noacg.studio could not be reached. Check the internet connection, then try again.',
  browser: 'Google Chrome or Microsoft Edge was not found on this computer. Install one of them, then try again.',
  blocked: 'Google Chrome or Microsoft Edge could not start. Restart the computer, then try again.',
  old: 'noacg.studio needs a newer version of Creator. Get that one, then try again.',
  photoshop: 'Creator needs the internet once to learn to read Photoshop files. Connect, then try again.',
  slow: 'The check took too long. Close other programs, then try again.',
};
/** What went wrong with the command. */
export const wentWrong = ({ output, away }) => SAID[away] ?? output.split('\n')[0];
/** What a command said about its error, without what is for a terminal. */
export const inWords = (error) => SAID[missing(error)] ?? (error === 'fetch failed' ? SAID.studio : error.replace(/\bfetch failed\b/, 'noacg.studio could not be reached'));

/** What a graphic calls itself on its page. */
const named = (file) => { const page = fs.readFileSync(file, 'utf8'); return [/<title>[^<]*/i, /"?description"?\s*:\s*"[^"]*/].map((sign) => sign.exec(page)?.[0] ?? '').join('\n'); };

/** Folders that hold a graphic: the highest ones with an HTML file and its style or script beside it.
 *  @param {string[]} [known] graphics by their folders, whatever is in them: those that came from elsewhere */
export function packagesIn(project, known = []) {
  const found = [];
  const walk = (dir) => {
    if (dir !== project && known.includes(nameIn(project, dir))) return void found.push({ dir, pages: [], known: true });
    let all;
    // An agent can remove a folder while this looks.
    try { all = fs.readdirSync(dir, { withFileTypes: true }); } catch (error) { if (dir === project) throw error; return; }
    const entries = all.filter((entry) => !entry.name.startsWith('.') && entry.name !== 'node_modules');
    // What `noacg pack` made for OBS and vMix holds copies of the graphics, with a program that serves them.
    if (dir !== project && ['payload.json', 'relay.py'].every((name) => entries.some((entry) => entry.isFile() && entry.name === name))) return;
    // Beside a graphic from elsewhere there can be a copy of it, and an OGraf graphic needs no page.
    const pages = entries.filter((entry) => entry.isFile() && (/\.html$/i.test(entry.name) || (known.length && /\.(htm|ograf\.json)$/i.test(entry.name)))).map((entry) => entry.name);
    if (pages.length || (dir === project && known.includes('.'))) found.push({ dir, pages });
    // The project's own folder can be a graphic and still hold more of them.
    if (!pages.length || dir === project) for (const entry of entries) if (entry.isDirectory()) walk(path.join(dir, entry.name));
  };
  walk(project);
  const [top] = found;
  if (top?.dir !== project) return found.map(({ dir }) => dir);
  // Only with a style or a script beside it: a folder inside a graphic can hold a page as well.
  const inside = found.slice(1).filter(({ dir, known: sure }) => sure || ['css', 'js'].some((name) => fs.existsSync(path.join(dir, name))));
  // An agent that names the whole project to a NoaCG tool can leave a copy of its one graphic there.
  const copy = !known.includes('.') && inside.some(({ dir, pages }) => pages.some((name) => name !== 'controlpanel.html' && top.pages.includes(name) && named(path.join(dir, name)) === named(path.join(project, name))));
  return [...(copy ? [] : [top]), ...inside].map(({ dir }) => dir);
}

const nameIn = (project, dir) => path.relative(project, dir).split(path.sep).join('/') || '.';
/** The same folders by their names in the project. */
export const graphicsIn = (project, known) => packagesIn(project, known).map((dir) => nameIn(project, dir));

/** Checks every graphic in the project and keeps its pictures. It works on a copy, because `noacg
 *  validate` also writes: it renews the parts of a package that it generates. The copy after that is
 *  what two moments are compared by, so a renewed part never looks like a change by the agent. */
export async function checkProject(project, { env, pictures, scratch }) {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  fs.cpSync(project, scratch, { recursive: true, verbatimSymlinks: true });
  const graphics = [];
  for (const dir of packagesIn(scratch)) {
    const name = nameIn(scratch, dir);
    const shots = path.join(pictures, name.replace(/[^\w-]+/g, '-'));
    const { ok, output } = await noacg(['validate', dir, '--screenshots', shots], { env });
    const files = fs.existsSync(shots) ? fs.readdirSync(shots).filter((file) => /\.(png|jpe?g)$/i.test(file)) : [];
    graphics.push({ name, ok, output, pictures: files.map((file) => path.join(shots, file)) });
  }
  const files = snapshot(scratch);
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  return { ok: graphics.length > 0 && graphics.every((graphic) => graphic.ok), graphics, files };
}

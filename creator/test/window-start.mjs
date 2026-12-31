// The window for the journeys in window.mjs, window-show.mjs and window-import.mjs. Everything is the real program, except the agent.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, dialog, session, shell } from 'electron';
import { start } from '../app/start.mjs';
import { AGENTS, AS_NODE, ownSignIn } from '../src/agents.mjs';
import { claudeSession } from '../src/claude.mjs';
import { noacg, SAID } from '../src/check.mjs';
import { AgentSession } from '../src/session.mjs';
import { maker } from '../src/starts.mjs';
import { StandInEar } from './stand-in-ear.mjs';
import { standInUpdate } from './stand-in-update.mjs';
import { studioAnswers } from './studio-answers.mjs';

const root = process.env.CREATOR_TEST;
// A microphone that beeps. Creator still says who may open it: the switch that says yes to everybody is not here.
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
// Or one that plays a recording.
if (process.env.SPEECH_VOICE) app.commandLine.appendSwitch('use-file-for-fake-audio-capture', process.env.SPEECH_VOICE);
// What is no text must not be written as one: “[object HTMLParagraphElement]” stood in place of a warning once. Such a line is a fault of
// the page in every journey, wherever it stands.
const onlyWords = () => {
  const NOT = /\[object [A-Z]/;
  const look = (node) => {
    const all = node.nodeType === Node.ELEMENT_NODE ? [node, ...node.querySelectorAll('*')] : [];
    const said = [node.textContent, ...all.flatMap((one) => [...one.attributes].map(({ value }) => value))].find((text) => NOT.test(text ?? ''));
    if (said) reportError(new Error(`The window shows ${said.slice(Math.max(0, said.search(NOT) - 80)).slice(0, 200)}`));
  };
  new MutationObserver((all) => { for (const { type, target, addedNodes } of all) { if (type === 'childList') addedNodes.forEach(look); else look(target); } })
    .observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title', 'aria-label', 'placeholder'] });
};
app.on('web-contents-created', (_event, contents) => contents.on('dom-ready', () => {
  if (contents.getURL().startsWith('noacg-creator:')) contents.executeJavaScript(`(${onlyWords})()`).catch(() => { /* it closed */ });
}));
// Nobody is here to answer, so a walk that ends while the agent still works would wait for ever. A walk that is
// about a question gives its own answer.
/** Anthropic, for the walk with a key: it takes every key but one that ends in "BAD". */
if (process.env.CREATOR_KEY) void app.whenReady().then(() => {
  session.defaultSession.protocol.handle('https', (request) => {
    if (!/anthropic|claude/.test(request.url)) return Response.error();
    fs.appendFileSync(path.join(root, 'asked.txt'), `${request.method} ${request.url} ${request.headers.get('x-api-key')}\n`);
    if (fs.existsSync(path.join(root, 'offline.txt'))) return Response.error();
    return new Response('{}', { status: request.headers.get('x-api-key')?.endsWith('BAD') ? 401 : 200 });
  });
  shell.openExternal = async (url) => { fs.appendFileSync(path.join(root, 'pages.txt'), `${url}\n`); };
});
dialog.showMessageBox = async () => ({ response: 0 });
void start({
  data: path.join(root, 'data'),
  notify: (title, body) => { fs.appendFileSync(path.join(root, 'notices.txt'), `${title}: ${body}\n`); return () => {}; },
  // The computer's own dictation is not here, so the press is only counted.
  material: { open: { openPath: async (file) => { fs.appendFileSync(path.join(root, 'opened.txt'), file); return ''; } }, start: () => fs.appendFileSync(path.join(root, 'dictated.txt'), 'pressed ') },
  // Creator's own dictation has a walk of its own. Without a list there is only that of the computer, as on a Mac.
  dictation: { list: JSON.parse(process.env.SPEECH_LIST ?? '{"model":{"from":null,"files":[]},"engine":{}}'), ...(process.env.SPEECH_LIST && !process.env.SPEECH_VOICE && { platform: 'here', engine: () => new StandInEar(root) }) },
  ...(process.env.UPDATE && { version: '0.1.0', updates: standInUpdate(root) }),
  // Without the site it is the real thing: nobody is there to add anything to.
  studio: process.env.NOACG_URL ? {} : { studio: studioAnswers(root) },
  bench: {
    // What the check says is the real thing, unless a step of the journey wrote something else down.
    validate: async (folder, signal) => {
      const said = fs.readFileSync(path.join(root, 'check.txt'), { encoding: 'utf8', flag: 'a+' });
      const [how, kept] = said.split(' ');
      return how ? { ok: how === 'passed', output: 'The text is too small', ...(!['passed', 'fault'].includes(how) && { away: how }), ...(kept && { kept }) } : noacg(['validate', folder], { signal });
    },
    againAfter: 1000,
    own: { old: path.join(root, 'old'), first: process.env.CREATOR_FIRST === 'show',
      // A computer on which the browser that makes the graphics does not start.
      make: async () => { if (fs.existsSync(path.join(root, 'no-browser.txt'))) throw new Error(SAID.blocked); return maker(); } },
    documents: path.join(root, 'documents'),
    home: root,
    agents: [{ id: 'stand-in', name: 'Stand-in', needs: 'Needs a test', company: 'Example', uses: 'https://example.org/data', ways: [{ name: 'Sign in', is: true }], mode: 'default', auto: 'review', adapter: 'stand-in', asks: 'makes graphics without asking. It asks before every command.', unprotected: 'Nothing holds back a command that you allow.' },
    // A second one where a person has to choose.
    ...(process.env.CREATOR_TWO ? [{ id: 'other', name: 'Other', needs: 'Needs a test', company: 'Another', mode: 'default', adapter: 'stand-in' }] : []),
    ...(process.env.CREATOR_KEY ? [AGENTS['claude-key']] : [])],
    // On a slow computer the first answer takes a while.
    look: async (agent) => {
      if (agent.ownKey) return fs.existsSync(path.join(root, 'part.txt')) ? { version: '1', problem: null, help: '' } : { version: null, problem: 'Claude is not downloaded yet', help: '', part: true };
      while (fs.existsSync(path.join(root, 'slow.txt'))) await new Promise((resolve) => { setTimeout(resolve, 100); });
      return fs.existsSync(path.join(root, 'no-agent')) ? { version: null, problem: 'Stand-in is not installed', help: 'https://noacg.studio', get: 'echo "stand-in" | sh' } : { version: '1.2.3', problem: null, help: '' };
    },
    // What the agent's own sign-in would do and say.
    signedIn: async () => ({ yes: true, no: false }[fs.readFileSync(path.join(root, 'signed.txt'), { encoding: 'utf8', flag: 'a+' })] ?? null),
    signIn: async () => { fs.writeFileSync(path.join(root, 'signing.txt'), ''); while (fs.existsSync(path.join(root, 'signing.txt'))) await new Promise((resolve) => { setTimeout(resolve, 100); }); },
    connect: async (options) => {
      while (fs.existsSync(path.join(root, 'starts.txt'))) await new Promise((resolve) => { setTimeout(resolve, 100); });
      if (options.agent.ownKey) {
        const { own: { key: { secret } }, limit } = options;
        return AgentSession.start({
          ...options, secret, agent: { ...options.agent, session: claudeSession({ limit }) }, signIns: ['own_key'], mcpServers: [],
          start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in-keyed.mjs', import.meta.url))], options: {} },
          env: { ...process.env, ...AS_NODE, ANTHROPIC_API_KEY: secret, KEYED: path.join(root, 'how.json'), MEMORY: path.join(root, 'keyed.json') },
        });
      }
      return AgentSession.start({
        ...options, mcpServers: [],
        start: { file: process.execPath, args: [fileURLToPath(new URL(process.env.STAND_IN_SHOW ? 'stand-in-show.mjs' : 'stand-in.mjs', import.meta.url))], options: {} },
        env: { ...process.env, ...AS_NODE, STAND_IN_MEMORY: path.join(root, 'memory.json') },
      });
    },
  },
}).then(() => fs.writeFileSync(path.join(root, 'sign-in.txt'), ownSignIn().NOACG_CREDENTIALS_DIR));

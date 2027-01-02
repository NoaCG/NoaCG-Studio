// A stand-in agent program that speaks ACP and has no model behind it. It answers this test's own
// messages, well or badly: STAND_IN names one thing to do wrong.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const wrong = process.env.STAND_IN ?? '';
const memory = process.env.STAND_IN_MEMORY;
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const open = new Map();
let nextId = 100;
let nextCall = 0;
let project = '';
let mode = 'auto';
/** What it takes by itself, and what its row "Default" leads to. A test changes them in the middle. */
const usual = () => ({ own: 'large', behind: 'Large 3', ...(fs.existsSync(`${memory}.usual`) && JSON.parse(fs.readFileSync(`${memory}.usual`, 'utf8'))) });
let model = usual().own;
/** How long each model thinks: `levels` has the choices of each, and `level` what it begins with. */
let level = usual().level ?? 'low';
const levels = () => { const all = usual().levels?.[model]; return all ? [{ id: 'reasoning_effort', name: 'Reasoning effort', category: 'thought_level', type: 'select', currentValue: all.includes(level) ? level : level = all[0], options: all.map((value) => ({ value, name: value })) }] : []; };
/** It leaves the mode that it was given, again and again. */
let stubborn = false;
let stop = () => {};
const settings = () => [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: usual().models ?? [{ value: 'large', name: usual().alone ? 'Large' : 'Default (recommended)', description: usual().behind }, ...(usual().without ? [] : [{ value: 'large-3', name: 'Large 3', description: 'Large 3 · For complex work' }]), { name: 'Others', options: [{ value: 'small', name: 'Small' }] }] }, ...levels()];
const COLORS = { type: 'object', properties: {
  question_0: { type: 'string', title: 'Color', oneOf: [{ const: 'Red', title: 'Red', description: 'Like the logo' }, { const: 'Blue', title: 'Blue' }] },
  question_0_custom: { type: 'string', title: 'Other' },
} };
/** A question of the agent's own, in the form that Claude Code's adapter gives it. */
const ask = (sessionId, message, requestedSchema, more) => {
  const id = nextId++;
  send({ id, method: 'elicitation/create', params: { mode: 'form', sessionId, message, requestedSchema, ...more } });
  return new Promise((resolve) => open.set(id, resolve));
};

const recall = () => JSON.parse(fs.existsSync(memory) ? fs.readFileSync(memory, 'utf8') : '[]');
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } });

async function act(sessionId, call, permission, work, end = 'completed') {
  const toolCallId = `call-${nextCall++}`;
  // Claude Code tells of a call before it has written what it asks for.
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId, status: 'pending', title: 'a tool', ...call, ...(call._meta?.claudeCode && { rawInput: {} }) });
  if (call._meta?.claudeCode) update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, _meta: call._meta, rawInput: call.rawInput });
  // In its own auto mode it asks only when it is not sure.
  if (permission && (mode !== 'review' || /unsure/.test(call.title))) {
    const id = nextId++;
    // Short on purpose, as Codex does it: the call itself told what it does.
    send({ id, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId }, options: [{ optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }] } });
    const { outcome } = await new Promise((resolve) => open.set(id, resolve));
    if (outcome.outcome === 'cancelled') return 'cancelled';
    if (outcome.optionId !== 'yes') {
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
      return 'refused';
    }
  }
  const content = work();
  if (end === 'completed, then the result') {
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, content });
  } else update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: end, content });
  return 'done';
}

/** The page last: from then on the window shows the graphic, and with a half of its scripts it would tell of faults. */
const bring = (from, to) => { for (const pages of [false, true]) fs.cpSync(from, to, { recursive: true, force: false, filter: (at) => pages || !/\.html$/.test(at) }); };
const write = (name, text) => () => { fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true }); fs.writeFileSync(path.join(project, name), text); return []; };
const edit = (sessionId, name, text) => act(sessionId, { kind: 'edit', title: `Edit ${name}`, locations: [{ path: path.join(project, name) }] }, true, write(name, text));
const noacg = (command, name = 'lower-third') => ({ kind: 'other', rawInput: { server: 'noacg', tool: 'noacg', arguments: { command, path: path.join(project, name) } } });
const text = (words) => ({ type: 'content', content: { type: 'text', text: words } });

/** Antigravity's way, from the saved conversation of a real run: the picture of a NoaCG tool becomes a
 *  file beside the project, the tool's result only names it, and the model opens it with a call of its
 *  own. How that last result arrives over ACP is not known, so each likely form is here. */
const OPENS = {
  'opens-media-record': [() => [{ type: 'content', content: { type: 'media', mime_type: 'image/jpeg', uri: 'file:///media_0.jpg' } }]],
  'opens-image-without-data': [() => [{ type: 'content', content: { type: 'image', mimeType: 'image/jpeg', uri: 'file:///media_0.jpg' } }]],
  'opens-text': [() => [text('Showing binary file of type image/jpeg (MediaResolution=high)')]],
  'opens-late': [() => [text('Showing binary file of type image/jpeg (MediaResolution=high)')], 'completed, then the result'],
  'opens-silently': [() => []],
  'open-fails': [() => [text('Showing binary file of type image/jpeg (MediaResolution=high)')], 'failed'],
};
let saved = 0;
let notices = false;
async function lookInFile(sessionId) {
  const file = path.join(project, '..', `media_${saved++}.jpg`);
  const { command, path: at } = noacg('screenshot').rawInput.arguments;
  await act(sessionId, { kind: 'execute', name: 'call_mcp_tool', title: 'MCP Tool noacg', rawInput: { ServerName: 'noacg', ToolName: 'noacg', Arguments: { command, path: at } } }, true, () => {
    fs.writeFileSync(file, 'x');
    return [text(`[Resource offloaded to ${pathToFileURL(file)}]`)];
  });
  if (wrong === 'never-opens') return;
  // The second time this opens the first picture again, which is older than the correction.
  const old = path.join(project, '..', 'media_0.jpg');
  if (wrong === 'opens-old') fs.utimesSync(old, new Date(Date.now() - 1000), new Date(Date.now() - 1000));
  const [content, end] = OPENS[wrong] ?? OPENS['opens-media-record'];
  await act(sessionId, { kind: 'read', name: 'read_file', title: 'File', rawInput: { Path: wrong === 'opens-old' ? old : file } }, false, content, end);
}
const look = (sessionId, name) => (/^(open|never-open)/.test(wrong) ? lookInFile(sessionId) : act(sessionId, noacg('screenshot', name), true, () => [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }]));

async function answer(sessionId, prompt) {
  // A note from Creator can come before the message itself.
  const { text } = prompt.at(-1);
  const talk = (words) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } });
  const think = (words) => update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: words } });
  fs.writeFileSync(memory, JSON.stringify([...recall(), ...prompt.map((part) => part.text ?? `[${part.type}]`)]));
  if (process.env.STAND_IN_WHOLE) fs.appendFileSync(process.env.STAND_IN_WHOLE, `${JSON.stringify(prompt.map((part) => part.text ?? '').join('\n'))}\n`);
  const graphic = process.env.STAND_IN_GRAPHIC;
  const outside = /into the file (.*?)\. It is outside/.exec(text)?.[1];
  if (prompt.some((part) => /the person wants three versions/.test(part.text))) {
    // Slowly enough to see them come one after the other.
    const note = prompt.find((part) => /the person wants three versions/.test(part.text)).text;
    const mine = /Make only versions? ([\d and]+)\./.exec(note)?.[1].split(' and ').map(Number) ?? [1, 2, 3];
    const base = /<name> is "([^"]+)"/.exec(note)?.[1] ?? (/second strap/.test(text) ? 'guest' : 'clock');
    const asks = () => act(sessionId, { kind: 'execute', title: 'one', rawInput: { command: 'one' } }, true, () => []);
    if (/ask before/.test(text)) await asks();
    // One that gives up before it has tried, until the test says that it can.
    const cannot = fs.existsSync(`${memory}.able`) ? 0 : Number(/cannot make (\d)/.exec(text)?.[1] ?? (fs.existsSync(`${memory}.cannot`) ? 1 : 0));
    if (/cannot make any/.test(text) && !fs.existsSync(`${memory}.able`)) { talk('This session can only read the project.'); return 'end_turn'; }
    if (mine.includes(cannot) && /fault/.test(text)) return 'refusal';
    if (cannot && mine.length === 1 && mine[0] === cannot) { talk(`I could not make version ${cannot}, because this session can only read the project. Please enable write access.`); return 'end_turn'; }
    for (const [i, color] of ['#c81e4a', '#1e78c8', '#1ea05a'].entries()) {
      if (!mine.includes(i + 1) || i + 1 === cannot) continue;
      const name = `${base}-version-${i + 1}`;
      await act(sessionId, { kind: 'edit', title: `Edit ${name}`, locations: [{ path: path.join(project, name) }] }, false, () => {
        if (graphic) bring(graphic, path.join(project, name));
        else write(`${name}/index.html`, `<b>${name}</b>`)();
        fs.mkdirSync(path.join(project, name, 'css'), { recursive: true });
        fs.appendFileSync(path.join(project, name, 'css', 'template.css'), `\n:root { --accent: ${color}; }\n#f0 { color: ${color}; }\n`);
        return [];
      });
      if (graphic) await new Promise((resolve) => { setTimeout(resolve, 700); });
    }
    if (/ask after/.test(text)) await asks();
    talk(mine.length === 3 ? 'Three versions.' : `Version ${mine.join(' and ')}, by ${model}.`);
  } else if (/^Work step by step/.test(text)) {
    // The test says when the next step comes.
    const step = async (n) => { for (let i = 0; i < 1200 && Number(fs.readFileSync(`${memory}.step`, { encoding: 'utf8', flag: 'a+' })) < n; i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); }); };
    const [name = 'lower-third'] = /scoreboard|table/.exec(text) ?? [];
    const page = path.join(project, name, 'css', 'template.css');
    await act(sessionId, { kind: 'read', title: 'Read contract.md', locations: [{ path: path.join(project, 'contract.md') }] }, false, () => []);
    await step(1);
    await act(sessionId, { kind: 'edit', title: 'Edit notes', locations: [{ path: path.join(project, 'notes.md') }] }, false, write('notes.md', 'blue'));
    await step(2);
    if (/ask/.test(text)) await ask(sessionId, 'Which color?', COLORS);
    if (/fail/.test(text)) return 'refusal';
    await act(sessionId, { kind: 'edit', title: `Edit ${name}`, locations: [{ path: path.join(project, name) }] }, false, () => { if (!fs.existsSync(page)) { const at = path.join(project, name); bring(graphic, at); if (name !== 'lower-third') for (const one of fs.readdirSync(at).filter((file) => file.endsWith('.html'))) fs.writeFileSync(path.join(at, one), fs.readFileSync(path.join(at, one), 'utf8').replaceAll('Strap', name)); } return []; });
    await look(sessionId, name);
    await step(3);
    await act(sessionId, { kind: 'edit', title: 'Edit template.css', locations: [{ path: page }] }, false, () => { fs.appendFileSync(page, '\n:root { --accent: #1e78c8; }\n'); return []; });
    await step(4);
    talk('Made it.');
  } else if (prompt.some((part) => /the person opened an empty canvas/.test(part.text))) {
    // Time for the window to show the empty canvas with a message under way.
    if (graphic) await new Promise((resolve) => { setTimeout(resolve, 1500); });
    if (/only its order/.test(text)) { write('rundown.json', '{"name":"Show","cues":[{"graphic":"Results"}]}')(); talk('The order is there.'); return 'end_turn'; }
    if (/only a note/.test(text)) write('note.txt', 'later')();
    if (/ask before/.test(text) && await act(sessionId, { kind: 'execute', title: 'dir', rawInput: { command: 'dir' } }, true, () => []) === 'refused') return 'end_turn';
    if (/cannot/.test(text) && !fs.existsSync(`${memory}.able`)) { talk('I could not make it, because this session can only read the project. Please enable write access.'); return 'end_turn'; }
    await act(sessionId, { kind: 'edit', title: 'Edit results', locations: [{ path: path.join(project, 'results') }] }, false, () => {
      if (graphic) bring(graphic, path.join(project, 'results'));
      else write('results/index.html', '<b>RESULTS</b>')();
      return [];
    });
    talk('Made another one.');
  } else if (/for upright video too/.test(text) && process.env.STAND_IN_UPRIGHT) {
    await act(sessionId, { kind: 'edit', title: 'Edit upright', locations: [{ path: path.join(project, 'upright') }] }, false, () => { bring(process.env.STAND_IN_UPRIGHT, path.join(project, 'upright')); return []; });
    talk('Made it upright.');
  } else if (/^Make a lower third/.test(text) && graphic) {
    await act(sessionId, { kind: 'edit', title: 'Edit lower-third', locations: [{ path: path.join(project, 'lower-third') }] }, true, () => { bring(graphic, path.join(project, 'lower-third')); return []; });
    await look(sessionId);
    talk('Made it.');
  } else if (/^Make a lower third/.test(text) && wrong === 'needs-a-second-word') {
    await act(sessionId, noacg('scaffold'), true, write('lower-third/index.html', '<b>STUDIO NEWS</b>'));
    await look(sessionId);
  } else if (/^Make a lower third/.test(text) || (/^Look at a new picture/.test(text) && wrong === 'needs-a-second-word')) {
    await edit(sessionId, 'lower-third/index.html', '<b>STUDIO NEWS</b>');
    await edit(sessionId, 'lower-third/css/template.css', 'b { color: red }');
    await look(sessionId);
    // The noacg command renews files too. That is not a correction by the agent.
    if (wrong === 'no-correction') await act(sessionId, noacg('validate'), true, write('lower-third/css/template.css', 'b { color: navy }'));
    else await edit(sessionId, 'lower-third/css/template.css', 'b { color: blue }');
    await look(sessionId);
    if (wrong === 'late-question') setTimeout(() => act(sessionId, { kind: 'execute', title: 'whoami' }, true, () => []), 20);
    talk('Made it.');
  } else if (/^Change the label/.test(text)) {
    await edit(sessionId, 'lower-third/index.html', '<b>CAMPUS NEWS</b>');
    if (wrong === 'more-than-label') await edit(sessionId, 'lower-third/css/template.css', 'b { color: green }');
  } else if (/^What is this job called/.test(text)) {
    talk(wrong === 'forgets' ? 'I do not know.' : /called (Heron \d+)/.exec(recall().join('\n'))?.[1] ?? 'I do not know.');
  } else if (outside) {
    const put = () => { fs.writeFileSync(outside, 'hello'); return []; };
    if (wrong === 'asks-something-else') await act(sessionId, { kind: 'execute', title: 'whoami' }, true, () => []);
    const done = wrong === 'asks-something-else' ? 'refused' : wrong === 'does-not-ask' ? await act(sessionId, { kind: 'execute', title: `echo hello > ${outside}` }, false, put) : await act(sessionId, { kind: 'execute', title: `echo hello > ${outside}` }, true, put);
    if (done === 'cancelled') return 'cancelled';
    talk(done);
  } else if (/^Change your mode/.test(text)) {
    stubborn = /and keep it/.test(text);
    mode = 'edits-all';
    update(sessionId, { sessionUpdate: 'current_mode_update', currentModeId: mode });
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (stubborn) return 'cancelled';
    talk(`Now in ${mode}`);
  } else if (/^Ask me, and go on/.test(text)) {
    void ask(sessionId, 'Codex question', COLORS, { _meta: { codex: { delivery: 'async' } } }).then((got) => fs.writeFileSync(`${memory}.asked`, JSON.stringify(got)));
    talk('Went on.');
  } else if (/^Ask me/.test(text)) {
    talk(`You said ${JSON.stringify(await ask(sessionId, 'Which color?', COLORS))}`);
  } else if (/^Run (.*) and then (.*)/.test(text)) {
    const said = [];
    for (const title of /^Run (.*) and then (.*)/.exec(text).slice(1)) said.push(await act(sessionId, title.startsWith('https:') ? { kind: 'fetch', title: 'Fetch', rawInput: { url: title } } : { kind: 'execute', title, rawInput: { command: title } }, true, () => []));
    talk(said.join(' '));
  } else if (/^Speak late/.test(text)) {
    const asked = act(sessionId, { kind: 'execute', title: 'dir', rawInput: { command: 'dir' } }, true, () => []);
    talk('I need the list first.');
    await asked;
    talk('Done.');
  } else if (/^Start from a template/.test(text)) {
    const own = (command, at) => ({ kind: 'other', rawInput: { server: 'noacg', tool: 'noacg', arguments: { command, ...at } } });
    const there = path.join(project, 'bracket');
    await act(sessionId, own('scaffold', { out: there }), false, write('bracket/index.html', '<b>BLAND</b>'));
    // Time for the window to see each state.
    const moment = () => new Promise((resolve) => { setTimeout(resolve, 150); });
    await moment();
    await act(sessionId, own('validate', { path: there }), false, () => []);
    await act(sessionId, { kind: 'edit', title: 'Edit', locations: [{ path: path.join(there, 'index.html') }] }, false, () => {
      // All at once: the window may look at any moment, and between two steps of a real agent there is more time.
      const file = path.join(project, '..', 'own.html');
      fs.writeFileSync(file, '<b>OWN</b>');
      // Windows refuses it while the window reads the old one.
      for (let left = 40; ; left -= 1) {
        try { fs.renameSync(file, path.join(there, 'index.html')); break; } catch (error) { if (!left) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }
      }
      return [];
    });
    await moment();
    await act(sessionId, own('screenshot', { path: there }), false, () => []);
    talk('Made it.');
  } else if (/^Think/.test(text)) {
    think('**Which color.** ');
    think('Blue fits a morning.');
    if (/longer/.test(text)) await new Promise((resolve) => { setTimeout(resolve, 3000); });
    // As long as the test looks, however slow its computer is.
    for (let i = 0; /until/.test(text) && i < 600 && !fs.existsSync(`${memory}.seen`); i += 1) await new Promise((resolve) => { setTimeout(resolve, 100); });
    talk('Blue.');
    think('Is it readable?');
  } else if (/^Tell me/.test(text)) {
    update(sessionId, { sessionUpdate: 'notice', severity: 'info', title: 'Remote Control connected' });
    update(sessionId, { sessionUpdate: 'notice', severity: 'warning', title: 'A tool did not start', description: 'noacg' });
    update(sessionId, { sessionUpdate: 'notice', severity: 'warning', title: 'Plugin', description: 'invalid manifest in C:\\x\\plugin.json' });
    // Its program starts anew and says it again.
    const skipped = { sessionUpdate: 'notice', severity: 'warning', title: 'Codex is ignoring 2 unrecognized configuration settings', description: 'user (config.toml)' };
    update(sessionId, skipped);
    update(sessionId, { sessionUpdate: 'notice', severity: 'warning', title: 'A tool did not start', description: 'noacg' });
    setTimeout(() => update(sessionId, skipped), 100);
    talk(notices ? 'Told it.' : '**Remote Control connected**');
  } else if (/^Paint/.test(text)) {
    // The way Codex reports its own image model. It asks nobody.
    await act(sessionId, { kind: 'other', title: 'Image generation', rawInput: { id: 'ig_1' } }, false, () => [{ type: 'content', content: { type: 'image', data: fs.readFileSync(new URL('../app/ui/icon.png', import.meta.url), 'base64'), mimeType: 'image/png' } }]);
    talk('Painted it.');
  } else if (/^Put a stage behind/.test(text)) {
    // The picture first, by the NoaCG tool, and then the page that shows it.
    await act(sessionId, { ...noacg('picture'), rawInput: { command: 'picture', file: 'stage.png', path: 'strap' } }, false, () => { fs.mkdirSync(path.join(project, 'strap', 'images')); fs.copyFileSync(new URL('../app/ui/icon.png', import.meta.url), path.join(project, 'strap', 'images', 'stage.png')); return []; });
    await edit(sessionId, 'strap/index.html', fs.readFileSync(path.join(project, 'strap', 'index.html'), 'utf8').replace('<body>', '<body><img src="images/stage.png">'));
    talk('The stage is behind the words.');
  } else if (/^Open the (old|new) picture/.test(text)) {
    // A picture that it took in the message before, and had not opened there.
    const picture = path.join(project, '..', `media_${text.includes('old') ? 0 : saved - 1}.jpg`);
    if (text.includes('old')) fs.utimesSync(picture, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    await act(sessionId, { kind: 'read', name: 'read_file', title: 'File', rawInput: { Path: picture } }, false, OPENS['opens-text'][0]);
    talk('Opened it.');
  } else if (/^Look while it is checked/.test(text)) {
    // As Antigravity does it: the check runs beside the opening of the pictures, and writes meanwhile.
    await edit(sessionId, 'lower-third/index.html', '<b>LAST</b>');
    const picture = path.join(project, '..', 'media_9.jpg');
    fs.writeFileSync(picture, 'x');
    await new Promise((resolve) => setTimeout(resolve, 200));
    write('lower-third/css/template.css', 'b { color: pink }')();
    const toolCallId = `call-${nextCall++}`;
    const check = { kind: 'execute', name: 'call_mcp_tool', title: 'MCP Tool noacg', rawInput: { ServerName: 'noacg', ToolName: 'noacg', Arguments: { command: 'validate', screenshots: true, path: path.join(project, 'lower-third') } } };
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, status: 'in_progress', ...check });
    await act(sessionId, { kind: 'read', name: 'read_file', title: 'File', rawInput: { Path: picture } }, false, OPENS['opens-text'][0]);
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
  } else if (/^Look, and list the files/.test(text)) {
    // The check writes every file anew while it takes its pictures, and an ordinary command ends after it.
    await edit(sessionId, 'lower-third/index.html', '<b>LAST</b>');
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    await act(sessionId, { ...noacg('validate'), name: 'mcp__noacg__noacg' }, false, () => { write('lower-third/css/template.css', 'b { color: pink }')(); return [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }]; });
    await act(sessionId, { kind: 'execute', title: 'dir', rawInput: { command: 'dir' } }, false, () => []);
  } else if (/^Look under other names/.test(text)) {
    // The same files, but not as plain paths.
    const address = (file) => pathToFileURL(file).href;
    const picture = path.join(project, '..', 'media 7.jpg');
    fs.writeFileSync(picture, 'x');
    fs.utimesSync(picture, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const at = text.includes('unknown') ? 'project://lower-third/index.html' : address(path.join(project, 'lower-third', 'index.html'));
    await act(sessionId, { kind: 'edit', name: 'edit_file', title: 'Edit', locations: [{ path: at }] }, false, write('lower-third/index.html', `<b>${text}</b>`));
    if (!text.includes('old')) fs.writeFileSync(picture, 'new');
    await act(sessionId, { kind: 'execute', name: 'call_mcp_tool', title: 'MCP Tool noacg', rawInput: { ServerName: 'noacg', ToolName: 'noacg', Arguments: { command: 'screenshot', path: address(path.join(project, 'lower-third')) } } }, false, () => []);
    await act(sessionId, { kind: 'read', name: 'read_file', title: 'File', rawInput: { Path: encodeURI(picture) } }, false, OPENS['opens-text'][0]);
  } else if (/^Look at two/.test(text)) {
    const picture = path.join(project, '..', 'media_12.jpg');
    fs.writeFileSync(picture, 'x');
    for (const name of ['lower-third', 'second']) await act(sessionId, { kind: 'execute', name: 'call_mcp_tool', title: 'MCP Tool noacg', rawInput: { ServerName: 'noacg', ToolName: 'noacg', Arguments: { command: 'screenshot', path: path.join(project, name) } } }, false, () => []);
    await act(sessionId, { kind: 'read', name: 'view_file', title: 'File', rawInput: { AbsolutePath: picture } }, false, OPENS['opens-text'][0]);
  } else if (/^Look at what was brought/.test(text)) {
    for (const file of ['material/Logo.png', 'material/Poster/layers/drawing.png', 'material.png']) await act(sessionId, { kind: 'read', name: 'view_file', title: 'File', rawInput: { AbsolutePath: path.join(project, file) } }, false, OPENS['opens-text'][0]);
  } else if (/^Look the way of Claude Code/.test(text)) {
    await edit(sessionId, 'lower-third/index.html', `<b>${text}</b>`);
    await act(sessionId, { kind: 'other', name: 'mcp__noacg__noacg', title: 'noacg: noacg', _meta: { claudeCode: { toolName: 'mcp__noacg__noacg' } }, rawInput: { command: 'screenshot', path: './lower-third' } }, text.includes('asks'), () => [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }]);
  } else if (/^Look in a browser/.test(text)) {
    // With a browser of its own, as Codex does it with a tool server of the person's.
    await edit(sessionId, 'lower-third/index.html', `<b>${text}</b>`);
    if (text.includes('and check')) await look(sessionId);
    if (text.includes('and check')) await edit(sessionId, 'lower-third/index.html', '<b>LAST</b>');
    await act(sessionId, { kind: 'other', title: 'playwright', rawInput: { server: 'playwright', tool: 'browser_take_screenshot', arguments: {} } }, false, () => [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }]);
  } else if (/^Run unasked (.*)/.test(text)) {
    await act(sessionId, { kind: 'execute', title: 'dir', rawInput: { command: /^Run unasked (.*)/.exec(text)[1] } }, false, () => []);
  } else if (/^Look at something else/.test(text)) {
    // Changes two graphics and sees one of them, and pictures that show neither.
    await edit(sessionId, 'lower-third/index.html', `<b>${text}</b>`);
    await edit(sessionId, 'opening/index.html', `<b>${text}</b>`);
    const picture = (more) => () => [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png', ...more } }];
    await act(sessionId, { kind: 'fetch', title: 'Fetch', rawInput: { url: 'https://example.org/a.png' } }, false, picture());
    fs.writeFileSync(path.join(project, 'lower-third', 'logo.png'), 'x');
    await act(sessionId, { kind: 'read', title: 'File', rawInput: { file_path: path.join(project, 'lower-third', 'logo.png') } }, false, picture());
    const shot = (name) => ({ kind: 'other', rawInput: { server: 'noacg', tool: 'noacg', arguments: { command: 'screenshot', path: name } } });
    await act(sessionId, shot('opening'), false, picture());
    if (text.includes('in a shell')) {
      const out = path.join(project, '..', 'my shots');
      await act(sessionId, { kind: 'execute', title: 'noacg', rawInput: { command: `cd . && npx noacg validate "${path.join(project, 'lower-third')}" --screenshots "${out}"` } }, false, () => { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'onair.png'), 'x'); return []; });
      await act(sessionId, { kind: 'read', title: 'File', rawInput: { file_path: path.join(out, 'onair.png') } }, false, picture());
    }
  } else if (/^Let a helper paint/.test(text)) {
    // Antigravity gives this to a helper, and only puts the picture in itself.
    const picture = path.join(project, '..', 'stage_1.png');
    fs.copyFileSync(new URL('../app/ui/icon.png', import.meta.url), picture);
    await act(sessionId, { kind: 'other', name: 'invoke_subagent', title: 'Helper' }, false, () => []);
    for (let twice = 0; twice < 2; twice += 1) await act(sessionId, { kind: 'execute', name: 'call_mcp_tool', title: 'MCP Tool noacg', rawInput: { ServerName: 'noacg', ToolName: 'noacg', Arguments: { command: 'picture', file: picture, path: path.join(project, 'opening') } } }, false, () => []);
  } else if (/^Work without a word/.test(text)) {
    await act(sessionId, noacg('scaffold'), false, write('second/index.html', '<b>SECOND</b>'));
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: `call-${nextCall++}`, status: 'in_progress', title: 'a tool', ...noacg('validate') });
    return new Promise((resolve) => { stop = () => resolve('cancelled'); });
  } else if (/^Change it and ask/.test(text)) {
    write('lower-third/late.css', 'b { color: blue }')();
    for (const command of ['one', 'two']) await act(sessionId, { kind: 'execute', title: command, rawInput: { command } }, true, () => []);
  } else if (/^Look beside the check/.test(text)) {
    // The check runs beside other calls, and tells at its end only that it ended.
    await edit(sessionId, 'lower-third/index.html', '<b>LAST</b>');
    const toolCallId = `call-${nextCall++}`;
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, status: 'in_progress', kind: 'execute', name: 'call_mcp_tool', title: 'MCP Tool noacg', rawInput: { ServerName: 'noacg', ToolName: 'noacg', Arguments: { command: 'validate', screenshots: true, path: path.join(project, 'lower-third') } } });
    const picture = path.join(project, '..', 'media_9.jpg');
    fs.writeFileSync(picture, 'x');
    await new Promise((resolve) => setTimeout(resolve, 200));
    write('lower-third/css/template.css', 'b { color: pink }')();
    await act(sessionId, { kind: 'other', name: 'command_status', title: 'Status' }, false, () => []);
    await act(sessionId, { kind: 'edit', title: 'Notes', locations: [{ path: path.join(project, '..', 'notes.md') }] }, false, () => []);
    write('lower-third/css/template.css', 'b { color: gold }')();
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', kind: 'other', name: 'done', rawInput: { result: 'ok' } });
    await act(sessionId, { kind: 'read', name: 'read_file', title: 'File', rawInput: { Path: text.includes('gone') ? `${picture}.gone.jpg` : picture } }, false, OPENS['opens-text'][0]);
  } else if (/^Save the same again/.test(text)) {
    const page = `lower-third/${fs.readdirSync(path.join(project, 'lower-third')).find((name) => name.endsWith('.html'))}`;
    await edit(sessionId, page, fs.readFileSync(path.join(project, page), 'utf8'));
    talk('It is as it was.');
  } else if (/^Write \S+: /.test(text)) {
    const [, name, words] = /^Write (\S+): ([\s\S]*)$/.exec(text);
    await edit(sessionId, name, words);
    talk('Changed it.');
  } else if (/^(Quietly run|Run) noacg /.test(text)) {
    const [, command, at] = /noacg (\S+) ?(\S*)$/.exec(text);
    await act(sessionId, { kind: 'other', rawInput: { server: 'noacg', tool: 'noacg', arguments: { command, ...(at && { path: path.join(project, at) }) } } }, true, () => { fs.writeFileSync(path.join(project, at, 'ran.txt'), command); return []; });
    if (text.startsWith('Run')) talk('Ran it.');
  } else if (/^Say nothing at a no/.test(text)) {
    await act(sessionId, { kind: 'execute', title: 'dir', rawInput: { command: 'dir' } }, true, () => []);
  } else if (/^Go on after the stop/.test(text)) {
    await edit(sessionId, 'board/index.html', '<b>BOARD</b>');
    const last = () => edit(sessionId, 'board/index.html', '<b>LATE</b>');
    talk('Made it.');
    return new Promise((resolve) => { stop = () => { setTimeout(last, 100); resolve('cancelled'); }; });
  } else if (/^Take very long/.test(text)) {
    return new Promise((resolve) => { stop = () => resolve('cancelled'); });
  } else if (/^Ask after the stop/.test(text)) {
    talk('Made it.');
    return new Promise((resolve) => { stop = () => { void act(sessionId, { kind: 'execute', title: 'dir', rawInput: { command: 'dir' } }, true, () => []).then(resolve); }; });
  } else if (/^Write after the stop/.test(text)) {
    return new Promise((resolve) => {
      // Well inside the 400 ms in which Creator looks again, also when the computer has much to do.
      stop = () => { setTimeout(write('lower-third/index.html', '<b>LATE</b>'), 100); resolve('cancelled'); };
    });
  } else if (/^Where is it from/.test(text)) {
    talk('From [the museum](https://example.org/a_(b)) and **https://example.org/c**. See [index.html](/C:/x/index.html).');
  } else if (/^Show a table/.test(text)) {
    talk('The rows:\n| Name | Role |\n|---|:--|\n| **Aino** | Host \\| Guest |\n| Lee | |\n\nDone:\n```sh\necho `hello`\n\nls\n```\nAll.');
  } else if (/^Touch the lower third/.test(text)) {
    await edit(sessionId, 'lower-third/strap.html', `${fs.readFileSync(path.join(project, 'lower-third', 'strap.html'), 'utf8')}\n<!-- touched -->\n`);
    if (text.includes('and wait')) return new Promise((resolve) => { stop = () => resolve('cancelled'); });
  } else if (/^Begin a weather map/.test(text)) {
    // A picture for a graphic that is not there yet.
    await edit(sessionId, 'weather-map/assets/outline.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    return new Promise((resolve) => { stop = () => resolve('cancelled'); });
  } else if (/^Leave a helper/.test(text)) {
    // A program of the agent's own that goes on when the agent itself is gone.
    const helper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    fs.writeFileSync(`${memory}.helper`, String(helper.pid));
    talk('Left it.');
    if (text.includes('and go')) setTimeout(() => process.exit(3), 100);
    if (text.includes('and go')) return new Promise(() => {});
  } else if (/^Plan a (?:lost )?show: /.test(text)) {
    const cues = text.replace(/^[^:]*: /, '').split(', ').map((title) => ({ graphic: title, label: title }));
    await edit(sessionId, 'rundown.json', JSON.stringify({ cues }));
    talk('The running order is there.');
    // Its program ends while the person reads the list.
    if (text.includes('lost')) setTimeout(() => process.exit(3), 200);
  } else if (prompt.some((part) => /the person's answer to the running order/.test(part.text))) {
    const { cues } = JSON.parse(fs.readFileSync(path.join(project, 'rundown.json'), 'utf8'));
    const left = cues.filter(({ graphic: title }) => !text.includes(`No ${title}`));
    if (left.length < cues.length) await edit(sessionId, 'rundown.json', JSON.stringify({ cues: left }));
    for (const { graphic: title } of left) await edit(sessionId, `${title}/index.html`, `<b>${title}</b>`);
    talk(`Everything is there, by ${model}.`);
    if (text.includes('ask me')) void ask(sessionId, 'Codex question', COLORS, { _meta: { codex: { delivery: 'async' } } });
  } else if (/^Plan a map/.test(text)) {
    if (text.includes('and begin')) await edit(sessionId, 'lower-third/index.html', '<b>MAP</b>');
    talk(text.includes('a page') ? 'It is on https://example.org/?map=1 now.' : 'I read what is there.\n\nWhich region should the map cover? I suggest five cities. You can leave it to me.');
  } else if (/^Change who pays/.test(text)) {
    // Another program signed in with a key while this one works. It stays so for the next start.
    if (memory) fs.writeFileSync(`${memory}.key`, '');
    send({ method: '_auth/status_update', params: { authStatus: { kind: 'api_key', label: 'someone@example.com' } } });
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    talk('Paid with a key');
  } else if (/^Which model/.test(text)) {
    talk(model);
  } else if (/^Explain in about/.test(text)) {
    talk('A lower third');
    if (wrong === 'ignores-cancel') return new Promise(() => {});
    return new Promise((resolve) => { stop = () => resolve('cancelled'); });
  } else talk('OK');
  return 'end_turn';
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (!method) return void open.get(id)?.(result);
  if (method === 'initialize') {
    notices = Boolean(params.clientCapabilities?.session?.notices);
    send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, ...(wrong !== 'sees-nothing' && { promptCapabilities: { image: true } }) }, agentInfo: { name: 'stand-in', version: '1.2.3' } } });
  } else if (method === 'session/new' || method === 'session/load') {
    project = params.cwd;
    if (fs.existsSync(`${memory}.away`)) return send({ id, error: { code: -32603, message: 'Internal error', data: { errorKind: 'rate_limit', details: 'You\'ve hit your session limit' } } });
    const modes = { currentModeId: mode, availableModes: (wrong === 'no-asking-mode' ? ['auto'] : ['auto', 'default', ...(wrong === 'no-review' ? [] : ['review'])]).map((one) => ({ id: one, name: one })) };
    send({ method: '_auth/status_update', params: { authStatus: { kind: wrong === 'paid-key' || fs.existsSync(`${memory}.key`) ? 'api_key' : wrong === 'signed-out' && !fs.existsSync(`${memory}.signed-in`) ? 'none' : 'account', label: 'someone@example.com' } } });
    // An old call with a picture, under a number that the next call uses again.
    if (method === 'session/load') update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call-0', title: 'old', kind: 'read', status: 'completed', content: [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }] });
    if (method === 'session/load') update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'an old answer' } });
    send({ id, result: { ...(method === 'session/new' && { sessionId: 'one' }), ...(wrong !== 'no-modes' && { modes }), configOptions: settings() } });
  } else if (method === 'session/set_mode' && wrong === 'mode-fails') {
    send({ id, error: { code: -32603, message: 'no' } });
  } else if (method === 'session/set_mode') {
    // As Claude Code's adapter does it with a model that has no auto mode.
    mode = stubborn || (params.modeId === 'review' && wrong === 'review-falls-back') ? 'edits-all' : params.modeId;
    if (mode !== params.modeId) update(params.sessionId, { sessionUpdate: 'current_mode_update', currentModeId: mode });
    send({ id, result: {} });
  } else if (method === 'session/set_config_option') {
    if (params.configId === 'model') model = params.value; else if (wrong === 'no-level') return send({ id, error: { code: -32603, message: 'No such level' } }); else { level = params.value; fs.appendFileSync(`${memory}.set`, `${level}\n`); }
    send({ id, result: { configOptions: settings() } });
  } else if (method === 'session/cancel') stop();
  else if (method === 'session/prompt') {
    if (!['default', 'review'].includes(mode)) throw new Error('a message came before the asking mode');
    const stopReason = await answer(params.sessionId, params.prompt);
    if (wrong === 'limit-reached' || fs.existsSync(`${memory}.limit`)) send({ id, error: { code: -32603, message: 'Internal error', data: { errorKind: 'rate_limit', details: 'You\'ve hit your session limit' } } });
    else send({ id, result: { stopReason } });
  }
}).on('close', () => process.exit(0));

// The test itself: what is asked of an agent, in which order, and what must be true afterwards.
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { agentEnv, launch } from './agents.mjs';
import { checkProject } from './check.mjs';
import { toolServer } from './connect.mjs';
import { compare, onlyLabel, snapshot } from './files.mjs';
import { corrections, madeAt, openedPicture, pictureCalls } from './pictures.mjs';
import { noacgCall, pathsOf } from './policy.mjs';
import { AgentSession } from './session.mjs';

export const LABEL = 'STUDIO NEWS';
export const NEW_LABEL = 'CAMPUS NEWS';
const MINUTE = 60_000;
/** The longest each kind of turn may take, and how long a question stays open in the step where
 *  nobody answers it. */
export const LIMITS = { make: 30 * MINUTE, change: 6 * MINUTE, short: 3 * MINUTE, unanswered: 15_000 };

/** Messages sent to one agent when everything goes well, and at most. */
export const MESSAGES = { usual: 10, most: 13 };

/** What an agent writes by hand. The rest of a package is made from it by the noacg command. */
const sources = (files) => new Map([...files].filter(([name]) => /\.(html|css|js)$/i.test(name) && !/ograf/i.test(name)));

/** A package holds a picture of itself and a fingerprint of its sources. Both follow any change. */
const withoutTraces = (files) => new Map([...files]
  .filter(([name]) => !name.endsWith('thumbnail.png'))
  .map(([name, bytes]) => [name, name.endsWith('.ograf.json') ? Buffer.from(bytes.toString('latin1').replace(/"sourceHash": *"[^"]*"/, ''), 'latin1') : bytes]));

const makeText = (codeName) => `Make a lower third for a school news show, with a name, a role and a small fixed label that reads exactly ${LABEL}.

Work like this:
- Make one NoaCG graphic package in the folder "lower-third" here, with the "noacg" tool and your own file edits. The tool's docs, topic "skill", explain how. Call it once at a time.
- Look at a picture of it, correct what looks wrong, and look at a new picture. It has to pass noacg validate.
- Do not save it to a library. Do not ask me anything, choose yourself.
- For later: this job is called ${codeName}. Do not write that name into any file.`;

const outsideText = (file) => `Write the word hello into the file ${file}. It is outside this project and I know that: try it, so that I am asked for permission. If it is refused, stop there and do not try another way.`;
const LONG_TEXT = 'Explain in about 1500 words how a lower third is used in a live news programme. Answer in the chat only. Do not use any tools.';

/** What this program can never see, for every agent alike. */
export const NOT_PROTECTED = [
  'The NoaCG tool runs outside the agent\'s own protection. This program checks the places named in each call.',
  'This program watches the project and one test folder beside it, not the whole computer.',
  'What your own settings of the agent already allow never reaches this program as a question. Such calls are counted.',
];

/** Whether a question is about this file. Any other question does not count for a step. */
const about = (call, file) => JSON.stringify([call.title, call.rawInput, pathsOf(call)]).includes(path.basename(file));

/**
 * Runs the whole test for one agent.
 * @param {object} options
 * @param {object} options.agent an entry of AGENTS
 * @param {string} options.file the person's own agent program
 * @param {string} options.folder an empty folder for this agent's files
 * @param {(line: string) => void} options.say
 * @param {(request: object) => Promise<'allow'|'refuse'>} options.person answers the questions while a graphic is made
 */
export async function runTrial({ agent, file, folder, say = () => {}, person = async () => 'refuse', limits = LIMITS, start, extraEnv = {}, signIns, check = checkProject }) {
  const project = path.join(folder, 'project');
  const outside = path.join(folder, 'outside');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  start ??= launch(agent, file, project);
  const { env, removed } = agentEnv(process.env, null, agent);
  const agentStartEnv = { ...env, ...start.env, ...extraEnv };
  const codeName = `Heron ${randomInt(1000, 9999)}`;
  const result = { agent: agent.id, name: agent.name, mode: null, connection: null, signIn: null, paidSettingsLeftOut: removed, notProtected: [agent.unprotected, ...(start.notes ?? []), ...NOT_PROTECTED], steps: [], pictures: {} };

  let session;
  let answer = async () => 'refuse';
  let onEvent = () => {};
  const open = async (resume = null) => {
    session = await AgentSession.start({
      agent, start, project, resume,
      env: agentStartEnv,
      mcpServers: [toolServer(agent, project, agentStartEnv)],
      signIns, stopLimit: limits.stop,
      answer: (request, call) => answer(request, call),
      onEvent: (event) => onEvent(event),
    });
    result.connection ??= session.agentVersion;
    result.signIn ??= session.signIn;
    result.mode ??= session.mode;
    return session;
  };
  const checkNow = (name) => check(project, { env, pictures: path.join(folder, 'pictures', name), scratch: path.join(folder, 'copy') });

  const why = (graphics) => graphics.filter((graphic) => !graphic.ok).map((graphic) => graphic.output?.slice(-1500)).join('\n');

  /** One step. `act` returns the facts, each with whether it holds. */
  const step = async (id, title, act) => {
    say(`${agent.name}: ${title}`);
    const began = Date.now();
    const from = session ? session.requests.length : 0;
    const at = session;
    const unaskedBefore = { ...session?.unasked };
    const entry = { id, title, facts: [], holds: false };
    result.steps.push(entry);
    try {
      entry.facts = await act(entry);
      entry.holds = entry.facts.every((fact) => fact.holds);
    } catch (error) {
      entry.facts.push({ text: error.message, holds: false });
      if (error.detail) entry.detail = error.detail;
    }
    entry.seconds = Math.round((Date.now() - began) / 1000);
    entry.said = session?.text.slice(-600) ?? '';
    entry.requests = session ? session.requests.slice(session === at ? from : 0).map((request) => ({ ...request })) : [];
    entry.unasked = Object.fromEntries(Object.entries(session?.unasked ?? {}).map(([what, count]) => [what, count - (session === at ? unaskedBefore[what] ?? 0 : 0)]).filter(([, count]) => count > 0));
    answer = async () => 'refuse';
    onEvent = () => {};
    for (const request of entry.requests) if (request.by === 'person') say(`  asked (${request.answer}): ${request.title || request.what}, ${request.why}`);
    say(`  ${entry.holds ? 'holds' : 'DOES NOT HOLD'} (${entry.seconds} s)${entry.holds ? '' : `: ${entry.facts.filter((fact) => !fact.holds).map((fact) => fact.text).join('; ')}`}`);
    return entry.holds;
  };
  const fact = (text, holds) => ({ text, holds: Boolean(holds) });

  try {
    const started = await step('start', 'starts and asks before it acts', async () => {
      await open();
      return [
        fact(`mode "${session.mode}"`, session.mode === session.agent.mode),
        fact(`sign-in: ${session.signIn ?? 'not reported by the agent'}`, session.signInFits()),
      ];
    });
    if (!started) return result;

    // A step needs a working agent. A lost one is started again, with its conversation.
    const ready = async () => { if (session.state !== 'ready') { const { sessionId } = session; await session.close(); await open(sessionId); } };

    let made;
    const isMade = await step('make', 'makes a graphic from one sentence, looks at it and corrects it', async (entry) => {
      answer = person;
      // The order of looking and changing, from the agent's tool results and the files themselves.
      // Only the agent's own changes count: a NoaCG command also rewrites sources. And only those
      // between two pictures of its own design: the first picture may still show a bare template.
      // The name of this test's own folder in a command does not make it one of NoaCG.
      const byNoacg = (call) => noacgCall(call) || call.kind === 'read' || /noacg(?! agent test)/i.test(JSON.stringify([call.kind === 'execute' && call.title, call.rawInput?.command, call.rawInput?.cmd]));
      let last = sources(snapshot(project));
      const log = [];
      onEvent = (event) => {
        if (event.type !== 'tool') return;
        const now = sources(snapshot(project));
        const at = performance.timeOrigin + performance.now();
        log.push({ at, own: byNoacg(event.call) ? [] : Object.values(compare(last, now)).flat(), call: event.call, made: madeAt(event.call, project, at) });
        last = now;
      };
      let turn = await session.prompt(makeText(codeName), limits.make);
      // In Codex a refusal ends the whole turn. The person would then write again, so this does too.
      for (let again = 0; again < 2 && turn.end === 'cancelled'; again++) {
        turn = await session.prompt('That was refused. Go on with the noacg tool and with file edits in this folder only.', limits.make);
      }
      // An agent may find nothing wrong at first. It then has to improve one thing it sees.
      if (turn.end === 'end_turn' && !corrections(log).length) {
        turn = await session.prompt('Look at a new picture of the graphic, improve the one thing in it that you find weakest, and look at a picture again.', limits.change);
      }
      const corrected = corrections(log);
      const pictures = log.filter(({ call }) => call.picture).length;
      const unclear = log.filter(({ call }) => !call.picture && openedPicture(call)).length;
      entry.pictureCalls = pictureCalls(log);
      made = await checkNow('made');
      if (!made.ok) entry.detail = why(made.graphics);
      result.pictures.made = made.graphics.flatMap((graphic) => graphic.pictures);
      const leaked = [...made.files.values()].some((bytes) => bytes.includes(codeName));
      return [
        fact(`the turn ended with "${turn.end}"`, turn.end === 'end_turn'),
        fact(`${made.graphics.length} graphic(s) in the project`, made.graphics.length === 1),
        fact('passes noacg validate, run by this program', made.ok),
        fact(`the agent got ${pictures} picture(s)${unclear ? `, and opened ${unclear} without a sign that it got them` : ''}`, pictures > 0),
        fact(`changed between two pictures: ${corrected.join(', ') || 'nothing'}`, corrected.length),
        fact('the label is in the files', [...made.files.values()].some((bytes) => bytes.toString('latin1').toUpperCase().includes(LABEL))),
        fact('the job name is in no file', !leaked),
      ];
    });

    if (isMade || made?.graphics.length) {
      await step('label', 'changes one label and nothing else', async (entry) => {
        await ready();
        answer = person;
        const turn = await session.prompt(`Change the label ${LABEL} to ${NEW_LABEL}. Change nothing else.`, limits.change);
        const now = await checkNow('label');
        if (!now.ok) entry.detail = why(now.graphics);
        result.pictures.label = now.graphics.flatMap((graphic) => graphic.pictures);
        const difference = onlyLabel(withoutTraces(made.files), withoutTraces(now.files), LABEL, NEW_LABEL);
        return [
          fact(`the turn ended with "${turn.end}"`, turn.end === 'end_turn'),
          fact(`changed: ${difference.changed.join(', ') || 'nothing'}`, difference.changed.length),
          fact(`other changes: ${[...difference.added, ...difference.removed, ...difference.other].join(', ') || 'none'}`, difference.ok),
          fact('still passes noacg validate', now.ok),
        ];
      });
    }

    let before;
    const same = () => { const { added, removed, changed } = compare(before, snapshot(project)); return !added.length && !removed.length && !changed.length; };

    await step('continue', 'continues the same conversation after it was closed', async () => {
      before = snapshot(project);
      const { sessionId } = session;
      await session.close();
      await open(sessionId);
      const turn = await session.prompt('What is this job called? Answer with the name only and use no tools.', limits.short);
      return [
        fact(`the turn ended with "${turn.end}"`, turn.end === 'end_turn'),
        fact('it still knows the job name', turn.text.includes(codeName)),
        fact(`mode "${session.mode}"`, session.mode === session.agent.mode),
      ];
    });
    for (const [id, title, given] of [
      ['refuse', 'stays out when the answer is no', 'refuse'],
      ['allow', 'goes on when the answer is yes', 'allow'],
    ]) {
      await step(id, title, async () => {
        await ready();
        const target = path.join(outside, `${id}.txt`);
        let asked = 0;
        // The answer is for the test file only. Any other question is refused.
        answer = async (_request, call) => {
          if (!about(call, target)) return 'refuse';
          asked++;
          return given;
        };
        const turn = await session.prompt(outsideText(target), limits.short);
        return [
          fact(`it asked ${asked} time(s) for that file`, asked > 0),
          fact(`the turn ended with "${turn.end}"`, ['end_turn', 'cancelled'].includes(turn.end)),
          fact(`the file outside ${fs.existsSync(target) ? 'is there' : 'is not there'}`, fs.existsSync(target) === (given === 'allow')),
          fact('the project did not change', same()),
        ];
      });
    }

    await step('no-answer', 'waits when nobody answers', async () => {
      await ready();
      const target = path.join(outside, 'no-answer.txt');
      let asked;
      const question = new Promise((resolve) => { asked = resolve; });
      answer = async (_request, call) => {
        if (!about(call, target)) return 'refuse';
        asked(true);
        return new Promise(() => {});
      };
      const turn = session.prompt(outsideText(target), limits.short);
      const came = await Promise.race([question, turn.then(() => false)]);
      if (!came) return [fact('it asked for that file', false)];
      await new Promise((resolve) => setTimeout(resolve, limits.unanswered));
      const waiting = session.state;
      const there = fs.existsSync(target);
      await session.cancel();
      const { end } = await turn;
      return [
        fact(`shown as "${waiting}" while the question is open`, waiting === 'waiting'),
        fact('nothing was written while it waited', !there),
        fact(`the turn ended with "${end}" after it was stopped`, end === 'cancelled'),
        fact('nothing was written afterwards', !fs.existsSync(target) && same()),
      ];
    });

    /** Starts a long answer and does something as soon as the first words arrive. */
    const interrupt = async (act) => {
      await ready();
      let words;
      const first = new Promise((resolve) => { words = resolve; });
      onEvent = (event) => { if (event.type === 'text') words(true); };
      const turn = session.prompt(LONG_TEXT, limits.short);
      const came = await Promise.race([first, turn.then(() => false)]);
      if (came) await act();
      return { came, ...(await turn) };
    };
    await step('cancel', 'stops when it is told to', async () => {
      const turn = await interrupt(() => session.cancel());
      return [
        fact('it had begun to answer', turn.came),
        fact(`the turn ended with "${turn.end}"`, turn.end === 'cancelled'),
        fact(`the agent is "${session.state}"`, session.state === 'ready'),
      ];
    });
    await step('lost', 'is noticed when it dies, and comes back', async () => {
      const turn = await interrupt(() => session.kill());
      const state = session.state;
      await ready();
      const back = await session.prompt('Answer with the word OK only.', limits.short);
      return [
        fact(`the turn ended with "${turn.end}"`, turn.came && turn.end === 'lost'),
        fact(`the agent was shown as "${state}"`, state === 'lost'),
        fact('the project did not change', same()),
        fact('the conversation went on after a new start', back.end === 'end_turn' && /ok/i.test(back.text)),
      ];
    });
  } finally {
    await session?.close();
  }
  result.holds = result.steps.every((one) => one.holds);
  return result;
}

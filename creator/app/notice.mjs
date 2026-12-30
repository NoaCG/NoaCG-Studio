// How the person hears that an agent is done or waits: a message of the system when nobody looks at the
// window, a small one in the window for another project, and a sound. And the computer does not go to
// sleep by itself while an agent works.

import { cameOf, waitsIn } from '../src/conversation.mjs';

const BUSY = ['starting', 'working', 'checking'];

export class Notices {
  /** By project: its state, and the last thing that was told of it. */
  #known = new Map();
  #shown = null;
  #rest = null;

  /**
   * @param {object} system
   * @param {(title: string, body: string) => (() => void)} system.show shows a message and gives back what takes it away
   * @param {(news: { kind: 'done'|'waiting'|'failed', title: string, body: string, project: string }) => void} system.tell shows a small message in the window
   * @param {(kind: 'done'|'waiting'|'failed') => void} system.sound
   * @param {() => (() => void)} system.awake keeps the computer awake until its answer is called
   */
  constructor(system) { this.system = system; }

  /** @param {object} view what the window shows now, with every project where an agent is
   *  @param {boolean} looking whether the window is in front */
  follow({ runs, agents, messages, sounds }, looking) {
    const busy = runs.some(({ state }) => BUSY.includes(state));
    if (busy) this.#rest ??= this.system.awake();
    else { this.#rest?.(); this.#rest = null; }
    if (looking) this.seen();
    for (const id of this.#known.keys()) if (!runs.some((run) => run.id === id)) this.#known.delete(id);
    for (const run of runs) this.#one(run, agents, { looking, messages, sounds });
  }

  #one({ id, name: project, state, last, later, here }, agents, { looking, messages, sounds }) {
    const known = this.#known.get(id) ?? {};
    const before = known.state;
    this.#known.set(id, { ...known, state });
    if (before === state) return;
    const name = agents.find((one) => one.id === last?.agent)?.name ?? 'The agent';
    const news = (kind, title) => {
      if (sounds) this.system.sound(kind);
      if (!messages) return;
      if (!looking) this.#show(title, project);
      // In the project on the screen the chat and the picture say it.
      else if (!here) this.system.tell({ kind, title, body: project, project: id });
    };
    if (state === 'waiting') return news('waiting', last?.type === 'asked' ? `${name} has a question` : `${name} waits for your answer`);
    if (state !== 'idle' || !before || last?.id === known.told) return;
    if (waitsIn(last)) news('waiting', `${name} waits for your answer`);
    else if (last?.type === 'trouble' || last?.end === 'failed' || last?.end === 'lost') news('failed', `${name} could not finish`);
    // One that the person stopped or closed is no news, and neither is one with a next message behind it.
    else if (last?.type === 'done' && !['stopped', 'interrupted'].includes(last.end) && !later) {
      const [kind, title] = { fault: ['failed', 'The check found a problem'], unfinished: ['failed', `${name} has not finished`], unchecked: ['done', `${name} is done, but the check could not run`], done: ['done', `${name} is done`] }[cameOf(last)];
      news(kind, title);
    }
    this.#known.set(id, { state, told: last?.id });
  }

  /** The person is back: an old message must not stay. */
  seen() { this.#shown?.(); this.#shown = null; }

  close() { this.seen(); this.#rest?.(); this.#rest = null; }

  #show(title, body) {
    this.seen();
    this.#shown = this.system.show(title, body);
  }
}

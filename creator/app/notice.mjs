// What the system hears of the agent's work: a message when it is done or waits and nobody looks at the
// window, and no sleep by itself while it works.

const BUSY = ['starting', 'working', 'checking'];

export class Notices {
  #state = null;
  #told = null;
  #shown = null;
  #rest = null;

  /**
   * @param {object} system
   * @param {(title: string, body: string) => (() => void)} system.show shows a message and gives back what takes it away
   * @param {() => (() => void)} system.awake keeps the computer awake until its answer is called
   */
  constructor(system) { this.system = system; }

  /** @param {object} view what the window shows now
   *  @param {boolean} looking whether the window is in front */
  follow({ state, entries, agents, project, later }, looking) {
    const busy = BUSY.includes(state);
    if (busy) this.#rest ??= this.system.awake();
    else { this.#rest?.(); this.#rest = null; }
    if (looking) this.seen();
    const before = this.#state;
    this.#state = state;
    const last = entries.at(-1);
    if (before === state || looking || !project) return;
    const name = agents.find((one) => one.id === last?.agent)?.name ?? 'The agent';
    if (state === 'waiting') return this.#show(last?.type === 'asked' ? `${name} has a question` : `${name} waits for your answer`, project.name);
    if (state !== 'idle' || !before || last?.id === this.#told) return;
    if (last?.type === 'trouble' || last?.end === 'failed' || last?.end === 'lost') this.#show(`${name} could not finish`, project.name);
    // One that the person stopped is no news, and neither is one with a next message behind it.
    else if (last?.type === 'done' && last.end !== 'stopped' && !later.length) this.#show(`${name} is done`, project.name);
    this.#told = last?.id;
  }

  /** The person is back: an old message must not stay. */
  seen() { this.#shown?.(); this.#shown = null; }

  close() { this.seen(); this.#rest?.(); this.#rest = null; }

  #show(title, body) {
    this.seen();
    this.#shown = this.system.show(title, body);
  }
}

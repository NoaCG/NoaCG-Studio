// What the system hears of the agent's work: a message when it is done or waits and nobody looks at the
// window, and no sleep by itself while it works.

const BUSY = ['starting', 'working', 'checking'];

export class Notices {
  /** By project: its state, and the last thing that was told of it. */
  #known = new Map();
  #shown = null;
  #rest = null;

  /**
   * @param {object} system
   * @param {(title: string, body: string) => (() => void)} system.show shows a message and gives back what takes it away
   * @param {() => (() => void)} system.awake keeps the computer awake until its answer is called
   */
  constructor(system) { this.system = system; }

  /** @param {object} view what the window shows now, with every project where an agent is
   *  @param {boolean} looking whether the window is in front */
  follow({ runs, agents }, looking) {
    const busy = runs.some(({ state }) => BUSY.includes(state));
    if (busy) this.#rest ??= this.system.awake();
    else { this.#rest?.(); this.#rest = null; }
    if (looking) this.seen();
    for (const id of this.#known.keys()) if (!runs.some((run) => run.id === id)) this.#known.delete(id);
    for (const run of runs) this.#one(run, agents, looking);
  }

  #one({ id, name: project, state, last, later }, agents, looking) {
    const known = this.#known.get(id) ?? {};
    const before = known.state;
    this.#known.set(id, { ...known, state });
    if (before === state || looking) return;
    const name = agents.find((one) => one.id === last?.agent)?.name ?? 'The agent';
    if (state === 'waiting') return this.#show(last?.type === 'asked' ? `${name} has a question` : `${name} waits for your answer`, project);
    if (state !== 'idle' || !before || last?.id === known.told) return;
    if (last?.type === 'trouble' || last?.end === 'failed' || last?.end === 'lost') this.#show(`${name} could not finish`, project);
    // One that the person stopped is no news, and neither is one with a next message behind it.
    else if (last?.type === 'done' && last.end !== 'stopped' && !later) this.#show(`${name} is done`, project);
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

// Dictation on this computer, from the press on the microphone to the words. The page has the microphone and hands the
// sound over; the engine writes it down in a process of its own. Each press has a number, and what belongs to an older
// one counts for nothing. The sound is only in memory.

/** How long it listens: without speech, and in any case. */
const QUIET = 60_000;
const MOST = 300_000;
/** How long the system's question about the microphone may stand there. */
const OPENS = 60_000;
/** How long the engine may take for one piece, its own start included. */
const ANSWERS = 60_000;
/** So long after the last use it ends, and its memory is free again. */
const RESTS = 300_000;

/** Whether a wish for a permission is the one that a press on the microphone brings: this page itself, never a frame in
 *  it, for sound alone.
 *  @param {object} own the contents of Creator's window
 *  @param {string} origin of its page */
export const isPress = (own, origin) => (contents, permission, { isMainFrame, requestingUrl, mediaTypes = [] } = {}) => contents === own && permission === 'media' && isMainFrame === true
  && `${requestingUrl}`.startsWith(`${origin}/`) && mediaTypes.length === 1 && mediaTypes[0] === 'audio';

export class Speech {
  #start;
  #tell;
  #times;
  #engine = null;
  #number = 0;
  #state = 'off';
  /** How many pieces the engine has not answered. */
  #owed = 0;
  #hangs = () => { const why = this.#whyGone(); this.#letGo(); this.#fail(why); };
  /** One that never was ready does not start on this computer. Its next start would end the same way. */
  #whyGone = () => (this.#engine?.ready ? 'ended' : 'cannot');
  /** Timers by name. */
  #timers = new Map();

  /** @param {{ start: () => Promise<{ post: (message: object) => void, end: () => void, onMessage: (hear: (message: object) => void) => void, onEnd: (then: () => void) => void }>,
   *            tell: (what: object) => void, times?: object }} parts
   *  `start` starts the engine. `tell` hears { state, number }, { words, number }, and `why` where something ended it */
  constructor({ start, tell, times }) {
    this.#start = start;
    this.#tell = tell;
    this.#times = { quiet: QUIET, most: MOST, opens: OPENS, answers: ANSWERS, rests: RESTS, ...times };
  }

  get state() { return this.#state; }

  #in(name, then) {
    clearTimeout(this.#timers.get(name));
    this.#timers.set(name, setTimeout(then, this.#times[name]));
  }
  #never(...names) { for (const name of names) clearTimeout(this.#timers.get(name)); }

  #be(state, why) {
    this.#state = state;
    this.#tell({ state, number: this.#number, ...(why && { why }) });
  }

  /** The press that begins. The page opens the microphone then, and says so with `opened`.
   *  @returns {number} its number */
  begin() {
    if (this.#state === 'writing') return this.#number;
    this.#number += 1;
    this.#owed = 0;
    this.#never('rests', 'quiet', 'most', 'answers');
    this.#be('starting');
    this.#in('opens', () => this.end('late'));
    // It gets ready while the microphone opens. What is said before it is ready waits for it.
    void this.#wake();
    return this.#number;
  }

  async #wake() {
    if (this.#engine) return;
    const own = this.#engine = { waits: [], post: (message) => own.waits.push(message), end: () => { own.over = true; } };
    const gone = (why) => {
      if (this.#engine !== own) return;
      this.#engine = null;
      this.#fail(why);
    };
    try {
      const real = await this.#start();
      // It was not wanted any more while it started.
      if (own.over) return real.end();
      real.onEnd(() => gone(this.#whyGone()));
      real.onMessage((message) => { if (this.#engine !== own) return; if (message.ready) own.ready = true; else this.#hear(message); });
      for (const message of own.waits) real.post(message);
      own.post = (message) => real.post(message);
      own.end = () => real.end();
    } catch (error) { gone(error.message); }
  }

  /** Whatever happened, the microphone closes and the person hears why. */
  #fail(why) {
    this.#never('opens', 'quiet', 'most', 'answers');
    if (this.#state !== 'off') this.#be('off', why);
  }

  #letGo() {
    this.#never('answers', 'rests');
    const engine = this.#engine;
    this.#engine = null;
    engine?.end();
  }

  /** The microphone is open.
   *  @returns {boolean} false when that press does not count any more, so that the page closes it at once */
  opened(number) {
    if (number !== this.#number || this.#state !== 'starting') return false;
    this.#never('opens');
    this.#be('listening');
    this.#in('quiet', () => this.end('quiet'));
    this.#in('most', () => this.end('long'));
    return true;
  }

  /** Sound of that press, 16,000 values a second. */
  sound(number, sound) {
    if (number !== this.#number || this.#state !== 'listening') return false;
    this.#give({ of: number, sound });
    return true;
  }

  /** The engine answers to each piece of sound, or it hangs. */
  #give(message) {
    this.#engine?.post(message);
    this.#owed += 1;
    if (this.#owed === 1) this.#in('answers', this.#hangs);
  }

  /** Listening ends, and the last words are written. @param {string} [why] what ended it, when it was not the person */
  end(why) {
    if (this.#state === 'starting') { this.#never('opens'); this.#rest(why); }
    if (this.#state !== 'listening') return;
    this.#never('quiet', 'most');
    this.#be('writing', why);
    this.#give({ of: this.#number, end: true });
  }

  /** The project was left, or the window closes: what is not written yet goes. */
  leave() {
    if (this.#state === 'off') return;
    this.#number += 1;
    this.#never('opens', 'quiet', 'most');
    this.#letGo();
    this.#be('off', 'left');
  }

  /** The program ends, or the engine is taken off the computer. */
  close() { this.leave(); this.#letGo(); for (const name of this.#timers.keys()) this.#never(name); }

  #hear({ of, words, heard, talking, done }) {
    if (of !== this.#number) return;
    if (heard) {
      this.#owed -= 1;
      if (this.#owed) this.#in('answers', this.#hangs); else this.#never('answers');
    }
    if (words) this.#tell({ words, number: of });
    if ((words || talking) && this.#state === 'listening') this.#in('quiet', () => this.end('quiet'));
    if (!done || this.#state !== 'writing') return;
    this.#rest();
  }

  /** The engine stays a while: the next press then needs no start. */
  #rest(why) {
    this.#be('off', why);
    this.#in('rests', () => this.#letGo());
  }
}

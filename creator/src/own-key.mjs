// The person's own Anthropic API key. It pays for each message to Claude, so it is kept like a password: encrypted by the
// computer, or only until Creator closes. Everything outside this file and src/claude.mjs gets the last four characters.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { writeWhole } from './history.mjs';

/** A free answer of Anthropic's, which only a key that works gets. Nothing of the person's goes along. */
const ASKS = 'https://api.anthropic.com/v1/models?limit=1';
const LOOKS = /^sk-ant-[\w-]{20,200}$/;
/** Of the same look, and no key for messages: the sign-in of a plan, and the key of an administrator. */
const OTHER = /^sk-ant-(oat|ort|admin|sid)/;
export const KEYS_PAGE = 'https://platform.claude.com/keys/api-keys';
export const SPENT_PAGE = 'https://platform.claude.com/spending/cost';

const refused = (text) => Object.assign(new Error(text), { plain: { text, kind: 'sign-in', details: '' } });

export class OwnKey {
  #key = null;
  #read = false;
  #lost = false;
  /** Whether the computer can keep it. A Mac is not asked before there is a key: it can ask the person for its keychain. */
  #kept = null;

  /** @param {{ file: string, fetch: typeof fetch, crypt: { able: () => boolean, encrypt: (text: string) => Buffer, decrypt: (bytes: Buffer) => string }, platform?: string }} options */
  constructor({ file, fetch, crypt, platform = process.platform }) { Object.assign(this, { file, fetch, crypt, platform }); }

  /** The key itself, only for Claude's program, or null. */
  get secret() {
    if (!this.#read) {
      this.#read = true;
      try {
        const kept = fs.readFileSync(this.file);
        const key = this.#able() ? this.crypt.decrypt(kept) : '';
        if (LOOKS.test(key) && !OTHER.test(key)) this.#key = key;
        // Another account of this computer, or a copied folder.
        else this.#lost = true;
      } catch (error) { this.#lost = error.code !== 'ENOENT'; }
    }
    return this.#key;
  }

  #able() { this.#kept = this.crypt.able(); return this.#kept; }

  /** Changes with the key, and tells nothing about it. */
  get mark() { return this.secret && createHash('sha256').update(`creator ${this.secret}`).digest('hex').slice(0, 12); }

  /** What the window may know. `lost`: one was kept and cannot be read any more. */
  get about() { return { ends: this.secret?.slice(-4) ?? null, kept: this.#kept ?? (this.platform === 'darwin' || this.#able()), lost: this.#lost }; }

  /** Asks Anthropic whether the key works. A refusal is an error. Without an answer nobody can say that it is wrong.
   *  @returns {Promise<string|null>} why that is not known, or null when the key works */
  async check(key = this.secret) {
    let answer; let whole = false;
    try {
      answer = await this.fetch(ASKS, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      // Its words are needed for one thing only.
      if (answer.status === 400) whole = /workspace/i.test(await answer.text());
      else await answer.body?.cancel();
    } catch { return 'Anthropic could not be reached, so the key is not checked yet.'; }
    if (answer.status === 401) throw refused('Anthropic does not accept this API key. Nothing was sent. Copy the key again, or make a new one.');
    // A key for a whole organisation has to name a workspace with each request, and Claude Code cannot.
    if (whole) throw refused('This API key belongs to no single workspace, so Claude cannot use it here. Nothing was sent. Make a new key, and choose one workspace under “Scope”.');
    if (answer.status === 403) throw refused('Anthropic does not let this API key be used. Nothing was sent. Look at the key and its workspace in the Claude Console.');
    return answer.ok ? null : 'Anthropic did not answer as expected, so the key is not checked yet.';
  }

  /** Keeps what the person pasted, when it can be a key and Anthropic does not refuse it.
   *  @returns {Promise<string|null>} what the person should know, or null */
  async save(text) {
    const key = String(text).trim();
    if (!key) throw new Error('Paste your API key first.');
    if (OTHER.test(key)) throw new Error('This is not an API key for messages. Make one in the Claude Console, under “API keys”.');
    if (!LOOKS.test(key)) throw new Error('This does not look like an Anthropic API key. It begins with “sk-ant-”.');
    const unsure = await this.check(key);
    if (this.#able()) await writeWhole(this.file, this.crypt.encrypt(key));
    else fs.rmSync(this.file, { force: true });
    [this.#key, this.#read, this.#lost] = [key, true, false];
    return unsure;
  }

  /** It works on at Anthropic until it is deleted there. */
  remove() {
    [this.#key, this.#read, this.#lost] = [null, true, false];
    fs.rmSync(this.file, { force: true });
  }
}

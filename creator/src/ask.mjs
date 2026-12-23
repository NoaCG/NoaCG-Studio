// Questions to the person in the window, one at a time.
import { createInterface } from 'node:readline';
import { pathsOf } from './policy.mjs';

/** Shows control characters instead of obeying them, so that a text cannot hide a part of itself. */
export const plain = (text) => JSON.stringify(String(text)).slice(1, -1).replace(/[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Everything the agent told about a call: an agent's own title often leaves out what matters.
 *  @param {number} most how much of its details, for a place that cannot scroll */
export function describe(request, call, most = Infinity) {
  const lines = [`It asks for: ${plain(request.title || request.what)}`, `Why you are asked: ${plain(request.why)}`];
  const files = pathsOf(call);
  if (files.length) lines.push(`Files: ${files.map(plain).join(', ')}`);
  const details = JSON.stringify(call.rawInput ?? {});
  if (details !== '{}') {
    const whole = plain(details).replaceAll('\\"', '"');
    lines.push(`Details: ${whole.slice(0, most)}${whole.length > most ? ' ... (more is not shown)' : ''}`);
  }
  return lines.map((line) => `  ${line}`).join('\n');
}

export function questions({ input = process.stdin, output = process.stdout, limit = 120_000 } = {}) {
  // One reader for the whole run. What is typed while no question is open answers nothing.
  let open = null;
  const reader = createInterface({ input });
  reader.on('line', (line) => open?.(line)).on('close', () => open?.(''));
  const ask = (text, wait) => new Promise((resolve) => {
    let timer;
    open = (line) => {
      open = null;
      clearTimeout(timer);
      resolve(line.trim().toLowerCase());
    };
    if (wait) timer = setTimeout(() => { output.write('\n  No answer, so it is a no.\n'); open?.(''); }, wait);
    output.write(text);
  });
  let earlier = Promise.resolve();
  return {
    ask,
    person: (request, call) => {
      earlier = earlier.then(async () => {
        const answer = await ask(`\n${describe(request, call, 1500)}\n  Allow it this once? Type y for yes, n for no (${Math.round(limit / 60_000)} minutes): `, limit);
        return answer === 'y' || answer === 'yes' ? 'allow' : 'refuse';
      });
      return earlier;
    },
    close: () => reader.close(),
  };
}

// What went wrong with an agent, in plain words. The agent's own words stay one click away.

/** The adapters name the common causes: Claude Code's in `errorKind`, Codex's in `codexErrorInfo`. */
const NAMED = {
  authentication_failed: 'sign-in', oauth_org_not_allowed: 'sign-in', unauthorized: 'sign-in',
  billing_error: 'limit', account_on_hold: 'limit', rate_limit: 'busy', usageLimitExceeded: 'limit', rateLimitExceeded: 'busy',
  overloaded: 'busy', server_error: 'busy', serverOverloaded: 'busy', internalServerError: 'busy',
  contextWindowExceeded: 'long', httpConnectionFailed: 'offline', responseStreamConnectionFailed: 'offline', responseStreamDisconnected: 'offline',
};
/** ACP's own numbers: sign in first, and the one that both adapters use for a used up plan. */
const CODES = { [-32000]: 'sign-in', [-32003]: 'limit' };
const LIMIT = /usage limit|out of credit|credit balance|quota|billing|hit your (session|weekly|\w+) limit/i;
/** Codex's words when the plan of the account does not hold it. A plan that holds it and is used up says so, as a limit. */
const PLAN = /use codex with your chatgpt plan|usage.not.included|not (included|available) (in|on|with|for) your[^.]{0,40}\bplan/i;
const OFFLINE = /ECONN(RE|ABORTED)|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|ENETDOWN|EHOSTUNREACH|fetch failed|network (error|is unreachable)|socket hang up|connection (error|dropped|refused|reset|closed)|unable to connect|stream disconnected|error sending request|no internet/i;
/** A program that does not know what Creator starts it with. Its connection also closes then, which is no fault of the internet. */
const UNKNOWN = /(unrecogni[sz]ed|unknown|unexpected) (flag|option|argument)\b/i;
const CLOSED = /ACP connection closed/g;
const WORDS = [
  [/ENOSPC|EDQUOT|no space left on|not enough space on the disk|disk (is )?full/i, 'disk'],
  [LIMIT, 'limit'],
  [/not (logged|signed) in|log ?in again|sign ?in|authenticat|subscription sign-in|\/login/i, 'sign-in'],
  [/prompt is too long|context (length|window)/i, 'long'],
  [/overloaded|rate.?limit|too many requests|\b(HTTP(\/[\d.]+)?|status( code)?|API error)\W{0,3}(429|5\d\d)\b/i, 'busy'],
  [OFFLINE, 'offline'],
  // Creator's own words, of src/session.mjs.
  [/ took longer than \d+ seconds/, 'slow'],
  [/process (has )?exited with code/i, 'gone'],
  [/ stopped \((code \d+|SIG\w+|E[A-Z]+)\)/, 'gone'],
];
const FULL = 'The disk of this computer is full, so nothing can be saved. Make room on it, then try again.';
const PLAIN = {
  plan: (name) => `Your plan does not include ${name}.${name === 'Codex' ? ' It needs ChatGPT Plus or a larger plan.' : ''} The project is safe. Change the plan, or go on with another agent.`,
  limit: (name) => `Your plan or credit for ${name} is used up for now. The project is safe. Go on when there is more, or with another agent.`,
  'sign-in': (name) => `${name} is not signed in.`,
  long: (name) => `This chat has become too long for ${name}. Start a new one. The graphics stay.`,
  busy: (name) => `${name} is too busy at the moment. Try again in a minute.`,
  disk: () => FULL,
  offline: (name) => `${name} cannot reach its servers. Check the internet connection, then try again.`,
  slow: (name) => `${name} did not answer. Check the internet connection, then try again.`,
  most: (name) => `${name} stopped at your limit for one message. The project is safe. Send a message to go on, or change the limit.`,
  version: (name) => `Creator does not work with the version of ${name} that is on this computer. Look for a new Creator, or go on with another agent.`,
  gone: (name) => `The program of ${name} ended by itself. Try again, and it starts once more.`,
};

/** The same where the person's own key pays. */
const WITH_KEY = {
  limit: () => 'Your account at Anthropic has no credit left, or has reached a limit that is set there. The project is safe. Look at “Billing” in the Claude Console, or go on with another agent.',
  'sign-in': () => 'Anthropic did not accept your API key. Enter it again, or make a new one in the Claude Console.',
};

/** What the computer refused, in plain words. Everything else has its own words already. */
export function inWords(error) {
  if (['ENOSPC', 'EDQUOT'].includes(error.code)) return FULL;
  if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) return `This computer does not let Creator write here${error.path ? `: ${error.path}` : ''}. Another program can be using the file, or a protection of the system keeps the folder.`;
  return error.message;
}

/** @returns {{ kind: 'plan'|'limit'|'most'|'sign-in'|'long'|'busy'|'offline'|'slow'|'version'|'gone'|'disk'|null, text: string, details: string }} */
export function plainly(name, error, ownKey = false) {
  if (error.plain) return error.plain;
  const data = error.data ?? {};
  const info = data.codexErrorInfo;
  const said = [error.message, typeof data === 'string' ? data : data.details ?? data.message, error.detail].filter(Boolean).join('\n');
  // A used up plan and a lost connection also come under the name of a short rush. Then only their words tell.
  const kind = (/maximum budget/i.test(said) ? 'most' : null) ?? (PLAN.test(said) && !LIMIT.test(said) ? 'plan' : null) ?? (!error.code && UNKNOWN.test(said) && !LIMIT.test(said) && !OFFLINE.test(said.replace(CLOSED, '')) ? 'version' : null) ?? CODES[error.code] ?? (LIMIT.test(said) ? 'limit' : OFFLINE.test(said) ? 'offline' : null) ?? NAMED[data.errorKind] ?? NAMED[typeof info === 'object' ? Object.keys(info ?? {})[0] : info] ?? WORDS.find(([words]) => words.test(said))?.[1] ?? null;
  return { kind, text: kind ? ((ownKey && WITH_KEY[kind]) || PLAIN[kind])(name) : inWords(error), details: kind ? said : error.detail ?? '' };
}

/** A warning of the agent's program, for the person only when it matters to the graphics or when they can
 *  do something about it. Most are about the program itself: a setting, a plugin or a tool of the person's
 *  own, its link to a phone. They look like a fault of the graphic, and the agent goes on without them.
 *  One that ends a message comes as an error, not as a warning.
 *  @returns {{ text: string, details?: string } | null} null: not for the chat */
export function warning(name, said) {
  if (/remote.control/i.test(said)) return null;
  if (/(^|[\s`'"([])noacg([\s`'")\].:,]|$)/.test(said)) return { text: `${name} could not start the NoaCG tools. Send your message again, and it tries once more.`, details: said };
  if (/hook (blocked|stopped)/i.test(said)) return { text: `A hook in your own settings for ${name} stopped it.`, details: said };
  if (/long (threads?|conversations?)|multiple compactions/i.test(said)) return { text: `This conversation is long, so ${name} can become less exact. Start a new one when it suits you. The graphics stay.`, details: said };
  if (/\b(usage|plan|week(ly)?|hour(ly)?|session|\d+h)\b[^.]*\blimit/i.test(said)) return said.length > 160 ? { text: `${name} tells about the limit of your plan`, details: said } : { text: said };
  return null;
}

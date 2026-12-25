// What went wrong with an agent, in plain words. The agent's own words stay one click away.

/** The adapters name the common causes: Claude Code's in `errorKind`, Codex's in `codexErrorInfo`. */
const NAMED = {
  authentication_failed: 'sign-in', oauth_org_not_allowed: 'sign-in', unauthorized: 'sign-in',
  billing_error: 'limit', account_on_hold: 'limit', rate_limit: 'busy', usageLimitExceeded: 'limit', rateLimitExceeded: 'busy',
  overloaded: 'busy', server_error: 'busy', serverOverloaded: 'busy', internalServerError: 'busy',
  contextWindowExceeded: 'long', httpConnectionFailed: 'offline', responseStreamConnectionFailed: 'offline',
};
/** ACP's own numbers: sign in first, and the one that both adapters use for a used up plan. */
const CODES = { [-32000]: 'sign-in', [-32003]: 'limit' };
const WORDS = [
  [/usage limit|out of credit|credit balance|quota|billing|hit your (session|weekly|\w+) limit/i, 'limit'],
  [/not (logged|signed) in|log ?in again|sign ?in|authenticat|subscription sign-in|\/login/i, 'sign-in'],
  [/prompt is too long|context (length|window)/i, 'long'],
  [/overloaded|rate.?limit|too many requests|\b(HTTP(\/[\d.]+)?|status( code)?|API error)\W{0,3}(429|5\d\d)\b/i, 'busy'],
  [/ECONNRE|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|fetch failed|network error|socket hang up/i, 'offline'],
];
const PLAIN = {
  limit: (name) => `The limit of your plan for ${name} is used up for now. The project is safe. Wait until the limit starts again, or go on with another agent.`,
  'sign-in': (name, said) => (said.includes('(api_key)') ? `${name} is signed in with a paid key now, not with your plan. Nothing was sent.` : `${name} is not signed in with your subscription.`),
  long: (name) => `This conversation has become too long for ${name}. Start a new one. The graphics stay.`,
  busy: (name) => `${name} is too busy at the moment. Try again in a minute.`,
  offline: (name) => `${name} cannot reach its servers. Check the internet connection.`,
};

/** @returns {{ kind: 'limit'|'sign-in'|'long'|'busy'|'offline'|null, text: string, details: string }} */
export function plainly(name, error) {
  if (error.plain) return error.plain;
  const data = error.data ?? {};
  const info = data.codexErrorInfo;
  const said = [error.message, typeof data === 'string' ? data : data.details ?? data.message, error.detail].filter(Boolean).join('\n');
  // A used up plan also comes under the name of a short rush. Then only its words tell.
  const kind = CODES[error.code] ?? (WORDS[0][0].test(said) ? 'limit' : null) ?? NAMED[data.errorKind] ?? NAMED[typeof info === 'object' ? Object.keys(info ?? {})[0] : info] ?? WORDS.find(([words]) => words.test(said))?.[1] ?? null;
  return { kind, text: kind ? PLAIN[kind](name, said) : error.message, details: kind ? said : error.detail ?? '' };
}

/** A warning of the agent's program. Words for programmers stay one click away.
 *  @returns {{ text: string, details?: string, note?: true }} `note`: nothing went wrong, so it is said once */
export function warning(name, said) {
  // Codex says so at every start when its own settings file holds a name that it does not know.
  const [, many] = /ignoring (\d+) unrecognized configuration settings?/i.exec(said) ?? [];
  if (many) return { note: true, text: `${name} skipped ${many === '1' ? 'a setting' : `${many} settings`} that it does not know in its own settings file. That is not an error, and nothing here is affected.`, details: said };
  // Its own link to a phone has a sign-in of its own, and the agent works without it.
  if (/remote.control/i.test(said)) return { note: true, text: `${name} could not start its Remote Control, for working from a phone. Creator does not need it.`, details: said };
  // Never told as a fault: the agent goes on. One that ends a message comes as an error.
  return said.length > 160 || /[\\/{}_=<>`]|\w\.\w|\n/.test(said) ? { text: `${name} sent a warning`, details: said } : { text: said };
}

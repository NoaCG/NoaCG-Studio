// WHAT A PRACTICE PAGE NEVER ASKS THE SERVER (docs/work-specs/practice-run/spec.md Q4). Such a page gives
// no published production's name to any module, so none of this is asked; this is the backstop. It
// refuses every function that sends to, stages on or publishes a show, or answers its panels and its
// audience, and every write to those tables. An agent's own functions (`agent_*`) stay.

import { practised } from '../model/practicePage.ts';

const SHOW_FUNCTION = /\/rest\/v1\/rpc\/(control|panel|audience)_/;
const SHOW_TABLE = /\/rest\/v1\/(control|panel|audience)_/;
const DATA_WRITE = /^\/api\/data\/patch\/?$/;

/** Whether a practice page may not send this request. */
export function reachesAShow(pathname: string, method: string): boolean {
  const reads = /^(GET|HEAD)$/i.test(method);
  return SHOW_FUNCTION.test(pathname) || DATA_WRITE.test(pathname) || (SHOW_TABLE.test(pathname) && !reads);
}

const PRACTICE_REFUSED = 'Practice does not reach a published production.';

const guarded: typeof fetch = (input, init) => {
  const request = input instanceof Request ? input : null;
  const { pathname } = new URL(request ? request.url : input.toString(), location.origin);
  return reachesAShow(pathname, init?.method ?? request?.method ?? 'GET') ? Promise.reject(new Error(PRACTICE_REFUSED)) : fetch(input, init);
};

/** The request every call to a show goes through, chosen once as the page loads: an ordinary page's is
 *  `fetch` itself, looked up at the call. */
export const showFetch: typeof fetch = practised === null ? (input, init) => fetch(input, init) : guarded;

// THE PRETEND BRIDGE (docs/work-specs/practice-run/spec.md Q2): what answers a practice page in place of
// NoaCG Bridge. ./playoutLink.ts `callBridge`, the page's one door to equipment, hands each request
// here instead of to `fetch`; the page's code above the door is the code of a real show. Nothing in this module
// can make a request.
//
// It holds no equipment yet, so every request but the presence probe is refused.

import { PLAYOUT_V, type AgentError, type HealthReply } from './playoutProtocol.ts';
import { practiceProof, type PracticeProof } from './practiceSeal.ts';

/** The address a practice page holds in place of the Bridge's. It is no address: `.invalid` never
 *  resolves, and the page's policy refuses plain http besides. */
export const PRETEND_ADDRESS = 'http://practice.invalid';
export const PRETEND_TOKEN = 'practice';

const NOTHING_HERE: AgentError = { hop: 'target', code: 'unreachable', detail: 'Practice has no equipment yet.' };

const answer = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/** Answers one request as `fetch` would. Only a page whose start check passed gets an answer. */
export async function pretendBridge(url: string, _init?: RequestInit, proof: PracticeProof | null = practiceProof()): Promise<Response> {
  if (!proof) throw new Error('Practice is not open.');
  if (new URL(url).pathname === '/health') {
    return answer({ ok: true, agent: 'noacg-bridge', v: PLAYOUT_V, version: 'practice', adapters: [], features: [] } satisfies HealthReply);
  }
  return answer({ ok: false, v: PLAYOUT_V, error: NOTHING_HERE });
}

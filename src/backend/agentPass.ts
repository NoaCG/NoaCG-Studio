// The page's side of an agent's pass (docs/work-specs/agent-operation/spec.md, migration 0182): the
// signed-in person's calls. Every one is checked by the database, which decides; `null` from
// `agentPassDoor` means there is nobody to ask here (offline, or signed out).

import { getSupabase, hasSession } from './supabase';
import type { AgentPress, AgentResult, AgentState } from '../control/agentOperate';

/** This database has no agent passes yet: do not ask again until the page is opened anew. */
export class AgentPassUnavailable extends Error {}

/** The production's open ask or pass. */
export interface AgentPassSeen {
  id: string;
  agent: string;
  allowed: boolean;
  /** The page that answers it, and whether it has lately. */
  page: string | null;
  answered: boolean;
}

export type BeatAnswer = { press?: AgentPress; ended?: string; elsewhere?: true };

export interface AgentRecordPress {
  n: number;
  verb: string;
  target: string;
  label: string;
  at: string;
  outcome: string | null;
  note: string;
}

export interface AgentRecordPass {
  id: string;
  agent: string;
  askedAt: string;
  allowedAt: string | null;
  allowedBy: string | null;
  endedAt: string | null;
  reason: string | null;
  presses: AgentRecordPress[];
}

export interface AgentPassDoor {
  look: (production: string) => Promise<AgentPassSeen | null>;
  allow: (pass: string, page: string) => Promise<boolean>;
  end: (pass: string, reason: 'stopped' | 'refused' | 'published') => Promise<void>;
  beat: (pass: string, page: string, had: number, state: AgentState | null, result: AgentResult | null) => Promise<BeatAnswer>;
  record: (production: string) => Promise<AgentRecordPass[]>;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const sb = await getSupabase();
  if (!sb || !(await hasSession(sb))) throw new Error('Sign in first.');
  const { data, error } = await sb.rpc(fn, args);
  if (error?.code === 'PGRST202') throw new AgentPassUnavailable();
  if (error) throw new Error('NoaCG could not be reached.');
  return data as T;
}

export const agentPassDoor: AgentPassDoor = {
  look: (production) => call('agent_pass_look', { p_production: production }),
  allow: async (pass, page) => 'allowed' in (await call<object>('agent_pass_allow', { p_pass: pass, p_page: page })),
  end: async (pass, reason) => void (await call('agent_pass_end', { p_pass: pass, p_reason: reason })),
  beat: (pass, page, had, state, result) => call('agent_pass_beat', { p_pass: pass, p_page: page, p_had: had, p_state: state, p_result: result }),
  record: (production) => call('agent_pass_record', { p_production: production }),
};

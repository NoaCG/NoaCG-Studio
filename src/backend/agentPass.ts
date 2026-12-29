// The page's side of an agent's pass (docs/work-specs/agent-operation/spec.md, migration 0182): the
// signed-in person's calls. Every one is checked by the database, which decides; `null` from
// `agentPassDoor` means there is nobody to ask here (offline, or signed out).

import { getSupabase, hasSession } from './supabase';

/** A press as the database hands it over: the sender's own object, then what the server checked. */
export interface AgentPress {
  n: number;
  verb: string;
  /** The cue's id, or for `action` the graphic's name. */
  target: string;
  /** The cue's or the control's revision, as the agent read it. */
  rev?: unknown;
  /** `action`: the control's id, the cue it was offered for, and its arguments. */
  control?: unknown;
  cue?: unknown;
  args?: unknown;
  /** `next`: what `onAir[].step` said when the agent read it. */
  step?: unknown;
  /** `take`, `retake`, `update` in a practice: texts for the cue, by field id (docs/work-specs/practice-run/spec.md Q19). */
  values?: unknown;
  /** Set on a press made for a practice (docs/work-specs/practice-run/spec.md Q17). */
  practice?: unknown;
}

export interface AgentResult {
  n: number;
  outcome: 'ran' | 'refused' | 'failed' | 'unknown';
  note: string;
  /** What the record calls the cue or the control. */
  label: string;
}

/** What the page tells the agent. `texts` are short, by the field's id and title: a cue's as they are
 *  now, and what a graphic that is up was last sent, which can differ. */
export interface AgentState {
  v: 1;
  /** `untold`: why the texts are not here. They did not fit, or typed or live data airs instead. */
  cues: { id: string; label: string; graphic?: string; kind?: string; on?: true; rev?: string; timed?: true; texts?: Record<string, string>; untold?: 'room' | 'typed' | 'live' }[];
  /** `step`: on air only, another once somebody else has moved the graphic. */
  onAir: { graphic: string; cue: string; step?: string; texts?: Record<string, string>; untold?: 'room' | 'typed' | 'live' }[];
  controls: { graphic: string; id: string; label: string; cue: string; rev: string; options?: string[]; args?: 'step' | 'json'; blocked?: string }[];
  /** Only a published production's page. `known`: it hears what is on air; else `onAir` may be old. `output`:
   *  something that could show a graphic reports. */
  air?: { known: boolean; output: boolean };
  /** Only a page that practises: there every cue and folder can be pressed, and nothing leaves the page. */
  practice?: AgentPractice;
}

/** What a practice adds (docs/work-specs/practice-run/spec.md Q18). */
export interface AgentPractice {
  folders: { id: string; label: string; mode: 'manual' | 'through' | 'together'; rev: string; cues: string[]; on?: true; /** One by one: the cue its next press takes. */ next?: string }[];
  /** The newest rows of what would have been sent, oldest first. */
  rows: { n: number; at: string; cue: string; to: string; what: string; refused?: string; notes?: string[] }[];
  /** What a person still does before the show is ready. */
  open: string[];
  /** The cues nobody has tried since the page opened, by id. */
  untried: string[];
  /** This page takes values with a press. One that does not say so would run the press without them. */
  values: true;
}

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
  /** It was for the published production. Absent from a database before 0201. */
  air?: boolean;
  askedAt: string;
  allowedAt: string | null;
  allowedBy: string | null;
  endedAt: string | null;
  reason: string | null;
  presses: AgentRecordPress[];
}

const ASKS = 20;
const PRESSES = 500;

/** The whole record (R13), newest first: `page` answers the newest 20 asks with 500 presses of each,
 *  or what lies behind an ask, or behind one press of it. Nearly always one read. */
export async function readRecord(page: (after?: string, press?: number) => Promise<AgentRecordPass[]>): Promise<AgentRecordPass[]> {
  const all: AgentRecordPass[] = [];
  for (;;) {
    const asks = await page(all[all.length - 1]?.id);
    for (const ask of asks) {
      let got = ask.presses;
      const presses = [...got];
      while (got.length === PRESSES) {
        got = (await page(ask.id, got[got.length - 1].n))[0]?.presses ?? [];
        presses.push(...got);
      }
      all.push({ ...ask, presses });
    }
    if (asks.length < ASKS) return all;
  }
}

export interface AgentPassDoor {
  look: (production: string, air: boolean) => Promise<AgentPassSeen | null>;
  allow: (pass: string, page: string, air: boolean) => Promise<boolean>;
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
  look: (production, air) => (air ? call('agent_air_look', { p_production: production }) : call('agent_pass_look', { p_production: production })),
  allow: async (pass, page, air) =>
    'allowed' in (await (air ? call<object>('agent_air_allow', { p_pass: pass, p_page: page }) : call<object>('agent_pass_allow', { p_pass: pass, p_page: page }))),
  end: async (pass, reason) => void (await call('agent_pass_end', { p_pass: pass, p_reason: reason })),
  beat: (pass, page, had, state, result) => call('agent_pass_beat', { p_pass: pass, p_page: page, p_had: had, p_state: state, p_result: result }),
  record: (production) => readRecord((after, press) => call('agent_pass_record', { p_production: production, p_after: after ?? null, p_press: press ?? null })),
};

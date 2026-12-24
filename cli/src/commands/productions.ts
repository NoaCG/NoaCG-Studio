// `noacg productions` - the user's productions, for their agent to read: the list, or one
// production's graphics, its rundown with every cue's texts, and what is on air.
//
// It reads `GET /api/me/productions`, which needs the key's `productions:read` line and changes
// nothing. There is no verb here that plays, stops or publishes.
//
// The printed text says in words what an agent must not guess: a production that is not published
// has no on-air state outside its own page, and clips played through NoaCG Bridge are not in it.

import { noacgUrl } from '../config.js';
import { ApiError, explainFailure, getAsAgent, resolveKey } from '../auth.js';
import { EXIT_FINDINGS, EXIT_OK, type Out, type ParsedArgs } from '../output.js';

interface Listed {
  id: string;
  name: string;
  team?: string;
  updatedAt: string;
  published: boolean;
  outputSeenAt?: string;
}

export interface ProductionList {
  productions: Array<Listed & { onAir?: string[] }>;
  more?: number;
  /** What the server cannot know about what is on air. */
  onAirNote?: string;
  searched?: string;
}

interface Field {
  id: string;
  title: string;
  type: string;
}

export interface Production extends Listed {
  graphics: Array<{ id: string; name: string; type?: string; layer?: number; fields: Field[]; fromData?: string[] }>;
  rundown: Array<{
    id: string;
    label: string;
    kind: string;
    graphic?: string | null;
    values?: Record<string, string>;
    longValues?: string[];
    files?: string[];
    followsData?: boolean;
    typedData?: boolean;
    note?: string;
    folder?: string;
    endsAfterSeconds?: number;
    /** What the timer does: this cue out, the next cue taken with this one left on, or both. */
    then?: string;
  }>;
  onAir: Array<{ graphic: string; cue?: { id: string; label: string }; showing?: Record<string, string>; reportedAt?: string }> | null;
  onAirNote?: string;
}

/** One printed text stays this short; `--json` has it whole. */
const VALUE_CHARS = 120;

const quoted = (value: string) => {
  const flat = value.replace(/\s+/g, ' ').trim();
  return `"${flat.length > VALUE_CHARS ? `${flat.slice(0, VALUE_CHARS - 1).trimEnd()}…` : flat}"`;
};

/** How long ago, in words an agent can weigh: a report from an hour ago is not what is on now. */
export function ago(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(seconds)) return 'at an unknown time';
  if (seconds < 90) return `${seconds} s ago`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 36 * 3600) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} days ago`;
}

const outputLine = (p: Listed, now: number) => (p.outputSeenAt ? `output last seen ${ago(p.outputSeenAt, now)}` : 'no output has opened it yet');

/** The list as text, newest first. Pure. */
export function productionsText(list: ProductionList, now = Date.now()): string {
  if (!list.productions.length) return 'No productions yet.';
  const lines = list.productions.map((p) => {
    const state = p.published ? `published, ${outputLine(p, now)}, ${p.onAir?.length ? `graphics on air: ${p.onAir.join(', ')}` : 'no graphics on air'}` : 'not published';
    return `- ${p.name || '(no name)'}${p.team ? ` (team ${p.team})` : ''} [${p.id}]: ${state}`;
  });
  if (list.more) lines.push(`- and ${list.more} older`);
  if (list.onAirNote) lines.push(list.onAirNote);
  lines.push('Read one with `noacg productions "<name or id>"`.');
  return lines.join('\n');
}

const ENDS: Record<string, string> = { out: 'goes out', next: 'takes the next cue, and itself stays on,', 'out-next': 'goes out and takes the next cue' };

/** One production as text: what is on air first, then the rundown in order. Pure. */
export function productionText(p: Production, now = Date.now()): string {
  const titles = new Map(p.graphics.map((g) => [g.name, new Map(g.fields.map((f) => [f.id, f.title]))]));
  const texts = (graphic: string | null | undefined, values: Record<string, string> | undefined) =>
    Object.entries(values ?? {}).map(([id, value]) => {
      const title = titles.get(graphic ?? '')?.get(id);
      return `${id}${title ? ` ${title}` : ''}: ${quoted(value)}`;
    }).join(', ');

  const lines = [`${p.name || '(no name)'}${p.team ? ` (team ${p.team})` : ''} [${p.id}], ${p.published ? `published, ${outputLine(p, now)}` : 'not published'}`];
  if (p.onAir) {
    lines.push(p.onAir.length ? 'Graphics on air:' : 'No graphics on air.');
    for (const g of p.onAir) {
      const showing = texts(g.graphic, g.showing);
      lines.push(`- ${g.graphic}${g.cue ? `, cue "${g.cue.label}" [${g.cue.id}]` : ', played without a cue'}${showing ? `. Reported ${g.reportedAt ? ago(g.reportedAt, now) : 'by the output'}: ${showing}` : ''}`);
    }
  }
  if (p.onAirNote) lines.push(p.onAirNote);

  lines.push(p.graphics.length ? 'Graphics:' : 'Graphics: none');
  for (const g of p.graphics) {
    const from = g.fromData?.length ? `. From production data, not from the cue: ${g.fromData.join(', ')}` : '';
    lines.push(`- ${g.name}${g.type ? ` (${g.type})` : ''}: ${g.fields.map((f) => `${f.id} ${f.title}`.trim()).join(', ') || 'no fields'}${from}`);
  }

  lines.push(p.rundown.length ? 'Rundown:' : 'Rundown: empty');
  p.rundown.forEach((c, i) => {
    const what = c.kind === 'graphic' ? (c.graphic ?? 'a graphic that is no longer in the production') : c.kind;
    const extra = [
      texts(c.graphic, c.values),
      c.files?.length ? `file in ${c.files.join(', ')}` : '',
      c.longValues?.length ? `long text in ${c.longValues.join(', ')}, not shown` : '',
      c.typedData ? 'its data is typed and not shown here' : '',
      c.followsData ? 'its texts follow live data' : '',
      c.endsAfterSeconds ? `${ENDS[c.then ?? 'out'] ?? ENDS.out} after ${c.endsAfterSeconds} s` : '',
      c.note ? `note: ${quoted(c.note)}` : '',
    ].filter(Boolean).join('; ');
    lines.push(`${i + 1}. ${c.label || '(no label)'} [${c.id}]${c.folder ? `, folder ${c.folder}` : ''}, ${what}${extra ? `: ${extra}` : ''}`);
  });
  return lines.join('\n');
}

function failure(e: unknown): string {
  if (e instanceof ApiError) return e.failure.status === 401 || e.failure.status === 429 ? explainFailure(e.failure) : e.failure.message;
  return e instanceof Error ? e.message : String(e);
}

export async function runProductions(args: ParsedArgs, out: Out): Promise<number> {
  // An unquoted name of several words is still one name: there is nothing else a word could be.
  const wanted = args._.slice(1).join(' ').trim();
  const origin = noacgUrl();
  const found = await resolveKey(origin);
  if (!found) {
    out.result({ ok: false, url: origin, loggedIn: false });
    out.say(`Not logged in to ${origin} - run \`noacg login\` (or set NOACG_AGENT_KEY).`);
    return EXIT_FINDINGS;
  }
  try {
    if (!wanted) {
      const list = await getAsAgent<ProductionList>(origin, found.key, 'productions');
      out.result({ ok: true, url: origin, ...list });
      out.say(productionsText(list));
    } else {
      const { production } = await getAsAgent<{ production: Production }>(origin, found.key, `productions?id=${encodeURIComponent(wanted)}`);
      out.result({ ok: true, url: origin, production });
      out.say(productionText(production));
    }
    return EXIT_OK;
  } catch (e) {
    const message = failure(e);
    out.result({ ok: false, url: origin, error: message });
    out.say(message);
    return EXIT_FINDINGS;
  }
}

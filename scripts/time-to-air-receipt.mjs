// THE TIME-TO-AIR RECEIPT: what one walk from a graphic to a frame on a player cost.
//
// `scripts/save-to-air-bench.mjs` drives the walks and reports what it did here, press by press;
// this module only counts and writes, so its rules can be tested without a browser.
//
// A LEG is one thing somebody does ("Press Publish"), with the commands, clicks, typed fields and
// opened links it took, and its seconds. AN ACTION, the unit of AC-3 in
// docs/work-specs/describe-to-on-air/spec.md, is a leg a PERSON does between the delivery (the
// production exists) and a readable frame on the player. Adding the output is one action however
// many clicks it takes, and those clicks are printed beside it. Waiting is never an action, but its
// seconds are printed. An extra step the product starts to ask for is an extra leg, so it counts.

/** AC-3: open the production, Publish, add the output once, Take. */
export const MAX_ACTIONS_TO_AIR = 4;

const KINDS = ['command', 'click', 'field', 'link'];
const WHO = ['agent', 'person', 'wait'];

/** One route to air. `now` is injectable so the arithmetic can be tested. */
export function startWalk(door, now = Date.now) {
  const walk = { door, legs: [], deliveredAt: null, readableAt: null, stoppedAt: null, error: null };
  return {
    walk,
    /** Run one leg. `did(kind)` is called once for each command, click, typed field or opened link. */
    async leg(name, who, work) {
      if (!WHO.includes(who)) throw new Error(`a leg is done by one of ${WHO.join(', ')}, not "${who}"`);
      const leg = { name, who, startedAt: now(), ms: 0, command: 0, click: 0, field: 0, link: 0 };
      const did = (kind) => {
        if (!KINDS.includes(kind)) throw new Error(`"${kind}" is not one of ${KINDS.join(', ')}`);
        if (who === 'wait') throw new Error(`"${name}" is a wait, and it did a ${kind}`);
        leg[kind] += 1;
      };
      walk.legs.push(leg);
      try {
        return await work(did);
      } catch (e) {
        walk.stoppedAt = name;
        // One line: the driver's errors carry a call log that belongs in the run's own output.
        walk.error = (e instanceof Error ? e.message : String(e)).split('\n')[0];
        throw e;
      } finally {
        leg.ms = now() - leg.startedAt;
      }
    },
    /** The production exists: a person takes over from here. */
    delivered() {
      walk.deliveredAt = now();
    },
    /** The frame on the player can be read. */
    readable(at = now()) {
      walk.readableAt = at;
    },
  };
}

/** What a person did from the delivery to a readable frame, or null when the walk never got there. */
export function actionsToAir(walk) {
  if (walk.deliveredAt === null || walk.readableAt === null) return null;
  return walk.legs.filter(
    (leg) => leg.who === 'person' && leg.startedAt >= walk.deliveredAt && leg.startedAt < walk.readableAt,
  );
}

/** `ok`, `over` (more actions than AC-3 allows) or `incomplete`; the worst walk decides. */
export function verdict(walks) {
  const counts = walks.map(actionsToAir);
  if (counts.length === 0 || counts.includes(null)) return 'incomplete';
  return counts.some((legs) => legs.length > MAX_ACTIONS_TO_AIR) ? 'over' : 'ok';
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "2 clicks, 1 typed field", or "" for a leg that is only waiting. */
function cost(leg) {
  return [
    leg.command && plural(leg.command, 'command'),
    leg.link && plural(leg.link, 'opened link'),
    leg.click && plural(leg.click, 'click'),
    leg.field && plural(leg.field, 'typed field'),
  ].filter(Boolean).join(', ');
}

function total(legs) {
  const sum = { command: 0, click: 0, field: 0, link: 0 };
  for (const leg of legs) for (const kind of KINDS) sum[kind] += leg[kind];
  return cost(sum) || 'nothing';
}

/** The receipt as plain text. `facts` is the head: deployment, CLI version, date and so on.
 *  `problems` are the run's own failures, a road's or not (sign-in, cleanup): a receipt never looks
 *  clean on a run that was not. */
export function formatReceipt(facts, walks, problems = []) {
  const lines = [
    'TIME TO AIR',
    ...Object.entries(facts).map(([key, value]) => `${key}: ${value}`),
    ...problems.map((line) => `PROBLEM: ${line}`),
  ];
  for (const walk of walks) {
    lines.push('', walk.door);
    const width = Math.max(0, ...walk.legs.map((leg) => leg.name.length));
    for (const leg of walk.legs) {
      lines.push(`  ${leg.who.padEnd(6)}  ${leg.name.padEnd(width)}  ${seconds(leg.ms).padStart(7)}  ${cost(leg)}`.trimEnd());
    }
    lines.push(`  Whole walk: ${total(walk.legs)}`);
    const actions = actionsToAir(walk);
    if (actions === null) {
      lines.push(`  STOPPED${walk.stoppedAt ? ` at "${walk.stoppedAt}": ${walk.error}` : ' before a readable frame'}`);
      continue;
    }
    lines.push(
      `  From the production to a readable frame: ${seconds(walk.readableAt - walk.deliveredAt)}, ${plural(actions.length, 'action')} (${total(actions)})`,
      `  At most ${MAX_ACTIONS_TO_AIR} actions: ${actions.length <= MAX_ACTIONS_TO_AIR ? 'yes' : 'NO'}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

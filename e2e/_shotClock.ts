// A second clock beside a catalog board's own match clock (#769), written the way the graphic-making
// guide tells an author to (cli/skill/noacg-graphic/references/contract.md): its own field, variables
// and state group, and the events that move it declared on its element. Shot stop holds it alone, Stop
// clock holds both, and New shot clock takes it back to 0:24 and runs it from there.

type Parts = { html: string; js: string };
type Board = Parts & { fields: { field: string; ftype: string; title: string; value: string }[] };

export const SHOT_FIELD = 'f90';

const MARKUP = `<span id="${SHOT_FIELD}" class="scoreboard-shot" data-count="down" data-start="0:24" data-start-on="shotStart shotNew" data-stop-on="shotStop clockStop" data-reset-on="shotNew">0:24</span>`;

const ENGINE = `
var shotBase = 24, shotSince = null, shotSent = '0:24';
function shotNow() { return Math.max(0, shotBase - (shotSince === null ? 0 : Math.max(0, (Date.now() - shotSince) / 1000))); }
function paintShot() {
  var s = Math.ceil(shotNow()), el = document.getElementById('${SHOT_FIELD}');
  if (el) el.textContent = Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
}
function startShot() { if (shotSince === null) shotSince = Date.now(); paintShot(); }
function holdShot() { shotBase = shotNow(); shotSince = null; paintShot(); }
function newShot() { shotBase = 24; shotSince = window.noacgEventAt || Date.now(); paintShot(); }
function readShot(value) {
  var parts = String(value).split('@'), stamp = (parts[1] || '').split('/'), time = parts[0].split(':');
  if (parts.length > 1 || parts[0] !== shotSent) {
    shotBase = (parseInt(time[0], 10) || 0) * 60 + (parseInt(time[1], 10) || 0);
    if (parts.length > 1) shotSince = parseInt(stamp[0], 10) || null;
    else if (shotSince !== null) shotSince = Date.now();
  }
  shotSent = stamp[2] || parts[0];
  paintShot();
}
var updateBeforeShot = update;
update = function (raw) {
  updateBeforeShot(raw);
  var fields = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (fields.${SHOT_FIELD} !== undefined) readShot(fields.${SHOT_FIELD});
};
setInterval(function () { if (shotSince !== null) paintShot(); }, 100);
`;

const state = (id: string, call: string) => ({ id, name: `Shot ${id}`, timeline: { name: `Shot ${id}`, duration: 0.1, ease: 'none', calls: [{ time: 0, call }], layers: {} } });
const STATES = [state('held', 'holdShot'), state('running', 'startShot'), state('new', 'newShot')];
const LEADS: Record<string, string> = { shotStart: 'running', shotStop: 'held', clockStop: 'held', shotNew: 'new' };
const GROUP = {
  id: 'shot',
  initial: 'held',
  states: STATES,
  transitions: [
    ...STATES.flatMap(({ id }) => Object.entries(LEADS).map(([event, to]) => ({ from: id, to, trigger: 'operator', event }))),
    { from: 'new', to: 'running', trigger: 'timer', after: 0.1 },
  ],
};
const CONTROLS = [['shotStart', 'Shot start'], ['shotStop', 'Shot stop'], ['shotNew', 'New shot']].map(([event, label]) => ({ event, label, section: 'Shot clock' }));

/** `board` with the shot clock drawn just before its match clock's own readout ends. */
export function withShotClock<T extends Parts>(board: T): T {
  const clock = /<(\w+)[^>]*class="[^"]*\bscoreboard-clock\b[^"]*"[^>]*>[^<]*<\/\1>/.exec(board.html);
  const anim = /var NOACG_ANIM = (\{[\s\S]*?\n\});\n/.exec(board.js);
  if (!clock || !anim) throw new Error('the board no longer has its clock or its animation data');
  const data = JSON.parse(anim[1]) as { machine: { groups: unknown[]; controls?: unknown[] } };
  data.machine.groups.push(GROUP);
  data.machine.controls = [...(data.machine.controls ?? []), ...CONTROLS];
  const at = clock.index + clock[0].length;
  return {
    ...board,
    html: board.html.slice(0, at) + MARKUP + board.html.slice(at),
    js: `${board.js.slice(0, anim.index)}var NOACG_ANIM = ${JSON.stringify(data, null, 2)};\n${board.js.slice(anim.index + anim[0].length)}${ENGINE}`,
  };
}

/** The same with the clock's field among the operator's, as an exported page needs it. */
export function boardWithShotClock<T extends Board>(board: T): T {
  return { ...withShotClock(board), fields: [...board.fields, { field: SHOT_FIELD, ftype: 'textfield', title: 'Shot clock', value: '0:24' }] };
}

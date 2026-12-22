// One complete proposed scorecard per read. The operator decides whether to apply it.
// Handles live in the same browser-only store as other Studio file sources.
import { canPickFiles, loadFileHandle, saveFileHandle } from './fileHandles';
import { FILE_MAX_BYTES, type FileHandleLike, type FileLike } from './fileSource';
import { readSheetFile } from './quizSheet';

export type Tour = {
  event: string;
  venue: string;
  round: number;
  hole: number;
  par: number;
  distance: string;
  message: string;
  players: Array<{ id: string; name: string; country: string; score: number; thru: number; group: string }>;
};

export const sampleTour: Tour = {
  event: 'PINE OPEN',
  venue: 'Nokia, Finland',
  round: 3,
  hole: 14,
  par: 3,
  distance: '142 m',
  message: 'The lead card is heading to hole 14',
  players: [
    { id: 'p1', name: 'Aino Koskinen', country: 'FIN', score: -12, thru: 13, group: 'A' },
    { id: 'p2', name: 'Mika Laine', country: 'FIN', score: -10, thru: 13, group: 'A' },
    { id: 'p3', name: 'Sofia Virtanen', country: 'FIN', score: -10, thru: 13, group: 'A' },
    { id: 'p4', name: 'Oliver Niemi', country: 'FIN', score: -9, thru: 13, group: 'A' },
    { id: 'p5', name: 'Kerttu Heikkilä', country: 'FIN', score: -7, thru: 15, group: 'B' },
    { id: 'p6', name: 'Elliot Martin', country: 'CAN', score: -6, thru: 15, group: 'B' },
    { id: 'p7', name: 'Freja Nyström', country: 'SWE', score: 0, thru: 15, group: 'B' },
    { id: 'p8', name: 'Sander Tamm', country: 'EST', score: 2, thru: 15, group: 'B' },
  ],
};

function record(raw: unknown, label: string) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Expected a ' + label + ' object.');
  return raw as Record<string, unknown>;
}

function words(raw: unknown, field: string, optional = false): string {
  if (typeof raw !== 'string' || (!optional && !raw.trim())) throw Error('Enter text for ' + field + '.');
  return raw.trim();
}

function integer(raw: unknown, field: string, minimum = Number.MIN_SAFE_INTEGER): number {
  const clean = typeof raw === 'string' ? raw.trim().replace(/^−/, '-') : raw;
  const n = typeof clean === 'string' && /^[+-]?\d+$/.test(clean) ? Number(clean) : clean;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < minimum)
    throw Error(
      'Check ' + field + '. Enter a whole number' + (minimum >= 0 ? ' of at least ' + minimum : '') + '.',
    );
  return n;
}

export function validateTour(raw: unknown): Tour {
  const card = record(raw, 'scorecard');
  if (!Array.isArray(card.players) || card.players.length < 4 || card.players.length > 144)
    throw Error('Include 4 to 144 players in the scorecard.');
  const seen = new Set<string>();
  const players = Array.from(card.players, (value, index) => {
    const row = 'player ' + (index + 1);
    const p = record(value, row);
    const id = words(p.id, row + ' ID');
    if (seen.has(id)) throw Error('Duplicate player ID at ' + row + '. Give every player a unique ID.');
    seen.add(id);
    return {
      id,
      name: words(p.name, row + ' name'),
      country: words(p.country, row + ' country'),
      score: integer(p.score, row + ' score'),
      thru: integer(p.thru, row + ' thru', 0),
      group: words(p.group, row + ' group'),
    };
  });
  return {
    event: words(card.event, 'event'),
    venue: words(card.venue, 'venue'),
    round: integer(card.round, 'round', 1),
    hole: integer(card.hole, 'hole', 1),
    par: integer(card.par, 'par', 1),
    distance: words(card.distance, 'distance'),
    message: words(card.message, 'message', true),
    players,
  };
}

const columns = ['id', 'name', 'country', 'score', 'thru', 'group'];
const details = ['event', 'venue', 'round', 'hole', 'par', 'distance', 'message'];

function spreadsheet(rows: string[][], base: Tour): Tour {
  const [header, ...data] = rows.filter((row) => row.some((s) => s.trim()));
  const labels = (header ?? []).map((s) => s.trim().toLowerCase());
  const wanted = [...columns, ...details];
  for (const key of wanted) {
    if (columns.includes(key) && !labels.includes(key)) throw Error('Missing column “' + key + '”.');
    if (labels.indexOf(key) !== labels.lastIndexOf(key)) throw Error('Duplicate column “' + key + '”.');
  }
  const meta: Record<string, string> = {};
  const players = data.map((row) => {
    const cell = (key: string) => row[labels.indexOf(key)]?.trim() ?? '';
    for (const key of details) {
      const current = cell(key);
      if (!current) continue;
      if (meta[key] && meta[key] !== current) throw Error('Use one ' + key + ' for the whole scorecard.');
      meta[key] = current;
    }
    const score = cell('score');
    return {
      ...Object.fromEntries(columns.map((key) => [key, cell(key)])),
      score: /^e$/i.test(score) ? 0 : score,
    };
  });
  return validateTour({ ...base, ...meta, players });
}

function parseCard(text: string): Tour {
  let payload: unknown;
  try {
    payload = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('The scorecard is not valid JSON.');
  }
  return validateTour(payload);
}

const tooLarge = 'Choose a scorecard up to 1 MB.';

async function publicCard(address: string): Promise<Tour> {
  const invalid = 'Use a public HTTP or HTTPS scorecard URL without credentials.';
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw Error(invalid);
  }
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    [...url.searchParams.keys()].some((k) =>
      /^(?:token|access_token|api[-_]?key|password|secret|authorization)$/i.test(k),
    )
  )
    throw Error(invalid);
  const response = await fetch(url.href, {
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  }).catch(() => {
    throw Error('Cannot reach the scorecard. Check the URL and browser access (CORS).');
  });
  if (!response.ok || !response.body)
    throw Error('The scorecard service returned HTTP ' + response.status + '.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return parseCard(text + decoder.decode());
    bytes += value.byteLength;
    if (bytes > FILE_MAX_BYTES) {
      await reader.cancel();
      throw Error(tooLarge);
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function readTour(file: FileLike | string, base: Tour): Promise<Tour> {
  if (typeof file === 'string') return publicCard(file);
  if (file.size > FILE_MAX_BYTES) throw Error(tooLarge);
  if (/\.json$/i.test(file.name)) return parseCard(await file.text());
  const sheet = await readSheetFile(file);
  if (!sheet.ok) throw Error(sheet.error);
  return spreadsheet(sheet.rows, base);
}

export async function pickTour(base: Tour) {
  if (!canPickFiles()) throw Error('Use the file upload in this browser.');
  const picker = (window as unknown as { showOpenFilePicker(options: unknown): Promise<FileHandleLike[]> })
    .showOpenFilePicker;
  let handle: FileHandleLike;
  try {
    [handle] = await picker.call(window, {
      multiple: false,
      types: [
        {
          description: 'Tournament scores',
          accept: {
            'application/json': ['.json'],
            'text/csv': ['.csv'],
            'text/tab-separated-values': ['.tsv'],
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
          },
        },
      ],
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
  if (!handle) return null;
  const tour = await readTour(await handle.getFile(), base);
  const handleId = 'tour-' + crypto.randomUUID();
  return { tour, handleId, name: handle.name, persisted: await saveFileHandle(handleId, handle) };
}

// Invoke on a user gesture only. The handle ID is local to this browser.
export async function refreshTour(handleId: string, base: Tour): Promise<Tour> {
  const handle = handleId.startsWith('tour-') && (await loadFileHandle(handleId));
  if (!handle) throw Error('Choose the scorecard again on this device.');
  if (
    handle.queryPermission &&
    (await handle.queryPermission({ mode: 'read' })) !== 'granted' &&
    (await handle.requestPermission?.({ mode: 'read' })) !== 'granted'
  )
    throw Error('Allow read access to refresh this scorecard.');
  return readTour(await handle.getFile(), base);
}

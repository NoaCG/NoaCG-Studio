// BITFOCUS COMPANION: ONE BUTTON PER PRESS (docs/work-specs/companion-cues/spec.md, issue #4218).
//
// The page names a Companion, a place on one of its pages, and the text and page name the button had
// when the cue was made. Companion addresses a button by its place only and answers "ok" whatever is
// there, so a press first reads what is at that place now, from the variables Companion publishes on
// its HTTP API, and presses only when it is still that button.
//
// The rules of an OSC send hold (./osc.ts): the send id is reserved first, the shared rate limit
// refuses a flood, the address is checked by the destination rule, and a press is never repeated.
//
// The pictures of a page come from another interface, the button subscriptions of Companion's
// Satellite protocol, which the user has to turn on. Without them a page is shown as text.

import { connect, type Socket } from 'node:net';
import { Agent, request as httpGet } from 'node:http';
import { HttpCueError, HttpCueSender, resolveHost } from './httpCue.js';
import { companionText, CompanionError, readAddress } from './companionRequest.js';
import { SendBucket, SendGate, withDeadline } from './osc.js';
import type { CompanionButtonWire, CompanionLookWire, CompanionPageWire, CompanionPlaceWire, CompanionPressWire } from './protocol.js';

/** Companion's Satellite port. Companion offers no way to change it. */
export const SATELLITE_PORT = 16622;
/** How long finding Companion and the look at a button before its press may take together. */
export const COMPANION_CHECK_MS = 700;
/** How long a look at a page or at the rundown's buttons may take, and its pictures. */
export const COMPANION_LOOK_MS = 3000;
export const COMPANION_PICTURES_MS = 1500;
/** The places read for a picture of a page. Companion's page is 4 by 8 unless the user changes it. */
export const COMPANION_ROWS = 8;
export const COMPANION_COLUMNS = 16;
const STANDARD_ROWS = 4;
const STANDARD_COLUMNS = 8;
const PICTURE_PX = 72;
const MAX_REPLY_CHARS = 100_000;

const placeName = (p: CompanionPlaceWire) => `page ${p.page}, row ${p.row}, column ${p.column}`;

/** Raw RGB rows as a picture a browser shows. Companion before 5.0 sends no other format. */
export function rgbPicture(rgb: Buffer, size: number): string | undefined {
  if (rgb.length !== size * size * 3) return undefined;
  const stride = Math.ceil((size * 3) / 4) * 4;
  const bmp = Buffer.alloc(54 + stride * size);
  bmp.write('BM');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(size, 18);
  // A negative height: the rows run from the top, as Companion sends them.
  bmp.writeInt32LE(-size, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 3;
      const to = 54 + y * stride + x * 3;
      bmp[to] = rgb[from + 2];
      bmp[to + 1] = rgb[from + 1];
      bmp[to + 2] = rgb[from];
    }
  }
  return `data:image/bmp;base64,${bmp.toString('base64')}`;
}

/** Why there are no pictures: the setting is off, Companion is older than 4.3, or its Satellite port
 *  did not answer. */
type NoPictures = Exclude<CompanionPageWire['pictures'], 'shown'>;

/** The pictures of these places over one Satellite connection, by index, or why there are none. */
function readPictures(ip: string, port: number, places: readonly CompanionPlaceWire[], ms: number): Promise<Map<number, string> | NoPictures> {
  return new Promise((resolve) => {
    const pictures = new Map<number, string>();
    const socket: Socket = connect({ host: ip, port });
    let buffer = '';
    const done = (result: Map<number, string> | NoPictures) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => done(pictures.size ? pictures : 'none'), ms);
    socket.setEncoding('utf8');
    socket.on('error', () => done('none'));
    socket.on('close', () => done(pictures.size ? pictures : 'none'));
    const line = (text: string) => {
      const word = /^\S*/.exec(text)![0];
      const args = new Map([...text.matchAll(/ ([A-Za-z_-]+)=(?:"([^"]*)"|(\S*))/g)].map((m) => [m[1], m[2] ?? m[3]]));
      if (word === 'PING') socket.write(`PONG${text.slice(4)}\n`);
      else if (word === 'BEGIN') {
        // Subscriptions came with version 1.10 of the protocol.
        const [major, minor] = (args.get('ApiVersion') ?? '0.0').split('.').map(Number);
        if (!(major > 1 || (major === 1 && minor >= 10))) done('old');
      } else if (word === 'CAPS') {
        if (args.get('SUBSCRIPTIONS') !== '1') return done('setting');
        const png = (args.get('BITMAP_FORMATS') ?? '').split(',').includes('png');
        socket.write(places.map((p, i) => `ADD-SUB SUBID="${i}" LOCATION="${p.page}/${p.row}/${p.column}" BITMAP="${PICTURE_PX}"${png ? ' BITMAP_FORMAT="png"' : ''}\n`).join(''));
      } else if (word === 'SUB-STATE') {
        const bitmap = args.get('BITMAP');
        const image = bitmap?.startsWith('data:image/') ? bitmap : bitmap && rgbPicture(Buffer.from(bitmap, 'base64'), PICTURE_PX);
        pictures.set(Number(args.get('SUBID')), image || '');
        if (pictures.size === places.length) done(pictures);
      }
    };
    socket.on('data', (text: string) => {
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      lines.forEach(line);
    });
  });
}

export type CompanionOutcome = { ok: true; value: { to: string } } | { ok: false; error: CompanionError };

/** What is at one place now, or null when no button is there. */
type Seen = Pick<CompanionButtonWire, 'text' | 'fault'> | null;

export class Companion {
  private readonly gate: SendGate<CompanionOutcome>;
  private readonly http: HttpCueSender;
  // Looks reuse their connections: the rundown asks about every button every three seconds.
  private readonly agent = new Agent({ keepAlive: true, maxSockets: 8 });

  constructor(allowPublic: boolean, bucket: SendBucket = new SendBucket(Date.now), private readonly satellitePort = SATELLITE_PORT, resolve = resolveHost) {
    this.gate = new SendGate(Date.now, bucket);
    // The computer runs few name lookups at once and a missing name can take many seconds, so the
    // looks that repeat share one: they must not hold up another cue's lookup.
    const finding = new Map<string, Promise<string>>();
    const shared = (host: string) => {
      const found = finding.get(host) ?? resolve(host).finally(() => finding.delete(host));
      finding.set(host, found);
      return found;
    };
    this.http = new HttpCueSender(allowPublic, { resolve: shared }, bucket);
  }

  close(): void {
    this.agent.destroy();
  }

  /** One of Companion's own variables, or null when it has no value. Reading twice does no harm, so
   *  a kept connection that Companion had just closed is replaced once. */
  private variable(ip: string, url: URL, name: string, until: number, agent: Agent | false = this.agent): Promise<string | null> {
    const attempt = (agent: Agent | false): Promise<string | null> =>
      new Promise((resolve, reject) => {
        // Giving up ends the request, which reports an error of its own: too late to try again.
        let over = false;
        const gone = (why: string) => {
          over = true;
          clearTimeout(timer);
          reject(new CompanionError(`Companion at ${url.host} ${why}.`, 'unreachable'));
          req.destroy();
        };
        const timer = setTimeout(() => gone('did not answer in time'), Math.max(0, until - Date.now()));
        const req = httpGet({ host: ip, port: url.port || 80, path: `/api/variable/internal/${name}/value`, headers: { Host: url.host, 'User-Agent': 'NoaCG-Bridge' }, agent }, (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (part: string) => {
            text += part;
            if (text.length > MAX_REPLY_CHARS) gone('sent too long an answer');
          });
          res.on('error', () => gone('broke off its answer'));
          res.on('end', () => {
            clearTimeout(timer);
            if (res.statusCode === 200) resolve(companionText(text));
            // Companion says "Not found" for a variable without a value. Another program on this
            // address answers 404 in words of its own, which must not read as an empty page.
            else if (res.statusCode === 404 && text === 'Not found') resolve(null);
            else reject(new CompanionError(`What answers at ${url.host} is not Companion (${res.statusCode}). Check the address.`, 'refused'));
          });
        });
        req.on('error', () => {
          if (over) return;
          if (!req.reusedSocket) return gone('does not answer');
          clearTimeout(timer);
          resolve(attempt(false));
        });
        req.end();
      });
    return attempt(agent);
  }

  private pageName(ip: string, url: URL, page: number, until: number, agent?: false): Promise<string | null> {
    return this.variable(ip, url, `page_number_${page}_name`, until, agent);
  }

  private async seen(ip: string, url: URL, p: CompanionPlaceWire, until: number, agent?: false): Promise<Seen> {
    const at = `${p.page}_${p.row}_${p.column}`;
    // Every button has a step; a button with a picture only has no text.
    const [step, text, status] = await Promise.all([`b_step_${at}`, `b_text_${at}`, `b_status_${at}`].map((name) => this.variable(ip, url, name, until, agent)));
    return step === null ? null : { text: text ?? '', ...(status === 'error' ? { fault: true as const } : {}) };
  }

  /** Which of these places hold a button now, and the names of their pages. */
  async look(request: { address: string; places: readonly CompanionPlaceWire[] }): Promise<CompanionLookWire> {
    const until = Date.now() + COMPANION_LOOK_MS;
    const url = readAddress(request.address);
    const ip = await this.find(url, until);
    const pages = [...new Set(request.places.map((p) => p.page))];
    const [names, seen] = await Promise.all([
      Promise.all(pages.map((page) => this.pageName(ip, url, page, until))),
      Promise.all(request.places.map((p) => this.seen(ip, url, p, until))),
    ]);
    return {
      buttons: request.places.flatMap((p, i) => (seen[i] ? [{ ...p, ...seen[i] }] : [])),
      pages: pages.flatMap((page, i) => (names[i] === null ? [] : [{ page, name: names[i]! }])),
    };
  }

  /** One page as a picker shows it: its buttons, as far as the page is used, and their pictures when
   *  Companion gives them. `pictures: false` does not ask for any. */
  async page(request: { address: string; page: number; pictures?: false }): Promise<CompanionPageWire> {
    const until = Date.now() + COMPANION_LOOK_MS;
    const url = readAddress(request.address);
    const ip = await this.find(url, until);
    const { page } = request;
    const places = Array.from({ length: COMPANION_ROWS * COMPANION_COLUMNS }, (_, i) => ({ page, row: Math.floor(i / COMPANION_COLUMNS), column: i % COMPANION_COLUMNS }));
    const [name, next, pictures, ...seen] = await Promise.all([
      this.pageName(ip, url, page, until),
      this.pageName(ip, url, page + 1, until),
      request.pictures === false ? ('none' as const) : readPictures(ip, this.satellitePort, places, COMPANION_PICTURES_MS),
      // Most places are empty, so the rest is asked only where a button is.
      ...places.map(async (p) => ((await this.variable(ip, url, `b_step_${page}_${p.row}_${p.column}`, until)) === null ? null : this.seen(ip, url, p, until))),
    ]);
    if (name === null) throw new CompanionError(`Companion has no page ${page}.`, 'refused');
    const buttons = places.flatMap((p, i) => {
      const button = seen[i];
      const image = typeof pictures === 'string' ? '' : pictures.get(i);
      return button ? [{ ...p, ...button, ...(image ? { image } : {}) }] : [];
    });
    return {
      page,
      name,
      last: next === null,
      rows: Math.max(STANDARD_ROWS, ...buttons.map((b) => b.row + 1)),
      columns: Math.max(STANDARD_COLUMNS, ...buttons.map((b) => b.column + 1)),
      buttons,
      pictures: typeof pictures === 'string' ? pictures : 'shown',
    };
  }

  private async find(url: URL, until: number): Promise<string> {
    try {
      const late = () => new CompanionError(`Finding ${url.hostname} took too long.`, 'unreachable');
      return await withDeadline(this.http.address(url.hostname), until - Date.now(), late, late);
    } catch (e) {
      throw e instanceof HttpCueError ? new CompanionError(e.message, e.code) : e;
    }
  }

  /** Press one button, or answer the outcome of the first request that carried this send id. */
  press(request: CompanionPressWire): Promise<CompanionOutcome & { repeat?: true }> {
    return this.gate.send(
      request.sendId,
      () => this.run(request),
      () => ({ ok: false, error: new CompanionError('Too many sends at once. Nothing was pressed.', 'refused') }),
    );
  }

  private async run(request: CompanionPressWire): Promise<CompanionOutcome> {
    try {
      const url = readAddress(request.address);
      const ip = await this.check(url, request);
      const press = await this.http.once({ sendId: request.sendId, method: 'POST', url: `${url.origin}/api/location/${request.page}/${request.row}/${request.column}/press` }, ip);
      // It answered, so the press had arrived.
      if (!press.ok && press.error.answered) throw new CompanionError(`Companion answered ${press.error.answered} to the press. Check the device.`, 'uncertain');
      if (!press.ok) return { ok: false, error: new CompanionError(press.error.message, press.error.code) };
      if (press.value.status === 204) throw noButton(request);
      return { ok: true, value: { to: press.value.to } };
    } catch (e) {
      return { ok: false, error: e instanceof CompanionError ? e : new CompanionError(String(e), 'uncertain') };
    }
  }

  /** It is still the button the cue was made for, or a refusal that says what is there instead.
   *  Runs before anything is pressed, on connections of its own, so that a page being read does not
   *  hold it up. Answers the address it checked, which the press then goes to. */
  private async check(url: URL, p: CompanionPressWire): Promise<string> {
    const until = Date.now() + COMPANION_CHECK_MS;
    const ip = await this.find(url, until);
    const [button, pageName] = await Promise.all([this.seen(ip, url, p, until, false), this.pageName(ip, url, p.page, until, false)]);
    const wanted = companionText(p.name ?? '');
    if (pageName === null) throw new CompanionError(`Companion has no page ${p.page}. Nothing was pressed.`, 'refused');
    if (pageName !== companionText(p.pageName)) throw new CompanionError(`Page ${p.page} in Companion is now “${pageName}”, not “${companionText(p.pageName)}”. Nothing was pressed.`, 'refused');
    if (!button) throw noButton(p);
    if (p.name === undefined || button.text === wanted) return ip;
    const is = (text: string) => (text ? `“${text}”` : 'a button without text');
    throw new CompanionError(`The button at ${placeName(p)} in Companion is now ${is(button.text)}, not ${is(wanted)}. Nothing was pressed.`, 'refused');
  }
}

const noButton = (p: CompanionPlaceWire) => new CompanionError(`Companion has no button at ${placeName(p)}. Nothing was pressed.`, 'refused');

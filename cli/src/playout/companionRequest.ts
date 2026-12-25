// WHAT THE BRIDGE ACCEPTS FOR A COMPANION BUTTON (./companion.ts presses it): the requests' shape and
// Companion's address, checked before anything is asked of it. The page checks the address by the same
// rule before a Take (src/model/controlCue.ts `companionAddressProblem`).

import type { CompanionPlaceWire, CompanionPressWire } from './protocol.js';

/** The most places one request may name. */
const MAX_PLACES = 200;

export class CompanionError extends Error {
  readonly code: 'usage' | 'refused' | 'unreachable' | 'uncertain';
  constructor(message: string, code: CompanionError['code']) {
    super(message);
    this.code = code;
  }
}
const usage = (message: string) => new CompanionError(message, 'usage');

/** Text as it is compared: runs of white space are one space, ends trimmed. The page compares and
 *  stores it the same way. */
export const companionText = (text: string): string => text.replace(/\s+/g, ' ').trim();

function readPlace(raw: unknown): CompanionPlaceWire {
  const p = (raw ?? {}) as Record<string, unknown>;
  const whole = (v: unknown, from: number, to: number) => typeof v === 'number' && Number.isInteger(v) && v >= from && v <= to;
  if (!whole(p.page, 1, 9999) || !whole(p.row, 0, 999) || !whole(p.column, 0, 999)) throw usage('A button is a page from 1, and a row and column from 0.');
  return { page: p.page as number, row: p.row as number, column: p.column as number };
}

/** The address as a URL: a host with an optional port, Companion's own 8000 when there is none. */
export function readAddress(raw: unknown): URL {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!/^[a-z0-9.-]{1,253}(:\d{1,5})?$/i.test(text)) throw usage('Companion’s address is an IP address or name with its port, for example 192.168.1.20:8000.');
  try {
    return new URL(`http://${text.includes(':') ? text : `${text}:8000`}`);
  } catch {
    throw usage(`${text} is not an address.`);
  }
}

/** Read the body of `POST /companion/press`. */
export function readCompanionPress(raw: Record<string, unknown>): CompanionPressWire {
  const sendId = typeof raw.sendId === 'string' ? raw.sendId.trim() : '';
  if (!sendId || sendId.length > 200) throw usage('Every Companion press needs a send id.');
  readAddress(raw.address);
  if (typeof raw.pageName !== 'string' || (raw.name !== undefined && typeof raw.name !== 'string')) throw usage('A press names the page, and the button unless any name will do.');
  return { sendId, address: raw.address as string, ...readPlace(raw), pageName: raw.pageName, ...(raw.name !== undefined ? { name: raw.name } : {}) };
}

/** Read the body of `POST /companion/look`. */
export function readCompanionLook(raw: Record<string, unknown>): { address: string; places: CompanionPlaceWire[] } {
  readAddress(raw.address);
  if (!Array.isArray(raw.places) || raw.places.length > MAX_PLACES) throw usage(`Name at most ${MAX_PLACES} buttons.`);
  return { address: raw.address as string, places: raw.places.map(readPlace) };
}

/** Read the body of `POST /companion/page`. */
export function readCompanionPage(raw: Record<string, unknown>): { address: string; page: number } {
  readAddress(raw.address);
  return { address: raw.address as string, page: readPlace({ page: raw.page, row: 0, column: 0 }).page };
}

const placeName = (p: CompanionPlaceWire) => `page ${p.page}, row ${p.row}, column ${p.column}`;

export const noButton = (p: CompanionPlaceWire) => new CompanionError(`Companion has no button at ${placeName(p)}. Nothing was pressed.`, 'refused');

/** Why this is no longer the button the cue was made for, from what is at its place now and what its
 *  page is called, or null when it is. */
export function wrongButton(p: CompanionPressWire, button: { text: string } | null, pageName: string | null): CompanionError | null {
  const wanted = companionText(p.name ?? '');
  if (pageName === null) return new CompanionError(`Companion has no page ${p.page}. Nothing was pressed.`, 'refused');
  if (pageName !== companionText(p.pageName)) return new CompanionError(`Page ${p.page} in Companion is now “${pageName}”, not “${companionText(p.pageName)}”. Nothing was pressed.`, 'refused');
  if (!button) return noButton(p);
  if (p.name === undefined || button.text === wanted) return null;
  const is = (text: string) => (text ? `“${text}”` : 'a button without text');
  return new CompanionError(`The button at ${placeName(p)} in Companion is now ${is(button.text)}, not ${is(wanted)}. Nothing was pressed.`, 'refused');
}

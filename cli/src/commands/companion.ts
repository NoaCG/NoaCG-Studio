// `noacg companion` - the buttons of a Bitfocus Companion on this network, for whoever prepares a
// rundown to pick from (docs/work-specs/companion-cues/spec.md D9). It reads, and never presses: what a
// Take presses is decided in NoaCG Bridge (../playout/companion.ts), which this shares its reading with.

import { EXIT_FINDINGS, EXIT_OK, flagNumber, flagString, refuseBareFlags, refuseStrayArgs, table, UsageError, type Out, type ParsedArgs } from '../output.js';
import { Companion } from '../playout/companion.js';
import { CompanionError } from '../playout/companionRequest.js';

/** Companion's address when it runs on this computer with its own settings. */
const DEFAULT_ADDRESS = '127.0.0.1:8000';
/** Where reading every page stops. */
const MAX_PAGES = 99;

export async function runCompanion(args: ParsedArgs, out: Out): Promise<number> {
  refuseStrayArgs(args, 0);
  refuseBareFlags(args, ['address', 'page']);
  const address = flagString(args, 'address') ?? DEFAULT_ADDRESS;
  const only = flagNumber(args, 'page');
  if (only !== undefined && (!Number.isInteger(only) || only < 1)) throw new UsageError('--page is a page number from 1.');
  const companion = new Companion(false);
  const buttons = [];
  let more = false;
  try {
    for (let page = only ?? 1; page <= (only ?? MAX_PAGES); page++) {
      const found = await companion.page({ address, page, pictures: false });
      // The names a rundown's Companion cue uses, so one of these can be copied into it.
      for (const b of found.buttons) buttons.push({ page, row: b.row, column: b.column, name: b.text, pageName: found.name, ...(b.fault ? { fault: true } : {}) });
      more = !found.last;
      if (!more) break;
    }
  } catch (e) {
    if (!(e instanceof CompanionError)) throw e;
    if (e.code === 'usage') throw new UsageError(e.message);
    out.result({ ok: false, address, error: e.message });
    out.say(e.message);
    return EXIT_FINDINGS;
  } finally {
    companion.close();
  }
  // Said, so that a missing button is not taken for one that does not exist.
  const cut = only === undefined && more;
  out.result({ ok: true, address, buttons, ...(cut ? { more: true } : {}) });
  if (!buttons.length) out.say(`Companion at ${address} has no buttons${only ? ` on page ${only}` : ''}.`);
  else out.say(table([['PAGE/ROW/COLUMN', 'BUTTON', 'PAGE NAME', ''], ...buttons.map((b) => [`${b.page}/${b.row}/${b.column}`, b.name || '(no text)', b.pageName, b.fault ? 'device fault' : ''])]));
  if (cut) out.say(`Pages after ${MAX_PAGES} are not listed. Name one with --page.`);
  return EXIT_OK;
}

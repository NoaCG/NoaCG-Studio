import { captureDurableWrites, commitDurableReceipt, type DurableKey } from './durableStore';

/** Where an edit of a production is stored: the browser's own list, or a team production's outbox. */
const PRODUCTION: readonly DurableKey[] = ['spx-gfx-shows', 'spx-gfx-team-outbox'];

/**
 * Run one synchronous model write. Its answer comes back at once, to show the edit, with `kept`: a
 * promise of null once the browser's database holds THIS write, or of why it was refused. Every put
 * the write made is claimed, so its refusal is the caller's to say and never the app's general
 * notice. Another write's refusal or delay is not part of the answer.
 */
export function keptWrite<T extends { error: string | null }>(write: () => T, keys: readonly DurableKey[] = PRODUCTION): T & { kept: Promise<string | null> } {
  const claims: Promise<string | null>[] = [];
  const captured = keys.reduce<() => T>((inner, key) => () => {
    const { result, receipts } = captureDurableWrites(key, inner);
    claims.push(...receipts.map(commitDurableReceipt));
    return result;
  }, write);
  const result = captured();
  return { ...result, kept: Promise.all(claims).then((refusals) => result.error ?? refusals.find(Boolean) ?? null) };
}

/**
 * The same for a module that takes the write and the wait for it as two separate functions, as the
 * cue staging modules do (control/messageStaging.ts): `commit` answers for the last write made
 * through `write`. Give each stager its own.
 */
export function keptWrites(): { write: <T extends { error: string | null }>(edit: () => T) => T; commit: () => Promise<string | null> } {
  let last: Promise<string | null> = Promise.resolve(null);
  return {
    write: (edit) => {
      const result = keptWrite(edit);
      last = result.kept;
      return result;
    },
    commit: () => last,
  };
}

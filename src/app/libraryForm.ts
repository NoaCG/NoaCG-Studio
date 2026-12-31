// WHICH FORM THE LIBRARY IS STORED IN (docs/work-specs/per-document-library-storage/spec.md, step 3).
//
// `library_form` (migration 0210) answers one word for the signed-in account: stay, records or text.
//
// - The library changes its form on Home only, and never while a production is open in any tab of this browser
//   (components/home/useProductionOpen.ts).
// - No answer is not `stay`: the page knows nothing, and moves nothing.
// - `text` from the server is the emergency way back, and beats a choice typed in this browser. Any other
//   answer leaves the typed choice to decide. The signed-out library has only the typed choice.
// - The answer counts only for the account whose library is open, looked at again before each step.

import { getSignedInUserId } from '../backend/auth';
import { getSupabase } from '../backend/supabase';
import { accountKey } from '../model/accountScope';
import { libraryFormat, libraryInUse, moveLibrary, type LibraryForm } from '../model/durableStore';

export const ASK_EVERY_MS = 10 * 60_000;
/** The last result of a move, and whether the server has counted it. */
const RESULT_KEY = 'noacg-library-form-result';

let askAgainAt = 0;
let following = false;
/** The directions that did not work in this page load. */
const stuck = new Set<LibraryForm>();

/** Ask which form this library should have, and give it that. Called whenever Home is shown. */
export async function followLibraryForm(onHome: () => boolean, now = Date.now()): Promise<void> {
  if (following || now < askAgainAt || !onHome()) return;
  following = true;
  askAgainAt = now + ASK_EVERY_MS;
  try {
    const account = libraryInUse();
    const isTheirs = async () => account === null || (await getSignedInUserId()) === account;
    if (!await isTheirs()) return;
    const answer = account === null ? 'stay' : await ask(account);
    if (!answer) return;
    const form = answer === 'text' ? answer : libraryFormat() ?? (answer === 'records' ? answer : null);
    if (!form || stuck.has(form)) return;
    const how = await moveLibrary(form, async () => onHome() && await isTheirs());
    if (!how || how === 'busy') return;
    if (how !== 'done') stuck.add(form);
    if (account !== null) keepResult(account, `${form} ${how}`);
  } catch { /* The library stays as it is. */ } finally { following = false; }
}

/** The server's word for `account`, or null where there is none. The last result goes with the question. */
async function ask(account: string): Promise<LibraryForm | 'stay' | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const owed = owedResult(account);
  const { data, error } = await sb.rpc('library_form', { p_result: owed });
  if (error) return null;
  if (owed) store(account, { result: owed, counted: true });
  return data === 'records' || data === 'text' || data === 'stay' ? data : null;
}

type Kept = { result: string; counted: boolean };
function kept(account: string): Kept | null {
  try { return JSON.parse(localStorage.getItem(accountKey(RESULT_KEY, account)) ?? 'null') as Kept | null; } catch { return null; }
}
function store(account: string, value: Kept): void {
  try { localStorage.setItem(accountKey(RESULT_KEY, account), JSON.stringify(value)); } catch { /* Only the count is lost. */ }
}
function owedResult(account: string): string | null {
  const last = kept(account);
  return last && !last.counted ? last.result : null;
}
function keepResult(account: string, result: string): void {
  if (kept(account)?.result !== result) store(account, { result, counted: false });
}

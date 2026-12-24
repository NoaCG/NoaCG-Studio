// Sharing ONE graphic with NoaCG for review (#3436 AC-6, migration 0178). It is its own consent,
// apart from the account setting in improvementConsent.ts: the server copies that graphic as the
// account's cloud library holds it, and stopping deletes the copy with what reviewers wrote about it.

import { loadGraphics } from '../model/library';
import { getSupabase, hasSession } from './supabase';
import { syncNow } from './syncController';

/** The note's limit, as 0178 checks it. */
export const SHARE_NOTE_MAX = 500;

async function call(fn: string, args: Record<string, unknown>, failure: string): Promise<unknown> {
  const sb = await getSupabase();
  if (!sb || !(await hasSession(sb))) throw new Error('Sign in to share a graphic.');
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.code === '54000' ? 'You have shared as many graphics as one account can. Stop sharing one first.' : failure);
  return data;
}

/** When this graphic was shared, or null when it is not. */
export async function readGraphicShare(graphicId: string): Promise<string | null> {
  return (await call('review_share_state', { p_graphic: graphicId }, 'NoaCG could not be reached. Try again later.')) as string | null;
}

/** Share the graphic as it is now, and answer when it was shared. */
export async function shareGraphic(graphicId: string, note: string): Promise<string> {
  // The server copies the cloud's record, so what was just edited here has to be there first. A pass can
  // complete with this graphic refused, so the server is told which version to copy.
  await syncNow();
  const version = loadGraphics().find((g) => g.id === graphicId)?.updatedAt;
  const at = version ? await call('review_share', { p_graphic: graphicId, p_version: String(version), p_note: note }, 'The graphic could not be shared. Try again later.') : null;
  if (!at) throw new Error('Your latest changes to this graphic are not saved to your account yet. Try again when they are.');
  return at as string;
}

export async function unshareGraphic(graphicId: string): Promise<void> {
  await call('review_unshare', { p_graphic: graphicId }, 'Sharing could not be stopped. Try again later.');
}

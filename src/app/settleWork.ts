import { commitDurableWrites } from '../model/durableStore';

/** Put the open work on disk; whether it all landed. Asked before a reload. */
export async function settleWork(): Promise<boolean> {
  // The debounced autosaves write on this event (store/templateStore.ts, store/videoProjectStore.ts,
  // components/home/useDeferredEdits.ts), as before an account reload (backend/accountLibrary.ts).
  window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
  const failed = await commitDurableWrites();
  // Claimed here, so announce it as an unclaimed one would be: the work stays open, unsaved.
  if (failed) window.dispatchEvent(new CustomEvent('spx-storage-error', { detail: { message: failed } }));
  // An earlier autosave that failed left the open graphic unsaved too (App.tsx marks it), or the
  // open video. Both stores are loaded by the time anything can fail, so this fetches nothing.
  const [{ useTemplateStore }, { videoAutosaveKept }] = await Promise.all([import('../store/templateStore'), import('../store/videoProjectStore')]);
  return !failed && useTemplateStore.getState().saved.status !== 'failed' && videoAutosaveKept();
}

// WHICH HIDDEN QUESTIONS MAY BE TAKEN OUT OF THEIR CUES (audience-question-types AC-5). A page empties
// a cue when a reading says its question was rejected, but a reading can be old: preparing a hidden
// question again writes the cue first and approves the question after, so a reading from before that
// would empty the cue the operator just made. This asks again, and trusts only an answer no prepare
// ran beside.
//
// Pure and Node-runnable (scripts/audience-questions.test.mjs). Writes nothing.

/** What this page is preparing: the message on its way into a cue, and how many have finished. */
export interface Prepares {
  now: string | null;
  done: number;
}

/** Those of `ids` the provider says are still rejected. Empty while a message is being prepared, or
 *  when it cannot be read: the next reading asks again. */
export async function stillHidden(
  ids: ReadonlySet<string>,
  list: () => Promise<readonly { id: string; status: string }[]>,
  prepares: Readonly<Prepares>,
): Promise<Set<string>> {
  // A prepare that finished during the reading makes it worthless, so it is read once more.
  for (let turn = 0; turn < 3 && prepares.now === null; turn++) {
    const { done } = prepares;
    const fresh = await list().catch(() => null);
    if (!fresh) break;
    if (prepares.now === null && prepares.done === done) return new Set(fresh.filter((r) => ids.has(r.id) && r.status === 'rejected').map((r) => r.id));
  }
  return new Set();
}

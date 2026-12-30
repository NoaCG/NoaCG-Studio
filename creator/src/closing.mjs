// The end of Creator: it does not go before everything is saved, unless the person or the computer says so.

const TRY = { message: 'Not everything could be saved.', detail: 'Is the disk full? Make some room, then try again. If you close anyway, what was not saved is lost.', buttons: ['Try again', 'Close anyway'] };
const WAIT = { message: 'Saving takes longer than usual.', detail: 'If you close anyway, what is not saved yet can be lost.', buttons: ['Wait', 'Close anyway'] };

/** Saves, and asks when that fails or takes too long, as often as the person wants to try.
 *  @param {object} how
 *  @param {() => Promise<boolean>} how.save whether everything is on the disk. It can be asked again
 *  @param {(question: object, stop: AbortSignal) => Promise<boolean>} how.ask whether to go on trying. `stop` takes the question away
 *  @param {AbortSignal} how.shutdown the computer shuts down: nobody is asked, and nothing waits
 *  @param {number} [how.patience]
 *  @returns {Promise<boolean>} whether everything is on the disk. Creator closes in any case */
export async function saveAll({ save, ask, shutdown, patience = 30_000 }) {
  for (let work = null; ;) {
    work ??= save().catch(() => false);
    let timer;
    const kept = await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, patience, null); })]);
    clearTimeout(timer);
    if (kept || shutdown.aborted) return kept === true;
    // One that is only slow goes on, and takes its question away when it is through.
    const through = new AbortController();
    if (kept === null) void work.then(() => through.abort());
    else work = null;
    const on = await ask(kept === null ? WAIT : TRY, AbortSignal.any([through.signal, shutdown]));
    if (!on && !through.signal.aborted) return false;
    if (shutdown.aborted) return false;
  }
}

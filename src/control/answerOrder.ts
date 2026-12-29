// WHICH OF TWO ANSWERS FOR ONE SLOT IS THE NEWER (issue #4996). A server runs a slot's actions in
// order, but their answers can reach the page the other way round, and a late one must not undo what a
// newer Take or Out put on the page.
//
// The Bridge's generation alone cannot say it: it is read after the action has run, so an Out and a Take
// queued behind it can answer with the same number. It counts per server, too, while the session is the
// whole Bridge's. So each action also carries its place in the order this page sent them.
//
// Plain and Node-tested (scripts/answer-order.test.mjs). vMix answers one action at a time, OGraf has
// its press numbers (./ografTally.ts) and the NoaCG output its log (./liveCue.ts).

/** When an action left this page, and for which Bridge and server. */
export interface Sent {
  order: number;
  to: string;
}

export interface OrderedAnswer {
  generation?: number;
  session?: string;
  sent?: Sent;
}

/** The newest accepted answer that changed what is up on a slot. `off`: an Out or a Clear. */
export interface NewestAnswer extends OrderedAnswer {
  off?: true;
}

let order = 0;

/** Taken as the action leaves, after everything that could still hold it back. */
export const sentNow = (to: string): Sent => ({ order: (order += 1), to });

/** Whether `answer` is older than the newest one the page has for its slot. */
export function isLate(answer: OrderedAnswer, newest: OrderedAnswer | undefined): boolean {
  if (!answer.sent || !newest?.sent) return false;
  const comparable = answer.sent.to === newest.sent.to && !!answer.session && answer.session === newest.session;
  if (comparable && answer.generation !== undefined && newest.generation !== undefined && answer.generation !== newest.generation) {
    return answer.generation < newest.generation;
  }
  return answer.sent.order < newest.sent.order;
}

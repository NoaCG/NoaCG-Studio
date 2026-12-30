// WHEN THIS PAGE LAST READ EACH PRODUCTION FROM THE CLOUD (issue #5059), whoever started the read:
// a save, a focus, a poll or a page that asked. control/cueShare.ts asks whether a read that started
// after another page's save has brought that production in. Personal productions are noted by
// ./syncController.ts, team ones by ./teamProductions.ts.

export interface ReadLog {
  /** A read that started at `startedAt` finished. `missed`: the records it could not bring in. */
  finished: (startedAt: number, missed: Iterable<string>) => void;
  /** Whether a finished read that started at `at` or later brought record `id` in. */
  since: (id: string, at: number) => boolean;
}

export function createReadLog(): ReadLog {
  let last = -Infinity;
  /** The records the last read missed, each with the read before that did bring it in. */
  let older = new Map<string, number>();
  const readAt = (id: string) => older.get(id) ?? last;
  return {
    finished: (startedAt, missed) => {
      older = new Map([...missed].map((id) => [id, readAt(id)]));
      last = startedAt;
    },
    since: (id, at) => readAt(id) >= at,
  };
}

// A PRODUCTION THE SERVER HOLDS AS PUBLISHED, WHOSE RECORD DOES NOT SAY SO. A publish writes the
// publication on the server, then its addresses into the production's own record, and that record
// reaches the account's other devices with the next save, some seconds later. A page closed in
// between left every other device reading "Not published" about an output that was live: a Take there
// was a rehearsal, and nothing on that page could take the output's graphics off. So a page that
// opens such a record asks the server once, and writes the addresses it holds, as the publish did.
//
// The record is brought up to its newest save first, which may bring the addresses itself, and
// nothing is written while a newer save is known to be on the server and could not be read. Where the
// record is not the revision that was published, or that cannot be told, it reads as changed since: a
// publish is offered, never assumed done.

import { useEffect, useRef, type MutableRefObject } from 'react';
import { heldPublication } from '../../control/hostedControl';
import { catchUpRecord, confirmedRevision } from '../../backend/savedRevision';
import { practised } from '../../model/practicePage';
import { publishedRecordDigest } from '../../model/publishedRecord';
import { loadShows, type Show } from '../../model/shows';
import { recordPublication } from './useProductionPublish';

/** No record's digest: the record is not known to be the one that was published. */
const NOT_THE_PUBLISHED_ONE = '2:changed';

export function useHeldPublication(show: Show | null, io: {
  /** Signed in, and this account may write. */
  canWrite: boolean;
  /** A publish of this page is on its way: it writes the addresses itself. */
  publishing: boolean;
  /** The record now carries the publication. Runs before the page follows its live log. */
  found: MutableRefObject<(shows: Show[]) => void>;
}): void {
  const { canWrite, publishing, found } = io;
  const asked = useRef<string | null>(null);
  const id = show && !show.hostedSlug && !practised ? show.id : null;
  useEffect(() => {
    if (!id || !canWrite || publishing || asked.current === id) return;
    asked.current = id;
    let alive = true;
    let answered = false;
    /** The record as it is now, while it still needs the answer. */
    const owed = () => {
      const now = loadShows().find((s) => s.id === id);
      return alive && now && !now.hostedSlug ? now : null;
    };
    void (async () => {
      if (!(await heldPublication(id))) {
        answered = true;
        return;
      }
      let record = owed();
      if (!record) return;
      let saved = await confirmedRevision(record).catch(() => null);
      if (saved && 'wait' in saved) {
        await catchUpRecord(record.teamId, false);
        record = owed();
        if (!record) return;
        saved = await confirmedRevision(record).catch(() => null);
        if (saved && 'wait' in saved && saved.wait === 'server') return;
      }
      // Read again, last: it may have been stopped or published again meanwhile.
      const held = await heldPublication(id);
      const now = owed();
      if (!held || !now) return;
      const same = !!saved && 'rev' in saved && saved.rev === held.rev && now.updatedAt === record.updatedAt;
      answered = true;
      found.current(recordPublication(id, { ...held, record: same ? publishedRecordDigest(now) : NOT_THE_PUBLISHED_ONE }));
    })().catch(() => undefined);
    return () => {
      alive = false;
      if (!answered && asked.current === id) asked.current = null;
    };
  }, [id, canWrite, publishing, found]);
}

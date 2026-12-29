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
//
// The Live dock starts nothing until this is answered (control/publicationAsk.ts), so for it a read that
// failed is asked again.

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { heldPublication } from '../../control/hostedControl';
import { PUBLICATION_AGAIN_MS, PUBLICATION_WAIT_MS, publicationState, type PublicationHeard, type PublicationState } from '../../control/publicationAsk';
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
  /** The page waits for the answer (the Live dock, signed in or still signing in). */
  waits: boolean;
  online: boolean;
}): PublicationState {
  const { canWrite, publishing, found, waits, online } = io;
  const asked = useRef<string | null>(null);
  const id = show && !show.hostedSlug && !practised ? show.id : null;
  const [heardFor, setHeard] = useState<{ id: string; heard: PublicationHeard } | null>(null);
  const heard = heardFor && heardFor.id === id ? heardFor.heard : null;
  const [turn, setTurn] = useState(0);
  // The first wait runs once, from the page's start, signing in included: asked again, nothing shuts again.
  const [late, setLate] = useState<string | null>(null);
  const [openingLate, setOpeningLate] = useState<string | null>(null);
  useEffect(() => {
    if (!id || !waits) return;
    const timer = setTimeout(() => setLate(id), PUBLICATION_WAIT_MS);
    return () => clearTimeout(timer);
  }, [id, waits]);
  // An answer is for one spell without addresses: a show unpublished elsewhere later is asked for anew.
  useEffect(() => () => {
    if (!waits) return;
    asked.current = null;
    setHeard(null);
    setLate(null);
    setOpeningLate(null);
  }, [id, waits]);
  const opening = heard === 'held';
  useEffect(() => {
    if (!id || !opening) return;
    const timer = setTimeout(() => setOpeningLate(id), PUBLICATION_WAIT_MS);
    return () => clearTimeout(timer);
  }, [id, opening]);
  useEffect(() => {
    if (!id || !canWrite || publishing || asked.current === id || (waits && !online)) return;
    asked.current = id;
    let alive = true;
    let answered = false;
    /** The record as it is now, while it still needs the answer. */
    const owed = () => {
      const now = loadShows().find((s) => s.id === id);
      return alive && now && !now.hostedSlug ? now : null;
    };
    let again: ReturnType<typeof setTimeout> | undefined;
    const hear = (next: PublicationHeard) => {
      // "Published" stands until the server says otherwise.
      if (alive) setHeard((was) => (was?.id === id && was.heard === 'held' && next === 'failed' ? was : { id, heard: next }));
    };
    void (async () => {
      const first = await heldPublication(id);
      if (first === 'unanswered') return hear('failed');
      if (!first) {
        answered = true;
        return hear('none');
      }
      hear('held');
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
      if (held === null) hear('none');
      if (!held || held === 'unanswered' || !now) return;
      const same = !!saved && 'rev' in saved && saved.rev === held.rev && now.updatedAt === record.updatedAt;
      answered = true;
      found.current(recordPublication(id, { ...held, record: same ? publishedRecordDigest(now) : NOT_THE_PUBLISHED_ONE }));
    })().catch(() => hear('failed')).then(() => {
      if (!alive || answered || !waits) return;
      again = setTimeout(() => {
        asked.current = null;
        setTurn((n) => n + 1);
      }, PUBLICATION_AGAIN_MS);
    });
    return () => {
      alive = false;
      clearTimeout(again);
      if (!answered && asked.current === id) asked.current = null;
    };
  }, [id, canWrite, publishing, found, waits, online, turn]);
  return publicationState({ asks: !!id && waits, heard, online, late: late === id, openingLate: openingLate === id });
}

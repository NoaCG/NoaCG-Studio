// WHAT THE LIVE DOCK KNOWS OF A PUBLICATION ITS RECORD DOES NOT NAME (#4989). A device whose copy of a
// show is from before its publish asks the server (home/useHeldPublication.ts). A press there reaches this
// page alone, and a dock has no monitors to rehearse on, so it starts nothing until it has the answer.
// Without an answer it opens after a while and says what it does not know: never shut for good.

/** What the server said: no publication, one the record does not carry yet, or no answer to the read. */
export type PublicationHeard = 'none' | 'held' | 'failed';

/** `known`: the record's word stands. `stuck`: published, and not opened here for a while. */
export type PublicationState = 'known' | 'asking' | 'opening' | 'stuck' | 'unanswered';

/** How long the first answer, or the record behind a "published", may take before the dock says so. */
export const PUBLICATION_WAIT_MS = 8_000;
/** How long after a read that failed it is asked again. */
export const PUBLICATION_AGAIN_MS = 10_000;

export function publicationState(at: { asks: boolean; heard: PublicationHeard | null; online: boolean; late: boolean; openingLate: boolean }): PublicationState {
  if (!at.asks || at.heard === 'none') return 'known';
  if (at.heard === 'held') return at.openingLate ? 'stuck' : 'opening';
  return at.heard === 'failed' || !at.online || at.late ? 'unanswered' : 'asking';
}

/** The dock's words: `line` in the place of the outputs' line, `refusal` for a press while it stays shut,
 *  `note` at its foot. */
export function publicationWords(state: PublicationState): { line: string | null; refusal: string | null; note: string | null } {
  switch (state) {
    case 'asking':
      return { line: 'Checking show', refusal: 'Still checking if this show is published. Press again in a moment.', note: null };
    case 'opening':
      return { line: 'Opening show', refusal: 'The live show is still opening here. Press again in a moment.', note: null };
    case 'stuck': {
      const why = 'This show is published, but this dock could not open it yet. It keeps trying.';
      return { line: 'Opening show', refusal: why, note: why };
    }
    case 'unanswered':
      return { line: null, refusal: null, note: 'NoaCG did not answer, so this dock cannot tell if the show is published. A Take may stay in this dock.' };
    case 'known':
      return { line: null, refusal: null, note: null };
  }
}

/** Why a press made on a page that has found the publication since is not kept on that page. */
export const FOUND_SINCE = 'This show is published, so this press did not stay on this page. Press again.';

/** Said as publishing stops, here or on another page; taken down when the addresses are back. */
export const NOT_PUBLISHED = 'Not published any more. Publish again to use the same links.';

/** Said as a page finds the publication with something up that only this page showed. */
export const WAS_ONLY_HERE = 'This show is published. What was up here was only on this page and never went on air.';

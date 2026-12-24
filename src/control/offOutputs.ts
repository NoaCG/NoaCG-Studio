// A TAKE OF A GRAPHIC THE OUTPUTS DO NOT HAVE YET IS NOT SENT (#4120).
//
// A graphic added to a published production reaches the outputs some seconds later
// (./additivePublish.ts). Sent before that, its Take is dropped there (output/hold.ts,
// `unpublished`) while every operator page reads ON AIR. So the page that took it says it was not
// taken, and the press is made again once the outputs have it: a graphic never goes up late by
// itself. Pure, and Node-tested: scripts/off-outputs.test.mjs.

/** How long a Take waits for the server to say what the outputs have. */
export const OUTPUTS_READ_MS = 1_500;

const notTaken = (label: string) => `${label} was not taken: it is not on the outputs yet.`;

/** What the note line says of such a Take; `why`: ./additivePublish.ts `notOnOutputsWhy`. */
export const notTakenNote = (label: string, why: string): string => `${notTaken(label)} ${why}`;

/** `why` while the page is adding it by itself. */
export const ADDING_AGAIN = 'It is being added now. Take it again in a few seconds.';

/** The line shown, or null when it is a `notTakenNote` of a cue in `on`: the outputs have its graphic
 *  now. Any other line stands. */
export function withoutSettledNote(shown: string | null, on: readonly string[]): string | null {
  return shown && on.some((label) => shown.startsWith(notTaken(label))) ? null : shown;
}

/** Whether the publication stored now names a graphic this page believes the outputs lack: its own
 *  copy of the stamp can be behind another page's publish, and a Take they can play must go. False
 *  when it does not, or when no answer came in `OUTPUTS_READ_MS`. */
export async function storedNames(
  graphic: string,
  read: () => Promise<{ g: Readonly<Record<string, string>> } | null>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<boolean> {
  const stored = await Promise.race([read().catch(() => null), wait(OUTPUTS_READ_MS).then(() => null)]);
  return !!stored && graphic in stored.g;
}

/** The page as a Take is judged on it. */
export interface OffOutputsPage {
  id: string;
  /** Its own copy of the published version's stamp, null while unpublished or not read. */
  stamp: { g?: Readonly<Record<string, string>> | null } | null;
  /** Automatic updates are on: what the status line says of them, null when it says nothing. */
  updating?: { line: string | null };
  /** The page adds new graphics by itself, with nothing in its way. */
  addsByItself: boolean;
  /** What such a graphic waits for otherwise (./additivePublish.ts `notOnOutputsWhy`). */
  waitsFor: () => string;
}

export interface OffOutputs {
  /** Why a Take of this graphic cannot go yet as this page knows it, or null. */
  why: (graphic: string) => string | null;
  /** The same, asked of the server before it refuses: null at once when the page knows of nothing
   *  against it. */
  ask: (graphic: string) => Promise<string | null> | null;
}

/**
 * WHETHER A TAKE WAITS FOR THE OUTPUTS, over the page as it stands at each question. What the server
 * said the outputs have, ahead of the page's own stamp, is remembered while that stamp stands: a
 * step that asked before it cleared the air is not asked, and refused, again by its Take.
 */
export function createOffOutputs(
  io: { read: (id: string) => Promise<{ g: Readonly<Record<string, string>> } | null>; wait?: (ms: number) => Promise<void> },
  page: () => OffOutputsPage,
): OffOutputs {
  let over: OffOutputsPage['stamp'] = null;
  let show = '';
  const known = new Set<string>();
  const why = (graphic: string): string | null => {
    const p = page();
    if (!p.stamp?.g || graphic in p.stamp.g) return null;
    if (p.id === show && p.stamp === over && known.has(graphic)) return null;
    if (p.updating) return p.updating.line ?? ADDING_AGAIN;
    return p.addsByItself ? ADDING_AGAIN : p.waitsFor();
  };
  const ask = (graphic: string): Promise<string | null> | null => {
    const reason = why(graphic);
    if (!reason) return null;
    const { id } = page();
    return storedNames(graphic, () => io.read(id), io.wait).then((has) => {
      const now = page();
      if (now.id !== id) return reason;
      if (has) {
        if (show !== id || over !== now.stamp) known.clear();
        show = id;
        over = now.stamp;
        known.add(graphic);
      }
      // The page may have heard of the publish while it asked.
      return has || graphic in (now.stamp?.g ?? {}) ? null : reason;
    });
  };
  return { why, ask };
}

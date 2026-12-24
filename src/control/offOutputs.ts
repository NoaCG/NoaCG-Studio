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

/** What the server has said the outputs have, ahead of the page's own stamp: asked once, so a step
 *  that asked before it cleared the air is not asked, and refused, again by its Take. It holds while
 *  the page's stamp is the one it was asked over. */
export function outputsMemory() {
  let over: unknown;
  let show = '';
  const names = new Set<string>();
  return {
    has: (id: string, stamp: unknown, graphic: string) => id === show && stamp === over && names.has(graphic),
    add: (id: string, stamp: unknown, graphic: string) => {
      if (id !== show || stamp !== over) names.clear();
      show = id;
      over = stamp;
      names.add(graphic);
    },
  };
}

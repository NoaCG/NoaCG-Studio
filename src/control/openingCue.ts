/** The cue a production opens on, left by the door that just added it. Page memory, read once by the
 *  production page as it mounts: without one it opens on its first cue. */
let opening: { showId: string; cueId: string } | null = null;

export const openOnCue = (showId: string, cueId: string): void => {
  opening = { showId, cueId };
};
export const openingCue = (showId: string): string | null => (opening?.showId === showId ? opening.cueId : null);
export const openedOnCue = (): void => {
  opening = null;
};

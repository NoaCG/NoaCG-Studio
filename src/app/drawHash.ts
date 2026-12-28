/** Draw on a picture is a page load of its own (main.tsx): it never opens the library, so another tab's
 *  sign-in cannot reload the picture a mixer is showing. */
export const isDrawHash = (hash: string): boolean => /^#\/draw(\/|$)/.test(hash);

/** Was this page LOADED to draw on a picture? Such a page never opens the library (main.tsx), so another
 *  tab's sign-in cannot reload the picture a mixer is showing. The studio is another page load, both ways
 *  (App.tsx). */
export const loadedToDraw = typeof window !== 'undefined' && /^#\/draw(\/|$)/.test(window.location.hash);

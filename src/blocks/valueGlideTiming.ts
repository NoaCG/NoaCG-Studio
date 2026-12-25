// How long a data board's value glide takes, and how to tell a graphic that has one. The glide itself
// is emitted by templates/shared/valueGlide.ts; the OGraf manifest states the same time.

/** How long a glide takes at speed 1, and the longest it may take at a slow speed. */
export const GLIDE_SECONDS = 0.8;
export const GLIDE_MAX_SECONDS = 1.1;

/** Does this template's code glide on Update? A graphic saved before the glide existed does not. */
export const usesValueGlide = (js: string): boolean => js.includes('var glideSeconds = ');

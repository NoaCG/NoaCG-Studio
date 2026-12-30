// A leaf, so the control model can ask it without the whole clock wire.

/** The field a graphic's countdown takes its length from, or null. Emptied, it would set a count that
 *  is on air. */
export const countdownField = (js: string): string | null => /function clockFieldSignature\(\) \{\s*return clockFieldText\('(\w+)'\)/.exec(js)?.[1] ?? null;

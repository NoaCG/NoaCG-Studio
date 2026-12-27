// THE LISTS OF A CUE WHOSE ORDER IS SET BY HAND (docs/work-specs/type-on-graphic/spec.md, "A ranking
// that orders itself"): `ShowCue.handOrdered`, read here so that nothing else trusts its shape. Not in
// it, a list with a rule orders itself.

/** The field ids, sorted and each once; none for a value that is no list of texts. */
export const handOrdered = (value: unknown): string[] =>
  Array.isArray(value) && value.every((key) => typeof key === 'string') ? [...new Set(value as string[])].sort() : [];

/** The cue member for a value read elsewhere: absent for none. */
export const handOrderedMember = (value: unknown): { handOrdered?: string[] } => {
  const keys = handOrdered(value);
  return keys.length ? { handOrdered: keys } : {};
};

/** Set or clear one list. False when the cue says so already. */
export function putHandOrdered(cue: { handOrdered?: string[] }, key: string, byHand: boolean): boolean {
  const keys = handOrdered(cue.handOrdered);
  if (keys.includes(key) === byHand) return false;
  const next = handOrderedMember(byHand ? [...keys, key] : keys.filter((k) => k !== key));
  delete cue.handOrdered;
  Object.assign(cue, next);
  return true;
}

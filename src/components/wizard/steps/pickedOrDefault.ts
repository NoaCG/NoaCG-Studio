/**
 * The Finish production picker's value: the reader's own pick while it still names something on
 * offer ('new' always does), else the step's default, worked out from the CURRENT list. Deriving
 * it rather than freezing it at mount is what lets a production made in another tab while Finish
 * is open become the preselection without ever overriding a choice the reader made (#3488).
 */
export function pickedOrDefault(
  picked: string | null,
  productions: readonly { id: string }[],
  fallback: () => string,
): string {
  if (picked === 'new' || (picked !== null && productions.some((p) => p.id === picked))) return picked;
  return fallback();
}

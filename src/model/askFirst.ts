// A CUE THAT ASKS FIRST (docs/work-specs/dashboard-pages/new-button-rules.md A): for what must not go on
// one tap, such as stopping a stream. Every Take of it that a person starts is held for a second, or
// asked about; its Out never is. Read only here. Pure and importing nothing.

/** Whether the cue asks first. A value a later build wrote counts as marked: asking is the safe way to be wrong. */
export const asksFirst = (cue: { askFirst?: unknown }): boolean => cue.askFirst !== undefined && cue.askFirst !== null && cue.askFirst !== false;

/** The mark as a copy carries it. */
export const askFirstMember = (cue: { askFirst?: unknown }): { askFirst?: true } => (asksFirst(cue) ? { askFirst: true } : {});

// The username's rules, kept free of imports so a Node test can load them (scripts/username.test.mjs).
// The database holds the same rules (supabase/migrations/0141_usernames.sql): a check constraint for
// the alphabet and length, and a unique index on lower(username). This copy only answers before a
// round trip; the server is the authority.

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
/** Letters, digits and underscore. Case is kept as typed; uniqueness ignores it. */
export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;

/** Why `text` cannot be a username, or null when it can. */
export function usernameProblem(text: string): string | null {
  const name = text.trim();
  if (name.length < USERNAME_MIN || name.length > USERNAME_MAX || !USERNAME_PATTERN.test(name)) {
    return `Use ${USERNAME_MIN} to ${USERNAME_MAX} letters, digits or _.`;
  }
  return null;
}

/** The name to show for a person: their username first, else the name they gave that surface
 *  (a team's display name). No caller passes an email. */
export function shownName(username: string | null | undefined, fallback: string): string {
  return username?.trim() || fallback;
}

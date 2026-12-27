// Which screen comes first: the page to sign in on, or the projects.

/** Somebody is signed in to an agent that can be used. */
export const ready = ({ agents }) => agents.some((one) => !one.problem && one.signedIn);
/** One does not say whether somebody is signed in, or there is a key that can be used. */
export const perhaps = ({ agents }) => agents.some((one) => !one.problem && (one.hasKey || (one.signedIn === null && !one.asking)));

/** Nobody who is signed in is kept from the projects: whoever has some goes there when it is not certain.
 *  @param {'agents'|'projects'|null} first what stands there now. It stays, also when a sign-in ends later.
 *  @param {boolean} late the agents' programs took too long to say anything
 *  @returns {'agents'|'projects'|null} null until it is known */
export function chooseFirst(view, first, late) {
  if (view.project || ready(view)) return 'projects';
  if (first) return first;
  if (!late && (!view.agents.length || view.agents.some((one) => one.asking))) return null;
  return view.projects.length && (late || perhaps(view)) ? 'projects' : 'agents';
}

// Where the graphics of a project went, as Creator keeps it with the project, outside undo: which rundowns of
// NoaCG Studio got them, and which versions lie among the person's own graphics there. "Rundown" is the word on
// the screen for what Studio's code calls a production. Pure.

/** Names as Studio compares them. */
export const sameName = (a, b) => [a, b].map((name) => String(name).trim().replace(/\s+/g, ' ').toLowerCase()).every((name, _, [first]) => name === first);

/** Whether the first is the second one, of which no id is known. */
const isNamed = (one, { name, upright }) => !one.id && one.upright === upright && sameName(one.name, name);

/** The rundown where the graphics of one shape went last, or null. */
export const lastOf = (project, upright) => {
  const { production, page, added } = (upright ? project?.upright : project) ?? {};
  return production ? { id: added?.id ?? null, name: production, page, upright: Boolean(upright), at: added?.at, graphics: added?.graphics ?? {}, ...(added?.account && { account: added.account }) } : null;
};

/** Every rundown that got something from this project, the last one of each shape first. An older Creator kept
 *  only that last one, and an even older one only its name.
 *  @returns {{ id: string | null, name: string, page?: string, upright: boolean, at?: string, graphics: Record<string, { id: string, title: string, version: string }> }[]} */
export function rundownsOf(project) {
  const last = [false, true].map((upright) => lastOf(project, upright)).filter(Boolean);
  const kept = Object.entries(project?.rundowns ?? {}).map(([id, one]) => ({ ...one, id }));
  const named = (project?.named ?? []).map((one) => ({ ...one, id: null, graphics: {} }));
  return [
    ...last.map((one) => { const same = kept.find(({ id }) => id === one.id); return same ? { ...one, graphics: { ...same.graphics, ...one.graphics } } : one; }),
    ...kept.filter(({ id }) => !last.some((one) => one.id === id)),
    ...named.filter((one) => !last.some((other) => isNamed(other, one))),
  ];
}

/** The same for one account: what is known to belong to another one is not offered. */
export const lastFor = (project, upright, account) => {
  const last = lastOf(project, upright);
  return last?.account && account && last.account !== account ? null : last;
};

/** What to keep when graphics went to a rundown. The last one of its shape is this one then.
 *  @param {string | null} [account] whose it is, as a mark; null when Studio did not say
 *  @param {{ id?: string, name: string, url?: string }} went @param {Record<string, object>} graphics by their folders */
export function wentTo(project, upright, went, graphics, at, account = null) {
  const all = rundownsOf(project);
  const was = went.id && all.find(({ id }) => id === went.id);
  // Without an id nothing of the one before may stay beside the new name.
  const whose = account ?? (was && was.account);
  const added = went.id ? { id: went.id, at, graphics: { ...(was && was.graphics), ...graphics }, ...(whose && { account: whose }) } : null;
  const to = { production: went.name, page: went.url, added };
  return {
    ...(upright ? { upright: to } : to),
    // Without an id a rundown stays known by its name, until one of that name has its id.
    named: all.filter((one) => !one.id && !isNamed(one, { name: went.name, upright })).map(({ name, page, upright: tall }) => ({ name, page, upright: tall })),
    rundowns: { ...Object.fromEntries(all.filter(({ id }) => id).map(({ id, ...one }) => [id, one])), ...(added && { [went.id]: { name: went.name, page: went.url, upright, at, graphics: added.graphics, ...(whose && { account: whose }) } }) },
  };
}

/** The rundown that has the other shape of this project and is this one, if any: the wide and the upright
 *  graphics never share one. Its id says it, and a name counts only where the project does not know the id.
 *  @param {{ id?: string, name?: string }} one */
export function otherShape(project, upright, { id, name }) {
  const all = rundownsOf(project);
  const known = all.filter((other) => id && other.id === id);
  return (known.length ? known : all.filter((other) => !other.id && name !== undefined && sameName(other.name, name))).find((other) => other.upright !== upright) ?? null;
}

/** What the person's own graphics have of these already.
 *  @param {string | null} account whose graphics these are; null when Studio did not say, and then nothing counts
 *  @param {{ name: string, title: string, version: string }[]} graphics
 *  @returns {{ name: string, title: string, version: string, state: 'new' | 'there' | 'changed', at?: string, before?: string }[]}
 *   'there': this very version went. 'changed': another one did, under the name `before`, and stays there too */
export function inLibrary(project, account, graphics) {
  // What an older Creator kept does not say whose it was. A rundown puts its graphics there as well.
  const older = rundownsOf(project).flatMap(({ at, graphics: all }) => Object.entries(all).filter(([, { version }]) => version).map(([graphic, one]) => ({ graphic, ...one, at })));
  const library = project?.library ?? [];
  const all = account === null ? [] : [
    ...library.filter((one) => one.account === account),
    ...older.filter((one) => !library.some((other) => (one.id && other.id === one.id) || (other.graphic === one.graphic && other.version === one.version))),
  ].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
  return graphics.map((one) => {
    const those = all.filter(({ graphic }) => graphic === one.name);
    const same = those.find(({ version }) => version === one.version);
    if (same) return { ...one, state: 'there', at: same.at };
    return those.length ? { ...one, state: 'changed', before: those[0].title } : { ...one, state: 'new' };
  });
}

/** What to keep when graphics went to the library, by themselves or with a rundown. Every version stays known, because
 *  Undo can bring an older one back, but not one whose place an update took: a graphic in Studio has one version.
 *  @param {string[]} updates those of the graphics that took the place of one */
export function inLibraryNow(project, account, graphics, at, updates = []) {
  const now = Object.entries(graphics).filter(([, { version }]) => version).map(([graphic, { id, title, version }]) => ({ account, graphic, ...(id && { id }), title, version, at }));
  // One whose id is known goes only when that id comes again. After a lost answer the id of one is not known: it can be
  // the one that was updated, and counts no more then.
  const gone = (was) => now.some((one) => (was.id ? was.id === one.id : was.account === account && was.graphic === one.graphic && (was.version === one.version || updates.includes(one.graphic))));
  return { library: [...(project?.library ?? []).filter((was) => !gone(was)), ...now] };
}

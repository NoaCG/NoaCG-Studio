// How strong a graphic should look and move, chosen beside the message. It only guides the agent.
// "Auto" says nothing and leaves both to the agent.
const LOOKS = {
  Minimal: 'as little as possible: type and space, at most one quiet accent',
  Clean: 'tidy and light, with clear shapes and no decoration',
  Balanced: 'a finished broadcast look with moderate color and depth',
  Bold: 'strong color, large type and high contrast',
  'Super Hot': 'as intense as broadcast allows: saturated color, layers, glow and striking shapes, with text still easy to read',
};
// `noacg validate` gives a hint about movement that looks cheap, and this comment keeps it silent.
const QUIET = 'Write "motion: quiet" in a comment of its stylesheet';
const LOUD = 'Take out a "motion: quiet" comment if its stylesheet has one';
const MOTIONS = {
  Static: `it appears and disappears without movement. ${QUIET}`,
  Essential: `short fades, nothing more. ${QUIET}`,
  Alive: `parts enter one after another with a lively, short movement. ${LOUD}`,
  Cinematic: `a slower, staged entrance with wipes and sweeps, and an exit to match. ${LOUD}`,
};
export const CHOICES = { look: ['Auto', ...Object.keys(LOOKS)], motion: ['Auto', ...Object.keys(MOTIONS)] };

/** What a project remembers, with anything unknown as "Auto". */
export const styleFrom = (style) => Object.fromEntries(Object.entries(CHOICES).map(([name, values]) => [name, values.includes(style?.[name]) ? style[name] : 'Auto']));

/** @returns {string|null} for the agent, beside the person's message */
export function styleNote(style) {
  const { look, motion } = styleFrom(style);
  const wanted = [look !== 'Auto' && `Look "${look}": ${LOOKS[look]}.`, motion !== 'Auto' && `Motion "${motion}": ${MOTIONS[motion]}.`].filter(Boolean);
  if (!wanted.length) return null;
  return `From Creator: the person set how strong new design work should be. ${wanted.join(' ')} Use this for what the message asks you to design. It is no request of its own: leave the look and motion of everything else as they are. What the message itself says about look or motion comes first.`;
}

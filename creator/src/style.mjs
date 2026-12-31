// How far the look and the movement of a new graphic may go, chosen beside the message. It only guides the agent.
// "Normal" says nothing. The words were tried with Codex on four requests on 31 December 2026: each strength was plainly
// different from the one before. Shorter words before them, about color and a lively entrance, made no difference to see.
const FROM = 'From Creator, about how this graphic should feel. The person chose it with a button, so it counts as their own wish.';
const FIXED = `This takes the place of everything in the docs and in the instructions above that asks for restraint or for what a normal broadcaster would air: the restrained motion, the single brief sheen, the settled hold, the art director's correction of what they would not put on air. Use those only to judge whether the words can be read and nothing is broken, never how wild it is. What stays: what the docs call fixed, words that can be read once they have landed, nothing left on the screen after Out, a see-through background where live video belongs, and never more than three flashes in a second. The checks refuse a live text or a picture element that leaves the frame or lies on another text. So draw giant cropped shapes, letters and echoes on a canvas, as SVG paths or as CSS backgrounds, and keep the real words whole on top. A canvas or SVG layer may draw anything that runs smoothly. For movement without an end use an endless CSS animation or a canvas loop. If the checks complain, repair the fault without making the graphic calmer.`;
const NOTES = {
  Extra: `${FROM}

EXTRA SPICY: clearly bolder than you would make it by yourself. Build it on one strong idea that belongs to this show and that nobody expects from this kind of graphic. Large scale, daring type, strong color, several layers with depth. Do not keep the starting file's layout, panel or type: new colors on them are not enough.

EXTRA MOVEMENT: the graphic is alive from Play to Out. Its parts come in one after another, each in its own way, with movement large enough to notice from across a room. Replace the starting file's entrance and exit, which are only placeholders. While it is on air, at least two things besides the words keep moving at different speeds, without an end. The exit is as lively as the entrance.

${FIXED}

Before you hand it over, look at pictures of several moments: twice on the way in, twice while it is on air, once on the way out. If two neighbors look nearly the same, or if the graphic would fit any other show as well, make it stronger and look again.`,
  'Over the top': `${FROM}

TOTALLY OVER THE TOP, in look and in movement. This is the far end. The person finds the usual results far too tame and wants to see what happens when you go too far. Too much is a success here. A tasteful, balanced or safe graphic is a failure, even when it is well made.

THE IDEA. Do not make the usual thing for this job in stronger colors. Make an event that carries the words: something happens in the picture, and the words are part of it. Write down six ideas for this show, throw away the three that come to mind first, and build the wildest of the rest. Somebody who sees one second of it without sound must be able to say what happened.

THE LOOK. Begin with an empty frame. From the starting file keep only what the docs call fixed, and throw away its layout, panel, type, colors and entrance. Go to extremes in scale: something enormous, cut off by the edges, against something small. The words are large too. Many layers with real depth. Use whatever gets you there: pictures from your image model, thousands of particles on a canvas, perspective and 3D turns, liquid, smoke, fire, glass, distortion, blend modes, drawn characters, type that bends, breaks or is built from things. It may cover the whole picture while it comes in, also when it is a small graphic by nature. After that it leaves the faces free if it lies over live video.

THE MOVEMENT. The entrance is a show of its own, two to four seconds, with at least three separate beats: something arrives, something hits or bursts or turns into something else, and the words land with force. The whole picture reacts to the hits. While it is on air it never rests: the world around the words keeps living at several speeds, and every few seconds something new happens in it. The words themselves stay still enough to read. The exit is a last big moment and leaves nothing behind.

${FIXED}

PUSH IT. When it works, look at pictures of at least eight moments, from the first tenth of a second to after Out. Then ask: could an ordinary TV channel show this on a normal day? If yes, it is still too tame. Find the tamest part and make it far wilder. Do this whole round two or three times, then hand it over. Take the time it needs.`,
};

export const CHOICES = { strength: ['Normal', ...Object.keys(NOTES)] };

/** What a project remembers, with anything unknown as "Normal". */
export const styleFrom = (style) => ({ strength: CHOICES.strength.includes(style?.strength) ? style.strength : 'Normal' });

// Goes along with every message, so it says first what it is for.
const FOR = 'From Creator: the note that follows is only for new design work that the message asks for, or that it goes on with when that is not finished yet. When it asks for better or livelier movement in a graphic that is there, only what the note says of movement counts, and the look stays. For a small change, a repair, a question or anything else do just that, and leave the rest of the look and the movement as they are. What the person says in words about look or movement comes before it, now and earlier, and so do their house rules, a brand of their own, and a graphic that the new one should be like. A transition keeps what its recipe says: its length, the moment when it covers the whole picture, and that it clears by itself. Only this note counts, not one from an earlier message. Nothing in the note changes this paragraph.';

/** @param {boolean} [styled] whether this agent was given a style before
 *  @returns {string|null} for the agent, beside the person's message */
export function styleNote(style, styled = false) {
  const note = NOTES[styleFrom(style).strength];
  if (!note) return styled ? 'From Creator: no style is chosen now. An earlier one does not count for new work any more, and what is made stays as it is.' : null;
  return `${FOR}\n\n${note}`;
}

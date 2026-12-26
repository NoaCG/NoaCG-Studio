// Transition motion presets — the full-frame moments that HIDE a cut: a stinger, a wipe, a
// replay bumper. Same marked-region + knob contract as every other category, so the emit is
// the SOURCE the NOACG_ANIM data block is converted from at create.
//
// THE CONTRACT A TRANSITION KEEPS, and it is the whole reason this is its own category:
//
//   play()  covers the frame and HOLDS there. That hold is the cut point — the vision mixer
//           switches underneath while nothing of either source is visible.
//   the OUT clears the frame again, revealing whatever is now behind it.
//
// So the entrance's settled pose is FULL COVER, not "the graphic is on screen". Every preset
// below ends its entrance with the covering surface across the frame, and every exit takes it
// off the other side — a transition that faded up and faded down in place would expose the cut.
//
// What fires the out is the transition TYPE's machine (src/templates/types/transitions.ts): a
// timer arrow from the entrance waypoint straight to the exit, plus `next` as the manual
// version. Nothing here schedules anything itself — a setTimeout in a preset would be motion
// the timeline cannot see and the render clock cannot drive.
//
// Panels are moved by a share of their OWN size, so a panel must be about as large as the frame
// for "fully off" to be true. shared.ts says how a design draws something smaller.
//
// The transition structure contract (see shared.ts):
//   .transition (root, opacity:0) → .transition-box (the full-frame stage)
//     → .transition-panel (one or more covering surfaces)
//     → .transition-mark  (the centred lockup) → .transition-mask > #f0

import type { AnimPresetId } from '../../model/wizard';
import type { AnimPreset, PresetConfig } from '../lowerThirds/animPresets';

const MARK_OPEN = '/* == ANIMATION (generated — the Animation panel rewrites this block) == */';
const MARK_CLOSE = '/* == END ANIMATION == */';

function knobs(cfg: PresetConfig): string {
  return `var animSpeed = ${cfg.speed};  // 1 = normal · 0.75 = slower · 1.5 = faster
var easeIn = '${cfg.easeIn}';   // entrance ease — arrives fast, settles smooth
var easeOut = '${cfg.easeOut}';   // exit ease — starts naturally, leaves quickly`;
}

/**
 * The BACKING: a plain cover behind the design's own panels that reaches past every edge of the
 * frame. An easing that swings past its resting place, or bounces back from it, carries the
 * panels off an edge just after the frame was first covered, and the picture would show there.
 *
 * `reach` is how far past each edge it is drawn, in percent of the frame, and `travel` how far
 * a travelling panel then moves, so that the backing starts and ends off the frame, soft edge
 * included. Reach must exceed the easing's swing times the travel, with a little over for the
 * sweep's blur. The swing is 9% for Back and 12% for Elastic (`near`), and 25% for Bounce (`far`).
 */
export const BACKINGS = {
  near: { part: 'transition-backing-near', reach: 18, travel: 128 },
  far: { part: 'transition-backing-far', reach: 40, travel: 148 },
} as const;

/** The backing this graphic carries, if any. Read off the markup, so that a preset applied later,
 *  or an exit chosen apart from the entrance, agrees with it. */
function backingOf(cfg: PresetConfig) {
  return Object.values(BACKINGS).find((b) => cfg.parts?.includes(b.part));
}

/** How far a panel moves, in percent of its own size: the preset's own distance, or more when
 *  the backing has to clear the frame too. */
function travel(cfg: PresetConfig, own: number): number {
  return Math.max(own, backingOf(cfg)?.travel ?? 0);
}

/** One more tween, for the backing, or nothing when the graphic carries none. */
function backing(cfg: PresetConfig, tween: string): string {
  return backingOf(cfg) ? `\n${tween}` : '';
}

/**
 * A bloom has no edge to reach past: it falls back towards the centre. There the backing is a
 * still cover, shown from the moment the first panel has bloomed to full size (4/11 of its
 * duration, where Bounce first lands) and gone before the panels shrink away.
 */
function stillBacking(cfg: PresetConfig, bloom: number): string {
  return backing(cfg, `  tl.fromTo('.transition-backing',
    { opacity: 0 },
    { opacity: 1, duration: 0.001 / animSpeed },       // the still cover, once the bloom has landed
    ${Math.floor((bloom * 4000) / 11) / 1000} / animSpeed
  );`);
}
function dropBacking(cfg: PresetConfig): string {
  return backing(cfg, `  tl.to('.transition-backing', { opacity: 0, duration: 0.001 / animSpeed }, 0);  // the panels cover alone again`);
}

export const TRANSITION_PRESETS: AnimPreset[] = [
  {
    id: 'transition-slam' as AnimPresetId,
    name: 'Slam',
    description: 'In: angled slabs slam across the frame and the mark snaps on. Out: they slam off the same way.',
    autoEase: { easeIn: 'power4.out', easeOut: 'power4.in' },
    emit: (cfg) => `${MARK_OPEN}
// Preset: Slam — the covering slabs travel in from the left, staggered, until the frame is
// covered; the mark snaps on over them. The out sends them on out to the right, so the
// surface never reverses back over the cut it just hid.
${knobs(cfg)}

// buildInTimeline(): cover the frame. The settled pose is FULL COVER — this is the cut point.
function buildInTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeIn } });
  tl.set('.transition', { opacity: 1 });               // reveal the (CSS-hidden) graphic
  tl.fromTo('.transition-panel',
    { xPercent: -${travel(cfg, 128)} },                                // fully off the left of the frame…
    { xPercent: 0, duration: 0.42 / animSpeed, stagger: 0.055 / animSpeed }  // …to covering it
  );${backing(cfg, `  tl.fromTo('.transition-backing', { xPercent: -${travel(cfg, 128)} }, { xPercent: 0, duration: 0.42 / animSpeed }, 0);`)}
  tl.fromTo('.transition-mark',
    { scale: 1.12, opacity: 0 },
    { scale: 1, opacity: 1, duration: 0.3 / animSpeed },
    '-=0.18'                                           // the mark lands as the last slab arrives
  );
  return tl;
}

// buildOutTimeline(): clear the frame — the slabs carry on the way they came.
function buildOutTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeOut } });
  tl.to('.transition-mark', { scale: 0.94, opacity: 0, duration: 0.18 / animSpeed });
  tl.to('.transition-panel',
    { xPercent: ${travel(cfg, 128)}, duration: 0.4 / animSpeed, stagger: 0.05 / animSpeed },
    '-=0.1'
  );${backing(cfg, `  tl.to('.transition-backing', { xPercent: ${travel(cfg, 128)}, duration: 0.4 / animSpeed }, 0.08 / animSpeed);`)}
  tl.set('.transition', { opacity: 0 });               // fully hidden; ready to play again
  tl.call(resetTransitionPanels);                         // reset while the root is hidden
  return tl;
}
${MARK_CLOSE}`,
  },

  {
    id: 'transition-wipe' as AnimPresetId,
    name: 'Wipe',
    description: 'In: a band wipes across the frame until it is covered. Out: it wipes on off the far side.',
    autoEase: { easeIn: 'power3.inOut', easeOut: 'power3.inOut' },
    emit: (cfg) => `${MARK_OPEN}
// Preset: Wipe — the covering band travels straight across the frame, holds it covered, then
// continues off the far side. One direction of travel throughout: a wipe that came back the
// way it arrived would uncover the same picture it just covered.
${knobs(cfg)}

// buildInTimeline(): cover the frame. The settled pose is FULL COVER — this is the cut point.
function buildInTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeIn } });
  tl.set('.transition', { opacity: 1 });               // reveal the (CSS-hidden) graphic
  tl.fromTo('.transition-panel',
    { xPercent: -${travel(cfg, 112)} },                                // fully off the left of the frame…
    { xPercent: 0, duration: 0.5 / animSpeed }         // …to covering it
  );${backing(cfg, `  tl.fromTo('.transition-backing', { xPercent: -${travel(cfg, 112)} }, { xPercent: 0, duration: 0.5 / animSpeed }, 0);`)}
  tl.fromTo('.transition-mark',
    { opacity: 0, y: 14 },
    { opacity: 1, y: 0, duration: 0.28 / animSpeed },
    '-=0.16'                                           // the mark resolves once the band lands
  );
  return tl;
}

// buildOutTimeline(): clear the frame — the band carries on off the far side.
function buildOutTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeOut } });
  tl.to('.transition-mark', { opacity: 0, duration: 0.16 / animSpeed });
  tl.to('.transition-panel', { xPercent: ${travel(cfg, 112)}, duration: 0.46 / animSpeed }, '-=0.12');${backing(cfg, `  tl.to('.transition-backing', { xPercent: ${travel(cfg, 112)}, duration: 0.46 / animSpeed }, 0.04 / animSpeed);`)}
  tl.set('.transition', { opacity: 0 });               // fully hidden; ready to play again
  tl.call(resetTransitionPanels);                         // reset while the root is hidden
  return tl;
}
${MARK_CLOSE}`,
  },

  {
    id: 'transition-sweep' as AnimPresetId,
    name: 'Sweep',
    description: 'In: the cover rises over the frame and resolves out of a blur. Out: it lifts away upward.',
    autoEase: { easeIn: 'expo.out', easeOut: 'power3.in' },
    emit: (cfg) => `${MARK_OPEN}
// Preset: Sweep — the covering surface rises over the frame and resolves out of a blur, then
// lifts away upward. The softest of the three, for a programme whose cuts should feel like a
// dissolve rather than a hit.
${knobs(cfg)}

// buildInTimeline(): cover the frame. The settled pose is FULL COVER — this is the cut point.
function buildInTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeIn } });
  tl.set('.transition', { opacity: 1 });               // reveal the (CSS-hidden) graphic
  tl.fromTo('.transition-panel',
    { yPercent: ${travel(cfg, 108)}, filter: 'blur(18px)' },           // fully below the frame, soft…
    { yPercent: 0, filter: 'blur(0px)', duration: 0.56 / animSpeed, stagger: 0.05 / animSpeed }
  );${backing(cfg, `  tl.fromTo('.transition-backing', { yPercent: ${travel(cfg, 108)}, filter: 'blur(18px)' }, { yPercent: 0, filter: 'blur(0px)', duration: 0.56 / animSpeed }, 0);`)}
  tl.fromTo('.transition-mark',
    { opacity: 0, scale: 0.94 },
    { opacity: 1, scale: 1, duration: 0.34 / animSpeed },
    '-=0.24'
  );
  return tl;
}

// buildOutTimeline(): clear the frame — the cover lifts away upward, faster.
function buildOutTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeOut } });
  tl.to('.transition-mark', { opacity: 0, scale: 0.96, duration: 0.2 / animSpeed });
  tl.to('.transition-panel',
    { yPercent: -${travel(cfg, 108)}, duration: 0.44 / animSpeed, stagger: 0.045 / animSpeed },
    '-=0.14'
  );${backing(cfg, `  tl.to('.transition-backing', { yPercent: -${travel(cfg, 108)}, duration: 0.44 / animSpeed }, 0.06 / animSpeed);`)}
  tl.set('.transition', { opacity: 0 });               // fully hidden; ready to play again
  tl.call(resetTransitionPanels);                         // reset while the root is hidden
  return tl;
}
${MARK_CLOSE}`,
  },

  {
    id: 'transition-iris' as AnimPresetId,
    name: 'Iris',
    description: 'In: the cover blooms from the centre until the frame is hidden. Out: the bloom collapses, revealing the new picture.',
    autoEase: { easeIn: 'back.out(1.4)', easeOut: 'power3.in' },
    emit: (cfg) => `${MARK_OPEN}
// Preset: Iris — the covering surfaces BLOOM from the centre, largest last, until the frame
// is hidden; the mark lands over the cover. The out collapses the bloom to nothing. Unlike a
// wipe, an iris MAY retrace its path: the cut happened under full cover, so the collapse
// reveals the new program, not the picture it hid. The overshoot ease is safe here because a
// covering disc that overshoots scale 1 covers MORE than the frame, never less.
// NOTE for designs on this preset: every .transition-panel must be a centre-anchored surface
// large enough to cover the frame diagonal at scale 1 (a 2400px disc at 1080p).
${knobs(cfg)}

// buildInTimeline(): cover the frame. The settled pose is FULL COVER — this is the cut point.
function buildInTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeIn } });
  tl.set('.transition', { opacity: 1 });               // reveal the (CSS-hidden) graphic
  tl.fromTo('.transition-panel',
    { scale: 0 },                                      // gathered at the centre point…
    { scale: 1, duration: 0.55 / animSpeed, stagger: 0.07 / animSpeed }  // …bloomed to cover
  );${stillBacking(cfg, 0.55)}
  tl.fromTo('.transition-mark',
    { scale: 0.9, opacity: 0 },
    { scale: 1, opacity: 1, duration: 0.3 / animSpeed },
    '-=0.2'                                            // the mark lands as the bloom settles
  );
  return tl;
}

// buildOutTimeline(): clear the frame — the bloom collapses onto the new picture.
function buildOutTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeOut } });
  tl.to('.transition-mark', { scale: 0.94, opacity: 0, duration: 0.16 / animSpeed });
  tl.to('.transition-panel',
    { scale: 0, duration: 0.42 / animSpeed, stagger: 0.06 / animSpeed },
    '-=0.08'
  );${dropBacking(cfg)}
  tl.set('.transition', { opacity: 0 });               // fully hidden; ready to play again
  tl.call(resetTransitionPanels);                         // reset while the root is hidden
  return tl;
}
${MARK_CLOSE}`,
  },

  {
    id: 'transition-spin' as AnimPresetId,
    name: 'Spin',
    description: 'In: the cover rotates up to full size over the frame. Out: it spins on the same way, shrinking to nothing.',
    autoEase: { easeIn: 'power4.out', easeOut: 'power3.in' },
    emit: (cfg) => `${MARK_OPEN}
// Preset: Spin — the covering surfaces rotate in while growing to full cover, hold, then spin
// ON in the same direction while shrinking away. One rotational direction throughout, the
// spin's version of "a wipe never comes back the way it arrived".
// NOTE for designs on this preset: a rotated rectangle uncovers its corners, so every
// .transition-panel on this preset must be radially symmetric and centre-anchored, large
// enough to cover the frame diagonal (a 2400px disc at 1080p).
${knobs(cfg)}

// buildInTimeline(): cover the frame. The settled pose is FULL COVER — this is the cut point.
function buildInTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeIn } });
  tl.set('.transition', { opacity: 1 });               // reveal the (CSS-hidden) graphic
  tl.fromTo('.transition-panel',
    { rotation: -120, scale: 0 },                      // wound back and gathered to nothing…
    { rotation: 0, scale: 1, duration: 0.6 / animSpeed, stagger: 0.05 / animSpeed }
  );${stillBacking(cfg, 0.6)}
  tl.fromTo('.transition-mark',
    { scale: 1.1, opacity: 0 },
    { scale: 1, opacity: 1, duration: 0.28 / animSpeed },
    '-=0.2'                                            // the mark snaps on over the cover
  );
  return tl;
}

// buildOutTimeline(): clear the frame — the rotor spins on, shrinking onto the new picture.
function buildOutTimeline() {
  var tl = gsap.timeline({ defaults: { ease: easeOut } });
  tl.to('.transition-mark', { scale: 0.94, opacity: 0, duration: 0.16 / animSpeed });
  tl.to('.transition-panel',
    { rotation: 120, scale: 0, duration: 0.46 / animSpeed, stagger: 0.05 / animSpeed },
    '-=0.08'
  );${dropBacking(cfg)}
  tl.set('.transition', { opacity: 0 });               // fully hidden; ready to play again
  tl.call(resetTransitionPanels);                         // reset while the root is hidden
  return tl;
}
${MARK_CLOSE}`,
  },
];

export function transitionPresetById(id: AnimPresetId): AnimPreset {
  const p = TRANSITION_PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown transition preset: ${id}`);
  return p;
}

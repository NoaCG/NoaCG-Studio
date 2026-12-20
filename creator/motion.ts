import { ANIM_DECLARATION, isAnimData, losslessAnimData, parseAnimData, type AnimData } from '../src/blocks/animData';
import { deriveMachine, spxSteps, validateMachine } from '../src/blocks/animMachine';
import { artworkRange } from '../src/blocks/artworkEdits';
import { setTransitionStyle } from '../src/blocks/machineEdit';
import { applyMotionPreset } from '../src/blocks/motionPresets';
import type { SpxTemplate } from '../src/model/types';
import { writeOutData } from '../src/templates/shared/animRuntime';

export type MotionMode = 'Static' | 'Essential' | 'Alive' | 'Cinematic';

const glint = '.noacg-creator-glint';
const rail = '<span class="noacg-creator-rail" aria-hidden="true"><span class="noacg-creator-glint"></span></span>';
// The Studio runtime can clear every inline style on entry and replay.
const railCss = '\n.noacg-creator-rail{position:absolute;bottom:0;left:0;width:100%;height:3px;overflow:hidden;pointer-events:none}\n.noacg-creator-glint{display:block;width:34%;height:100%;background:linear-gradient(90deg,transparent,var(--accent,#fff),#fff,transparent)}\n';
const still = '\n/* Creator: reduce timer decoration */\n.game-timer .game-timer-badge,.game-timer .game-timer-dot{animation:none!important}\n';

function ambient(data: AnimData, css: string) {
  return Object.values(data.steps[0].loops ?? {}).some(tracks => Object.values(tracks).some(track => track.repeat === -1))
    || /animation(?:-iteration-count)?\s*:[^;}]*\binfinite\b/i.test(css);
}

/** A thin light pass under the artwork. Use Studio's ranged cue loop so Next
 * and Out can interrupt it, and leave the authored entrance duration alone. */
function addLight(html: string, data: AnimData) {
  const entry = data.steps[0];
  const duration = entry.duration;
  if (!duration || data.root === '.ticker') return html;
  const root = new DOMParser().parseFromString(html, 'text/html').querySelector(data.root);
  if (!root || root.tagName !== 'DIV') return html;
  const { close } = artworkRange(html, root);
  entry.layers[glint] = {
    xPercent: [{ time: 0, value: -105 }, { time: duration, value: 305, ease: 'sine.inOut' }],
  };
  (entry.loops ??= {})[glint] = { xPercent: { repeat: -1, range: [0, duration], repeatDelay: 5, phase: 3 } };
  // A cut to another cue retires the loop at the current value. Hide that
  // value immediately on Next or Out, even halfway through a sweep.
  for (const step of data.steps.slice(1)) {
    step.layers[glint] = { opacity: [{ time: 0, value: 0 }] };
  }
  return html.slice(0, close) + rail + html.slice(close);
}

function lifecycle(data: AnimData, style: string | null) {
  const group = deriveMachine(data).groups[0];
  for (const [i, edge] of group.transitions.entries()) {
    if (edge.trigger !== 'lifecycle' || (edge.style ?? null) === style) continue;
    const updated = setTransitionStyle(data, group.id, i, style);
    if (!updated) throw Error('This graphic cannot change its In and Out safely.');
    data = updated;
  }
  return data;
}

export function setMotion(template: SpxTemplate, mode: MotionMode): SpxTemplate {
  // Older Studio templates implicitly add play/stop when read. Verify the
  // normalized block, so a newer or unsupported field cannot silently vanish.
  const source = parseAnimData(template.js);
  let data = source && losslessAnimData(ANIM_DECLARATION + ' = ' + JSON.stringify(source) + ';');
  if (!data || data.steps.length < 2) {
    throw Error('This animation needs its original Studio timeline.');
  }
  let { html, css } = template;
  if (html.includes(rail)) {
    html = html.replace(rail, '');
    css = css.replace(railCss, '');
    for (const step of data.steps) {
      delete step.layers[glint];
      if (step.loops) {
        delete step.loops[glint];
        if (!Object.keys(step.loops).length) delete step.loops;
      }
    }
  }
  if (html.includes('noacg-creator-glint') || data.steps.some(s => s.layers[glint])) {
    throw Error('A custom highlight already uses this animation layer.');
  }
  css = css.replace(still, '');
  if (mode === 'Static' || mode === 'Essential') {
    // Style the two arrows. Native calls, clock progress, Next, branches and
    // the designer's entry choreography all survive switching back to Alive.
    data = lifecycle(data, mode === 'Static' ? 'cut' : 'fade');
    if (css.includes('game-timer-float')) css += still;
  } else if (mode === 'Alive' || mode === 'Cinematic') {
    data = lifecycle(data, null);
    if (mode === 'Cinematic') {
      const updated = applyMotionPreset({ ...template, html, css }, data, { in: 'wipe-right', out: 'wipe-left' });
      if (!updated) throw Error('No editable artwork for this motion preset.');
      data = updated;
    }
    if (!ambient(data, css)) html = addLight(html, data);
    if (html.includes(rail)) css += railCss;
  } else {
    throw Error('Unsupported motion mode.');
  }
  if (!isAnimData(data) || validateMachine(data).errors.length) throw Error('Studio rejected this animation.');
  const js = writeOutData(template.js, data);
  if (!js) throw Error('This graphic has a custom runtime. Keep its original motion.');
  return { ...template, html, css, js };
}

export function describeMotion(template: SpxTemplate): string {
  const data = parseAnimData(template.js);
  if (!data || data.steps.length < 2) return 'Custom motion';
  const events = deriveMachine(data).groups[0].transitions;
  const style = (event: string) => events.find(t => t.trigger === 'lifecycle' && t.event === event)?.style;
  const phases = [style('play') === 'cut' ? 'Cut in' : 'In'];
  if (!style('play') && ambient(data, template.css)) phases.push('Loop');
  const next = spxSteps(data) - 1;
  if (next > 0) phases.push(next === 1 ? 'Next' : 'Next ×' + next);
  phases.push(style('stop') === 'cut' ? 'Cut out' : 'Out');
  return phases.join(' · ');
}

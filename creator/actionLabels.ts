import { ANIM_DECLARATION, losslessAnimData, parseAnimData, spliceAnimData } from '../src/blocks/animData';
import { eventButtons } from '../src/control/controlModel';
import type { SpxTemplate } from '../src/model/types';

/** Show the same fallback names as Studio before a cue is on air. Only named
 * graphic events have declarations. Next, Take and steppers are transport/UI. */
export function actionLabels(template: SpxTemplate): Record<string, string> {
  const declared = new Set(parseAnimData(template.js)?.machine?.controls?.map((c) => c.event));
  return Object.fromEntries(
    eventButtons(template.js)
      .filter((button) => declared.has(button.event))
      .map((button) => [button.event, button.label]),
  );
}

/** A pack carries the template's default labels, not a production's ARRANGE
 * profile. Editing presentation here leaves the event ID, action and existing
 * Studio profile overrides alone. Unedited dynamic labels still follow air. */
export function relabelActions(template: SpxTemplate, labels: Record<string, string>): SpxTemplate {
  if (!labels || typeof labels !== 'object' || Array.isArray(labels)) {
    throw Error('Provide button labels by event name.');
  }
  const available = actionLabels(template);
  const changes = new Map<string, string>();
  for (const [event, value] of Object.entries(labels)) {
    if (!Object.prototype.hasOwnProperty.call(available, event))
      throw Error('Unknown button “' + event + '” on ' + template.name + '.');
    // Static plain text. Studio's composer also splices the script using a
    // replacement string, where dollar replacement tokens are significant.
    if (
      typeof value !== 'string' ||
      /\$[$&'`]/u.test(value) ||
      /[<>{}\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(value)
    ) {
      throw Error('Use plain, single-line button labels.');
    }
    const label = value.trim().replace(/\s+/gu, ' ');
    if (!/[^\s\p{Cf}]/u.test(label) || label.length > 60)
      throw Error('Use a button label between 1 and 60 characters.');
    if (label !== available[event]) changes.set(event, label);
  }
  if (!changes.size) return template;
  // Unlike a motion edit, labels never require an interpreter upgrade. Refuse
  // a non-roundtrippable definition rather than losing custom metadata.
  // parseAnimData fills in implied lifecycle transitions on older templates.
  // Check that normalized graph, as Creator's motion editor does.
  const source = parseAnimData(template.js);
  const data = source && losslessAnimData(ANIM_DECLARATION + ' = ' + JSON.stringify(source) + ';');
  if (!data?.machine?.controls) throw Error('Studio cannot safely rename buttons on ' + template.name + '.');
  for (const control of data.machine.controls) {
    const label = changes.get(control.event);
    if (!label) continue;
    const deltas = Object.values(control.adjust ?? {});
    if (deltas.length === 1) {
      const explicit = label.replace(/[−–—]/g, '-').match(/(?:^|\s)[+-]\d+(?:[.,]\d+)?/g) ?? [];
      if (explicit.some((n) => Number(n.replace(',', '.')) !== deltas[0])) {
        throw Error('Renaming “' + available[control.event] + '” cannot change its score adjustment.');
      }
    }
    control.label = label;
  }
  const js = spliceAnimData(template.js, data);
  if (!js) throw Error('Could not write these labels to the graphic.');
  return { ...template, js };
}

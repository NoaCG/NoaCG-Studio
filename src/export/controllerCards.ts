// THE LIVE CARDS OF THE EXPORTED CONTROLLER (#4685): what each pinned graphic's card is made of, worked out
// once at export with the production page's own layout (../control/liveCard.ts), so the page never works out a
// team. ../control/controllerCardsPageJs.ts draws them. Plain data in, plain data out
// (scripts/controller-cards.test.mjs).

import type { PinnedItem } from '../model/profile';
import type { ShowCue } from '../model/shows';
import type { ArrangedControl, ArrangedControls, ControlButton } from '../control/controlModel';
import type { FieldDescriptor } from '../model/fieldModel';
import { cardShape, liveCardLayout, type BakedControl, type BakedNumber, type BakedSection, type CardNumber, type CardSection, type ControllerCard } from '../control/liveCard.ts';
import { liveNumberFields } from '../control/liveControls.ts';
import { playedCues } from '../control/pinChips.ts';

const control = (c: ArrangedControl, words: string, raises?: boolean): BakedControl => ({
  event: c.button.event,
  label: c.label,
  words,
  ...(c.named ? { named: true as const } : {}),
  ...(raises ? { raises: true as const } : {}),
  ...(c.options ? { options: c.options } : {}),
});

/**
 * A pinned graphic's card, or null where it has nothing to press. `cues` are ALL the graphic's cues in the
 * production and `airs` those this page can air: which cue a Play is of is decided before any is dropped, so a
 * pinned cue the page cannot air never turns into a Play of another.
 */
export function controllerCard(
  g: { name: string; buttons: readonly ControlButton[]; fields: readonly FieldDescriptor[]; arranged: ArrangedControls },
  cues: readonly ShowCue[],
  airs: ReadonlySet<string>,
  pins: readonly PinnedItem[],
): ControllerCard | null {
  const { arranged } = g;
  const figures = liveNumberFields(g.fields, g.buttons);
  if (g.buttons.length === 0 && figures.length === 0) return null;
  const layout = liveCardLayout(arranged, figures, g.fields);
  const alone = arranged.sections.length === 1;
  const section = (s: CardSection): BakedSection => ({
    section: s.section,
    caption: s.caption,
    ...(alone && s.section === 'Actions' ? {} : { heading: s.section }),
    controls: s.controls.map((c) => control(c.control, c.words, c.raises)),
  });
  const number = (n: CardNumber): BakedNumber => ({ key: n.field.key, words: n.words });
  const played = playedCues(cues, pins);
  const plays = played.filter((c) => airs.has(c.id)).map((c) => ({ cue: c.id, name: cues.length > 1 ? c.label || g.name : null }));
  const namesCue = cues.some((c) => (c.label || g.name) !== g.name);
  return {
    graphic: g.name,
    ...cardShape(layout, { namedPlays: plays.some((p) => p.name), namedCue: namesCue }),
    lifted: layout.lifted.map((c) => control(c, c.label)),
    sections: layout.sections.map(section),
    teams: layout.teams.map((t) => ({ nameField: t.nameField, title: t.title, numbers: t.numbers.map(number), sections: t.sections.map(section) })),
    numbers: layout.numbers.map(number),
    more: layout.more.map((c) => control(c, c.label)),
    plays,
    ...(played.length > 0 && plays.length === 0 ? { noPlay: true as const } : {}),
    meant: played.length === 1 && plays.length === 1 ? plays[0].cue : null,
    namesCue,
  };
}

import { removalCues, removalQuestion, type RemovalAsk } from '../../control/removalAir';
import type { PlayoutItem, Show, ShowCue } from '../../model/shows';

/**
 * THE QUESTION BEFORE A DELETE THAT TAKES SOMETHING OFF AIR (#4924), in the page's status slot: always in
 * view, and never over Take, Out or All out. It is no dialog and takes no focus, because SPACE is Take.
 */
export default function RemovalQuestion({ ask, cues, graphicByPoolId, items, onYes, onNo }: {
  ask: RemovalAsk;
  cues: readonly ShowCue[];
  graphicByPoolId: ReadonlyMap<string, Show['graphics'][number]>;
  items: readonly PlayoutItem[];
  onYes: () => void;
  onNo: () => void;
}) {
  const leaving = new Set(removalCues(ask, cues).map((c) => c.id));
  // The uploads that go too: a picture graphic's own, once none of its cues stays.
  const pictures = [...graphicByPoolId.values()]
    .filter((g) => g.type === 'picture' && cues.some((c) => c.sourceId === g.id && leaving.has(c.id)) && cues.every((c) => c.sourceId !== g.id || leaving.has(c.id)))
    .reduce((n, g) => n + g.template.assets.length, 0);
  const graphic = ask.sourceId === undefined ? undefined : graphicByPoolId.get(ask.sourceId)?.name ?? items.find((i) => i.id === ask.sourceId)?.name;
  const text = removalQuestion(ask, { graphic, pictures });
  return (
    <div className="pd-removal-ask" role="alert" data-testid="removal-ask">
      <span title={text}>{text}</span>
      {/* A double click on one question is no answer to the next, which can stand in the same place. */}
      <button className="destructive" onClick={(e) => { if (e.detail < 2) onYes(); }} data-testid="removal-yes">{ask.missed ? 'Remove anyway' : 'Remove'}</button>
      <button onClick={onNo} data-testid="removal-no">Keep</button>
    </div>
  );
}

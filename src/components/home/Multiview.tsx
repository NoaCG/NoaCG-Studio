import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ControlSendItem, OutputPayload } from '../../control/hostedControl';
import { cardWords, deliverItems, instanceWords, onWords, seenWords, type MultiviewCard } from '../../control/multiview';
import { obsWords } from '../../control/obsSceneRows';
import { scopePayload } from '../../output/sceneScope';
import type { Resolution } from '../../model/types';
import PayloadStage, { type PayloadStageHandle } from './PayloadStage';

/**
 * THE GRAPHICS MULTIVIEW (docs/work-specs/obs-scene-operations/spec.md AC-5, AC-6): one card per
 * OBS scene, and a Program card for what no scene owns, each a monitor stage (PayloadStage, the
 * output's own renderer) over the payload scoped to the graphics the card draws, drawn settled and
 * silent as a scene link draws. It is not a scene link: it joins no Presence and plays no sound.
 *
 * The host feeds it every command that reaches its picture of air, as it feeds PROGRAM: `apply`
 * hands each command to the cards that draw its graphic. A card that scrolls out of view holds no
 * frames; when it comes back its stage is new, and `onCardReady` asks the host to rebuild it from the
 * current state (settled, so with no entrance). The cards keep their rundown order: nothing moves on
 * a cut, so a card is never remounted by one.
 */
export interface MultiviewHandle {
  /** Commands as the output applies them, to every card drawing their graphic. Answers the graphics
   *  whose commands reached no card's stage (every card drawing them out of view). */
  apply(items: ControlSendItem[]): string[];
  /** Commands for one card only: its own rebuild. */
  applyTo(cardId: string, items: ControlSendItem[]): void;
}

type StateCb = (graphic: string, state: { groups?: Record<string, string> } | null, overflow: string[]) => void;

/** One card: its header, its picture while it is in view, and what the picture does not show. */
function Card({
  card,
  payload,
  stage,
  faceAsset,
  stageRef,
  onState,
  onWaits,
  onReady,
  onSelect,
  onCopy,
  extra,
}: {
  card: MultiviewCard;
  payload: OutputPayload | null;
  stage: Resolution;
  faceAsset?: (src: string) => string | null;
  stageRef: (handle: PayloadStageHandle | null) => void;
  onState?: StateCb;
  onWaits?: (graphic: string, waits: boolean) => void;
  onReady: () => void;
  onSelect?: () => void;
  onCopy?: () => void;
  extra?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setInView(entries.some((e) => e.isIntersecting)));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // The card's own payload: the scope's graphics only, the same object until the payload or the
  // scope changes, so a render never rebuilds the stage (a running clock is never restarted).
  const scopeKey = card.drawn.join('\n');
  const scoped = useMemo(() => {
    if (!payload || card.drawn.length === 0) return null;
    return scopePayload({ ...payload, scenes: [{ id: 'card', name: '', graphics: card.drawn }] }, 'card');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload, scopeKey]);
  const faceOf = useMemo(() => (src: string) => scoped?.faces.get(src) ?? faceAsset?.(src) ?? null, [scoped, faceAsset]);
  const words = cardWords(card);
  const history = seenWords(card);
  const drawable = !!scoped && (card.kind === 'program' || card.published);
  const mark = card.obs === 'program' || card.obs === 'preview' ? card.obs : null;
  return (
    <div
      className={`pd-mv-card${mark ? ` pd-mv-card--${mark}` : ''}`}
      data-testid="mv-card"
      data-card={card.id}
      data-kind={card.kind}
      data-obs={card.obs ?? undefined}
      data-on={card.on}
      data-shared={card.shared ? 'true' : undefined}
      data-ready={card.kind === 'scene' ? (card.notReady ? 'false' : 'true') : undefined}
    >
      <div className="pd-mv-head">
        {onSelect ? (
          <button type="button" className="pd-mv-name" title={card.name} onClick={onSelect} data-testid="mv-select">
            {card.name}
          </button>
        ) : (
          <span className="pd-mv-name" title={card.name}>
            {card.name}
          </span>
        )}
        {card.shared && (
          <span className="hint pd-mv-shared" data-testid="mv-shared">
            {['Shared', instanceWords(card.instances)].filter(Boolean).join(' · ')}
          </span>
        )}
        {card.kind === 'scene' && card.obs !== null && (
          <span className={`pd-mv-obs pd-mv-obs--${card.obs}`} data-testid="mv-obs">
            {obsWords(card.obs)}
          </span>
        )}
        {onCopy && card.kind === 'scene' && (
          <button
            type="button"
            className="pd-mv-copy"
            onClick={onCopy}
            disabled={!card.published}
            title={card.published ? 'Copy this scene’s browser source link' : 'Its link works once the scene is published'}
            data-testid="mv-copy"
          >
            Copy link
          </button>
        )}
      </div>
      <div
        ref={box}
        className="pd-frame pd-mv-frame"
        style={{ aspectRatio: `${stage.width} / ${stage.height}` }}
        onClick={onSelect}
        data-testid="mv-frame"
        data-frames={inView && drawable ? card.drawn.length : 0}
      >
        {inView && drawable ? (
          <PayloadStage
            ref={stageRef}
            payload={scoped.payload}
            faceAsset={faceOf}
            settled
            testId="mv-stage"
            onState={onState}
            onWaits={onWaits}
            onReady={onReady}
          />
        ) : (
          <p className="hint pd-frame-note" data-testid="mv-empty">
            {!card.productionPublished && card.kind === 'scene' ? 'Not published' : card.drawn.length === 0 ? onWords(card) : ''}
          </p>
        )}
        {extra}
      </div>
      <div className="pd-mv-foot">
        <span data-testid="mv-on">{onWords(card)}</span>
        {card.state && (
          <span className="pd-mv-state" data-tone={card.tone ?? undefined} data-testid="mv-state">
            {card.state}
          </span>
        )}
      </div>
      {words && (
        <p className="pd-mv-words" data-testid="mv-words">
          {words}
        </p>
      )}
      {history && (
        <p className="pd-mv-words" data-testid="mv-seen">
          {history}
        </p>
      )}
    </div>
  );
}

const Multiview = forwardRef<
  MultiviewHandle,
  {
    cards: MultiviewCard[];
    /** The production's whole payload; each card scopes it to what it draws. */
    payload: OutputPayload | null;
    error?: string | null;
    stage: Resolution;
    faceAsset?: (src: string) => string | null;
    /** The header line: what is known of the last command, the stale tag. */
    head?: ReactNode;
    /** Drawn on the Program card's frame: the server clip's still. */
    programExtra?: ReactNode;
    onState?: StateCb;
    onWaits?: (graphic: string, waits: boolean) => void;
    /** A card's stage is new: rebuild these graphics into it (`applyTo`). */
    onCardReady: (cardId: string, graphics: string[]) => void;
    onSelect?: (cardId: string) => void;
    onCopy?: (cardId: string) => void;
    /** Below the cards: the outputs' own word on imported packages. */
    foot?: ReactNode;
    /** Something this page sends reaches air (as PROGRAM's `live`): otherwise the header is grey. */
    live?: boolean;
    /** This page's connection is lost: the pictures are the last known, dimmed, as PROGRAM's. */
    stale?: boolean;
  }
>(function Multiview({ cards, payload, error, stage, faceAsset, head, programExtra, onState, onWaits, onCardReady, onSelect, onCopy, foot, live = true, stale = false }, ref) {
  const stages = useRef(new Map<string, PayloadStageHandle>());
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  useImperativeHandle(
    ref,
    () => ({
      apply(items) {
        return deliverItems(cardsRef.current, items, (id) => stages.current.get(id));
      },
      applyTo(cardId, items) {
        stages.current.get(cardId)?.apply(items);
      },
    }),
    [],
  );
  return (
    <div className={`pd-monitor pd-pgm pd-mv${live ? '' : ' pd-pgm--not-live'}${stale ? ' pd-mv--stale' : ''}`} data-testid="multiview" data-live={live ? 'true' : 'false'}>
      <h2>
        <span className="pd-dot" aria-hidden="true" />
        <span className="pd-monitor-name" data-testid="mv-title">
          {live ? 'SCENES · ON AIR' : 'SCENES · NOT PUBLISHED'}
        </span>
        {head}
      </h2>
      {error && <p className="status-bad">Could not build the graphics: {error}</p>}
      <div className="pd-mv-grid" data-testid="mv-grid">
        {cards.map((card) => (
          <Card
            key={card.id}
            card={card}
            payload={payload}
            stage={stage}
            faceAsset={faceAsset}
            stageRef={(h) => {
              if (h) stages.current.set(card.id, h);
              else stages.current.delete(card.id);
            }}
            onState={onState}
            onWaits={onWaits}
            onReady={() => onCardReady(card.id, cardsRef.current.find((c) => c.id === card.id)?.drawn ?? [])}
            onSelect={onSelect && card.kind === 'scene' ? () => onSelect(card.id) : undefined}
            onCopy={onCopy ? () => onCopy(card.id) : undefined}
            extra={card.kind === 'program' ? programExtra : undefined}
          />
        ))}
      </div>
      {foot}
    </div>
  );
});

export default Multiview;

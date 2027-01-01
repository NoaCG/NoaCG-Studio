import { forwardRef, memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { ControlSendItem, OutputPayload } from '../../control/hostedControl';
import { cardWords, deliverItems, fitGrid, instanceWords, onWords, outRoom, seenWords, type MultiviewCard, type OutRow } from '../../control/multiview';
import { dockRow, type DockPresses } from '../../control/dockPress';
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
  /** Whether any card draws this graphic, in view or not. */
  draws(graphic: string): boolean;
  /** Commands for one card only: its own rebuild. */
  applyTo(cardId: string, items: ControlSendItem[]): void;
}

type StateCb = (graphic: string, state: { groups?: Record<string, string> } | null, overflow: string[], stopped: boolean) => void;

/** The Outs under the pictures (control/multiview.ts `outRows`), by card id. */
export interface CardOuts {
  rows: ReadonlyMap<string, readonly OutRow[]>;
  /** What each Out came to, by graphic name. */
  presses: DockPresses;
  now: number;
  /** `seen`: the cue the row showed on air as the press began. */
  onOut: (graphic: string, seen: string | null) => void;
}

/**
 * ONE GRAPHIC'S ROW: its name, and Out in one fixed place. Dim with nothing on air, never gone, so no
 * other Out moves under the pointer. The press is made on the cue shown when it began: another
 * operator's Take landing between the press and its release is not taken off by it.
 */
const OutLine = memo(function OutLine({ row, state, note, canOut, onOut }: {
  row: OutRow;
  state: 'idle' | 'sending' | 'refused' | 'unconfirmed';
  note: string | null;
  canOut: boolean;
  onOut: CardOuts['onOut'];
}) {
  const pressed = useRef<{ seen: string | null } | null>(null);
  const reach = row.also.length + 1;
  const where = row.also.length > 0 ? `, also in ${row.also.join(', ')}` : '';
  return (
    <div className={`pd-mv-out${row.cueId ? ' pd-mv-out--on' : ''}`} data-testid="mv-row" data-graphic={row.graphic} data-on={row.cueId ? 'true' : 'false'} data-state={state} title={note ?? (row.label === row.graphic ? undefined : `${row.label} (${row.graphic})`)}>
      <span className="pd-mv-out-name">{row.label}</span>
      {state !== 'idle' && <span className={`pd-mv-out-state pd-mv-out-state--${state}`}>{state === 'sending' ? 'Sending' : state === 'refused' ? 'Refused' : 'Not confirmed'}</span>}
      <button
        type="button"
        disabled={!canOut}
        onPointerDown={() => (pressed.current = { seen: row.cueId })}
        onClick={(e) => {
          // A key press (no click count) began now, whatever a pointer dragged off this button left.
          const seen = pressed.current && e.detail > 0 ? pressed.current.seen : row.cueId;
          pressed.current = null;
          onOut(row.graphic, seen);
        }}
        aria-label={`Out ${row.label}${where}`}
        title={where ? `Out in ${reach} scenes${where}` : undefined}
        data-testid="mv-out"
      >
        {reach > 1 ? `Out in ${reach}` : 'Out'}
      </button>
    </div>
  );
});

function OutLines({ outs, rows }: { outs: CardOuts; rows: readonly OutRow[] }) {
  const marks = useSyncExternalStore(outs.presses.subscribe, outs.presses.get);
  return (
    <div className="pd-mv-outs" data-testid="mv-outs">
      {rows.map((row) => {
        const at = dockRow(marks.get(row.graphic), !!row.cueId, outs.now);
        return <OutLine key={row.graphic} row={row} state={at.state} note={at.note} canOut={at.action === 'out'} onOut={outs.onOut} />;
      })}
    </div>
  );
}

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
  outs,
  selected = false,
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
  outs?: CardOuts;
  selected?: boolean;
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
  const nameRef = useRef<HTMLElement & HTMLButtonElement & HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const el = nameRef.current;
    if (!el) return;
    const check = () => setShort(el.scrollWidth > el.clientWidth);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, [card.name]);
  const words = cardWords(card);
  const history = seenWords(card);
  const drawable = !!scoped && (card.kind === 'program' || card.published);
  const mark = card.obs === 'program' || card.obs === 'preview' ? card.obs : null;
  const lines = (
    <>
      {words && (
        <p className="pd-mv-words" title={outs ? words : undefined} data-testid="mv-words">
          {words}
        </p>
      )}
      {history && (
        <p className="pd-mv-words" title={outs ? history : undefined} data-testid="mv-seen">
          {history}
        </p>
      )}
    </>
  );
  return (
    <div
      className={`pd-mv-card${mark ? ` pd-mv-card--${mark}` : ''}${selected ? ' pd-mv-card--selected' : ''}`}
      data-testid="mv-card"
      data-card={card.id}
      data-kind={card.kind}
      data-obs={card.obs ?? undefined}
      data-on={card.on}
      data-selected={selected ? 'true' : undefined}
      data-shared={card.shared ? 'true' : undefined}
      data-ready={card.kind === 'scene' ? (card.notReady ? 'false' : 'true') : undefined}
    >
      {/* The name on one line, shortened when long (#3379); nothing else shares its line but the
          short OBS tag. OBS's browser docks show no `title` tooltip (#3367), so a shortened name is
          focusable and its whole text is drawn over the card on hover and focus, as the Live
          dock's title is. */}
      <div className="pd-mv-head">
        {onSelect ? (
          <button ref={nameRef} type="button" className="pd-mv-name" title={card.name} onClick={onSelect} data-short={short || undefined} data-testid="mv-select">
            {card.name}
          </button>
        ) : (
          <span ref={nameRef} className="pd-mv-name" title={card.name} tabIndex={short ? 0 : undefined} data-short={short || undefined}>
            {card.name}
          </span>
        )}
        {short && (
          <span className="pd-mv-fullname" aria-hidden="true" data-testid="mv-fullname">
            {card.name}
          </span>
        )}
        {card.kind === 'scene' && card.obs !== null && (
          <span className={`pd-mv-obs pd-mv-obs--${card.obs}`} data-testid="mv-obs">
            {obsWords(card.obs)}
          </span>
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
      {outs && <OutLines outs={outs} rows={outs.rows.get(card.id) ?? []} />}
      <div className="pd-mv-foot">
        <span data-testid="mv-on">{onWords(card)}</span>
        {card.shared && (
          <span className="pd-mv-shared" data-testid="mv-shared">
            {['Shared', instanceWords(card.instances)].filter(Boolean).join(' · ')}
          </span>
        )}
        {card.state && (
          <span className="pd-mv-state" data-tone={card.tone ?? undefined} data-testid="mv-state">
            {card.state}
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
      {/* With Outs, one line that is always there: words that came and went would move the Outs of
          every card below. */}
      {outs ? <div className="pd-mv-line">{lines}</div> : lines}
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
    /** The Program card is selected as a scene's is (Operate). */
    selectsProgram?: boolean;
    /** The card whose cues are on show beside the grid (Operate). */
    selected?: string | null;
    /** Each graphic's Out under its card's picture; none on the view-only tab. */
    outs?: CardOuts;
    onCopy?: (cardId: string) => void;
    /** Below the cards: the outputs' own word on imported packages. */
    foot?: ReactNode;
    /** Something this page sends reaches air (as PROGRAM's `live`): otherwise the header is grey. */
    live?: boolean;
    /** This page's connection is lost: the pictures are the last known, dimmed, as PROGRAM's. */
    stale?: boolean;
  }
>(function Multiview({ cards, payload, error, stage, faceAsset, head, programExtra, onState, onWaits, onCardReady, onSelect, selectsProgram = false, selected = null, outs, onCopy, foot, live = true, stale = false }, ref) {
  const stages = useRef(new Map<string, PayloadStageHandle>());
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  useImperativeHandle(
    ref,
    () => ({
      apply(items) {
        return deliverItems(cardsRef.current, items, (id) => stages.current.get(id));
      },
      draws: (graphic) => cardsRef.current.some((card) => card.drawn.includes(graphic)),
      applyTo(cardId, items) {
        stages.current.get(cardId)?.apply(items);
      },
    }),
    [],
  );
  // The cards as large as the space and their number allow (#3379, `fitGrid`). Measured before the
  // first paint, from the CSS auto-fill layout at the narrowest readable card, and again only when
  // the number of cards, the grid's width or the window's height changes: what a card needs besides
  // its picture (its tallest name line, foot and words) is read as drawn then, and a fit that makes
  // words wrap differently is never measured again by its own result.
  const grid = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ columns: number; width: number } | null>(null);
  const aspect = stage.width / stage.height;
  const count = cards.length;
  const outCount = outs ? outRoom(cards.map((c) => ({ program: c.kind === 'program', rows: c.drawn.length }))) : 0;
  // A landed or not-confirmed Out is done once the air the page draws says so.
  useEffect(() => {
    if (!outs || outs.presses.get().size === 0) return;
    const on = new Map([...outs.rows.values()].flat().map((r) => [r.graphic, !!r.cueId] as const));
    outs.presses.reconcile((graphic) => on.get(graphic) ?? null);
  });
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    let seen = '';
    const measure = () => {
      const size = `${el.clientWidth}x${window.innerHeight}`;
      if (size === seen) return;
      seen = size;
      const css = getComputedStyle(el);
      const gap = parseFloat(css.columnGap) || 0;
      const px = (v: string) => parseFloat(v) || 0;
      const padX = px(css.paddingLeft) + px(css.paddingRight);
      const padY = px(css.paddingTop) + px(css.paddingBottom);
      const min = parseFloat(css.getPropertyValue('--mv-min')) || 132;
      const cap = parseFloat(css.maxHeight) - padY;
      // No cap (the tab): what the window leaves under the grid's top in the page (wherever it is
      // scrolled to), less the page's own padding.
      const body = el.closest('main');
      const top = el.getBoundingClientRect().top + window.scrollY;
      const height = Number.isFinite(cap) ? cap : window.innerHeight - top - (body ? parseFloat(getComputedStyle(body).paddingBottom) || 0 : 0);
      const chrome = Math.max(
        0,
        ...[...el.querySelectorAll<HTMLElement>('.pd-mv-card')].map((card) => card.offsetHeight - (card.querySelector<HTMLElement>('.pd-mv-frame')?.offsetHeight ?? 0)),
      );
      const next = fitGrid({ count, width: el.clientWidth - padX, height, aspect, chrome, gap, min });
      setFit((was) => (was && was.columns === next.columns && was.width === next.width ? was : next));
    };
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(el);
    // A window that only grows taller resizes no box the observer watches.
    window.addEventListener('resize', measure);
    return () => {
      watch?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [count, aspect, outCount]);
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
      <div
        ref={grid}
        className="pd-mv-grid"
        style={{ ['--mv-outs' as string]: outCount, ...(fit ? { gridTemplateColumns: `repeat(${fit.columns}, ${fit.width}px)` } : {}) }}
        data-testid="mv-grid"
        data-columns={fit?.columns}
      >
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
            onSelect={onSelect && (selectsProgram || card.kind === 'scene') ? () => onSelect(card.id) : undefined}
            onCopy={onCopy ? () => onCopy(card.id) : undefined}
            extra={card.kind === 'program' ? programExtra : undefined}
            outs={outs}
            selected={selected === card.id}
          />
        ))}
      </div>
      {foot}
    </div>
  );
});

export default Multiview;

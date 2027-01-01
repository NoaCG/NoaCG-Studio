// THE COMPANION CUE EDITOR (docs/work-specs/companion-cues/spec.md D8): the cue's name, Companion's
// address, the page of buttons to pick from, and Send test. Props in, writes through model/shows.ts;
// what a Take presses is decided in control/companionSend.ts, never here. The MIDI cue's editor
// (./MidiCueEditor.tsx) is the model. Picking a button never presses it.

import { useEffect, useState, type MutableRefObject } from 'react';
import type { CompanionControlV1 } from '../../model/controlCue';
import { setCompanionAddress, setCueControl, updateShowCueChecked, type Show, type ShowCue } from '../../model/shows';
import { readCompanionPage, type PlayoutSettings } from '../../control/playoutLink';
import type { CompanionButtonWire, CompanionPageWire } from '../../control/playoutProtocol';
import { companionControlOf } from '../../control/companionSend';
import { useDeferredEdits } from './useDeferredEdits';
import InfoTip from './InfoTip';
import { practised } from '../../model/practicePage';

interface Props {
  show: Show;
  cue: ShowCue;
  cueNo: number;
  /** Why Take would not send now (control/companionSend.ts `companionBlocker`), or null. */
  takeBlocked: string | null;
  /** What the cue's row warns of now (`companionWarning`), or null: a new kind of warning reads the page again. */
  warning: string | null;
  /** Unpublished: graphics play on this page only, while the button is pressed for real. */
  rehearsing: boolean;
  playoutSettings: PlayoutSettings;
  /** Press the cue's button once (the page's `controlSend`). */
  /** Absent in a practice page, where a pretend answer would prove nothing. */
  onSendTest?: (cue: ShowCue) => void;
  /** The page's undoable rundown write (useRundownAuthoring `writeRundown`). */
  writeRundown: (write: () => { shows: Show[]; error: string | null }, label: string, failed?: string) => Promise<boolean>;
  /** Filled by this editor: the cue as it stands on screen, unsaved typing included, and the flush
   *  that saves it, so a hardware Take sends what the operator sees. */
  pendingRef: MutableRefObject<((cueId: string) => { cue: ShowCue; flush: () => void } | null) | null>;
}

const NEW_LABEL = 'Companion cue';

export default function CompanionCueEditor({ show, cue, cueNo, takeBlocked, warning, rehearsing, playoutSettings, onSendTest, writeRundown, pendingRef }: Props) {
  const control = companionControlOf(cue);
  const [shown, setShown] = useState(control?.page || 1);
  const [asked, setAsked] = useState(0);
  /** The page read last, and what it was read for: an answer for another page or address is not shown. */
  const [read, setRead] = useState<{ of: string; result: { found: CompanionPageWire } | { detail: string } } | null>(null);

  const { agentUrl, agentToken } = playoutSettings;
  const address = control?.address ?? '';
  const of = `${address} ${shown}`;
  useEffect(() => {
    let live = true;
    void readCompanionPage({ agentUrl, agentToken }, address, shown).then((result) => live && setRead({ of: `${address} ${shown}`, result }));
    return () => {
      live = false;
    };
  }, [address, shown, agentUrl, agentToken, asked, warning, control?.name, control?.pageName]);

  const failed = 'The Companion cue was not saved';
  const edits = useDeferredEdits((_, text) => void writeRundown(() => updateShowCueChecked(show.id, cue.id, { label: text.trim() || NEW_LABEL }), 'Rename cue', 'The cue name was not saved'));
  // Saved only when typing is over: it moves every cue with this address, and half an address may be
  // another Companion's.
  const moves = useDeferredEdits((_, text) => void writeRundown(() => setCompanionAddress(show.id, address, text.trim()), 'Edit Companion address', failed), { settle: false });
  const flush = () => {
    edits.flush();
    moves.flush();
  };

  // What a press reads: the cue with the boxes' unsaved text over it.
  const onScreen = control ? { ...cue, label: edits.text('label', cue.label).trim() || cue.label, control: { ...control, address: moves.text('address', control.address) } } : null;
  useEffect(() => {
    pendingRef.current = (cueId) => (onScreen && cueId === onScreen.id ? { cue: onScreen, flush } : null);
  });
  useEffect(() => () => {
    pendingRef.current = null;
  }, [pendingRef]);

  if (!control) return null;

  const result = read?.of === of ? read.result : null;
  const page = result && 'found' in result ? result.found : null;
  const picked = (b: CompanionButtonWire) => b.page === control.page && b.row === control.row && b.column === control.column;
  const now = page?.buttons.find(picked);
  const renamed = page && now && (page.name !== control.pageName || (!control.anyName && now.text !== control.name));

  const pick = (b: CompanionButtonWire, pageName: string) => void writeRundown(() => {
    const written = setCueControl<CompanionControlV1>(show.id, cue.id, (c) => {
      const next = { ...c, page: b.page, row: b.row, column: b.column, name: b.text, pageName };
      // Another button starts with its text checked again.
      if (!picked(b)) delete next.anyName;
      return next;
    }, 'companion');
    // A cue nobody has named yet takes the button's name.
    return written.error || cue.label !== NEW_LABEL || !b.text ? written : updateShowCueChecked(show.id, cue.id, { label: b.text });
  }, 'Pick Companion button', failed);

  return (
    <div className="pd-editor" data-testid="companion-cue-editor">
      <div className="pd-editor-head">
        <span className="pd-editor-kicker">Companion{cueNo > 0 ? ` · ${cueNo}` : ''}</span>
        <InfoTip label="How a Companion cue works" testid="companion-help">
          <span className="pd-osc-help">
            <strong>Take</strong> presses one Bitfocus Companion button. It never goes on air.
            <br /><strong>Address</strong>: 127.0.0.1 is the computer NoaCG Bridge runs on. A new address counts for every cue that used the old one.
            <br />If the button was moved or renamed in Companion, nothing is pressed and the row says why. Companion does not say whether the device obeyed.
            <br />Do not pick a button that takes this cue: it would press itself again.
          </span>
        </InfoTip>
        <input
          className="pd-cue-title"
          value={edits.text('label', cue.label)}
          onChange={(e) => edits.type('label', e.target.value)}
          onBlur={edits.flush}
          aria-label="Cue name"
          data-testid="cue-label"
        />
        <span className={result && 'detail' in result ? 'pd-editor-fate pd-unsent-note' : 'muted pd-editor-fate'} data-testid="companion-status">
          {result === null ? 'Reading Companion…' : 'detail' in result ? result.detail : 'Companion ready'}
        </span>
      </div>
      {rehearsing && practised === null && <p className="hint" data-testid="companion-rehearsal">Graphics play on this page until you publish. Companion cues press the button now.</p>}
      {takeBlocked && <p className="pd-unsent-note pd-take-blocked" data-testid="companion-take-blocked">{takeBlocked}</p>}
      {renamed && (
        <p className="pd-unsent-note pd-take-blocked" data-testid="companion-renamed">
          The cue was made for “{control.name}” on “{control.pageName}”. Now “{now.text}” on “{page.name}” is there.{' '}
          <button type="button" onClick={() => pick(now, page.name)} data-testid="companion-use-now">Use it</button>
        </p>
      )}

      <div className="pd-band-fields">
        <label className="pd-field">
          <span>Address</span>
          <span className="pd-midi-port">
            <input
              value={moves.text('address', control.address)}
              onChange={(e) => moves.type('address', e.target.value)}
              onBlur={moves.flush}
              onKeyDown={(e) => { if (e.key === 'Enter') moves.flush(); }}
              spellCheck={false}
              data-testid="companion-address"
            />
            <button type="button" data-testid="companion-refresh" onClick={() => { flush(); setAsked((n) => n + 1); }}>Refresh</button>
          </span>
        </label>
      </div>

      <div className="pd-companion-pages" data-held-runs="">
        <button type="button" aria-label="Previous page" disabled={shown <= 1} onClick={() => setShown(shown - 1)} data-testid="companion-previous">‹</button>
        <span data-testid="companion-page">{shown}{page ? ` · ${page.name}` : ''}</span>
        <button type="button" aria-label="Next page" disabled={!page || page.last} onClick={() => setShown(shown + 1)} data-testid="companion-next">›</button>
      </div>
      {page && (
        <div className="pd-companion-grid" role="group" aria-label={`Buttons on page ${page.name}`} style={{ gridTemplateColumns: `repeat(${page.columns}, minmax(0, 72px))` }} data-testid="companion-grid">
          {Array.from({ length: page.rows * page.columns }, (_, i) => {
            const row = Math.floor(i / page.columns);
            const column = i % page.columns;
            const b = page.buttons.find((x) => x.row === row && x.column === column);
            if (!b) return <span key={i} className="pd-companion-empty" />;
            const name = b.text || `Button without text, row ${row}, column ${column}`;
            return (
              <button key={i} type="button" className="pd-companion-button" aria-pressed={picked(b)} aria-label={name} title={name} onClick={() => pick(b, page.name)} data-testid={`companion-button-${row}-${column}`}>
                {b.image ? <img src={b.image} alt="" draggable={false} /> : <span>{b.text || '·'}</span>}
              </button>
            );
          })}
        </div>
      )}
      {page?.pictures === 'setting' && (
        <p className="hint" data-testid="companion-pictures">
          To see pictures here, turn on “Enable Button Subscriptions API” in Companion under Settings, Satellite. It also lets other programs on your network press any button.
        </p>
      )}
      {control.page > 0 && (
        <label className="pd-companion-check" title="For a button that shows a clock, a counter or other live text. NoaCG then checks only that a button is there, on the same page.">
          <input
            type="checkbox"
            checked={!!control.anyName}
            onChange={(e) => {
              const anyName = e.target.checked;
              void writeRundown(() => setCueControl<CompanionControlV1>(show.id, cue.id, (c) => {
                const next = { ...c };
                if (anyName) next.anyName = true;
                else delete next.anyName;
                return next;
              }, 'companion'), 'Edit Companion cue', failed);
            }}
            data-testid="companion-any-name"
          />
          <span>This button’s text changes by itself</span>
        </label>
      )}

      {onSendTest && <div className="pd-osc-tests">
        <button type="button" data-testid="companion-send-test" data-takes={cue.id} disabled={!!takeBlocked} onClick={() => { flush(); onSendTest(cue); }}>
          Send test
        </button>
      </div>}
    </div>
  );
}

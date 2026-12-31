import { useEffect, useState, type RefObject } from 'react';
import { companionAddressProblem, companionBesideBridge, type CompanionControlV1 } from '../../model/controlCue';
import { NO_PICK, pickChanging, pickCues, pickRead, pickToggle, placeKey, type CompanionPick } from '../../control/companionPick';
import { readCompanionPage, type PlayoutSettings } from '../../control/playoutLink';
import type { CompanionPageWire } from '../../control/playoutProtocol';
import CompanionGrid from './CompanionGrid';
import LibMenu from './LibMenu';

/** How long the picker waits between two readings of the page it shows. */
const READ_EVERY_MS = 1500;

/** BUTTONS OF COMPANION FOR A PAGE OF THE DASHBOARD (docs/work-specs/dashboard-pages/companion-rules.md B2): choose one or
 *  several, over Companion's own pages, and add them together. */
export default function CompanionPicker({ settings, address: first, triggerRef, onClose, onAdd }: {
  settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>;
  /** Where the show's last Companion cue looks. */
  address: string;
  triggerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onAdd: (cues: { label: string; control: CompanionControlV1 }[]) => Promise<boolean>;
}) {
  const [address, setAddress] = useState(first);
  const [typed, setTyped] = useState(first);
  const [shown, setShown] = useState(1);
  const [pick, setPick] = useState<CompanionPick>(NO_PICK);
  const [read, setRead] = useState<{ page: CompanionPageWire } | { detail: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const { agentUrl, agentToken } = settings;
  const problem = companionAddressProblem(address);

  useEffect(() => {
    setRead(null);
    if (problem) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let again = false;
    const look = async () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      const got = await readCompanionPage({ agentUrl, agentToken }, address, shown);
      if (!live) return;
      setRead('found' in got ? { page: got.found } : got);
      const before = again;
      again = 'found' in got;
      if ('found' in got) setPick((now) => pickRead(now, got.found, before));
      clearTimeout(timer);
      timer = setTimeout(() => void look(), READ_EVERY_MS);
    };
    const back = () => { again = false; void look(); };
    document.addEventListener('visibilitychange', back);
    void look();
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', back); };
  }, [address, shown, agentUrl, agentToken, problem]);

  const move = () => {
    const next = typed.trim();
    if (next === address) return;
    setAddress(next);
    setShown(1);
    setPick(NO_PICK);
  };
  const add = async () => {
    setAdding(true);
    if (await onAdd(pickCues(pick, address)).finally(() => setAdding(false))) onClose();
  };
  const count = pick.chosen.size;
  const changing = pickChanging(pick);
  const failed = problem ?? (read && 'detail' in read ? read.detail : null);
  return (
    <LibMenu open onClose={onClose} triggerRef={triggerRef} surface="pd-picker" role="none" testid="companion-picker">
      <div className="pd-picker-head">
        <strong>Companion</strong>
        <div className="spacer" />
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={move}
          onKeyDown={(e) => { if (e.key === 'Enter') move(); }}
          spellCheck={false}
          aria-label="Companion's address"
          data-testid="companion-picker-address"
        />
      </div>
      {companionBesideBridge(address) && <p className="hint">On the computer that NoaCG Bridge runs on.</p>}
      {failed ? <p className="status-bad" data-testid="companion-picker-error">{failed}</p> : !read && <p className="hint">Reading Companion…</p>}
      {!failed && <CompanionGrid shown={shown} page={read && 'page' in read ? read.page : null} picked={(b) => pick.chosen.has(placeKey(b))} onPage={setShown} onPick={(b) => setPick((now) => pickToggle(now, placeKey(b)))} />}
      {changing.length > 0 && <p className="hint" data-testid="companion-picker-changes">The text of {changing.join(', ')} changes by itself, so only {changing.length === 1 ? 'its place is' : 'their places are'} checked before a press.</p>}
      <div className="pd-picker-foot">
        <button type="button" className="primary" disabled={!count || adding || !!failed} onClick={() => void add()} data-testid="companion-picker-add">{count > 1 ? `Add ${count} buttons` : 'Add button'}</button>
      </div>
    </LibMenu>
  );
}

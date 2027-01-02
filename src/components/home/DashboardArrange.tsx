import { useState, type CSSProperties, type ReactNode } from 'react';
import type { Show } from '../../model/shows';
import { buttonKey, pointKey, previewsFirst, toPreview, type ButtonPoint, type DashboardColor, type DashboardPage, type DashboardSize } from '../../model/dashboardPages';
import { isBoardCue, isBoardFolder, buttonToPage, groupToPage, moveButton, patchButton, patchGroup, removeButton, removeGroup, sameSize, stepButton, stepGroup, type PagesEdit } from '../../model/dashboardEdit';
import { canAuthorAccount } from '../../model/durableStore';
import { uuid } from '../../model/id';
import { folderName } from '../../model/rundownRows';
import { BUTTONS_FOLDER } from '../../model/showFolders';
import { findQuick, quickPoint, STEP_MAX, stepOfButton } from '../../control/quickControls';
import type { ListOffer } from '../../control/listButton';
import type { CueLeft, QuickOffer } from './Dashboard';
import NewButtonPart, { type NewCueServers } from './NewButtonPart';
import type { NewCue } from '../../model/buttonCue';
import { useDeferredEdits } from './useDeferredEdits';
import { BOARD_VERBS } from '../../control/boardVerbs';
import { BUTTON_COLORS } from '../../control/buttonPress';

/** The kinds of buttons that Arrange lists. */
export type ArrangePart = 'cues' | 'quick' | 'lists' | 'new';
export type Chosen = { kind: 'group' | 'button'; id: string } | null;

const SIZES: readonly (readonly [DashboardSize, string])[] = [['S', 'Small'], ['N', 'Normal'], ['L', 'Large']];

/**
 * WHAT ARRANGE CHANGES, over the rundown's column: the chosen button or group, or else the folders and cues
 * that can be added. Every press here is an edit of the pages; none is a command.
 */
export default function DashboardArrange({ show, pages, page, chosen, into, onInto, onChoose, onChange, offers, lists, part, onPart, onAdd, onAddAll, onEditCue, onMake, servers, readOnly, left, onRemoveCue, olderPage }: {
  show: Show;
  /** Another open page is too old to put a press on Preview. */
  olderPage: boolean;
  pages: readonly DashboardPage[];
  page: DashboardPage;
  chosen: Chosen;
  /** The group that a cue pressed here is added to. */
  into: string | null;
  onInto: (groupId: string) => void;
  /** `removed`: the cue of the button that went. */
  onChoose: (chosen: Chosen, removed?: string) => void;
  onChange: (edit: PagesEdit) => boolean;
  offers: readonly QuickOffer[];
  lists: readonly ListOffer[];
  part: ArrangePart;
  onPart: (part: ArrangePart) => void;
  onAdd: (point: ButtonPoint, instead: string | null) => void;
  /** Every control of a graphic, as a group with its name. */
  onAddAll: (offer: QuickOffer) => void;
  onEditCue: (cueId: string) => void;
  /** Make a cue and its button. Null once it is saved, or why it was not. */
  onMake: (make: NewCue) => Promise<string | null>;
  servers: NewCueServers;
  /** Editing is paused. */
  readOnly: boolean;
  /** The cue that a removed button left in the rundown. */
  left: CueLeft | null;
  onRemoveCue: (cueId: string) => void;
}) {
  const [find, setFind] = useState('');
  /** The chosen button that the next pick in the list is for. */
  const [swapping, setSwapping] = useState<string | null>(null);
  const nameOf = (index: number) => page.groups[index].name || `Group ${index + 1}`;
  const others = pages.filter((p) => p.id !== page.id);
  const toPage = (move: (pageId: string) => PagesEdit) => others.length > 0 && (
    <Part label="Move to page">
      {others.map((p) => <button key={p.id} type="button" onClick={() => { if (onChange(move(p.id))) onChoose(null); }}>{p.name || 'Untitled page'}</button>)}
    </Part>
  );
  const shell = (title: string, body: ReactNode, testid: string) => (
    <aside className="pd-side" aria-label={title} data-testid={testid}>
      <header className="pd-side-head">
        <h2>{title}</h2>
        {chosen && <button type="button" onClick={() => onChoose(null)} data-testid="arrange-back">← Back to the list</button>}
      </header>
      {body}
    </aside>
  );

  const group = page.groups.find((g) => g.id === (chosen?.kind === 'group' ? chosen.id : null));
  if (group) {
    const at = page.groups.indexOf(group);
    const own = group.buttons.filter((b) => b.size && b.size !== group.size).length;
    return shell('Group', (
      <>
        <NameBox key={group.id} label="Name" value={group.name} onCommit={(name) => onChange(patchGroup(group.id, { name }))} testid="arrange-group-name" />
        <Part label="Button size">
          {SIZES.map(([size, word]) => <button key={size} type="button" aria-pressed={group.size === size} onClick={() => onChange(patchGroup(group.id, { size }))}>{word}</button>)}
          {own > 0 && <button type="button" onClick={() => onChange(sameSize(group.id))} data-testid="arrange-same-size">Same size for all ({own} {own === 1 ? 'differs' : 'differ'})</button>}
        </Part>
        <Colors value={group.color} onPick={(color) => onChange(patchGroup(group.id, { color }))} label="Border colour" />
        <Part label="Place">
          <button type="button" data-held-runs="" disabled={at === 0} onClick={() => onChange(stepGroup(group.id, -1))}>← Earlier</button>
          <button type="button" data-held-runs="" disabled={at === page.groups.length - 1} onClick={() => onChange(stepGroup(group.id, 1))}>Later →</button>
        </Part>
        {toPage((pageId) => groupToPage(group.id, pageId, uuid))}
        <Part label="">
          <button type="button" onClick={() => { if (onChange(removeGroup(group.id, uuid))) onChoose(null); }} data-testid="arrange-remove-group">Remove group{group.buttons.length > 0 ? ` and its ${group.buttons.length} ${group.buttons.length === 1 ? 'button' : 'buttons'}` : ''}</button>
        </Part>
      </>
    ), 'arrange-group');
  }

  const holder = chosen?.kind === 'button' ? page.groups.find((g) => g.buttons.some((b) => b.id === chosen.id)) : undefined;
  const button = holder?.buttons.find((b) => b.id === chosen!.id);
  if (holder && button && swapping !== button.id) {
    const at = holder.buttons.indexOf(button);
    const cue = button.kind === 'cue' ? show.cues?.find((c) => c.id === button.target) : undefined;
    const folder = button.kind === 'folder' ? show.folders?.find((f) => f.id === button.target) : undefined;
    const offer = button.kind === 'control' ? offers.find((o) => o.id === button.target) : undefined;
    const control = offer && findQuick(offer.list, button);
    const own = button.kind === 'control' ? (control ? `${offer.name}: ${control.of ? `${control.of}, ` : ''}${control.name}` : offer ? `${offer.name}: gone` : 'Graphic removed') : undefined;
    const table = button.kind === 'list' ? show.datasets?.find((t) => t.id === button.target) : undefined;
    const fills = button.kind === 'list' ? lists.find((l) => l.table === button.target && l.option === button.option)?.cues ?? [] : [];
    return shell(own ?? (button.kind === 'verb' ? BOARD_VERBS.find((v) => v.verb === button.target)?.text : undefined) ?? (button.kind === 'list' ? (table ? table.name : 'Table removed') : undefined) ?? cue?.label ?? (folder ? folderName(folder) : button.kind === 'folder' ? 'Folder removed' : button.kind === 'cue' ? 'Cue deleted' : 'A newer button'), (
      <>
        {(button.kind === 'cue' || button.kind === 'folder') && (
          <Part label="A press goes">
            <button type="button" aria-pressed={button.press === undefined} onClick={() => onChange(patchButton(button.id, { press: undefined }))}>As the page: {previewsFirst(page) ? 'Preview' : 'air'}</button>
            {(['air', 'preview'] as const).map((to) => <button key={to} type="button" aria-pressed={button.press !== undefined && toPreview(page, button) === (to === 'preview')} onClick={() => onChange(patchButton(button.id, { press: to }))}>{to === 'air' ? 'Straight to air' : 'To Preview'}</button>)}
            {olderPage && <p className="pd-side-warn" role="status" data-testid="arrange-older">This show is also open in an older NoaCG page, where every press goes straight to air. Reload that page first.</p>}
          </Part>
        )}
        <Colors value={button.color} onPick={(color) => onChange(patchButton(button.id, { color }))} label="Colour" />
        {control?.kind === 'figure' && <NameBox key={button.id} label="One press counts" value={String(stepOfButton(button.by))} onCommit={(text) => { const by = Number(text); if (Number.isInteger(by) && by >= 1 && by <= STEP_MAX) onChange(patchButton(button.id, { by: by === 1 ? undefined : by })); }} testid="arrange-step" />}
        {fills.length > 0 && (
          <div className="pd-side-part" role="group" aria-label="Fills">
            <span>Fills</span>
            {fills.map((id) => {
              const on = button.cues?.includes(id) ?? false;
              return (
                <label key={id} className="pd-side-tick">
                  <input type="checkbox" checked={on} disabled={on && button.cues?.length === 1} onChange={() => onChange(patchButton(button.id, { cues: on ? button.cues!.filter((x) => x !== id) : fills.filter((x) => x === id || button.cues?.includes(x)) }))} data-testid="arrange-list-cue" />
                  {show.cues?.find((c) => c.id === id)?.label}
                </label>
              );
            })}
          </div>
        )}
        <Part label="Size">
          <button type="button" aria-pressed={!button.size} onClick={() => onChange(patchButton(button.id, { size: undefined }))}>As the group</button>
          {SIZES.map(([size, word]) => <button key={size} type="button" aria-pressed={button.size === size} onClick={() => onChange(patchButton(button.id, { size }))}>{word}</button>)}
        </Part>
        <Part label="Place">
          <button type="button" data-held-runs="" disabled={at === 0} onClick={() => onChange(stepButton(button.id, -1))}>← Left</button>
          <button type="button" data-held-runs="" disabled={at === holder.buttons.length - 1} onClick={() => onChange(stepButton(button.id, 1))}>Right →</button>
        </Part>
        {page.groups.length > 1 && (
          <Part label="Move to group">
            {page.groups.map((g, i) => g.id !== holder.id && <button key={g.id} type="button" onClick={() => onChange(moveButton(button.id, g.id, null))} data-testid="arrange-to-group">{nameOf(i)}</button>)}
          </Part>
        )}
        {toPage((pageId) => buttonToPage(button.id, pageId))}
        <Part label="">
          <button type="button" onClick={() => { setSwapping(button.id); onPart(button.kind === 'control' ? 'quick' : button.kind === 'list' ? 'lists' : 'cues'); }} data-testid="arrange-swap">Use it for something else</button>
          {cue && <button type="button" onClick={() => onEditCue(cue.id)} data-testid="arrange-edit-cue">Edit cue</button>}
          <button type="button" onClick={() => { if (onChange(removeButton(button.id))) onChoose(null, cue?.id); }} data-testid="arrange-remove-button">Remove button</button>
        </Part>
      </>
    ), 'arrange-button');
  }

  const here = new Set(page.groups.flatMap((g) => g.buttons.map(buttonKey)));
  const controlsHere = new Set(page.groups.flatMap((g) => g.buttons.filter((b) => b.kind === 'control').map(pointKey)));
  const words = find.trim().toLowerCase();
  const usable = (show.cues ?? []).filter(isBoardCue);
  const shown = usable.filter((c) => c.label.toLowerCase().includes(words));
  // The folder of the buttons' own cues is of use here only where it plays as one.
  const folders = (show.folders ?? []).filter((f) => folderName(f).toLowerCase().includes(words) && (f.id !== BUTTONS_FOLDER || isBoardFolder(f)));
  // A graphic's name finds all of its controls.
  const quick = offers.map((o) => ({ offer: o, list: o.name.toLowerCase().includes(words) ? o.list : o.list.filter((c) => `${c.of ?? ''} ${c.name}`.toLowerCase().includes(words)) })).filter((o) => o.list.length > 0);
  const instead = holder && button ? button.id : null;
  // A button that is there is pointed at what there is; its new cue would be another button's.
  const making = part === 'new' && !instead;
  const pick = (point: ButtonPoint) => { onAdd(point, instead); if (instead) setSwapping(null); };
  // What is looked for is looked for in all of it.
  const [showCues, showQuick, showLists] = (['cues', 'quick', 'lists'] as const).map((of) => part === of || words !== '' || (of === 'cues' && part === 'new'));
  const verbs = BOARD_VERBS.filter((v) => v.text.toLowerCase().includes(words));
  const verbsHere = new Set(page.groups.flatMap((g) => g.buttons.filter((b) => b.kind === 'verb').map((b) => b.target)));
  const tables = lists.filter((l) => l.name.toLowerCase().includes(words));
  const listsHere = new Set(page.groups.flatMap((g) => g.buttons.filter((b) => b.kind === 'list').map((b) => `${b.target} ${b.option ?? ''}`)));
  return shell(instead ? 'Use it for' : 'Add buttons', (
    <>
      {!instead && <Part label="To">
        {page.groups.map((g, i) => <button key={g.id} type="button" aria-pressed={g.id === into} onClick={() => onInto(g.id)} data-testid="arrange-into">{nameOf(i)}</button>)}
      </Part>}
      {left && (
        <div className="pd-side-left" role="status" data-testid="arrange-cue-left">
          <p>{left.label}: its cue is still in the rundown.{left.also && ` Also removes ${left.also}.`}</p>
          <button type="button" disabled={readOnly} onClick={() => onRemoveCue(left.id)} data-testid="arrange-remove-cue">Remove cue</button>
        </div>
      )}
      {(offers.length + lists.length > 0 || !instead) && (
        <Part label="">
          <button type="button" aria-pressed={part === 'cues' || (part === 'new' && !making)} onClick={() => onPart('cues')} data-testid="arrange-cues-part">Cues</button>
          {offers.length > 0 && <button type="button" aria-pressed={part === 'quick'} onClick={() => onPart('quick')} data-testid="arrange-quick-part">Quick buttons</button>}
          {lists.length > 0 && <button type="button" aria-pressed={part === 'lists'} onClick={() => onPart('lists')} data-testid="arrange-lists-part">Lists</button>}
          {!instead && <button type="button" aria-pressed={making} onClick={() => onPart('new')} data-testid="arrange-new-part">New</button>}
        </Part>
      )}
      <input className="pd-side-find" type="search" value={find} placeholder="Find" aria-label={making ? 'Find what to make' : 'Find a cue, a folder, a quick button or a list'} onChange={(e) => setFind(e.target.value)} data-testid="arrange-find" />
      {making && <NewButtonPart show={show} words={words} servers={servers} disabled={readOnly} onMake={onMake} />}
      {!making && showCues && verbs.length > 0 && (
        <div className="pd-side-verbs" role="group" aria-label="Take and Out">
          {verbs.map(({ verb, text }) => (
            <button key={verb} type="button" onClick={() => pick({ kind: 'verb', target: verb })} aria-label={`Add ${text}${verbsHere.has(verb) ? ', already on this page' : ''}`} data-testid="arrange-add-verb">
              {text} <em aria-hidden="true">{verbsHere.has(verb) ? '✓ ' : ''}+</em>
            </button>
          ))}
        </div>
      )}
      {!making && <div className="pd-side-list">
        {showCues && folders.map((f) => (
          <button key={f.id} type="button" onClick={() => pick({ kind: 'folder', target: f.id })} aria-label={isBoardFolder(f) ? `Add folder ${folderName(f)}${here.has(f.id) ? ', already on this page' : ''}` : `Folder ${folderName(f)}, one by one`} data-testid="arrange-add-folder">
            <span>▤ {folderName(f)}</span>
            <em aria-hidden="true">{isBoardFolder(f) ? `${here.has(f.id) ? '✓ ' : ''}+` : 'One by one'}</em>
          </button>
        ))}
        {showCues && shown.map((c) => (
          <button key={c.id} type="button" onClick={() => pick({ kind: 'cue', target: c.id })} aria-label={`Add ${c.label}${here.has(c.id) ? ', already on this page' : ''}`} data-testid="arrange-add">
            <span>{c.label}</span>
            <em aria-hidden="true">{here.has(c.id) ? '✓ ' : ''}+</em>
          </button>
        ))}
        {showQuick && quick.map(({ offer, list }) => (
          <div key={offer.id} className="pd-side-graphic" role="group" aria-label={offer.name}>
            <h3><span>{offer.name}</span>{!instead && <button type="button" onClick={() => onAddAll(offer)} aria-label={`Add all of ${offer.name}`} data-testid="arrange-add-all">Add all</button>}</h3>
            {list.map((c) => {
              const point = quickPoint(offer.id, c);
              const name = c.of ? `${c.of}: ${c.name}` : c.name;
              const there = controlsHere.has(pointKey(point));
              return (
                <button key={pointKey(point)} type="button" onClick={() => pick(point)} aria-label={`Add ${offer.name}, ${name}${there ? ', already on this page' : ''}`} data-testid="arrange-add-quick">
                  <span>{c.kind === 'figure' ? `− ${name} +` : name}</span>
                  <em aria-hidden="true">{there ? '✓ ' : ''}+</em>
                </button>
              );
            })}
          </div>
        ))}
        {showLists && tables.map((l) => {
          const fills = l.cues.map((id) => show.cues?.find((c) => c.id === id)?.label).filter(Boolean).join(', ');
          const name = `${l.name}${l.option ? ` ${l.option}` : ''}`;
          const there = listsHere.has(`${l.table} ${l.option ?? ''}`);
          return (
            <button key={`${l.table} ${l.option ?? ''}`} type="button" onClick={() => pick({ kind: 'list', target: l.table, ...(l.option ? { option: l.option } : {}), cues: [...l.cues] })} aria-label={`Add list ${name}, fills ${fills}${there ? ', already on this page' : ''}`} data-testid="arrange-add-list">
              <span>{name}<small title={fills}>{fills}</small></span>
              <em aria-hidden="true">{there ? '✓ ' : ''}+</em>
            </button>
          );
        })}
        {(showCues ? shown.length + folders.length : 0) + (showQuick ? quick.length : 0) + (showLists ? tables.length : 0) === 0 && <p>{usable.length === 0 && !words ? 'No cues in the rundown yet.' : 'Nothing matches.'}</p>}
      </div>}
    </>
  ), 'arrange-cues');
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pd-side-part" role="group" aria-label={label || undefined}>
      {label && <span>{label}</span>}
      <div className="pd-side-row">{children}</div>
    </div>
  );
}

function Colors({ value, onPick, label }: { value: DashboardColor | undefined; onPick: (color: DashboardColor | undefined) => void; label: string }) {
  return (
    <Part label={label}>
      <button type="button" className="pd-swatch" aria-pressed={!value} onClick={() => onPick(undefined)} aria-label="No colour" title="No colour">–</button>
      {(Object.keys(BUTTON_COLORS) as DashboardColor[]).map((color) => (
        <button key={color} type="button" className="pd-swatch" style={{ '--pd-own': BUTTON_COLORS[color] } as CSSProperties} aria-pressed={value === color} onClick={() => onPick(color)} aria-label={color} title={color} data-testid={`arrange-color-${color}`} />
      ))}
    </Part>
  );
}

/** A name, saved when it is left, also by the page or the board going away, or on Enter; never half typed. Escape
 *  puts the saved one back. */
export function NameBox({ value, label, testid, onCommit }: { value: string; label: string; testid: string; onCommit: (name: string) => void }) {
  const edits = useDeferredEdits((_, text) => { if (text.trim() !== value) onCommit(text.trim()); }, { settle: false });
  return (
    <label className="pd-side-part">
      <span>{label}</span>
      <input
        value={edits.text('name', value)}
        data-dirty={edits.dirty('name') || undefined}
        maxLength={40}
        // While editing is paused nothing is typed, and the page says why.
        onChange={(e) => (canAuthorAccount() ? edits.type('name', e.target.value) : onCommit(e.target.value))}
        onBlur={edits.flush}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { e.stopPropagation(); edits.type('name', value); edits.flush(); }
        }}
        data-testid={testid}
      />
    </label>
  );
}

import { useState, type CSSProperties, type ReactNode } from 'react';
import type { Show } from '../../model/shows';
import { buttonKey, type DashboardButton, type DashboardColor, type DashboardPage, type DashboardSize } from '../../model/dashboardPages';
import { isBoardCue, isBoardFolder, buttonToPage, groupToPage, moveButton, patchButton, patchGroup, removeButton, removeGroup, sameSize, stepButton, stepGroup, type PagesEdit } from '../../model/dashboardEdit';
import { canAuthorAccount } from '../../model/durableStore';
import { uuid } from '../../model/id';
import { folderName } from '../../model/rundownRows';
import { useDeferredEdits } from './useDeferredEdits';
import { BUTTON_COLORS } from '../../control/buttonPress';

export type Chosen = { kind: 'group' | 'button'; id: string } | null;

const SIZES: readonly (readonly [DashboardSize, string])[] = [['S', 'Small'], ['N', 'Normal'], ['L', 'Large']];

/**
 * WHAT ARRANGE CHANGES, over the rundown's column: the chosen button or group, or else the folders and cues
 * that can be added. Every press here is an edit of the pages; none is a command.
 */
export default function DashboardArrange({ show, pages, page, chosen, into, onInto, onChoose, onChange, onAdd, onEditCue }: {
  show: Show;
  pages: readonly DashboardPage[];
  page: DashboardPage;
  chosen: Chosen;
  /** The group that a cue pressed here is added to. */
  into: string | null;
  onInto: (groupId: string) => void;
  onChoose: (chosen: Chosen) => void;
  onChange: (edit: PagesEdit) => boolean;
  onAdd: (kind: DashboardButton['kind'], target: string) => void;
  onEditCue: (cueId: string) => void;
}) {
  const [find, setFind] = useState('');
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
  if (holder && button) {
    const at = holder.buttons.indexOf(button);
    const cue = button.kind === 'cue' ? show.cues?.find((c) => c.id === button.target) : undefined;
    const folder = button.kind === 'folder' ? show.folders?.find((f) => f.id === button.target) : undefined;
    return shell(cue?.label ?? (folder ? folderName(folder) : button.kind === 'folder' ? 'Folder removed' : button.kind === 'cue' ? 'Cue deleted' : 'A newer button'), (
      <>
        <Colors value={button.color} onPick={(color) => onChange(patchButton(button.id, { color }))} label="Colour" />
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
          {cue && <button type="button" onClick={() => onEditCue(cue.id)} data-testid="arrange-edit-cue">Edit cue</button>}
          <button type="button" onClick={() => { if (onChange(removeButton(button.id))) onChoose(null); }} data-testid="arrange-remove-button">Remove button</button>
        </Part>
      </>
    ), 'arrange-button');
  }

  const here = new Set(page.groups.flatMap((g) => g.buttons.map(buttonKey)));
  const words = find.trim().toLowerCase();
  const usable = (show.cues ?? []).filter(isBoardCue);
  const shown = usable.filter((c) => c.label.toLowerCase().includes(words));
  const folders = (show.folders ?? []).filter((f) => folderName(f).toLowerCase().includes(words));
  return shell('Add buttons', (
    <>
      <Part label="To">
        {page.groups.map((g, i) => <button key={g.id} type="button" aria-pressed={g.id === into} onClick={() => onInto(g.id)} data-testid="arrange-into">{nameOf(i)}</button>)}
      </Part>
      <input className="pd-side-find" type="search" value={find} placeholder="Find" aria-label="Find a cue or a folder" onChange={(e) => setFind(e.target.value)} data-testid="arrange-find" />
      <div className="pd-side-list">
        {folders.map((f) => (
          <button key={f.id} type="button" onClick={() => onAdd('folder', f.id)} aria-label={isBoardFolder(f) ? `Add folder ${folderName(f)}${here.has(f.id) ? ', already on this page' : ''}` : `Folder ${folderName(f)}, one by one`} data-testid="arrange-add-folder">
            <span>▤ {folderName(f)}</span>
            <em aria-hidden="true">{isBoardFolder(f) ? `${here.has(f.id) ? '✓ ' : ''}+` : 'One by one'}</em>
          </button>
        ))}
        {shown.map((c) => (
          <button key={c.id} type="button" onClick={() => onAdd('cue', c.id)} aria-label={`Add ${c.label}${here.has(c.id) ? ', already on this page' : ''}`} data-testid="arrange-add">
            <span>{c.label}</span>
            <em aria-hidden="true">{here.has(c.id) ? '✓ ' : ''}+</em>
          </button>
        ))}
        {shown.length + folders.length === 0 && <p>{usable.length === 0 ? 'No cues in the rundown yet.' : 'Nothing matches.'}</p>}
      </div>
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

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import LibMenu from './LibMenu';
import { clipLength } from './clipLength';
import { slug } from '../../model/slug';
import type { GraphicDoc } from '../../model/library';
import type { PlayoutField, PlayoutMediaKind } from '../../model/shows';
import { mediaKindOf } from '../../control/cuePlayback';
import type { ListItem } from '../../control/playoutProtocol';
import { listLibrary, listObsGraphics, listOgraf, listVmixMedia, loadPlayoutSettings, mediaCopyAvailable, readMediaCopy, readOgrafGraphic, startMediaCopy, vmixMediaFolderRevision, vmixPairing, type ObsGraphic, type OgrafLibrary, type PlayoutResult } from '../../control/playoutLink';
import { firstFreeOgrafPlace } from '../../control/ografSetup';
import type { OgrafItemData, OgrafPlace } from '../../model/ografItem';
import type { PlayoutItem } from '../../model/shows';
import { serverThumbnail } from './serverThumbnail';
import { mediaBitRate, mediaHeavy, mediaNameSafe, safeLeafName, safeMediaName } from '../../model/mediaName';

/** The one sentence a CasparCG name that may fail gets, with the name to use instead. */
const renameNote = (safe: string) => `Rename to ${safe}: CasparCG can fail on spaces and special letters.`;

export interface PickerItem {
  kind: 'template' | 'media';
  name: string;
  frames?: number;
  fps?: number;
  mediaKind?: PlayoutMediaKind;
  fields?: PlayoutField[];
  /** From OBS...: the browser source that shows the graphic (`name`), and the scene it was listed in. */
  source?: string;
  scene?: string;
}

/**
 * "From the playout server…" - the rundown's door into the PLAYOUT SERVER'S OWN LIBRARY
 * (docs/BRIDGE.md §5): the HTML templates and clips already on the CasparCG box, listed
 * through NoaCG Bridge with the server's own TLS and CLS, never from a disk on this machine.
 * Picking one puts an item in the production and a cue on it; the file never travels.
 *
 * The list is fetched when the popover opens and on Refresh, and kept in this component's
 * state only - what is on the server is the server's fact, so nothing here is written to the
 * show record except the one item the operator picks. Thumbnails come one at a time as rows
 * scroll into view (the GraphicThumb pattern), cached in memory by name and timestamp.
 *
 * FOLDERS, NOT PATHS. CasparCG names a file by its path under the media or template folder
 * (`SPORTS/HOCKEY/GOAL_REPLAY`), and a studio's library is deep. Listed flat, those names grew
 * past the popover and pushed every Add button out of sight. So the list is browsed the way a
 * file manager is: the folders at this level first, then the files here by their own name
 * (the full server name on hover), and a path line above to step back out.
 *
 * HONEST WHEN IT CANNOT LIST. The server answers its own version and still cannot list files
 * when its media scanner is not running; that sentence is shown as itself, with a name box
 * under it, so an operator who knows the template's name is never at a dead end.
 */
export default function PlayoutItemPicker(props: PickerProps & { obs?: boolean }) {
  const { obs, ...rest } = props;
  return obs ? <ObsPicker {...rest} /> : <ServerPicker {...rest} />;
}

type PickerProps = Parameters<typeof ServerPicker>[0];

/**
 * "From OBS..." (docs/work-specs/bridge-obs-adapter/spec.md, Setup step 5): the NoaCG graphics
 * already in OBS as browser sources of the studio's OBS scene, one row per source, since one
 * graphic can be shown by two. Adding one puts an OBS item in the production and a cue on it; its
 * fields come from the library graphic of the same name.
 */
function ObsPicker({ open, onClose, library, onAdd, triggerRef }: PickerProps) {
  const [graphics, setGraphics] = useState<ObsGraphic[] | null>(null);
  const [result, setResult] = useState<PlayoutResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const request = useRef(0);

  const refresh = async () => {
    const revision = ++request.current;
    setLoading(true);
    setResult(null);
    try {
      const r = await listObsGraphics(loadPlayoutSettings());
      if (request.current !== revision) return;
      setResult(r.result);
      setGraphics(r.graphics ?? null);
    } finally {
      if (request.current === revision) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setGraphics(null);
    setAdded(null);
    void refresh();
    return () => { request.current += 1; };
  }, [open]);

  /** Each source in name order, with the fields of the library graphic its page names (the marker
   *  is the graphic's own name). */
  const rows = useMemo(() => [...(graphics ?? [])]
    .sort((a, b) => a.source.localeCompare(b.source, undefined, { numeric: true, sensitivity: 'base' }))
    .map(row => {
      const doc = library.find(g => g.template.name === row.graphic) ?? library.find(g => g.name === row.graphic);
      return { ...row, fields: doc?.template.fields.map((f) => ({ field: f.field, title: f.title, value: f.value })) };
    }), [graphics, library]);

  const add = async (row: (typeof rows)[number]) => {
    if (adding) return;
    setAdding(true);
    try {
      if (await onAdd([{ kind: 'template', name: row.graphic, source: row.source, scene: row.scene, fields: row.fields ?? [] }])) setAdded('Added 1 cue');
    } finally { setAdding(false); }
  };

  return (
    <LibMenu open={open} onClose={onClose} triggerRef={triggerRef} surface="pd-picker" role="none" testid="playout-picker">
      <div className="pd-picker-head">
        <strong>NoaCG graphics in OBS</strong>
        <div className="spacer" />
        <button className="pd-icon" onClick={() => void refresh()} disabled={loading} title="Ask OBS again" data-testid="picker-refresh">
          ⟳
        </button>
      </div>
      {loading && !graphics && <p className="hint" data-testid="picker-loading">Asking OBS…</p>}
      {result && result.state !== 'ok' && (
        <p className="status-bad" data-testid="picker-error" data-state={result.state}>{result.detail}</p>
      )}
      {graphics && rows.length === 0 && (
        <p className="hint" data-testid="picker-empty">
          The OBS scene in Settings &gt; Playout shows no NoaCG graphic. Add an exported graphic to it as a browser source.
        </p>
      )}
      {rows.length > 0 && (
        <ul className="pd-picker-list" data-testid="picker-list">
          {rows.map((row) => (
            <li key={row.source} className="pd-picker-row" data-testid="picker-row" data-name={row.graphic} data-source={row.source}>
              <span className="pd-picker-name" title={row.graphic}>
                <strong>{row.source}</strong>
                <span className="muted">{row.graphic}{row.fields ? ' · fields known from your library' : ''}</span>
              </span>
              <button onClick={() => void add(row)} disabled={adding} title={`Add ${row.source}`} data-testid="picker-add">
                ＋ Add
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="pd-picker-bulk" data-testid="picker-bulk">
        <button onClick={onClose} disabled={adding} data-testid="picker-done">Done</button>
      </div>
      {added && <p className="hint" role="status" data-testid="picker-added">{added}</p>}
    </LibMenu>
  );
}

/** A graphic picked on the studio's OGraf server, ready to add: its definition as the server holds it
 *  now, and where it plays when there is a place to give it. */
export interface PickedOgraf {
  id: string;
  name: string;
  manifest: OgrafItemData['manifest'];
  place?: OgrafPlace;
}

/**
 * "From OGraf server..." (docs/work-specs/bridge-ograf-cues, "Adding a graphic"): the graphics on the
 * studio's OGraf server, by name. Add reads the graphic's definition, which its form is made from, and
 * gives it a free place on the renderer chosen in Settings. The graphic itself never travels.
 */
export function OgrafPicker({ open, onClose, itemsNow, onAdd, triggerRef }: {
  open: boolean;
  onClose: () => void;
  /** The production's server items as saved now: a free place is one none of them has. */
  itemsNow: () => readonly PlayoutItem[];
  /** Null once the cue is saved, or why it was not. */
  onAdd: (graphic: PickedOgraf) => Promise<string | null>;
  triggerRef?: RefObject<HTMLElement | null>;
}) {
  const [library, setLibrary] = useState<OgrafLibrary | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [find, setFind] = useState('');
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const request = useRef(0);

  const refresh = async () => {
    const revision = ++request.current;
    setLoading(true);
    setProblem(null);
    try {
      const { result, library: read } = await listOgraf(loadPlayoutSettings());
      if (request.current !== revision) return;
      setProblem(read ? null : result.detail);
      setLibrary(read ?? null);
    } finally {
      if (request.current === revision) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setLibrary(null);
    setFind('');
    setAdded(null);
    void refresh();
    return () => { request.current += 1; };
  }, [open]);

  const rows = useMemo(() => {
    const words = find.trim().toLowerCase();
    return [...(library?.graphics ?? [])]
      .filter((g) => !words || g.name.toLowerCase().includes(words) || g.id.toLowerCase().includes(words))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  }, [library, find]);

  const add = async (graphic: { id: string; name: string }) => {
    if (adding) return;
    setAdding(true);
    setAdded(null);
    setProblem(null);
    try {
      const settings = loadPlayoutSettings();
      const { result, manifest } = await readOgrafGraphic(settings, graphic.id);
      if (!manifest) return setProblem(`${graphic.name} was not added: ${result.detail}`);
      const place = firstFreeOgrafPlace(library?.renderers?.find((r) => r.id === settings.ograf?.rendererId), itemsNow());
      const refused = await onAdd({ ...graphic, manifest, ...(place ? { place } : {}) });
      if (refused) setProblem(`${graphic.name} was not added: ${refused}`);
      else setAdded(`Added ${graphic.name}`);
    } finally { setAdding(false); }
  };

  return (
    <LibMenu open={open} onClose={onClose} triggerRef={triggerRef} surface="pd-picker" role="none" testid="playout-picker">
      <div className="pd-picker-head">
        <strong>OGraf server</strong>
        <div className="spacer" />
        <button className="pd-icon" onClick={() => void refresh()} disabled={loading} title="Ask the server again" data-testid="picker-refresh">
          ⟳
        </button>
      </div>
      {loading && !library && <p className="hint" data-testid="picker-loading">Asking the server…</p>}
      {problem && <p className="status-bad" role="status" data-testid="picker-error">{problem}</p>}
      {library?.graphics.length === 0 && (
        <p className="hint" data-testid="picker-empty">No graphics on this server. Add them there, then refresh.</p>
      )}
      {!!library?.graphics.length && (
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find" aria-label="Find a graphic" autoComplete="off" spellCheck={false} data-testid="picker-find" />
      )}
      {rows.length > 0 && (
        <ul className="pd-picker-list" data-testid="picker-list">
          {rows.map((row) => (
            <li key={row.id} className="pd-picker-row" data-testid="picker-row" data-name={row.id}>
              <span className="pd-picker-name" title={row.id}><strong>{row.name}</strong></span>
              <button onClick={() => void add(row)} disabled={adding} title={`Add ${row.name}`} data-testid="picker-add">
                ＋ Add
              </button>
            </li>
          ))}
        </ul>
      )}
      {!!library?.graphics.length && rows.length === 0 && <p className="hint">Nothing matches.</p>}
      <div className="pd-picker-bulk" data-testid="picker-bulk">
        <button onClick={onClose} disabled={adding} data-testid="picker-done">Done</button>
      </div>
      {added && <p className="hint" role="status" data-testid="picker-added">{added}</p>}
    </LibMenu>
  );
}

function ServerPicker({
  open,
  onClose,
  library,
  onAdd,
  mediaFilter,
  wanted,
  vmix = false,
  triggerRef,
}: {
  open: boolean;
  onClose: () => void;
  /** NoaCG's own library: a server template NoaCG exported is matched here, which gives the
   *  cue editor its fields without anyone typing them. */
  library: GraphicDoc[];
  /** An Add-menu shortcut into the same server library, restricted to video or audio. */
  mediaFilter?: 'movie' | 'audio';
  /** One file is chosen for the cue that waits for this one (docs/work-specs/agent-whole-show/spec.md C2):
   *  named over the list, and a clip may be a still. */
  wanted?: string;
  vmix?: boolean;
  triggerRef?: RefObject<HTMLElement | null>;
  /** `mediaKind` is the server's own word for a media file (`movie`, `still`, `audio`), which is
   *  what puts an audio file on its own layer and keeps a still out of a sequence. */
  onAdd: (items: PickerItem[]) => Promise<boolean>;
}) {
  const [mediaScope] = useState(() => vmix ? { pairing: vmixPairing(loadPlayoutSettings()), revision: vmixMediaFolderRevision() } : null);
  const mediaCurrent = (settings = loadPlayoutSettings()) => !mediaScope ||
    (mediaScope.revision === vmixMediaFolderRevision() && mediaScope.pairing === vmixPairing(settings));
  const [kind, setKind] = useState<'template' | 'media'>(vmix || mediaFilter ? 'media' : 'template');
  const [items, setItems] = useState<ListItem[] | null>(null);
  const [result, setResult] = useState<PlayoutResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [typed, setTyped] = useState('');
  const [fieldIds, setFieldIds] = useState('f0');
  /** The folder being browsed, as its path segments; [] is the top of the library. */
  const [folder, setFolder] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const request = useRef(0);
  /** Whether the paired Bridge can copy a CasparCG file to its safe name (`media-copy`). */
  const [canCopy, setCanCopy] = useState(false);
  const [copying, setCopying] = useState<{ name: string; progress: number } | null>(null);
  const [copyNote, setCopyNote] = useState<{ name: string; text: string } | null>(null);
  const [reveal, setReveal] = useState<string | null>(null);
  /** Where the picker is now, for a copy that finishes after the operator moved on. */
  const where = useRef({ open, kind });
  where.current = { open, kind };
  const path = vmix ? folder.join('/') : '';

  const refresh = async (which = kind) => {
    const revision = ++request.current;
    setLoading(true);
    setResult(null);
    try {
      const settings = loadPlayoutSettings();
      if (!mediaCurrent(settings)) return;
      const r = vmix ? await listVmixMedia(settings, path) : await listLibrary(settings, which);
      if (request.current !== revision || !mediaCurrent()) return;
      setResult(r.result);
      setItems(r.items ?? null);
    } finally {
      if (request.current === revision) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setItems(null);
    if (!vmix) setFolder([]);
    setSelected(new Set());
    setAdded(null);
    anchor.current = null;
    void refresh(kind);
    return () => { request.current += 1; };
    // A vMix list answers for one folder. CasparCG lists the full library for the tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, path, vmix]);

  useEffect(() => {
    if (!open || vmix) return;
    let live = true;
    void mediaCopyAvailable(loadPlayoutSettings()).then(ok => { if (live) setCanCopy(ok); });
    return () => { live = false; };
  }, [open, vmix]);

  /** The Bridge copies the file to its safe name beside it (issue #2798): a copy, so every cue
   *  that names the old file still plays it. Then the list is asked again and the copy selected. */
  const copyToSafe = async (item: ListItem, to: string) => {
    if (copying) return;
    setCopyNote(null);
    setCopying({ name: item.name, progress: 0 });
    const settings = loadPlayoutSettings();
    try {
      let answer = await startMediaCopy(settings, { name: item.name, to });
      let copy = answer.copy;
      // A busy playout disk can make one reading late: the copy goes on regardless, so a few
      // unanswered readings in a row are waited out before the picker stops following it.
      for (let missed = 0; copy?.state === 'running' && missed < 5;) {
        setCopying({ name: item.name, progress: copy.progress });
        await new Promise(resolve => setTimeout(resolve, 400));
        answer = await readMediaCopy(settings, copy.id);
        if (answer.copy) { copy = answer.copy; missed = 0; } else missed++;
      }
      if (copy?.state === 'running') {
        setCopyNote({ name: item.name, text: `${answer.result.detail} The copy may still finish: refresh in a moment.` });
        return;
      }
      if (!copy || copy.state === 'failed') {
        setCopyNote({ name: item.name, text: copy?.problem?.detail ?? answer.result.detail });
        return;
      }
      // The operator may have closed the picker or moved to Templates meanwhile.
      if (!where.current.open || where.current.kind !== 'media') return;
      await refresh('media');
      if (copy.copied) {
        const copied = copy.copied;
        setSelected(current => new Set([...current, copied]));
        anchor.current = copied;
        setReveal(copied);
      } else {
        setCopyNote({ name: item.name, text: `Copied as ${to}. The server has not listed it yet: refresh in a moment.` });
      }
    } finally {
      setCopying(null);
    }
  };

  const browse = (next: string[]) => {
    if (vmix && next.join('/') !== path) {
      request.current += 1;
      setItems(null);
      setLoading(true);
    }
    setFolder(next);
  };

  /** NoaCG-made templates by their export slug: `HOUSE_STRAP/HOUSE_STRAP` on the server was
   *  exported from a graphic whose slug is `house_strap`, and its fields are that graphic's. */
  const bySlug = useMemo(() => {
    const map = new Map<string, GraphicDoc>();
    for (const g of library) map.set(slug(g.name).toLowerCase(), g);
    return map;
  }, [library]);

  const fieldsFor = (name: string): PlayoutField[] | undefined => {
    const leaf = (name.split('/').pop() ?? name).toLowerCase();
    const doc = bySlug.get(leaf) ?? bySlug.get(leaf.replace(/-/g, '_'));
    if (!doc) return undefined;
    return doc.template.fields.map((f) => ({ field: f.field, title: f.title, value: f.value }));
  };

  const typedFields = (): PlayoutField[] =>
    fieldIds
      .split(/[,\s]+/)
      .map((id) => id.trim())
      .filter(Boolean)
      .map((id) => ({ field: id, title: id.toUpperCase(), value: '' }));

  const add = async (batch: ListItem[]) => {
    if (adding || !batch.length || !mediaCurrent()) return;
    setAdding(true);
    try {
      const picked = batch.map(item => kind === 'media'
        ? { kind, name: item.name, frames: item.frames, fps: item.fps, ...mediaKindOf(item.kind) }
        : { kind, name: item.name, fields: fieldsFor(item.name) ?? typedFields() });
      if (await onAdd(picked)) {
        setAdded(`Added ${batch.length} ${batch.length === 1 ? 'cue' : 'cues'}`);
        setSelected(current => new Set([...current].filter(name => !batch.some(item => item.name === name))));
      }
    } finally { setAdding(false); }
  };

  const addTyped = async () => {
    const name = typed.trim();
    if (!name || adding) return;
    setAdding(true);
    try {
      const item: PickerItem = kind === 'media' ? { kind, name, ...(mediaFilter && !(wanted && mediaFilter === 'movie') ? { mediaKind: mediaFilter } : {}) } : { kind, name, fields: fieldsFor(name) ?? typedFields() };
      if (await onAdd([item])) { setTyped(''); setAdded('Added 1 cue'); }
    } finally { setAdding(false); }
  };

  const cannotList = result && result.state !== 'ok';
  // CasparCG errors on a file name with spaces or letters outside plain ASCII (GOALS outcome 5), so
  // its media names are checked here, where a file is chosen. vMix plays such names.
  const checkNames = !vmix && kind === 'media';
  const listedNames = (items ?? []).map(item => item.name);
  const typedName = typed.trim();
  const typedRename = checkNames && typedName && !mediaNameSafe(typedName) ? safeMediaName(typedName, listedNames) : null;
  const filtered = (items ?? []).filter(item => item.kind !== 'folder' && (kind !== 'media' || !mediaFilter || item.kind?.toLowerCase() === mediaFilter || (!!wanted && mediaFilter === 'movie' && item.kind?.toLowerCase() === 'still')));
  const view = items ? folderView(filtered, folder) : null;
  const folders = vmix
    ? (items ?? []).filter(item => item.kind === 'folder').map(item => ({ name: item.name.slice(path ? path.length + 1 : 0), count: null }))
    : (view?.folders ?? []);
  const batchOrder = (batch: ListItem[]) => [...new Map(batch.map(item => [item.name, item])).values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const folderItems = batchOrder(filtered.filter(item => folder.every((part, i) => item.name.split('/')[i]?.toLowerCase() === part.toLowerCase())));
  const selectedItems = batchOrder(filtered.filter(item => selected.has(item.name)));
  const select = (name: string, shift: boolean) => {
    const names = view?.files.map(file => file.item.name) ?? [];
    const a = anchor.current ? names.indexOf(anchor.current) : -1;
    const b = names.indexOf(name);
    setSelected(current => {
      const next = new Set(current);
      if (shift && a >= 0 && b >= 0) names.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(value => next.add(value));
      else if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
    if (!shift) anchor.current = name;
  };

  return (
    <LibMenu open={open} onClose={onClose} triggerRef={triggerRef} surface="pd-picker" role="none" testid="playout-picker">
      {wanted && <p className="pd-unsent-note" data-testid="picker-wanted">Choose one file: {wanted}</p>}
      <div className="pd-picker-head">
        {vmix ? <strong>vMix media</strong> : <div className="pd-picker-tabs" role="tablist">
          <button role="tab" aria-selected={kind === 'template'} onClick={() => setKind('template')} data-testid="picker-templates">
            Templates
          </button>
          <button role="tab" aria-selected={kind === 'media'} onClick={() => setKind('media')} data-testid="picker-media">
            {mediaFilter === 'movie' ? 'Video' : mediaFilter === 'audio' ? 'Audio' : 'Media'}
          </button>
        </div>}
        <div className="spacer" />
        <button className="pd-icon" onClick={() => void refresh()} disabled={loading} title="Ask the server again" data-testid="picker-refresh">
          ⟳
        </button>
      </div>

      {loading && !items && (
        <p className="hint" data-testid="picker-loading">
          Asking the playout server…
        </p>
      )}

      {cannotList && (
        <p className="status-bad" data-testid="picker-error" data-state={result.state}>
          {result.detail}
        </p>
      )}

      {items && items.length === 0 && (
        <p className="hint" data-testid="picker-empty">
          {vmix ? 'No media in this folder.' : <>
            The server lists no {kind === 'template' ? 'templates' : 'media'}. Files go in its own
            {kind === 'template' ? ' template' : ' media'} folder, on the server machine.
          </>}
        </p>
      )}

      {(vmix || !!items?.length) && (
        <>
          {/* Where in the library this is, and the way back out. Each crumb is a button, so a
              deep folder is one click from any level above it. */}
          <nav className="pd-picker-path" aria-label="Folder" data-testid="picker-path">
            <button
              className="pd-icon"
              onClick={() => browse(folder.slice(0, -1))}
              disabled={folder.length === 0}
              title="Up one folder"
              aria-label="Up one folder"
              data-testid="picker-up"
            >
              ←
            </button>
            <button className="pd-picker-crumb" onClick={() => browse([])} aria-current={folder.length === 0 ? 'location' : undefined}>
              {kind === 'template' ? 'All templates' : 'All media'}
            </button>
            {folder.map((part, i) => (
              <span key={i} className="pd-picker-crumb-wrap">
                <span aria-hidden="true">/</span>
                <button
                  className="pd-picker-crumb"
                  onClick={() => browse(folder.slice(0, i + 1))}
                  aria-current={i === folder.length - 1 ? 'location' : undefined}
                  title={folder.slice(0, i + 1).join('/')}
                >
                  {part}
                </button>
              </span>
            ))}
          </nav>
          {view && <ul className="pd-picker-list" data-testid="picker-list">
            {folders.map((f) => (
              <li key={`dir:${f.name}`} className="pd-picker-row">
                <button
                  className="pd-picker-folder"
                  onClick={() => browse([...folder, f.name])}
                  title={[...folder, f.name].join('/')}
                  data-testid="picker-folder"
                  data-name={f.name}
                >
                  <span className="pd-picker-folder-icon" aria-hidden="true">
                    ▸
                  </span>
                  <span className="pd-picker-name">
                    <strong>{f.name}</strong>
                    <span className="muted">
                      {f.count === null ? 'folder' : `folder · ${f.count} ${f.count === 1 ? 'file' : 'files'}`}
                    </span>
                    {checkNames && !mediaNameSafe(f.name) && <span className="pd-picker-warn">{renameNote(safeMediaName(f.name, folders.map(other => other.name)))}</span>}
                  </span>
                </button>
              </li>
            ))}
            {view.files.map(({ item, leaf }) => {
              const renameTo = checkNames && !mediaNameSafe(leaf) ? safeLeafName(item.name, listedNames) : null;
              // A file of the same size listed beside it under the safe name, numbered or not, is
              // taken for its copy: the row points to it rather than offering another one.
              const plain = renameTo && safeMediaName(leaf).toLowerCase();
              const copiedAs = plain ? view.files.find(other => {
                const name = other.leaf.toLowerCase();
                return (name === plain || (name.startsWith(`${plain}_`) && /^\d+$/.test(name.slice(plain.length + 1)))) && other.item.bytes !== undefined && other.item.bytes === item.bytes;
              })?.leaf ?? null : null;
              return <PickerRow
                key={item.name}
                item={item}
                leaf={leaf}
                kind={kind}
                thumbnail={!vmix}
                known={kind === 'template' && !!fieldsFor(item.name)}
                renameTo={renameTo}
                copiedAs={copiedAs}
                copy={renameTo && !copiedAs && canCopy ? {
                  progress: copying?.name === item.name ? copying.progress : null,
                  busy: !!copying,
                  note: copyNote?.name === item.name ? copyNote.text : null,
                  start: () => void copyToSafe(item, renameTo),
                } : null}
                reveal={reveal === item.name}
                heavy={checkNames && mediaHeavy(item)}
                selected={selected.has(item.name)}
                disabled={adding || (vmix && loading)}
                onSelect={shift => select(item.name, shift)}
                onAdd={() => void add([item])}
              />;
            })}
          </ul>}
        </>
      )}

      <div className="pd-picker-bulk" data-testid="picker-bulk">
        <button disabled={adding || loading || !selectedItems.length} onClick={() => void add(selectedItems)} data-testid="picker-add-selected">Add selected ({selectedItems.length})</button>
        {!vmix && kind === 'media' && <button disabled={adding || loading || !folderItems.length} title="Add this folder and its subfolders as ordinary cues" onClick={() => void add(folderItems)} data-testid="picker-add-folder">Add folder ({folderItems.length})</button>}
        <button onClick={onClose} disabled={adding} data-testid="picker-done">Done</button>
      </div>
      {added && <p className="hint" role="status" data-testid="picker-added">{added}</p>}

      {/* The name box: the route that needs no list at all - for a server whose scanner is not
          running, and for an operator who knows the name. */}
      {!vmix && <div className="pd-picker-typed">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void addTyped();
          }}
          placeholder={kind === 'template' ? 'Or type a template name, e.g. FOLDER/NAME' : 'Or type a clip name'}
          spellCheck={false}
          data-testid="picker-typed"
        />
        {kind === 'template' && (
          <input
            value={fieldIds}
            onChange={(e) => setFieldIds(e.target.value)}
            title="The field ids the template takes: f0, f1, ... A template NoaCG exported brings its own; for any other, its FIELDS.md or its author names them."
            aria-label="Field ids"
            spellCheck={false}
            data-testid="picker-field-ids"
          />
        )}
        <button onClick={() => void addTyped()} disabled={!typed.trim() || adding} data-testid="picker-add-typed">
          ＋ Add
        </button>
      </div>}
      {typedRename && <p className="pd-picker-warn" data-testid="picker-typed-rename">{renameNote(typedRename)}</p>}
    </LibMenu>
  );
}

/**
 * One folder of a server library: the subfolders directly inside it (with how many files each
 * holds, all the way down) and the files that sit in it, each with the name it has THERE. The
 * server's names use `/` between folders on every platform (CasparCG normalises Windows
 * paths), and a name is matched case-insensitively because the server upper-cases it on some
 * builds and not others. Folders sort before files, each alphabetically, like a file manager.
 */
export function folderView(
  items: ListItem[],
  folder: string[],
): { folders: { name: string; count: number }[]; files: { item: ListItem; leaf: string }[] } {
  const prefix = folder.map((part) => part.toLowerCase());
  const folders = new Map<string, { name: string; count: number }>();
  const files: { item: ListItem; leaf: string }[] = [];
  for (const item of items) {
    const parts = item.name.split('/').filter(Boolean);
    if (parts.length <= prefix.length) continue;
    if (!prefix.every((part, i) => parts[i].toLowerCase() === part)) continue;
    const rest = parts.slice(prefix.length);
    if (rest.length === 1) {
      files.push({ item, leaf: rest[0] });
      continue;
    }
    const key = rest[0].toLowerCase();
    const entry = folders.get(key) ?? { name: rest[0], count: 0 };
    entry.count += 1;
    folders.set(key, entry);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  return {
    folders: [...folders.values()].sort((a, b) => byName(a.name, b.name)),
    files: files.sort((a, b) => byName(a.leaf, b.leaf)),
  };
}

function PickerRow({
  item,
  leaf,
  kind,
  thumbnail,
  known,
  renameTo,
  copiedAs,
  copy,
  reveal,
  heavy,
  onAdd,
  selected,
  disabled,
  onSelect,
}: {
  item: ListItem;
  /** The file's own name inside the folder being browsed; the full server name is the hover. */
  leaf: string;
  kind: 'template' | 'media';
  thumbnail: boolean;
  known: boolean;
  /** The safe name to suggest for this file's own name, or null when CasparCG can take it. */
  renameTo: string | null;
  /** The listed file taken for this one's safe copy: the same size under the plain safe name. */
  copiedAs: string | null;
  /** With a Bridge that can copy: the copy button, its progress while it runs (0 to 1), and why
   *  the last copy of this file failed. */
  copy: { progress: number | null; busy: boolean; note: string | null; start: () => void } | null;
  /** Just copied: scrolled into view. */
  reveal: boolean;
  /** A clip whose data rate is so high that it would play more reliably transcoded. */
  heavy: boolean;
  onAdd: () => void;
  selected: boolean;
  disabled: boolean;
  onSelect: (shift: boolean) => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const [thumb, setThumb] = useState<string | null | undefined>(undefined);

  // A thumbnail is asked for only once the row is on screen: a media folder can hold hundreds
  // of clips, and THUMBNAIL RETRIEVE is about 160 KB each.
  useEffect(() => {
    if (!thumbnail || kind !== 'media' || !ref.current) return;
    const el = ref.current;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      // The cache the monitors share (./serverThumbnail.ts), keyed by the server's timestamp.
      void serverThumbnail(item.name, item.changed).then((url) => setThumb(url));
    });
    io.observe(el);
    return () => io.disconnect();
  }, [item.name, item.changed, kind, thumbnail]);

  useEffect(() => {
    if (reveal) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [reveal]);

  const duration = clipLength(item);

  return (
    <li ref={ref} className="pd-picker-row" data-testid="picker-row" data-name={item.name}>
      <button className="pd-picker-select" aria-pressed={selected} disabled={disabled} onClick={e => onSelect(e.shiftKey)} title={`Select ${item.name}`} data-testid="picker-select">
      {thumbnail && kind === 'media' && (
        <span className="pd-picker-thumb" aria-hidden="true">
          {thumb ? <img src={thumb} alt="" /> : null}
        </span>
      )}
      <span className="pd-picker-name" title={item.name}>
        <strong>{leaf}</strong>
        <span className="muted">
          {kind === 'template' ? (known ? 'template · fields known from your library' : 'template') : `${item.kind}${duration ? ` · ${duration}` : ''}`}
        </span>
        {renameTo && <span className="pd-picker-warn" data-testid="picker-rename">{copiedAs ? `Use ${copiedAs}: a copy with a safe name is listed.` : renameNote(renameTo)}</span>}
        {copy?.note && <span className="pd-picker-warn" data-testid="picker-copy-problem">{copy.note}</span>}
        {heavy && <span className="pd-picker-warn" data-testid="picker-heavy" title={`About ${Math.round(mediaBitRate(item)! / 1e6)} Mbit/s. H.264, HEVC or ProRes 422 plays more smoothly.`}>Very large file: it may play more reliably transcoded.</span>}
      </span>
      {selected && <span aria-hidden="true">✓</span>}
      </button>
      <button onClick={onAdd} disabled={disabled} title={`Add ${item.name}`} data-testid="picker-add">
        ＋ Add
      </button>
      {/* On a line of its own under the name, so the button never squeezes it. */}
      {copy && renameTo && (<>
        <span className="pd-picker-break" aria-hidden="true" />
        <button className="pd-picker-copy" onClick={copy.start} disabled={disabled || copy.busy} title={`Copy this file to ${renameTo} beside it. The original stays.`} data-testid="picker-copy">
          {copy.progress === null ? `Copy as ${renameTo}` : `Copying ${Math.round(copy.progress * 100)}%`}
        </button>
      </>)}
    </li>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COMMAND } from '../../app/commandKey';
import type { SpxTemplate } from '../../model/types';
import type { EditorSession } from './session';
import { PreviewController } from './PreviewController';
import type { PreviewReply, RenderedPart } from './protocol';
import { useArtworkGesture, pointerPoint, type Handle } from './useArtworkGesture';
import { edgePoints, rotationKnob } from './transformGestures';
import { artworkText } from '../../blocks/artworkEdits';
import ArtworkTextEditor from './ArtworkTextEditor';
import { sameRevision, type Revision } from './session';
import { editorShortcutsLive } from '../spaceKey';
import { getTemplateParts } from '../../model/structure';
import { ASSET_DRAG_TYPE } from '../AssetsPanel';
import { IMAGE_ACCEPT } from '../../assets/fileImport';
import { useImageImport } from './useImageImport';
import { usePenGesture } from './usePenGesture';
import PathOverlay from './PathOverlay';
import GroupControls from './GroupControls';
import { groupHierarchy } from '../../blocks/editorGroups';
import ArrangementControls from './ArrangementControls';
import { arrangementDeltas, type Arrangement } from '../../blocks/arrangementGeometry';
import { arrangementTargets, translateArtwork } from './animationAuthoring';
import { useArtworkKeyboard } from './useArtworkKeyboard';

let inspectedController: PreviewController | null = null;
/** Read-only instrumentation entry point used by the acceptance harness. */
export function foundationDiagnostics() { return inspectedController; }
export function recordFoundationInput(kind: string) { inspectedController?.noteInput(kind); }

interface Props {
  template: SpxTemplate; sampleData: Record<string, string>; session: EditorSession;
  time: number; selection: string[]; select: (selector: string | null, toggle: boolean) => void;
  linked: boolean;
  groupScope: string | null; enterGroup: (selector: string) => void;
  setSelection: (selection: string[]) => void;
  openLayerMenu: (selector: string, x: number, y: number) => void;
  onAppearance: (appearance: Record<string, RenderedPart['appearance']>) => void;
  onDrawingSpace: (space: PreviewReply['drawingSpace']) => void;
  rootSelector?: string;
  connectPreview: (preview: PreviewController | null) => void;
  togglePlayback: () => void; pause: () => void;
  openAssets: () => void;
  pathEditing: string | null; onPathEditing: (selector: string | null) => void;
}
export default function Canvas({ template, sampleData, session, time, selection, select, linked, groupScope, enterGroup, setSelection, openLayerMenu, onAppearance, onDrawingSpace, rootSelector, connectPreview, togglePlayback, pause, openAssets, pathEditing, onPathEditing }: Props) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const controller = useRef<PreviewController | null>(null);
  const [status, setStatus] = useState({ pending: true, error: '', request: 0, generation: 0, source: 0 });
  const [parts, setParts] = useState<RenderedPart[]>([]);
  const [drawingSpace, setDrawingSpace] = useState<PreviewReply['drawingSpace']>(null);
  const image = useImageImport(session, !status.pending && status.source === session.version().source ? drawingSpace : null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState({ width: 800, height: 450 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [editing, setEditing] = useState<{ instance: string; selector: string; text: string; revision: Revision } | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const marqueeStart = useRef<{ instance: string; x: number; y: number; selection: string[]; additive: boolean; revision: Revision; hit?: string; moved: boolean } | null>(null);
  const clickSelection = useRef<string | null>(null);
  /** A double-click made while a change was being drawn, with the layer it was on. */
  const heldDoubleClick = useRef<{ x: number; y: number; selector: string } | null>(null);
  /** Whether the last two presses, newest first, were on a panel over the canvas. */
  const panelPresses = useRef([false, false]);
  const space = useRef(false);
  const spaceTap = useRef(false);
  const drag = useRef<{ x: number; y: number; pan: typeof pan } | null>(null);
  useEffect(() => {
    setEditing(null); setMarquee(null); marqueeStart.current = null;
    clickSelection.current = null; space.current = false; spaceTap.current = false; drag.current = null;
  }, [session]);
  const { width, height } = template.resolution;
  const fit = Math.max(0.01, Math.min((size.width - 80) / width, (size.height - 64) / height));
  const scale = fit * zoom;
  const hierarchy = useMemo(() => groupHierarchy(template), [template]);
  const visibleParts = parts.filter(part => (hierarchy.parent[part.selector] ?? null) === groupScope);
  const selected = parts.filter(part => selection.includes(part.selector));
  // One selected layer's transform handles (R1.2b.1): sides, the rotation knob outside the top side,
  // and its anchor. Composition pixels; screen sizes divide by the view scale.
  const single = selected.length === 1 && selected[0].corners?.length === 4 ? selected[0] : null;
  const edges = single ? edgePoints(single.corners!) : [];
  const turned = !!single && (Math.abs(single.corners![0].y - single.corners![1].y) > .01 || Math.abs(single.corners![0].x - single.corners![3].x) > .01);
  const knob = single ? rotationKnob(single.corners!, 24 / scale) : null;
  /** The handle under a point on the single selected layer: a corner, a side, then the rotation knob. */
  const handleAt = (p: { x: number; y: number }): Handle | null => {
    if (!single) return null;
    // Keep a draggable centre even when Fit makes a small layer narrower than the normal hit area:
    // measured on the layer's own sides, since a turned layer's bounds are wider than it is.
    const [c0, c1, , c3] = single.corners!, side = (q: { x: number; y: number }) => Math.hypot(q.x - c0.x, q.y - c0.y) * scale / 4;
    const radius = Math.min(8, ...[side(c1), side(c3)].filter(length => length > .01)), near = (q: { x: number; y: number }, r: number) => Math.hypot(q.x - p.x, q.y - p.y) * scale <= r;
    const corner = single.corners!.findIndex(q => near(q, radius));
    if (corner >= 0) return { kind: 'corner', index: corner };
    const edge = edges.findIndex(q => near(q, radius));
    if (edge >= 0) return { kind: 'edge', index: edge };
    return near(knob!.at, 8) ? { kind: 'rotate' } : null;
  };
  const containers = useMemo(() => {
    const doc = new DOMParser().parseFromString(template.html, 'text/html');
    const parts = getTemplateParts(template.html, template.fields, true);
    return new Set(parts.filter(part => parts.some(other => other !== part && doc.querySelector(part.selector)?.contains(doc.querySelector(other.selector) ?? null))).map(part => part.selector));
  }, [template.html, template.fields]);
  const gesture = useArtworkGesture(template, session, () => controller.current, linked, drawingSpace);
  const pathTarget = pathEditing && selection.length === 1 && selection[0] === pathEditing ? parts.find(p => p.selector === pathEditing) ?? null : null;
  const tool = pathTarget ? 'pen' : gesture.tool;
  const pen = usePenGesture(template, session, drawingSpace, pathTarget, scale, () => { gesture.setTool('select'); onPathEditing(null); });
  const getPreview = useCallback(() => controller.current, []);
  const keyboard = useArtworkKeyboard(template, session, parts, selection, time, getPreview, pause, !!status.error);
  const [alignReference, setAlignReference] = useState<{ selection: string; value: 'selection' | 'canvas' } | null>(null);
  const selectionKey = JSON.stringify(selection);
  const reference = alignReference?.selection === selectionKey ? alignReference.value : selection.length === 1 ? 'canvas' : 'selection';
  const [arrangementError, setArrangementError] = useState('');
  const arrange = (command: Arrangement) => {
    keyboard.cancel(); keyboard.clearError(); pen.cancel(); gesture.cancel(); pause(); setArrangementError('');
    try {
      const expected = session.version(), view = session.port.view();
      const targets = arrangementTargets(template, parts, selection, time, expected, view.cue);
      const deltas = arrangementDeltas(targets, command, reference === 'canvas' && command.kind === 'align' ? template.resolution : undefined);
      const operations = translateArtwork(template, targets, deltas, time);
      if (operations.length) {
        controller.current?.noteInput('commit');
        session.execute({ documentId: session.documentId, expected, transactionId: crypto.randomUUID(), operations });
      }
    } catch (cause) { setArrangementError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const pending = !status.error && (status.pending || status.source !== session.version().source);
  const parkedTime = useRef(time);
  const cue = session.port.view().cue;
  const parkedCue = useRef(cue);
  parkedCue.current = cue;
  parkedTime.current = time;
  const previousPathEditing = useRef(pathEditing);
  useEffect(() => {
    if (previousPathEditing.current === pathEditing) return;
    previousPathEditing.current = pathEditing;
    pen.cancel(); gesture.cancel();
    if (pathEditing) viewport.current?.focus();
  }, [pathEditing, pen, gesture]);

  useEffect(() => {
    const observer = new ResizeObserver(entries => {
      const rect = entries[0].contentRect;
      setSize({ width: rect.width, height: rect.height });
    });
    if (viewport.current) observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!iframe.current) return;
    let lastAppearance = '';
    const preview = new PreviewController(session.documentId, iframe.current, (reply, pending) => {
      if (reply === undefined) { setStatus(status => ({ ...status, pending })); return; }
      if (reply?.parts) setParts(reply.parts);
      if (reply?.parts) {
        const appearance = Object.fromEntries(reply.parts.map(p => [p.selector, p.appearance]));
        const key = JSON.stringify(appearance);
        if (key !== lastAppearance) { lastAppearance = key; onAppearance(appearance); }
      }
      if (reply?.drawingSpace) { setDrawingSpace(reply.drawingSpace); onDrawingSpace(reply.drawingSpace); }
      setStatus({ pending, error: reply?.kind === 'error' ? reply.message ?? 'Preview failed.' : '',
        request: reply?.requestId ?? 0, generation: reply?.generation ?? 0, source: reply?.revision.source ?? 0 });
    });
    controller.current = preview;
    connectPreview(preview);
    inspectedController = preview;
    return () => { connectPreview(null); preview.dispose(); if (inspectedController === preview) inspectedController = null; };
  }, [session, onAppearance, onDrawingSpace, connectPreview]);
  useEffect(() => {
    onDrawingSpace(null);
    void controller.current?.load(template, session.version(), sampleData, parkedTime.current, parkedCue.current).catch(error => {
      setStatus({ pending: false, error: String(error), request: 0, generation: 0, source: session.version().source });
    });
  }, [template, sampleData, session, onDrawingSpace]);
  useEffect(() => { controller.current?.seek(time, 'scrub', cue); }, [time, cue]);
  useEffect(() => { controller.current?.seek(parkedTime.current, 'selection', parkedCue.current); }, [selection]);

  const previousScope = useRef(groupScope);
  useEffect(() => {
    if (previousScope.current === groupScope) return;
    previousScope.current = groupScope;
    keyboard.cancel(); pen.cancel(); gesture.cancel();
    // Creation belongs to Composition. Do not leave a disabled drawing tool active in a group.
    if (groupScope && gesture.tool !== 'select' && gesture.tool !== 'anchor') gesture.setTool('select');
    marqueeStart.current = null; setMarquee(null); drag.current = null;
    space.current = false; spaceTap.current = false; setEditing(null);
  }, [groupScope, keyboard, pen, gesture]);

  /** What a double-click at a point opens: the smallest group there, else the smallest text layer. */
  const openableAt = (point: { x: number; y: number }) => {
    const present = new Set(getTemplateParts(template.html, template.fields, true).map(p => p.selector));
    const hits = visibleParts.filter(p => present.has(p.selector) && point.x >= p.x && point.x <= p.x + p.width && point.y >= p.y && point.y <= p.y + p.height)
      .sort((a, b) => a.width * a.height - b.width * b.height);
    return (hits.find(hit => hierarchy.groups.has(hit.selector)) ?? hits.find(hit => artworkText(template, hit.selector)))?.selector ?? null;
  };
  const open = (selector: string) => {
    gesture.cancel();
    if (hierarchy.groups.has(selector)) { enterGroup(selector); return; }
    select(selector, false);
    setEditing({ instance: session.instanceId, selector, text: artworkText(template, selector)!.text, revision: session.version() });
  };
  useEffect(() => {
    // The next press or key drops a held double-click, wherever it lands.
    const drop = () => { heldDoubleClick.current = null; };
    const press = (event: PointerEvent) => {
      drop();
      panelPresses.current = [!!(event.target as Element | null)?.closest?.('.ef-inline-text, .ef-stage-error'), panelPresses.current[0]];
    };
    window.addEventListener('pointerdown', press, true); window.addEventListener('keydown', drop, true);
    return () => { drop(); window.removeEventListener('pointerdown', press, true); window.removeEventListener('keydown', drop, true); };
  }, [session]);
  // Until the change is drawn the parts can be out of date, so the double-click waits for it. It
  // opens the layer only if that layer is still there: the change may have moved or removed it.
  useEffect(() => {
    const held = heldDoubleClick.current;
    if (!held || pending || gesture.active()) return;
    heldDoubleClick.current = null;
    if (!status.error && tool === 'select' && openableAt(held) === held.selector) open(held.selector);
  });

  return <section className="ef-canvas" data-group-scope={groupScope ?? undefined} aria-label="Graphic canvas">
    <div className="ef-toolbar">
      {(['select', 'anchor', 'text', 'rectangle', 'ellipse', 'pen'] as const).map(choice => <button key={choice} aria-pressed={tool === choice} disabled={!!groupScope && choice !== 'select' && choice !== 'anchor'}
        title={choice === 'select' ? 'Alt/Option-drag: duplicate. Alt/Option-click: cycle overlapping artwork.' : choice === 'anchor' ? 'Drag a layer’s anchor: the point it turns and scales about' : undefined}
        onClick={() => { pen.cancel(); gesture.cancel(); onPathEditing(null); gesture.setTool(choice); }} aria-label={choice + ' tool'}>{choice[0].toUpperCase() + choice.slice(1)}</button>)}
      <button aria-label="image tool" disabled={!!groupScope} onClick={() => { pen.cancel(); gesture.cancel(); onPathEditing(null); pause(); openAssets(); }}>Image</button>
      <button onClick={() => { pen.cancel(); gesture.cancel(); onPathEditing(null); pause(); imageInput.current?.click(); }} disabled={image.busy || !!groupScope}>Add image file…</button>
      <input hidden ref={imageInput} type="file" accept={IMAGE_ACCEPT} multiple data-testid="image-add-input" onChange={event => {
        const files = Array.from(event.target.files ?? []); event.target.value = '';
        void image.files(files, 'place').catch(() => {});
      }} />
      {groupScope && <span className="ef-muted">Add artwork in Composition</span>}
      <span className="ef-spacer" />
      <span className="ef-muted">{width} × {height}</span>
      <select aria-label="Canvas zoom" value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        {[0.5, 1, 1.5, 2, 4].map(value => <option key={value} value={value}>{value === 1 ? 'Fit' : Math.round(value * 100) + '% of Fit'}</option>)}
      </select>
      <button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>Fit</button>
    </div>
    <ArrangementControls count={selection.length} reference={reference}
      setReference={value => setAlignReference({ selection: selectionKey, value })} run={arrange}
      disabled={pending || !!status.error || tool !== 'select'} error={arrangementError || keyboard.error}>
      <GroupControls template={template} groups={hierarchy.groups} parts={parts} selection={selection} time={time} session={session}
        disabled={pending || !!status.error || tool !== 'select'} enter={enterGroup}
        cancel={() => { keyboard.cancel(); pen.cancel(); gesture.cancel(); pause(); onPathEditing(null); }} />
    </ArrangementControls>
    <div className="ef-viewport" ref={viewport} tabIndex={0} aria-label="Canvas selection and pan"
      data-testid="foundation-canvas" data-tool={tool} data-pending={pending} data-request={status.request} data-generation={status.generation}
      data-pose-time={parts[0]?.appearance?.time} data-pose-cue={parts[0]?.appearance?.cue ?? 'arriving'}
      onContextMenu={event => {
        if (pending || tool !== 'select' || pathEditing || (event.target as HTMLElement).closest('.ef-inline-text')) return;
        event.preventDefault(); pause(); keyboard.cancel(); gesture.cancel();
        const point = pointerPoint(event, size, pan, scale, width, height);
        const hits = visibleParts.filter(part => part.selector !== rootSelector && point.x >= part.x && point.x <= part.x + part.width && point.y >= part.y && point.y <= part.y + part.height)
          .sort((a, b) => Number(selection.includes(b.selector)) - Number(selection.includes(a.selector)) || a.width * a.height - b.width * b.height);
        const hit = hits[0]; if (!hit) return;
        if (!selection.includes(hit.selector)) select(hit.selector, false);
        openLayerMenu(hit.selector, event.clientX, event.clientY);
      }}
      onDragOver={event => {
        if (event.dataTransfer.types.includes('Files') || event.dataTransfer.types.includes(ASSET_DRAG_TYPE)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }
      }}
      onDrop={event => {
        const path = event.dataTransfer.getData(ASSET_DRAG_TYPE), files = Array.from(event.dataTransfer.files);
        if (!path && !files.length) return;
        event.preventDefault(); event.stopPropagation();
        if (groupScope) { setArrangementError('Add artwork in Composition, then group the selected layers.'); return; }
        pen.cancel(); gesture.cancel(); onPathEditing(null); pause();
        const point = pointerPoint(event, size, pan, scale, width, height);
        if (files.length) void image.files(files, 'place', point).catch(() => {});
        else { const asset = template.assets.find(a => a.path === path); if (asset) void image.place(asset, point); }
      }}
      onKeyDown={event => {
        if (!editorShortcutsLive(event.target)) return;
        if (event.target === event.currentTarget && tool === 'select' && selection.length &&
          (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
          event.preventDefault(); event.stopPropagation(); pause(); keyboard.cancel(); gesture.cancel();
          const box = event.currentTarget.getBoundingClientRect();
          openLayerMenu(selection[0], box.left + box.width / 2, box.top + box.height / 2); return;
        }
        if (event.target === event.currentTarget && event.key.startsWith('Arrow')) setArrangementError('');
        if (event.target === event.currentTarget && tool === 'select' && !gesture.active() && !marqueeStart.current && !drag.current && keyboard.down(event)) {
          event.preventDefault(); event.stopPropagation(); return;
        }
        if (tool === 'pen' && pen.key(event.key)) { event.preventDefault(); event.stopPropagation(); return; }
        if (event.code === 'Space' && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault(); event.stopPropagation(); space.current = true;
          spaceTap.current = !event.repeat;
        }
        if (event.key === 'Escape') {
          spaceTap.current = false;
          if (drag.current) { setPan(drag.current.pan); drag.current = null; }
          clickSelection.current = null;
          if (marqueeStart.current) { setSelection(marqueeStart.current.selection); marqueeStart.current = null; setMarquee(null); }
          else if (gesture.active() || gesture.tool !== 'select') gesture.cancel(); else select(null, false);
        }
      }}
      onKeyUp={event => {
        if (keyboard.up(event)) { event.preventDefault(); event.stopPropagation(); return; }
        if (event.code !== 'Space') return;
        const tapped = spaceTap.current;
        space.current = false; spaceTap.current = false;
        if (tapped && editorShortcutsLive(event.target)) { event.preventDefault(); event.stopPropagation(); togglePlayback(); }
      }}
      onBlur={() => { keyboard.blur(); space.current = false; spaceTap.current = false; }}
      onPointerDown={event => {
        if (gesture.active() || (event.target as HTMLElement).closest('.ef-inline-text, .ef-stage-error')) return;
        keyboard.cancel(); event.preventDefault(); pause();
        setEditing(null);
        clickSelection.current = null;
        // Taking the focus can finish an edit in a panel. The preview still shows the graphic without
        // it, so this press selects but moves nothing.
        const { source } = session.version();
        event.currentTarget.focus();
        const finished = session.version().source !== source;
        if (event.button === 1 || space.current) {
          spaceTap.current = false;
          event.preventDefault();
          drag.current = { x: event.clientX, y: event.clientY, pan };
          event.currentTarget.setPointerCapture(event.pointerId);
          return;
        }
        if (event.button !== 0 || pending || status.error) return;
        const { x, y } = pointerPoint(event, size, pan, scale, width, height);
        event.currentTarget.setPointerCapture(event.pointerId);
        if (tool === 'pen') { pen.begin({ x, y }); return; }
        if (gesture.tool !== 'select' && gesture.tool !== 'anchor') { gesture.begin({ x, y }); return; }
        const hits = visibleParts.filter(p => {
          // SVG geometry bounds omit stroke and can have zero height or width.
          const tolerance = p.pathMatrix ? 4 / scale : 0;
          return p.selector !== rootSelector && x >= p.x - tolerance && x <= p.x + p.width + tolerance && y >= p.y - tolerance && y <= p.y + p.height + tolerance;
        })
          .sort((a, b) => Number(selection.includes(b.selector)) - Number(selection.includes(a.selector)) || a.width * a.height - b.width * b.height || parts.indexOf(b) - parts.indexOf(a));
        if (gesture.tool === 'anchor') {
          // The Anchor tool drags the selected layer's anchor from on or near it, or from inside the
          // layer; elsewhere it selects the layer under the pointer without moving it.
          const onAnchor = single?.anchor && Math.hypot(single.anchor.x - x, single.anchor.y - y) * scale <= 10;
          if (single && (onAnchor || hits[0]?.selector === single.selector)) { if (!finished) gesture.begin({ x, y }, single, { kind: 'anchor' }); return; }
          select(hits[0]?.selector ?? null, false);
          return;
        }
        // What a click here picks. A selected layer comes first only for a drag, so a large one never
        // keeps the layers over it out of reach, and a full-frame box that paints nothing is empty space.
        const clicked = hits.filter(p => !p.empty).sort((a, b) => a.width * a.height - b.width * b.height || parts.indexOf(b) - parts.indexOf(a))[0]?.selector;
        const handle = handleAt({ x, y });
        if (handle) { if (!finished) gesture.begin({ x, y }, single!, handle); return; }
        const index = event.altKey ? (hits.findIndex(p => p.selector === selection[0]) + 1) % Math.max(1, hits.length) : 0;
        const additive = !event.altKey && (event.shiftKey || event.ctrlKey || event.metaKey);
        const hit = additive && hits.find(p => p.selector === clicked) || hits[0];
        if (!hit || ((containers.has(hit.selector) || hit.empty) && !selection.includes(hit.selector) && !event.altKey)) {
          marqueeStart.current = { instance: session.instanceId, x, y, selection: [...selection], additive, revision: session.version(), hit: clicked, moved: false };
          if (!additive) setSelection([]);
          return;
        }
        // Alt-click cycles the hit stack; crossing the drag threshold copies the selected roots.
        // Delay cycling until release so a cancelled copy gesture retains the original selection.
        if (event.altKey) clickSelection.current = hits[index]?.selector ?? null;
        if (additive || !selection.includes(hit.selector)) select(hit.selector, additive);
        // An empty name clears the selection.
        if (!additive && !event.altKey && selection.includes(hit.selector) && (selection.length > 1 || clicked !== hit.selector)) clickSelection.current = clicked ?? '';
        if (finished) { if (clickSelection.current !== null) select(clickSelection.current || null, false); return; }
        if (!additive) gesture.begin({ x, y }, hit, undefined, selection.includes(hit.selector) ? selected : [hit], event.altKey);
        // A layer that cannot be dragged still gives way to what was clicked.
        if (!gesture.active() && !event.altKey && clickSelection.current !== null) { select(clickSelection.current || null, false); clickSelection.current = null; }
      }}
      onDoubleClick={event => {
        // The first click may have closed the panel it was on, which leaves the second on the canvas.
        if (panelPresses.current.includes(true) || tool !== 'select') return;
        const point = pointerPoint(event, size, pan, scale, width, height), target = openableAt(point);
        if (!target) return;
        if (pending) heldDoubleClick.current = { ...point, selector: target }; else open(target);
      }}
      onPointerMove={event => {
        const start = marqueeStart.current;
        if (start) {
          if (start.instance !== session.instanceId || !sameRevision(start.revision, session.version())) { marqueeStart.current = null; setMarquee(null); return; }
          const p = pointerPoint(event, size, pan, scale, width, height);
          if (!start.moved && Math.hypot(p.x - start.x, p.y - start.y) * scale < 3) return;
          start.moved = true;
          const rect = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), width: Math.abs(p.x - start.x), height: Math.abs(p.y - start.y) };
          setMarquee(rect);
          const hits = visibleParts.filter(part => part.selector !== rootSelector && part.x >= rect.x && part.y >= rect.y && part.x + part.width <= rect.x + rect.width && part.y + part.height <= rect.y + rect.height).map(p => p.selector);
          setSelection([...new Set([...(start.additive ? start.selection : []), ...hits])]);
          return;
        }
        if (drag.current) setPan({ x: drag.current.pan.x + event.clientX - drag.current.x,
          y: drag.current.pan.y + event.clientY - drag.current.y });
        else if (tool === 'pen') pen.move(pointerPoint(event, size, pan, scale, width, height));
        else gesture.move(pointerPoint(event, size, pan, scale, width, height), event);
      }}
      onPointerUp={event => {
        if (tool === 'pen') pen.end();
        const start = marqueeStart.current;
        if (start?.instance === session.instanceId && start.hit && !start.moved && sameRevision(start.revision, session.version())) select(start.hit, start.additive);
        marqueeStart.current = null; setMarquee(null); drag.current = null;
        const moved = gesture.end(pointerPoint(event, size, pan, scale, width, height), event);
        if (moved === false && clickSelection.current !== null) select(clickSelection.current || null, false);
        clickSelection.current = null;
      }}
      onLostPointerCapture={() => { if (pen.pressed()) pen.cancel(); clickSelection.current = null; if (drag.current) setPan(drag.current.pan); drag.current = null; if (gesture.captured()) gesture.cancel(); if (marqueeStart.current) { setSelection(marqueeStart.current.selection); marqueeStart.current = null; setMarquee(null); } }}
      onPointerCancel={() => { pen.cancel(); onPathEditing(null); clickSelection.current = null; if (drag.current) setPan(drag.current.pan); drag.current = null; gesture.cancel(); if (marqueeStart.current) setSelection(marqueeStart.current.selection); marqueeStart.current = null; setMarquee(null); }}>
      <div className="ef-artboard" style={{ width, height,
        transform: 'translate(' + pan.x + 'px,' + pan.y + 'px) translate(-50%,-50%) scale(' + scale + ')' }}>
        <iframe ref={iframe} title="Foundation graphic preview" sandbox="allow-scripts"
          width={width} height={height} tabIndex={-1} />
        <svg className="ef-selection" width={width} height={height} aria-hidden="true">
          {marquee && <rect {...marquee} fill="var(--accent)" fillOpacity=".12" stroke="var(--accent)" strokeWidth={1 / scale} />}
          {selected.map(part => <rect key={part.selector} x={part.x} y={part.y} width={part.width}
            height={part.height} fill="none" stroke="var(--accent)" strokeWidth={1.5 / scale} {...part === single && turned ? { strokeOpacity: .35, strokeDasharray: 4 / scale } : {}} />)}
          {/* A turned layer's own outline, through its corners; its bounds stay faint behind it. */}
          {single && turned && <polygon points={single.corners!.map(p => p.x + ',' + p.y).join(' ')} fill="none" stroke="var(--accent)" strokeWidth={1.5 / scale} />}
          {/* Drawn before the corners, so the corner handles stay the last circles. */}
          {knob && tool === 'select' && <>
            <line x1={knob.from.x} y1={knob.from.y} x2={knob.at.x} y2={knob.at.y} stroke="var(--accent)" strokeWidth={1 / scale} />
            <circle data-rotate cx={knob.at.x} cy={knob.at.y} r={4.5 / scale} fill="var(--bg)" stroke="var(--accent)" strokeWidth={1.5 / scale} />
            {edges.map((p, i) => <circle key={i} data-edge={i} cx={p.x} cy={p.y} r={3 / scale} fill="var(--bg)" stroke="var(--accent)" strokeWidth={1.5 / scale} />)}
          </>}
          {single?.anchor && tool !== 'pen' && <g data-anchor transform={'translate(' + single.anchor.x + ' ' + single.anchor.y + ')'} stroke="var(--accent)" strokeWidth={(tool === 'anchor' ? 2 : 1.25) / scale} fill="none">
            <circle r={5 / scale} />
            <line x1={-9 / scale} x2={9 / scale} /><line y1={-9 / scale} y2={9 / scale} />
          </g>}
          {single && tool === 'select' && single.corners!.map((p, i) => <circle key={i} data-handle={i} cx={p.x} cy={p.y} r={4 / scale} fill="var(--accent)" stroke="var(--bg)" strokeWidth={1 / scale} />)}
          {tool === 'pen' && pen.overlay && <PathOverlay {...pen.overlay} scale={scale} />}
          {gesture.draft && drawingSpace && <rect x={gesture.draft.x} y={gesture.draft.y} width={gesture.draft.width} height={gesture.draft.height}
            transform={'matrix(' + drawingSpace.join(' ') + ')'} fill="color-mix(in srgb, var(--accent) 20%, transparent)" stroke="var(--accent)" strokeWidth={1 / scale} />}
        </svg>
      </div>
      {editing && editing.instance === session.instanceId && selection[0] === editing.selector && sameRevision(editing.revision, session.version()) && <div className="ef-inline-text">
        <ArtworkTextEditor selector={editing.selector} text={editing.text} session={session} close={() => setEditing(null)} autoFocus />
      </div>}
      {(status.pending || status.source !== session.version().source) && <span className="ef-stage-status" role="status">Preparing preview…</span>}
      {status.error && <div className="ef-stage-error" role="alert">{status.error}
        <button onClick={() => void controller.current?.load(template, session.version(), sampleData, time)}>Reload preview</button>
      </div>}
      {gesture.error && <div className="ef-stage-error" role="alert">{gesture.error}</div>}
      {image.error && <div className="ef-stage-error" role="alert">{image.error}</div>}
      {pen.error && <div className="ef-stage-error" role="alert">{pen.error}</div>}
    </div>
    <div className="ef-caption"><span>{selection.length ? selection.length + ' selected' : 'Select artwork or a timeline layer'}</span>
      <span>{tool === 'select' ? `Arrows: move · ${COMMAND}Arrows: resize · Shift: 10 px · Escape: cancel · Space: play/pause or drag to pan`
        : tool === 'pen' ? pathTarget ? 'Drag points or tangents · Select: whole layer · Escape: finish editing' : 'Click: corner · Drag: curve · First point: close · Enter: finish · Backspace: remove · Escape: cancel'
        : tool === 'anchor' ? 'Drag the anchor: the point the layer turns and scales about · Escape: cancel'
        : 'Click or drag to draw · Shift: square/circle · Escape: cancel'}</span></div>
  </section>;
}

import { FLOAT_STEP, onFlag, readTimeline, segmentAt, type TimelineView } from './timelineView';
import type { HistoryViews, DocumentView } from '../../model/authoringDocument';
import type { SpxTemplate } from '../../model/types';
import { round, type KeyRef } from '../../blocks/animEdit';
import { captureKeyClipboard, type ClipboardKey } from '../../blocks/editorAnimation';
import { applyOperations, type EditorOperation } from './operations';
import { sameWorkspaceValue } from '../../model/workspaceStage';

export interface Revision { source: number; assets: number }
export type ViewState = DocumentView;
export interface DocumentPort {
  read(): SpxTemplate;
  view(): ViewState;
  restore(view: ViewState): void;
  apply(template: SpxTemplate): void;
  undo(): void;
  redo(): void;
  subscribe(listener: () => void): () => void;
}
export interface OperationRequest {
  documentId: string;
  expected: Revision;
  transactionId: string;
  operations: EditorOperation[];
}
interface Receipt { before: SpxTemplate; after: SpxTemplate; beforeView: ViewState; afterView: ViewState }
interface Gesture { expected: Revision; view: ViewState }
export const sameRevision = (a: Revision, b: Revision) => a.source === b.source && a.assets === b.assets;
const assetEqual = (a: SpxTemplate, b: SpxTemplate) => a.assets.length === b.assets.length &&
  a.assets.every((asset, i) => asset.path === b.assets[i].path && asset.data === b.assets[i].data);

/** One session per document port; history snapshots remain owned by that port.
 * Blobs are immutable, so identity catches changed bytes synchronously. The preview
 * additionally hashes the bytes before declaring readiness. No scene is persisted. */
export class EditorSession {
  readonly instanceId = crypto.randomUUID();
  private current: SpxTemplate;
  private revision: Revision = { source: 1, assets: 1 };
  private ownWrite = false;
  private disposed = false;
  private past: Receipt[] = [];
  private future: Receipt[] = [];
  private transactions = new Map<string, string>();
  private gesture: Gesture | null = null;
  private clipboard: { revision: Revision; keys: ClipboardKey[] } | null = null;
  private disconnect: () => void;
  private historyHead = 0;
  private contextSequence = 0;
  private observedView: ViewState;
  constructor(readonly documentId: string, readonly port: DocumentPort,
    restored?: { past: SpxTemplate[]; future: SpxTemplate[]; views?: HistoryViews },
    private readonly changed?: () => void) {
    this.current = port.read();
    this.observedView = structuredClone(port.view());
    this.disconnect = port.subscribe(() => this.sync());
    if (restored) {
      const fallback = () => structuredClone(port.view());
      const views = restored.views;
      if (!views || views.past.length === restored.past.length && views.future.length === restored.future.length) {
        this.past = restored.past.map((before, i) => ({ before, after: restored.past[i + 1] ?? this.current,
          beforeView: views?.past[i]?.before ?? fallback(), afterView: views?.past[i]?.after ?? fallback() }));
        this.future = restored.future.map((after, i) => ({ before: restored.future[i + 1] ?? this.current, after,
          beforeView: views?.future[i]?.before ?? fallback(), afterView: views?.future[i]?.after ?? fallback() }));
      }
    }
  }
  historyViews(): HistoryViews {
    return structuredClone({ past: this.past.map(r => ({ before: r.beforeView, after: r.afterView })),
      future: this.future.map(r => ({ before: r.beforeView, after: r.afterView })) });
  }
  dispose() { this.disposed = true; this.gesture = null; this.clipboard = null; this.disconnect(); }
  version(): Revision { this.sync(); return { ...this.revision }; }
  private sync() {
    if (this.disposed) throw new Error('This document session is closed.');
    const next = this.port.read();
    const viewChanged = this.observeView(false);
    if (next === this.current) {
      if (viewChanged && !this.ownWrite) this.changed?.();
      return;
    }
    const assetChanged = !assetEqual(this.current, next);
    this.current = next;
    this.revision = { source: this.revision.source + 1, assets: this.revision.assets + Number(assetChanged) };
    if (!this.ownWrite) {
      this.historyHead++;
      this.gesture = null;
      this.past = [];
      this.future = [];
      if (viewChanged) this.changed?.();
    }
  }
  /** Observe even view-only notifications, including away-and-back selection changes. */
  observeView(publish = true): boolean {
    if (this.disposed) throw new Error('This document session is closed.');
    const view = this.port.view();
    if (sameWorkspaceValue(view, this.observedView)) return false;
    // Record before notifying: publication can synchronously inspect this session again.
    this.observedView = structuredClone(view);
    this.contextSequence++;
    if (publish && !this.ownWrite) this.changed?.();
    return true;
  }
  commandState() {
    const revision = this.version();
    return { revision, contextToken: this.instanceId + ':' + this.contextSequence,
      historyHead: this.historyHead, gestureActive: !!this.gesture,
      history: { undo: this.past.length, redo: this.future.length } };
  }
  private check(documentId: string, expected: Revision) {
    if (documentId !== this.documentId || !sameRevision(expected, this.version())) {
      throw new Error('The document changed. Inspect it again before applying this edit.');
    }
  }
  copyTimelineKeys(keys: readonly KeyRef[], rendered: TimelineView) {
    if (!keys.length) return;
    const revision = this.version();
    if (this.gesture) throw new Error('Finish or cancel the active gesture first.');
    this.clipboard = null;
    if (readTimeline(this.current) !== rendered) throw new Error('The timeline changed. Select the keys again.');
    this.clipboard = { revision, keys: captureKeyClipboard(this.current, keys) };
  }
  pasteTimelineKeys() {
    const current = this.version(), clipboard = this.clipboard;
    if (this.gesture) throw new Error('Finish or cancel the active gesture first.');
    if (!clipboard) throw new Error('Copy timeline keys before pasting.');
    if (!sameRevision(clipboard.revision, current)) {
      this.clipboard = null;
      throw new Error('The graphic changed. Copy its keys again.');
    }
    const view = readTimeline(this.current), { time, cue } = this.port.view();
    if (!view.data || !Number.isFinite(time) || time < 0 || time > view.duration + FLOAT_STEP ||
        cue !== undefined && !view.segments[cue]) throw new Error('Move the playhead inside an authored cue.');
    const { step } = segmentAt(view.segments, time, cue), segment = view.segments[step];
    const local = time - segment.start;
    if (local < -FLOAT_STEP || local > segment.duration + FLOAT_STEP) throw new Error('Move the playhead inside the destination cue.');
    const result = this.execute({ documentId: this.documentId, expected: clipboard.revision, transactionId: crypto.randomUUID(),
      operations: [{ kind: 'key.paste', keys: clipboard.keys, step, time: round(local * view.data.speed) }] });
    this.clipboard = { ...clipboard, revision: result.revision };
  }
  begin(expected = this.version()) {
    this.check(this.documentId, expected);
    if (this.gesture) throw new Error('Finish or cancel the active gesture first.');
    const gesture = { expected, view: structuredClone(this.port.view()) };
    this.gesture = gesture;
    return () => this.gesture === gesture;
  }
  preview(operations: EditorOperation[]) {
    if (!this.gesture) throw new Error('No active gesture.');
    this.check(this.documentId, this.gesture.expected);
    return applyOperations(this.current, operations, false);
  }
  cancel(restoreView = true) {
    if (!this.gesture) return;
    const view = this.gesture.view;
    this.gesture = null;
    if (restoreView) { this.port.restore(view); this.observeView(); }
  }
  execute(request: OperationRequest) {
    this.check(request.documentId, request.expected);
    if (!request.transactionId) throw new Error('A transaction identity is required.');
    const identity = JSON.stringify(request);
    if (this.transactions.has(request.transactionId)) throw new Error('This transaction was already submitted.');
    const patch = applyOperations(this.current, request.operations);
    if (!patch.diff.length) { this.cancel(); return { ...patch, revision: this.version() }; }
    const before = this.current;
    const beforeView = this.gesture?.view ?? structuredClone(this.port.view());
    this.ownWrite = true;
    try {
      this.port.apply(patch.template); this.sync();
      if (patch.identities && Object.keys(patch.identities).length) this.port.restore({ ...this.port.view(), selectedParts: this.port.view().selectedParts.map(selector => patch.identities![selector] ?? selector) });
      if (request.operations.some(op => op.kind === 'group.create' || op.kind === 'group.ungroup' || op.kind === 'layer.create' || op.kind === 'layer.duplicate' || op.kind === 'image.place' || op.kind === 'path.create' || op.kind === 'graphic.insert')) {
        this.port.restore({ ...this.port.view(), selectedParts: patch.changedTargets });
      }
      if (request.operations.some(op => op.kind === 'out.set')) this.port.restore({ ...this.port.view(), time: readTimeline(this.current).out, cue: undefined });
      // A new Step parks the playhead on its flag; a removed or moved one leaves the time and reads it arriving.
      const added = request.operations.find(op => op.kind === 'step.add');
      if (added?.kind === 'step.add') {
        const frame = Math.round(added.time * this.current.fps) / this.current.fps;
        this.port.restore({ ...this.port.view(), time: onFlag(readTimeline(this.current), frame), cue: undefined });
      }
      else if (request.operations.some(op => op.kind === 'step.delete' || op.kind === 'step.move')) this.port.restore({ ...this.port.view(), cue: undefined });
      if (request.operations.some(op => op.kind === 'layer.delete' || op.kind === 'folder.create')) this.port.restore({ ...this.port.view(), selectedParts: [] });
    } finally { this.ownWrite = false; }
    this.past = [...this.past, { before, after: this.current, beforeView, afterView: structuredClone(this.port.view()) }].slice(-30);
    this.future = [];
    this.historyHead++;
    this.gesture = null;
    this.transactions.set(request.transactionId, identity);
    this.observeView(false);
    this.changed?.();
    return { ...patch, revision: this.version() };
  }
  canUndo() { this.sync(); return this.past.length > 0; }
  canRedo() { this.sync(); return this.future.length > 0; }
  undo() { this.travel(false); }
  redo() { this.travel(true); }
  private travel(forward: boolean) {
    this.sync();
    this.cancel();
    const from = forward ? this.future : this.past;
    const receipt = from[from.length - 1];
    if (!receipt) return;
    this.ownWrite = true;
    try {
      if (forward) this.port.redo(); else this.port.undo();
      this.sync();
      this.port.restore(structuredClone(forward ? receipt.afterView : receipt.beforeView));
    } finally { this.ownWrite = false; }
    this.historyHead++;
    from.pop();
    (forward ? this.past : this.future).push(receipt);
    this.observeView(false);
    this.changed?.();
  }
}

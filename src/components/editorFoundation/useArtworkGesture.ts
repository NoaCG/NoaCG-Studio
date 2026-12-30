import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { SpxTemplate } from '../../model/types';
import { baseValues, type BaseValues, type Creation, type CreationKind } from '../../blocks/baseEdits';
import { sameRevision, type EditorSession, type Revision } from './session';
import { applyOperations, type EditorOperation } from './operations';
import type { PreviewController } from './PreviewController';
import type { PreviewReply, RenderedPart } from './protocol';
import { anchorAtPlayhead, authoredTransform, displayedBase, editAnchorAtPlayhead, editingPose, keysControl, requireCurrentPose } from './animationAuthoring';
import { requireScaleWritable } from '../../blocks/editorAnimation';
import { resizableTextBox } from '../../blocks/designLayout';
import { ownerOf, readTimeline } from './timelineView';
import { apply, centreOf, edgePoints, handleRatios, invert, localFrame, multiply, ownLinear, pivotShift, resizeBox, snapRotation, sweep, type Linear, type Point } from './transformGestures';

/** A screen vector in a parent's coordinates (the 2x2 part of `matrix`, which may carry a translation). */
export const inverseDelta = (matrix: number[], point: Point): Point =>
  apply(invert(matrix.slice(0, 4) as Linear, 'The artwork around this is scaled to nothing. Give it a scale above 0 first.'), point);
/** What a press on the selected layer grabbed (R1.2b.1): a corner or side scale handle (corners and
 *  sides numbered from the top-left, clockwise), the rotation handle, or the anchor (the Anchor tool). */
export type Handle = { kind: 'corner' | 'edge'; index: number } | { kind: 'rotate' } | { kind: 'anchor' };
type Tool = 'select' | 'anchor' | 'pen' | CreationKind;
type ResizeModifiers = { shiftKey: boolean; altKey: boolean };
interface Gesture {
  instance: string; expected: Revision; start: Point; operations: EditorOperation[]; moved: boolean;
  ownsGesture: () => boolean; contextToken: string;
  base?: BaseValues; part?: RenderedPart; handle?: Handle; creation?: Creation;
  members?: { base: BaseValues; part: RenderedPart }[];
  time: number; cue?: number; selection: string;
  duplicate?: boolean;
  copies?: { template: SpxTemplate; operations: EditorOperation[]; members: { base: BaseValues; part: RenderedPart }[] };
  /** The rotation handle's last pointer and the angle swept so far, unwrapped. */
  turn?: { last: Point; swept: number };
  /** Whether the preview shows this drag's draft rather than the source. */
  drafted?: boolean;
  svgText?: boolean;
  fixedEdge?: number;
  released?: boolean;
}
const centre = (part: RenderedPart) => part.corners ? centreOf(part.corners) : { x: part.x + part.width / 2, y: part.y + part.height / 2 };
/** The layer's own frame on screen, from its rendered corners. */
const frameOf = (part: RenderedPart) => localFrame(part.corners ?? [], part.appearance?.box ?? [0, 0]);
export function useArtworkGesture(template: SpxTemplate, session: EditorSession, preview: () => PreviewController | null,
  linked: boolean, drawingSpace: PreviewReply['drawingSpace']) {
  const [tool, setTool] = useState<Tool>('select');
  const [draft, setDraft] = useState<Creation | null>(null);
  const [error, setError] = useState('');
  const current = useRef<Gesture | null>(null);
  useEffect(() => {
    current.current = null; setDraft(null); setError('');
    return () => {
      if (current.current?.ownsGesture()) session.cancel(false);
      current.current = null;
    };
  }, [session]);
  /** Preview a move's operations; a move back to where the drag began (a Shift turn snapping to its
   *  start) shows the source again, once. */
  const show = (gesture: Gesture) => {
    preview()?.noteInput('drag');
    if (gesture.operations.length) { preview()?.previewTemplate(session.preview(gesture.operations).template, 'drag', gesture.copies?.members.map((member, index) => ({ source: gesture.members![index].part.selector, target: member.part.selector }))); gesture.drafted = true; }
    else if (gesture.drafted) { preview()?.previewTemplate(template); gesture.drafted = false; }
  };
  const cancel = (restoreView = true) => {
    const active = current.current?.instance === session.instanceId;
    if (active && current.current?.ownsGesture()) { session.cancel(restoreView); preview()?.previewTemplate(session.port.read(), 'cancel'); }
    current.current = null; setDraft(null);
    // Escape during an anchor drag ends the drag; the Anchor tool stays for the next one.
    if (!active && tool === 'anchor') setTool('select');
  };
  const begin = (point: Point, part?: RenderedPart, handle?: Handle, selected?: RenderedPart[], duplicate = false) => {
    setError('');
    try {
      const expected = session.version();
      const base = part ? baseValues(template, part.selector) : undefined;
      const { time, cue } = session.port.view();
      if (part) requireCurrentPose(part.appearance, time, expected, cue);
      const scaling = handle?.kind === 'corner' || handle?.kind === 'edge';
      // Animated Scale keys its own channels: refuse at the press where none can take the key.
      if (scaling && base?.scaleReason) requireScaleWritable(template, base.selector);
      if (scaling && base && (base.scaleX === 0 || base.scaleY === 0)) {
        throw new Error('This layer has a zero scale axis. Restore it with the numeric Scale controls first.');
      }
      if (handle?.kind === 'anchor' && base?.anchorReason) throw new Error(base.anchorReason);
      if (part && scaling) invert(frameOf(part));
      // A turn writes what typing a Rotation writes: try one degree now, so a refusal shows at the press.
      if (handle?.kind === 'rotate' && base && part) {
        const shown = displayedBase(base, editingPose(template, base.selector, part.appearance, time, part.appearance?.cue), 'rotation');
        const trial = authoredTransform(template, base.selector, base, part.appearance, { rotation: shown + 1 }, time);
        if (trial.length) applyOperations(template, trial, false);
      }
      if (base && part?.parent) inverseDelta(part.parent, { x: 0, y: 0 });
      const doc = new DOMParser().parseFromString(template.html, 'text/html');
      const members = selected?.filter(item => !selected.some(other => other !== item && doc.querySelector(other.selector)?.contains(doc.querySelector(item.selector) ?? null)))
        .map(part => { const base = baseValues(template, part.selector); inverseDelta(part.parent ?? [1, 0, 0, 1], { x: 0, y: 0 }); return { base, part }; });
      if (!base && (tool === 'select' || tool === 'anchor' || tool === 'pen')) return;
      if (!base && !drawingSpace) throw new Error('The drawing surface is not ready.');
      const local = drawingSpace ? inverseDelta(drawingSpace, { x: point.x - drawingSpace[4], y: point.y - drawingSpace[5] }) : point;
      const creation = !base && tool !== 'select' && tool !== 'anchor' && tool !== 'pen' ? { shape: tool, x: local.x, y: local.y, width: 160, height: 90 } : undefined;
      const svgText = scaling && cue === undefined && base?.mode === 'svg' ? doc.querySelector(base.target) : null;
      const ownsGesture = session.begin(expected);
      current.current = { instance: session.instanceId, expected, ownsGesture, contextToken: session.commandState().contextToken,
        start: point, operations: [], moved: false, base, part, handle, creation, members, time, cue, selection: JSON.stringify(session.port.view().selectedParts), duplicate,
        svgText: svgText?.localName === 'text' && !!svgText.id && doc.querySelectorAll('#' + CSS.escape(svgText.id)).length === 1,
        turn: handle?.kind === 'rotate' ? { last: point, swept: 0 } : undefined };
    } catch (cause) { setError(String(cause instanceof Error ? cause.message : cause)); }
  };
  const isCurrent = (gesture: Gesture) => {
    const view = session.port.view();
    if (gesture.instance === session.instanceId && sameRevision(gesture.expected, session.version()) && view.time === gesture.time && view.cue === gesture.cue && JSON.stringify(view.selectedParts) === gesture.selection) return true;
    cancel(false); setError('The document or selection changed. Start the gesture again.'); return false;
  };
  const move = (point: Point, modifiers: ResizeModifiers) => {
    const gesture = current.current;
    if (!gesture || gesture.released || !isCurrent(gesture)) return;
    try {
      const delta = { x: point.x - gesture.start.x, y: point.y - gesture.start.y };
      if (Math.hypot(delta.x, delta.y) < 2 && !gesture.moved) return;
      gesture.moved = true;
      if (gesture.members?.length && gesture.handle === undefined) {
        const constrained = modifiers.shiftKey ? Math.abs(delta.x) >= Math.abs(delta.y) ? { x: delta.x, y: 0 } : { x: 0, y: delta.y } : delta;
        if (gesture.duplicate && !gesture.copies) {
          let copied = template;
          const operations: EditorOperation[] = [], members: { base: BaseValues; part: RenderedPart }[] = [];
          for (const member of gesture.members) {
            const operation: EditorOperation = { kind: 'layer.duplicate', selector: member.part.selector };
            const patch = applyOperations(copied, [operation], false);
            const selector = patch.changedTargets[0];
            copied = patch.template; operations.push(operation);
            members.push({ base: baseValues(copied, selector), part: { ...member.part, selector } });
          }
          gesture.copies = { template: copied, operations, members };
        }
        const source = gesture.copies?.template ?? template;
        gesture.operations = [...(gesture.copies?.operations ?? []), ...(gesture.copies?.members ?? gesture.members).flatMap(({ base, part }) => {
          const change = inverseDelta(part.parent ?? [1, 0, 0, 1], constrained);
          // Each layer moves from the pose it edits: on a flag, a layer starting there from its departing cue's.
          const pose = editingPose(source, base.selector, part.appearance, gesture.time, part.appearance?.cue);
          return authoredTransform(source, base.selector, base, part.appearance, { x: displayedBase(base, pose, 'x') + change.x, y: displayedBase(base, pose, 'y') + change.y }, gesture.time);
        })];
        show(gesture);
        return;
      }
      if (gesture.creation && drawingSpace) {
        const change = inverseDelta(drawingSpace, delta);
        let w = change.x, h = change.y;
        if (modifiers.shiftKey && gesture.creation.shape !== 'text') {
          const side = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * side; h = Math.sign(h || 1) * side;
        }
        const geometry = { ...gesture.creation, x: gesture.creation.x + Math.min(0, w), y: gesture.creation.y + Math.min(0, h),
          width: Math.max(1, Math.abs(w)), height: Math.max(1, Math.abs(h)), box: gesture.creation.shape === 'text' };
        gesture.operations = [{ kind: 'layer.create', geometry }]; setDraft(geometry);
        return;
      }
      const originalBase = gesture.base!, part = gesture.part!, handle = gesture.handle;
      const pose = editingPose(template, originalBase.selector, part.appearance, gesture.time, part.appearance?.cue);
      const base = { ...originalBase, ...Object.fromEntries((['x', 'y', 'scaleX', 'scaleY', 'rotation'] as const).map(p => [p, displayedBase(originalBase, pose, p)])) };
      const anchor = part.anchor ?? centre(part);
      const box = handle?.kind === 'edge' ? resizableTextBox(template, originalBase.selector) : null;
      if (handle?.kind === 'rotate') {
        // Unwrapped: each move adds the angle swept since the last one, so two turns are 720.
        const turn = gesture.turn!;
        turn.swept += sweep(part.parent!, anchor, turn.last, point); turn.last = point;
        const turned = base.rotation + turn.swept;
        gesture.operations = authoredTransform(template, base.selector, originalBase, part.appearance, { rotation: modifiers.shiftKey ? snapRotation(turned) : turned }, gesture.time);
      } else if (handle?.kind === 'anchor') {
        // Only the pivot moves (owner, 2026-10-01). With Position unchanged it moves in the parent's
        // axes, so the pointer maps through the parent, as a Position drag does, and stays on it.
        const moved = inverseDelta(part.parent ?? [1, 0, 0, 1], delta);
        const from = anchorAtPlayhead(template, originalBase, part.appearance, gesture.time, gesture.cue);
        if (!from) throw new Error('Wait for the rendered anchor before editing it.');
        gesture.operations = editAnchorAtPlayhead(template, originalBase, from, { x: from.x + moved.x, y: from.y + moved.y }, gesture.time, gesture.cue);
      } else if (handle?.kind === 'edge' && box) {
        // A text box's side resizes it (owner, 2026-10-02): its letters keep their size and the
        // opposite side stays, measured in the box's own axes and design pixels.
        const unit = part.appearance?.unit ?? 1, origin = part.appearance?.origin ?? [box.width * unit / 2, box.height * unit / 2];
        const { size, shift } = resizeBox(frameOf(part).map(v => v * unit) as Linear, part.parent!, { x: box.width, y: box.height },
          { x: origin[0] / unit, y: origin[1] / unit }, !!originalBase.anchor, handle.index, delta);
        const round = (v: number) => Math.round(v * 1000) / 1000;
        gesture.operations = [{ kind: 'style.set', selector: originalBase.selector, values: { width: round(size.x), height: round(size.y) } }];
        if (Math.abs(shift.x) > 1e-6 || Math.abs(shift.y) > 1e-6) gesture.operations.push({ kind: 'base.set', selector: originalBase.selector, values: { x: round(originalBase.x + shift.x), y: round(originalBase.y + shift.y) } });
      } else if (handle && part.corners) {
        // Scale in the layer's own axes about the opposite corner or side, or the anchor with Alt. A keyed
        // scale is GSAP's, the innermost part of what renders, so its axes are the rendered sides. A base
        // scale is CSS scale, which turns with the layer's rotation but sits outside its own CSS transform
        // (a skew, or an SVG element's transform attribute): its axes are its parent's turned by the
        // layer's rotation (a placed text's box, by its base rotation only).
        const corner = handle.kind === 'corner', points = corner ? part.corners : edgePoints(part.corners);
        const pivot = modifiers.altKey ? anchor : points[(handle.index + 2) % 4];
        const view = readTimeline(template), owner = ownerOf(view, originalBase.selector);
        const keyed = keysControl(view.data, owner, 'scaleX', template) || keysControl(view.data, owner, 'scaleY', template);
        const frame = keyed ? frameOf(part) : multiply(part.parent!, ownLinear(originalBase.mode === 'placed' ? originalBase.rotation : base.rotation, 1, 1));
        const ratios = handleRatios(frame, points[handle.index], pivot, delta, corner ? 'xy' : handle.index % 2 ? 'x' : 'y', linked !== modifiers.shiftKey);
        const shift = pivotShift(part.parent!, frame, ratios, pivot, anchor);
        gesture.operations = authoredTransform(template, base.selector, originalBase, part.appearance, { x: base.x + shift.x, y: base.y + shift.y,
          scaleX: base.scaleX * ratios.x, scaleY: base.scaleY * ratios.y }, gesture.time);
        gesture.fixedEdge = undefined;
        const fixed = (handle.index + 2) % 4;
        const [first, second] = [part.corners[fixed], part.corners[(fixed + 1) % 4]];
        if (gesture.svgText && !corner && !keyed && !modifiers.altKey && linked === modifiers.shiftKey &&
            !keysControl(view.data, owner, 'x', template) && !keysControl(view.data, owner, 'y', template)) {
          const side = apply(invert(frame), { x: second.x - first.x, y: second.y - first.y });
          if (Math.abs(side[handle.index % 2 ? 'x' : 'y']) < .00001) gesture.fixedEdge = fixed;
        }
      } else {
        let change = inverseDelta(part.parent ?? [1, 0, 0, 1], delta);
        if (modifiers.shiftKey) change = Math.abs(change.x) >= Math.abs(change.y) ? { x: change.x, y: 0 } : { x: 0, y: change.y };
        gesture.operations = authoredTransform(template, base.selector, originalBase, part.appearance, { x: base.x + change.x, y: base.y + change.y }, gesture.time);
      }
      show(gesture);
    } catch (cause) { cancel(); setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const commit = (gesture: Gesture) => {
    try {
      if (gesture.creation && !gesture.moved) gesture.operations = [{ kind: 'layer.create', geometry: { ...gesture.creation,
        width: gesture.creation.shape === 'text' ? 320 : 120, height: gesture.creation.shape === 'text' ? 64 : 120, box: false } }];
      if (gesture.operations.length) {
        if (!gesture.released) preview()?.noteInput('commit');
        session.execute({ documentId: session.documentId, expected: gesture.expected, transactionId: crypto.randomUUID(), operations: gesture.operations });
      } else session.cancel();
    } catch (cause) { preview()?.previewTemplate(template, 'cancel'); session.cancel(); setError(cause instanceof Error ? cause.message : String(cause)); }
    current.current = null; setDraft(null);
    return gesture.moved;
  };
  const settleFixedEdge = async (gesture: Gesture, edge: number, operation: Extract<EditorOperation, { kind: 'base.set' }>, controller: PreviewController) => {
    try {
      const candidate = session.preview(gesture.operations).template;
      if (candidate.html !== template.html || candidate.js !== template.js) { commit(gesture); return; }
      const reply = await controller.measureDraft(candidate);
      if (current.current !== gesture) return;
      if (!gesture.ownsGesture()) {
        controller.restoreMeasuredDraft(reply);
        current.current = null;
        return;
      }
      if (session.commandState().contextToken !== gesture.contextToken || !isCurrent(gesture)) {
        if (current.current === gesture) cancel(false);
        return;
      }
      const measured = reply?.parts?.find(part => part.selector === operation.selector);
      const after = measured?.corners, before = gesture.part?.corners;
      if (!after || !before || !measured?.parent) throw new Error('The preview could not measure the fixed edge. Resize again.');
      requireCurrentPose(measured.appearance, gesture.time, gesture.expected, gesture.cue);
      // Chromium can change hinted glyph bounds when text is scaled. Center both ends of
      // the fixed side on their original position, using the draft's real rendering.
      const next = (edge + 1) % 4;
      const correction = inverseDelta(measured.parent, {
        x: (before[edge].x - after[edge].x + before[next].x - after[next].x) / 2,
        y: (before[edge].y - after[edge].y + before[next].y - after[next].y) / 2,
      });
      const base = baseValues(candidate, operation.selector);
      if (Math.hypot(correction.x, correction.y) > .001) {
        const adjusted: EditorOperation[] = [{ ...operation, values: { ...operation.values, x: base.x + correction.x, y: base.y + correction.y } }];
        const validated = session.preview(adjusted).template;
        if (validated.html === candidate.html && validated.js === candidate.js) gesture.operations = adjusted;
      }
      commit(gesture);
    } catch (cause) {
      if (current.current !== gesture) return;
      cancel(false);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const end = (point: Point, modifiers: ResizeModifiers) => {
    const gesture = current.current;
    if (!gesture || gesture.released || !isCurrent(gesture)) return;
    if (gesture.svgText && gesture.handle?.kind === 'edge' && gesture.moved) move(point, modifiers);
    if (current.current !== gesture) return;
    const [operation] = gesture.operations;
    const controller = preview();
    if (gesture.fixedEdge !== undefined && gesture.operations.length === 1 && operation?.kind === 'base.set' && controller) {
      controller.noteInput('commit');
      gesture.released = true;
      void settleFixedEdge(gesture, gesture.fixedEdge, operation, controller);
      return true;
    }
    return commit(gesture);
  };
  return { tool, setTool, draft, error, begin, move, end, cancel, active: () => !!current.current, captured: () => !!current.current && !current.current.released };
}

export function pointerPoint(event: MouseEvent, size: { width: number; height: number }, pan: Point, scale: number, width: number, height: number): Point {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: (event.clientX - box.left - size.width / 2 - pan.x) / scale + width / 2,
    y: (event.clientY - box.top - size.height / 2 - pan.y) / scale + height / 2 };
}

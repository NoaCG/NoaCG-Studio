import { editComposition, type CompositionValues } from '../../blocks/compositionEdits';
import { applyDocumentBrand } from '../../model/brandApplication';
import type { SavedLook } from '../../model/packets';
import type { SpxTemplate } from '../../model/types';
import { getTemplateParts } from '../../model/structure';
import { publicTextDefaults } from '../../blocks/publicTextDefaults';
import { readOrganization, writeOrganization } from '../../model/editorOrganization';
import { locateAnimData, losslessAnimData, parseAnimData, serializeAnimData, spliceAnimData } from '../../blocks/animData';
import { applySound, type SoundOperation } from '../../blocks/soundEdit';
import { addStep, layerPress, setKeyframe, setLayerActivation } from '../../blocks/animEdit';
import { createArtwork, editBase, type BasePatch, type Creation } from '../../blocks/baseEdits';
import { editArtworkText, editArtworkStyle, editArtworkMetadata, type ArtworkStyle } from '../../blocks/artworkEdits';
import { changeArtworkLayer, reorderArtwork } from '../../blocks/artworkLayers';
import { applyAnimation, applyKeyEase, applyKeyMove, applyKeyPaste, type AnimationOperation, type KeyEaseOperation, type KeyMoveOperation, type KeyPasteOperation } from '../../blocks/editorAnimation';
import { applyOut, type OutOperation } from '../../blocks/editorOut';
import { applyEditorLoop, type LoopOperation } from '../../blocks/editorLoops';
import { usesAuthoredLoops } from '../../blocks/animLoopTiming';
import { applyStep, type StepOperation } from '../../blocks/editorSteps';
import { commitSvgIdentity } from '../../blocks/svgIdentity';
import { importAssets, placeGraphicImage, removeUnusedAsset, renameGraphicAsset, replaceGraphicImage } from '../../blocks/editorImages';
import type { AssetFile } from '../../model/types';
import { createPath, editPath, editPathPaint, type PathPaint } from '../../blocks/editorPaths';
import { applyGroup, type GroupOperation } from '../../blocks/editorGroups';
import { applyOrganization, assetBinDirs, reconcileOrganization, type OrganizationOperation } from '../../blocks/editorOrganization';
import type { PathGeometry } from '../../blocks/pathGeometry';
import type { TemplateVariant } from '../../model/wizard';
import { insertTemplateGraphic, type InsertPlacement } from '../../blocks/templateInsert';
import { hasLiveData, liveDataBlock, stripLiveData } from '../../control/liveData';
import { writeAnimData } from '../../templates/shared/animRuntime';
import { spxSteps } from '../../blocks/animMachine';
import { replaceDefinitionInHtml } from '../../model/spxDefinition';
import { setLookEntrance, type LookEntrance } from '../../blocks/behaviourLook';

/** Bounded source operations. New tools extend this registry, never mutate their own scene. */
export type EditorOperation =
  | { kind: 'brand.apply'; look: SavedLook }
  | { kind: 'look.entrance'; selector: string; entrance: LookEntrance | '' }
  | { kind: 'graphic.insert'; variant: TemplateVariant; placement: InsertPlacement; steps: boolean }
  | { kind: 'graphic.activation'; selector: string; press: number }
  | { kind: 'liveData.set'; csvUrl: string; pollSeconds: number }
  | { kind: 'liveData.remove' }
  | OrganizationOperation
  | GroupOperation
  | SoundOperation
  | AnimationOperation
  | KeyEaseOperation
  | KeyMoveOperation
  | KeyPasteOperation
  | OutOperation
  | LoopOperation
  | StepOperation
  | { kind: 'path.create'; geometry: PathGeometry; time: number }
  | { kind: 'path.edit'; selector: string; geometry: PathGeometry }
  | { kind: 'path.paint'; selector: string; values: PathPaint }
  | { kind: 'asset.import'; assets: AssetFile[] }
  | { kind: 'asset.move'; from: string; to: string }
  | { kind: 'asset.delete'; path: string }
  | { kind: 'image.place'; assetPath: string; geometry: { x: number; y: number; width: number; height: number }; time: number }
  | { kind: 'image.replace'; selector: string; assetPath: string; box?: { width: number; height: number } }
  | { kind: 'key.set'; selector: string; step: number; property: string; time: number; value: number }
  | { kind: 'composition.set'; values: Partial<CompositionValues> }
  | { kind: 'base.set'; selector: string; values: BasePatch }
  | { kind: 'text.set'; selector: string; text: string }
  | { kind: 'field.default'; fieldId: string; text: string }
  | { kind: 'style.set'; selector: string; values: ArtworkStyle }
  | { kind: 'layer.rename'; selector: string; label: string }
  | { kind: 'layer.visibility'; selector: string; hidden: boolean }
  | { kind: 'layer.duplicate' | 'layer.delete'; selector: string }
  | { kind: 'layer.reorder'; selector: string; direction: 'forward' | 'backward' }
  | { kind: 'layer.create'; geometry: Creation };
export interface OperationPatch {
  template: SpxTemplate;
  changedTargets: string[];
  identities?: Record<string, string>;
  diff: { file: 'html' | 'css' | 'js' | 'assets' | 'brand'; before: string; after: string }[];
}

// Compare JSON content irrespective of property order. Refuse fields the current writer
// cannot retain; a future/foreign data extension must never disappear in a visual edit.
function ordered(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(ordered).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => JSON.stringify(k) + ':' + ordered(v)).join(',') + '}';
  return JSON.stringify(value);
}

export function applyOperations(template: SpxTemplate, operations: EditorOperation[], committed = true): OperationPatch {
  if (!operations.length || operations.length > 1000) throw new Error('Provide a bounded, nonempty operation batch.');
  // Inspection/drafts never mint identities, and neither does an unchanged edit.
  if (committed && operations.some(op => 'selector' in op && op.selector.startsWith('body:nth-of-type('))) {
    const draft = applyOperations(template, operations, false);
    if (!draft.diff.length) return draft;
  }
  let next = template;
  const targets = new Set<string>();
  const identities: Record<string, string> = {};
  for (let operation of operations) {
    if (committed && (operation.kind === 'group.create' || operation.kind === 'folder.create' || operation.kind === 'folder.move')) {
      const originals = operation.kind === 'group.create' ? operation.selectors : operation.members;
      const selectors = originals.map(original => {
        if (original.startsWith('folder:')) return original;
        const identity = commitSvgIdentity(next, original); next = identity.template;
        if (identity.selector !== original) identities[original] = identity.selector;
        return identity.selector;
      });
      operation = operation.kind === 'group.create' ? { ...operation, selectors } : { ...operation, members: selectors };
      next = reconcileOrganization(template, next, identities);
    }
    if (committed && 'selector' in operation && operation.kind !== 'look.entrance') {
      const original = operation.selector;
      const identity = identities[original] ? { template: next, selector: identities[original] } : commitSvgIdentity(next, original);
      next = identity.template;
      if (identity.selector !== original) identities[original] = identity.selector;
      operation = { ...operation, selector: identity.selector };
    }
    if (operation.kind === 'brand.apply') {
      next = applyDocumentBrand(next, operation.look);
    } else if (operation.kind === 'look.entrance') {
      next = setLookEntrance(next, operation.selector, operation.entrance); targets.add(operation.selector);
    } else if (operation.kind === 'loop.set') {
      next = applyEditorLoop(next, operation); targets.add(operation.selector);
    } else if (operation.kind === 'graphic.insert') {
      if (!losslessAnimData(next.js)) throw new Error('This graphic’s animation holds something the editor does not know, so this change is not possible here. The graphic stays as it is.');
      const result = insertTemplateGraphic(next, operation.variant, operation);
      if ('error' in result) throw new Error(result.error);
      next = result.template; targets.add(result.selector);
    } else if (operation.kind === 'graphic.activation') {
      let data = losslessAnimData(next.js);
      const document = new DOMParser().parseFromString(next.html, 'text/html');
      const node = document.querySelector(operation.selector);
      if (!data || !node?.matches('[data-gfx][id^="gfx-"]') || !Number.isInteger(operation.press) || operation.press < -1 || operation.press > data.steps.length - 2) {
        throw new Error('Choose an inserted graphic and an appearance step. The graphic stays as it is.');
      }
      if (operation.press === data.steps.length - 2) {
        const extended = addStep(data);
        if (!extended) throw new Error('This appearance step cannot be added safely. The graphic stays as it is.');
        data = extended;
      }
      const from = layerPress(data, operation.selector);
      if (from !== operation.press) {
        const source = data.steps[from + 1], destination = data.steps[operation.press + 1];
        // Moving the container's reveal alone leaves its children's entrance on the old cue.
        // Carry that entrance intact, refusing a collision instead of overwriting another beat.
        const children = [...new Set([...Object.keys(source.layers), ...Object.keys(source.loops ?? {})])].filter(selector => {
          const matches = [...document.querySelectorAll(selector)];
          return selector !== operation.selector && matches.length > 0 && matches.every(child => node.contains(child));
        });
        for (const selector of children) {
          if (destination.layers[selector] || destination.loops?.[selector] || source.spans?.[selector] || destination.spans?.[selector]) throw new Error('This entrance overlaps authored motion or visibility in that step. The graphic stays as it is.');
          const tracks = source.layers[selector];
          if (tracks) {
            destination.layers[selector] = tracks; delete source.layers[selector];
            destination.duration = Math.max(destination.duration, ...Object.values(tracks).flat().map(key => key.time));
          }
          if (source.loops?.[selector]) {
            (destination.loops ??= {})[selector] = source.loops[selector]; delete source.loops[selector];
            if (!Object.keys(source.loops).length) delete source.loops;
          }
        }
        const changed = setLayerActivation(data, operation.selector, operation.press, 'rise');
        const js = changed && writeAnimData(next.js, changed);
        if (!changed || !js) throw new Error('This appearance cannot be changed safely. The graphic stays as it is.');
        const settings = { ...next.settings, steps: String(spxSteps(changed)) };
        next = { ...next, js, settings, html: replaceDefinitionInHtml(next.html, settings, next.fields) };
      }
      targets.add(operation.selector);
    } else if (operation.kind === 'liveData.set') {
      const url = new URL(operation.csvUrl);
      if (!['http:', 'https:'].includes(url.protocol) || !Number.isFinite(operation.pollSeconds) || operation.pollSeconds < 1) throw new Error('Use a published CSV URL and a polling interval of at least one second.');
      next = { ...next, js: stripLiveData(next.js).trimEnd() + '\n\n' + liveDataBlock({ ...operation, fields: next.fields }) };
    } else if (operation.kind === 'liveData.remove') {
      if (hasLiveData(next.js)) next = { ...next, js: stripLiveData(next.js) };
    } else if (operation.kind === 'folder.create' || operation.kind === 'folder.rename' || operation.kind === 'folder.remove' || operation.kind === 'folder.move' || operation.kind === 'folder.reorder' || operation.kind === 'bin.create' || operation.kind === 'bin.rename' || operation.kind === 'bin.remove') {
      next = applyOrganization(next, operation);
    } else if (operation.kind === 'group.create' || operation.kind === 'group.ungroup' || operation.kind === 'group.move' || operation.kind === 'group.trim') {
      const before = next, result = applyGroup(next, operation);
      const replacement = operation.kind === 'group.create' ? { from: operation.selectors, to: result.targets }
        : operation.kind === 'group.ungroup' ? { from: [operation.selector], to: result.targets } : undefined;
      next = reconcileOrganization(before, result.template, identities, replacement); result.targets.forEach(target => targets.add(target));
    } else if (operation.kind === 'path.create') {
      const result = createPath(next, operation.geometry, operation.time); next = result.template; targets.add(result.selector);
    } else if (operation.kind === 'path.edit') {
      next = editPath(next, operation.selector, operation.geometry); targets.add(operation.selector);
    } else if (operation.kind === 'path.paint') {
      next = editPathPaint(next, operation.selector, operation.values); targets.add(operation.selector);
    } else if (operation.kind === 'sound.set') {
      next = applySound(next, operation);
    } else if (operation.kind === 'asset.import') {
      next = importAssets(next, operation.assets).template;
    } else if (operation.kind === 'asset.move') {
      const organization = readOrganization(next), before = next;
      organization.bins = assetBinDirs(next, organization);
      next = renameGraphicAsset(next, operation.from, operation.to);
      if (next !== before) next = writeOrganization(next, organization);
    } else if (operation.kind === 'asset.delete') {
      const organization = readOrganization(next);
      organization.bins = assetBinDirs(next, organization);
      next = removeUnusedAsset(next, operation.path);
      next = writeOrganization(next, organization);
    } else if (operation.kind === 'image.place') {
      const result = placeGraphicImage(next, operation.assetPath, operation.geometry, operation.time);
      next = result.template; targets.add(result.selector);
    } else if (operation.kind === 'image.replace') {
      next = replaceGraphicImage(next, operation.selector, operation.assetPath, operation.box); targets.add(operation.selector);
    } else if (operation.kind === 'out.set' || operation.kind === 'out.reverse') {
      next = applyOut(next, operation);
    } else if (operation.kind === 'step.add' || operation.kind === 'step.rename' || operation.kind === 'step.delete' || operation.kind === 'step.move') {
      next = applyStep(next, operation);
    } else if (operation.kind === 'animation.key' || operation.kind === 'layer.move' || operation.kind === 'layer.trim') {
      next = applyAnimation(next, operation); targets.add(operation.selector);
    } else if (operation.kind === 'key.ease') {
      next = applyKeyEase(next, operation); operation.keys.forEach(key => targets.add(key.selector));
    } else if (operation.kind === 'key.move') {
      next = applyKeyMove(next, operation); operation.keys.forEach(key => targets.add(key.selector));
    } else if (operation.kind === 'key.paste') {
      next = applyKeyPaste(next, operation); operation.keys.forEach(key => targets.add(key.artwork));
    } else if (operation.kind === 'composition.set') {
      next = editComposition(next, operation.values); getTemplateParts(next.html, next.fields, true).forEach(part => targets.add(part.selector));
    } else if (operation.kind === 'base.set') {
      next = editBase(next, operation.selector, operation.values); targets.add(operation.selector);
    } else if (operation.kind === 'layer.create') {
      const result = createArtwork(next, operation.geometry); next = result.template; targets.add(result.selector);
    } else if (operation.kind === 'field.default') {
      next = publicTextDefaults(next).write(operation.fieldId, operation.text); targets.add('#' + operation.fieldId);
    } else if (operation.kind === 'text.set') {
      next = editArtworkText(next, operation.selector, operation.text); targets.add(operation.selector);
    } else if (operation.kind === 'style.set') {
      next = editArtworkStyle(next, operation.selector, operation.values); targets.add(operation.selector);
    } else if (operation.kind === 'layer.rename' || operation.kind === 'layer.visibility') {
      next = editArtworkMetadata(next, operation.selector, operation.kind === 'layer.rename' ? { label: operation.label } : { hidden: operation.hidden }); targets.add(operation.selector);
    } else if (operation.kind === 'layer.duplicate' || operation.kind === 'layer.delete') {
      const result = changeArtworkLayer(next, operation.selector, operation.kind === 'layer.duplicate' ? 'duplicate' : 'delete');
      next = result.template; targets.add(result.selector);
    } else if (operation.kind === 'layer.reorder') {
      next = reorderArtwork(next, operation.selector, operation.direction); targets.add(operation.selector);
    } else if (operation.kind === 'key.set') {
      next = applyKeyOperations(next, [operation]).template; targets.add(operation.selector);
    } else throw new Error('Unknown editor operation.');
  }
  if (operations.some(op => op.kind === 'layer.delete' || op.kind === 'layer.duplicate') || Object.keys(identities).length) next = reconcileOrganization(template, next, identities);
  const diff: OperationPatch['diff'] = (['html', 'css', 'js'] as const)
    .filter(file => template[file] !== next[file]).map(file => ({ file, before: template[file], after: next[file] }));
  if (template.assets.length !== next.assets.length || template.assets.some((asset, i) => asset.path !== next.assets[i]?.path || asset.data !== next.assets[i]?.data)) {
    diff.push({ file: 'assets', before: template.assets.map(a => a.path).join('\n'), after: next.assets.map(a => a.path).join('\n') });
  }
  if (JSON.stringify(template.brandApplication) !== JSON.stringify(next.brandApplication)) diff.push({ file: 'brand', before: JSON.stringify(template.brandApplication) ?? '', after: JSON.stringify(next.brandApplication) ?? '' });
  return { template: next, changedTargets: [...targets], identities, diff };
}

function applyKeyOperations(template: SpxTemplate, operations: Extract<EditorOperation, { kind: 'key.set' }>[]): OperationPatch {
  const location = locateAnimData(template.js);
  let data = parseAnimData(template.js);
  if (!data || !location) throw new Error('This graphic moves with its own code, so its motion cannot be edited here. The graphic stays as it is.');
  const original = template.js.slice(location.start, location.end);
  if (ordered(JSON.parse(original)) !== ordered(JSON.parse(serializeAnimData(data)))) {
    throw new Error('This graphic’s animation holds something the editor does not know.');
  }
  const parts = new Set(getTemplateParts(template.html, template.fields, true).map(p => p.selector));
  const changedTargets = new Set<string>();
  for (const operation of operations) {
    if (operation.kind !== 'key.set') throw new Error('Unknown editor operation.');
    const { selector, step, property, time, value } = operation;
    const track = data.steps[step]?.layers[selector]?.[property];
    // R1.0 proves an existing numeric track. Creation/base/arming belong to R1.1.
    if (!Number.isInteger(step) || !parts.has(selector) || !track?.length ||
        !['x', 'y', 'scaleX', 'scaleY', 'rotation', 'opacity'].includes(property) ||
        track.some(k => typeof k.value !== 'number') ||
        !Number.isFinite(value) || !Number.isFinite(time) || time < 0 ||
        time > data.steps[step].duration || (property === 'opacity' && (value < 0 || value > 1))) {
      throw new Error('The target, numeric property, value or stored time is unsupported.');
    }
    data = setKeyframe(data, step, selector, property, time, value);
    changedTargets.add(selector);
  }
  const js = usesAuthoredLoops(data) ? writeAnimData(template.js, data) : spliceAnimData(template.js, data);
  if (js === null) throw new Error('The animation region changed. Inspect the source again.');
  return { template: { ...template, js }, changedTargets: [...changedTargets],
    diff: js === template.js ? [] : [{ file: 'js', before: template.js, after: js }] };
}

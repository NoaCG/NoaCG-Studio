import JSZip from 'jszip';
import { normalize as normalizeTemplate, readPackage, validate } from '../src/bridge/bridgeApi';
import { nameTemplate } from '../src/templates/types/recipeTemplate';
import { eventButtons } from '../src/control/controlModel';
import { normalize, uuid } from './changes';
import { buildPack } from './delivery';
import { readMatchBoard } from '../src/control/matchBoard';

export async function readGraphic(file) {
  if (file.size > 24 * 1024 * 1024) throw Error('Choose a graphic ZIP under 24 MB.');
  const bytes = await file.arrayBuffer();
  const archive = await JSZip.loadAsync(bytes);
  const files = Object.values(archive.files).filter((f) => !f.dir);
  if (
    files.length > 300 ||
    files.reduce((total, f) => total + f._data.uncompressedSize, 0) > 48 * 1024 * 1024
  )
    throw Error('This package is too large to open in Creator.');
  const { imported } = await readPackage(bytes, file.name);
  if (!imported) throw Error('Choose a graphic ZIP containing editable NoaCG HTML, CSS and JavaScript.');
  return normalizeTemplate(imported.template).template;
}

// A source agent, file import and the existing edit path all end at the same
// draft boundary. Revisions must keep references in the show working.
export async function sourceDraft(project, template, original) {
  if (original) {
    for (const f of original.template.fields) {
      if (!template.fields.some((candidate) => candidate.field === f.field && candidate.ftype === f.ftype))
        throw Error(
          'The revision changed field ' + f.field + '. Keep its ID and type or create a new graphic.',
        );
    }
    const ids = new Set(eventButtons(template.js).map((b) => b.event));
    if (eventButtons(original.template.js).some((b) => !ids.has(b.event)))
      throw Error('The revision removed an existing operator action. Keep its ID or create a new graphic.');
    if (
      readMatchBoard(original.template.js, original.template.fields) &&
      !readMatchBoard(template.js, template.fields)
    )
      throw Error('The revision lost the match controls. Keep the dashboard declaration.');
  }
  const id = original?.id || uuid();
  const base = original?.template.name || template.name?.trim() || 'New graphic';
  let name = base;
  let number = 1;
  while (project.graphics.some((g) => g.id !== id && g.template.name.toLowerCase() === name.toLowerCase()))
    name = base + ' ' + ++number;
  let layer = 1;
  while (project.graphics.some((g) => g.layer === layer)) layer++;
  const g = {
    id,
    kind: 'source',
    layer,
    segment: '',
    pinned: false,
    ...original,
    template: template.name === name ? template : nameTemplate(template, name),
  };
  const draft = normalize({
    ...project,
    graphics: original ? project.graphics.map((x) => (x.id === id ? g : x)) : [...project.graphics, g],
  });
  const result = await validate(draft.graphics.find((x) => x.id === id).template);
  if (!result.ok || !result.bench?.ok)
    throw Error(
      result.merged.errors[0]?.message || result.benchSkipped || 'The Studio runtime check failed.',
    );
  await buildPack(draft);
  return {
    project: draft,
    warnings: result.merged.warnings.map((x) => x.message),
    affected: [id],
  };
}

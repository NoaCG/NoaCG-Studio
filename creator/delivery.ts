// The handoff is a Studio package, built entirely in the browser. No project
// files, authoring history, remote source addresses or credentials are copied.
import type { SpxTemplate } from '../src/model/types';
import { setFieldDefault } from '../src/blocks/edit';
import { replaceDefinitionInHtml } from '../src/model/spxDefinition';
import { packGraphicEntry, parsePack, validatePack } from '../src/packs/graphicsPack';
import { publishGate } from '../src/validation/publishGate';
import { productionData, type CreatorTable } from './data';

export { packFileName } from '../src/packs/graphicsPack';

interface Graphic {
  id: string;
  template: SpxTemplate;
  layer?: number;
  segment?: string;
  pinned?: boolean;
  values?: Record<string, string>;
}

interface Project {
  title: string;
  graphics: Graphic[];
  tables?: CreatorTable[];
}

/** Run the same production checks as Install, before offering a candidate. */
export async function validateGraphic(template: SpxTemplate) {
  const { errors, warnings } = publishGate(template, true);
  return {
    errors: errors.map((issue) => issue.message),
    warnings: warnings.map((issue) => issue.message),
  };
}

// Update static pre-play text as well as the SPX fields on delivery. This
// matters when a name was changed or linked to a new roster after creation.
// Keep this out of rehearsals, where a markup change restarts the output stage.
export function forDelivery(template: SpxTemplate): SpxTemplate {
  let result = template;
  const doc = new DOMParser().parseFromString(template.html, 'text/html');
  for (const f of template.fields) {
    if (!/^f\d+$/.test(f.field) || !['textfield', 'textarea', 'number'].includes(f.ftype)) continue;
    const node = doc.getElementById(f.field);
    if (!node || node.children.length || node.textContent === String(f.value ?? '')) continue;
    result = setFieldDefault(result, f.field, String(f.value ?? ''));
  }
  return { ...result, html: replaceDefinitionInHtml(result.html, result.settings, result.fields) };
}

export async function buildPack(project: Project) {
  const graphics = [];
  const pins = [];
  const folders = new Map<string, string[]>();
  const cues = [];
  for (const { template, layer, segment, pinned, values } of project.graphics) {
    const name = template.name.trim();
    if (layer !== undefined && (!Number.isInteger(layer) || layer < 1 || layer > 100)) {
      throw new Error(`Choose a layer from 1 to 100 for “${name}”.`);
    }
    // Avoid replacing empty HTML with nothing but a definition script.
    if (!template.html.trim()) throw new Error(`“${name}” has no HTML.`);
    // Fields only travel inside the SPX definition. Bake accepted edits there.
    graphics.push(await packGraphicEntry(forDelivery(template), { name, layer }));
    // Studio seeds each Off cue from that definition. Only explicit overrides
    // belong in the rundown, never the temporary state from operating Controls.
    cues.push({ graphic: name, label: name, values: { ...values } });
    if (pinned) pins.push({ cue: name });
    const folder = segment?.trim();
    if (folder) {
      if (!folders.has(folder)) folders.set(folder, []);
      folders.get(folder)!.push(name);
    }
  }

  // The installation contract makes segment folders manual and gathers their
  // cues at the first occurrence. Production data is a seed plus field paths.
  const data = productionData(project);
  const pack = {
    format: 'noacg-pack',
    version: data.bindings || data.data ? 3 : 1,
    name: project.title.trim(),
    description: '',
    graphics,
    cues,
    ...(pins.length && { pins }),
    ...(folders.size && { folders: Array.from(folders, ([name, cues]) => ({ name, cues })) }),
    ...data,
  };
  // Validate exactly what the other computer will read. Among other things
  // this refuses duplicate pool names, dangling pins and invalid data bindings.
  const parsed = parsePack(JSON.stringify(pack));
  if (!parsed.pack) throw new Error(parsed.error ?? 'Studio could not read this package.');
  const failure = validatePack(parsed.pack);
  if (failure) throw new Error(failure);
  return pack;
}

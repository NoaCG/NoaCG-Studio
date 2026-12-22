// The handoff is a Studio package, built entirely in the browser. No project
// files, authoring history, remote source addresses or credentials are copied.
import type { SpxTemplate } from '../src/model/types';
import { setFieldDefault } from '../src/blocks/edit';
import { replaceDefinitionInHtml } from '../src/model/spxDefinition';
import { packGraphicEntry, parsePack, validatePack } from '../src/packs/graphicsPack';
import { publishGate } from '../src/validation/publishGate';
import { productionData, type CreatorTable } from './data';

export { packFileName } from '../src/packs/graphicsPack';

import { readTourState, tourRoles, tourFields, type TourState, type TourRole } from '../src/control/tour';

import { boardFields, validateShowBoard, type ShowBoard } from '../src/control/showBoard';

interface Graphic {
  tourRole?: TourRole;
  id: string;
  template: SpxTemplate;
  layer?: number;
  segment?: string;
  pinned?: boolean;
  values?: Record<string, string>;
}

interface Project {
  tour?: TourState;
  board?: ShowBoard;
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

export function checkedBoard(project: Project) {
  const board = validateShowBoard(project.board);
  if (project.tour) throw Error('This project already has a tournament dashboard.');
  for (const { graphic, fields } of board.controls) {
    const matches = project.graphics.filter((g) => g.template.name.trim() === graphic);
    if (matches.length !== 1) throw Error('Dashboard needs one graphic named “' + graphic + '”.');
    const g = matches[0];
    for (const key of Object.keys(fields)) {
      const defs = g.template.fields.filter((f) => f.field === key);
      if (
        defs.length !== 1 ||
        !['textfield', 'textarea'].includes(defs[0].ftype) ||
        project.tables?.some((t) => t.links.some((l) => l.graphicId === g.id && l.field === key))
      )
        throw Error('Dashboard needs an unbound text field ' + key + ' on ' + graphic + '.');
    }
  }
  return board;
}

export function projectBoard(project: Project) {
  if (!project.board) return null;
  try {
    return checkedBoard(project);
  } catch {
    return null;
  }
}

export function boardChanges(previous: ShowBoard | undefined, next: ShowBoard, graphic: string) {
  const after = boardFields(next, graphic);
  if (!previous || previous.selected !== next.selected) return after;
  const before = boardFields(previous, graphic);
  return Object.fromEntries(Object.entries(after).filter(([field, value]) => before[field] !== value));
}

export function stageBoard(project: Project, proposal: ShowBoard, replace = false) {
  const board = checkedBoard({ ...project, board: proposal });
  const graphics = project.graphics.map((g) => {
    const patch = boardChanges(replace ? undefined : project.board, board, g.template.name);
    if (!Object.keys(patch).length) return g;
    const fields = g.template.fields.map((f) =>
      Object.prototype.hasOwnProperty.call(patch, f.field) ? { ...f, value: patch[f.field] } : f,
    );
    return { ...g, template: { ...g.template, fields } };
  });
  return { ...project, board, graphics };
}

export function projectTour(project: Project) {
  if (!project.tour) return null;
  const roles = Object.fromEntries(
    tourRoles.map((role) => [role, project.graphics.find((g) => g.tourRole === role)?.template.name.trim()]),
  );
  const state = readTourState({ ...project.tour, roles });
  if (!state) return null;
  for (const role of tourRoles) {
    const graphic = project.graphics.find((g) => g.tourRole === role)!;
    const keys = new Set(graphic.template.fields.map((f) => f.field));
    if (
      Object.keys(tourFields(state, role)).some(
        (key) =>
          !keys.has(key) ||
          project.tables?.some((t) => t.links.some((l) => l.graphicId === graphic.id && l.field === key)),
      )
    )
      return null;
  }
  return state;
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
  return {
    ...result,
    html: replaceDefinitionInHtml(result.html, result.settings, result.fields),
  };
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
  if (project.tour) {
    const state = projectTour(project);
    if (!state)
      throw Error('Restore the five disc golf graphics and remove conflicting table links before export.');
    data.data = { ...data.data, noacgTour: state };
  }
  if (project.board) data.data = { ...data.data, noacgBoard: checkedBoard(project) };
  const pack = {
    format: 'noacg-pack',
    version: data.bindings || data.data ? 3 : 1,
    name: project.title.trim(),
    description: '',
    graphics,
    cues,
    ...(pins.length && { pins }),
    ...(folders.size && {
      folders: Array.from(folders, ([name, cues]) => ({ name, cues })),
    }),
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

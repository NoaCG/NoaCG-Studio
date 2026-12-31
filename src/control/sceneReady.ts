// A SCENE'S READY LOOK (docs/work-specs/obs-scene-operations/spec.md AC-8, O6, D3, D4): each scene
// graphic is base or on demand, and a scene is ready when every base graphic is on and every
// on-demand graphic is off. Ready is the difference, sent as one command per graphic: a Take for each
// base graphic that is off, an Out for each on-demand graphic that is on, nothing for one already
// right. This module only reads and judges: what is on air stays the session's `air` part (one owner),
// and each command is the dock's bound press. Pure: scripts/scene-ready.test.mjs runs it in Node.

import { sceneCuesOf } from '../model/obsScenes';
import type { Show, ShowCue } from '../model/shows';
import type { ObsPosition } from './obsSceneRows';
import { airMark, type HeldJoin, type MarkedAir } from './sceneJoin';

/** One command of a Ready: a Take of a base graphic that is off, or an Out of an on-demand one that is on. */
export interface ReadyStep {
  action: 'take' | 'out';
  graphic: string;
  /** A Take of a graphic already on air, for a join its scene held (./sceneJoin.ts `HeldJoin`):
   *  that scene's link has not played it yet. */
  retake?: true;
}

/**
 * The difference between a scene's state and its ready look, in the scene's order, Takes first.
 * `graphics` are the scene's graphics as its link carries them; `onDemand` those whose role is on
 * demand (a missing role is base); `onAir` the `air` part's `liveCue`. Server and control cues are
 * never scene graphics, so they are never part of it. `retake`: base graphics on air whose join the
 * scene held, taken again so its link plays them.
 *
 * A layer holds one graphic (#4554), so of the scene's base graphics on one layer (`layerOf`) one is
 * enough: a join the scene held, else nothing while one of them is up, else the first. Taking each in turn would swap them forever.
 *
 * `onlyPressed`: the graphics no cue of the scene takes by itself. A person's press put one up, so Ready neither takes nor clears
 * it, and takes nothing over it on its layer.
 */
export function readyDiff(
  graphics: readonly string[],
  onDemand: ReadonlySet<string>,
  onAir: Readonly<Record<string, string | null | undefined>>,
  retake: ReadonlySet<string> = new Set(),
  layerOf: (graphic: string) => number | null = () => null,
  onlyPressed: ReadonlySet<string> = new Set(),
): ReadyStep[] {
  const base = graphics.filter((g) => !onDemand.has(g) && !onlyPressed.has(g));
  /** Layers where a press put one of `onlyPressed` up: the newer word there, over a held join too. */
  const pressedOn = new Set(graphics.filter((g) => onlyPressed.has(g) && onAir[g]).map(layerOf));
  /** The one base graphic of each layer that Ready asks for. */
  const wanted = new Map<number, string>();
  // A held join first, up or not: the scene's own note says that Ready takes it.
  for (const pick of [base.filter((g) => retake.has(g)), base.filter((g) => onAir[g]), base]) {
    for (const g of pick) {
      const layer = layerOf(g);
      if (layer !== null && !wanted.has(layer)) wanted.set(layer, g);
    }
  }
  const holds = (g: string) => {
    const layer = layerOf(g);
    return layer === null || (wanted.get(layer) === g && !pressedOn.has(layer));
  };
  const takes = base
    .filter((g) => holds(g) && (!onAir[g] || retake.has(g)))
    .map((graphic): ReadyStep => (onAir[graphic] ? { action: 'take', graphic, retake: true } : { action: 'take', graphic }));
  const outs = graphics.filter((g) => onDemand.has(g) && !onlyPressed.has(g) && !!onAir[g]).map((graphic): ReadyStep => ({ action: 'out', graphic }));
  return [...takes, ...outs];
}

/** What the button says it will do: "Take 2, Out 1". */
export function readyWords(steps: readonly ReadyStep[]): string {
  const takes = steps.filter((s) => s.action === 'take').length;
  const outs = steps.length - takes;
  return [takes ? `Take ${takes}` : '', outs ? `Out ${outs}` : ''].filter(Boolean).join(', ');
}

/** A scene on Program, or whose position is unknown, needs a second press that confirms the list (D3).
 *  Unpublished, no link can show it, so one press does. */
export function readyNeedsConfirm(obs: ObsPosition | null, published: boolean): boolean {
  if (!published) return false;
  return obs !== 'preview' && obs !== 'hidden';
}

/**
 * What a confirm stands for: the scene, its list, its reported position and the air of each of its
 * graphics (control/sceneJoin.ts `airMark`, which moves with every Take or Out of a graphic by
 * anyone). A confirm whose key is no longer the scene's is void, and the new list is shown.
 */
export function readyKey(scene: string, steps: readonly ReadyStep[], obs: ObsPosition | null, marks: readonly string[]): string {
  return JSON.stringify([scene, steps.map((s) => `${s.action}:${s.graphic}`), obs ?? 'none', marks]);
}

/** A first press that asks for a confirm: the scene and the key it was shown with. */
export interface ReadyArm {
  scene: string;
  key: string;
}

/** The confirm shown for a scene: its arm while the key still holds, else none (void). */
export function liveArm(arm: ReadyArm | null, scene: string, key: string): ReadyArm | null {
  return arm && arm.scene === scene && arm.key === key ? arm : null;
}

/**
 * What a press of a scene's Ready does: nothing without a difference; send at once where no confirm is
 * needed or a live confirm is being pressed; otherwise ask for the confirm of exactly this list.
 */
export function readyPress(arm: ReadyArm | null, scene: string, key: string, steps: readonly ReadyStep[], confirm: boolean): 'none' | 'arm' | 'send' {
  if (steps.length === 0) return 'none';
  if (!confirm) return 'send';
  return liveArm(arm, scene, key) ? 'send' : 'arm';
}

/** What a scene's Ready shows and stands for, as the dock draws it. */
export interface ReadyView {
  steps: ReadyStep[];
  /** "Take 2, Out 1"; '' when the scene is ready. */
  words: string;
  /** The confirm's key (`readyKey`). */
  key: string;
  /** A second press confirms the list (`readyNeedsConfirm`). */
  confirm: boolean;
  /** The other scenes its list would change, by name (obs-overlay-default AC-6, D7): a graphic of
   *  one cue in several scenes is one air state. Absent when it changes this scene only. */
  others?: string[];
  /** The cues it would take with our own sample name, where viewers would see it (#5073): they ask for the
   *  confirm too, which names them. Absent without one. */
  samples?: SceneSample[];
  /** The cues it would take that ask first (./askFirst.ts), by name: the confirm names them, and is their yes. */
  asks?: string[];
}

/** A cue with our own sample name (./sampleName.ts). */
export interface SceneSample {
  cueId: string;
  name: string;
}

/** One scene's Ready as the dock shows it. `marks` are the `airMark` of each of `graphics`. */
export function readyView(
  scene: string,
  graphics: readonly string[],
  onDemand: ReadonlySet<string>,
  onAir: Readonly<Record<string, string | null | undefined>>,
  obs: ObsPosition | null,
  published: boolean,
  marks: readonly string[],
  retake: ReadonlySet<string> = new Set(),
  layerOf?: (graphic: string) => number | null,
  onlyPressed?: ReadonlySet<string>,
): ReadyView {
  const steps = readyDiff(graphics, onDemand, onAir, retake, layerOf, onlyPressed);
  return { steps, words: readyWords(steps), key: readyKey(scene, steps, obs, marks), confirm: readyNeedsConfirm(obs, published) };
}

/**
 * Which graphics a scene's Ready acts on: those its link carries. Published, that is the published
 * scene's graphics still saved in the scene (a graphic saved out of it has no cue there to take, and
 * one saved in but not published is not on its link yet). Null while the published scenes are not
 * known, or the scene is not published yet: its link carries nothing, and the scene must not read
 * Ready on a guess. Unpublished, every saved graphic of the scene: a press completes on this page.
 */
export function readyGraphics(saved: { id: string; graphics: readonly string[] }, published: readonly { id: string; graphics: readonly string[] }[] | null, productionPublished: boolean): string[] | null {
  if (!productionPublished) return [...saved.graphics];
  const scene = published?.find((s) => s.id === saved.id);
  if (!scene) return null;
  const carried = new Set(scene.graphics);
  return saved.graphics.filter((g) => carried.has(g));
}

/** What one command of a Ready came to. `dropped`: late with the server out of reach, so it is not
 *  sent on (#4830); `uncertain`: it may have reached air all the same. */
export interface ReadySent {
  ok: boolean;
  note: string | null;
  dropped?: true;
  uncertain?: true;
  /** Not a failure: a later press took its place (#4878). */
  replaced?: true;
}

export interface ReadyIo {
  /** One command, the dock's bound press of it: whether it landed, and why not. Never retried here. */
  send: (step: ReadyStep) => Promise<ReadySent>;
  /** False once the page has gone. */
  live: () => boolean;
  /** Stop sending or All out was pressed since the Ready. */
  stopped: () => boolean;
}

/** What a Ready came to: the commands that failed, each with why, and those never sent because the
 *  list ended before them (#4830 L11). */
export interface ReadyResult {
  failed: { step: ReadyStep; note: string }[];
  rest: ReadyStep[];
}

/**
 * Send a Ready's commands, one after another, each reporting on its own. A refused command stops
 * nothing else and is not sent again: the scene then reads Not ready with what remains, and the
 * operator presses again. One that nobody answered, or that was dropped because the server could not be
 * reached, ends the list, as Stop sending and All out do: nothing of a late Ready follows by itself
 * (#4830 L11).
 */
export async function sendReady(io: ReadyIo, steps: readonly ReadyStep[]): Promise<ReadyResult> {
  const failed: ReadyResult['failed'] = [];
  for (const [i, step] of steps.entries()) {
    if (!io.live() || io.stopped()) return { failed, rest: steps.slice(i) };
    const done = await io.send(step).catch((e: unknown): ReadySent => ({ ok: false, uncertain: true, note: e instanceof Error ? e.message : String(e) }));
    // One that landed can still have left Outs of its own unsent (graphicVerbs.ts `unfinished`).
    const unfinished = !!(done.dropped || done.uncertain);
    if ((done.ok || done.replaced) && !unfinished) continue;
    failed.push({ step, note: done.note ?? 'not sent' });
    if (unfinished) return { failed, rest: steps.slice(i + 1) };
  }
  return { failed, rest: [] };
}

/**
 * Every scene's Ready, by scene id, from the air part (the one owner of what is on air) and each
 * scene's reported position. A scene whose published graphics are not known has none
 * (`readyGraphics`). The production page, the dock and the multiview tab all read Ready from here.
 * `held`: the joins a scene on Program held, each taken again while its graphic's air is as it was.
 */
export function sceneReadyViews(input: {
  scenes: readonly { id: string; name?: string; graphics: readonly string[]; onDemand?: readonly string[]; onlyPressed?: readonly string[] }[];
  published: readonly { id: string; graphics: readonly string[] }[] | null;
  productionPublished: boolean;
  positions: ReadonlyMap<string, ObsPosition | null>;
  air: MarkedAir;
  held?: readonly HeldJoin[];
  /** Each graphic's playout layer, where the page knows it: a layer holds one graphic. */
  layerOf?: (graphic: string) => number | null;
  /** Our own sample name that a Take of the scene's cue of a graphic would air, not yet answered. */
  sampleOf?: (scene: string, graphic: string) => SceneSample | null;
  /** The name of the scene's cue of a graphic, when it asks first. */
  asksOf?: (scene: string, graphic: string) => string | null;
}): Map<string, ReadyView> {
  const carried = new Map(input.scenes.map((scene) => [scene.id, readyGraphics(scene, input.published, input.productionPublished)] as const));
  return new Map(
    input.scenes.flatMap((scene) => {
      const graphics = carried.get(scene.id);
      if (!graphics) return [];
      const marks = graphics.map((g) => airMark(input.air, g));
      // A Take since then of another graphic of this scene, on the held one's layer, is the newer word
      // there. One of another scene, or of none, is on layers of its own and settles nothing here.
      const rival = (graphic: string) => graphics.includes(graphic) && !scene.onDemand?.includes(graphic);
      const overtaken = (h: HeldJoin) => !!h.mates?.some((m) => rival(m.graphic) && input.air.liveCue[m.graphic] && airMark(input.air, m.graphic) !== m.mark);
      const retake = new Set((input.held ?? []).filter((h) => h.scene === scene.id && airMark(input.air, h.graphic) === h.mark && !overtaken(h)).map((h) => h.graphic));
      const plain = readyView(scene.id, graphics, new Set(scene.onDemand ?? []), input.air.liveCue, input.positions.get(scene.id) ?? null, input.productionPublished, marks, retake, input.layerOf, new Set(scene.onlyPressed ?? []));
      const samples = plain.steps.flatMap((s) => (s.action === 'take' && input.sampleOf?.(scene.id, s.graphic)) || []);
      const sampled = samples.length ? { ...plain, samples, confirm: true, key: JSON.stringify([plain.key, samples]) } : plain;
      const asks = plain.steps.flatMap((s) => (s.action === 'take' && input.asksOf?.(scene.id, s.graphic)) || []);
      const view: ReadyView = asks.length ? { ...sampled, asks, confirm: true, key: JSON.stringify([sampled.key, 'asks', asks]) } : sampled;
      // One cue in several scenes (D7): a step of its graphic changes every scene whose link carries
      // it. The list names them, and any of them on Program, or unknown, asks for the confirm.
      // Read from what each link carries now (published) and what it will carry (saved), so a
      // membership unticked here but not published yet still counts.
      const stepped = new Set(view.steps.map((s) => s.graphic));
      const shows = (o: { id: string; graphics: readonly string[] }) => [...o.graphics, ...(input.published?.find((p) => p.id === o.id)?.graphics ?? [])].some((g) => stepped.has(g));
      const others = input.scenes.filter((o) => o.id !== scene.id && shows(o));
      if (others.length === 0) return [[scene.id, view] as const];
      const at = others.map((o) => input.positions.get(o.id) ?? null);
      return [
        [
          scene.id,
          {
            ...view,
            others: others.map((o) => o.name || o.id),
            confirm: view.confirm || at.some((p) => readyNeedsConfirm(p, input.productionPublished)),
            key: JSON.stringify([view.key, others.map((o) => o.id), at.map((p) => p ?? 'none')]),
          },
        ] as const,
      ];
    }),
  );
}

/** The scenes that are not ready, with what their Ready would do: the multiview's "Not ready (...)". */
export function notReadyWords(views: ReadonlyMap<string, ReadyView>): Map<string, string> {
  return new Map([...views].flatMap(([id, view]) => (view.words ? [[id, view.words] as const] : [])));
}

export interface SceneReadyIo {
  /** The scene's Ready as the air part holds it now (`sceneReadyViews`). */
  view: () => ReadyView | undefined;
  /** The saved record, read again before each Take. */
  record: () => Pick<Show, 'obsScenes' | 'folders' | 'cues' | 'graphics'> | undefined;
  /** The cue on air for a graphic now, or null. */
  cueOnAir: (graphic: string) => ShowCue | null;
  /** The dock's bound press of a cue (control/dockPress.ts): whether it landed, and why not.
   *  `retake`: a Take of a graphic already on air, meant (`ReadyStep.retake`). */
  press: (cue: ShowCue, action: 'take' | 'out', retake: boolean) => Promise<ReadySent>;
  live: () => boolean;
  /** How often Stop sending or All out was pressed (hostedControl.ts `sendStopGeneration`). */
  stops: () => number;
}

/**
 * Send a scene's Ready as the dock drew it (`key`): nothing if the scene has changed since, else
 * each step as a dock press of the cue the join would use (a Take: the scene's first cue of that
 * graphic) or of the cue on air (an Out). Answers the note line's words, or null when all landed.
 */
export async function sendSceneReady(io: SceneReadyIo, scene: { id: string; name: string }, key: string): Promise<string | null> {
  const now = io.view();
  if (!now) return null;
  if (now.key !== key) return `Ready in ${scene.name} was not sent: the scene changed. Check the new list and press again.`;
  const stops = io.stops();
  const { failed, rest } = await sendReady(
    {
      live: io.live,
      stopped: () => io.stops() !== stops,
      send: async (step) => {
        const record = step.action === 'take' ? io.record() : undefined;
        const cue = step.action === 'take' ? (record ? sceneCuesOf(record, [{ scene: scene.id, graphic: step.graphic }])[0] : null) : io.cueOnAir(step.graphic);
        // Off already: a Take of this list replaced it on its layer (#4554), or it left meanwhile.
        if (!cue && step.action === 'out' && !io.view()?.steps.some((s) => s.action === 'out' && s.graphic === step.graphic)) return { ok: true, note: null };
        if (!cue) return { ok: false, note: 'its cue is no longer in the scene' };
        return io.press(cue, step.action, !!step.retake);
      },
    },
    now.steps,
  );
  // Stop sending or All out: the command it ended has said what became of it, and All out speaks for itself.
  if (failed.length === 0 || io.stops() !== stops) return null;
  const words = (step: ReadyStep) => `${step.action === 'take' ? 'Take' : 'Out'} ${step.graphic}`;
  const said = `Ready in ${scene.name}: ${failed.map((f) => `${words(f.step)} (${f.note})`).join(', ')}`;
  return rest.length ? `${said}. The rest was not sent: ${rest.map(words).join(', ')}.` : said;
}

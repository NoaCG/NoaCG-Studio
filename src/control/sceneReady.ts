// A SCENE'S READY LOOK (docs/work-specs/obs-scene-operations/spec.md AC-8, O6, D3, D4): each scene
// graphic is base or on demand, and a scene is ready when every base graphic is on and every
// on-demand graphic is off. Ready is the difference, sent as one command per graphic: a Take for each
// base graphic that is off, an Out for each on-demand graphic that is on, nothing for one already
// right. This module only reads and judges: what is on air stays the session's `air` part (one owner),
// and each command is the dock's bound press. Pure: scripts/scene-ready.test.mjs runs it in Node.

import type { ObsPosition } from './obsSceneRows';

/** One command of a Ready: a Take of a base graphic that is off, or an Out of an on-demand one that is on. */
export interface ReadyStep {
  action: 'take' | 'out';
  graphic: string;
}

/**
 * The difference between a scene's state and its ready look, in the scene's order, Takes first.
 * `graphics` are the scene's graphics as its link carries them; `onDemand` those whose role is on
 * demand (a missing role is base); `onAir` the `air` part's `liveCue`. Server and control cues are
 * never scene graphics, so they are never part of it.
 */
export function readyDiff(graphics: readonly string[], onDemand: ReadonlySet<string>, onAir: Readonly<Record<string, string | null | undefined>>): ReadyStep[] {
  const takes = graphics.filter((g) => !onDemand.has(g) && !onAir[g]).map((graphic): ReadyStep => ({ action: 'take', graphic }));
  const outs = graphics.filter((g) => onDemand.has(g) && !!onAir[g]).map((graphic): ReadyStep => ({ action: 'out', graphic }));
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
): ReadyView {
  const steps = readyDiff(graphics, onDemand, onAir);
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

export interface ReadyIo {
  /** One command, the dock's bound press of it: whether it landed, and why not. Never retried here. */
  send: (step: ReadyStep) => Promise<{ ok: boolean; note: string | null }>;
  /** False once the page has gone. */
  live: () => boolean;
}

/**
 * Send a Ready's commands, one after another, each reporting on its own. A refused or lost command
 * stops nothing else and is not sent again: the scene then reads Not ready with what remains, and
 * the operator presses again. Answers the commands that did not land, each with why.
 */
export async function sendReady(io: ReadyIo, steps: readonly ReadyStep[]): Promise<{ step: ReadyStep; note: string }[]> {
  const failed: { step: ReadyStep; note: string }[] = [];
  for (const step of steps) {
    if (!io.live()) break;
    try {
      const done = await io.send(step);
      if (!done.ok) failed.push({ step, note: done.note ?? 'not sent' });
    } catch (e) {
      failed.push({ step, note: e instanceof Error ? e.message : String(e) });
    }
  }
  return failed;
}

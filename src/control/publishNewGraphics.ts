// THE BROWSER HALF OF AN ADDITIVE PUBLISH (live-production-reliability P2, AC-2; the rules are
// ./additivePublish.ts).
//
// One attempt: the saved record confirmed, the stored publication read whole, the new graphics built
// as a full publish would (the publish gate first), the plan, and one write over the stamp it read,
// through the same guarded update a press's publish uses (`writeControlShow`). It never writes the
// production record, the title, the bindings, the sources or the profile. A published graphic put
// into a published OBS scene (#3528) rides the same attempt: only its scene entry is written.

import { getSupabase } from '../backend/supabase';
import { confirmedRevision } from '../backend/savedRevision';
import { publishAudio } from '../backend/productionAudio';
import { loadGraphics, designEditedAt, templateForSavedGraphic } from '../model/library';
import { obsScenesOf, readObsScenes, sceneRoleOf } from '../model/obsScenes';
import type { Show } from '../model/shows';
import { assertProductionGate, ProductionGateError } from '../validation/productionGate';
import { readPublishedOutput } from './publishedRead';
import { buildPanelSpec, copyDigest, graphicSpec, outputCuesOf, readPublishedWhole, writeControlShow, type CuePublished, type OutputGraphicSpec, type OutputPayload } from './hostedControl';
import { additiveRefusal, newGraphicNames, planAdditive, sceneAdditions, type MovedGraphic, recordAfterAdd, SOUND_NOT_SENT, SOUND_NOT_UPLOADED, soundsOrHold, type AddedGraphic, type AdditiveOutcome, type SceneChange } from './additivePublish';
import { readPayloadVersion, type PayloadVersion } from './payloadVersion';
import { forgetOwnPublish, notePublishedBoxes, stampKey } from './publishParts';
import { classifyFailure } from './autoPublish';

/** What an attempt hands the page besides its outcome: the stamp stored now, and the payload when
 *  this attempt wrote it, with the OBS scenes it changed (the page's join reads them). */
export type NewGraphicsResult = AdditiveOutcome & { ver?: PayloadVersion; output?: OutputPayload; record?: string | null; scenes?: SceneChange };

const DENIED_WORDS = 'this account cannot publish this production';

export async function publishNewGraphics(
  show: Show,
  /** Each cue's appearance and adjust records, measured for this record, as a press's publish
   *  carries them: only the new graphics' cues use them. */
  measure?: (base: PayloadVersion | null) => Promise<CuePublished | undefined>,
): Promise<NewGraphicsResult> {
  const sb = await getSupabase();
  if (!sb) return { kind: 'gone' };
  // The new graphics are published as saved: a save of this page on its way, or a newer one on the
  // server, is waited for. Where the revision cannot be known (an instance without 0117), it goes
  // ahead, as a press's publish does; the stamp names no revision of its own either way.
  const confirmed = await confirmedRevision(show).catch(() => null);
  if (confirmed && 'wait' in confirmed) return { kind: 'wait' };
  // The whole publication: composed from the head while it is current (#2670), else `output`.
  const read = await readPublishedOutput(sb, show.id);
  if (read.error) return { kind: 'transient', reason: 'the server did not answer' };
  if (!read.data) return { kind: 'gone' };
  const row = read.data as { output?: unknown; panel?: unknown };
  const stored = readPayloadVersion((row.output as { ver?: unknown } | null)?.ver);
  const names = new Set(stored ? newGraphicNames(show.graphics.map((g) => g.name), stored.g) : []);
  const scenes = obsScenesOf(show);
  const storedScenes = readObsScenes((row.output as { scenes?: unknown } | null)?.scenes) ?? [];
  const byName = new Map(show.graphics.map((g) => [g.name, g] as const));
  const onlyPressedIn = (graphic: string) => scenes.filter((s) => s.onlyPressed?.includes(graphic)).map((s) => s.id);
  const moved: MovedGraphic[] = stored
    ? sceneAdditions(scenes, storedScenes, stored.g).map((j) => ({
        name: j.graphic,
        scenes: [j.scene],
        onDemand: sceneRoleOf(byName.get(j.graphic)) === 'on-demand',
        onlyPressedIn: onlyPressedIn(j.graphic),
        sceneOrders: { [j.scene]: scenes.find((s) => s.id === j.scene)?.graphics ?? [] },
      }))
    : [];
  // The stored scenes come back with a current answer: the page's multiview draws them (#3528).
  const current = (): NewGraphicsResult => ({ kind: 'current', ...(stored ? { ver: stored, scenes: { before: storedScenes, after: storedScenes } } : {}) });
  if (stored && !names.size && !moved.length) return current();
  const library = loadGraphics();
  let fresh = show.graphics.filter((g) => names.has(g.name));
  let built: OutputGraphicSpec[];
  // Why the new graphics are refused while the scene moves go out alone: said as the outcome, so it
  // holds until they change, as any refusal does.
  let held: string | null = null;
  try {
    assertProductionGate(fresh, library, 'publish');
    // A stranger's package is checked against its record here (`foreignSpec`), by the same gate.
    built = await Promise.all(fresh.map((g) => graphicSpec(g, templateForSavedGraphic(g, library))));
  } catch (e) {
    if (!(e instanceof ProductionGateError)) throw e;
    const reason = e.failures[0]?.errors[0]?.message.replace(/\.$/, '') ?? 'it does not pass the checks';
    if (!moved.length) return { kind: 'refused', reason };
    held = reason;
    fresh = [];
    built = [];
  }
  const panels = buildPanelSpec({ ...show, graphics: fresh }, library);
  const added: AddedGraphic[] = [];
  for (const [k, g] of fresh.entries()) {
    const mine = scenes.filter((s) => s.graphics.includes(g.name));
    added.push({
      name: g.name,
      spec: built[k],
      digest: await copyDigest(show, show.graphics.indexOf(g), g.template),
      edited: designEditedAt(g, library),
      panel: panels[k],
      scenes: mine.map((s) => s.id),
      onDemand: sceneRoleOf(g) === 'on-demand',
      onlyPressedIn: onlyPressedIn(g.name),
      sceneOrders: Object.fromEntries(mine.map((s) => [s.id, s.graphics])),
    });
  }
  // Every refusal that needs no upload first: a refused add uploads nothing. The stored sounds must be
  // under this account's key, since this write makes it their owner (migration 0121). The account is
  // the one `publishAudio` keys sounds by, and the same one must still be signed in at the write.
  const signedIn = async () => {
    const { data, error: failed } = await sb.auth.getUser();
    return failed ? null : (data.user?.id ?? null);
  };
  const uploader = await signedIn();
  if (!uploader) return { kind: 'transient', reason: 'this page is not signed in' };
  let early = await additiveRefusal(row.output, added, uploader, moved);
  // A refused new graphic does not hold back a scene move that is additive on its own.
  if (early?.kind === 'refused' && added.length && moved.length && !(await additiveRefusal(row.output, [], uploader, moved))) {
    held = early.reason;
    added.splice(0);
    early = null;
  }
  if (early?.kind === 'nothing') return held ? { kind: 'refused', reason: held } : current();
  if (early) return early;
  // New sounds uploaded under this account's key; the manifest carries the keys, as a full publish's.
  const uploaded = await soundsOrHold(added.map((a) => a.spec), publishAudio, moved.length > 0);
  if ('kind' in uploaded) return uploaded;
  // A refused sound holds the new graphics; the moves go out alone.
  if (uploaded.held) {
    held = uploaded.held;
    added.splice(0);
  }
  for (const [k, a] of added.entries()) a.spec = uploaded.graphics[k];
  const publishedOf = measure && added.length ? await measure(stored) : undefined;
  const plan = await planAdditive({ output: row.output, panel: row.panel, added, moved, cues: outputCuesOf(show, publishedOf), sounds: uploaded.sounds, uploader });
  if (plan.kind === 'nothing') return held ? { kind: 'refused', reason: held } : current();
  if (plan.kind === 'refused') return plan.reason === SOUND_NOT_UPLOADED ? { kind: 'transient', reason: SOUND_NOT_SENT } : plan;
  // Another account signed in meanwhile (another tab): this write would make it the audio owner.
  if ((await signedIn()) !== uploader) return { kind: 'transient', reason: 'the account on this page changed' };
  let error: Awaited<ReturnType<typeof writeControlShow>>;
  try {
    error = await writeControlShow(sb, { id: show.id, output: plan.output, panel: plan.panel }, { exists: true, n: plan.base.n, at: plan.base.at });
  } catch (e) {
    return outcomeOf(e);
  }
  if (error === 'moved') {
    // Another page published since the read, or the row policy filtered the write out: the stamp
    // says which, read through the column the write filtered on.
    const again = await readPublishedWhole(sb, show.id).catch(() => null);
    const now = readPayloadVersion(again?.ver);
    if (now && stampKey(now) === stampKey(plan.base)) return { kind: 'refused', reason: DENIED_WORDS };
    return { kind: 'transient', reason: 'another page published at the same moment' };
  }
  if (error) return outcomeOf(error);
  // This page's own last publish no longer stands for what is stored (live-publishing G4).
  forgetOwnPublish(show.id);
  notePublishedBoxes(show.id, plan.ver, plan.output.cues);
  // The record this publication now matches, when adding was its only change since the last one. A
  // scene move also moved its cue in the rundown, which only Publish changes sends.
  const written = { ver: plan.ver, output: plan.output, record: moved.length ? null : recordAfterAdd(show, names), ...(plan.scenes ? { scenes: plan.scenes } : {}) };
  // The moves went out; refused new graphics stay said until they change.
  return held ? { kind: 'refused', reason: held, ...written } : { kind: 'published', ...written };
}

function outcomeOf(e: unknown): NewGraphicsResult {
  const classified = classifyFailure(e);
  if (classified.kind === 'refused') return { kind: 'refused', reason: DENIED_WORDS };
  return { kind: 'transient', reason: 'the server did not answer' };
}

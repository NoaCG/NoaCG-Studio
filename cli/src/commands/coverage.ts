// `noacg coverage` - the matrix of frames (cli/src/coverage.ts) in one browser session, for the
// look before a graphic is handed in: every value set on every ground, the Take, every event and
// step, the long and empty values at the end of the path, an update, Out from the Take and from
// the end of the path and a second Take as timed strips, and native-pixel crops of every field. It writes
// the frames and `coverage.json` (what each frame shows, and the sources' digest) to --out, and
// `review.json`, every different picture with an empty verdict, which `noacg record --review` hands
// in only once each is set (review.ts). An event that did not move the machine, one that moved it
// but draws nothing on screen, a graphic call that threw, or a text that a picture loaded in an
// empty image field covers or pushes out of the frame, is a finding (exit 1).

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient } from '../bridgeClient.js';
import { cliVersion } from '../config.js';
import { coveragePlan, fixturePhoto, frameFile, LATER_MS, PICTURE_SHAPES, SETTLED_MS, settlesOwnState, STRIP_MS, stripFile, tickerLabelProblem, type CoverageRender, type Ground } from '../coverage.js';
import { sourceDigest } from '../digest.js';
import { pictureTextProblems } from '../pictureText.js';
import { copies, earlierFrames, REVIEW_FILE, reviewFor, type SameFrame } from '../review.js';
import { EXIT_FINDINGS, EXIT_OK, EXIT_USAGE, flagBool, flagString, refuseBareFlags, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from '../output.js';
import { changedShare, composeStrip, GROUND_PLATES, mimeTypeOf, missingPictures, momentLabel, safe, shoot, shootSequence, viewingFrame, type FrameOp, type SequenceOptions, type SequenceShot } from '../screenshot.js';
import { markFramesDir, readPackageInput } from '../workspace.js';
import { dataFromFlags } from './screenshot.js';

const PLATES: Record<Ground, string> = GROUND_PLATES;
/** Renders at once: each is a page of its own, and four is what `validate --screenshots` runs. */
const PARALLEL = 4;
/** The starts tried before a press nothing answers is called dead. */
const MAX_STARTS = 8;
/** Below this share of changed pixels, a press drew nothing: about 40 pixels of a full-HD frame.
 *  The same moment rendered twice differs by none; a stopped clock's last digit by about 300. */
const NO_CHANGE_SHARE = 0.00002;

/** `work` on every item, PARALLEL of them at once, the answers in the items' order. */
async function pooled<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const answers: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < items.length) {
      const i = next++;
      answers[i] = await work(items[i]);
    }
  }));
  return answers;
}

const extOf = (bytes: Uint8Array) => (mimeTypeOf(bytes) === 'image/jpeg' ? 'jpg' : 'png');

async function readStress(file: string | undefined): Promise<Record<string, string> | undefined> {
  if (!file) return undefined;
  const text = await fs.readFile(path.resolve(file), 'utf8').catch(() => null);
  if (text === null) throw new UsageError(`--stress: no file at ${path.resolve(file)}.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UsageError(`--stress: ${file} is not JSON.`);
  }
  // A whole brief is accepted as well as its `stress` object, so a bench can pass the brief file.
  const stress = parsed && typeof parsed === 'object' && 'stress' in parsed ? (parsed as { stress: unknown }).stress : parsed;
  if (!stress || typeof stress !== 'object' || Array.isArray(stress)) throw new UsageError('--stress: expected an object of field = value (a brief\'s "stress").');
  return Object.fromEntries(Object.entries(stress as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
}

export async function runCoverage(args: ParsedArgs, out: Out): Promise<number> {
  const input = args._[1];
  if (!input) throw new UsageError('coverage needs a package directory or .zip.');
  refuseStrayArgs(args, 1, 'noacg coverage "./My graphic" --out "./My coverage"');
  refuseBareFlags(args, ['out', 'stress', 'data']);
  const outDir = flagString(args, 'out');
  if (!outDir) throw new UsageError('coverage needs --out <dir> for its frames.');
  const stress = await readStress(flagString(args, 'stress'));
  const pressed = dataFromFlags(args) ?? undefined;
  // Each timeline (the Take, an event, a step, the update, Out) is ONE picture of its moments, so
  // the look costs a reader far fewer pictures. --frames writes a frame per moment instead, as a
  // judge that compares frames needs.
  const strips = !flagBool(args, 'frames', false);
  const dir = path.resolve(outDir);
  if ((await fs.stat(path.resolve(input)).catch(() => null))?.isDirectory()) await markFramesDir(dir, input);
  await fs.mkdir(dir, { recursive: true });
  // The pictures the last coverage in this folder drew, before this run draws over them: a frame
  // drawn again byte for byte keeps the verdict that closed it (review.ts `reviewFor`).
  const before = await earlierPictures(dir);

  const { bytes, fileName } = await readPackageInput(input);
  const bridge = await BridgeClient.connect();
  try {
    const pkg = await bridge.readPackage(bytes, fileName);
    if (!pkg.imported) throw new UsageError('coverage takes a NoaCG/SPX package; a third-party OGraf package is covered by `noacg validate --screenshots`.');
    const template = (await bridge.normalize(pkg.imported.template)).template;
    const defaults = await bridge.stateData(template, 'onair');
    const unknown = Object.keys(pressed ?? {}).filter((key) => !(key in defaults));
    if (unknown.length) throw new UsageError(`--data: no field ${unknown.join(', ')} in this graphic. Its fields: ${Object.keys(defaults).join(', ')}.`);
    const digest = sourceDigest(template);
    const inspection = await bridge.inspect({ template });
    const plan = coveragePlan({
      type: template.type,
      html: template.html,
      fields: template.fields,
      defaults,
      buttons: inspection.buttons,
      stepCount: inspection.steps.count,
      stress,
      pressed,
    });
    plan.notes.push(...missingPictures(template, pressed ?? {}));
    const size = { width: template.resolution.width, height: template.resolution.height };
    const offHtml = await bridge.compose(template, 'off');

    const frames: Array<{ file: string; render: string; values: string; ground: Ground; state: string; atMs: number; moments?: number[]; ops: string[]; machine: SequenceShot['machine'] }> = [];
    const crops: Array<{ file: string; key: string; values: string; ground: Ground }> = [];
    const findings: string[] = [];
    const tickerLabelProblems: string[] = [];
    const sponsorStripProblems: string[] = [];
    const standingsProblems: string[] = plan.headingProblem ? [plan.headingProblem] : [];
    const failures: string[] = [];
    const results = new Map<string, SequenceShot>();

    const offImage = await shoot(bridge.bench, bridge.origin, offHtml, undefined, { ...size, background: GROUND_PLATES.video, compact: true });
    const offFile = `off.${extOf(offImage)}`;
    await fs.writeFile(path.join(dir, offFile), offImage);
    frames.push({ file: offFile, render: 'off', values: 'none', ground: 'video', state: 'off, before the Take', atMs: 0, ops: [], machine: null });

    const keep = async (r: CoverageRender, shot: SequenceShot) => {
      if (shot.sponsorStripProblem) sponsorStripProblems.push(`${r.name}: ${shot.sponsorStripProblem}`);
      if (shot.standingsProblem) standingsProblems.push(`${r.name}: ${shot.standingsProblem}`);
      if (r.tickerLabel !== undefined) {
        const problem = tickerLabelProblem(r.tickerLabel, shot.tickerLabels ?? []);
        if (problem) tickerLabelProblems.push(`${r.name}: ${problem}`);
      }
      const asStrip = strips && shot.strip.length > 1;
      if (asStrip) {
        const moments = shot.strip.map((f) => f.atMs);
        const file = stripFile(r, 'jpg');
        await fs.writeFile(path.join(dir, file), await composeStrip(shot.strip, size));
        frames.push({ file, render: r.name, values: r.values, ground: r.ground, state: `${r.state}, as a strip: ${moments.map(momentLabel).join(', ')}, left to right and down`, atMs: moments[moments.length - 1], moments, ops: shot.ran, machine: shot.machine });
      }
      // A strip's thirds show the motion, not the small print. The state an action, a step or the
      // update settles in is shown by no other frame, so its last moment stays a frame of its own;
      // the Take settles in the sample frame and Out in nothing.
      for (const f of asStrip ? (settlesOwnState(r) ? shot.strip.slice(-1) : []) : shot.strip) {
        const file = frameFile(r, f.atMs, extOf(f.image));
        await fs.writeFile(path.join(dir, file), f.image);
        const frame = { file, render: r.name, values: r.values, ground: r.ground, state: r.state, atMs: f.atMs, ops: shot.ran, machine: shot.machine };
        frames.push(frame);
        if (plan.valueSets.editorial && (r.name === `sample-${r.ground}` || r.name === `editorial-${r.ground}`)) {
          const small = `view-${r.name}.jpg`;
          await fs.writeFile(path.join(dir, small), await viewingFrame(f.image));
          frames.unshift({ ...frame, file: small, state: '640 × 360, first look' });
        }
      }
      for (const c of shot.crops) {
        const file = `crop-${r.name}-${c.key}.png`;
        await fs.writeFile(path.join(dir, file), c.image);
        crops.push({ file, key: c.key, values: r.values, ground: r.ground });
      }
    };
    const stillAfter = (shot: SequenceShot, event: string) => shot.unmoved.some((u) => u.event === event);
    // A frame of the matrix waits for its timelines (`settled` is when the last press has
    // finished); the comparisons below keep fixed times, so a pressed and an unpressed timeline
    // are shot at the same moments.
    const renderOne = (r: CoverageRender, settle = true, more: Partial<SequenceOptions> = {}) =>
      shootSequence(bridge.site, offHtml, undefined, {
        ...(settle ? { settleAt: SETTLED_MS } : {}),
        ...size,
        background: PLATES[r.ground],
        compact: true,
        data: plan.valueSets[r.values],
        ops: r.ops,
        offsets: r.offsets,
        crops: r.crops,
        readTickerLabel: r.tickerLabel !== undefined,
        sponsorStrip: r.sponsorStrip,
        standings: r.standings,
        buttons: inspection.buttons,
        ...more,
      });
    for (let i = 0; i < plan.renders.length; i += PARALLEL) {
      const batch = plan.renders.slice(i, i + PARALLEL);
      const shots = await Promise.allSettled(batch.map((r) => renderOne(r)));
      for (let j = 0; j < batch.length; j++) {
        const r = batch[j];
        const shot = shots[j];
        if (shot.status === 'rejected') {
          failures.push(`${r.name}: ${shot.reason instanceof Error ? shot.reason.message.split('\n')[0] : String(shot.reason)}`);
          continue;
        }
        await keep(r, shot.value);
        results.set(r.name, shot.value);
      }
    }

    // An event that does not move the machine from the settled Take may undo another (Clear flag
    // after Flag), or need two before it (Resume after Start and Pause). It is pressed again after
    // each event that changed the state, then after pairs of them (the pairs already found first),
    // and it is a finding only when it moves the machine from none of those states; the strip that
    // shows it working is kept as `event-<it>-after-<others>`.
    const eventRender = (event: string) => plan.renders.find((r) => r.ops.length === 1 && r.ops[0].kind === 'event' && r.ops[0].event === event);
    const moved = inspection.buttons.filter((b) => {
      const shot = results.get(eventRender(b.event)?.name ?? '');
      return shot && !stillAfter(shot, b.event);
    });
    type Press = (typeof inspection.buttons)[number];
    /** Each press that needed others first, after the ones it needed. */
    const reached: Press[][] = [];
    const pressAfter = async (button: Press, starts: Press[][]) => {
      const first = eventRender(button.event)!;
      const tried = starts.slice(0, MAX_STARTS).map((start) => ({
        start,
        retry: { ...first, name: `${first.name}-after-${start.map((b) => safe(b.event, 'x')).join('-')}`, state: `${first.state}, after ${start.map((b) => b.label || b.event).join(' and ')}`, ops: [...start, button].map((b) => ({ kind: 'event' as const, event: b.event })) } satisfies CoverageRender,
      }));
      for (let i = 0; i < tried.length; i += PARALLEL) {
        const shots = await Promise.all(tried.slice(i, i + PARALLEL).map((t) => renderOne(t.retry).catch(() => null)));
        const hit = shots.findIndex((shot) => shot && !stillAfter(shot, button.event));
        if (hit < 0) continue;
        const { start, retry } = tried[i + hit];
        await keep(retry, shots[hit]!);
        reached.push([...start, button]);
        return true;
      }
      return false;
    };
    // Only a press that changes the state can open the way for another.
    const opens = moved.filter((b) => !results.get(eventRender(b.event)!.name)!.kept.includes(b.event));
    const waiting: Press[] = [];
    for (const button of inspection.buttons) {
      const first = eventRender(button.event);
      const shot = results.get(first?.name ?? '');
      if (!first || !shot || !stillAfter(shot, button.event)) continue;
      if (!(await pressAfter(button, opens.map((b) => [b])))) waiting.push(button);
    }
    const pairs = [...reached, ...opens.flatMap((a) => opens.filter((b) => b !== a).map((b) => [a, b]))];
    for (const button of waiting) {
      const first = eventRender(button.event)!;
      const shot = results.get(first.name)!;
      if (!(await pressAfter(button, pairs.filter((pair) => !pair.includes(button))))) findings.push(`${first.name}: ${shot.unmoved.find((u) => u.event === button.event)?.note}${moved.length ? ' It did not move it after any other event either.' : ''}`);
    }
    for (const [name, shot] of results) {
      for (const note of shot.notes) if (!shot.unmoved.some((u) => u.note === note)) findings.push(`${name}: ${note}`);
    }

    // An action that moves the machine but draws nothing: at every moment of its strip (20 ms to
    // 10 s after the press) the frame is the one with no press at all, so a flash that fades
    // still counts as drawn. It is tried from the settled Take and then after each action that
    // moved the machine (Reveal may need a Pick first, a team's -1 its own +1); a finding only
    // when no start shows a change. The renders that decide it are compared, not kept: the frames
    // stay the matrix's. A comparison that cannot be made (a render or a decode that failed) is no
    // finding: it must not cost the frames already on disk their review.
    const moments = [...STRIP_MS, LATER_MS];
    // The clock is paused, so a timeline rendered twice is the same bytes: each start's unpressed
    // timeline is rendered once for every button, and identical frames skip the pixel count.
    const settled = new Map<string, Promise<SequenceShot>>();
    const settledWithout = (prefix: FrameOp[]) => {
      const key = JSON.stringify(prefix);
      if (!settled.has(key)) settled.set(key, renderOne({ name: 'unpressed', values: plan.worked, ground: 'video', state: '', ops: [...prefix, { kind: 'wait', ms: 0 }], offsets: moments }, false));
      return settled.get(key)!;
    };
    const shows = async (without: SequenceShot, pressed: SequenceShot) => {
      if (without.strip.length !== pressed.strip.length) return true;
      for (let k = 0; k < pressed.strip.length; k++) {
        const [a, b] = [without.strip[k].image, pressed.strip[k].image];
        if (!Buffer.from(a).equals(Buffer.from(b)) && (await changedShare(a, b)) >= NO_CHANGE_SHARE) return true;
      }
      return false;
    };
    const drawsNothing = async (button: (typeof inspection.buttons)[number], first: CoverageRender, shot: SequenceShot, unpressed: SequenceShot) => {
      let moves = !stillAfter(shot, button.event);
      // The matrix's strip waited for the Take's and the press's timelines, the unpressed one did
      // not: the comparison is shot again the way the unpressed one was.
      const same = moves ? await renderOne({ ...first, crops: undefined, offsets: moments }, false).catch(() => null) : null;
      if (same && (await shows(unpressed, same))) return false;
      const own = reached.filter((r) => r.at(-1) === button).map((r) => r.slice(0, -1));
      // The likeliest start first, since one that shows a change ends the search: the press this
      // one needed, then a press that changed the state (Start before Stop), then a score's +1.
      const likely = [...own, ...[...opens, ...moved.filter((b) => !opens.includes(b))].map((b) => [b])];
      for (const start of [...likely, ...reached.filter((r) => r.length === 2)]) {
        if (start.includes(button)) continue;
        const prefix: FrameOp[] = start.map((b) => ({ kind: 'event', event: b.event }));
        const pressed = await renderOne({ ...first, crops: undefined, ops: [...prefix, { kind: 'event', event: button.event }], offsets: moments }, false).catch(() => null);
        if (!pressed || stillAfter(pressed, button.event)) continue;
        const without = await settledWithout(prefix).catch(() => null);
        if (!without) continue;
        moves = true;
        if (await shows(without, pressed)) return false;
      }
      // An action that never moves the machine has its own finding above.
      return moves;
    };
    const unpressed = inspection.buttons.length ? await settledWithout([]).catch(() => null) : null;
    // Buttons are judged side by side: one after another, this took longer than the whole matrix.
    const verdicts = await pooled(unpressed ? inspection.buttons : [], async (button) => {
      const first = eventRender(button.event);
      const shot = results.get(first?.name ?? '');
      return Boolean(first && shot && (await drawsNothing(button, first, shot, unpressed!).catch(() => false)));
    });
    for (const [i, nothing] of verdicts.entries()) {
      const button = inspection.buttons[i];
      if (nothing) findings.push(`${eventRender(button.event)!.name}: ${button.label || button.event} shows no change on screen. The machine answers it, but from 20 ms to 10 s after the press every frame is the same as with no press, after the Take${moved.length > 1 ? ' and after each other action tried' : ''}. Draw what it does, or the operator presses it and the viewer sees nothing.`);
    }

    const pictureCheck = await checkPictures({
      keys: plan.pictureKeys,
      sample: plan.valueSets[plan.worked],
      title: (key) => template.fields.find((f) => f.field === key)?.title || key,
      path: plan.renders.find((r) => r.name === 'long-end')?.ops,
      presses: [...moved.map((b) => [b]), ...reached],
      render: (ops, more) => renderOne({ name: 'picture', values: plan.worked, ground: 'video', state: '', ops, offsets: [SETTLED_MS] }, true, more),
      dir,
    });
    findings.push(...pictureCheck.findings);
    plan.notes.push(...pictureCheck.notes);

    findings.push(...tickerLabelProblems, ...sponsorStripProblems, ...standingsProblems);
    const pictures = await Promise.all(frames.map(async (f) => ({
      file: f.file,
      sha256: (await pictureHash(path.join(dir, f.file))) ?? undefined,
      shows: `${f.state}; ${f.values} values on the ${f.ground} ground${f.atMs ? `, at ${f.atMs} ms` : ''}`,
    })));
    const copyOf = copies(pictures);
    const manifest = {
      format: 'noacg-coverage-v1',
      cli: cliVersion(),
      digest,
      template: { name: template.name, type: template.type, resolution: template.resolution },
      grounds: plan.grounds,
      valueSets: plan.valueSets,
      frames: frames.map((f) => (copyOf.has(f.file) ? { ...f, sameAs: copyOf.get(f.file) } : f)),
      crops,
      findings,
      ...(tickerLabelProblems.length ? { tickerLabelProblems } : {}),
      ...(sponsorStripProblems.length ? { sponsorStripProblems } : {}),
      ...(standingsProblems.length ? { standingsProblems } : {}),
      failures,
      notes: plan.notes,
      placement: plan.placement,
    };
    // A render that failed for it is named in here as the graphic's own.
    bridge.bench.unbroken();
    await fs.writeFile(path.join(dir, 'coverage.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    // A fresh review every time: verdicts belong to the frames of this digest. Only a frame whose
    // picture is the very one an earlier verdict closed keeps it.
    // The earlier picture is the hash that review recorded, not the file now on disk: a run that
    // stopped after drawing frames but before writing its review left pictures nobody reviewed.
    const same = new Map<string, SameFrame>();
    for (const p of pictures) {
      const earlier = before.get(p.file);
      if (earlier?.sha256 && earlier.sha256 === p.sha256) same.set(p.file, { verdict: earlier.verdict, sameSince: earlier.sameSince + 1, seenAs: earlier.seenAs });
    }
    const review = reviewFor(digest, pictures, same);
    const toReview = review.frames.length;
    const carried = review.frames.filter((f) => f.carried).length;
    await fs.writeFile(path.join(dir, REVIEW_FILE), `${JSON.stringify(review, null, 2)}\n`);
    out.result({ ok: findings.length === 0 && failures.length === 0, dir, digest, frames: frames.length, toReview, carried, crops: crops.length, findings, failures, notes: plan.notes, placement: plan.placement });
    out.say(`Coverage of "${template.name}": ${frames.length} frame(s) and ${crops.length} crop(s) in ${dir} (${plan.renders.length + 1} renders, grounds ${plan.grounds.join(', ')}).`);
    out.say(`Digest: ${digest}`);
    out.say(`What each frame shows: ${path.join(dir, 'coverage.json')}`);
    out.say(`Verdicts, one per picture: ${path.join(dir, REVIEW_FILE)}, ${toReview} to open${copyOf.size ? `; ${copyOf.size} frame(s) are exact copies of one of them and need no look of their own` : ''}${carried ? ` (${carried} frame(s) look exactly as when you closed them and keep their verdict, marked carried; open the other ${toReview - carried})` : ''}`);
    for (const n of plan.notes) out.say(`Note: ${n}`);
    for (const f of findings) out.say(`Finding: ${f}`);
    for (const f of failures) out.say(`Not shot: ${f}`);
    if (findings.length) return EXIT_FINDINGS;
    // Frames that could not be shot are an IO failure, as in validate --screenshots.
    return failures.length ? EXIT_USAGE : EXIT_OK;
  } finally {
    await bridge.close();
  }
}

/**
 * The first picture an operator loads (#4054): every picture field filled, at each shape, in the
 * settled Take, at the end of the path and after every press that moved the machine. Only a state
 * with something to say leaves a picture, beside the frames and named in its finding. A state that
 * could not be read is a note, not a finding: it says nothing about the graphic.
 */
export async function checkPictures({ keys, sample, title, path: steps, presses, render, dir }: {
  keys: string[];
  sample: Record<string, string>;
  title: (key: string) => string;
  path?: FrameOp[];
  presses: Array<Array<{ event: string; label: string }>>;
  render: (ops: FrameOp[], more: Partial<SequenceOptions>) => Promise<SequenceShot>;
  dir: string;
}): Promise<{ findings: string[]; notes: string[] }> {
  const findings: string[] = [];
  const notes: string[] = [];
  if (!keys.length) return { findings, notes };
  const pressName = (press: Array<{ event: string }>) => press.map((b) => safe(b.event, 'x')).join('-');
  const starts: Array<{ name: string; state: string; ops: FrameOp[] }> = [
    { name: 'take', state: 'after the Take', ops: [] },
    ...(steps ? [{ name: 'end', state: 'at the last step', ops: steps }] : []),
    ...presses.map((press, i) => ({
      // Two events can read the same once made safe for a file name.
      name: `event-${pressName(press)}${presses.slice(0, i).some((p) => pressName(p) === pressName(press)) ? `-${i + 1}` : ''}`,
      state: `after ${press.map((b) => b.label || b.event).join(' and ')}`,
      ops: press.map((b) => ({ kind: 'event' as const, event: b.event })),
    })),
  ];
  const cases = PICTURE_SHAPES.flatMap((shape) => starts.map((start) => ({ shape, start })));
  const readCase = async ({ shape, start }: (typeof cases)[number]) => {
    const loaded = keys.map((key) => [key, fixturePhoto(key, shape.width, shape.height)]);
    const shot = await render(start.ops, { data: { ...sample, ...Object.fromEntries(loaded) }, readTexts: Object.fromEntries(loaded.map(([key, uri]) => [uri, key])) });
    const reads = shot.reads ?? [];
    // Only a text that is covered or outside asks how it stood without the pictures.
    const suspect = reads.some((r) => r.texts.some((t) => t.outside > 0 || Object.keys(t.covered).length));
    const bare = suspect ? (await render(start.ops, { data: { ...sample, ...Object.fromEntries(keys.map((key) => [key, ''])) }, readTexts: {} })).reads ?? [] : [];
    const problems = reads.flatMap((r) => pictureTextProblems(r.texts, bare.map((b) => b.texts), Object.values(sample)).map((p) => ({ ...p, image: r.image })));
    return problems.filter((p, i) => problems.findIndex((q) => q.key === p.key && q.text === p.text) === i);
  };
  // The picture of a fault fixed since the last run would still be there, saying otherwise.
  const stale = (await fs.readdir(dir)).filter((file) => /^picture-(wide|tall)-.*\.(jpg|png)$/.test(file));
  await Promise.all(stale.map((file) => fs.rm(path.join(dir, file), { force: true })));
  const said = new Set<string>();
  for (let i = 0; i < cases.length; i += PARALLEL) {
    const batch = cases.slice(i, i + PARALLEL);
    const reads = await Promise.allSettled(batch.map(readCase));
    for (const [j, read] of reads.entries()) {
      const { shape, start } = batch[j];
      const name = `picture-${shape.name}-${start.name}`;
      if (read.status === 'rejected') {
        notes.push(`${name}: the picture check could not be made (${read.reason instanceof Error ? read.reason.message.split('\n')[0] : String(read.reason)})`);
        continue;
      }
      const fresh = read.value.filter((p) => !said.has(`${p.key ?? ''}|${p.text}`));
      if (!fresh.length) continue;
      // One finding a picture, however many texts it hides: they have one cause.
      for (const [n, key] of [...new Set(fresh.map((p) => p.key))].entries()) {
        const its = fresh.filter((p) => p.key === key);
        const file = `${name}${n ? `-${n + 1}` : ''}.${extOf(its[0].image)}`;
        await fs.writeFile(path.join(dir, file), its[0].image);
        const texts = its.map((p) => {
          said.add(`${p.key ?? ''}|${p.text}`);
          return `"${p.text.length > 60 ? `${p.text.slice(0, 60)}...` : p.text}"${key ? ` (${Math.round(p.share * 100)}%)` : ''}`;
        });
        const picture = key ? `a ${shape.words} picture in ${title(key)} covers` : `a ${shape.words} picture pushes out of the frame`;
        findings.push(`${name}: ${start.state}, ${picture} the text ${texts.join(', ')}. Give the picture a box of its own, clear of the text. See ${file}.`);
      }
    }
  }
  return { findings, notes };
}

/** The sha256 of a frame file, or null when there is none. */
async function pictureHash(file: string): Promise<string | null> {
  const bytes = await fs.readFile(file).catch(() => null);
  return bytes ? createHash('sha256').update(bytes).digest('hex') : null;
}

/** The frames the review already in `dir` lists, by file: the picture hash it recorded, the
 *  verdict that closed each (empty when open), and for how many runs each had been the same. */
async function earlierPictures(dir: string) {
  const review: unknown = await fs.readFile(path.join(dir, REVIEW_FILE), 'utf8').then(JSON.parse, () => null);
  return new Map(earlierFrames(review).map((f) => [f.file, f]));
}

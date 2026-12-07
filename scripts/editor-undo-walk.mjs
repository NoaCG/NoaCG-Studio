// THE EDITOR UNDO WALK, run by e2e/editor-commands.spec.ts on the real store.
//
// Feature: editor undo and redo over a sequence of layer edits.
// Rule: undoing a walk of up to 25 edits restores each saved graphic in turn, back to the first;
//   redoing restores each edited one.
// Checks: the walk in e2e/editor-commands.spec.ts; single edits, one undo and one redo, in
//   e2e/editor-*.spec.ts.
// Evidence: no failing walk; a failure prints its seed and the shortest failing steps.
// Replay: UNDO_SEED=<seed> UNDO_STEPS=<steps> npm run test:e2e -- e2e/editor-commands.spec.ts -g "random walks"
// Not covered: what the canvas renders; groups, steps, keys, paths, folders, images; the
//   30-step history cap.
//
// One self-contained function, so the spec can hand its text to the page
// (`runUndoWalks.toString()`).
//
// Each walk is a seeded sequence of layer edits through one `EditorSession`, with undo and redo
// mixed in. The oracle is the list of saved graphics the walk itself recorded, never the session's
// own stacks:
//
//   undo     every undo restores exactly the graphic saved before that edit, back to the start;
//   redo     every redo restores exactly the graphic that edit saved;
//   cut      an edit after an undo leaves nothing to redo;
//   refusal  a refused or unchanged edit changes neither the graphic nor the history;
//   stacks   the session's undo depth is the store's own (when the caller can read the store).
//
// Only the saved graphic is compared (the whole template as JSON), never selection or playhead.
// Walks stay under the 30-step history cap, so every edit is still undoable at the end.
// A failing walk is reported with its seed and the shortest prefix of it that still fails.

/**
 * @param {(seed: number) => { session: any, readTimeline: (template: any) => { parts: { selector: string }[] }, storeDepth?: () => number }} open
 *   Opens a session on the SAME starting graphic for every call. A walk ends back on that graphic.
 * @param {{ seeds: number, steps: number, only?: number }} options `only` replays one seed.
 */
export function runUndoWalks(open, { seeds, steps, only }) {
  if (steps > 30) throw new Error('Keep a walk within the 30-step history cap.');
  const rng = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); };
  const walk = (seed, count) => {
    const { session, readTimeline, storeDepth } = open(seed);
    const random = rng(seed), pick = (list) => list[Math.floor(random() * list.length)];
    const saved = () => JSON.stringify(session.port.read());
    const depth = () => session.commandState().history;
    const base = depth().undo, states = [saved()], trace = [], bad = [];
    if (base + count > 30) throw new Error(`The session opens ${base} undo steps deep: a ${count}-step walk would pass the 30-step history cap.`);
    const fail = (check, text) => bad.push({ check, text: `${text} (after ${trace.length} trace lines)` });
    const travel = (direction, to, check) => {
      if (direction === 'undo') session.undo(); else session.redo();
      if (saved() !== states[to]) fail(check, `${direction} did not restore saved graphic ${to}`);
    };
    let top = 0, edits = 0, refused = 0, unchanged = 0;
    for (let i = 0; i < count; i += 1) {
      const selectors = readTimeline(session.port.read()).parts.map((part) => part.selector);
      const kind = pick(['layer.create', 'layer.create', ...(selectors.length ? ['layer.duplicate', 'layer.delete', 'base.set', 'base.set', 'layer.rename', 'layer.visibility', 'layer.reorder', 'text.set'] : [])]);
      const selector = pick(selectors);
      const operation = kind === 'layer.create' ? { kind, geometry: { shape: pick(['rectangle', 'ellipse', 'text']), x: Math.floor(random() * 800), y: Math.floor(random() * 400), width: 20 + Math.floor(random() * 300), height: 20 + Math.floor(random() * 200) } }
        : kind === 'base.set' ? { kind, selector, values: { x: Math.floor(random() * 900), y: Math.floor(random() * 500) } }
        : kind === 'layer.rename' ? { kind, selector, label: `L${Math.floor(random() * 5)}` }
        : kind === 'layer.visibility' ? { kind, selector, hidden: random() < 0.5 }
        : kind === 'layer.reorder' ? { kind, selector, direction: pick(['forward', 'backward']) }
        : kind === 'text.set' ? { kind, selector, text: `T${Math.floor(random() * 5)}` }
        : { kind, selector };
      const before = saved(), history = depth();
      let refusal = null;
      try {
        session.execute({ documentId: session.documentId, expected: session.version(), transactionId: `walk-${seed}-${count}-${i}-${Math.floor(random() * 1e9)}`, operations: [operation] });
      } catch (cause) { refusal = String(cause?.message ?? cause); }
      const after = saved();
      if (refusal !== null || after === before) {
        if (refusal !== null) refused += 1; else unchanged += 1;
        trace.push(`${refusal !== null ? 'refused' : 'unchanged'} ${JSON.stringify(operation)}${refusal !== null ? ` :: ${refusal.slice(0, 70)}` : ''}`);
        if (after !== before) fail('refusal', 'a refused edit changed the graphic');
        if (depth().undo !== history.undo || depth().redo !== history.redo) fail('refusal', 'a refused or unchanged edit changed the history');
        continue;
      }
      states.length = top + 1; states.push(after); top += 1; edits += 1;
      trace.push(JSON.stringify(operation));
      if (depth().undo !== base + top) fail('undo', `undo depth ${depth().undo}, expected ${base + top}`);
      if (depth().redo !== 0) fail('cut', 'an edit left something to redo');
      if (storeDepth && storeDepth() !== depth().undo) fail('stacks', `session undo depth ${depth().undo}, store ${storeDepth()}`);
      if (random() < 0.25) {
        const back = Math.min(1 + Math.floor(random() * 3), top), forward = Math.floor(random() * (back + 1));
        for (let j = 0; j < back; j += 1) travel('undo', top -= 1, 'undo');
        for (let j = 0; j < forward; j += 1) travel('redo', top += 1, 'redo');
        trace.push(`undo x${back}, redo x${forward}`);
        if (storeDepth && storeDepth() !== depth().undo) fail('stacks', `session undo depth ${depth().undo}, store ${storeDepth()}`);
      }
    }
    // Unwind to the start, wind to the newest edit, and leave the document as it was found.
    while (top > 0) travel('undo', top -= 1, 'undo');
    if (depth().undo !== base) fail('undo', `undo depth ${depth().undo} at the start, expected ${base}`);
    while (top < states.length - 1) travel('redo', top += 1, 'redo');
    if (depth().redo !== 0) fail('redo', 'something is left to redo at the newest edit');
    while (top > 0) travel('undo', top -= 1, 'undo');
    return { bad, trace, edits, refused, unchanged, restored: saved() === states[0] };
  };
  const result = { walks: 0, edits: 0, refused: 0, unchanged: 0, kinds: {}, failing: [] };
  for (let seed = only ?? 1; seed <= (only ?? seeds); seed += 1) {
    let run = walk(seed, steps);
    result.walks += 1; result.edits += run.edits; result.refused += run.refused; result.unchanged += run.unchanged;
    for (const line of run.trace) if (line.startsWith('{')) { const { kind } = JSON.parse(line); result.kinds[kind] = (result.kinds[kind] ?? 0) + 1; }
    if (!run.bad.length) continue;
    // A walk that did not end on the starting graphic leaves no clean start for another: report
    // it as it is and stop. On a fresh document per walk it never happens.
    let shortest = steps;
    for (let n = 1; run.restored && n < steps; n += 1) { const prefix = walk(seed, n); if (prefix.bad.length) { shortest = n; run = prefix; break; } }
    result.failing.push({ seed, steps: shortest, bad: run.bad, trace: run.trace });
    if (!run.restored) break;
  }
  return result;
}

/** The failure text: every failing seed, and the first one's shortest walk with its replay line. */
export function describeUndoWalks(result, replay) {
  const [first] = result.failing;
  if (!first) return '';
  return `${result.failing.length} of ${result.walks} walks fail (seeds ${result.failing.slice(0, 12).map((f) => f.seed).join(', ')})\n` +
    `seed ${first.seed}, first ${first.steps} steps (replay: ${replay(first)}):\n  ${first.trace.join('\n  ')}\n` +
    first.bad.map((b) => `${b.check}: ${b.text}`).join('\n');
}

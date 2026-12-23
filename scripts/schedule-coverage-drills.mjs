// The parts of the ci13 coverage drills that no report runs: the per-contract job lists and the
// culprit replay. scripts/schedule-coverage.test.mjs drives them against the report's own rules
// (docs/work-specs/cicd-improvement/evidence/phase-ci13.md, sections 2 and 3).
import { E2E_SHARDS } from './schedule-coverage.mjs';

/**
 * The contracts the ci13 evidence measures one by one, each with the jobs that carry it in each
 * workflow that can. catalog-gates.yml does not run engine-floor or the E2E suite, so those two
 * have one carrier: the nightly. The whole-nightly contract is NIGHTLY_JOBS.
 */
export const CONTRACTS = {
  'catalog battery (emit, calibration, four sweeps)': {
    'nightly.yml': ['Catalog calibration tripwire', 'Type floor, overflow sweep and field coverage'],
    'catalog-gates.yml': ['Which designs', 'Emit fingerprints and catalog specs', 'Type floor, overflow, field coverage, numerals'],
  },
  'engine-floor': { 'nightly.yml': ['Type floor, overflow sweep and field coverage'] },
  'full E2E suite': { 'nightly.yml': ['Nightly shard plan', E2E_SHARDS, 'Combined nightly report'] },
};

/**
 * Culprit replay over a red run's range. `range` is the landings between the last green complete
 * run (exclusive) and the red run's commit (inclusive), oldest first. `verdictAt(sha)` is the
 * replayed check's result AT THAT EXACT COMMIT: 'pass', 'fail' or undefined when not replayed.
 * `prVerdictAt(sha)`, optional, is that landing's own pre-merge result for the same check.
 *
 * The culprit is the first landing that fails when its predecessor passes (the base before the
 * range passed: it was green). A later landing that passes again is a CORRECTED SUCCESSOR: the
 * defect is still attributed to the culprit, and listed as masked, because a green run at the
 * successor would have hidden it. A culprit whose own PR passed the same check failed only in
 * combination with earlier landings: an interaction. A landing without a replay verdict leaves the
 * attribution unresolved, never guessed.
 */
export function replayCulprit(range, verdictAt, prVerdictAt = () => undefined) {
  const unresolved = [];
  const defects = [];
  let previous = 'pass';
  for (const sha of range) {
    const v = verdictAt(sha);
    if (v === undefined) {
      unresolved.push(sha);
      previous = undefined;
      continue;
    }
    if (v === 'fail' && previous === 'pass') defects.push({ culprit: sha, correctedBy: null, interaction: prVerdictAt(sha) === 'pass' });
    if (v === 'fail' && previous === undefined) unresolved.push(sha);
    if (v === 'pass' && previous === 'fail' && defects.length) defects[defects.length - 1].correctedBy ??= sha;
    previous = v;
  }
  const masked = defects.filter((d) => d.correctedBy !== null);
  return { culprit: defects[0]?.culprit ?? null, defects, masked, unresolved, resolved: unresolved.length === 0 };
}

// A GROWTH LIMIT WARNS, IT DOES NOT STOP A LANDING (owner, 2026-12-24).
//
// A check whose only finding is that something grew past a limit (a file, a test's time limit)
// prints one line through here and passes. After the landing scripts/growth-note-issues.mjs
// (post-land.yml) keeps one issue per subject. A check that finds something broken still fails.

/** Every subject a check may report, and how its issue is kept (scripts/growth-note-issues.mjs). */
export const SUBJECTS = {
  'dated lines in instruction files': { check: ['check-contract-evidence.mjs'] },
  'wizard file length': { check: ['check-file-budgets.mjs'] },
  'goals document length': { check: ['check-goals-budget.mjs'] },
  'root instruction file size': { check: ['compile-contracts.mjs', '--check'] },
  'instruction chain room': { check: ['check-shared-instructions.mjs'] },
  'workflow file length': { check: ['check-shared-instructions.mjs'] },
  'test time limit': { landings: true },
  'agent tool description size': { annotation: true },
};

export const titleFor = (subject) => `Growth note: ${subject}`;

/** The line for one note: an annotation on GitHub Actions, plain text elsewhere. Pure. */
export function noteLine(subject, text, actions = process.env.GITHUB_ACTIONS === 'true') {
  if (!Object.hasOwn(SUBJECTS, subject)) throw new Error(`"${subject}" is not a growth-note subject (scripts/growth-note.mjs), so no issue would be kept for it`);
  const line = String(text).replace(/\s*[\r\n]+\s*/g, ' ').trim();
  return actions ? `::warning title=${titleFor(subject)}::${line.replace(/%/g, '%25')}` : `${titleFor(subject)}: ${line}`;
}

export function growthNote(subject, text) {
  console.log(noteLine(subject, text));
}

// What Creator reads of NoaCG Studio's own source has to start Creator's tests when it changes. The list is
// the one of paths in .github/workflows/creator.yml, and ci.yml reads it there.
import fs from 'node:fs';
import path from 'node:path';

/** The files that reached what esbuild made, from the top of the repository. */
export const readBy = (metafile, root) => Object.values(metafile.outputs).flatMap(({ inputs }) => Object.entries(inputs))
  .filter(([, { bytesInOutput }]) => bytesInOutput)
  .map(([one]) => path.relative(root, path.resolve(root, one.replace(/^raw:/, ''))).replaceAll('\\', '/'));

/** Those of the files that start no test. */
export function notListed(files, workflow) {
  const paths = workflow.split(/^concurrency:/m)[0].split(/^ {4}paths:/m)[1] ?? '';
  const listed = [...paths.matchAll(/^ +- '([^!'][^']*)'/gm)].map(([, one]) => one);
  return [...new Set(files)].filter((file) => !listed.some((one) => (one.endsWith('/**') ? file.startsWith(one.slice(0, -2)) : file === one)));
}

/** Stops the run when a file is missing in the list. */
export function mustBeListed(files, root) {
  const missing = notListed(files, fs.readFileSync(path.join(root, '.github', 'workflows', 'creator.yml'), 'utf8'));
  if (missing.length) { console.error(`Creator reads these, and creator.yml starts no test when they change: ${missing.join(', ')}`); process.exitCode = 1; }
}

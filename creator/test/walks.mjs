// The walks through Creator's window, one after the other, each with its pictures in a folder of its own:
//   node test/walks.mjs <pictures> window window-speak
// A walk that stops may run once more, one in a run. When it then goes through, the run is good, and
// creator.yml files an issue with what stopped it. When it stops twice, the run is red.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** One walk as a program of its own, on Linux with a screen of its own. */
export function run(file, pictures) {
  const walk = [process.execPath, file, pictures];
  const [program, ...given] = process.platform === 'linux' ? ['xvfb-run', '-a', '-s', '-screen 0 1600x1000x24', ...walk] : walk;
  return new Promise((resolve) => {
    let said = '';
    const child = spawn(program, given, { stdio: ['ignore', 'pipe', 'pipe'] });
    // Both: xvfb-run puts what goes wrong into the other one.
    for (const from of ['stdout', 'stderr']) child[from].on('data', (more) => { process[from].write(more); said += more; });
    child.on('error', (error) => resolve({ good: false, said: `After "start": ${error.message}` }));
    // Not `close`: a program that the walk left behind can hold the pipes. What was said last still
    // arrives, then they are let go, or this program would wait for that one.
    child.on('exit', (code) => setTimeout(() => {
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ good: code === 0, said });
    }, 500));
  });
}

/** @returns {Promise<{good: boolean, again: null | {walk: string, step: string, error: string}}>} */
export async function walkAll(walks, pictures, one = (walk, folder) => run(fileURLToPath(new URL(`${walk}.mjs`, import.meta.url)), folder)) {
  let again = null;
  for (const walk of walks) {
    let { good, said } = await one(walk, path.join(pictures, walk));
    if (!good && !again) {
      const [, step = 'start', error = 'It said nothing.'] = /^After "(.*?)": (.*)$/m.exec(said) ?? [];
      again = { walk, step: step.slice(0, 100), error: error.slice(0, 300) };
      console.error(`${walk} stopped after "${step}". It gets its second try.`);
      ({ good } = await one(walk, path.join(pictures, `${walk}, second try`)));
    }
    if (!good) return { good, again };
  }
  return { good: true, again };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [pictures, ...walks] = process.argv.slice(2);
  const { good, again } = await walkAll(walks, path.resolve(pictures));
  if (!good) process.exitCode = 1;
  else if (again && process.env.GITHUB_OUTPUT) {
    const os = process.env.RUNNER_OS;
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${os}-${process.env.PART}=${JSON.stringify({ ...again, os })}\n`);
    console.log(`::warning title=Creator's window test needed a second try::${again.walk} stopped after "${again.step}" once`);
  }
}

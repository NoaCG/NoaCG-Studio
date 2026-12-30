import { rmSync } from 'node:fs';
import { app } from 'electron';

const trial = process.argv.includes('--trial-start');
const end = (code) => app.exit(code);
if (trial) {
  // Electron would show a window about the fault, and wait for somebody to close it.
  for (const fault of ['uncaughtException', 'unhandledRejection']) process.on(fault, (error) => { console.error(error); end(1); });
  setTimeout(end, 90_000, 1);
}
const { start } = await import('./start.mjs');
// Not awaited: Electron is ready only after this file has ended.
void (trial ? tryStart() : start());

/** The installer asks a new version to start once, out of sight, before it takes the place of the old one. The exit
 *  code 10 is the yes. Nothing of the person's is read or changed. */
async function tryStart() {
  // Always the same one, because the last of it can only go when the program has ended.
  const data = `${app.getPath('temp')}/NoaCG Creator trial start`;
  rmSync(data, { recursive: true, force: true });
  const { window } = await start({ data, trial: true });
  // The page has drawn what the program told it.
  await window.webContents.executeJavaScript(`new Promise((done) => { const look = () => (document.getElementById('version').textContent === ${JSON.stringify(`Version ${app.getVersion()}`)} ? done() : setTimeout(look, 100)); look(); })`);
  // Not 0, which an early end without a fault would give too.
  end(10);
}

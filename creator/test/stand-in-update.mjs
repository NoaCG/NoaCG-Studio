// A newer version for the window: its file and its list of releases lie in the folder of the test. The checks of the
// file are in ours.test.mjs and update.test.mjs, and a real update on Windows in update.mjs.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const NAME = 'NoaCG-Creator-0.2.0-Setup.exe';
export const LIST = [{ tag_name: 'creator-v0.2.0', name: 'NoaCG Creator 0.2.0', draft: false, assets: [{ name: NAME, browser_download_url: 'https://x.test/setup', size: 9 }, { name: `${NAME}.sigstore.json`, browser_download_url: 'https://x.test/proof', size: 5 }] }];

export const standInUpdate = (root) => ({
  able: true,
  fetch: async (url) => {
    await globalThis.slow;
    // Without the file there is no internet.
    if (url.startsWith('https://api.github.com/')) return new Response(fs.readFileSync(path.join(root, 'releases.json')));
    return new Response(url.endsWith('setup') ? 'installer' : 'proof');
  },
  ours: (proof) => (proof === 'proof' ? [createHash('sha256').update('installer').digest('hex')] : []),
  launch: async (file, args) => { fs.appendFileSync(path.join(root, 'installed.txt'), `${path.basename(file)} ${args.join(' ')}\n`); },
});

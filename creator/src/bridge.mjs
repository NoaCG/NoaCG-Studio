// NoaCG's own page, opened in this program: it makes, reads, checks and exports graphics
// (cli/src/bridgeClient.ts). One browser serves everybody here, so it closes with the last of them.
import { inWords } from './check.mjs';
import { freshPage } from './page.mjs';

let users = 0;

/** @returns {Promise<{ bridge: import('@noacg/cli/dist/bridgeClient.js').BridgeClient, close: () => Promise<void> }>} */
export async function openBridge() {
  const [{ BridgeClient }, { closeBrowser }] = await Promise.all([import('@noacg/cli/dist/bridgeClient.js'), import('@noacg/cli/dist/browser.js')]);
  const leave = async () => { users -= 1; if (!users) await closeBrowser(); };
  users += 1;
  try {
    const bridge = await BridgeClient.connect();
    let open = true;
    return { bridge, close: async () => {
      if (!open) return;
      open = false;
      try { await bridge.close(); } finally { await leave(); }
      void freshPage();
    } };
  } catch (error) {
    await leave();
    throw new Error(inWords(error.message), { cause: error });
  }
}

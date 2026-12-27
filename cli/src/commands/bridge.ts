// `noacg bridge` - NoaCG Bridge, the local process that lets the NoaCG page drive a playout
// server (docs/BRIDGE.md).
//
// WHY THIS EXISTS AT ALL: a browser has one socket primitive, `WebSocket`, and it is an HTTP
// Upgrade handshake, not a socket. Pointed at AMCP on 5250 the browser connects, sends a GET,
// CasparCG answers with an AMCP status line, and the handshake dies with
// ERR_INVALID_HTTP_RESPONSE. No server setting fixes that (measured 2026-08-24, Chromium 149),
// so the socket has to live in a local process - this one. It is a command in the CLI the
// project already ships, and the NoaCG-Bridge-<version>.exe download is this same command packaged with
// Node inside, so there is one helper and not a family of them.
//
// The Bridge runs on the OPERATOR's machine and binds 127.0.0.1 only. CasparCG may be anywhere
// on the studio LAN - only AMCP crosses it, exactly as the CasparCG Client does today. Binding
// 0.0.0.0 would turn any web page the operator visits into a remote for the playout box, so
// the command refuses to.

import path from 'node:path';
import { bridgeVersion, configDir, noacgUrl } from '../config.js';
import { launchUrl } from '../openUrl.js';
import { EXIT_OK, flagBool, flagList, flagNumber, flagString, refuseBareFlags, refuseStray, UsageError, type Out, type ParsedArgs } from '../output.js';
import { casparcgAdapter } from '../playout/adapters/casparcg.js';
import { ografAdapter } from '../playout/adapters/ograf.js';
import { createObsAdapter } from '../playout/adapters/obs.js';
import { createDataFiles } from '../playout/dataFile.js';
import { fileVmixOutputStore } from '../playout/vmixOutputs.js';
import { allowedOrigins, createBridgeServer, DEFAULT_BRIDGE_PORT } from '../playout/server.js';
import { isLoopbackHost } from '../playout/loopback.js';
import { PLAYOUT_V } from '../playout/protocol.js';
import { STOP_GRACE_MS, stopper } from '../playout/stopServer.js';
import { PairingCodes, resolveToken } from '../playout/token.js';

/** The page that pairs a browser with this Bridge: a query route the studio renders instead of
 *  itself. The code is one-time and short-lived; the token never travels in a URL. */
export function pairingUrl(port: number, code: string): string {
  return `${noacgUrl()}/app?bridge=${port}&code=${encodeURIComponent(code)}`;
}

/** The window's second step, by the system this Bridge runs on: vMix is only ever on Windows. */
export function connectStep(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'win32') return ['  2. vMix and OBS on this computer connect by themselves. For CasparCG, enter', '     the IP address of your server on that page.'];
  return ['  2. OBS on this computer connects by itself. For CasparCG, enter the IP address', '     of your server on that page.'];
}

/** Why a second Bridge does not start, in an operator's words. */
const portTaken = (port: number) =>
  `another program on this computer already uses port ${port}, most likely a NoaCG Bridge that is already running. Use that one, or close it and start this one again.`;

export async function runBridge(args: ParsedArgs, out: Out): Promise<number> {
  refuseStray('bridge', args._.slice(1), 'no argument');
  const bind = flagString(args, 'host') ?? '127.0.0.1';
  if (!isLoopbackHost(bind)) {
    throw new UsageError(
      `Refusing to bind ${bind}. The Bridge holds a socket to your playout server, so a non-loopback bind would let any page on the network drive it. Use 127.0.0.1.`,
    );
  }
  const port = flagNumber(args, 'port') ?? DEFAULT_BRIDGE_PORT;
  // vMix on this computer, at its TCP API's own port unless the studio moved it.
  const vmixPort = flagNumber(args, 'vmix-port');
  if (vmixPort !== undefined && (!Number.isInteger(vmixPort) || vmixPort < 1 || vmixPort > 65535)) throw new UsageError('--vmix-port is a port number from 1 to 65535.');
  // Only Bridge startup needs the vMix XML parser.
  const { createVmixAdapter } = await import('../playout/adapters/vmix.js');
  const vmixStorage = await fileVmixOutputStore();
  const vmix = createVmixAdapter({ port: vmixPort, outputs: vmixStorage.outputs, ownershipProblem: vmixStorage.ownershipProblem, mediaFile: path.join(configDir(), 'vmix-setup.json'), log: line => { if (args.flags.quiet !== true) out.log(`[bridge] ${line}`); } });
  // OBS on this computer, its settings read from OBS's own config at every connect. A portable OBS
  // keeps that config in its own folder, named here (docs/work-specs/bridge-obs-adapter).
  refuseBareFlags(args, ['obs-config']);
  const obsConfig = flagString(args, 'obs-config');
  if (obsConfig !== undefined && !obsConfig.trim()) throw new UsageError("--obs-config names a portable OBS's config folder.");
  const obs = createObsAdapter({ configDir: obsConfig });
  const token = await resolveToken(flagString(args, 'token'), args.flags['new-token'] === true);
  const origins = allowedOrigins(flagList(args, 'origin'));
  const quiet = args.flags.quiet === true;
  // OSC cues send to this computer, the studio network and VPNs. Public internet addresses only
  // when the person at this computer starts the Bridge to allow them (osc-control-cues D6).
  const allowPublicOsc = flagBool(args, 'allow-public-osc', false);
  // Enter asks for a new link only where somebody can press it: a window or a terminal, never a
  // Bridge started by another program with no keyboard behind it.
  const keyboard = Boolean(process.stdin.isTTY);
  const pairings = new PairingCodes();
  const first = pairings.mint();
  // Data files are chosen in Windows' own file window, so only Windows offers them.
  const dataFiles = process.platform === 'win32' ? createDataFiles({ file: path.join(configDir(), 'data-files.json') }) : undefined;
  const server = createBridgeServer(
    { dataFiles, token, origins, adapters: [casparcgAdapter, ografAdapter, vmix, obs], version: bridgeVersion(), pairings, keyboard, allowPublicOsc },
    (line) => {
      if (!quiet) out.log(`[bridge] ${line}`);
    },
  );

  const stopServer = stopper(server);

  await new Promise<void>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EADDRINUSE' ? new Error(portTaken(port)) : e));
    server.listen(port, '127.0.0.1', resolve);
  });
  await vmixStorage.claim?.();

  const address = `http://127.0.0.1:${port}`;
  const pairUrl = pairingUrl(port, first.code);
  out.result({ ok: true, address, token, origins, v: PLAYOUT_V, pairUrl });
  // What the window says is what the pairing page says (docs/work-specs/studio-day-playout D8): one
  // line per step, and how to pair another browser, which is a link copied into it.
  out.say('');
  out.say(`  NoaCG Bridge ${bridgeVersion()} is running. Leave this window open.`);
  out.say('');
  out.say('  1. Pair your browser with this link. It works once, within two minutes.');
  out.say(`       ${pairUrl}`);
  out.say(`     To pair another browser, copy the link into it${keyboard ? ', or press Enter here for a new one' : ''}.`);
  for (const line of connectStep()) out.say(line);
  out.say('');
  out.say(`  Bridge address    ${address}`);
  out.say(`  Allowed origins   ${origins.join(', ')} (plus any localhost port)`);
  out.say('  Press Ctrl+C to stop.');

  // The browser opens by default: the exe is double-clicked by somebody who should not have to
  // copy a link. `--no-open` for terminals and for a Bridge that starts with the machine.
  if (flagBool(args, 'open', true)) launchUrl(pairUrl);

  // ENTER: a new one-time link for another browser (D19). Read line by line in the terminal's own
  // mode, never raw, so Ctrl+C still reaches the process as the signal that stops it below.
  const onLine = () => {
    out.say('');
    out.say('  A new pairing link. It works once, within two minutes:');
    out.say(`       ${pairingUrl(port, pairings.mint().code)}`);
  };
  if (keyboard) {
    process.stdin.on('data', onLine);
    // Listening must not keep a stopped Bridge alive: the server holds the process, not the keyboard.
    process.stdin.unref();
  }

  // An ordinary exit waits for every file read, and one on a network share that has gone can take minutes.
  const end = () => (dataFiles?.waiting() ? process.kill(process.pid, 'SIGKILL') : process.exit(EXIT_OK));

  // Run until killed. The Bridge is a foreground service, like a dev server.
  await new Promise<void>((resolve) => {
    let since = 0;
    const stop = () => {
      // Pressed again: the person does not want to wait for the answer being worked on. One press can
      // arrive twice under npx, so a second one right after the first is the same press.
      if (since) {
        if (performance.now() - since > 250) end();
        return;
      }
      since = performance.now();
      if (keyboard) process.stdin.off('data', onLine).pause();
      // An open file window would hold its request, and so the stop.
      dataFiles?.close();
      // vMix and OBS last, so an action in progress there can still finish.
      stopServer(() => {
        vmix.close();
        obs.close();
        // An action whose page has gone still finishes; a request to a server that never answers ends too.
        setTimeout(end, STOP_GRACE_MS).unref();
        resolve();
      });
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    // Closing a terminal window on macOS or Linux hangs up, which would end the Bridge at once and could
    // leave a Take half done. It can be told more than once, and nobody pressed anything, so a repeat never
    // hurries the stop. Reading or printing in a window that is gone fails, and must not end it either.
    if (process.platform !== 'win32') {
      const hangUp = () => {
        if (!since) stop();
      };
      process.on('SIGHUP', hangUp);
      for (const stream of [process.stdin, process.stdout, process.stderr]) {
        stream.on('error', (e: NodeJS.ErrnoException) => {
          if (e.code === 'EIO') hangUp();
        });
      }
    }
  });
  return EXIT_OK;
}

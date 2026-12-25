// The LOCAL-CONTROL bundle: everything an exported overlay package ships so core local
// playout and control work fully offline with no command-line setup — a tiny localhost
// relay (two stdlib implementations of ONE protocol, local-relay/relay.ps1 + relay.py),
// double-click launchers per OS, and the package manifest the shared controller reads.
// The launchers are the door: a student double-clicks one, the relay serves the package
// over http://localhost:<port>/ and opens the operator page; OBS/vMix browser sources
// point at the graphics on that address and the panel drives them through the relay's
// ordered log (BroadcastChannel can never cross into another browser engine).

import type JSZip from 'jszip';
import { LAUNCHERS } from './launcherNames.ts';
import relayPs1 from './local-relay/relay.ps1?raw';
import relayPy from './local-relay/relay.py?raw';

/** The package manifest (protocol v1) — what the operator surface needs to know about the
 *  package without parsing HTML: which graphics exist, their files, their layers. */
export interface LocalControlPayload {
  v: 1;
  show: { name: string };
  graphics: PackagedSource[];
}

export interface PackagedSource {
  name: string;
  file: string;
  layer: number;
  /** What an OBS or vMix source loads, relative to the relay's address: the file, plus
   *  `?stream=program` when it must wait for the controller. The guide and the launcher's window
   *  both print this, so an operator never meets an address that airs a graphic by itself. */
  source: string;
  /** An OBS scene's settled file: it belongs in its scene's hidden group, not on a source of its
   *  own, so both texts set it apart. */
  fallback?: true;
}

/** How a production's graphic is loaded (#4154): it waits for the controller, or the whole pool
 *  would go on air as OBS or vMix loads it. A settled scene file has no address to wait at. */
export function productionSource(graphic: { name: string; file: string; layer: number }, settled: boolean): PackagedSource {
  return settled ? { ...graphic, source: graphic.file, fallback: true } : { ...graphic, source: `${graphic.file}?stream=program` };
}

const LAUNCHER_CMD = `@echo off
rem NoaCG local controller launcher (Windows). Starts the bundled relay - it serves this
rem folder at http://localhost:<port>/ and opens the operator page. Keep the window open
rem while operating; Ctrl+C (or closing it) stops the relay.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0relay.ps1"
pause
`;

const LAUNCHER_POSIX = `#!/bin/sh
# NoaCG local controller launcher. Starts the bundled relay - it serves this folder at
# http://localhost:<port>/ and opens the operator page. Ctrl+C stops it.
cd "$(dirname "$0")"
exec python3 relay.py
`;

/** A regular file anyone may read and run. */
const EXECUTABLE = 0o100755;

/** The zip a browser downloads. JSZip writes the launchers' execute permission only for the UNIX
 *  platform, and without it macOS and Linux refuse to start them (#4160). Windows ignores it. */
export function packageBlob(zip: JSZip): Promise<Blob> {
  return zip.generateAsync({ type: 'blob', platform: 'UNIX' });
}

/** Write the relay + launchers + manifest into the package root. */
export function addLocalControlBundle(root: JSZip, payload: LocalControlPayload, names = LAUNCHERS): void {
  root.file('relay.ps1', relayPs1);
  root.file('relay.py', relayPy);
  root.file(names.cmd, LAUNCHER_CMD);
  root.file(names.command, LAUNCHER_POSIX, { unixPermissions: EXECUTABLE });
  root.file(names.sh, LAUNCHER_POSIX, { unixPermissions: EXECUTABLE });
  root.file('payload.json', JSON.stringify(payload, null, 2));
}

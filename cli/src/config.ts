// Configuration: where the deployment is, which browser to use, where the CLI keeps its files.
//
// Everything is an environment variable or a default - a CLI that a coding agent drives must be
// configurable without a prompt. NOACG_URL names the NoaCG deployment to drive (its /bridge page)
// and, later, to save into; it defaults to the hosted studio and takes a self-host or a local
// dev server just as well.

import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';

/** The deployment's origin, trailing slash stripped. */
export function noacgUrl(): string {
  const raw = process.env.NOACG_URL?.trim() || 'https://noacg.studio';
  return raw.replace(/\/+$/, '');
}

/** The folder with kept copies of the site's /bridge page, for when the site cannot be reached
 *  (keptPage.ts). Unset for everybody but a program that keeps them. */
export function keptPageFolder(): string | undefined {
  const raw = process.env.NOACG_KEPT_PAGE?.trim();
  return raw ? path.resolve(raw) : undefined;
}

/** A Chromium executable to use instead of the system Chrome/Edge channel, when set. */
export function browserExecutable(): string | undefined {
  const raw = process.env.NOACG_BROWSER?.trim();
  return raw || undefined;
}

/**
 * Where `noacg login` keeps the scoped key: the config directory, unless NOACG_CREDENTIALS_DIR
 * names another. The override is for one account holding more than one login - several checkouts
 * whose agents each log in and out, or a test - so that one of them logging out cannot end
 * another's session. A relative value is taken from the current folder. Unset, the key lives
 * exactly where it always has.
 */
export function credentialsDir(): string {
  const override = process.env.NOACG_CREDENTIALS_DIR?.trim();
  return override ? path.resolve(override) : configDir();
}

/**
 * The per-user config directory - the scoped key (see credentialsDir) and the Bridge's token. Per
 * OS convention: %APPDATA%\noacg, ~/Library/Application Support/noacg, $XDG_CONFIG_HOME/noacg.
 */
export function configDir(): string {
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming'), 'noacg');
  }
  if (process.platform === 'darwin') {
    return path.join(homedir(), 'Library', 'Application Support', 'noacg');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'noacg');
}

/**
 * What `cliVersion()` answers when it cannot read its own package.json. It is a sentinel and not
 * a version this package ever had, so anything that COMPARES versions has to treat it as unknown
 * rather than as very old - `noacg doctor` would otherwise read it as "behind everything" and
 * print update instructions derived from a fallback constant.
 */
export const UNKNOWN_VERSION = '0.0.0';

/** The package.json dist/ sits beside, or nothing when there is none to read. */
function ownPackage(): { version?: string; bridgeVersion?: string } {
  try {
    return createRequire(import.meta.url)('../package.json') as { version?: string; bridgeVersion?: string };
  } catch {
    return {};
  }
}

/** The CLI's own version, read from its package.json. */
export function cliVersion(): string {
  return ownPackage().version ?? UNKNOWN_VERSION;
}

/**
 * NoaCG Bridge's own version: package.json's `bridgeVersion`, which moves only with a Bridge
 * release (cli/BRIDGE_CHANGELOG.md), never with the CLI's. Inside NoaCG-Bridge-<version>.exe there
 * is no package.json and no `import.meta.url` to resolve one from, so the exe build bakes it in as
 * NOACG_BRIDGE_VERSION (cli/scripts/build-bridge-exe.mjs) and that is read first.
 */
export function bridgeVersion(): string {
  const baked = process.env.NOACG_BRIDGE_VERSION?.trim();
  return baked || (ownPackage().bridgeVersion ?? UNKNOWN_VERSION);
}

/** The bridge protocol versions this CLI speaks (src/bridge/bridgeApi.ts BRIDGE_V). */
export const SUPPORTED_BRIDGE_V: readonly number[] = [1];

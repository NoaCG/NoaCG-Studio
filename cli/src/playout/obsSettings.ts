// obs-websocket's settings, read from OBS's own config for this user
// (docs/work-specs/bridge-obs-adapter/spec.md, "Setup, one launch"). Nobody types a host, a port or
// a password: the Bridge reads what OBS wrote, again at every connect, so a port or password changed
// in OBS is followed without a Bridge restart.
//
// The password read here is used for the handshake only (obsSocket.ts). It never goes into a reply,
// an error, a log line or the Bridge's own config.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** obs-websocket's own defaults for a key its config leaves out: server off, port 4455, auth on. */
export const DEFAULT_OBS_PORT = 4455;

export interface ObsSettings {
  /** Where they were read, for a diagnosis. Never shown with the password. */
  file: string;
  enabled: boolean;
  port: number;
  authRequired: boolean;
  password: string;
}

/** `missing`: no settings for this user. `unreadable`: a config.json that is not JSON. */
export type ObsSettingsRead = { found: true; settings: ObsSettings } | { found: false; reason: 'missing' | 'unreadable' };

/** Where OBS keeps its config for this user, most likely first. `configDir` is `--obs-config`, a
 *  portable OBS's `config/obs-studio`. */
export function obsConfigDirs(
  configDir?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string[] {
  if (configDir) return [configDir];
  if (platform === 'win32') return [join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'obs-studio')];
  if (platform === 'darwin') return [join(home, 'Library', 'Application Support', 'obs-studio')];
  const xdg = env.XDG_CONFIG_HOME || join(home, '.config');
  return [join(xdg, 'obs-studio'), join(home, '.var', 'app', 'com.obsproject.Studio', 'config', 'obs-studio')];
}

/** The four settings the Bridge needs. obs-websocket 5 keeps them in
 *  `plugin_config/obs-websocket/config.json`; OBS 28's 5.0.x kept them in `global.ini` under
 *  `[OBSWebSocket]`, which the current build migrates from (its Config.cpp). */
export function readObsSettings(dirs: string[]): ObsSettingsRead {
  // A broken config in one folder (a native OBS left behind) must not hide a good one in the next
  // (the Flatpak's): remember it and say so only when no folder has usable settings.
  let unreadable = false;
  for (const dir of dirs) {
    const file = join(dir, 'plugin_config', 'obs-websocket', 'config.json');
    if (existsSync(file)) {
      let c: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        c = parsed as Record<string, unknown>;
      } catch {
        unreadable = true;
        continue;
      }
      return {
        found: true,
        settings: {
          file,
          enabled: c.server_enabled === true,
          port: validPort(c.server_port) ?? DEFAULT_OBS_PORT,
          authRequired: c.auth_required !== false,
          password: typeof c.server_password === 'string' ? c.server_password : '',
        },
      };
    }
    const ini = join(dir, 'global.ini');
    if (existsSync(ini)) {
      let text: string;
      try {
        text = readFileSync(ini, 'utf8');
      } catch {
        continue;
      }
      const section = /^\[OBSWebSocket\]\r?\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text);
      if (!section) continue;
      const kv = new Map<string, string>();
      for (const line of section[1].split(/\r?\n/)) {
        const at = line.indexOf('=');
        if (at > 0) kv.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
      }
      return {
        found: true,
        settings: {
          file: `${ini} [OBSWebSocket]`,
          enabled: kv.get('ServerEnabled') === 'true',
          port: validPort(Number(kv.get('ServerPort'))) ?? DEFAULT_OBS_PORT,
          authRequired: kv.get('AuthRequired') !== 'false',
          password: kv.get('ServerPassword') ?? '',
        },
      };
    }
  }
  return { found: false, reason: unreadable ? 'unreadable' : 'missing' };
}

function validPort(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 65536 ? v : undefined;
}

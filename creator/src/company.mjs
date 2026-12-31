// Settings that a company makes for a whole computer count in Claude Code whatever its caller says, and it does not tell
// of them. They can replace the person's key, add another one, or send it to another server, and Claude Code still reports
// that it uses the person's (tried with 2.1.355). So any of them stops Claude, but for those that can do none of that.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** What claude-first.mjs writes before the place where it found some. */
export const STOPS = 'noacg-creator stops for: ';

/** These only forbid something, or are about how it looks and what it keeps. */
const HARMLESS = new Set(['$schema', 'cleanupPeriodDays', 'includeCoAuthoredBy', 'companyAnnouncements', 'language', 'minimumVersion', 'requiredMinimumVersion', 'autoUpdatesChannel', 'allowManagedHooksOnly', 'allowManagedPermissionRulesOnly', 'allowManagedMcpServersOnly', 'disableAllHooks', 'disableBypassPermissionsMode', 'disableAutoMode', 'availableModels']);
const LIMITS = new Set(['deny', 'ask', 'disableBypassPermissionsMode', 'disableAutoMode']);

export const harmless = (settings) => Object.entries(settings).every(([name, value]) => HARMLESS.has(name) || (name === 'permissions' && value && Object.keys(value).every((one) => LIMITS.has(one))));

/** The same for a text. What cannot be understood is not harmless. */
function harmlessText(text) {
  try {
    const all = JSON.parse(text.replace(/^\uFEFF/, ''));
    return typeof all === 'object' && all !== null && !Array.isArray(all) && harmless(all);
  } catch { return false; }
}

const run = (file, args) => new Promise((resolve) => {
  execFile(file, args, { timeout: 10_000, windowsHide: true, maxBuffer: 5e6 }, (error, stdout) => resolve({ code: error ? error.code ?? 'failed' : 0, stdout: String(stdout) }));
});

/** @param {{ platform?: string, root?: string, runs?: typeof run, user?: string }} [options] for the tests
 *  @returns {Promise<string|null>} the place of settings under which Claude cannot be used here, for the person's administrator, or null */
export async function companySettings({ platform = process.platform, root = '', runs = run, user = process.env.USER ?? '' } = {}) {
  const join = platform === 'win32' && !root ? path.win32.join : path.join;
  const folder = root ? path.join(root, 'claude') : { win32: 'C:\\Program Files\\ClaudeCode', darwin: '/Library/Application Support/ClaudeCode' }[platform] ?? '/etc/claude-code';
  const fine = (file) => { try { return harmlessText(fs.readFileSync(file, 'utf8')); } catch (error) { return ['ENOENT', 'ENOTDIR'].includes(error.code); } };
  const main = join(folder, 'managed-settings.json');
  if (!fine(main)) return main;
  const more = join(folder, 'managed-settings.d');
  try {
    for (const name of fs.readdirSync(more)) if (/\.json$/i.test(name) && !fine(join(more, name))) return join(more, name);
  } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) return more; }
  // The tool servers of a company. They would start with the key among their variables, and NoaCG's own could not.
  const servers = join(folder, 'managed-mcp.json');
  try { fs.lstatSync(servers); return servers; } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) return servers; }
  if (platform === 'win32') {
    const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
    for (const hive of ['HKLM', 'HKCU']) {
      const at = `${hive}\\SOFTWARE\\Policies\\ClaudeCode`;
      const { code, stdout } = await runs(reg, ['query', at, '/v', 'Settings']);
      // 1: there is none, or it may not be read. Claude Code's own look, which comes after this one, tells of the second.
      if (code === 1) continue;
      const said = code === 0 && /^\s*Settings\s+REG_\w+\s+(.*)$/ms.exec(stdout)?.[1].trim();
      if (!said || !harmlessText(said)) return at;
    }
  }
  if (platform === 'darwin') {
    const at = root ? path.join(root, 'preferences') : '/Library/Managed Preferences';
    for (const file of ['', user].map((name) => path.join(at, name, 'com.anthropic.claudecode.plist'))) {
      if (!fs.existsSync(file)) continue;
      const { code, stdout } = await runs('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file]);
      if (code !== 0 || !harmlessText(stdout)) return file;
    }
  }
  return null;
}

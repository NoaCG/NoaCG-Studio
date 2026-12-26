// `noacg skill install antigravity` - put the skill where every Antigravity session finds it (#4510).
// Claude Code and Codex get the skill from the plugin; Antigravity reads skill folders. Its app, its
// `agy` command and its IDE all read `~/.gemini/config/skills/`, where a copy also wins over one of
// the same name in `~/.agents/skills/` (https://antigravity.google/docs/skills, read 2026-12-26).

import { lstatSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { cliVersion } from '../config.js';
import { antigravitySkills, folderSkillVersion } from '../skillVersion.js';
import { EXIT_OK, UsageError, type Out, type ParsedArgs } from '../output.js';
import { skillDir } from './docs.js';

const present = (dir: string): boolean => {
  try {
    lstatSync(dir); // a link to nowhere is there too
    return true;
  } catch {
    return false;
  }
};

export async function runSkill(args: ParsedArgs, out: Out): Promise<number> {
  const [, verb, agent, extra] = args._;
  if (verb !== 'install' || agent !== 'antigravity' || extra !== undefined) {
    throw new UsageError('Use: noacg skill install antigravity. In Claude Code and Codex the noacg plugin brings the skill: https://noacg.studio/tools#cli');
  }
  const skills = antigravitySkills();
  const folder = path.join(skills, 'noacg-graphic');
  // Only our own skill is ever replaced, whatever folder it is in.
  const before = present(folder) ? folderSkillVersion(folder) : null;
  if (before === undefined) throw new UsageError(`${folder} is there and is not the NoaCG skill. Move it away, then run this again.`);
  const replaced = present(folder);

  // Written beside it first and swapped in whole, so a copy that fails leaves the skill that was there.
  await fs.mkdir(skills, { recursive: true });
  const fresh = await fs.mkdtemp(path.join(skills, '.noacg-graphic-'));
  try {
    await fs.cp(skillDir(), path.join(fresh, 'skill'), { recursive: true });
    if (replaced) await fs.rename(folder, path.join(fresh, 'old'));
    try {
      await fs.rename(path.join(fresh, 'skill'), folder);
    } catch (e) {
      if (replaced) await fs.rename(path.join(fresh, 'old'), folder);
      throw e;
    }
  } finally {
    await fs.rm(fresh, { recursive: true, force: true });
  }

  const version = cliVersion();
  out.result({ ok: true, path: folder, version, replaced: replaced ? { version: before } : null });
  out.say(`${replaced ? `Replaced the NoaCG skill${before ? ` ${before}` : ''} for Antigravity with` : 'Installed the NoaCG skill for Antigravity,'} ${version}: ${folder}`);
  out.say('Start a new Antigravity chat and describe the graphic you want. Run this again after an update of NoaCG.');
  return EXIT_OK;
}

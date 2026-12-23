// THE RULES EVERY AGENT'S COMMAND GUARD APPLIES, in the one order they run. guard-command.mjs (Claude
// Code) and codex-guard-command.mjs (Codex) both ask this, so a rule added here reaches both. A rule
// that only fits one tool stays in that tool's guard.

import { endlessWait, endlessWaitRefusal, shellReadings } from '../command-match.mjs';
import { envSecretsRefusal, showsEnvSecrets } from './env-secrets.mjs';
import { githubTextRefusal } from './github-text.mjs';
import { mainPushRefusal } from './main-push.mjs';
import { productionReachRefusal } from './production-reach.mjs';

/** Why this command may not run, in the words the agent is shown, or null. `cwd` is the session's directory. */
export function sharedCommandRefusal(command, cwd) {
  for (const reading of shellReadings(command)) {
    const refusal = refusalOf(reading, cwd);
    if (refusal) return refusal;
  }
  // GitHub text is for outside readers. Judged as typed only: this rule parses no shell, and its
  // ALLOW_GITHUB_TEXT may stand in a comment.
  return githubTextRefusal(command, cwd);
}

function refusalOf(command, cwd) {
  // No .env value reaches the transcript (#1281).
  const secretRead = showsEnvSecrets(command, cwd);
  if (secretRead) return envSecretsRefusal(secretRead);
  // No one-off command reaches production with the admin key (#2560).
  const productionReach = productionReachRefusal(command, { cwd });
  if (productionReach) return productionReach;
  // Every wait has a time limit: a polling loop with no end never tells anyone it failed, in the
  // foreground or the background (docs/work-specs/agent-lifecycle/spec.md point 1).
  const wait = endlessWait(command);
  if (wait) return endlessWaitRefusal(wait);
  // Only the merge queue writes `main`.
  return mainPushRefusal(command, cwd);
}

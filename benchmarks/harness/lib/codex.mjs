// A subscription builder for the short bench. Use the local CLI's own login. Only
// this thread's inspection events contribute to the record, never the closing prose.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handInLine, ladderPrompt, lastReviewed, readShimLedger, writeShim } from './arms.mjs';
import { ROOT } from './cli.mjs';
import { assertNoKeys, spawnAsync } from './subscription.mjs';

// Codex reports a completed ImageView separately from the image returned to the model.
// Count only unambiguous groups and only the recorded session's own coverage paths.
export function inspectedPictures(transcript, { sessionId, work, model, effort }) {
  const folder = path.join(work, 'outputs', 'coverage');
  const pictures = [];
  let pending = [];
  let matched = false;
  for (const line of transcript.split('\n')) {
    if (!line.trim()) continue;
    const { type, payload: p } = JSON.parse(line);
    if (type === 'turn_context') {
      if (p.model !== model || p.effort !== effort) throw new Error('unexpected build model or effort');
      matched = true;
    }
    if (type === 'event_msg' && p.type === 'item_completed' && p.item.type === 'ImageView' && p.thread_id === sessionId) {
      const file = p.item.path.startsWith('file:') ? fileURLToPath(p.item.path) : p.item.path;
      pending.push({ file, at: p.started_at_ms });
    }
    if (type === 'response_item' && ['custom_tool_call_output', 'function_call_output'].includes(p.type)) {
      const images = Array.isArray(p.output) ? p.output.filter((o) => o.type === 'input_image' && o.image_url) : [];
      if (images.length === pending.length) {
        for (const [index, { file, at }] of pending.entries()) {
          if (!path.isAbsolute(file) || path.relative(folder, path.dirname(file)) !== '') continue;
          // Keep the response position even when a sibling view is outside coverage.
          // During a render each image still has to match its own final file exactly.
          const data = /^data:image\/[^;]+;base64,(.+)$/.exec(images[index].image_url)?.[1];
          const returned = data ? createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex') : undefined;
          pictures.push({ file: path.basename(file), at, returned });
        }
      }
      pending = [];
    }
  }
  return matched ? pictures : [];
}

// A new coverage pass can overwrite a picture under the same name. Pair each view
// with its completed pass and require the bytes that were submitted for review.
export function inspectedFiles(work, calls, pictures) {
  const coverage = calls.filter((c) => c.args[0] === 'coverage' && c.digest);
  const record = calls.findLast((c) => c.args[0] === 'record' && c.exit === 0);
  if (!record?.digest || record.digest !== coverage.at(-1)?.digest) return [];
  const end = Date.parse(record.at);
  const seen = new Set();
  const outputs = path.join(work, 'outputs', 'coverage');
  const holds = (dir, file, hash) => {
    const image = path.join(dir, file);
    return existsSync(image) && createHash('sha256').update(readFileSync(image)).digest('hex') === hash;
  };
  // A picture the last coverage lists under another name than the one it was viewed by (`seenAs`).
  const last = existsSync(path.join(outputs, 'review.json')) ? JSON.parse(readFileSync(path.join(outputs, 'review.json'), 'utf8')).frames ?? [] : [];
  for (const [i, pass] of coverage.entries()) {
    const start = Date.parse(pass.at);
    const stop = i + 1 < coverage.length ? Date.parse(coverage[i + 1].at) : end;
    const folder = path.join(work, 'passes', String(start));
    if (!existsSync(path.join(folder, 'review.json'))) continue;
    const review = JSON.parse(readFileSync(path.join(folder, 'review.json'), 'utf8'));
    if (review.digest !== pass.digest) continue;
    for (const { file, at, returned } of pictures) {
      if (!(at >= start && at < stop && at < end)) continue;
      const hash = review.frames.find((f) => f.file === file || f.standsFor?.some((c) => c.file === file))?.sha256;
      if (!hash || (at < start + pass.ms && returned !== hash)) continue;
      if (!holds(folder, file, hash)) continue;
      const now = holds(outputs, file, hash) ? file : last.find((f) => f.sha256 === hash && f.seenAs?.some((n) => n.file === file))?.file;
      if (now && holds(outputs, now, hash)) seen.add(now);
    }
  }
  return [...seen];
}

function transcriptOf(sessionId, started) {
  if (!/^[\da-f-]{36}$/i.test(sessionId ?? '')) return '';
  // The rollout directory is dated in local time. A session can cross midnight.
  const day = new Date(started);
  for (let i = 0; i < 2; i++, day.setDate(day.getDate() + 1)) {
    const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0'));
    const dir = path.join(os.homedir(), '.codex', 'sessions', ...date);
    if (!existsSync(dir)) continue;
    const file = readdirSync(dir).find((f) => f.endsWith(`-${sessionId}.jsonl`));
    if (file) return readFileSync(path.join(dir, file), 'utf8');
  }
  return '';
}

export function codexEnv(from = process.env) {
  const keys = /^(APPDATA|LOCALAPPDATA|USERPROFILE|HOME|PATH|PATHEXT|SYSTEMROOT|COMSPEC|TEMP|TMP|WINDIR|HOMEDRIVE|HOMEPATH|PROGRAMFILES(?:\(x86\))?|PROGRAMDATA|PROCESSOR_ARCHITECTURE|USERNAME|USERDOMAIN|OS|SYSTEMDRIVE|NUMBER_OF_PROCESSORS|PSModulePath|ALLUSERSPROFILE)$/i;
  const env = Object.fromEntries(Object.entries(from).filter(([k]) => keys.test(k)));
  assertNoKeys(env);
  return env;
}

export function codexArm({ executable, model, effort, url, pluginDir, check = spawnSync, run = spawnAsync }) {
  if (!executable || /\.(bat|cmd)$/i.test(executable)) throw new Error('--codex needs a native executable or the npm codex.js entry point');
  const js = /\.[cm]?js$/i.test(executable);
  const file = js ? process.execPath : path.resolve(executable);
  const prefix = js ? [path.resolve(executable)] : [];
  const env = codexEnv();
  let ready = false;
  return {
    id: 'codex', funding: 'subscription', model, effort,
    preflight() {
      const auth = check(file, [...prefix, 'login', 'status'], { env, encoding: 'utf8', windowsHide: true });
      if (auth.status !== 0 || !/Logged in using ChatGPT/i.test(auth.stderr + auth.stdout)) throw new Error('Codex requires a ChatGPT subscription login');
      ready = true;
      return { authMethod: 'ChatGPT' };
    },
    async run({ brief, cellDir }) {
      if (!ready) throw new Error('check the Codex subscription before starting');
      if (cellDir === ROOT || cellDir.startsWith(ROOT + path.sep)) throw new Error('run the short bench outside the repository');
      const session = path.join(cellDir, 'session');
      const work = path.join(session, 'work');
      const bin = path.join(work, 'bin');
      const callsFile = path.join(work, 'calls.jsonl');
      mkdirSync(session); // Never restart a session, including an interrupted one.
      mkdirSync(path.join(work, 'outputs'), { recursive: true });
      cpSync(path.join(pluginDir, 'skills', 'noacg-graphic'), path.join(work, 'noacg-graphic'), { recursive: true });
      writeShim(bin, callsFile, undefined, { codexSession: true });
      const prompt = ladderPrompt(brief) + '\nUse the bundled skill in ./noacg-graphic/SKILL.md. The local noacg command in ./bin is pinned by the host. This is a host hand-in, skip account and installation setup. For frame inspection use view_image on the actual files in ./outputs/coverage. Do not use contact sheets in place of opening individual files. Use only this work folder and the supplied tools. No other agents, external searches, downloads or publishing.';
      writeFileSync(path.join(session, 'prompt.md'), prompt);
      const response = path.join(session, 'response.md');
      const search = Object.keys(env).find((k) => /^path$/i.test(k)) ?? 'PATH';
      const started = Date.now();
      const args = [...prefix, 'exec', '--json', '--model', model, '-c', 'model_reasoning_effort=' + JSON.stringify(effort),
        '--skip-git-repo-check', '--ignore-user-config', '-c', 'web_search="disabled"', '-c', 'features.multi_agent=false',
        ...(process.platform === 'win32' ? ['-c', 'windows.sandbox="elevated"'] : []),
        '--sandbox', 'workspace-write', '-c', 'sandbox_workspace_write.network_access=true', '-o', response, '-'];
      const result = await run(file, args, {
        input: prompt, cwd: work, timeout: 20 * 60_000, windowsHide: true,
        env: { ...env, [search]: bin + path.delimiter + env[search], NOACG_URL: url },
      });
      const events = result.stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
      const sessionId = events.find((e) => e.type === 'thread.started')?.thread_id ?? null;
      const calls = readShimLedger(callsFile);
      const pictures = inspectedPictures(transcriptOf(sessionId, started), { sessionId, work, model, effort });
      const reads = inspectedFiles(work, calls, pictures);
      const last = events.at(-1);
      const complete = result.status === 0 && last?.type === 'turn.completed';
      writeFileSync(path.join(session, 'inspection.json'), JSON.stringify({ sessionId, model, effort, pictures, reads, usage: last?.usage }, null, 2));
      const recordFile = path.join(work, 'outputs', 'record.json');
      const zipFile = path.join(work, 'outputs', 'record.zip');
      const recorded = existsSync(recordFile) && existsSync(zipFile);
      const said = handInLine(existsSync(response) ? readFileSync(response, 'utf8') : '');
      const outcome = !recorded ? 'failed' : complete && said === 'delivered' ? 'delivered' : 'not-ready';
      return {
        sessionId, outcome, costCents: 0, wallSeconds: Math.round((Date.now() - started) / 1000),
        reason: !recorded ? 'no record handed in' : !complete ? 'incomplete session' : said !== 'delivered' ? 'no delivery declared' : null,
        ...(recorded ? { recordFile, zipFile } : {}),
        trace: calls.map((c) => ({ command: `noacg ${c.args.join(' ')}`, code: c.exit, digest: c.digest })),
        reviewedDigest: lastReviewed(calls), reads,
      };
    },
  };
}

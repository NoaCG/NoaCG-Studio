// Local, single-user CLI connections. Codex source drafts can use the bounded tools
// below. Other connections propose structured changes over stdin/stdout.
// Provider settings live in the vendor's CLI. Never log the prompt, environment or raw stderr.
import { spawn } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const providers = [
  {
    id: 'codex',
    label: 'Codex · ChatGPT',
    binary: 'codex',
    setup:
      'Install the latest Codex CLI (npm install -g @openai/codex), then run codex login and choose ChatGPT. Restart Creator after installing.',
  },
  {
    id: 'claude',
    label: 'Claude Code',
    binary: 'claude',
    setup:
      'Install Claude Code 2.1.248 or later and run claude auth login in a terminal. Uses your own CLI account. This adapter is experimental.',
  },
  {
    id: 'agy',
    label: 'Antigravity CLI',
    binary: 'agy',
    setup:
      'Install the latest Antigravity CLI and run agy login. Use a trusted profile without custom hooks. This adapter is experimental.',
  },
  {
    id: 'codex-api',
    label: 'Codex · OpenAI API',
    binary: 'codex',
    setup:
      'Install the Codex CLI and set OPENAI_API_KEY in the environment that launches Creator. Restart Creator. Each request is billed separately to your API account.',
  },
];
const npmBins = { codex: '@openai/codex/bin/codex.js', claude: '@anthropic-ai/claude-code/cli.js' };
const windows = process.platform === 'win32';
// Both the login probe and isolated exec must use the same credentials store.
// A mismatch can switch from a keychain's subscription to a file's paid API key.
const store = 'cli_auth_credentials_store="auto"';

async function executable(file) {
  try {
    if (!(await fs.stat(file).catch(() => null))?.isFile()) return false;
    await fs.access(file, constants.X_OK);
    return true;
  } catch (e) {
    return ['EACCES', 'EPERM'].includes(e.code) ? 'denied' : false;
  }
}

// Never run a .cmd/.ps1 via a command interpreter. Resolve the matching npm entry point
// with this Node executable so prompts, JSON and Windows paths remain separate arguments.
async function resolveCli(name) {
  let issue = null;
  for (const raw of (process.env.PATH || '').split(path.delimiter)) {
    const dir = raw.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    const native = path.join(dir, windows ? name + '.exe' : name);
    const present = await executable(native);
    if (present === true) return [native];
    if (present === 'denied')
      issue = 'Permission denied starting ' + name + '. Check file permissions under your account.';
    if (windows && npmBins[name] && (await executable(path.join(dir, name + '.cmd')))) {
      const file = path.join(dir, 'node_modules', npmBins[name]);
      if ((await executable(file)) === true) return [process.execPath, file];
      issue =
        'Found a launcher but its npm entry point is missing or inaccessible. Repair the CLI installation and restart Creator.';
    }
  }
  return issue ? { issue } : null;
}

function environment(id, dir) {
  // Avoid passing the server's environment (provider keys, deployment credentials,
  // user-defined proxy endpoints for model APIs, Node injection options) into another CLI.
  const allow = [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'USERPROFILE',
    'HOME',
    'APPDATA',
    'LOCALAPPDATA',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramData',
    'USERNAME',
    'USER',
    'LANG',
    'LC_ALL',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'https_proxy',
    'http_proxy',
    'no_proxy',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'NODE_EXTRA_CA_CERTS',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
  ];
  if (id === 'codex') allow.push('CODEX_HOME', 'NOACG_BROWSER');
  if (id === 'claude') allow.push('CLAUDE_CONFIG_DIR');
  const env = Object.fromEntries(allow.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  Object.assign(env, { TMPDIR: dir, TMP: dir, TEMP: dir, NO_COLOR: '1' });
  if (id === 'codex-api') {
    // Official noninteractive CLI key mechanism. A blank home prevents accidental use
    // of the current ChatGPT login. This mode is never a fallback for id=codex.
    env.CODEX_HOME = dir;
    env.CODEX_API_KEY = process.env.OPENAI_API_KEY;
  }
  return env;
}

function stop(child) {
  if (!child.pid) return;
  if (windows) {
    // Include native children of CLI npm launchers.
    const killer = spawn(
      path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
      ['/PID', String(child.pid), '/T', '/F'],
      { windowsHide: true, stdio: 'ignore' },
    );
    killer.once('error', () => child.kill());
    killer.once('exit', (code) => {
      if (code) child.kill();
    });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill();
    }
  }
}

async function invoke(cli, args, { id, signal, input = '', timeout = 8_000, limit = 2_000_000 }) {
  if (signal?.aborted) throw new Error('Agent request cancelled.');
  let dir;
  try {
    dir = await fs.mkdtemp(path.join(tmpdir(), 'noacg-agent-'));
  } catch {
    throw Error(
      'Cannot create a temporary agent folder. Check your temporary folder permissions and free space.',
    );
  }
  try {
    return await new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('Agent request cancelled.'));
      let child;
      try {
        child = spawn(cli[0], [...cli.slice(1), ...args], {
          shell: false,
          windowsHide: true,
          detached: !windows,
          cwd: dir,
          env: environment(id, dir),
          stdio: 'pipe',
        });
      } catch (e) {
        reject(Error(startIssue(e)));
        return;
      }
      let out = '',
        err = '',
        size = 0,
        failure;
      const fail = (issue) => {
        if (failure) return;
        failure = new Error(issue);
        stop(child);
      };
      const abort = () => fail('Agent request cancelled.');
      const timer = setTimeout(
        () => fail('Agent timed out. Check the CLI and connection, then retry.'),
        timeout,
      );
      signal?.addEventListener('abort', abort, { once: true });
      child.once('error', (e) => fail(startIssue(e)));
      child.once('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (failure) reject(failure);
        else resolve({ code, out, err });
      });
      for (const pipe of [child.stdout, child.stderr]) {
        pipe.setEncoding('utf8');
        pipe.on('data', (chunk) => {
          size += Buffer.byteLength(chunk);
          if (size > limit) fail('Agent reply too large. Try a smaller change.');
          else if (pipe === child.stdout) out += chunk;
          else err += chunk;
        });
      }
      // A provider can legitimately exit before consuming stdin (e.g. sign-in required).
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

const login = {
  codex: 'Run codex login, choose ChatGPT, then click Check again.',
  claude: 'Run claude auth login in a terminal, choose your personal Claude account, then click Check again.',
  agy: 'Run agy login with your account, then click Check again.',
};

const canRun = (s) => ['ready', 'experimental'].includes(s.status);

// Keep version labels strictly numeric, except for known CLI release suffixes.
// Never pass a vendor's raw output (which may include account details) to the UI.
async function cliVersion(cli, id) {
  try {
    const { code, out, err } = await invoke(cli, ['--version'], { id, timeout: 5000, limit: 16000 });
    return code === 0
      ? ((out || err).match(/\b\d{1,4}\.\d{1,4}\.\d{1,5}(?:-(?:alpha|beta|rc)\.\d{1,4})?\b/)?.[0] ?? null)
      : null;
  } catch {
    return null;
  }
}

async function inspect({ id, label, setup, binary }, signal, cli, version = null) {
  const state = (status, detail, authenticated = false) => ({
    id,
    label,
    setup,
    status,
    detail,
    installed: Boolean(cli),
    authenticated,
    version,
  });
  if (cli?.issue) return state('unknown', cli.issue);
  if (!cli) return state('missing', 'Install ' + binary + ' or add it to PATH, then restart Creator.');
  if (id === 'codex-api')
    return process.env.OPENAI_API_KEY?.trim()
      ? state('ready', 'Key configured. Each message uses separately billed API credits.')
      : state('login', 'No API key configured. Optional, separately billed.');
  const statusArgs = {
    codex: ['-c', store, 'login', 'status'],
    claude: ['auth', 'status'],
    agy: ['login', '--status'],
  };
  let check;
  try {
    check = await invoke(cli, statusArgs[id], { id, signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    return state('unknown', e.message);
  }
  const { code, out, err } = check;
  const raw = out + '\n' + err;
  const problem = diagnostic(id, raw);
  if (code !== 0 && problem && problem !== login[id]) return state('unknown', problem);
  if (id === 'claude') {
    const auth = parse(out);
    // Inspect only the sanitized CLI result. Never rerun auth with environment credentials.
    if (code === 0 && auth?.loggedIn === true && auth.authMethod === 'claude.ai') {
      if (
        (auth.apiProvider && auth.apiProvider !== 'firstParty') ||
        /anthropic_api_key|api[_-]?key|console|helper/i.test(auth.apiKeySource || '')
      )
        return state(
          'login',
          'Claude reports a different billing source. Check claude auth status. ' + login.claude,
        );
      return state('experimental', 'Personal Claude account signed in.', true);
    }
    if (
      auth?.authMethod === 'oauth_token' ||
      ((auth?.loggedIn === false || (code === 1 && !out.trim())) &&
        process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim())
    )
      return state(
        'login',
        'An environment token is present without a usable saved Claude login. Creator ignores environment credentials. ' +
          login.claude,
      );
    if (auth?.loggedIn === false || (code === 1 && !out.trim()) || problem === login.claude)
      return state('login', 'No saved Claude login. ' + login.claude);
    if (auth?.loggedIn === true && typeof auth.authMethod === 'string')
      return state(
        'login',
        'Creator requires a personal Claude login. API and other account methods are disabled. ' +
          login.claude,
      );
    return state(
      'unknown',
      'Unrecognized Claude sign-in status. Update Claude Code and check claude auth status in a terminal.',
    );
  }
  if (code !== 0)
    return state(
      code === 1 ? 'login' : 'unknown',
      problem ||
        (code === 1
          ? login[id]
          : 'CLI status check failed. Check the installed version and run the sign-in command in Setup.'),
    );
  if (id === 'codex') {
    if (
      problem === login.codex ||
      !/Logged in using ChatGPT/i.test(raw) ||
      /logged in using (?:an? )?api key/i.test(raw)
    )
      return state(
        'login',
        'No ChatGPT login detected. A stored API key cannot be used in subscription mode. ' + login.codex,
      );
    try {
      await fs.access(process.env.CODEX_HOME || path.join(homedir(), '.codex'), constants.W_OK);
    } catch {
      return state(
        'unknown',
        'ChatGPT login detected, but the CLI profile is not writable. Check access to CODEX_HOME.',
        true,
      );
    }
    return state('ready', 'ChatGPT account signed in.', true);
  }
  if (
    problem === login.agy ||
    /(?:not signed in|logged out|(?:using|via|method[": ]+)\s*(?:an? )?api[ _-]?key|service account)/i.test(
      raw,
    )
  )
    return state('login', login.agy);
  return state('experimental', 'CLI account signed in. Check your plan and quota in Antigravity.', true);
}

export async function discover() {
  const probes = new Map();
  return Promise.all(
    providers.map(async (p) => {
      // Paid Codex and ChatGPT share a binary. The version probe uses no API key.
      if (!probes.has(p.binary))
        probes.set(
          p.binary,
          (async () => {
            const cli = await resolveCli(p.binary);
            return { cli, version: Array.isArray(cli) ? await cliVersion(cli, p.id) : null };
          })(),
        );
      const { cli, version } = await probes.get(p.binary);
      return inspect(p, undefined, cli, version);
    }),
  );
}

// These are the only tools the user authorizes by starting a source draft.
// Even a future MCP method will be unavailable until explicitly added here.
const draftTools = ['catalog', 'docs', 'scaffold', 'source', 'edit', 'check', 'play', 'reference_image'];
function argsFor(id, draft) {
  if (id === 'claude')
    return [
      '--restricted',
      '--print',
      '--tools',
      '',
      '--disable-slash-commands',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--max-turns',
      '1',
      '--output-format',
      'json',
    ];
  if (id === 'agy')
    return [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--print-timeout',
      '170s',
      '--settings',
      JSON.stringify({
        agentMode: '', // The Antigravity CLI settings schema uses an empty string for manual mode.
        toolPermission: 'strict',
        permissions: {
          deny: ['command(*)', 'mcp(*)', 'write_file(*)', 'read_file(*)', 'read_url(*)', 'execute_url(*)'],
        },
      }),
    ];
  const off = [
    'shell_tool',
    'unified_exec',
    'view_image',
    'image_generation',
    'apps',
    'plugins',
    'multi_agent',
    'hooks',
    'skill_search',
    'code_mode_host',
    'memories',
    'in_app_browser',
  ];
  const settings = [
    'web_search="disabled"',
    'skills.include_instructions=false',
    'features.skip_host_skill_discovery=true',
    'project_doc_max_bytes=0',
    draft
      ? 'mcp_servers={noacg={command=' +
        JSON.stringify(process.execPath) +
        ',args=' +
        JSON.stringify(draft) +
        ',enabled_tools=' +
        JSON.stringify(draftTools) +
        ',tools={' +
        draftTools.map((tool) => tool + '={approval_mode="approve"}').join(',') +
        '},env_vars=["NOACG_BROWSER"],required=true,tool_timeout_sec=120}}'
      : 'mcp_servers={}',
    draft ? 'model_reasoning_effort="medium"' : 'model_reasoning_effort="low"',
    'history.persistence="none"',
    ...off.map((k) => 'features.' + k + '=false'),
  ];
  if (id === 'codex') settings.push(store);
  if (id === 'codex-api')
    settings.push(
      'model="gpt-5.4-mini"',
      'model_provider="creator"',
      'model_providers.creator={name="OpenAI",base_url="https://api.openai.com/v1",env_key="CODEX_API_KEY",wire_api="responses",request_max_retries=0,stream_max_retries=0}',
    );
  return [
    '-a',
    'never',
    'exec',
    '--ephemeral',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--json',
    ...settings.flatMap((s) => ['-c', s]),
    '-',
  ];
}

function parse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function startIssue(e) {
  return ['EACCES', 'EPERM'].includes(e.code)
    ? 'Permission denied starting the CLI. Check app permissions under your Windows account.'
    : 'The agent could not start. Check its installation and PATH, then restart Creator.';
}

function diagnostic(id, raw) {
  if (/could not find home directory|home directory is not set|cannot determine home/i.test(raw))
    return 'CLI home folder unavailable. Start Creator under your normal Windows account and check the profile folder.';
  if (/permission denied|access is denied|EACCES|EPERM|read-only file system/i.test(raw))
    return 'CLI profile or application access denied. Verify that your account can launch the CLI and write its settings folder.';
  if (
    /unknown option|unrecognized (?:option|argument|flag)|unexpected argument|invalid flag|unknown flag|error loading config|unsupported option/i.test(
      raw,
    )
  )
    return 'Incompatible agent CLI. Update the CLI, restart Creator and click Check again.';
  if (
    /401\b|unauthenticated|unauthorized|authentication required|invalid (?:api key|token)|(?:expired.*token|token.*expired)|not logged in|please (?:log|sign) in/i.test(
      raw,
    )
  )
    return id === 'codex-api'
      ? 'OpenAI rejected API credentials. Check OPENAI_API_KEY and restart Creator.'
      : login[id];
  if (/429\b|quota|rate limit|usage limit/i.test(raw))
    return 'Provider usage limit reached. Check the selected plan or billing account.';
  if (/403\b|forbidden|not supported|model_not_found/i.test(raw))
    return 'Provider access denied. Check account and model availability.';
  if (/timed? out|connection|certificate|network|dns error|sending request/i.test(raw))
    return 'Could not reach the provider. Check network and proxy settings.';
  if (/\b50[0234]\b|service unavailable|overloaded/i.test(raw))
    return 'Provider temporarily unavailable. Retry later using the same account.';
  return null;
}

export async function runAgent({ id, prompt, signal, onUsage, draft }) {
  // Only the server can supply the fixed local tools process. Never spread a request into this API.
  if (draft && id !== 'codex') throw new Error('Source authoring requires Codex with ChatGPT sign-in.');
  const p = providers.find((x) => x.id === id);
  if (!p) throw new Error('Unsupported coding agent.');
  if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 160_000)
    throw new Error('Provide a message under 160 KB.');
  const cli = await resolveCli(p.binary);
  const state = await inspect(p, signal, cli);
  if (!canRun(state)) throw new Error(state.detail);
  const input =
    id === 'agy' ? JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n' : prompt + '\n';
  const { code, out, err } = await invoke(cli, argsFor(id, draft), {
    id,
    input,
    signal,
    // Source sessions include tool responses and several sets of inspection images.
    timeout: draft ? 900_000 : 180_000,
    limit: draft ? 48_000_000 : 2_000_000,
  });
  const events = out.split('\n').map(parse).filter(Boolean);
  let result;
  if (id === 'claude') {
    const turn = parse(out);
    if (!turn?.is_error) result = turn?.result;
  } else if (id === 'agy') {
    const turn = events.find((x) => x.event === 'result')?.result;
    if (turn?.status === 'SUCCESS') result = turn.response;
  } else {
    for (const event of events) {
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') result = event.item.text;
      if (event.type === 'turn.completed' && event.usage) {
        const { input_tokens, cached_input_tokens, output_tokens, reasoning_output_tokens } = event.usage;
        const counts = { input_tokens, cached_input_tokens, output_tokens, reasoning_output_tokens };
        if (Object.values(counts).every((n) => n === undefined || (Number.isSafeInteger(n) && n >= 0)))
          onUsage?.(counts);
      }
    }
    if (!events.some((x) => x.type === 'turn.completed') || events.some((x) => x.type === 'turn.failed'))
      result = null;
  }
  if (code !== 0 || typeof result !== 'string' || !result.trim())
    throw new Error(
      diagnostic(id, err + '\n' + out) ||
        'The agent did not complete the request. Check the CLI version and retry in Creator.',
    );
  if (
    [
      'OPENAI_API_KEY',
      'CODEX_API_KEY',
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_AUTH_TOKEN',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'GEMINI_API_KEY',
      'GOOGLE_API_KEY',
    ].some((key) => {
      const value = process.env[key]?.trim();
      return (
        value &&
        (value.length >= 8 || (id === 'codex-api' && key === 'OPENAI_API_KEY')) &&
        result.includes(value)
      );
    }) ||
    /\b(?:sk-(?:ant-|proj-)?[a-zA-Z0-9_-]{20,}|Bearer\s+[a-zA-Z0-9._-]{16,})/.test(result)
  )
    throw new Error('Discarded unsafe provider output.');
  return result.trim();
}

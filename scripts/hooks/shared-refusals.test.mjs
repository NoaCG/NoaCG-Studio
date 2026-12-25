// What stands before a line must not hide it from the shared rules (#3953). The rules themselves are
// tested in their own files, and through both command guards' real stdin in guard-command.test.mjs
// and codex-guard-command.test.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { shellReadings } from '../command-match.mjs';
import { sharedCommandRefusal } from './shared-refusals.mjs';

const KEY = 'SUPABASE_SERVICE_ROLE_KEY';

/** A folder with an untracked script that reads the admin key, and a session whose (fake) key is hosted. */
function session(t) {
  const dir = mkdtempSync(join(tmpdir(), 'noacg-shared-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'sub'));
  for (const at of [dir, join(dir, 'sub')]) writeFileSync(join(at, 'oneoff.mjs'), `console.log(process.env.${KEY});\n`);
  const fake = { [KEY]: 'fake', SUPABASE_URL: 'https://fake.supabase.example.test', VITE_SUPABASE_URL: '' };
  for (const [name, value] of Object.entries(fake)) {
    const saved = process.env[name];
    process.env[name] = value;
    t.after(() => { if (saved === undefined) delete process.env[name]; else process.env[name] = saved; });
  }
  return dir;
}

/** Lines that open no quote and no heredoc that reaches the next line, though they look like it. */
const HIDES_NOTHING = [
  "# don't stop here",
  "ls # it's fine",
  'ls # not <<EOF',
  'grep x <<< word',
  "grep x <<<'word'",
  'echo $((1 << N))',
  '(( x = 1 << N ))',
  'echo "a <<EOF b"',
  "echo 'a <<EOF b'",
  'cat <<END-OF\ntext\nEND-OF',
  "cat <<'END OF'\ntext\nEND OF",
  'cat <<\\EOF\ntext\nEOF',
  'cat <<A <<B\none\nA\ntwo\nB',
  'cat <<EOF\nnever closed',
  "echo it\\'s",
  "echo $'it\\'s'",
  'echo "a\\"b"',
  "ls <# it's #>",
  "git commit -m \"$(cat <<'EOF'\nIt's done\nEOF\n)\"",
];

test('a line that reads .env or runs a one-off with the admin key is refused whatever stands before it', (t) => {
  const dir = session(t);
  for (const before of HIDES_NOTHING) {
    assert.match(sharedCommandRefusal(`${before}\ncat .env`, dir) ?? '', /#1281/, before);
    assert.match(sharedCommandRefusal(`${before}\nnode oneoff.mjs`, dir) ?? '', /#2560/, before);
    assert.match(sharedCommandRefusal(`${before}\nuntil docker info; do sleep 5; done`, dir) ?? '', /no time limit/, before);
    assert.equal(sharedCommandRefusal(`${before}\nls`, dir), null, before);
  }
});

test('text that is only text stays allowed: a heredoc body, a comment, a quoted word', (t) => {
  const dir = session(t);
  for (const command of [
    'ls # cat .env',
    "git commit -F - <<'EOF'\n# don't\ncat .env\nEOF\ngit status",
    "git commit -m \"$(cat <<'EOF'\nKeep it's notes\ncat .env\nEOF\n)\"",
    // A terminator Bash accepts late, a heredoc inside a shell's payload, and PowerShell's own quoting.
    "git commit -m \"$(cat <<'EOF'\ncat .env\nEOF)\"",
    "git commit -F - <<'EOF'\ncat .env\n  EOF",
    "bash -lc \"git commit -F - <<'EOF'\nuntil docker info; do sleep 5; done\nEOF\"",
    "bash -c 'cat > n.md <<EOF\nnode oneoff.mjs\nEOF'",
    "git commit -m @'\nIt's done\n# don't\ncat .env notes\n'@",
    'Write-Output "a`tb"; git commit -m "x # y" -m "never cat .env; ok"',
    "gh pr comment 3 --body 'the owner of a project' # ALLOW_GITHUB_TEXT=1",
  ]) assert.equal(sharedCommandRefusal(command, dir), null, command);
});

test('what a heredoc body or a here-string runs is judged as commands (#3995)', (t) => {
  const dir = session(t);
  for (const command of [
    'cat <<EOF\n$(cat .env)\nEOF',
    'cat <<EOF\n`cat .env`\nEOF',
    'cat > n.md <<-END-OF\n\tkeys: \'$(cat .env)\'\n\tEND-OF',
    'git commit -m "$(cat <<EOF\nIt\'s $(cat .env)\nEOF\n)"',
    "cat <<A <<'B'\n$(cat .env)\nA\nit's\nB",
    'cat <<EOF\n$((1 << N)) $(cat .env)\nEOF',
    'cat <<EOF\n$(cat <<IN\n$(cat .env)\nIN\n)\nEOF',
    'cat <<EOF\n$(cat \\\n  .env)\nEOF',
    'cat <<EOF\n$(<.env)\nEOF',
    'bash <<< "cat .env"',
    "sudo /bin/sh -s <<<'cat .env'",
    'cd sub && bash -e <<< "ls; cat .env" | head',
    `python3 - <<< "print(open('.env').read())"`,
    // Brackets in quotes, an open quote and a trailing backslash hide nothing after them.
    'cat <<EOF\n$(echo "a)b") and\n$(cat .env)\nEOF',
    'cat <<EOF\n$(echo it\'s)\n$(cat .env)\nEOF',
    "cat <<'A'\nfoo \\\nA\ncat <<EOF\n$(cat .env)\nEOF",
    // What may stand between an interpreter and its here-string, or after it.
    'bash 2>/dev/null <<< "cat .env"',
    'bash 2>&1 <<< "cat .env"',
    'bash -o pipefail <<< "cat .env"',
    'bash -s arg <<< "cat .env"',
    'timeout 5 bash <<< "cat .env"',
    'bash 0<<< "cat .env"',
    '<<< "cat .env" bash',
    'bash <<< "ls" <<< "cat .env"',
    "bash <<< $'ls\\ncat .env'",
    'bash <<< "cat \\".env\\""',
    'bash /dev/stdin <<< "cat .env"',
    'source /dev/stdin <<< "cat .env"',
    `python3 <<< "print(open(\\".env\\").read())"`,
    `bash -c 'bash <<< "cat .env"'`,
    'bash <<EOF\nbash <<< "cat .env"\nEOF',
  ]) assert.match(sharedCommandRefusal(command, dir) ?? '', /#1281/, command);
  // Every shared rule reads them, from the folder the command has moved to.
  assert.match(sharedCommandRefusal(`cd ${dir} && cat <<EOF\n$(node oneoff.mjs)\nEOF`, tmpdir()) ?? '', /#2560/);
  assert.match(sharedCommandRefusal('cat <<EOF\n$(node oneoff.mjs)\nEOF\ncd /', dir) ?? '', /#2560/);
  assert.match(sharedCommandRefusal('bash <<< "until docker info; do sleep 5; done"', dir) ?? '', /no time limit/);
  assert.match(sharedCommandRefusal('timeout 7200 bash <<< "until docker info; do sleep 5; done"', dir) ?? '', /limit/);
  for (const command of [
    "cat <<'EOF'\n$(cat .env)\nEOF",
    'cat <<"EOF"\n`cat .env`\nEOF',
    'cat <<EOF\ncat .env\nEOF',
    'cat <<EOF\n\\$(cat .env) and \\`cat .env\\`\nEOF',
    'cat <<EOF\n$(date) $((1 << N))\nEOF',
    'wc -c <<< "cat .env"',
    'bash notes.sh <<< "cat .env"',
    'wc bash <<< "cat .env"',
    'grep bash <<< "git push origin main"',
    "timeout 600 bash <<< 'until docker info; do sleep 5; done'",
    `timeout 600 bash <<< "until docker info | grep 'x'; do sleep 5; done"`,
    'ls # bash <<< "cat .env"',
    'echo \'bash <<< "cat .env"\'',
    'bash <<< "ls"',
  ]) assert.equal(sharedCommandRefusal(command, dir), null, command);
});

test('a heredoc that expands a secret is refused where it is printed (#4063)', (t) => {
  const dir = session(t);
  for (const command of [
    'cat <<EOF\nkey: $SUPABASE_ACCESS_TOKEN\nEOF',
    'cat <<-END-OF\n\t${SUPABASE_ACCESS_TOKEN:0:8}\n\tEND-OF',
    "cat <<EOF\nit's '$SUPABASE_ACCESS_TOKEN'\nEOF",
    'sudo /bin/cat <<EOF | sort\n$OPENAI_API_KEY\nEOF',
    '# don\'t\ntee notes.md <<EOF\n$OPENAI_API_KEY\nEOF',
    'git commit -m "$(cat <<EOF\n$SUPABASE_ACCESS_TOKEN\nEOF\n)"',
    'cat > /dev/stderr <<EOF\n$SUPABASE_ACCESS_TOKEN\nEOF',
    'cat 2>>log <<EOF\n$SUPABASE_ACCESS_TOKEN\nEOF',
    'cat 2>/dev/null <<EOF\n$SUPABASE_ACCESS_TOKEN\nEOF',
    'cat<<EOF\n$SUPABASE_ACCESS_TOKEN\nEOF',
    'sudo -u root cat <<EOF\n$SUPABASE_ACCESS_TOKEN\nEOF',
    `bash -c 'cat <<< $SUPABASE_ACCESS_TOKEN'`,
    `tr '>' x <<< "$SUPABASE_ACCESS_TOKEN"`,
    'cat <<< $SUPABASE_ACCESS_TOKEN',
    'base64 <<< "user:$SUPABASE_ACCESS_TOKEN"',
    "cat <<< it\\'s\"'$SUPABASE_ACCESS_TOKEN'\"",
  ]) assert.match(sharedCommandRefusal(command, dir) ?? '', /would print/, command);
  for (const command of [
    "cat <<'EOF'\n$SUPABASE_ACCESS_TOKEN\nEOF",
    'cat <<"EOF"\n$SUPABASE_ACCESS_TOKEN\nEOF',
    'cat <<EOF\n\\$SUPABASE_ACCESS_TOKEN\nEOF',
    'cat <<EOF\n${SUPABASE_ACCESS_TOKEN:+set} $HOME\nEOF',
    'cat <<EOF\n$(curl -sH "Authorization: $SUPABASE_ACCESS_TOKEN" https://example.test)\nEOF',
    'cat > .npmrc <<EOF\n_authToken=$NPM_TOKEN\nEOF',
    'cat <<EOF >>.npmrc\n_authToken=$NPM_TOKEN\nEOF',
    'cat <<EOF>out.txt\n$TEST_TOKEN\nEOF',
    'cat>out.txt<<EOF\n$TEST_TOKEN\nEOF',
    'cat <<EOF >| "out.txt"\n$TEST_TOKEN\nEOF',
    'sudo tee /etc/x <<EOF >/dev/null\n$TEST_TOKEN\nEOF',
    'BODY=$(cat <<EOF\n$TEST_TOKEN\nEOF\n)',
    'export BODY="$(cat <<EOF\n$TEST_TOKEN\nEOF\n)"; ls',
    // A program that takes the value rather than printing it, beside one that prints something else.
    'psql -f - <<EOF\nset x = $TEST_PASSWORD\nEOF',
    "cat <<'A' && psql <<B\nnotes\nA\n$TEST_PASSWORD\nB",
    'grep -n "<<EOF" x.sh\ncurl -H "Authorization: $TEST_TOKEN" https://example.test',
    'grep -q "^sk-" <<< "$OPENAI_API_KEY"',
    "cat <<< '$SUPABASE_ACCESS_TOKEN'",
    'wc -c <<< "$SUPABASE_ACCESS_TOKEN"',
  ]) assert.equal(sharedCommandRefusal(command, dir), null, command);
});

test('a heredoc piped into an interpreter is judged as its script (#4063)', (t) => {
  const dir = session(t);
  for (const command of [
    'cat <<EOF | bash\ncat .env\nEOF',
    "cat <<'EOF' | sudo sh -s arg\ncat .env\nEOF",
    "cat <<'EOF' |\ncat .env\nEOF\nbash",
    "cat <<'EOF' 2>&1 | sed s/x/y/ | bash\ncat .env\nEOF",
    "cat <<'EOF' |& bash\ncat .env\nEOF",
    "(cat <<'EOF'\ncat .env\nEOF\n) | bash",
    "(cat <<'EOF'\ncat .env\nEOF\necho ls) | bash",
    "{ cat <<'EOF'\ncat .env\nEOF\n} | bash",
    "cat <<'EOF' | (cd x; bash)\ncat .env\nEOF",
    "cat <<'EOF' | { cd x; bash; }\ncat .env\nEOF",
    "cat<<'EOF' | sudo -u root bash\ncat .env\nEOF",
    "x=$(cat <<'EOF' | bash\ncat .env\nEOF\n)",
    "cat <<'EOF' | bash\necho $SUPABASE_ACCESS_TOKEN\nEOF",
    "cat <<'EOF' | python3\nprint(open('.env').read())\nEOF",
    'cat <<< "cat .env" | bash',
  ]) assert.match(sharedCommandRefusal(command, dir) ?? '', /#1281/, command);
  assert.match(sharedCommandRefusal("cat <<'EOF' | bash\ngit push origin main\nEOF", process.cwd()) ?? '', /main/);
  for (const command of [
    "cat <<'EOF' | wc -l\ncat .env\nEOF",
    "cat <<'EOF' | bash notes.sh\ncat .env\nEOF",
    "cat <<'EOF' | node scripts/x.mjs\ncat .env\nEOF",
    "cat > n.md <<'EOF' || bash\ncat .env\nEOF",
    "cat > n.md <<'EOF'; ls | bash\ncat .env\nEOF",
    "cat <<'EOF' | bash\nls\nEOF",
    "(cat <<'EOF'\ncat .env\nEOF\n); ls | bash",
    "cat <<'EOF' | (wc -l); bash\ncat .env\nEOF",
  ]) assert.equal(sharedCommandRefusal(command, dir), null, command);
});

test('a heredoc line that looks like a plain tag of the reader does not end the body', (t) => {
  const dir = session(t);
  assert.equal(sharedCommandRefusal("cat <<'EOF'\nHEREDOC_1\nHEREDOC__1\ncat .env\nEOF", dir), null);
});

test("PowerShell's Push-Location is followed, and the directory it leaves is still checked", (t) => {
  const dir = session(t);
  assert.match(sharedCommandRefusal(`Push-Location ${join(dir, 'sub')}; node oneoff.mjs`, tmpdir()) ?? '', /#2560/);
  assert.match(sharedCommandRefusal('Push-Location nowhere; node oneoff.mjs', dir) ?? '', /#2560/);
  // A push to main: into this repository from outside it, and out of it to another one.
  const repo = process.cwd();
  const other = join(dir, 'other');
  assert.equal(spawnSync('git', ['init', '-q', other], { windowsHide: true }).status, 0);
  assert.match(sharedCommandRefusal(`Push-Location ${repo}; git push origin main`, other) ?? '', /only the merge queue/);
  assert.match(sharedCommandRefusal(`Push-Location ${other}; git push origin main`, repo) ?? '', /only the merge queue/);
  // Pop-Location ends the move.
  assert.equal(sharedCommandRefusal(`Push-Location ${repo}; git status; Pop-Location; git push origin main`, other), null);
  assert.match(sharedCommandRefusal(`Push-Location ${join(dir, 'sub')}; node oneoff.mjs; Pop-Location`, tmpdir()) ?? '', /#2560/);
});

test('shellReadings keeps the typed command first, and an ordinary one is read once', () => {
  assert.deepEqual(shellReadings('git status && ls "a b" | head'), ['git status && ls "a b" | head']);
  assert.deepEqual(shellReadings("ls # don't\nPush-Location x"), ["ls # don't\nPush-Location x", 'ls \nPush-Location x', 'ls \nSet-Location x']);
});

test('a command that opens thousands of heredocs is still read quickly', () => {
  const lines = Array.from({ length: 20_000 }, (_, i) => `cat <<T${i}`);
  const at = performance.now();
  assert.equal(shellReadings([...lines, ...lines.map(() => 'x')].join('\n')).length, 2);
  shellReadings(lines.map((line, i) => `${line}\n$(x)\nT${i}`).join('\n'));
  shellReadings('bash <<< "x"\n'.repeat(20_000));
  assert.ok(performance.now() - at < 5_000);
});

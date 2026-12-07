// AC-6 and AC-7, the reading half: what a `noacg` run reported, from the command line and the
// output of the published CLI 0.10.1, in a terminal (`noacg ...`, `npx @noacg/cli ...`, Bash or
// PowerShell) and through the `noacg` MCP tool. A failed validation, a run that exited non-zero
// or a screenshot alone never reads as a pass.
import { describe, expect, test } from 'claude-code/testing'

import { mcpReports, normalize, outcomeOf, relativeTo, resolvePath, sha256, terminalReports, type Outcome } from '../hooks/watch'
import * as cli from './cli'

const ROOT = 'C:/Users/me/shows'
const EVENING = 'C:\\Users\\me\\shows\\evening'
const at = (dir: string) => `${ROOT}/${dir}`

const ok = (text: string): Outcome => ({ text, isError: false, images: 0 })
/** As a session reports a shell command that exited non-zero. */
const exited = (code: number, text: string): Outcome => ({ text: `Exit code ${code}\n${text}`, isError: true, images: 0 })
const bash = (command: string, outcome: Outcome, cwd = ROOT) => terminalReports(command, cwd, true, outcome)

describe('terminal runs', () => {
  test('a passing validate checks the package it regenerated', () => {
    expect(bash('noacg validate evening', ok(cli.validate(EVENING, true)))).toEqual([{ kind: 'check', target: at('evening'), ok: true }])
    expect(bash('noacg validate ./evening', ok(cli.validateStale(EVENING, true)))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
    ])
    expect(bash('npx -y @noacg/cli@0.10.1 validate ./evening', ok(cli.validateStaleOld(EVENING, true)))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
    ])
  })

  test('a failing validate fails the check, whatever the exit code says', () => {
    const failing = [{ kind: 'check', target: at('evening'), ok: false }]
    expect(bash('noacg validate evening', exited(1, cli.validate(EVENING, false)))).toEqual(failing)
    // Piped, the exit code is tail's: the FAIL verdict still counts.
    expect(bash('noacg validate evening 2>&1 | tail -40', ok(cli.validate(EVENING, false)))).toEqual(failing)
  })

  test('frames with their folder, and a pass only when every frame was shot', () => {
    const shots = 'C:\\Users\\me\\shows\\shots'
    expect(bash('noacg validate evening --screenshots ./shots', ok(cli.validate(EVENING, true, shots)))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
      { kind: 'frames', target: at('evening'), dir: at('shots') },
    ])
    // Frames that stopped part way exit 2: the validation passed, the run did not.
    expect(bash('noacg validate evening --screenshots ./shots', exited(2, cli.shotsStopped(EVENING, shots)))).toEqual([
      { kind: 'frames', target: at('evening'), dir: at('shots') },
    ])
    // The same piped, exit code hidden: the stopped frames still keep it from passing.
    expect(bash('noacg validate evening --screenshots ./shots | head -50', ok(cli.shotsStopped(EVENING, shots)))).toEqual([
      { kind: 'frames', target: at('evening'), dir: at('shots') },
    ])
  })

  test('a run that exited non-zero with no verdict records nothing', () => {
    expect(bash('noacg validate evening --screenshots', exited(2, 'noacg: --screenshots needs a value.'))).toEqual([])
    expect(bash('noacg validate nowhere', exited(2, 'noacg: nowhere: no such file or directory.'))).toEqual([])
    // Cut short with no verdict left: unknown, so nothing.
    expect(bash('noacg validate evening 2>&1 | tail -1', ok(`Regenerated the package in ${EVENING}.`))).toEqual([])
    // An interrupted or failed run that printed a pass is still no pass.
    expect(bash('noacg validate evening && false', exited(1, cli.validate(EVENING, true)))).toEqual([])
  })

  test('a report with no folder in it: its verdict alone, for the one package named', () => {
    expect(bash('noacg validate . --json 2>/dev/null', ok(cli.validateJson(true)), at('evening'))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
    ])
    expect(bash('noacg validate evening --json 2>/dev/null', exited(1, cli.validateJson(false)))).toEqual([
      { kind: 'check', target: at('evening'), ok: false },
    ])
    // A passing verdict from a run that exited non-zero, or whose frames stopped, is no pass.
    expect(bash('noacg validate evening --json --screenshots shots 2>/dev/null', exited(2, cli.validateJson(true)))).toEqual([])
    const stopped = cli.shotsStopped(EVENING, 'C:\\Users\\me\\shows\\shots').split('\n').slice(0, -1).join('\n')
    expect(bash('noacg validate evening --screenshots shots 2>&1 | head -12', ok(stopped))).toEqual([
      { kind: 'frames', target: at('evening'), dir: at('shots') },
    ])
  })

  test('the folder a cd left, and every package a loop validated', () => {
    expect(bash('cd evening && npx @noacg/cli validate . --json > report.json', ok(''))).toEqual([])
    expect(bash('cd evening && noacg validate . 2>/dev/null | tail -20', ok(cli.passed().join('\n')))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
    ])
    // The loop exits as its last validate did; each block is its own run's evidence.
    const two = `${cli.validate(EVENING, true)}\n${cli.validate('C:\\Users\\me\\shows\\scores', false)}`
    expect(bash('for d in evening scores; do noacg validate "$d"; done', exited(1, two))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
      { kind: 'check', target: at('scores'), ok: false },
    ])
    // A cd inside a subshell, or undone by popd, ends there.
    const save = cli.saved('Scores', 'https://noacg.studio/#/graphic/2')
    expect(bash('(cd evening && noacg screenshot . --out shots/a.png); noacg save scores', ok(save))).toEqual([
      { kind: 'check', target: at('scores'), ok: true },
      { kind: 'saved', target: at('scores'), url: 'https://noacg.studio/#/graphic/2' },
    ])
    expect(bash('pushd evening && popd && noacg save scores', ok(save))).toHaveLength(2)
    expect(bash('cd /c/Users/me/shows/evening && noacg validate . | head -12', ok(cli.passed().join('\n')))).toEqual([
      { kind: 'check', target: 'c:/Users/me/shows/evening', ok: true },
    ])
  })

  test('a gate run without the bench or the house contract passes nothing', () => {
    const url = 'https://noacg.studio/#/graphic/6f1c2b'
    expect(bash('noacg validate evening --no-bench', ok(cli.validate(EVENING, true)))).toEqual([])
    expect(bash('noacg validate evening --no-house-contract', ok(cli.validate(EVENING, false)))).toEqual([
      { kind: 'check', target: at('evening'), ok: false },
    ])
    expect(bash('noacg save evening --no-bench', ok(cli.saved('Evening news', url)))).toEqual([{ kind: 'saved', target: at('evening'), url }])
  })

  test('a scaffold starts a package afresh', () => {
    const made = `Scaffolded "Evening news" (lower-third) into ${EVENING}\n\n- Catalog chassis "House Strap": a proven composition to restyle or to keep.\n\nFiles:\n  evening_news.html`
    expect(bash('npx -y @noacg/cli@0.10.1 scaffold --type lower-third --name "Evening news" --out evening', ok(made))).toEqual([
      { kind: 'new', target: at('evening') },
    ])
    expect(bash('noacg scaffold --type lower-third --out evening', exited(2, 'noacg: evening is not empty - scaffold into a new directory.'))).toEqual([])
    // Scaffolded and checked in one command: afresh first, then the check (a real 0.10.1 run).
    expect(bash('noacg scaffold --type lower-third --out evening && noacg validate evening', ok(`${made}\n${cli.validate(EVENING, true)}`))).toEqual([
      { kind: 'new', target: at('evening') },
      { kind: 'check', target: at('evening'), ok: true },
    ])
    // Another package's check first: the new one still ends checked (a scaffold needs an empty folder).
    const scores = 'C:\\Users\\me\\shows\\scores'
    expect(
      bash('noacg validate scores && noacg scaffold --out evening && noacg validate evening', ok(`${cli.validate(scores, true)}\n${made}\n${cli.validate(EVENING, true)}`)),
    ).toEqual([
      { kind: 'new', target: at('evening') },
      { kind: 'check', target: at('scores'), ok: true },
      { kind: 'check', target: at('evening'), ok: true },
    ])
  })

  test('PowerShell keeps its backslashes', () => {
    const run = terminalReports('noacg validate .\\evening 2>&1 | Select-Object -Last 40', ROOT, false, ok(cli.passed().join('\n')))
    expect(run).toEqual([{ kind: 'check', target: at('evening'), ok: true }])
  })

  test('a screenshot alone gives frames, never a check', () => {
    const file = 'C:\\Users\\me\\shows\\evening\\shots\\take.png'
    expect(bash('noacg screenshot evening --state onair --out evening/shots/take.png', ok(cli.screenshot(file)))).toEqual([
      { kind: 'frames', target: at('evening'), dir: at('evening/shots') },
    ])
    expect(bash('noacg screenshot evening --out take.png', exited(2, 'noacg: screenshot needs --out <file.png>.'))).toEqual([])
    // `--json` with the log line dropped: the file its JSON names.
    const json = JSON.stringify({ ok: true, file: 'C:\\Users\\me\\shows\\frames\\two.png', state: 'onair', background: 'transparent' }, null, 2)
    expect(bash('noacg screenshot evening --out frames/two.png --json 2>/dev/null', ok(json))).toEqual([
      { kind: 'frames', target: at('evening'), dir: at('frames') },
    ])
    // A command that exited 0 is no proof the screenshot did: it must name its file.
    expect(bash('noacg screenshot evening --out a.png; echo done', ok('done'))).toEqual([])
  })

  test('a save: saved with its link and checked, refused, or not logged in', () => {
    const url = 'https://noacg.studio/#/graphic/6f1c2b'
    expect(bash('noacg save evening --name "Evening news"', ok(cli.saved('Evening news', url)))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
      { kind: 'saved', target: at('evening'), url },
    ])
    expect(bash('noacg save evening', exited(1, cli.saveRefused()))).toEqual([{ kind: 'check', target: at('evening'), ok: false }])
    expect(bash('noacg save evening', exited(1, cli.NOT_LOGGED_IN))).toEqual([])
  })

  test('a pack: each package in it, sent with its link or written to its file', () => {
    const file = 'C:\\Users\\me\\shows\\night.noacgpack.json'
    expect(bash('noacg pack evening scores --name Night --out night.noacgpack.json', ok(cli.packWritten(file, 2)))).toEqual([
      { kind: 'pack', target: at('evening'), name: 'Night', file: at('night.noacgpack.json') },
      { kind: 'pack', target: at('scores'), name: 'Night', file: at('night.noacgpack.json') },
    ])
    // `--save` takes the next word as its value; the CLI gives it back to the packages.
    const url = 'https://noacg.studio/#/home/packs/9a'
    expect(bash('npx @noacg/cli pack --save evening --name "Friday Night"', ok(cli.packSent('Friday Night', 1, url)))).toEqual([
      { kind: 'pack', target: at('evening'), name: 'Friday Night', url },
    ])
    expect(bash('noacg pack evening --name Night --save', exited(1, cli.NOT_LOGGED_IN))).toEqual([])
  })

  test('only noacg runs count', () => {
    const pass = ok(cli.validate(EVENING, true))
    expect(bash('echo noacg validate evening', pass)).toEqual([])
    expect(bash('git commit -m "noacg validate evening"', pass)).toEqual([])
    expect(bash('noacg scaffold --type lower-third --out evening', pass)).toEqual([])
    expect(bash('npx some-other-cli validate evening', pass)).toEqual([])
    expect(bash('NOACG_URL=http://localhost:5173 noacg validate evening', pass)).toEqual([{ kind: 'check', target: at('evening'), ok: true }])
  })
})

describe('MCP runs', () => {
  const answered = (blocks: (string | { image: true })[], isError = false) =>
    outcomeOf({
      result: blocks.map(b => (typeof b === 'string' ? { type: 'text', text: b } : { type: 'image', data: '', mimeType: 'image/png' })),
      ...(isError ? { isError: true as const } : {}),
    })

  test('validate passes, fails, and shows frames with no folder', () => {
    expect(mcpReports({ command: 'validate', path: 'evening' }, ROOT, answered(cli.mcpValidate(EVENING, true)))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
    ])
    expect(mcpReports({ command: 'validate', path: 'evening' }, ROOT, answered(cli.mcpValidate(EVENING, false), true))).toEqual([
      { kind: 'check', target: at('evening'), ok: false },
    ])
    expect(mcpReports({ command: 'validate', path: 'evening', screenshots: true }, ROOT, answered(cli.mcpValidate(EVENING, true, true)))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
      { kind: 'frames', target: at('evening'), dir: null },
    ])
    expect(mcpReports({ command: 'validate', path: 'nowhere' }, ROOT, answered(['nowhere: no such file or directory.'], true))).toEqual([])
  })

  test('screenshot, save and pack', () => {
    expect(mcpReports({ command: 'screenshot', path: 'evening' }, ROOT, answered([{ image: true }]))).toEqual([
      { kind: 'frames', target: at('evening'), dir: null },
    ])
    const url = 'https://noacg.studio/#/graphic/6f1c2b'
    expect(mcpReports({ command: 'save', path: './evening' }, ROOT, answered(cli.mcpSaved('Evening news', url)))).toEqual([
      { kind: 'check', target: at('evening'), ok: true },
      { kind: 'saved', target: at('evening'), url },
    ])
    const file = 'C:\\Users\\me\\shows\\night.noacgpack.json'
    expect(mcpReports({ command: 'pack', paths: ['evening'], name: 'Night', out: 'night.noacgpack.json' }, ROOT, answered([cli.packWritten(file, 1)]))).toEqual([
      { kind: 'pack', target: at('evening'), name: 'Night', file: at('night.noacgpack.json') },
    ])
    expect(mcpReports({ command: 'inspect', path: 'evening' }, ROOT, answered(['Fields: 2']))).toEqual([])
  })
})

describe('paths', () => {
  test('normalized, compared without case on Windows, and kept inside the root', () => {
    expect(normalize('C:\\Users\\me\\shows\\.\\evening\\')).toBe('C:/Users/me/shows/evening')
    // Git Bash's `/c/...` is a drive only against a Windows root; elsewhere it is a folder.
    expect(resolvePath(ROOT, '/c/Users/me/shows/evening')).toBe('c:/Users/me/shows/evening')
    expect(resolvePath('/w/show', '/w/show/evening')).toBe('/w/show/evening')
    expect(normalize('/w/show')).toBe('/w/show')
    expect(normalize('/work/a/../b')).toBe('/work/b')
    expect(relativeTo(ROOT, 'c:\\users\\ME\\shows\\Evening')).toBe('Evening')
    expect(relativeTo(ROOT, ROOT)).toBe('.')
    expect(relativeTo(ROOT, 'C:/Users/me/showsandtell')).toBe(null)
    expect(relativeTo('/work', '/Work/evening')).toBe(null)
  })
})

describe('SHA-256', () => {
  test('matches the FIPS 180-4 test vectors', () => {
    const text = (s: string) => sha256(new TextEncoder().encode(s))
    expect(text('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(text('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    // 56 bytes: the length no longer fits in the first block.
    expect(text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
    expect(sha256(new Uint8Array(1_000_000).fill(0x61))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0')
  })
})

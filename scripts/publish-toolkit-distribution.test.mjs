// gate: build
// guards: cli/scripts/publish-toolkit-distribution.mjs, cli/scripts/toolkit-distribution.mjs, cli/scripts/plugin-skill.mjs, .github/workflows/release-cli.yml
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from '../cli/scripts/toolkit-distribution.mjs';
import { prepareDistribution } from '../cli/scripts/publish-toolkit-distribution.mjs';

test('distribution branch has only generated history, preserves parents and refuses stale sources', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'noacg-publish-test-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const source=path.join(dir,'source');
  mkdirSync(source);
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true}).trim();
  for (const file of ['cli/package.json','cli/package-lock.json','cli/LICENSE','cli/NOTICE','cli/scripts/toolkit-distribution.mjs','cli/scripts/plugin-skill.mjs','.claude-plugin','cli/plugin','cli/plugin-mcp','cli/skill']) {
    mkdirSync(path.dirname(path.join(source,file)),{recursive:true});
    cpSync(path.join(ROOT,file),path.join(source,file),{recursive:true});
  }
  git(source,'init');
  git(source,'config','user.name','Toolkit test');
  git(source,'config','user.email','test@example.invalid');
  const commit=()=>{git(source,'add','--all');git(source,'commit','-m','Test source snapshot');return git(source,'rev-parse','HEAD');};
  const firstSource=commit();
  const prepare=(remote)=>{
    const r=prepareDistribution({source,remote});
    const temp=path.dirname(path.dirname(r.repository));
    assert.ok(path.basename(temp).startsWith('noacg-dist-branch-'));
    t.after(()=>rmSync(temp,{recursive:true,force:true}));
    return r;
  };
  const first=prepare();
  assert.equal(first.sourceCommit,firstSource);
  assert.equal(first.parent,null);
  assert.equal(first.pushed,false);
  assert.equal(git(first.repository,'rev-list','--count',first.commit),'1');
  assert.equal(JSON.parse(git(first.repository,'show',`${first.commit}:PROVENANCE.json`)).sourceCommit,firstSource);
  assert.throws(()=>prepareDistribution({source,remote:'https://example.invalid/repo.git',push:true}),/canonical HTTPS/);
  const remote=path.join(dir,'remote.git');
  mkdirSync(remote);
  git(remote,'init','--bare');
  git(first.repository,'push',remote,`${first.commit}:refs/heads/agent-toolkit-dist`);
  writeFileSync(path.join(source,'note.md'),'New source commit, no new distribution source.\n');
  const secondSource=commit();
  const second=prepare(remote);
  assert.equal(second.sourceCommit,secondSource);
  assert.equal(second.parent,first.commit);
  assert.equal(git(second.repository,'rev-list','--count',second.commit),'2');
  git(second.repository,'push',remote,`${second.commit}:refs/heads/agent-toolkit-dist`);
  assert.equal(prepare(remote).unchanged,true);
  git(source,'checkout','--detach',firstSource);
  assert.throws(()=>prepare(remote),/does not contain/);
  writeFileSync(path.join(source,'dirty.md'),'uncommitted');
  assert.throws(()=>prepareDistribution({source}),/clean source/);
});

// The push runs in a fresh repository in a temporary folder, so it has only the global credential
// helper `gh auth setup-git` installs, and gh answers it from GH_TOKEN at push time. CLI 0.10.1's
// branch update failed with "could not read Username" because the token was set only for setup.
test('the release workflow pushes the distribution in the step that holds the token', () => {
  const workflow = readFileSync(path.join(ROOT, '.github/workflows/release-cli.yml'), 'utf8');
  const steps = workflow.split(/\n(?= {6}- )/);
  const push = steps.filter((step) => step.includes('publish-toolkit-distribution.mjs --push'));
  assert.equal(push.length, 1);
  assert.match(push[0], /^ +GH_TOKEN: \$\{\{ github\.token \}\}$/m);
  assert.match(push[0], /^ +gh auth setup-git --hostname github\.com$/m);
});

// A release run by hand publishes like a pushed one, and until 0.13.0 it was not tagged: the tag
// job ran on a push only. It now runs whenever the distribution job does on a real run, and tags
// the commit npm records, because a run started by hand can be on a later commit than the release.
test('the release workflow tags every real release, on the commit npm records for it', () => {
  const workflow = readFileSync(path.join(ROOT, '.github/workflows/release-cli.yml'), 'utf8').replace(/\r\n/g, '\n');
  const job = (name) => workflow.split(/\n(?= {2}[a-z]+:\n)/).find((part) => part.startsWith(`  ${name}:\n`));
  const condition = (name) => /^ {4}if: (.+)$/m.exec(job(name))[1];
  assert.equal(
    condition('tag'),
    "${{ !cancelled() && github.repository == 'NoaCG/NoaCG-Studio' && needs.decide.result == 'success' && !inputs.dry_run && (inputs.distribution_only || needs.publish.result == 'success') }}",
  );
  // The distribution job runs on the same occasions, and in a dry run besides.
  assert.equal(
    condition('distribution'),
    "${{ !cancelled() && github.repository == 'NoaCG/NoaCG-Studio' && needs.decide.result == 'success' && (inputs.distribution_only || (needs.publish.result == 'success' && !inputs.dry_run)) }}",
  );
  const step = job('tag');
  assert.match(step, /SOURCE="\$\(npm view "@noacg\/cli@\$VERSION" gitHead/);
  // An existing tag is left alone, and a commit that is not on main stops the job.
  assert.match(step, /if git ls-remote --exit-code --tags origin "refs\/tags\/\$TAG" >\/dev\/null; then\n +echo "\$TAG already exists\."\n +exit 0\n/);
  assert.match(step, /git fetch --no-tags origin main\n +if ! git merge-base --is-ancestor "\$SOURCE" origin\/main; then\n +echo "::error [^\n]+\n +exit 1\n +fi\n +git tag/);
  assert.doesNotMatch(step, /push[^\n]*(--force|-f\b)/);
  // A refused tag fails the job with words a person can act on, not a bare git error.
  assert.match(step, /if ! git push origin "refs\/tags\/\$TAG"; then\n +echo "::error title=Tag refused::[^\n]+git push origin \$SOURCE:refs\/tags\/\$TAG[^\n]+\n +exit 1\n/);
  assert.match(step, /git tag "\$TAG" "\$SOURCE"/);
  assert.doesNotMatch(step, /git tag "\$TAG" "\$GITHUB_SHA"/);
});

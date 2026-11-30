// The pull request steps of `npm run queue:merge`, pinned against a fake `gh`: every step is a REST
// call a cloud session allows, and auto-merge takes the REST route only on the GraphQL refusal and
// only for the reviewed head (#2780).
import assert from 'node:assert/strict';
import test from 'node:test';

import { addLandLabel, createPullRequest, editPullRequestBody, enableAutoMerge, findOpenPullRequest, isGraphqlRefusal } from './session-pr.mjs';

const SHA = 'a'.repeat(40);
const REFUSAL = 'HTTP 403: GitHub GraphQL is not available from Claude Code sessions; use the REST API';

/** A fake gh: `answer(args)` returns `{ status, out, err }`, or nothing for an empty success. */
function fakeGh(answer = () => undefined) {
  const calls = [];
  const gh = (args, { allowFailure = false } = {}) => {
    calls.push(args);
    const res = { status: 0, out: '', err: '', ...answer(args, calls) };
    if (res.status !== 0 && !allowFailure) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${res.err}`);
    return res;
  };
  return { gh, calls };
}

const apiPr = { number: 12, html_url: 'https://github.com/o/r/pull/12', body: 'old', head: { sha: SHA } };

test('an open pull request is found over REST by owner:branch into main', () => {
  const { gh, calls } = fakeGh(() => ({ out: JSON.stringify([apiPr]) }));
  assert.deepEqual(findOpenPullRequest('noacg/x', gh), { number: 12, url: apiPr.html_url, body: 'old' });
  assert.deepEqual(calls, [['api', 'repos/{owner}/{repo}/pulls?head={owner}:noacg%2Fx&base=main&state=open&per_page=1']]);
});

test('no open pull request reads as null', () => {
  const { gh } = fakeGh(() => ({ out: '[]' }));
  assert.equal(findOpenPullRequest('noacg/x', gh), null);
});

test('a pull request is created with a REST POST', () => {
  const { gh, calls } = fakeGh(() => ({ out: JSON.stringify(apiPr) }));
  const pr = createPullRequest({ branch: 'noacg/x', title: 'Do the thing', body: 'Body' }, gh);
  assert.equal(pr.number, 12);
  assert.equal(pr.url, apiPr.html_url);
  assert.deepEqual(calls, [['api', '-X', 'POST', 'repos/{owner}/{repo}/pulls', '-f', 'title=Do the thing', '-f', 'head=noacg/x', '-f', 'base=main', '-f', 'body=Body']]);
});

test('the body is edited with a REST PATCH', () => {
  const { gh, calls } = fakeGh();
  editPullRequestBody(12, 'New body', gh);
  assert.deepEqual(calls, [['api', '-X', 'PATCH', 'repos/{owner}/{repo}/pulls/12', '-f', 'body=New body', '--silent']]);
});

test('the land label is added through the issues labels endpoint', () => {
  const { gh, calls } = fakeGh();
  addLandLabel(12, gh);
  assert.deepEqual(calls, [['api', '-X', 'POST', 'repos/{owner}/{repo}/issues/12/labels', '-f', 'labels[]=land', '--silent']]);
});

test('where gh pr merge works, auto-merge is pinned to the reviewed commit and nothing else runs', () => {
  const { gh, calls } = fakeGh();
  assert.deepEqual(enableAutoMerge({ number: 12, sha: SHA }, gh), { route: 'gh' });
  assert.deepEqual(calls, [['pr', 'merge', '12', '--auto', '--match-head-commit', SHA]]);
});

test('on the GraphQL refusal, auto-merge goes over REST between two head reads', () => {
  const { gh, calls } = fakeGh((args) => {
    if (args[0] === 'pr') return { status: 1, err: REFUSAL };
    if (args.includes('--jq')) return { out: SHA };
    return undefined;
  });
  assert.deepEqual(enableAutoMerge({ number: 12, sha: SHA }, gh), { route: 'rest' });
  assert.deepEqual(calls.slice(1), [
    ['api', 'repos/{owner}/{repo}/pulls/12', '--jq', '.head.sha'],
    ['api', '-X', 'PUT', 'repos/{owner}/{repo}/pulls/12/ccr/auto_merge', '-f', 'merge_method=merge', '--silent'],
    ['api', 'repos/{owner}/{repo}/pulls/12', '--jq', '.head.sha'],
  ]);
});

test('the REST route refuses a head that is not the reviewed commit, before turning anything on', () => {
  const { gh, calls } = fakeGh((args) => {
    if (args[0] === 'pr') return { status: 1, err: REFUSAL };
    if (args.includes('--jq')) return { out: 'b'.repeat(40) };
    return undefined;
  });
  assert.throws(() => enableAutoMerge({ number: 12, sha: SHA }, gh), /not the reviewed/);
  assert.ok(!calls.some((c) => c.includes('PUT')));
});

function movingHead({ deleteFails = false } = {}) {
  let reads = 0;
  return fakeGh((args) => {
    if (args[0] === 'pr') return { status: 1, err: REFUSAL };
    if (args.includes('--jq')) return { out: reads++ === 0 ? SHA : 'c'.repeat(40) };
    if (args.includes('DELETE') && deleteFails) return { status: 1, err: 'HTTP 404' };
    return undefined;
  });
}

test('a head that moves while auto-merge is turned on has auto-merge turned off again, and is reported', () => {
  const { gh, calls } = movingHead();
  assert.throws(() => enableAutoMerge({ number: 12, sha: SHA }, gh), /auto-merge was turned off again/);
  assert.deepEqual(calls.at(-1), ['api', '-X', 'DELETE', 'repos/{owner}/{repo}/pulls/12/ccr/auto_merge', '--silent']);
});

test('when turning auto-merge off fails too, the error says to do it by hand', () => {
  const { gh } = movingHead({ deleteFails: true });
  assert.throws(() => enableAutoMerge({ number: 12, sha: SHA }, gh), /turn it off by hand/);
});

test('any other gh pr merge failure is not taken for the cloud and is raised as it is', () => {
  const { gh, calls } = fakeGh((args) => (args[0] === 'pr' ? { status: 1, err: 'Pull request is not mergeable' } : undefined));
  assert.throws(() => enableAutoMerge({ number: 12, sha: SHA }, gh), /not mergeable/);
  assert.equal(calls.length, 1);
});

test('the refusal is recognised from its text', () => {
  assert.ok(isGraphqlRefusal(REFUSAL));
  assert.ok(!isGraphqlRefusal('HTTP 403: Resource not accessible by integration'));
});

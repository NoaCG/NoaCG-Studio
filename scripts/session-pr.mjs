// THE PULL REQUEST STEPS OF `npm run queue:merge`, over GitHub's REST API.
//
//   import { findOpenPullRequest, createPullRequest, editPullRequestBody, addLandLabel, enableAutoMerge } from './session-pr.mjs'
//
// Claude Code cloud sessions refuse GitHub GraphQL, and with it every `gh pr ...` command, while
// `gh api` REST calls go through. So every step here is a REST call, which works the same on this
// machine and in the cloud (#2780). The one exception is auto-merge: REST has no plain endpoint
// for it, so locally it stays `gh pr merge --auto --match-head-commit`, and only when that answers
// with the GraphQL refusal does it take the cloud session's REST route. The route is chosen from
// that answer, never from guessing which provider is running.
//
// `gh` is injected with the `spawnRunner` shape (scripts/queue-pr.mjs): it throws on a non-zero
// exit unless `allowFailure` is passed, and returns `{ status, out, err }`.

/** The text GitHub answers a cloud session's GraphQL call with. */
export const isGraphqlRefusal = (text) => /graphql/i.test(text) && /not available|403/i.test(text);

const pullsPath = 'repos/{owner}/{repo}/pulls';

/** The open pull request from this branch into main, as `{ number, url, body, head }`, or null. */
export function findOpenPullRequest(branch, gh) {
  // `{owner}` is filled in by gh anywhere in the endpoint, query string included.
  const res = gh(['api', `${pullsPath}?head={owner}:${encodeURIComponent(branch)}&base=main&state=open&per_page=1`]);
  const pr = JSON.parse(res.out || '[]')[0];
  return pr ? { number: pr.number, url: pr.html_url, body: pr.body ?? '', head: pr.head?.sha ?? '' } : null;
}

/** Open the pull request; returns `{ number, url, body, head }`. */
export function createPullRequest({ branch, title, body }, gh) {
  const res = gh(['api', '-X', 'POST', pullsPath, '-f', `title=${title}`, '-f', `head=${branch}`, '-f', 'base=main', '-f', `body=${body}`]);
  const pr = JSON.parse(res.out);
  return { number: pr.number, url: pr.html_url, body: pr.body ?? '', head: pr.head?.sha ?? '' };
}

export function editPullRequestBody(number, body, gh) {
  gh(['api', '-X', 'PATCH', `${pullsPath}/${number}`, '-f', `body=${body}`, '--silent']);
}

export function addLandLabel(number, gh) {
  gh(['api', '-X', 'POST', `repos/{owner}/{repo}/issues/${number}/labels`, '-f', 'labels[]=land', '--silent']);
}

function headOf(number, gh) {
  return gh(['api', `${pullsPath}/${number}`, '--jq', '.head.sha']).out.trim();
}

/**
 * Turn auto-merge on for the reviewed commit only. Returns `{ route: 'gh' | 'rest' }`; throws when
 * it could not, or when the head is not the reviewed commit.
 *
 * The REST route takes no head SHA, so it does what `--match-head-commit` does by reading the head
 * just before and just after (.agent-workflows/queue-merge.md, cloud step 5). A head that moved in
 * between gets no `noacg/reviewed` stamp, so the queue's Reviewed check still holds it; the error
 * says to turn auto-merge off.
 */
export function enableAutoMerge({ number, sha }, gh) {
  const local = gh(['pr', 'merge', String(number), '--auto', '--match-head-commit', sha], { allowFailure: true });
  if (local.status === 0) return { route: 'gh' };
  const said = local.err || local.out;
  if (!isGraphqlRefusal(said)) throw new Error(`gh pr merge --auto failed: ${said}`);
  const before = headOf(number, gh);
  if (before !== sha) throw new Error(`#${number} has head ${before}, not the reviewed ${sha}; auto-merge was not turned on.`);
  gh(['api', '-X', 'PUT', `${pullsPath}/${number}/ccr/auto_merge`, '-f', 'merge_method=merge', '--silent']);
  const after = headOf(number, gh);
  if (after !== sha) throw new Error(`#${number} moved to ${after} while auto-merge was turned on for ${sha}; turn auto-merge off, then /check and queue the new head.`);
  return { route: 'rest' };
}

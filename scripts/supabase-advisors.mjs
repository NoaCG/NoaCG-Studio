// gate: workflow post-land.yml
// guards: supabase/**
//
// The SUPABASE ADVISOR gate: fails on a NEW advisor finding, ignores the accepted ones.
//
// Why a baseline rather than a plain "run the advisors" check: most of what the advisors report
// here is this project working as designed and will never clear. Two dozen findings are
// `SECURITY DEFINER` functions callable by `anon` - which is the whole capability-URL model
// (docs/CLOUD_PLAYOUT.md, docs/CONTROL_LAYER.md): a CasparCG or OBS client holding an output
// slug is unauthenticated by construction, and switching those to `SECURITY INVOKER` would
// break browser output entirely. Another twenty-one are tables with RLS enabled and no policies,
// which is DENY-ALL - the stricter posture, not a gap; the linter simply cannot tell
// "locked down deliberately" from "forgot to write policies".
//
// So the warning count does not go to zero, and chasing it there would mean dismantling the
// capability model or weakening deny-all. What DOES clear is an accident: 0041 and 0042 each
// removed a definer function that carried Supabase's default EXECUTE grant nobody chose.
// scripts/definer-grants.test.mjs is the offline guard that stops a third one shipping.
//
// A permanent wall of fifty-plus warnings trains you to ignore the report, and then a genuinely
// new one - a table someone added without policies, a function accidentally exposed - arrives
// into a list nobody reads. So this records what has been SEEN AND ACCEPTED and alarms only on
// what is new. Same shape as scripts/overflow-sweep.mjs, for the same reason: ~200 catalog
// variants clip by design, so that gate diffs against a baseline too.
//
// Usage:
//   node scripts/supabase-advisors.mjs                     # fail on anything not in the baseline
//   node scripts/supabase-advisors.mjs --update-baseline   # accept the current findings
//   node scripts/supabase-advisors.mjs --input <file.json> # read a saved payload instead of the API
//   node scripts/supabase-advisors.mjs --json              # machine-readable report
//
// Needs a Management API personal access token in SUPABASE_ACCESS_TOKEN - taken from the real
// environment or from the checkout's `.env`, the same way check-model-ids.mjs finds its provider
// keys (the CLI's own login is stored elsewhere and is deliberately not read here).
//
// WHERE IT RUNS, AND WHY THERE. `.github/workflows/post-land.yml`, straight after the step that
// pushes migrations - the only moment this check can exist. It reads the LIVE project, so a new
// definer function is there to be found only once the migration that creates it has applied, and
// that happens after the merge. Post-land already holds the token, inside the `production`
// GitHub environment.
//
// NOT weekly-audit.yml, which is secret-free on purpose (docs/STACK_FRESHNESS.md). That is not
// squeamishness about secrets in Actions: weekly-audit has `workflow_dispatch` with no
// environment, so a token there would be readable by YAML on any branch anyone dispatches it
// from, where post-land's is scoped to an environment. It would also answer a week late about a
// database that changes on landings.
//
// EXIT CODES ARE THE INTERFACE, because the workflow acts differently on each and "could not
// look" is never "looked, fine". The split between 2 and 3 is whose defect it is, which is the
// only question that changes what a reader should do about it:
//   0  no finding that is new against the baseline
//   1  a NEW finding - the alarm this exists to raise. post-land reds.
//   2  could not check, and the fault is on THIS side: no token, a token the API refuses (401 or
//      403: expired, revoked or missing a permission), no project ref, no baseline to compare
//      against, a baseline whose shape changed, or a bug in this file. post-land reds,
//      because every one of those is actionable and none may switch the alarm off quietly.
//   3  could not check, and the outside world is why: the Management API would not answer, or
//      answered something that could not be compared against the baseline. post-land warns.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ambientEnv } from './read-dotenv.mjs';
import { measured } from './measured.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = ambientEnv(root);
const BASELINE = resolve(root, 'supabase/advisor-baseline.json');

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const updating = args.includes('--update-baseline');
const inputArg = args.includes('--input') ? args[args.indexOf('--input') + 1] : null;

/**
 * Why each CLASS of finding is accepted. Keyed by the advisor's lint name.
 *
 * This explains a class; it never admits a member. A NEW table with RLS and no policies still
 * fails even though `rls_enabled_no_policy` is listed here - that is exactly the case worth
 * catching, and a reason that auto-accepted its whole class would silence it.
 */
const ACCEPTED_CLASSES = {
  rls_enabled_no_policy:
    'RLS on with no policies is DENY-ALL. These tables are reached only through SECURITY ' +
    'DEFINER functions or the service role, which is the stricter posture, not a gap. ' +
    'feed_cache (0099, data-sources C4) is the news feed reader\'s shared cache: public headlines ' +
    'and the addresses typed to read them, written and read only by the service role from the ' +
    'feed route and the server tick, with every client privilege revoked. ' +
    'production_source_snapshots (0101, a trusted JSON source\'s accepted revision, epoch and status, ' +
    'docs/work-specs/playout-external-connectors/ E4.2) is read and written only by the three ' +
    'service-role control_source_*_by_key functions behind /api/data/source, with every client ' +
    'privilege revoked and the absence asserted by 0101\'s self-check. ' +
    'control_data_presses (0125, #2617) holds the ids of the operator presses control_data_adjust_by_slug ' +
    'applied, so a resend counts once; only that function reads or writes it, with every client ' +
    'privilege revoked and the absence asserted by 0125\'s self-check. ' +
    'control_data_paused_deletions (0164, #3677) records only the branches a paused feed deleted ' +
    'and their restore tokens. Access is confined to the database functions, with no table grants ' +
    'to clients or the service role. ' +
    'control_output_sessions (0140, one row per connection of an output page) is written only by ' +
    'control_output_checkin and usage_daily (0140, per-day usage counts) only by the nightly counts; ' +
    'both are read by the service role and the owner\'s own SQL, with every client privilege revoked. ' +
    '0140\'s self-check asserts row level security with no policy on both and the absent grants on ' +
    'usage_daily; the sessions table\'s revoke is in the file\'s timed tail, where no check may run. ' +
    'control_clients (0169, which builds of the operator pages, Bridges and old output pages are running) ' +
    'is written only by control_client_seen and control_output_seen (0170) and read by the service role, ' +
    'with every client privilege revoked and the absence asserted by 0170\'s self-check. ' +
    'production_typed_follows (0139, which typed graphics the server is following for a show) is ' +
    'read and written only by 0139\'s control_typed_follow_* functions, with every client ' +
    'privilege revoked. ' +
    'ad_click_conversions (0160, #3742) holds consented ad click references and private registration ' +
    'and first-publication cohorts. Only the server service role can access the ledger, and production ' +
    'metadata on 2026-12-19 confirmed RLS enabled and no table access for anon or authenticated. ' +
    'agent_review_items (0158, #3436) holds the briefs of agent deliveries from accounts that allow ' +
    'NoaCG to use their data to improve it; only the service role writes (the set door) and reads ' +
    '(the review), with every client privilege revoked and the absence asserted by 0158\'s self-check. ' +
    'agent_review_feedback (0176) holds what reviewers wrote about those items; only the agent_review_* ' +
    'functions read or write it, each after its reviewer check, with every client and service role ' +
    'privilege revoked and the absence asserted by 0176\'s self-check. ' +
    'unused_files and unused_files_check (0181, #4047) hold the stored files no record names; only ' +
    '0181\'s functions read or write them, with every client and service role privilege revoked and the ' +
    'absence on both tables asserted by its self-check. ' +
    'agent_passes and agent_presses (0182, an agent allowed to play a rehearsal, and its presses) are ' +
    'read and written only by the agent_pass_* functions, with every client privilege revoked. ' +
    'pack_requests and pack_request_settings (0196, what users ask NoaCG to make, and its switch) are read ' +
    'and written only by the pack_request_* functions, with every client privilege revoked and the absence ' +
    'on both asserted by 0196\'s self-check. ' +
    'release_downloads (0209) holds the public download totals of each released version, written only by the ' +
    'service role from the hourly count, with every client privilege revoked and the absence asserted by ' +
    '0209\'s self-check. ' +
    'library_form_results (0210) counts how moves of a library to its other stored form went, per day and without ' +
    'an account, written only by library_form, with every client privilege revoked and the absence asserted by ' +
    '0210\'s self-check.',
  anon_security_definer_function_executable:
    'The capability-URL model: an output/control slug is held by an unauthenticated playout ' +
    'client (CasparCG/OBS/vMix), so these RPCs must be anon-callable. docs/CLOUD_PLAYOUT.md. ' +
    'NOTE: control_send, control_send_many and control_stage WRITE, so anyone holding a slug ' +
    'can append to the log. That is the design, but it is an abuse-rate question the linter ' +
    'cannot ask - accepted here as reachability, not as a judgement about volume. ' +
    'control_data_patch_by_slug (0060) writes too, and it is the one that writes DURABLE state ' +
    'rather than the append-only log: it patches control_shows.data. Accepted on the same ' +
    'reachability ground - operating a production needs no account, and the slug is what says you ' +
    'may - with the unrestricted apply beneath it, control_data_apply, kept to service_role. ' +
    'Its guard (0088, issue #795) checks the value as well as the path: a bound path takes only a ' +
    'field value over a field value or nothing, and an array over an indexed binding moves only the ' +
    'bound leaves of the stored array. A hand-made patch can therefore move bound values (as any ' +
    'press can) but not delete branches, truncate an indexed array or erase a value silently. ' +
    'The numbered-log RPCs of 0071 (control_send_seq, control_output_report_seq, ' +
    'control_show_resolve, control_output_resolve, control_tail_seq, control_output_tail_seq) are ' +
    'the same slug doors with the same guards: the send and the report write only the log and the ' +
    'production head (control_heads), and the reads answer only what the old resolve and tail ' +
    'already did plus the sequence and per-graphic summary the log implies. ' +
    'control_data_adjust_by_slug (0125, #2617) is control_data_patch_by_slug\'s door again for an ' +
    'operator\'s press as "+N on a path" or a declared set: it folds the presses onto the stored ' +
    'tree under the row lock and writes them through control_data_patch_by_slug, so every guard and ' +
    'the command budget above apply unchanged. Its own table, control_data_presses, only records ' +
    'press ids so a resend counts once; it takes at most 50 presses a call and 100 ids per ' +
    'production in 5 s. ' +
    'control_ping_seq (0072) is the same door again: Prepare for Live sends it from the operator ' +
    'page, and it writes ONE log row with an empty graphic under the same locks and burst cap as ' +
    'control_send_seq, so no graphic, revision, cue or report changes - only the head sequence moves. ' +
    'The panel_* RPCs of 0073 (hardware panels, docs/work-specs/hardware-panel-control/) are two ' +
    'doors of the same kind: the page ones take the control slug, and the panel ones take a panel ' +
    'key, a capability of its own that can only ask the answering page to run a named verb. None ' +
    'writes the command log; each is bounded (presses per key, wants per key, failed pairings). ' +
    'panel_lease and panel_renew (0081, the panel ownership lease) are page doors of the same kind: ' +
    'they take the control slug, run through the same panel_room_for_slug guard as panel_claim, and ' +
    'write only that production\'s panel_rooms row (who answers the panel, and until when). Like ' +
    'panel_claim they have no burst cap: a slug holder can move the panel between pages in a loop, ' +
    'which is less than the same slug already allows (operating the production). ' +
    'panel_seen (0128, Companion connection health) is a panel-key door of the same kind: it stamps ' +
    'only that key\'s own panel_keys row with when it was seen and the version and status the ' +
    'module sent (each checked against a fixed shape, else stored as unknown), at most once per key ' +
    'in 2 s, and answers only ok or the refusal hello would. It reaches no page, topic or log. ' +
    'control_output_checkin (0140) is control_output_seen grown: by the output slug it stamps the ' +
    'same output_seen_at and writes only that page\'s own session row, each value checked against a ' +
    'fixed shape (else stored as unknown), at most 100 new rows a production a day. It reaches ' +
    'no page, topic or log and answers only ok, or null for an unknown slug. ' +
    'control_output_scene (0171) takes the output slug and broadcasts where OBS has that scene link on ' +
    'the production\'s own live topic, each value checked against a fixed shape; it writes no table ' +
    'of ours, and says nothing a Presence entry on that topic (0068) could not. ' +
    'control_client_seen (0170) takes the control slug an operator page already holds and writes only ' +
    'that page\'s own rows in control_clients, each value checked against a fixed shape (else stored as ' +
    'unknown), at most 100 new rows a production a day. It reaches no page, topic or log and answers ' +
    'only ok, or null for an unknown slug. ' +
    'host_view_by_slug (0150, the host page, #2300) is audience_presenter_by_slug\'s door again: ' +
    'keyed by the private presenter slug, it answers the note to the host and the listed field values ' +
    'of the listed graphics on air (a quiz\'s answer among them), and since 0167 the open or last ' +
    'audience question with its vote counts, or null for an unknown slug. It ' +
    'writes nothing and returns no show id, other slug or device. ' +
    'host_set (0150) is its write, by the CONTROL slug, as audience_set_join is: it merges a checked ' +
    'note (200 characters at most) and a checked list of graphics into that production\'s own host ' +
    'state, reaches no page, topic or log, and answers only that host state. ' +
    'control_log_read (0136, #1698) is control_tail\'s read again: one production\'s rows by its ' +
    'slug, answered with that production\'s newest id, or null when no production has the slug. It ' +
    'writes nothing and answers nothing control_tail did not already answer to the same slug. ' +
    'control_cue_arm and control_cue_arms_for (0075, timed cues) are the same slug door again: the ' +
    'read answers only that production\'s countdowns, and the write moves only its arm row, its head ' +
    'and its log, under the head lock and the burst cap of control_send_seq. ' +
    'community_pack_shelf and community_pack_file (0079, community packs) are a different door with ' +
    'the same reason to be anon-callable: approved packs are on the wizard shelf for everyone, signed ' +
    'in or not (owner, 2026-10-08). Signed out, both answer only packs in state live; the table ' +
    'itself grants clients nothing. ' +
    'audience_operator_add (0095, operator-added messages, docs/work-specs/data-sources/ C0) is ' +
    'the same control-slug door as audience_list and audience_update: it resolves the slug through ' +
    'audience_owner_for_control, so the capability and the audience kill switch are checked as for ' +
    'every operator function, and it only inserts candidates into that production\'s ' +
    'audience_submissions, at most 100 a call, each clamped to the 0035 limits. It writes no command ' +
    'log and no production value; a candidate airs only as a cue the operator prepares and takes. ' +
    'audience_operator_settle (0098, Sheet messages, docs/work-specs/data-sources/ C3) is the same ' +
    'control-slug door as audience_operator_add: it resolves the slug through ' +
    'audience_owner_for_control, takes only a ^sheet:[A-Za-z0-9_-]{1,80}:$ prefix and at most 2000 ' +
    'ids a call, and touches only that production\'s candidates under that prefix: it deletes the ' +
    'unused ones whose row is gone and marks or unmarks withdrawn_at on the used ones. It adds ' +
    'nothing and writes no command log and no production value. ' +
    'control_data_pause_by_slug (0100, Another system\'s Pause, docs/work-specs/data-sources/ C5) is ' +
    'the same control-slug door as control_data_patch_by_slug: it holds or releases what the data ' +
    'key sends to that production. Pause writes only the row\'s pause columns; Resume appends at ' +
    'most one update row per graphic, the values the key already sent (bounded by its graphics). ' +
    'It cannot play, take or clear a graphic, and the slug holder could out-write those values anyway. ' +
    'audience_go_live, audience_stop and audience_clear_results (0111, the Interaction tab\'s ' +
    'questions, docs/work-specs/interaction/) are the same control-slug door as audience_list: each ' +
    'resolves the slug through audience_owner_for_control (capability and audience kill switch) and ' +
    'touches only that production\'s audience_rounds, its audience_state and, for Clear results, the ' +
    'answers and votes of one stopped round. Go live and Stop are the only verbs that open or close a ' +
    'round; Clear results is refused while the round is live. None writes the command log or a ' +
    'production value, so nothing airs. ' +
    'audience_submit and audience_vote (0111) replace the 0035 and 0097 phone doors with the round ' +
    'and revision the phone read added: they take the join slug, check the audience kill switch, and ' +
    'accept a send only into that production\'s open round at that revision, so a phone can reach ' +
    'nothing it could not before and a closed or edited question refuses it. ' +
    'control_output_head, control_output_parts and control_output_assets (0120, live-publishing G4) ' +
    'are the output-slug doors of control_output_resolve read in pieces: the head is the payload ' +
    'without graphic bodies, a part is one graphic of that production, and an image is answered only ' +
    'when a part of that production names it, so a slug holder reads nothing resolve did not answer. ' +
    'audience_nickname (0159, the quiz leaderboard) is a phone door like audience_submit: it takes the ' +
    'join slug, checks the kill switch, refuses unless the production asks for nicknames, and inserts ' +
    'one submission under the guard trigger\'s caps. audience_quiz_points (0159) is a control-slug ' +
    'read like audience_votes_export: it answers only approved nicknames and their points, never a ' +
    'device token, and stores nothing. ' +
    'audience_upvote (0173, questions and answers) is a phone door like audience_vote: it takes the ' +
    'join slug, checks the kill switch, and stores one upvote per phone on an approved question of ' +
    'that production\'s open round, under a burst cap. audience_set_upvotes and ' +
    'audience_question_upvotes (0173) are the control-slug door of audience_go_live: one sets a ' +
    'round\'s Upvotes switch, the other answers message ids and counts, never a device token. ' +
    'audience_changes (0185) is audience_list, the same door and columns, answering only the messages ' +
    'that changed since a time and how many there are. ' +
    'control_source_waiting and control_source_let_go (0208, #5086) are the control-slug door of ' +
    'control_source_lease and control_data_patch_by_slug: one answers which graphics wait for a broken ' +
    'cell, a part of the status the lease answers, and stores nothing; the other writes only the values ' +
    'that wait for that source, through control_data_patch_by_slug with all its guards.',
  authenticated_security_definer_function_executable:
    'Signed-in callers reaching the same control and entitlement helpers. The definer rights ' +
    'are what let a policy read a table the caller cannot. The community_pack_* functions (0079, ' +
    '0080, 0086) are the only door to community_packs and community_pack_reports: each checks ' +
    'auth.uid() or is_moderator() inside. ' +
    'The panel_* RPCs (0073, 0081, 0128) are the anon slug and panel-key doors reached by a signed-in caller. ' +
    'control_log_read (0136) is the anon slug read of the same name, reached by a signed-in caller. ' +
    'control_show_stop (0207) removes a publication for whom the policies of control_shows let delete it: ' +
    'it checks auth.uid() against the owner, and in a team against the team\'s owner, and only a definer ' +
    'function can lock the head beside the show, so that no Take gets in between. ' +
    'host_view_by_slug (0150) is the anon presenter-slug read of the same name, reached by a signed-in caller. ' +
    'host_set (0150) is the anon control-slug write of the same name, reached by a signed-in operator. ' +
    'control_output_checkin (0140) is the anon output-slug heartbeat of the same name, reached by a signed-in caller. ' +
    'control_output_scene (0171) is the anon output-slug report of the same name, reached by a signed-in caller. ' +
    'control_client_seen (0170) is the anon control-slug report of the same name, reached by a signed-in operator. ' +
    'audience_operator_add (0095) and audience_operator_settle (0098) are the anon control-slug ' +
    'doors above, reached by a signed-in operator, and so is control_data_pause_by_slug (0100). ' +
    'control_data_owner_patch (0100, the owner\'s Data view on a published production) is granted to ' +
    'authenticated only: it applies the control_shows row policy\'s own test (owner, or a current team ' +
    'member) and the suspension check before the apply, labelled as an operator write, so it opens ' +
    'nothing the owner\'s row policy and the control slug do not already allow. ' +
    'control_data_owner_set (0149, the same edit with its list leaves addressed by path, #885) makes ' +
    'control_data_owner_patch\'s own check, word for word, and ends in the same apply. ' +
    'control_data_restore_choices and control_data_restore_branch (0165, #3677) use control_may_publish ' +
    'to restrict access to the production\'s editors. They expose only eligible paths and their tokens ' +
    'and restore only the explicitly selected on-air branch to the held tree. ' +
    'audience_go_live, audience_stop and audience_clear_results (0111) are the anon control-slug ' +
    'doors above, reached by a signed-in operator; audience_submit and audience_vote (0111) are the ' +
    'join-slug phone doors, reached by a viewer who happens to be signed in. ' +
    'audience_changes (0185) is the anon control-slug read of the same name, reached by a signed-in operator, ' +
    'and so are control_source_waiting and control_source_let_go (0208). ' +
    'Live-publishing phase 7 (0119, 0120, designs/G4.md): team_production_patch and ' +
    'team_production_units_set repeat team_production_save\'s own checks (signed in, not suspended, a ' +
    'member of the production\'s team, compare-and-swap on the token), because clients have no update ' +
    'right on team_productions; partial_writes_state answers only whether the switch is on, as ' +
    'auto_publish_state does. control_asset_put, control_assets_missing, control_parts_put, ' +
    'control_compose_graphics, control_parts_stored (0134) and control_parts_settle are the only door to control_assets and ' +
    'control_parts, which have no client privilege and no policy: each first checks ' +
    'control_may_publish, the control_shows row policy\'s own test (owner, or a current team member) ' +
    'with the suspension and hosted-feature checks, and touches only that production\'s parts; an ' +
    'image is stored under the name the server computes, and the missing check answers only about ' +
    'images the caller\'s own productions name. The output-slug reads above are reached by a ' +
    'signed-in output too. ' +
    '#2615 (0124): team_production_save_v2 and team_production_patch_v2 are those two saves with the same ' +
    'checks and the same compare-and-swap, answering a refusal with its token alone. ' +
    'agent_pass_look, agent_pass_allow, agent_pass_end, agent_pass_beat and agent_pass_record (0182), and agent_air_look and agent_air_allow (0201), are the ' +
    'production page\'s side of agent operation: each first checks that the caller owns the production or is ' +
    'in its team now and is not suspended, and acts only on a pass for what the production is now: a rehearsal, or that publication. ' +
    '#3436 (0178): review_share, review_share_state and review_unshare each act only on the caller\'s own ' +
    'graphic, found by auth.uid(). The table they write has no client privilege, and 0178\'s self-check calls all three as someone else. ' +
    'library_form (0210) answers one word about the caller\'s own account, found by auth.uid(), from a switch no client ' +
    'may read, and adds one to a daily count.',
  auth_leaked_password_protection:
    'HaveIBeenPwned checking requires a paid plan. Revisit when the project moves to Pro. ' +
    '(Enabled on 2026-08-13, so this class should stay empty - a member returning means it was ' +
    'switched back off.)',
  auth_db_connections_absolute:
    'The Auth server holds a fixed 10 connections rather than a percentage of the pool. On the ' +
    'current instance size the two allocations land in the same place, and the setting is ' +
    'dashboard-only (Auth -> Advanced). Worth switching the day the instance is resized up, ' +
    'because an absolute allocation is what makes that resize do nothing for Auth.',
  unindexed_foreign_keys:
    'Admin, audit and ownership back-references on small tables. Worth indexing when a query ' +
    'against one actually shows up slow, not before.',
  unused_index:
    'Indexes for features production has not exercised yet. "Never used" here means no traffic, ' +
    'not a bad index.',
  multiple_permissive_policies:
    'No members since 0085 dropped community_templates (2026-10-09), whose owner and moderator ' +
    'policies were kept apart as two different reasons for access. A new member is accepted only ' +
    'for that kind of reason; otherwise merge the policies.',
};

/**
 * The one class whose NEW members are reported as warnings and never fail the run.
 *
 * `unused_index` reads `pg_stat_user_indexes.idx_scan = 0`, a usage counter, not a property of the
 * schema. It is zero for every index a migration has just added (the feature has had no production
 * traffic yet, and the baseline cannot be recorded before production has the index), and it goes
 * back to zero for EVERY index whenever Postgres resets its statistics, which an unclean restart
 * does. On 2026-09-29 that turned 38 indexes from migrations 0003 to 0054 into new findings at once,
 * `render_jobs_active` among them, which production had scanned on 2026-09-24. A finding that fires
 * for a new index, for an old one after a restart, and for nothing a migration did wrong carries no
 * signal for this alarm. Every other class keeps failing on a new member.
 */
export const WARN_ONLY_CLASSES = new Set(['unused_index']);

/**
 * A finding key with Postgres's own spelling of each argument type. The advisors key a function
 * by `pg_get_function_identity_arguments`, which writes `timestamp with time zone`; a baseline
 * entry written by hand before its migration applied is likely to say `timestamptz`, as the one
 * for 0086's community_pack_reports_dismiss did, and then the live finding reads as new and the
 * hand-written one as gone. Only an alias that stands as a whole argument type is rewritten, and
 * a length or precision after a type is dropped, as the identity arguments drop it. Both sides of
 * the comparison go through this, so it cannot create a mismatch the advisors did not.
 */
const TYPE_ALIASES = {
  timestamptz: 'timestamp with time zone',
  timetz: 'time with time zone',
  timestamp: 'timestamp without time zone',
  time: 'time without time zone',
  decimal: 'numeric',
  int: 'integer',
  int4: 'integer',
  int8: 'bigint',
  int2: 'smallint',
  bool: 'boolean',
  varchar: 'character varying',
  float8: 'double precision',
  float4: 'real',
};
const ALIAS_PATTERN = new RegExp(
  `(?<= )(${Object.keys(TYPE_ALIASES).join('|')}|character varying|numeric)(?:\\(\\d+(?:, ?\\d+)?\\))?(?=\\[|,|$)`,
  'g',
);
export const canonicalKey = (key) => key.replace(ALIAS_PATTERN, (_, type) => TYPE_ALIASES[type] ?? type);

/**
 * Compare a live report against the baseline. Pure, so the rule that decides the exit code is
 * tested without the Management API (scripts/supabase-advisors.test.mjs).
 *
 * `seen` maps each finding's `cache_key` to `{ name, level, detail }`; `accepted` is the set of
 * baseline keys, compared in `canonicalKey` spelling. Returns the sorted key lists and the exit
 * code the header's table defines.
 */
export function judge(seen, acceptedKeys) {
  const accepted = new Set([...acceptedKeys].map(canonicalKey));
  const added = [...seen.keys()].filter((k) => !accepted.has(k)).sort();
  const cleared = [...accepted].filter((k) => !seen.has(k)).sort();
  const warnings = added.filter((k) => WARN_ONLY_CLASSES.has(seen.get(k).name));
  const failing = added.filter((k) => !WARN_ONLY_CLASSES.has(seen.get(k).name));
  // EVERY ACCEPTED FINDING CLEARING AT ONCE IS NOT GOOD NEWS: see the message in main().
  const comparedAgainstNothing = accepted.size > 0 && cleared.length === accepted.size;
  const exitCode = comparedAgainstNothing ? 3 : failing.length ? 1 : 0;
  return { added, failing, warnings, cleared, comparedAgainstNothing, exitCode };
}

/**
 * The project to ask about: an explicit `SUPABASE_PROJECT_REF`, otherwise the one the CLIENT is
 * built against, taken from `VITE_SUPABASE_URL`.
 *
 * Deliberately NOT `supabase/.temp/project-ref`: that is the Supabase CLI's LINK state. It is
 * per-checkout and untracked, so a worktree linked to a staging project would make this gate
 * quietly report on the wrong database - a confident wrong answer, which is worse than no answer.
 * scripts/migration-drift.mjs derives its ref the same way, for the same reason.
 */
const readProjectRef = () => {
  if (env.SUPABASE_PROJECT_REF) return env.SUPABASE_PROJECT_REF;
  const match = /^https:\/\/([a-z0-9]+)\.supabase\.co/i.exec(env.VITE_SUPABASE_URL || '');
  if (match) return match[1];
  throw new Error('no project ref: set SUPABASE_PROJECT_REF, or put VITE_SUPABASE_URL in .env');
};

/**
 * Whose fault a failed Management API call is. 401 and 403 mean the token is expired, revoked or
 * missing a permission: ours to fix, so exit 2 and post-land reds. Anything else, including no
 * answer at all, is upstream and exit 3.
 */
export const apiFailureExit = (status) => (status === 401 || status === 403 ? 2 : 3);

/** The live fetch. Both advisor types; the endpoint is one per type. */
const fetchAdvisors = async () => {
  const token = env.SUPABASE_ACCESS_TOKEN;
  if (!token) {
    // "Could not check" is not "clean". Exit 2 so a caller can tell the two apart.
    console.error(
      'supabase-advisors: no SUPABASE_ACCESS_TOKEN in the environment or in .env, so nothing ' +
        'was checked.\n' +
        '  Create a personal access token at https://supabase.com/dashboard/account/tokens\n' +
        '  then add SUPABASE_ACCESS_TOKEN=<token> to .env, or re-run:\n' +
        '    SUPABASE_ACCESS_TOKEN=<token> node scripts/supabase-advisors.mjs',
    );
    process.exitCode = 2;
    return null;
  }
  const ref = readProjectRef();
  const out = [];
  // AN UNREACHABLE API IS EXIT 3, NOT A THROW - an uncaught throw exits 1, the code
  // that means "a new finding", and a five-minute outage would then red every landing until it
  // recovered. It still never reads as clean: the caller gets null, not an empty finding list.
  try {
    for (const type of ['security', 'performance']) {
      // A TIMEOUT, because the alternative is the job's own 15-minute cap. An API that accepts
      // the connection and then stalls would burn that cap between these two requests and end
      // the run `timed_out`, which ci-watch.mjs counts as red - a red landing for an upstream
      // outage, which is the exact outcome exit 3 exists to prevent. Aborting routes the same
      // event into exit 3, where it only warns.
      //
      // An explicit controller with a timer this CLEARS, not `AbortSignal.timeout()`, and not by
      // preference: that helper leaves a live libuv handle behind, and exiting while it closes
      // aborts the process on Windows. scripts/migration-drift.mjs hit it first and
      // scripts/db-push.mjs carries the same shape against the same API - 30 s is its
      // API_TIMEOUT_MS.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      let res;
      let body;
      try {
        res = await fetch(`https://api.supabase.com/v1/projects/${ref}/advisors/${type}`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok) {
          throw Object.assign(new Error(`advisors/${type} answered ${res.status}: ${(await res.text()).slice(0, 200)}`), { status: res.status });
        }
        body = await res.json();
      } finally {
        clearTimeout(timer);
      }
      // `lints` MUST BE AN ARRAY, and `?? []` used to let a reshaped 200 through as "no
      // findings". That was already this gate's silent-green path
      // (docs/metrics/2026-09-08-gates-that-measure-nothing.md); it became load-bearing the day
      // post-land started reading exit 0 as "this landing was checked". A body without the key
      // means the endpoint changed shape, which is the one thing that must never read as clean.
      if (!Array.isArray(body.lints)) {
        throw new Error(`advisors/${type} answered 200 with no \`lints\` array - the endpoint's shape changed, so nothing could be compared.`);
      }
      for (const lint of body.lints) out.push({ ...lint, advisorType: type });
    }
  } catch (err) {
    process.exitCode = apiFailureExit(err.status);
    const what = process.exitCode === 2 ? 'the Management API refused the token' : 'could not reach the Management API';
    console.error(`supabase-advisors: ${what}, so nothing was checked.\n  ${err.message}`);
    return null;
  }
  return out;
};

/** A saved payload: either this script's own `--json` output, or raw `{lints:[...]}` objects. */
const readInput = (file) => {
  const parsed = JSON.parse(readFileSync(resolve(root, file), 'utf8'));
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.lints)) return parsed.lints;
  if (Array.isArray(parsed.findings)) return parsed.findings;
  throw new Error(`${file}: expected an array, or an object with a lints/findings array`);
};

const recordBaseline = (seen) => {
  const entries = {};
  for (const key of [...seen.keys()].sort()) entries[key] = seen.get(key);
  writeFileSync(
    BASELINE,
    `${JSON.stringify(
      {
        note:
          'Advisor findings seen and accepted. Regenerate with ' +
          '`node scripts/supabase-advisors.mjs --update-baseline`. Each entry is accepted because ' +
          'of its lint CLASS - the reasons live in ACCEPTED_CLASSES in that script. Re-recording ' +
          'accepts everything currently reported, so read the diff before committing one.',
        recordedAt: new Date().toISOString().slice(0, 10),
        count: Object.keys(entries).length,
        entries,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Recorded ${Object.keys(entries).length} accepted findings to supabase/advisor-baseline.json`);
};

const compareWithBaseline = (seen) => {
  if (!existsSync(BASELINE)) {
    console.error(
      'supabase-advisors: no baseline yet. Record one with:\n' +
        '  node scripts/supabase-advisors.mjs --update-baseline\n' +
        'Read the recorded file before committing it - it accepts everything currently reported.',
    );
    process.exitCode = 2;
    return;
  }
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
  // THE KEY, NOT THE COUNT. An empty baseline is the state this project is trying to reach -
  // fix every standing advisory, re-record, and `entries` is legitimately `{}` - so refusing
  // a zero here would fail the gate for succeeding. What is never honest is `entries` having
  // been renamed away, which would silently compare every live finding against nothing.
  if (!baseline || typeof baseline.entries !== 'object' || baseline.entries === null) {
    throw new Error(`${BASELINE} has no \`entries\` object - the baseline's shape changed, and every live finding would read as new against nothing.`);
  }
  const accepted = new Set(Object.keys(baseline.entries));
  measured.optional(
    accepted.size,
    'accepted baseline findings',
    'zero is honest once every standing advisory has been fixed and the baseline re-recorded; the shape check above is what makes a zero here mean "clean" rather than "renamed away".',
  );
  const verdict = judge(seen, accepted);
  const { failing, warnings, cleared } = verdict;

  if (asJson) {
    const expand = (keys) => keys.map((k) => ({ key: k, ...seen.get(k) }));
    console.log(JSON.stringify({ total: seen.size, added: expand(failing), warnings: expand(warnings), cleared }, null, 2));
  } else {
    console.log(`${seen.size} advisor findings; ${accepted.size} accepted in the baseline.`);
    if (failing.length) {
      console.log('\nNEW since the baseline:');
      for (const key of failing) {
        const f = seen.get(key);
        console.log(`  - [${f.level}] ${f.name}`);
        console.log(`      ${f.detail}`);
        const why = ACCEPTED_CLASSES[f.name];
        // A new member of an accepted class is still new. Say what the class is accepted
        // FOR, so the reader can judge whether this occurrence is the same thing or a real
        // mistake wearing a familiar name.
        if (why) console.log(`      (this class is accepted because: ${why})`);
      }
    }
    // Printed, never failing: see WARN_ONLY_CLASSES for why this class carries no signal here.
    if (warnings.length) {
      console.log(`\nWarning, not failing (${warnings.length}): new since the baseline, in a class that never fails this check:`);
      for (const key of warnings) console.log(`  - [${seen.get(key).level}] ${seen.get(key).name}: ${seen.get(key).detail}`);
    }
    // A cleared finding is good news and must never fail the run - but it should be
    // re-recorded, or the baseline slowly becomes a list of things that no longer exist and
    // stops meaning "accepted".
    if (cleared.length) {
      console.log(`\nGone since the baseline (${cleared.length}) - re-record when convenient:`);
      for (const key of cleared) console.log(`  - ${key}`);
    }
    if (!verdict.added.length && !cleared.length) console.log('No change against the baseline.');
  }

  // EVERY ACCEPTED FINDING CLEARING AT ONCE IS NOT GOOD NEWS. A hundred-odd standing
  // advisories are not fixed by one landing, so the plausible causes are a payload this
  // script could not read properly and a baseline that no longer describes this project -
  // and a cleared finding never fails, by design, so without this the run exits 0 having
  // compared nothing. The report above still prints, because the list of what "cleared" is
  // what tells the reader which of the two it is.
  //
  // Exit 3, not 1: nobody should be sent hunting for a new finding that does not exist, and
  // post-land should not red a landing for something upstream most likely did.
  if (verdict.comparedAgainstNothing) {
    console.error(
      `\nsupabase-advisors: all ${accepted.size} accepted findings are absent from a report of ` +
        `${seen.size} - that is a comparison against the wrong data, not a clean project. ` +
        'Check the project ref and the payload before re-recording anything.',
    );
  }
  process.exitCode = verdict.exitCode;
};

// EXIT 2 FOR ANY UNEXPECTED ERROR, never the uncaught throw's 1: a mangled baseline, an
// unconfigured project ref or a bug in this file would otherwise send somebody hunting for a new
// advisor finding that does not exist. The exit-code table in the header says what each means.
const main = async () => {
  try {
    const lints = inputArg ? readInput(inputArg) : await fetchAdvisors();
    // null: fetchAdvisors already explained itself and set the exit code.
    if (lints === null) return;
    // `cache_key` is the advisors' own stable identity for a finding - it survives rewording of
    // the human-facing detail, which a hash of the message would not.
    const seen = new Map();
    for (const l of lints) seen.set(canonicalKey(l.cache_key), { name: l.name, level: l.level, detail: l.detail });
    measured.optional(
      seen.size,
      'advisor findings',
      'A project the advisors have nothing to say about reports zero, and that is the answer this ' +
        'check hopes for rather than a sign it stopped looking. The baseline count below is the ' +
        'report that would notice a comparison against nothing.',
    );
    if (updating) recordBaseline(seen);
    else compareWithBaseline(seen);
  } catch (err) {
    console.error(`supabase-advisors: ${err.message}`);
    process.exitCode = 2;
  }
};

// Only run when invoked directly - the test imports `judge` from this same file.
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await main();
}

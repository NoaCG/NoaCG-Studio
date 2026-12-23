// THE JOIN PAGE'S AUDIENCE CLIENT: the viewer's half of the Supabase provider, with the vote.
//
// Only the join page (src/join/main.ts) imports this. The production page builds the shared
// client in audienceData.ts for its operator calls and its preview of the join page, and that
// client has no vote. Keeping the vote here means the live pages carry no `audience_vote` call,
// so the live surface (scripts/live-surface.mjs) leaves it out on its own: if a live page ever
// imported this module, its vote would join the surface and a migration on it would wait for a
// quiet window.

import { REFUSED, createSupabaseAudience, joinWrite } from './audienceData';
import { cleanNickname, NICKNAME_REFUSED, UPVOTE_CLOSED, type JoinAudience, type SubmitResult } from './audienceTypes';

export function createJoinAudience(joinSlug: string): JoinAudience {
  // Named methods on a named object (audienceData.ts), so taking them off it keeps their provider.
  const { joinView, submit } = createSupabaseAudience({ joinSlug });
  return {
    joinView,
    submit,
    // No change signal after a vote: the join page does not subscribe, it re-reads after a send.
    async vote(deviceToken, roundId, option, revision): Promise<SubmitResult> {
      const result = await joinWrite('audience_vote', {
        p_join_slug: joinSlug,
        p_device: deviceToken,
        p_round: roundId,
        p_option: option,
        p_revision: revision,
      });
      // Every refusal that says what it is passes through; the rest read as a vote.
      return result.error === REFUSED ? { ok: false, error: 'That vote could not be counted.' } : result;
    },
    async nickname(deviceToken, name): Promise<SubmitResult> {
      const clean = cleanNickname(name);
      if (!clean) return { ok: false, error: NICKNAME_REFUSED };
      return joinWrite('audience_nickname', { p_join_slug: joinSlug, p_device: deviceToken, p_nickname: clean });
    },
    async upvote(deviceToken, questionId): Promise<SubmitResult> {
      const result = await joinWrite('audience_upvote', { p_join_slug: joinSlug, p_device: deviceToken, p_question: questionId });
      return result.closed ? { ok: false, error: UPVOTE_CLOSED, closed: true } : result;
    },
  };
}

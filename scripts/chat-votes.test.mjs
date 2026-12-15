// guards: src/audience/chatVotes.ts
// guards: src/audience/chatIntake.ts
//
// CHAT VOTES (docs/work-specs/interaction/spec.md, "Chat votes"; AC-10; Rules C1 to C10 in the
// phase notes), on recorded-shape YouTube pages and Twitch frames (scripts/fixtures/youtube/
// chat-vote-pages.json, scripts/fixtures/twitch/chat-votes.json) through the real readers, the real
// intake and the local provider, the room an unpublished production runs on. The configured suite
// proves the same rules against the database (`audience_operator_votes`, migration 0113).
//
// The clock is the fixtures' own: Date is mocked to the moment each question goes live, so the
// window is judged on the platform times exactly as recorded.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { mock } from 'node:test';
import './lib/tsResolve.mjs';

const { CHAT_ADD_RETRY_MS, CHAT_READ_LIMIT_MS, CHAT_SEND_LIMIT_MS, createChatIntake } = await import('../src/audience/chatIntake.ts');
const { CHAT_VOTE_ALLOWANCE_MS, voteOption, inVoteWindow, latestPerVoter } = await import('../src/audience/chatVotes.ts');
const { createLocalAudience } = await import('../src/audience/localAudience.ts');
const { openRoundOf } = await import('../src/audience/audienceTypes.ts');
const { makeQuestion, toLive } = await import('../src/model/questions.ts');

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const yt = read('./fixtures/youtube/chat-vote-pages.json');
const tw = read('./fixtures/twitch/chat-votes.json');

const VOTE = { id: 'q-vote', type: 'choice', text: 'Who wins tonight?', options: ['Home', 'Away', 'Draw'] };
const NEXT = { id: 'q-next', type: 'choice', text: 'Extra time?', options: ['Yes', 'No'] };

const drain = async () => {
  for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r));
};

/** The room, with browser storage stood in; the intake wired to it as the production page wires it. */
function room(t) {
  const map = new Map();
  globalThis.localStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
  t.after(() => delete globalThis.localStorage);
  const backend = createLocalAudience({ productionName: 'Show' });
  const wire = (intake) => {
    intake.setAdd((items) => backend.addCandidates(items));
    intake.setSubmit((token, author, body) => backend.submit(token, author, body, { roundId: 'none', revision: 0 }));
    intake.setVotes({ live: async () => openRoundOf(await backend.rounds()), send: (id, votes) => backend.chatVotes(id, votes) });
    return intake;
  };
  const inbox = async () => (await backend.list()).map((s) => s.body);
  const chat = async (round) => (await backend.tally(round.id)).chat;
  return { backend, wire, inbox, chat };
}

const clock = (t, iso) => {
  mock.timers.enable({ apis: ['Date'], now: typeof iso === 'number' ? iso : Date.parse(iso) });
  t.after(() => mock.timers.reset());
};
const at = (iso, seconds) => (typeof iso === 'number' ? iso : Date.parse(iso)) + seconds * 1000;

/** The YouTube reader's doors: recorded answers in order, timers fired by hand. */
function youtubeIo() {
  const queue = [];
  const timers = [];
  let lookedUp = false;
  const io = {
    fetch: async (url) => {
      let body;
      if (!lookedUp && String(url).includes('/videos?')) {
        lookedUp = true;
        body = read('./fixtures/youtube/video-live.json');
      } else body = queue.shift() ?? read('./fixtures/youtube/chat-empty-page.json');
      return { ok: true, status: 200, json: async () => body };
    },
    setTimer: (run, ms) => {
      const timer = { run, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => {
      if (timer) timer.cleared = true;
    },
  };
  const fire = async () => {
    const timer = timers.filter((x) => !x.cleared).at(-1);
    timer.cleared = true;
    timer.run();
    await drain();
  };
  return { io, queue, fire };
}

/** A stand-in for the browser's WebSocket (as scripts/twitch-chat.test.mjs has it). */
class FakeSocket {
  static made = [];
  constructor(url) {
    this.url = url;
    this.sent = [];
    FakeSocket.made.push(this);
  }
  send(line) {
    this.sent.push(line);
  }
  close() {
    this.onclose?.();
  }
  deliver(...frames) {
    for (const data of frames) this.onmessage({ data });
  }
}

function twitchSocket(t) {
  const before = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  t.after(() => {
    globalThis.WebSocket = before;
  });
  const open = () => {
    const ws = FakeSocket.made.at(-1);
    ws.onopen();
    ws.deliver(tw.join);
    return ws;
  };
  return { open };
}

test('a vote is only a number or a letter naming an option (C1)', () => {
  assert.equal(voteOption('2', 3), 1);
  assert.equal(voteOption('B', 3), 1);
  assert.equal(voteOption('b', 3), 1);
  assert.equal(voteOption(' 2 ', 3), 1);
  assert.equal(voteOption('1', 3), 0);
  assert.equal(voteOption('c', 3), 2);
  assert.equal(voteOption('D', 3), null, 'a letter past the options is a message');
  assert.equal(voteOption('4', 3), null);
  assert.equal(voteOption('0', 3), null);
  assert.equal(voteOption('12', 8), null);
  assert.equal(voteOption('2!', 3), null);
  assert.equal(voteOption('B wins', 3), null);
  assert.equal(voteOption('h', 8), 7);
  // A rating takes only the number: "4" is a 4, a lone "a" is chat (audience-question-types AC-1).
  assert.equal(voteOption('4', 5, true), 3);
  assert.equal(voteOption(' 5 ', 5, true), 4);
  assert.equal(voteOption('a', 5, true), null);
  assert.equal(voteOption('6', 5, true), null);
});

test('the clock allowance is the coarsest platform time in the recorded fixtures (C6)', () => {
  // YouTube's publishedAt: every recorded time is whole seconds, so a line said in Go live's own
  // second can read up to 999 ms earlier. Twitch's tmi-sent-ts carries milliseconds.
  // The coarsest step a page's times are given in: a page whose every time is a whole second has a
  // one-second step. The two live-chat pages from the recording count (chat-vote-pages.json is
  // invented, so it is no measure); the later page, as recorded, gives whole seconds.
  const pageStep = (name) => {
    const text = readFileSync(new URL(`./fixtures/youtube/${name}`, import.meta.url), 'utf8');
    const ms = [...text.matchAll(/"publishedAt": "[^"]+?(?:\.(\d+))?Z"/g)].map((m) => Number(m[1] ?? 0));
    assert.ok(ms.length > 0);
    return ms.some((n) => n !== 0) ? 1 : 1000;
  };
  const youtubeStep = Math.max(pageStep('chat-first-page.json'), pageStep('chat-later-page.json'));
  const twitch = readFileSync(new URL('./fixtures/twitch/anonymous-read.json', import.meta.url), 'utf8');
  const sent = [...twitch.matchAll(/tmi-sent-ts=(\d+)/g)].map((m) => Number(m[1]));
  assert.ok(sent.length > 0 && sent.some((n) => n % 1000 !== 0), 'Twitch times carry milliseconds');
  assert.equal(youtubeStep, 1000);
  assert.equal(CHAT_VOTE_ALLOWANCE_MS, youtubeStep);
  // The window, at its edges.
  const round = { openedAt: '2026-10-20T21:30:00.400Z', closedAt: '2026-10-20T21:31:00.000Z' };
  assert.equal(inVoteWindow(Date.parse('2026-10-20T21:30:00Z'), round), true, 'the same second as Go live');
  assert.equal(inVoteWindow(Date.parse('2026-10-20T21:29:59Z'), round), false, 'the second before');
  assert.equal(inVoteWindow(Date.parse('2026-10-20T21:31:00Z'), round), true);
  assert.equal(inVoteWindow(Date.parse('2026-10-20T21:31:01Z'), round), false, 'after Stop');
  assert.equal(inVoteWindow(NaN, round), false, 'no platform time, no vote');
});

test('per voter the latest platform time wins, of equal times the last to arrive (C4)', () => {
  const v = (voter, option, s) => ({ voter, option, at: `2026-10-20T21:30:${s}Z` });
  assert.deepEqual(latestPerVoter([v('yt:a', 2, '20'), v('yt:a', 0, '12'), v('yt:b', 1, '05'), v('yt:b', 2, '05')]), [v('yt:a', 2, '20'), v('yt:b', 2, '05')]);
});

test('YouTube: once per author, a repeated id once, the latest by platform time, the earlier page and a paused backlog vote only inside the window, other lines reach the inbox (AC-10)', async (t) => {
  clock(t, yt.goLiveAt);
  const { backend, wire, inbox, chat } = room(t);
  const q = await backend.goLive(VOTE);
  await backend.vote('phone-device-0001', q.id, 0, q.revision);

  const { io, queue, fire } = youtubeIo();
  const intake = wire(createChatIntake({ youtubeIo: io }));
  t.after(() => intake.stopAll());

  // Connecting reads the chat's recent history, marked earlier. The window judges it: `2` and `B`
  // said before Go live vote on nothing, `1` said two seconds after counts; its other lines reach
  // the inbox as before.
  mock.timers.setTime(at(yt.goLiveAt, 4));
  queue.push(yt.pages.first);
  const source = intake.add({ platform: 'youtube', videoId: '4xDzrJKXOOY', apiKey: 'KEY', sourceId: 'y1' });
  await drain();
  assert.deepEqual(await chat(q), [1, 0, 0]);
  assert.deepEqual(await inbox(), ['Hello from the stands']);

  // Votes: `1`, `b`, ` 2 `; the first voter changes to `B`; `D` names no option, so it is a message.
  mock.timers.setTime(at(yt.goLiveAt, 11));
  queue.push(yt.pages.votes);
  await fire();
  assert.deepEqual(await chat(q), [1, 3, 0]);
  assert.deepEqual((await inbox()).slice(1), ['Great show tonight', 'D']);

  // The same message again counts once; one author's later-said `3` beats an earlier `1` that
  // arrives after it.
  mock.timers.setTime(at(yt.goLiveAt, 21));
  queue.push(yt.pages.repeat);
  await fire();
  assert.deepEqual(await chat(q), [1, 3, 1]);

  // Across pages too: a vote said earlier, arriving on a later page, does not replace a newer one.
  mock.timers.setTime(at(yt.goLiveAt, 31));
  queue.push(yt.pages.newer, yt.pages.older);
  await fire();
  await fire();
  assert.deepEqual(await chat(q), [2, 3, 1]);

  // Phone and chat apart, and summed.
  const tally = await backend.tally(q.id);
  assert.deepEqual(tally.phone, [1, 0, 0]);
  assert.deepEqual(tally.chat, [2, 3, 1]);
  assert.deepEqual(tally.counts, [3, 3, 1]);
  assert.equal(tally.total, 7);
  assert.equal(intake.sources()[0].votes, 6, 'the older vote that changed nothing is not counted as one');

  // Paused, the room moves to the next question; on resume, the backlog read after the pause votes
  // on the new question only with what was said after it went live (`1` at 40 s does not, `2` at
  // 70 s does), and its other lines are messages. What is said after the resume counts too.
  intake.setPaused(source.id, true);
  mock.timers.setTime(Date.parse(yt.secondLiveAt));
  await backend.stop(q.id);
  const next = await backend.goLive(NEXT);
  mock.timers.setTime(at(yt.goLiveAt, 76));
  queue.push(yt.pages.backlog, yt.pages.afterResume);
  intake.setPaused(source.id, false);
  await drain();
  assert.deepEqual(await chat(next), [0, 1]);
  assert.ok((await inbox()).includes('Still here'));
  assert.ok(!(await inbox()).includes('1'), 'a vote-shaped line that does not count is not a message either');
  await fire();
  assert.deepEqual(await chat(next), [0, 2]);
  assert.deepEqual(await chat(q), [2, 3, 1], 'the closed question keeps its count');
});

test('Twitch: once per author, in order by platform time, a reconnect replay votes on nothing new, other lines reach the inbox (AC-10, C10)', async (t) => {
  clock(t, tw.goLiveAt);
  const { backend, wire, inbox, chat } = room(t);
  const q = await backend.goLive(VOTE);
  const socket = twitchSocket(t);
  const intake = wire(createChatIntake());
  t.after(() => intake.stopAll());
  intake.add({ platform: 'twitch', channel: 'rehearsal_room' });
  const ws = socket.open();

  mock.timers.setTime(at(tw.goLiveAt, 13));
  ws.deliver(...tw.votes.map((f) => f.data));
  await drain();
  // 600001 `1` then `B`; 600002 `b` (delivered twice); 600003 ` 2 `; 600005 said `1` at 9.7 s and
  // `3` at 12.5 s, the later-said one arriving first.
  assert.deepEqual(await chat(q), [0, 3, 1]);
  // With a vote live, a Twitch line that is not a vote reaches the inbox (no Open question to answer).
  const rows = await backend.list();
  assert.deepEqual(rows.map((r) => [r.body, r.source]), [['Who scores first?', 'Twitch chat']]);

  // The room moves on; the socket drops and a reconnect replays what was said before.
  mock.timers.setTime(tw.secondLiveAt);
  await backend.stop(q.id);
  const next = await backend.goLive(NEXT);
  mock.timers.setTime(at(tw.goLiveAt, 66));
  ws.close();
  await new Promise((r) => setTimeout(r, 1_100)); // the reader's first reconnect step
  const again = socket.open();
  again.deliver(...tw.votes.map((f) => f.data), ...tw.second.map((f) => f.data));
  await drain();
  assert.deepEqual(await chat(next), [1, 0], 'only the line said after the new question went live');
  assert.deepEqual(await chat(q), [0, 3, 1]);

  // A reloaded page has forgotten which ids it saw: the window alone keeps the replay off the new
  // question. (`3` names no option of a two-option question, so it is a message.)
  const fresh = wire(createChatIntake());
  t.after(() => fresh.stopAll());
  fresh.add({ platform: 'twitch', channel: 'rehearsal_room' });
  socket.open().deliver(...tw.votes.map((f) => f.data));
  await drain();
  assert.deepEqual(await chat(next), [1, 0]);
  assert.equal(fresh.sources()[0].votes, 0, 'the page sends none of them: the window is judged before the server');
  assert.ok(!(await inbox()).includes('1'), 'a replayed vote is not a message either');
});

test('a burst of 500 chat votes is not limited by the message throttle, which still holds for messages (AC-10, C8)', async (t) => {
  clock(t, tw.goLiveAt);
  const { backend, wire, inbox, chat } = room(t);
  const q = await backend.goLive(VOTE);
  const socket = twitchSocket(t);
  const intake = wire(createChatIntake());
  t.after(() => intake.stopAll());
  intake.add({ platform: 'twitch', channel: 'rehearsal_room' });
  const ws = socket.open();
  mock.timers.setTime(at(tw.goLiveAt, 10));

  const template = tw.votes[0].data;
  const line = (n, text) =>
    template
      .replace(/user-id=\d+/, `user-id=${700000 + n}`)
      .replace(/id=b2000000-0000-4000-8000-\d+/, `id=c3000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
      .replace(/tmi-sent-ts=(\d+)/, (_, ms) => `tmi-sent-ts=${Number(ms) + n}`)
      .replace(/:1\r\n$/, `:${text}\r\n`);
  const burst = Array.from({ length: 500 }, (_, n) => line(n, n % 3 === 0 ? 'A' : n % 3 === 1 ? '2' : 'c'));
  const chatter = Array.from({ length: 20 }, (_, n) => line(1000 + n, `Message ${n}`));
  ws.deliver(burst.join('') + chatter.join(''));
  await drain();
  await drain();
  const tally = await backend.tally(q.id);
  assert.deepEqual(tally.chat, [167, 167, 166]);
  assert.equal(tally.total, 500);
  assert.equal((await inbox()).length, 10, 'messages keep the 10-in-10-seconds intake throttle');
  assert.deepEqual(await chat(q), [167, 167, 166]);
});

test('votes the server refuses as closed are tried once on the question live now, inside its window (C5)', async (t) => {
  clock(t, tw.goLiveAt);
  const live = { first: { id: 'r1', kind: 'poll', options: ['A', 'B'], openedAt: new Date(tw.goLiveAt).toISOString(), closedAt: null } };
  live.now = live.first;
  const sent = [];
  const intake = createChatIntake();
  intake.setVotes({
    live: async () => live.now,
    send: async (roundId, votes) => {
      sent.push([roundId, votes.map((v) => v.voter)]);
      if (roundId === 'r1') {
        // Another operator's Go live closed r1 between the reading and the send.
        live.now = { id: 'r2', kind: 'poll', options: ['A', 'B'], openedAt: new Date(at(tw.goLiveAt, 5)).toISOString(), closedAt: null };
        return { counted: 0, closed: true };
      }
      return { counted: votes.length };
    },
  });
  const test1 = intake.addTest('T');
  mock.timers.setTime(at(tw.goLiveAt, 8));
  test1.push('Early', '1', 'm1', { at: at(tw.goLiveAt, 3), voter: 'tw:1' });
  test1.push('Late', '2', 'm2', { at: at(tw.goLiveAt, 7), voter: 'tw:2' });
  await drain();
  assert.deepEqual(sent, [
    ['r1', ['tw:1', 'tw:2']],
    ['r2', ['tw:2']],
  ]);
  const state = intake.sources()[0];
  assert.equal(state.votes, 1);
  assert.equal(state.dropped, 1, 'the vote said before the new question went live is not moved to it');
});

test('a failed reading of what is live is tried again, never taken as nothing live (C1, C11)', async (t) => {
  clock(t, tw.goLiveAt);
  const round = { id: 'r1', kind: 'poll', options: ['A', 'B'], openedAt: new Date(tw.goLiveAt).toISOString(), closedAt: null };
  let reads = 0;
  const sent = [];
  const added = [];
  const intake = createChatIntake();
  intake.setAdd(async (items) => (added.push(...items), items));
  intake.setVotes({
    live: async () => {
      reads += 1;
      if (reads === 1) throw new Error('offline for a moment');
      return round;
    },
    send: async (roundId, votes) => (sent.push([roundId, votes.length]), { counted: votes.length }),
  });
  const source = intake.addTest('T');
  mock.timers.setTime(at(tw.goLiveAt, 2));
  source.push('Viewer', 'b', 'f1', { at: at(tw.goLiveAt, 1), voter: 'tw:1' });
  await new Promise((r) => setTimeout(r, 5_300));
  await drain();
  assert.deepEqual(sent, [['r1', 1]], 'the vote waited for a reading and counted');
  assert.deepEqual(added, [], 'it never became a message');
});

test("this page's Go live is read at once, not after the reading's three seconds (C1)", async (t) => {
  clock(t, tw.goLiveAt);
  const first = { id: 'r1', kind: 'open', options: [], openedAt: new Date(tw.goLiveAt).toISOString(), closedAt: null };
  let live = first;
  const sent = [];
  const intake = createChatIntake();
  intake.setAdd(async (items) => items);
  intake.setSubmit(async () => ({ ok: true, error: null }));
  intake.setVotes({ live: async () => live, send: async (roundId, votes) => (sent.push(roundId), { counted: votes.length }) });
  const source = intake.addTest('T');
  source.push('Viewer', 'Hello', 'g1', { at: at(tw.goLiveAt, 1) });
  await drain();
  // The operator puts a vote live in this page; within the same second a viewer votes.
  mock.timers.setTime(at(tw.goLiveAt, 2));
  live = { id: 'r2', kind: 'poll', options: ['A', 'B'], openedAt: new Date(at(tw.goLiveAt, 2)).toISOString(), closedAt: null };
  intake.liveChanged();
  source.push('Viewer', 'a', 'g2', { at: at(tw.goLiveAt, 2), voter: 'tw:1' });
  await drain();
  assert.deepEqual(sent, ['r2']);
});

test('a reading under way when this page goes live is thrown away and read again (C11)', async (t) => {
  clock(t, tw.goLiveAt);
  const vote = { id: 'r2', kind: 'poll', options: ['A', 'B'], openedAt: new Date(tw.goLiveAt).toISOString(), closedAt: null };
  let release;
  let reads = 0;
  const sent = [];
  const added = [];
  const intake = createChatIntake();
  intake.setAdd(async (items) => (added.push(...items), items));
  intake.setVotes({
    live: () => {
      reads += 1;
      // The first reading is held until after Go live, then answers with what was live before it.
      return reads === 1 ? new Promise((r) => (release = () => r(null))) : Promise.resolve(vote);
    },
    send: async (roundId, votes) => (sent.push(roundId), { counted: votes.length }),
  });
  const source = intake.addTest('T');
  mock.timers.setTime(at(tw.goLiveAt, 1));
  source.push('Viewer', 'B', 'h1', { at: at(tw.goLiveAt, 1), voter: 'tw:1' });
  await drain();
  intake.liveChanged();
  release();
  await drain();
  assert.deepEqual(sent, ['r2'], 'the vote is sorted against the reading made after Go live');
  assert.deepEqual(added, []);
});

test('with no production page open the intake collects nothing, and collects again once it is back (C11)', async (t) => {
  clock(t, tw.goLiveAt);
  const { backend, wire, chat } = room(t);
  const q = await backend.goLive(VOTE);
  const intake = wire(createChatIntake());
  const source = intake.addTest('T');
  mock.timers.setTime(at(tw.goLiveAt, 2));
  intake.setCollecting(false);
  source.push('Away viewer', '1', 'k1', { at: at(tw.goLiveAt, 1), voter: 'tw:1' });
  await drain();
  assert.deepEqual(await chat(q), [0, 0, 0]);
  assert.equal(intake.sources()[0].received, 0, 'not even received');
  intake.setCollecting(true);
  source.push('Back viewer', '2', 'k2', { at: at(tw.goLiveAt, 2), voter: 'tw:2' });
  await drain();
  assert.deepEqual(await chat(q), [0, 1, 0]);
});

test('a retried send never overwrites a newer vote said in the same second (C4)', async (t) => {
  clock(t, yt.goLiveAt);
  const { backend, chat } = room(t);
  const q = await backend.goLive(NEXT);
  let failNext = true;
  const intake = createChatIntake();
  intake.setVotes({
    live: async () => openRoundOf(await backend.rounds()),
    send: async (id, votes) => {
      if (failNext) {
        failNext = false;
        throw new Error('offline for a moment');
      }
      return backend.chatVotes(id, votes);
    },
  });
  const source = intake.addTest('T');
  mock.timers.setTime(at(yt.goLiveAt, 3));
  // YouTube gives whole seconds, so two lines from one viewer can carry the same time.
  source.push('Viewer', 'A', 'r1', { at: at(yt.goLiveAt, 2), voter: 'yt:UCsame' });
  await drain();
  source.push('Viewer', 'B', 'r2', { at: at(yt.goLiveAt, 2), voter: 'yt:UCsame' });
  await drain();
  assert.deepEqual(await chat(q), [0, 1]);
  await new Promise((r) => setTimeout(r, 5_300)); // the failed send's retry
  await drain();
  assert.deepEqual(await chat(q), [0, 1], 'the retried A does not replace B');
  assert.equal(intake.sources()[0].votes, 1);
});

test('with changes off, a chat voter counts once, by the first vote said: in one batch, across batches, and after a line outside the window (0127)', async (t) => {
  clock(t, yt.goLiveAt);
  const { backend, wire, chat } = room(t);
  const q = await backend.goLive({ ...VOTE, allowChange: false });
  const intake = wire(createChatIntake());
  t.after(() => intake.stopAll());
  const source = intake.addTest('T');
  mock.timers.setTime(at(yt.goLiveAt, 5));
  // One batch: A then B from one voter counts A.
  source.push('Viewer', 'A', 'f1', { at: at(yt.goLiveAt, 1), voter: 'yt:UCfirst' });
  source.push('Viewer', 'B', 'f2', { at: at(yt.goLiveAt, 2), voter: 'yt:UCfirst' });
  await drain();
  assert.deepEqual(await chat(q), [1, 0, 0]);
  // A later batch changes nothing.
  source.push('Viewer', 'C', 'f3', { at: at(yt.goLiveAt, 3), voter: 'yt:UCfirst' });
  await drain();
  assert.deepEqual(await chat(q), [1, 0, 0]);
  assert.equal(intake.sources()[0].votes, 1);

  // The provider's own door: a line said before the window does not take the voter's one vote.
  const counted = await backend.chatVotes(q.id, [
    { voter: 'tw:early', option: 0, at: new Date(at(yt.goLiveAt, -10)).toISOString() },
    { voter: 'tw:early', option: 1, at: new Date(at(yt.goLiveAt, 2)).toISOString() },
  ]);
  assert.equal(counted.counted, 1);
  assert.deepEqual(await chat(q), [1, 1, 0]);
});

test('a rating counts a chat number once per voter, and a letter is a message (audience-question-types AC-1)', async (t) => {
  clock(t, yt.goLiveAt);
  const { backend, wire, chat, inbox } = room(t);
  const rating = makeQuestion('rate', 'rating', 'How was it?', [], true, { scale: 5, low: 'Poor', high: 'Great' }).question;
  const q = await backend.goLive(toLive(rating));
  assert.deepEqual(q.options, ['1 · Poor', '2', '3', '4', '5 · Great']);
  const intake = wire(createChatIntake());
  t.after(() => intake.stopAll());
  const source = intake.addTest('T');
  mock.timers.setTime(at(yt.goLiveAt, 5));
  source.push('Viewer', '4', 'r1', { at: at(yt.goLiveAt, 1), voter: 'yt:UCone' });
  source.push('Viewer', '4', 'r2', { at: at(yt.goLiveAt, 2), voter: 'yt:UCone' });
  source.push('Other', ' 2 ', 'r3', { at: at(yt.goLiveAt, 2), voter: 'yt:UCtwo' });
  source.push('Third', 'a', 'r4', { at: at(yt.goLiveAt, 3), voter: 'yt:UCthree' });
  source.push('Fourth', '9', 'r5', { at: at(yt.goLiveAt, 3), voter: 'yt:UCfour' });
  await drain();
  assert.deepEqual(await chat(q), [0, 1, 0, 1, 0]);
  const lines = await inbox();
  assert.ok(lines.includes('a') && lines.includes('9'), 'what is not a rating stays a message');
});

// ── One stalled or failed call never holds what comes after it (issue #2342) ───────────────────
// setTimeout is mocked with the clock here, so a limit or a retry passes only when the test says.

const timedClock = (t, ms) => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: ms });
  t.after(() => mock.timers.reset());
};
const later = async (ms) => {
  mock.timers.tick(ms);
  await drain();
};
const POLL = (openedAt) => ({ id: 'r1', kind: 'poll', options: ['A', 'B'], openedAt: new Date(openedAt).toISOString(), closedAt: null });

test('a vote send that never answers fails after its limit and is retried, and the next vote still goes out', async (t) => {
  timedClock(t, tw.goLiveAt);
  const sent = [];
  let calls = 0;
  const intake = createChatIntake();
  intake.setVotes({
    live: async () => POLL(tw.goLiveAt),
    send: (roundId, votes) => {
      calls += 1;
      if (calls === 1) return new Promise(() => {}); // never answers
      sent.push(votes.map((v) => v.voter));
      return Promise.resolve({ counted: votes.length });
    },
  });
  const source = intake.addTest('T');
  source.push('One', 'a', 's1', { at: at(tw.goLiveAt, 0), voter: 'tw:1' });
  await drain();
  source.push('Two', 'b', 's2', { at: at(tw.goLiveAt, 0), voter: 'tw:2' });
  await drain();
  await later(CHAT_SEND_LIMIT_MS);
  assert.deepEqual(sent, [['tw:2']], 'the next vote went out once the first call ran out of time');
  await later(CHAT_ADD_RETRY_MS);
  assert.deepEqual(sent, [['tw:2'], ['tw:1']], 'the timed-out vote was tried again');
  assert.equal(intake.sources()[0].votes, 2);
});

// Issue #2836: the retry re-sends the identical vote, and the room counts it again. The figure must
// still read one vote: the answer to the call that ran out of time is never counted, only the
// retry's. A room that answered 0 for an identical re-send would show this counted vote as dropped.
test('a vote whose first send reached the room but never answered shows once after its retry', async (t) => {
  timedClock(t, tw.goLiveAt);
  const { backend } = room(t);
  const q = await backend.goLive(VOTE);
  const answers = [];
  const intake = createChatIntake();
  t.after(() => intake.stopAll());
  intake.setVotes({
    live: async () => openRoundOf(await backend.rounds()),
    send: async (roundId, votes) => {
      const outcome = await backend.chatVotes(roundId, votes);
      answers.push(outcome.counted);
      return answers.length === 1 ? new Promise(() => {}) : outcome; // the first answer is lost
    },
  });
  const source = intake.addTest('T');
  source.push('One', 'b', 'r1', { at: at(tw.goLiveAt, 1), voter: 'tw:1' });
  await drain();
  await later(CHAT_SEND_LIMIT_MS);
  await later(CHAT_ADD_RETRY_MS);
  assert.deepEqual(answers, [1, 1], 'the identical vote reached the room twice');
  assert.deepEqual((await backend.tally(q.id)).chat, [0, 1, 0], 'the voter holds one vote');
  const [state] = intake.sources();
  assert.deepEqual([state.votes, state.dropped], [1, 0], 'the source shows one vote and no drop');
});

test('a vote send that throws does not stop the votes after it', async (t) => {
  timedClock(t, tw.goLiveAt);
  const sent = [];
  let calls = 0;
  const intake = createChatIntake();
  intake.setVotes({
    live: async () => POLL(tw.goLiveAt),
    send: (roundId, votes) => {
      calls += 1;
      if (calls === 1) throw new Error('broken before it was sent');
      sent.push(votes.map((v) => v.voter));
      return Promise.resolve({ counted: votes.length });
    },
  });
  const source = intake.addTest('T');
  source.push('One', 'a', 't1', { at: at(tw.goLiveAt, 0), voter: 'tw:1' });
  await drain();
  source.push('Two', 'b', 't2', { at: at(tw.goLiveAt, 0), voter: 'tw:2' });
  await drain();
  assert.deepEqual(sent, [['tw:2']]);
  await later(CHAT_ADD_RETRY_MS);
  assert.deepEqual(sent, [['tw:2'], ['tw:1']]);
  assert.equal(intake.sources()[0].votes, 2);
});

test('a reading of what is live that never answers does not hold later chat lines', async (t) => {
  timedClock(t, tw.goLiveAt);
  let reads = 0;
  const added = [];
  const intake = createChatIntake();
  intake.setAdd(async (items) => (added.push(...items.map((i) => i.body)), items));
  intake.setVotes({
    live: () => (++reads === 1 ? new Promise(() => {}) : Promise.resolve(null)),
    send: async (roundId, votes) => ({ counted: votes.length }),
  });
  const source = intake.addTest('T');
  source.push('Viewer', 'Hello', 'u1');
  await drain();
  source.push('Viewer', 'Still here', 'u2');
  await drain();
  await later(CHAT_READ_LIMIT_MS);
  await later(CHAT_ADD_RETRY_MS);
  assert.deepEqual(added, ['Hello', 'Still here']);
  source.push('Viewer', 'And later', 'u3');
  await drain();
  assert.deepEqual(added, ['Hello', 'Still here', 'And later']);
});

test('votes from two sources in one batch go as one call per source, so a drop lands on its own source', async (t) => {
  timedClock(t, tw.goLiveAt);
  const calls = [];
  const intake = createChatIntake();
  intake.setVotes({
    live: async () => POLL(tw.goLiveAt),
    // The server counts the YouTube vote and not the Twitch one (an older vote it already holds).
    send: async (roundId, votes) => (calls.push(votes.map((v) => v.voter)), { counted: votes.filter((v) => v.voter.startsWith('yt:')).length }),
  });
  const twitch = intake.addTest('Twitch');
  const youtube = intake.addTest('YouTube');
  twitch.push('Tee', 'a', 'm1', { at: at(tw.goLiveAt, 0), voter: 'tw:1' });
  youtube.push('Why', 'b', 'm2', { at: at(tw.goLiveAt, 0), voter: 'yt:UC1' });
  await drain();
  assert.deepEqual(calls, [['tw:1'], ['yt:UC1']]);
  const [tState, yState] = [twitch.source.id, youtube.source.id].map((id) => intake.sources().find((s) => s.id === id));
  assert.deepEqual([tState.votes, tState.dropped], [0, 1], 'Twitch: the vote the server did not count');
  assert.deepEqual([yState.votes, yState.dropped], [1, 0], 'YouTube: its vote counted');
});

test('a change listener that throws neither stops the votes nor counts one twice', async (t) => {
  timedClock(t, tw.goLiveAt);
  t.mock.method(console, 'error', () => {});
  const sent = [];
  const intake = createChatIntake();
  intake.onChange(() => {
    throw new Error('a broken panel');
  });
  intake.setVotes({ live: async () => POLL(tw.goLiveAt), send: async (roundId, votes) => (sent.push(votes.length), { counted: votes.length }) });
  const source = intake.addTest('T');
  source.push('One', 'a', 'v1', { at: at(tw.goLiveAt, 0), voter: 'tw:1' });
  await drain();
  source.push('Two', 'b', 'v2', { at: at(tw.goLiveAt, 0), voter: 'tw:2' });
  await drain();
  await later(CHAT_ADD_RETRY_MS);
  assert.deepEqual(sent, [1, 1], 'each vote sent once, none retried');
  assert.equal(intake.sources()[0].votes, 2);
});

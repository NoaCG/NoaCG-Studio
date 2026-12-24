# Recipe: poll

What an operator needs from a vote or poll result, beyond what the brief says. The look stays yours.

## When to use it

A question put to viewers or a room and what they answered: a live vote, a poll, "who won",
yes or no. Not a quiz with one correct answer (`noacg types quiz-board`), and not a call to send
in questions (`noacg docs recipe question-qr`).

Start from `noacg types live-poll` when people vote while it is on air: it has the question, the
options with their votes, Close voting, Show result and Call the winner. Start from
`noacg types poll` when the brief only wants finished figures shown.

## What the operator does live

- Puts the question up while votes come in, and retypes the votes as they change.
- Closes the vote on the host's word, before any result shows.
- Shows the result, then the winner, on cue. The gap between the two is the show.
- Reopens a vote closed too early.

## Fields

- **Question**: text, a full question, up to two lines.
- **Options**: one line each, `Option | votes`, so an option can be added without new fields. The
  votes are counts and the graphic works out the shares, so nobody does sums. Two to six options;
  a missing count shows no bar, not 0%.
- **Votes from**: one text line saying how many voted or where the vote ran ("3,695 votes",
  "Poll on our stream"), default EMPTY. The line closes up when it is empty.
- VOTE NOW and VOTING CLOSED are hidden word sources, painted by state.

## Buttons

- **Close voting**: VOTING CLOSED takes VOTE NOW's place, in the same spot, so no gap opens above
  the question. It stays through the result and the winner. The figures are still hidden.
- **Reopen voting**: back to open. Pressable from closed only, never after the result.
- **Show result**: bars grow and shares appear together.
- **Call the winner**: lifts the leader, quiets the rest. With a tie at the top, lift every leader.
- A late vote typed after the result moves the bars in place. The next Take starts open again,
  with no figure from the last one showing during In.

## Offer unasked

- **Votes from**, built in (empty, so it cannot air wrong). A result without a source is only a
  claim; say so in one line of the report: "Type how many voted in Votes from."
- **Reopen voting**, built in: it does nothing until pressed.
- Never invent a source or a vote total for the sample. Say in the report that the votes in the
  sample are examples to replace.

## Check in `noacg inspect` before hand-in

- Inputs: Question, Options as lines, Votes from as text with an empty default.
- Buttons: Close voting, Reopen voting, Show result, Call the winner.
- LIVE holds Options and the buttons; the fixed words are not inputs.
- Four pictures (`noacg screenshot --event`): open, closed, result, winner. No figure or bar gives
  the result away in the first two, and the shares add up to 100% within rounding.

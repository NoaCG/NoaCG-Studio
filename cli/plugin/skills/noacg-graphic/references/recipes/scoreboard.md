# Recipe: scoreboard

What an operator needs from a score graphic, beyond what the brief says. The look stays yours.

## When to use it

The score of a match on air: a scorebug, a score strip, a scoreboard, any two-sided sport. Not a
league table or a results list (`noacg types standings`), and not points for three or more
players (`noacg types podium-score`).

Start from `noacg types scoreboard` and `noacg scaffold --type scoreboard`: it already has two
teams, two scores, a goal press per side and Full time. If the sport runs on a clock the brief
wants shown, `noacg types scorebug` has one. Add what is below on top of its machine
(`references/contract.md` §5e, "An action the operator can press in every state").

## What the operator does live

- Presses one button when a side scores. Eyes are on the match, so nothing is typed.
- Takes a point back when the referee does, just as fast.
- Moves to the next period, half or set in the break.
- Calls the match final, and sometimes reopens it when the final whistle was not one.

## Fields

- **Team A**, **Team B**: text, set once per match, short enough for the strip or a 3-letter form.
- **Score A**, **Score B**: `number`, default `0`. Live: a wrong score is corrected here too.
- **Period**: the sport's own word (Period, Half, Quarter, Set) as the label, a `number` default
  `1`, so it steps with - / + and by button. Paint it the way the sport writes it (1ST, Q1, SET 2).
- In a sport won by sets (volleyball, tennis, badminton), also **Sets A** and **Sets B** as
  numbers. The points go back to 0 when a set ends; the sets won stay.
- The word FINAL is a hidden word source, painted when the state is entered.

## Buttons

- **One scoring button per side**, named for the team: `"+1 {f0|Home}"`, or "Goal" where the sport
  says so. Basketball needs +1, +2 and +3 for each side. Each uses `adjust` on the score, never a
  value sent.
- **Take one back per side**: `"-1 {f0|Home}"`, the same way with `-1`.
  Give it `"min": { "f1": 0 }` beside its `adjust`, so a press at 0 leaves 0. Leave `min` out
  where a score can go below 0 (golf, quiz penalties), and paint what is stored: a painted 0
  would hide a stored -1, and the next goal would only bring the score back to 0.
- **Next period**: adds 1 to the period. In a set sport, `"Set {f0|Home}"` per side adds the set won.
- **Final**: shows FINAL, keeps the score. **Reopen** goes back to live.
- Scoring and taking back can be pressed in every state while on air, Final included, from a
  one-state group (§5e): `noacg validate` presses at most 24 arrows, one per state and event.

## Offer unasked

- **Take one back** and **Reopen**, built in: they do nothing until pressed. Say so in one line of
  the report: "A wrong goal comes off with -1, and Final can be reopened."
- **Period**, built in even when the brief names none, unless the sport has none.

## Check in `noacg inspect` before hand-in

- Inputs: two team names, two scores as numbers, the period as a number.
- Buttons: scoring for each side, -1 for each side, Next period, Final, Reopen.
- LIVE holds the scores, the period and every button; the team names sit in PREP.
- Press each scoring button once, then -1, then Final (`noacg screenshot --event`): the digits
  change in place, the score is right after each press, and two-digit scores fit their slots.
- Press -1 at 0, then score twice: the picture reads 2 (without `min` it reads 1).

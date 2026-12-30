# Recipe: timer

What an operator needs from a timer, beyond what the brief says. The look stays yours.

## When to use it

A clock that counts down on air: a break, a speaker's time, a panel, a Q&A, a pre-show countdown.
Not a scoreboard's match clock, not the time of day, and not a clock that counts up
(`references/contract.md` §5e has that one).

Start from `noacg types countdown` and `noacg scaffold --type countdown`: it already has a label,
a length in minutes, Pause, Resume and ±1 min. Add what is below on top of its machine
(`references/contract.md` §5e, "A second state group beside the lifecycle").

## What the operator does live

- Takes the graphic in before the moment, then starts the clock on cue, not at the Take.
- Pauses and resumes it when the show runs long, adds or takes off a minute.
- Resets it for the next speaker or round, without retyping anything.
- Often knows only when it must end ("back at 19:30"), not how many minutes are left. Working
  out minutes and seconds by hand under pressure is the mistake this graphic exists to prevent.

## Fields

- **Label**: set once per item ("BREAK", "Q&A"), a text field with a sample that is right on
  air, or empty.
- **Length (minutes)**: a `number`, the length the brief names (or 5). Live: it is what Reset
  goes back to.
- **Ends at**: a text field for a clock time, `HH:MM` (24-hour), default EMPTY. When it holds a
  time, the clock counts to that time of day on the playout machine's own clock and the length is
  not used; when empty, the length is used. A time already passed reads 0:00, never "23:59:xx".
  Read it at Start and on every tick, so a time typed while it runs takes effect at once.
- Show `m:ss` under an hour and `h:mm:ss` from an hour up. At zero, hold on 0:00 (a flash or the
  accent colour is fine); never go negative or leave the screen by itself unless asked.

## Buttons

- **Start**: starts the count from the full length, or towards Ends at. The Take does not start
  it, unless the brief says the clock runs from the moment it is on air.
- **Pause** and **Resume**: keep the remaining time exactly.
- **Reset**: back to the full length, stopped, ready for the next Start. Pressable in every
  state while on air.
- **+1 min** and **−1 min**: keep the countdown type's; they move the remaining time and
  the Length with it, so the box says what the graphic counts and the next Take counts that
  (with Ends at set they move the target).
- Out stops the count, so nothing ticks off air. A recovery snap into the running state resumes
  from the saved start or target time, it does not restart the length (§5e).

## Offer unasked

- **Ends at**, built in (empty by default, so it cannot air wrong). Say so in one line of the
  report: "It can also count to a clock time: type 19:30 in Ends at."
- **Reset**, built in, even when the brief names one use.

## Check in `noacg inspect` before hand-in

- Inputs: Label, Length (minutes) as a number, Ends at as text with an empty default.
- Buttons: Start, Pause, Resume, Reset, +1 min, −1 min.
- LIVE holds the buttons and Length; Ends at may sit in PREP or LIVE, never hidden.
- A screenshot with Ends at set a few minutes ahead (`noacg screenshot --data`) shows that
  many minutes, and one with it empty shows the length.

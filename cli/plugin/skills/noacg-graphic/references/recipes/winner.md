# Recipe: winner

What an operator needs from a winner graphic, beyond what the brief says. The look stays yours.

## When to use it

One name announced as the winner: a champion, an award, a raffle, a talent show, "and the winner
is". Not a list of places (`noacg types standings`), and not a nominee list that ends in a pick
(`noacg types nominee-reveal`, which keeps its own reveal).

Start from `noacg types winner-card` for a contest or a match, or `noacg types award-reveal` for
an award. Check what a Take shows: add the reveal below if the name is on air at once
(`references/contract.md` §5, `defaultPath`).

## What the operator does live

- Takes the graphic in while the host builds up: what is being won, no name.
- Reveals the name on the host's word, not a moment before. A name shown early cannot be taken
  back, and this graphic exists to prevent that.
- Lets it hold through the applause, then takes it out.
- Runs it again for the next category with the next name typed in.

## Fields

- **Winner**: text, a believable name for the show as the sample. Two lines when it is long.
- **What was won**: text, the award, category or event ("Best Film", "Grand Final").
- **Detail**: one optional text line (a team, a film's maker, a result), default EMPTY.
- **Picture**: an optional `image` (a portrait, a logo), default EMPTY. The layout closes up
  without it; never a grey box or a silhouette.
- "THE WINNER IS" or the like is a hidden word source.

## Buttons

- **Reveal**: shows the name, with the one big move this graphic gets. Next does the same, so an
  operator with only Next can run it.
- **Hide name**: back to the build-up, for a slip or the next category without an Out.
- Nothing before Reveal may hint at the name: not its width, not its picture, not one frame of In.
  The name is hidden again on the next Take.

## Offer unasked

- **The reveal**, built in, unless the brief says the winner is already known when it airs (a
  recap, a strap under the winner's interview). A strap shows its name on the Take.
- **Picture** and **Detail**, built in and empty, so they cannot air wrong. Say so in one line of
  the report: "Take shows the category; press Reveal for the name. A picture is optional."

## Check in `noacg inspect` before hand-in

- Inputs: Winner, What was won, Detail and Picture with empty defaults.
- Buttons: Reveal, Hide name.
- LIVE holds the buttons and Winner; the picture may sit in PREP.
- Three pictures: after Take (no name anywhere), after Reveal, and after Hide name. Then a second
  Take, which starts without the name again.

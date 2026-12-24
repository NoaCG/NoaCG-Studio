# Recipe: question-qr

What an operator needs from a "scan to ask" graphic, beyond what the brief says. The look stays
yours.

## When to use it

A code viewers scan to send a question, join a Q&A or give feedback. Not a vote
(`noacg docs recipe poll`). For a plain QR card (a donation, a website) the fields and the
scanning rules below still hold; leave out the closed state.

Start from `noacg types join-card` and `noacg scaffold --type join-card`: it draws the code from
the link the operator types and writes the link beside it, so the two can never disagree. Use
`noacg types qr-card` instead only when the user hands you a finished code as a picture.

## What the operator does live

- Puts the card up large while the host explains it.
- Makes it small in a corner while the talk goes on, so people can still scan.
- Says when questions are closed, and takes it out.

## Fields

- **Headline**: text, what to do ("Ask the panel").
- **Join link**: text, one field for both the code and the written address, short enough to type.
  Not everyone can scan their own screen. Use the user's real link; without one, keep the
  sample and say in the report's first line that the link must be set before air.
- **Detail**: one optional text line, default EMPTY.
- With `qr-card`: the picture is the user's own code. Never draw a pattern that only looks like
  one: it scans to nothing.
- QUESTIONS CLOSED is a hidden word source.

## Buttons

- **Small** and **Large**: the card moves to a corner with the code and the link, and back.
- **Close questions**: the headline gives way to the closed word and the code goes, so nobody
  scans a dead link. The card closes up around the word: no empty box where the code was.
  **Open questions** brings both back.
- The next Take starts large and open.

## Offer unasked

- **Small**, built in: the card starts large, so it does nothing until pressed. Say so in one line
  of the report: "Press Small to keep the code in the corner while they talk."
- **Close questions**, built in the same way.

## Check in `noacg inspect` before hand-in

- Inputs: Headline, Join link, Detail (empty default).
- Buttons: Small, Large, Close questions, Open questions.
- LIVE holds the buttons; the inputs may sit in PREP.
- The code is dark on a light tile, square, with a clear margin of four of its own dots on every
  side. It fills at least 200 px of a 1080-line frame when small and 320 px when large. No
  animation runs over it while it holds.

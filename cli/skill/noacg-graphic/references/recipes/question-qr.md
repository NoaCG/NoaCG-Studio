# Recipe: question-qr

What an operator needs from a "scan to ask" graphic, beyond what the brief says. The look stays
yours.

## When to use it

A code viewers scan to send a question, join a Q&A or give feedback. Not a vote
(`noacg docs recipe poll`). For a plain QR card (a donation, a website) the fields and the
scanning rules below still hold; leave out the closed state.

Start from `noacg types qr-card` and `noacg scaffold --type qr-card`: it has a headline, the
address in writing, a detail line and the code. The code is the user's own image.

## What the operator does live

- Puts the card up large while the host explains it.
- Makes it small in a corner while the talk goes on, so people can still scan.
- Says when questions are closed, and takes it out.

## Fields

- **Headline**: text, what to do ("Ask the panel").
- **Address**: text, the same place as the code, written out short enough to type. Not everyone
  can scan their own screen.
- **Detail**: one optional text line, default EMPTY.
- **QR image**: an `image`. Never draw a pattern that looks like a code: it scans to nothing. If
  the user gave the real address, make the code from it with a real QR tool and scan it back to
  check. If not, leave it empty with a plain "QR" tile only in your own test pictures, and
  hand in as the skill's "Ready is binding" says.
- QUESTIONS CLOSED is a hidden word source.

## Buttons

- **Small** and **Large**: the card moves to a corner with the code and the address, and back.
- **Close questions**: the headline gives way to the closed word and the code goes, so nobody
  scans a dead link. **Open questions** brings them back.
- The next Take starts large and open.

## Offer unasked

- **Small**, built in: the card starts large, so it does nothing until pressed. Say so in one line
  of the report: "Press Small to keep the code in the corner while they talk."
- **Close questions**, built in the same way.

## Check in `noacg inspect` before hand-in

- Inputs: Headline, Address, Detail (empty default), QR image.
- Buttons: Small, Large, Close questions, Open questions.
- LIVE holds the buttons; the inputs may sit in PREP.
- The code is dark on a light tile, square, with a clear margin of four of its own dots on every
  side. It fills at least 200 px of a 1080-line frame when small and 320 px when large. No
  animation runs over it while it holds.

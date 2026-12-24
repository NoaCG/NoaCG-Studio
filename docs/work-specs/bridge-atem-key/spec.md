# ATEM: is the graphics key on, and one button for it

Issue: [#3152](https://github.com/NoaCG/NoaCG-Studio/issues/3152). Serves `docs/GOALS.md` outcome 5
(one production workflow for every playout environment).

## Problem

A Blackmagic ATEM cannot open a web page. A computer shows the NoaCG output and feeds it into the
mixer, and one of the mixer's downstream keys (DSK) lays it over the picture. While that key is off,
NoaCG says ON AIR and viewers see nothing.

## Owner requirements

- A warning when NoaCG's layer is off in the mixer, and one button to switch it. Nothing more
  (approved 2026-12-24). This lifts the 2026-10-02 decision against switcher control
  (`docs/RUNDOWN_AUTOMATION_PLAN.md`, item 11) only that far.
- What needs a real mixer stays off for users until it has been tried on one.

Everything below is **derived** from those.

## Decisions

- **D1. One command.** The Bridge can switch a downstream key on or off, and has no way to send
  anything else: no cut, preview, transition, fade to black, macro, input, key setting or TIE.
- **D2. A Take never touches the key.** NoaCG graphics animate in and out by themselves, so the key can
  stay on all show. The key action is its own type, apart from the rundown's actions, so no cue can
  carry it.
- **D3. The state wanted, never "the other one".** A press names on or off. When the key is already
  there, nothing is sent.
- **D4. Only what was set up.** The setup keeps the mixer's model, the key and its two inputs. When any
  of them differs at a press, nothing is sent, and the operator chooses the key again.
- **D5. Never by itself, never twice.** Nothing switches the key but a press: not a page opening, a
  reconnect, or somebody else switching it at the mixer. A press without a confirmation is said to be
  uncertain, for as long as the mixer does not show the key there, and is not sent again. The second click
  of a double-click is not a press.
- **D6. A cut.** The key's own fade needs a second command and says less about how it ended. It can come
  later if a real show asks for it.
- **D7. Off for users.** `noacg bridge` carries the ATEM only when started with `--atem`. The page shows
  nothing about an ATEM until such a Bridge has been set up with one. The flag goes when AC-7 passes.
- **D8. Reading is not permission.** TIE and a fade to black are said beside the
  button, under the panel's own status line, which says when no output is reporting. None blocks it.

## The Bridge

Target `{ adapter: 'atem', host }`, always port 9910. `/status` answers the model, the protocol, whether
the programme is faded to black, and each downstream key: on air, in transition, TIE, fill input and
key input. `/act` takes `{ verb: 'key', slot: { adapter: 'atem', keyer }, on, expected: { model, fill,
key } }` and answers only once the mixer itself reports the key there.

One connection per mixer, opened by the first request and closed after 30 seconds without one, because
a mixer takes only a few controllers. Only loopback, private, link-local and VPN addresses. The mixer
has no password: anyone on its network can already control it.

A protocol outside 2.22 to 2.32 is read and never switched.

The connection code is one file of `atem-connection` 3.11.1 (MIT), carried with its licence. The whole
package needs a native font library and worker files, which the Bridge does not use and cannot pack into
its exe.

## The page

**Settings > Playout** gets an **ATEM** section after OBS, for a Bridge that lists the `atem` adapter:
the mixer's **Address** and **Connect**, then **Graphics key**, each key named with its input ("DSK 1 ·
NoaCG fill"). None is chosen by itself. **Remove** forgets the mixer and sends nothing.

Once a key is chosen, the production page reads it every three seconds:

- Beside the playout status: **Key off** when the key is off, **Black** when the programme is faded to
  black, **Key?** when it could not be read. Nothing is shown while the key is on.
- In the Playout panel: a row with the key's state and **Put on air** or **Take off**.

A reading that was on its way when a press went is dropped.

## Acceptance criteria

### AC-1: the Bridge reads the mixer
Model, protocol, keys, inputs, TIE, transition and fade to black are read, and later changes at the mixer
too, with no command sent. An incomplete or missing answer is never shown as a state. Node test on a fake
mixer.

### AC-2: a press switches one key
On and off reach the key that was set up, once, and a press is called done only when the mixer reports it. A key already
there gets nothing. Node test on a fake mixer.

### AC-3: refusals send nothing
Another model, other inputs, a missing key, a key in transition, an unknown protocol, a press that waited
more than four seconds, and an address outside the studio network. Node test on a fake mixer.

### AC-4: a lost answer is uncertain and is never repeated
Also after the mixer is back. No command but the key switch can leave the Bridge. Node test on a fake
mixer.

### AC-5: the page warns and switches
The badge, the row, the button, the dropped stale reading, and the uncertain press. Node test for the rules,
and a browser journey with a fake Bridge.

### AC-6: off for users
A Bridge without the flag does not list the adapter, and the page then shows nothing about an ATEM.
Node test and browser journey.

### AC-7: a real mixer
Owner check, off air, on the model the studio uses, with `noacg bridge --atem`:

1. The model, the keys and the input names read as on the mixer.
2. **Put on air** and **Take off** switch the chosen key and nothing else.
3. A switch at the mixer or in ATEM Software Control shows on the page within a few seconds, and the page
   does not switch it back.
4. TIE, a key fade under way and fade to black each show on the page.
5. Another input on the key: the press is refused and nothing changes.
6. The network cable out: the page says the mixer does not answer. Back in: it reads again and nothing
   switches.
7. Cable out during a press: the page says to look at the mixer, and nothing happens when it is back.
8. ATEM Software Control and any Stream Deck keep working beside the Bridge.
9. An hour connected, with no effect on the mixer.
10. NoaCG's own graphics key cleanly over the picture (fill, key and Pre Multiplied Key).

## Risks

- The byte layouts come from `atem-connection`, not from a mixer. AC-7 is the only proof.
- An ATEM's software update can change its protocol. D7 and the version range keep an unknown one
  read-only.

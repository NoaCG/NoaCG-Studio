# The competition pack

Esports, competition, result and reveal graphics: **44 designs across 4 categories and 13
graphic types**, all built on the existing contracts — the state machine
(`STATE_MACHINE_SCHEMA.md`), the graphic-type registry (`GRAPHIC_TYPES.md`), the Timeline v2
data block (`STATE_MACHINE_SCHEMA.md`) and measured motion (`DYNAMIC_MOTION_SCOPE.md`).

Code: `src/templates/competition/` (assembler, presets, motion, the four categories),
`src/templates/types/{esports,matchups,competitionBoards,reveals}.ts` (the type declarations).
Behaviour is pinned by `e2e/competition-pack.spec.ts`; conformance by `e2e/graphic-types.spec.ts`.

---

## 1. What the pack is for

Two programme-specific designs reuse existing types rather than duplicating their machines:
`mr04` Map Veto uses the map-round cursor for an esports pick-and-ban sequence, and `rs04`
Initiative Order uses the roster spotlight for a tabletop turn order. Their picks, bans,
characters, statuses, and current row remain operator data.

| Ask | Type | Designs |
|---|---|---|
| Esports scoreboards | `esports-score` | es01 Series Scorebug · es02 House Series · es03 Glass Series · es04 Clean Series |
| Map / round / game indicators | `map-round` | mr01 Map Ladder · mr02 House Maps · mr03 Round Strip · mr04 Map Veto |
| Versus / match-ups (with a winner pick) | `matchup` | mu01 Match-up Slam · mu02 House Match-up · mu03 Glass Match-up · mu04 Clean Match-up |
| Head-to-head comparisons | `head-to-head` | h201 Head to Head · h202 House Compare · h203 Clean Compare |
| Player / team cards | `player-card` | pc01 Player Card · pc02 House Player · pc03 Glass Player |
| Rosters and line-ups | `roster` | rs01 Starting Line-up · rs02 House Roster · rs03 Clean Line-up · rs04 Initiative Order |
| Standings, leaderboards, result tables | `standings` | st01 League Table · st02 House Standings · st03 Glass Leaderboard · st04 Clean Results |
| Live timing towers | `timing-tower` | tt01 Timing Tower · tt02 House Timing · tt03 Glass Splits · tt04 Clean Timing |
| Brackets | `bracket` | br01 Playoff Bracket · br02 House Bracket |
| Nominee / finalist reveals | `nominee-reveal` | nm01 House Nominees · nm02 Glass Nominees · nm03 Clean Nominees |
| Correct / incorrect reveals | `verdict-card` | vd01 Call Verdict · vd02 House Verdict · vd03 Clean Verdict |
| Final result and winner | `winner-card` | wn01 Champion Card · wn02 House Champion · wn03 Glass Champion |
| Award and launch reveals | `award-reveal` | aw01 House Award · aw02 Glass Award · aw03 Launch Reveal |

Four wizard categories group them: **Esports scoreboards** (`esports-score`, 8),
**Match-ups & competitors** (`matchup`, 10), **Results & standings** (`results-board`, 14),
**Reveals** (`reveal`, 12). Every type ships across the style families — sport, noacg house,
glass, minimal — so the pack is premium and analytical, not only neon.

---

## 2. The one rule the whole pack is built on

> **The moment is a state. What the moment is about is data.**

Every branch in the pack is ONE state plus a field:

- one `selected` state + a `winner` field (A/B) — not a state per side;
- one `judged` state + a `verdict` field (correct/incorrect) — not a state per ruling;
- one `spotlight` / `highlighted` state + the row it names — not a state per row;
- one reveal step + a `winner` index — not a state per nominee.

Adding an eleventh team, a fifth nominee or a third ruling adds **no states**. The value rides
in as the event's **payload**, so the change is atomic: the graphic never animates to a value
that has not landed yet (`STATE_MACHINE_SCHEMA.md` §3).

Three corollaries the runtimes are written around:

1. **`update()` never transitions.** Typing "B" into a match-up's winner field changes what the
   card *would* show if the operator selected; it does not select. Only a machine state calls
   `applyWinner`. The match-up runtime deliberately has no `compRepaint` for this reason.
2. **Reset is two operations.** `play()` calls the design's `compClearMarks()` (the VISUAL half
   — a replay never inherits the last match's FINAL flag, and the inline styles a reveal tween
   left are cleared with it); the DATA half stays `update()`'s. `noacgSnap(null)` resets every
   group's pointer and leaves the fields alone.
3. **A snap is painted from the state it lands on.** When a snap (« Back, ⟲ Reset, a
   recovery) moves any group, the pack clears the marks (classes, which a snap's reset of
   inline styles never touches) as play() does and runs the calls of the states on the route
   the snap replays (`noacgCanonicalPath`) with their motion killed; the snap then fires the
   target call of each group not left at its initial state. So « Back from a celebration
   lands on the result with no celebration left on it (#2181, #2201). A snap that moves no
   group (a host settling the state it is already in) adds nothing to those target calls, so
   a look only the route really taken painted stays: a bracket crowned after its final round
   keeps that round's cursor, while a recovery into `crowned` shows the replayed route's look,
   without one. A snap to the first step or off always clears, so ⟲ Reset in place still
   removes a mark a late call left.

---

## 3. The state flows

Notation: `state --event-->` state. Parallel groups are listed separately; `⟳` is a
self-transition (re-entering repaints from the payload).

### Esports scorebug (`esports-score`) — pre-match → active → final

```
phase group:   pre --goLive--> live --final--> final --nextMap--> live
pause group:   running --pause--> paused --resume--> running
main group:    (no authored transitions — a scorebug comes on and stays)
```

Two small graphs instead of one big one: a technical pause can happen in any phase, so 3 + 2
states, never 6. Scores, team names and the stage line are data — the score pop is a repaint,
not a transition. Runtime calls: `markLive` · `markFinal` · `markPaused` · `markRunning`
(`markPreMatch` is the pre-match pose, restored by `compClearMarks`).

Controls: **Go live · Map final · Next map** (Match) · **Technical pause · Resume** (Break).

### Map / round indicator (`map-round`)

```
main:  [entrance] --advance--> advanced ⟳ advance
       [entrance] / advanced --seriesFinal--> decided --next--> [exit]
```

`advance` carries the map number (`current`); `applyMapCursor` moves the cursor and pops the
row. `markSeriesFinal` dims the maps that were never needed.
Controls: **Advance** (payload `current`) · **Complete**.

### Match-up (`matchup`) — neutral matchup → selected winner

```
[entrance] --select--> selected ⟳ select --lock--> locked --next--> [exit]
selected  --clear---> neutral --select--> selected
```

`select` carries `winner` (A/B). **After `lock` there is no `select` arrow at all**, so a late
pick is dropped along with its payload — the guard is structural, not a condition. `clear`
enters its own state rather than re-entering the entrance (which would replay the whole card).
Runtime: `applyWinner` · `applyLock` · `clearWinner`.
Controls: **Select winner** (payload `winner`) · **Lock it in** · **Clear pick**.

### Head-to-head (`head-to-head`)

```
[entrance] --highlight--> highlighted ⟳ highlight --clear--> level --highlight--> highlighted
highlighted --next--> [exit]
```

`highlight` carries `leader` (A/B). The comparison bars are measured from the operator's own
figures (each side's share of the pair), so a row with "14 | 11" draws 56% / 44%.
Controls: **Highlight side** (payload `leader`) · **Level**.

### Player card (`player-card`)

```
walk:      [card] --stats--> [stats revealed] --stop--> [exit]
branches:  [stats] --mvp--> mvp --clearMvp--> plain --mvp--> mvp
           mvp / plain --next--> [exit]
```

The Continue press IS the stat reveal (a real middle step calling `revealStats`), so `next`
alone runs the card under any playout server. The MVP flourish is a branch, so a control page
gets a button for it.
Controls: **Reveal stats** · **Call MVP** · **Clear MVP**.

### Roster (`roster`)

```
[entrance] --spotlight--> spotlight ⟳ spotlight --clear--> level --spotlight--> spotlight
spotlight --next--> [exit]
```

`spotlight` carries the player's name or 1-based row number and ships naming a row (1; Initiative
Order starts on its current turn, 2), so the first press lights a row. Who is lit when the list
changes is under [the lit row](#the-lit-row). An empty line-up lights nothing until its rows arrive,
and then the named row lights (#2271); an update to a level line-up lights nothing (#2200). On the production page « Back from
a lit row and ⟲ Reset also level the line-up, by snapping it to its first step. **Show all rows**
stays because the per-graphic control page, an exported control panel, OGraf hosts and Companion
have no Back or Reset.
Controls: **Focus row** (payload `spotlight`) · **Show all rows**.

### Standings (`standings`)

```
[entrance] --final / next--> final --next--> [exit]        (the default path: Next walks it)
[entrance] --highlight--> highlighted ⟳ highlight --final / next--> final
```

`final` is what turns a standings board into FINAL standings: same rows, same columns, a
different claim about them (`markFinal`, which clears a highlight: the leader's row is the one
lit). It is the board's one STEP (`STANDINGS_STEPS`), so » Next and « Back walk the whole table
and the final one, and Continue alone runs the board. `highlight` carries a team's name or
its 1-based row, and starts at 1, so the first press shows. Who is lit when the table changes is
under [the lit row](#the-lit-row). An empty table lights nothing until its rows arrive, and then the
named row lights (#2271). Columns come from the operator's own header line, so one board serves
a league table, a medal table and a race result.
Controls: **Highlight row** (payload `highlight`) · **Final table**.

### Bracket (`bracket`)

```
[entrance] --advance--> advanced ⟳ advance
[entrance] / advanced --crown--> crowned --next--> [exit]
```

Ties are grouped into round columns in the order the rounds first appear, so the operator types
ties and the board finds the structure. `crown` carries the champion's name.
Controls: **Advance round** (payload `round`) · **Crown champion** (payload `champion`).

### Timing tower (`timing-tower`)

```
main:     [entrance] --focus--> focused ⟳ focus --clear--> level --focus--> focused
          focused --next--> [exit]
session:  running --final--> final --provisional--> running
```

Two small graphs, like the esports scorebug: the running order is the walk (main), and whether
the session is still live is independent of it (a parallel `session` group), so a chequered flag
never disturbs where the caster's focus had got to. The order itself is one hidden textarea —
one competitor per line, position taken from the line's place in the field, never sorted by the
graphic — so a twenty-car grid is not twenty fields and nothing here ever disagrees with the
timing feed over who is third. `focus` carries the competitor's name or 1-based row number and
starts at 1, so the first press lights a row. An empty order lights nothing until its rows arrive,
and then the named row lights. An update to a level tower lights nothing (#2268). Who is lit when
the order changes is under [the lit row](#the-lit-row). On the production page « Back from a focused row and
⟲ Reset also level the tower, by snapping it to its first step. **Whole field** stays for the
roster's reason: the per-graphic control page, an exported control panel, OGraf hosts and
Companion have no Back or Reset.
Controls: **Focus competitor** (payload `focus`) · **Whole field** · **Session final** ·
**Back to running**.

The podium scoreboards (sb21, sb22, `podium-score`, outside this pack) follow the same rule for
their **Spotlight** (payload `spotlight`) and keep **All level** for the same reason. The spotlit
podium ships as 1; a number naming no podium with a contestant lights the nearest named podium
before it, or the first named one (#2268).

### The lit row

On a line-up, a standings board and a timing tower the light belongs to a competitor, not to a place
in the list (`litRowJs`, #4753, #4759).

- **A name** is lit wherever it stands, without regard to upper and lower case. When it is not in
  the list, nobody is lit and no row is dimmed; when it comes back it is lit again. Every output
  shows the same, one loaded in the middle of it too. Of rows with one name `GOBLIN (2)` is the
  second, or the last one there is, and `GOBLIN (0)` is one that left: nobody.
- **A number** (an empty field reads as 1) is a place when it is asked: at the press, or when the
  field changes. The light then follows the competitor who stood there. If that one leaves the list,
  nobody is lit. If its name was corrected, or the whole list replaced, the light stays at the place.
  A number past either end lights the row at that end, and a place without a team lights nobody.
- **An output loaded while a number is lit** is told whom the number had found (`lit`, beside the
  machine's position in the report) and lights the same competitor as the outputs that stayed up
  (#4760). The PROGRAM picture and PREVIEW are told the same. A graphic added before that repair,
  and one reloaded beside its exported control panel, ask the number again, so after an overtake
  they can light somebody else; a name never does.

**The box** (`src/control/litNames.ts`) offers the names of the list in Studio, on the exported
control panel and in the exported show controller. − and + write the name before and after, round at
the ends, and typing narrows the names; only a name of the list becomes the value, typed whole or by its
number, at Enter, a choice or when the box is left. A number a cue or a sheet holds shows as its
name. An edit of the list on the same page takes the box along:

- A corrected name is corrected in the box. A number of a cue on air becomes the name it means
  at the first edit of the list; off air it stays a place.
- The one who is lit leaves: on air the box keeps the name, so nobody is lit after Update, and + goes
  to the first one after it who is still there, − to the last one before it. That is kept by
  the page. Off air the box goes on to who took the place.
- With `GOBLIN` gone, a new `GOBLIN KING` passes that name while it is typed: the box lets go at the
  next letter, so after Update nobody is lit. (With Live on every letter is
  sent, so it is lit for that moment.) Whoever is typed in again by hand and then corrected is let go too.
- A list filled by a source changes without an edit, so there a number counts places again at + and at
  the press, and of several rows with one name the light can go to another. Different names have neither.
  Of two lines that are alike to the letter, the one taken out is not told from the other: nobody
  is lit, or the other one, which looks the same.
- A press goes to the list on air. When rows of one name were moved, sorted or removed on the page and
  not updated yet, it can light another of them until Update.
- The last row, emptied to its only cell, is gone from the list: the box takes it for one who left.

### Nominee reveal (`nominee-reveal`) — nominees → winner

```
walk:     [nominees] --reveal--> [winner] --stop--> [exit]
branch:   [nominees] --suspense--> suspense --reveal--> [winner]
```

`reveal` is the walk's own arrow AND the way out of the suspense hold, so the control page has
one "Reveal winner" button whichever route the operator took. The winner is the `winner` field
(1-based), applied by `revealWinner`; SPX's `steps` is `'2'` — DERIVED from In + Reveal + Out.
An update after the reveal (an edit to the list, a recovery's trailing update) lights the
nominee the field names again, with no motion (a number naming no nominee leaves them all out,
as the reveal does); before the reveal an update lights nothing (#2266).
Controls: **Suspense** · **Reveal winner** (payload `winner`).

### Verdict (`verdict-card`) — correct / incorrect

```
[entrance] --judge--> judged ⟳ judge --clear--> unjudged --judge--> judged
judged --next--> [exit]
```

ONE judged state; `judge` carries `verdict`. A correction mid-show is a self-transition.
Incorrect always rules in signal red, whatever the project's accent is — a wrong call has to
read as wrong even in a green palette.
Controls: **Rule** (payload `verdict`) · **Clear ruling**.

### Winner card (`winner-card`) and award / launch reveal (`award-reveal`)

```
winner:   [champion] --result--> [score] --celebrate--> celebrating --settle--> plain
award:    [category] --open----> [subject] --celebrate--> celebrating --settle--> settled
                                 celebrating / plain / settled --next--> [exit]
```

Both hold their payload back until the press: the score line and the beaten side (`revealResult`),
or the sealed subject (`openEnvelope`). The celebration is its own state, so the operator decides
when the room gets there.
Controls: **Reveal result** / **Open envelope** · **Celebrate / Applause** · **Settle**.

---

## 4. How the pack is built

**One assembler** (`competition/shared.ts`). Like infographics, the DESIGN owns its SPX fields
and ships the runtime that paints them; that runtime is emitted OUTSIDE the marked ANIMATION
region, so the Motion panel never rewrites it and it survives every export. `CompCategorySpec`
is the only per-category difference: the class prefix, the `SpxTemplate` type, and whether the
graphic covers the frame (match-ups, reveals) or hugs its content (strips, boards).

**Structure contract** — small on purpose, because the preset bank tweens exactly this:

```
.<prefix>            root — zone positioned, opacity 0 until play()
  .<prefix>-box      panel / stage
    .<prefix>-head   kicker, title, team names
    .<prefix>-accent the one accent flourish (an edge bar, a seam, or a rule in the flow)
    .<prefix>-body   rows, sides, the subject of a reveal
  …hidden #fN data sources (a rows textarea, a winner pick)…
```

**One preset bank** (`compPresets.ts`), prefix-parameterized like the standard one, so a
scorebug and an award reveal move by the same vocabulary: `comp-rise` (the analytical arrival),
`comp-impact` (the match-night slam), `comp-bloom` (the ceremonial reveal), `comp-cascade` (the
measured row arrival — STRUCTURAL, because it names a builder that must ship in the template).

**Measured motion** (`compMotion.ts`): `compCascade` staggers one row per line the operator
typed and composes `compBarsGrow`, which grows each `[data-value]` fill to its own percentage.
Neither number exists until the data does, which is exactly why they are builders and not
keyframes. Each row lands on the opacity its design's CSS gives it and keeps no inline opacity
afterwards, so a rule that dims rows (a focus, a crowned bracket, an unplayed map) shows (#2272).
The other presets are keyframe data, which ends every block at opacity 1 inline, so a state that
dims a whole block (the scorebug's pause) uses `filter: opacity()`, which no preset writes (#2275).

**Middle steps.** A design declares `revealSteps: [{ name, call }]` and the assembler authors
them as real steps before Out (the quiz precedent). That is what keeps SPX's `steps` count
DERIVED: without it the data would say one step and the first timeline edit would rewrite it,
after which SPX stops sending Continue and the reveal never fires.

**Fields.** Each type declares its fields logically (`TypeField`), and `compFieldsFor` compiles
them to `f0…fN` while folding in the wizard's line edits — so the Fields step still retitles
the visible lines of a fixed-shape graphic. Team crests and portraits are `data`-role image
fields (like a versus card's), never the wizard's single logo slot, and they start hidden so a
design's placeholder styling is right from first paint. On a scorebug or a roster an empty slot
is a deliberate placeholder (the design is drawn around its crests); on a REVEAL card it
collapses entirely (`.reveal-logo:not(.has-image)`), because a card composed around its type
should not carry a 120px hole where a logo might one day go.

**One rough edge, recorded rather than hidden.** The glass family's `accentInk` token resolves
to `var(--panel-bg)`, which in a glass palette is a translucent white — so light type on an
accent-filled chip. The four glass designs here (es03, mu03, pc03, st03) therefore hard-code a
dark ink with a comment, instead of using the token. The token itself is a pre-existing defect
(the shipped qz03 Glass Quiz has the same unreadable chip) and is filed separately; when it is
fixed these four move back onto `var(--accent-ink)`.

---

## 5. What is verified

`e2e/competition-pack.spec.ts`:

- all four categories present and available; 44 designs create, validate and carry a machine;
- the match-up walk including the **structural lock** (a late `select` moves neither the
  pointer nor the field it carried);
- the scorebug's phase walk, the independence of the pause group, a score write moving nothing,
  `noacgSnap(null)` resetting the visual half only, and a replay clearing the FINAL flag;
- the verdict's one-state/two-values behaviour and its clear;
- the nominee suspense → reveal, the derived `steps: '2'`, and a clean replay;
- `next()` alone walking a reveal card end to end, then `stop()` taking it off air;
- the standings highlight moving by payload, `final`, and a clean replay;
- an EMPTY rows source (0 rows, no spotlight, no page error) and an image field with no file
  (hidden `<img>`, no `.has-image`) — then the same field with a file;
- **all six export targets** for all 44 designs (264 packages);
- save to the library → reload → the machine and its runtime still drive the reloaded template;
- creation through the wizard path, with the control page's events coming off the machine.

`e2e/graphic-types.spec.ts` covers conformance for the 12 new types alongside the existing ones,
and `e2e/catalog-baseline.json` / `catalog-render-baseline.json` gained the original 42 designs as pure
additions — no existing variant's emitted code or rendered fingerprint moved.

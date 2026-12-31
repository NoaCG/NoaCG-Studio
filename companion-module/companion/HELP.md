## NoaCG Studio

Run a [NoaCG Studio](https://noacg.studio) production from a Stream Deck or any surface Companion supports. Your keys take and take off graphics and server clips, walk the rundown, press a graphic's own live controls (a goal, a clock, a quiz reveal, an OGraf action), and show what is on air, what is selected, which actions are allowed now, and the clip clock with its 10 and 5 second warnings.

Each press is run by the NoaCG operator page that answers the panel, exactly as if the operator pressed the key there. So a key does only what the page would allow, and the page shows every press.

### Install

Companion 4.3 or later (the steps below use Companion 5.1's words). If **NoaCG: NoaCG Studio** is not in Companion's list of connections yet, download the module file (`noacg-studio-<version>.tgz`) from [noacg.studio/tools](https://noacg.studio/tools#companion) and import it: open **Modules**, press **Import module package** and choose the file. To go back to an earlier version, import that version's file the same way. A new Companion first shows its own welcome and What's New windows; finish or close them.

### Set it up

1. Publish the production in NoaCG once. On the production page open **Setup**, then **Stream Deck panel…**. Press **Pair a panel**. A code like `ABCD-EFGH` appears. It works once, for five minutes.
2. In Companion, open **Connections**, type `NoaCG` in the search box on the right, press **Add** beside **NoaCG: NoaCG Studio**, then **Add** again. Type the code into **Pairing code**, give the panel a name in **Panel name**, and press **Save**. The code field clears and the panel appears in the page's list.
3. Keep the production page open. It answers the panel by itself; the header shows **Companion connected** in green.
4. Open **Buttons**, then the **Presets** tab, press **NoaCG**, open a section and drag keys onto your buttons: **Show control** (Take, Out, Next and the rest), **Server clip** (the clip clock), **Cues** (Select, Take and Play now keys for each cue of your rundown, and a Select key for each folder), **Dashboard pages** (the buttons of your dashboard), and **Pinned graphics** (the live controls of each graphic you pinned on the production page; until you pin one, it holds only a line saying to).

The usual way to run a show: a **Select a cue** key picks the cue, and the **Take** key from **Show control** airs it. The **Pinned graphics** keys go straight to air. So do **Take a cue now** and **Play now, keep selection**, for a cue you want on air without moving the selection.

To stop a panel, press **Revoke** beside it in the page's panel list. To pair again, clear **Panel key** and type a new code.

### Pair again, or update the module?

The production page's header says whether Companion is connected. The module reports to NoaCG every 15 seconds, so the page turns green only while it hears from Companion.

| The header says                 | What to do                                                                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Companion connected             | Nothing: the keys work.                                                                                                                                         |
| Companion connecting            | Wait. The module connects by itself, also after a network drop or a NoaCG update; its keys work once this turns green.                                          |
| Companion not seen since a time | Check that Companion is running and online. The module retries by itself, also when Companion started before the network was up.                                |
| Panel key refused, pair again   | The panel was revoked on the page. Press **Pair again** in the page's panel dialog, clear **Panel key** in Companion and type the new code. No download needed. |
| Companion needs an update       | Download the new module file from [noacg.studio/tools](https://noacg.studio/tools#companion) and import it. Your pairing and keys stay.                 |

Only "Companion needs an update" needs a new module download. Pairing again never does: the module holds no key of NoaCG's own, and finds NoaCG again by itself when NoaCG changes its access key. In Companion the same is said on the connection: "Panel key revoked. Pair again." for a refused key, "Update the NoaCG module" for an update.

### Which page answers

- One page answers the panel at a time. The production page takes it by itself when no other page has it, and keeps it when you reload.
- Another page never takes it away. To move the panel to the page in front of you (another laptop, or a phone signed in to the same account), press **Use here** in its panel dialog, or **Use panel here** in the production page's header.
- If the answering page closes or loses its network, the panel is free again within 15 seconds. Another open production page takes it; until one does, the keys show "No operator page".
- With no answering page, a press is refused, never queued: nothing runs later when a page comes back.

### What the keys show

| Look                                | Meaning                                                                                         |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| Red                                 | the cue is on air                                                                               |
| Green                               | the cue is selected: what Take, Next and Out act on                                             |
| Grey text                           | the page would not run this action now; a red or green key goes darker, so its words still read |
| Amber flash                         | the press was refused or not answered                                                           |
| Clip clock amber, then blinking red | 10 seconds left, then 5                                                                         |
| "No operator page"                  | no page answers the panel; presses are refused, not queued                                      |

The **Take** key from **Show control** says what its next press does for the selected cue, without you doing anything:

| Reads, for the selected cue  | When                                                                                                                  | The next press                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| TAKE and its name            | it is off air, even if another cue is on air; or a One-by-one folder not started yet                                  | takes it, or the folder's first cue                    |
| NEXT and the next cue's name | a One-by-one folder is part way through; in red words while part of it is on air                                      | takes that cue, and the folder's graphic before it off |
| OUT and its name, on red     | it is on air                                                                                                          | takes it off                                           |
| Grey words                   | the page would not run the press now, on a darker red when its cue is on air; with nothing selected, TAKE and no name | does nothing                                           |
| PREVIEW and its name         | the page puts a cue on PREVIEW before taking it                                                                       | puts it on PREVIEW                                     |
| FROM THE TOP                 | a One-by-one folder has reached its end, no graphic up                                                                | goes back to its first cue; nothing airs               |

A Take key from an older module can keep the words it was dragged with: it reads TAKE OFF instead of OUT, and never PREVIEW. To change it, drag the preset onto it again.

On a One-by-one folder, the Take key's OUT takes off its graphics and its clips play on. If the folder's next cue changed after the key was drawn (another operator stepped it), the press is refused rather than taking a cue the key did not name. The **Out** key takes off its clips too.

A graphic's key also shows what its last press came to:

| Look                        | Meaning                                                                      |
| --------------------------- | ---------------------------------------------------------------------------- |
| Dark amber                  | sent, running on the graphic                                                 |
| Amber                       | refused or failed: nothing ran                                               |
| Amber with "?"              | not known: it may have run. It is never sent again; check the output         |
| Dark, "?" before the name   | the graphic no longer has this control (renamed or removed): it does nothing |
| Green (a pick's option key) | that option is on air                                                        |

### Actions

- **Take (the SPACE toggle)**: what SPACE does on the answering page: takes the selected cue, or takes it off when it is on air.
- **Re-take**: plays the selected cue again while it is on air.
- **Update**: sends the selected cue's changed values to air.
- **Next**: the next step of the selected cue's graphic.
- **Out**: takes the selected cue's graphic off air.
- **Select the previous cue** and **Select the next cue**: walk the rundown. Nothing airs.
- **Pause the server clip**, **Resume the server clip** and **Pause or resume the clip on air**: the clip clock's keys.
- **All out**: takes everything off air.
- **Select a cue**: moves the selection to that cue. Nothing airs: the **Take** key airs it.
- **Take a cue now**: airs that cue at once, whatever the SPACE mode; pressed again while it is on air, takes it off. Its key reads OUT then; if one from an older module does not, drag the preset onto it again. The selection stays where it was.
- **Play now, keep selection**: airs that cue at once, or restarts it if it is on air. The selection and PREVIEW stay where they were.

- **Graphic action**: one live control of one graphic, as its block on the production page draws it. It acts on the cue on air on that graphic, never on the selected cue. Choose the **Graphic** and the **Action**; a pick also takes its **Option**, a number its **Step** (+1 or -1). An OGraf action sends the on-air cue's arguments, as the button on the page does, unless you type your own into **Arguments** as JSON, like `{"team": 2}`. Empty, or `{}`, means the cue's.

- **Button of a dashboard page**: the button that stands at a place of a dashboard page, counted in reading order. Choose the **Page** and the **Button**; a figure also has its **Minus**.
- **Turn the page open on this deck**: the page before or the next one. All decks on this connection turn together; for a deck that turns by itself, add a second NoaCG connection. The page on your screen stays.

### Dashboard page keys

- A key is a place, such as button 3 of Match. Arrange the page in NoaCG, and the key shows and presses what stands there now. A place with no button is dark.
- **The page open on this deck** is one set of keys for all your pages, with two keys that turn them. Companion's own pages stay where they are.
- A key is red only while its cue is on air, and green for a choice that is on air. Dark amber means that it is being sent or that nobody can say. It has its button's own colour while it is off, and grey words when the page would not run it now.
- It turns amber when a press was refused, and shows a **?** when nobody answered. The `last_press` variable says why.
- On a page that is **Preview first**, a cue's key puts it in Preview and nothing more: the key is green, and red while the cue is on air. The page's **Take** key says what it would send and is white while it can. It never takes anything off; that is what **Out** is for.
- A list's key is its Update. When the page is not sure, the key turns amber and `last_press` holds the question: read it, then press again within ten seconds to send.
- For half a second after a key became another button, or its press changed between Take and Out, a press of it is refused. A double tap goes once. A figure's plus and minus count every press.
- A cue that asks first is not taken from a key: the production page asks, and somebody answers there.

### Graphic keys

- The **Pinned graphics** presets list the graphics pinned on the production page, each with its controls in the page's order. To get keys for another graphic, pin it, or add a **Graphic action** to a button yourself. Unpinning a graphic later stops nothing: its keys keep working.
- A score's +1 key is its action, which plays the point on air. A number gets its own -1 or +1 key only where no action of the graphic already moves it that way. To correct a figure on air without playing the point, add a **Graphic action** to a button and choose the number as its **Action** and its **Step**. A number's key dragged from an older module keeps working.
- A key remembers its control by its name in the graphic, not by its label or place. If a graphic is edited and the control is gone or renamed, the key turns dark with "?" and does nothing; drag the new preset onto it.
- A graphic action runs only on the cue that was on air when the key was drawn. If another cue of that graphic went on air in between, the press is refused rather than sent to the new cue.
- One press is one action. A press that got no answer is never repeated: the key reads "?" and `last_press` says "Not confirmed". Look at the output before pressing again.
- An OGraf graphic decides itself whether it takes an action, so its keys are never greyed by the graphic's state, only when it is off air.

### Variables

`production`, `selected`, `take_next` (a held One-by-one folder's next cue), `on_air`, `clip_name`, `clip_left`, `clip_left_s`, `clip_phase`, `answering`, `connection`, `last_press`, `graphic_actions` (why graphic keys cannot be pressed, empty when they can), and `row_1`, `row_2` and so on for the rundown.

### Good to know

- The panel key can only ask an open operator page to run these actions. It cannot reach NoaCG Bridge, your playout server, or anything else in your account.
- OBS, vMix and CasparCG keys come from those programs' own Companion connections, side by side with this one.
- Self-hosted NoaCG: change **NoaCG address** to your own app's address.

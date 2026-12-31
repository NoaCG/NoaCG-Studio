# NoaCG Creator: where every idea stands

Compared on 2026-12-23: the first brief, the reference application (branch `codex/noacg-creator`), its
Windows test report and [Gui](https://github.com/brijr/gui) 0.1.0-alpha.49 against the
[spec](spec.md). "AC" is the phase of the spec that holds it. "Added" means that it was missing from
the plan until this comparison.

## In the plan

| What | AC |
| --- | --- |
| Three agents through the person's own subscription, lasting conversations | 1, 3 |
| Chat, one large picture, all graphics together, Controls, undo and redo after a restart | 3 |
| Text, typeface and size by hand; pointing at a part | 3 |
| Look: Auto, Minimal, Clean, Balanced, Bold, Super Hot. Motion: Auto, Static, Essential, Alive, Cinematic | 3 |
| Permission questions in plain words, shown as waiting | 3 |
| Everything the agent's own program offers, with short instructions and no design rules | 3 |
| The agent tests long, empty and multilingual text and presses every action, two repair rounds, a fresh reviewer | 4 |
| Spreadsheets, refresh, brand, logo, reference, template, whole kit, NoaCG's tournament and match sets with one Excel file for all their graphics, interview, projects from earlier versions, Transcribe | 5 |
| Add to Studio with a summary, off air, update or add as new; large media; Export for SPX with the rundown; Export OGraf; a transition as a stinger for OBS and CasparCG; a graphic as a transparent PNG | 6 |
| Three versions of a design with one press, each an ordinary graphic with a title of its own; a second graphic for upright video | 3 |
| Signed installer, clean computers, twenty briefs for each agent | 7 |
| Dashboards as a prototype | 8 |

## Added

| What | AC | Seen in |
| --- | --- | --- |
| What the agent may do is always visible, and that commands run on this computer | 3 | brief |
| One switch, Ask permission or Auto, with each agent's own auto mode | 3 | agent test |
| Pictures made by the agent's own image model, put into the graphic without a question | 3 | reference, owner |
| The agent's own questions in the chat, with answer buttons | 3 | reference, Gui |
| Choice of model and of its reasoning level, sign-in from the window | 3 | reference (sign-in), Gui, request of 30 December |
| "New chat": every agent starts fresh, graphics stay, unfinished messages wait, earlier chats stay readable | 3 | request of 30 December |
| A message that waits while the agent works | 3 | Gui |
| Pointing at several parts at once | 3 | reference, Gui |
| Color of a text by hand | 3 | reference |
| Rename and remove a project or a graphic | 3 | reference |
| System message when done or waiting, no sleep while working | 3 | Gui |
| While an agent works, a drawing on the canvas that turns into the graphic when it is done: a wall of lights, building blocks or a pencil draft in turn, with one switch. It never says how far the work is, because nobody knows that | 3 | request of 27 December |
| A used-up plan limit said plainly | 3 | brief, Gui |
| Studio's keys for trying a graphic | 3 | reference |
| Polished result from a short brief; basketball and quiz as fixed cases; time measured | 4 | brief |
| The person sees what was tested, long text included | 4 | reference |
| An SVG made elsewhere becomes a graphic with fields, through the importer NoaCG has | 5 | owner |
| Paste and drop files; ways to start on the empty canvas; readable errors for broken files | 5 | reference, Gui, test report |
| Order, folders and pins of the set | 6 | reference |
| "Open in Studio", NoaCG package in the menu, storage used | 6 | brief |
| Problem report without private data | 7 | brief |
| Dashboard made by an agent and changed by hand, several of them, fixed buttons | 8 | brief |

## Left out on purpose

| What | Why |
| --- | --- |
| Keep or Discard before each change, and a before picture | The agent edits freely and everything can be undone. Undo and Redo show before and after |
| Moving a part and layer numbers by hand | A moved part can break how a graphic grows with its text. The agent does it. Studio sets layers |
| Zoom and a free canvas | The chosen layout is one large picture |
| A Rundown and Dashboard view, segments and All out as in a show | Creator tries graphics. Studio runs shows |
| Design dashboard in the window | Waits for the decision on dashboards |
| Tournament and match boards, board scripts, automatic switching | One show's special case, and logic beside the cues |
| Renaming button labels in a dialog | Ask the agent |
| Plan use on each message | The agent's own program shows it, and not every agent reports it |
| Paid API option, paid voice, selling model use | Only the person's own subscription for now |
| Automatic approval of everything, Gui's default | Creator asks before anything outside the project |
| Terminal, screen sizes, rulers, code addresses, recordings, project tabs, slash commands, phone apps, cloning (Gui) | Made for people who build websites |

## Later, with a decision of its own

- A choice of small messages and sounds when an agent is done or waits, and more settings in one place.
- Dictation in any language without a language pack, with a speech model on the person's own computer. The dictation of
  Windows itself is there already.
- Pictures that NoaCG would pay for, for people whose agent has no image model.
- Layered pictures from Google's image model, as an optional way to start a look. See "Drawings in
  layers" below.
- "Undo to here" on an older message, as in Gui. The steps for it are already kept.
- A card for Creator on the wizard page.

## Pictures by the agent itself

Checked on 2026-12-23, and tried in Creator on Windows on 2026-12-24. An earlier version of this page said that no subscription covers them. That was
wrong.

| Agent | Own image model | On the subscription |
| --- | --- | --- |
| Codex | Yes, switched on by default | Yes, except on the Free plan. A picture uses 3 to 5 times as much of the limit as a similar turn without one ([OpenAI](https://learn.chatgpt.com/docs/pricing)) |
| Antigravity | Yes, and the agent decides itself when to use it ([Google](https://antigravity.google/blog/nano-banana-pro)) | Google gives no separate price or limit. Users report a small limit of its own |
| Claude Code | None in its [list of tools](https://code.claude.com/docs/en/tools-reference) | It draws vector art and graphics in code, and can use pictures that the person adds |

After the limit, both companies can use credits that the person bought. That is a setting of the person's
own account, and Creator does not change it.

In the trial Codex and Antigravity each made a picture that went into the graphic. Codex's came in without
a question and showed in the chat. Antigravity keeps its pictures in
`~/.gemini/antigravity-cli/brain/<conversation>/`, which Creator did not know, so it asked to run one
command that copies the file, and the chat did not show the picture. Creator now takes a picture from
the folder of the running conversation without a question and shows it. In the second trial the
question was gone. A helper of Antigravity had made the picture, so the chat still did not show it. Now a
picture shows when it is put in too, which no real agent has tried yet. Claude Code said that it has no
picture tool of its own.

`noacg picture` puts such a picture into a package without a question. One graphic holds about 9 MB of
files; a save sends the large ones in parts. An image model saves a picture as a PNG of two or three
megabytes, so the command writes a large PNG or JPEG as WebP: a trial picture of 2.5 MB became about
0.3 MB with no difference to see, and a set of topics fits in one graphic.

What the agent is asked for since 2026-12-28:

- Words are never in the picture. They stay live text on top of it.
- A picture that somebody may want to change stands in a picture field, so the rundown can bring another
  one. Several topics are one graphic with a row each, not a graphic each.
- A field for the source of the picture shows nothing until somebody fills it.
- Claude Code draws a background and says that it is a drawing, and that the person can add a picture of
  their own with the plus button.

Tried in Creator's own window with an agent that pretends, on Linux: the picture is a file in the package,
shows without internet, can be swapped in Controls, goes to Studio with its row, and Undo and Redo take it
away and bring it back. No real agent has worked with these words yet.

None of the three returns a picture split into layers. The trial does not say whether a flat picture
under live text was enough. The photo-like brief in phase 4 has to answer that. Vector art that an agent
draws can show in a browser and still be refused by the import, so the agent runs `noacg validate` on it.

## Drawings in layers

Added on 2026-12-23, after the owner asked whether it helps to make an SVG first.

**The agent's own designs need no SVG.** The agent writes the graphic directly, and each text is a field
from the start. An SVG in between would be one more translation, and the import can only guess what the
agent already knows: which text changes, how a panel grows, what moves.

**An SVG made elsewhere is a good start, and phase 5 takes it.** It can come from Illustrator, Figma or an
image model. The person drops it in and chooses "Turn into a graphic". The agent runs the importer that
NoaCG has (`noacg scaffold --svg`), which reads the fields from the layer names. The drawing is kept and
never drawn again. What this needs:

- `scaffold` in the tool server takes the SVG, read inside the project only (pull request 4043, not on
  main yet). Until then only the command line can do it, so in Creator the import is a question.
- A lower third saved at its own size is recognised as a graphic, not as a logo.
- A broken file is refused in plain words.

**Flat pictures from Google's image model** come with Antigravity, on the person's own plan. The agent
puts live text and shapes on top.

**Layered pictures from Google's image model** come only through a paid call, $0.05 to $0.16 for each in
our trial. That would be one optional tool in the shared set, so that the plugin and the command line get
it too. In a small comparison, one try for each of four briefs, an agent drew overlays at least as well
without it. It would earn its place where the parts of a photo-like picture have to move separately, or
where a finished picture has to become editable. The photo-like brief in phase 4 shows how often that
happens. To settle before anything is built:

1. **Who pays.** The person's own Google account is the only option that fits "never a paid service by
   itself". The price is shown before each picture.
2. **The key.** Creator never handles credentials and removes paid keys from what it hands to an agent.
   So the shared tool would need its own way to the person's account, outside Creator. None is chosen.
3. **Users under 18.** Google's terms are said to rule out apps that people under 18 are likely to use,
   and schools use NoaCG. Not read at the source yet. Read them first, because they can rule this out.

## Parts of Gui worth reading before building the same

Apache-2.0, copyright 2026 Bridger Tower. Code that is taken keeps the licence and `NOTICE`, and the
change is recorded. The name and logo may not be used.

| For | In Gui |
| --- | --- |
| Agent's own questions | `answerForm` in `src/main/agent.ts` |
| Models and settings that an agent offers | `src/main/chat-models.ts`, `src/renderer/src/chat/model-picker.tsx` |
| Waiting messages | `src/renderer/src/chat/queue.tsx` |
| Plain words for a used-up limit | `src/main/agent-protocol.ts` |
| System message, no sleep | `src/main/waiting-notice.ts`, `src/main/keep-awake.ts` |
| Paste and drop | `src/renderer/src/chat/composer.tsx`, `images.ts` |
| Installing and signing in | `src/renderer/src/chat/agent-setup.tsx`, `src/main/agent-status.ts` |

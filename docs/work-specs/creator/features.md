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
| Spreadsheets, refresh, brand, logo, reference, template, whole kit, interview, projects from earlier versions, Transcribe | 5 |
| Add to Studio with a summary, off air, update or add as new; large media; Export OGraf | 6 |
| Signed installer, clean computers, twenty briefs for each agent | 7 |
| Dashboards as a prototype | 8 |

## Added

| What | AC | Seen in |
| --- | --- | --- |
| What the agent may do is always visible, and that commands run on this computer | 3 | brief |
| "Allow until done": one yes for the commands of one message | 3 | agent test |
| Pictures made by the agent's own image model, put into the graphic without a question | 3 | reference, owner |
| The agent's own questions in the chat, with answer buttons | 3 | reference, Gui |
| Choice of model, sign-in from the window, a fresh conversation | 3 | reference (sign-in), Gui |
| A message that waits while the agent works | 3 | Gui |
| Pointing at several parts at once | 3 | reference, Gui |
| Color of a text by hand | 3 | reference |
| Rename and remove a project or a graphic | 3 | reference |
| System message when done or waiting, no sleep while working | 3 | Gui |
| A used-up plan limit said plainly | 3 | brief, Gui |
| Studio's keys for trying a graphic | 3 | reference |
| Polished result from a short brief; basketball and quiz as fixed cases; time measured | 4 | brief |
| The person sees what was tested, long text included | 4 | reference |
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

- Pictures that NoaCG would pay for, for people whose agent has no image model.
- Several versions of a design to step through and choose from, as in Gui. Until then the agent can make
  them as separate graphics.
- "Undo to here" on an older message, as in Gui. The steps for it are already kept.
- A card for Creator on the wizard page.

## Pictures by the agent itself

Checked on 2026-12-23. An earlier version of this page said that no subscription covers them. That was
wrong.

| Agent | Own image model | On the subscription |
| --- | --- | --- |
| Codex | Yes, switched on by default | Yes, except on the Free plan. A picture uses 3 to 5 times as much of the limit as a similar turn without one ([OpenAI](https://learn.chatgpt.com/docs/pricing)) |
| Antigravity | Yes, and the agent decides itself when to use it ([Google](https://antigravity.google/blog/nano-banana-pro)) | Google gives no separate price or limit. Users report a small limit of its own |
| Claude Code | None in its [list of tools](https://code.claude.com/docs/en/tools-reference) | It draws vector art and graphics in code, and can use pictures that the person adds |

After the limit, both companies can use credits that the person bought. That is a setting of the person's
own account, and Creator does not change it. Not tried yet with a real account in Creator.

None of the three returns a picture split into layers. The first try with a real account uses a
photo-like brief, and notes whether a flat picture under live text was enough. Vector art that an agent
draws can show in a browser and still be refused by the import, so the agent runs `noacg validate` on it.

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

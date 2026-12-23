# NoaCG Creator

A local, Windows-first workspace for designing and testing graphics with a coding agent. Creator runs in your browser. The Windows ZIP includes its own Node.js runtime. Your agent is installed and signed in separately.

## Start on Windows x64

1. Extract the **entire** ZIP to a local folder. Open **NoaCG Creator** and double-click **Start-Creator.cmd**. This is an unsigned development build. Keep the console window open while working.
2. Open [Creator](http://127.0.0.1:4388/) in Chrome or Edge if your browser doesn't open automatically. If that port is in use, check whether Creator is already running. A different port creates a different browser origin for file permissions.
3. Choose **Projects → Create project** after entering a name. You can also start in the empty show. **Browse templates and packages** works offline.
4. Choose **Connect agent**. Open **Setup** for the provider. When installation changes your PATH, restart Creator. Use **Check again** after signing in. Use **Test connection** to send one fixed message without project data, or try a normal chat message. Either uses account quota.
5. Press Ctrl+C in the console when finished. Reopen with the same launcher. If you kept a tab open across restarts, refresh it.

### Check the Windows build

The Agents dialog shows the source revision. The full commit and both lockfile hashes are in `dist/build.json`. To test the installed accounts against a real lower third, run **Qualify-Agents.cmd**. Choose one agent or all three. It uses up to two messages per provider. See [the Windows test guide](QUALIFY.md) for what gets checked and where to find the results.

### Connect a coding agent

| Choice | Requirements and billing |
| --- | --- |
| Codex · ChatGPT | Install the current [Codex CLI](https://developers.openai.com/codex/cli/). Run `codex login` and choose ChatGPT. Confirm `codex login status` in a terminal under the same Windows account. Uses eligible plan access and limits. Requires a writable CLI profile. |
| Codex · OpenAI API | Same Codex CLI plus `OPENAI_API_KEY` set in the environment launching Creator. Select **Review billing → Use paid API for this session**. Each send uses GPT-5.4 mini with separate API billing. An earlier trial verified structured requests through this path. |
| Claude Code | Experimental. Install the current Claude Code CLI, run `claude auth login`, and verify `claude auth status` reports personal Claude access. Requires support for restricted noninteractive mode. |
| Antigravity CLI | Experimental. Requires `agy` on PATH and `agy login`. Use a trusted profile without custom hooks. Check your CLI's account and billing first. |

For a Windows npm installation of Codex, install [Node.js LTS](https://nodejs.org/) with npm, then run `npm install -g @openai/codex`. Creator's bundled runtime runs Creator itself. It does not install npm, other agents or accounts. A desktop app login alone may not sign in the CLI.

There is no automatic paid fallback. Use the agent menu to disconnect or reload to clear the session choice. Provider plans, limits and billing apply, including to cancelled requests that have already started. This build has no spending limit or managed credit system. Never paste credentials into chat.

### Author and inspect one graphic

For **Codex · ChatGPT**, choose **Allow draft tools**. In Canvas clear the selection to create one graphic, or select one to revise. The agent can author HTML, CSS and JavaScript, inspect frames, test actions and iterate inside a temporary draft. Chrome or Edge is required for verification. Set `NOACG_BROWSER` to an installed Chromium executable if detection fails. Codex receives the selected source and may see the entire attached image, assets, rendered examples and visible data. Use material you are allowed to share. Review the result before keeping it.

Choose **Setup → Use template edits only** under Codex to use the original structured editor without draft tools. Multiple selections, Controls chat and other providers also use this path. A successful response there only verifies that path. To verify source access, try “Make a fresh four-team double-elimination bracket with a conditional reset and a match dashboard. Inspect both finals outcomes.” Check that it renders, then ask for a change to one team label.

If a Codex source turn loses its connection or finishes with an unchecked edit after a passing check, Creator can offer the **last checked version** from that turn. It labels the recovery because later changes may be missing. Review before keeping. Cancel discards the turn. Earlier saved revisions stay available through Undo.

### Compare long text before accepting a draft

Choose **Check fit** on a draft preview. Expand a graphic to compare **Current** with **Long text**. On a fixed graphic with scores or a clock, **Long labels** keeps those values unchanged so movement is easier to see. These samples use graphic defaults and generated test data. They do not change your project or send anything to an agent. For a mapped graphic, **Try a dashboard record** previews a real row across the linked graphics as you expand them. This is a visual preview only. Checks still use the defaults and generated samples. Repeat from **Studio pack → Run Studio checks** on saved work.

**Review fit** flags potential readability or layout issues. For example, a name may fit its box by squeezing the letters. Inspect the result, especially on unusual designs, and try your real names in Controls. **Keep draft and prepare message** saves the entire proposal locally and selects the graphic for repair. On saved work, use **Prepare agent message**. Edit the message before sending. Preparing that message does not send it. Test all real records, fonts, motion and actions in the target output before air.

### Review and repair a group of graphics

With **Codex · ChatGPT → Allow draft tools**, choose **Check fit** on a proposal or **Studio pack → Run Studio checks** on a saved show. Once checks finish, expand **Review layouts with Codex**. The count excludes untested items. **Review and repair** starts a separate account turn for each eligible graphic, including those without warnings. The agent can inspect original, stress and mapped frames and iterate on CSS. It receives the graphic sources, assets, diagnostics and the first four records’ mapped values where available. Each turn sees one graphic at a time. Review additional records manually.

The original draft stays intact until **Keep in draft**. Any failure or Stop discards the entire repair attempt, including finished changes. Account quota already used cannot be restored. Explicitly inspect the proposed layouts and any warnings. Re-run checks before delivery. This is a visual aid. It cannot certify editorial facts, multi-layer composition, dashboard logic or every possible input. For a change to the actual content or control behaviour, use a regular authoring turn.

### Design one dashboard for several graphics

1. Choose **+ → Design dashboard** in chat. Describe the show, what you frequently select and which graphics should follow. The connected agent receives all project field descriptions and the current dashboard records for this turn. Use only material you can share with that provider. This path uses structured proposals, including with Codex. The agent can design custom graphics in CSS and return a board in one proposal. It cannot see the rendered result in this mode.
2. Review **Canvas** and **Controls**. Check totals against names, labels against regions, and text at output size. **Keep in draft** saves the proposal. Choose **Design dashboard** again for a revision. A rejected proposal leaves the draft unchanged. Resending the same request to the same agent includes the last draft validation error. Every send can consume quota.
3. For an existing set of matching graphics, **+ → Upload files** accepts a standalone production-board.json. Use **noacg docs production-board** for the shared authoring guide. The canonical source is cli/skill/noacg-graphic/references/production-board.md. Update it there and run node cli/scripts/build-skill.mjs plus node creator/build.mjs from the repository root.
4. In Controls, choose a record or map region. Preview each layer, then Take or Out independently. **Import JSON** on the board reviews new records against the existing mappings. Supply a complete records array or a JSON object with a records property. This is a local snapshot. Confirm **Stage results** to prepare corrections. Explicitly Update one live cue or **Update all** when several live cues have matching pending values. The latter sends only shared fields and preserves unrelated manual changes. Check Program for every layer.
5. The Studio pack includes all board records and mappings. Use a matching Studio build with a personal, unpublished production. Each mapped graphic needs one unambiguous native cue with unbound text fields. Invalid mappings prevent export or disable the dashboard in Studio. The ordinary rundown and individual fields remain available. Hosted dashboards, automatic external feed refresh, arbitrary scripts and Companion mappings for record selection are outside this first version. OGraf does not carry the operator board.

### Try an existing bracket offline

1. On an empty Canvas choose **open a graphic ZIP** and pick the editable ZIP. Only open trusted graphics. Keep the draft and open **Controls**.
2. Take to local test output. Pick winners. A lower-bracket win in the grand final opens the reset. Correct the grand final and check which later results will clear before confirming.
3. Download a Studio pack for a clean production. Studio on this branch reads the same match declaration, with results staged until Take or Update. An older install may only offer field editing. Host data bindings take precedence. Edit bound results at the source.
4. External OGraf controllers use result fields. Send A or B and explicitly clear invalidated downstream results with an empty string. Restore all values on reload. The board itself requires NoaCG. Stream Deck bindings for these match selections are pending.

### Run a disc golf production

1. Choose **Browse templates and packages → Disc golf → Keep in draft → Controls**. Start in an empty project. You can try the eight sample players without an agent or network connection.
2. **Data source → Import file** reads a copy. **Link file** in a compatible desktop browser lets you refresh. **Read feed** accepts public CORS-enabled JSON. Use HTTPS or a loopback service. Use public URLs without secrets. Connections stay in this browser on this device. **Refresh** fetches a complete replacement for review. **Stage scores** accepts it. This can overwrite earlier local corrections. The source is read-only.
3. Choose a group and a player. **−1** and **+1** adjust the selected player's score relative to par on the broadcast copy. **Edit card** changes player, hole, course and ticker details together. The lead card follows roster order and shows four players. The full-screen leaderboard ranks the best six by score, with ties in roster order. A tie for second is T2, T2, then fourth. This is a sample scoring policy. Official tie-breaks and playoff rules vary by event.
4. Click a graphic name to preview it. **Take** and **Out** address that layer directly. Test the hole, player, lead card and ticker together. Clear the overlays before taking the full-screen leaderboard. An amber dot marks a layer with pending edits. Select its name and **Update** to send just that layer. When two or more active graphics have shared changes, **Update all (N)** lists them. Press it to send their scorecard changes together. Individual field overrides and layout edits stay separate. Off-air graphics stay off. Check any remaining amber markers. The individual cue fields remain available for overrides. In Creator those test overrides reset when leaving Controls. Use the shared card for persistent changes.
5. Download **Studio pack** and import it in **Productions** on the matching Studio build. The pack carries the scorecard snapshot and each graphic's prepared fields. Reconnect any source in Studio. The two apps read independently. A Creator edit never pushes to Studio. Each app must refresh and stage the same feed to see a change.
6. This first dashboard is limited to local, personal, unpublished productions on this branch. Publishing or duplicating mapped cues can hide it. Leave one unbound cue per role. Keep a separate local copy for testing. Individual OGraf exports carry graphic fields and animations. Their host must drive the data. The NoaCG dashboard does not travel in an individual graphic ZIP.

Use a JSON object with event, venue, round, hole, par, distance, message and players. Each player needs a stable unique id, name, country, score (signed whole number against par), thru (completed holes) and group. Excel, CSV and TSV use the same six column headings. Optional event columns should agree across rows. The reader accepts 4–144 players and a maximum file size of 1 MB. Reuse IDs across updates. A replacement missing the selected player proposes the first player instead.

## Try a show

1. Type or dictate “Create a teal sports lower third for Lumi Järvinen, tournament director.” The microphone puts text into the composer. Review and send it. Browser recognition depends on browser, language and OS support and can use a remote speech service. With an OpenAI API key, the alternative recording option sends up to 45 seconds for separately billed transcription only after confirmation. Windows dictation (Win+H) also works in a text box.
2. Review on Canvas or test in **Controls**. Choose **Keep in draft** to save. **Discard** leaves the saved project unchanged. To change one detail, click the name on the canvas, then type “Make only this name gold.” For a manual change use **Adjust → Review changes**. Compare **Before** and **View changes**.
3. Create a scoreboard, countdown, quiz or four-step graphic with Next. For source authoring make each graphic separately. Open a graphic by double-clicking its thumbnail. Use Shift-click to group selections and hold Space while dragging to pan. In focus view you can play In, any declared Next steps and Out. Creative intensity and motion default to Auto. Optional choices like Super Hot and Cinematic guide the next prompt. Selecting them applies no visual effect by itself.
4. In **Controls**, try “Keep the scoreboard pinned. Put the scoreboard and quiz in Game and everything else in Opening. Rename goalA and goalB to +1 North and +1 South.” Test buttons in the proposal before keeping. Labels change the wording of declared events. Existing Studio profile overrides take precedence. Always check that wording matches the action.
5. Click a title to preview. **Take** runs the actual Studio graphic in local test output. **Fields** opens test inputs and segment assignment. Use arrows to select, Space for Take or Out, N for Next, U for Update and R for Retake when focus is outside text controls. Pin common cues across segments. Try **Rundown** for list operation. Leaving Controls clears test state. Pins and segment edits save. Test scores and temporary field changes stay out of the deliverable.
6. In **+ → Connect data**, create a table from a graphic, import CSV, TSV or XLSX with a header row, or load a JSON record list or Studio data object. Use matching headers like Name and Title. Review column mappings and the selected row, then choose **Save data**. One column can drive several graphics. **Link local file** in a supporting browser stores a device-specific handle. **Refresh** reads changes on demand. Reconnect if access has expired. Use **Match rows on refresh** with a permanent unique ID to keep the selection after sorting. A missing match requires a new selection. Review changes before saving and use **Keep current and unlink** to preserve a manual value. Only mapped leaves from a Studio data object travel into the pack at their original paths. Use a simple object with text, numbers and booleans. Import a flat list of records separately. Reserved dashboard state, complex arrays and source recipes are outside this import. Public Google Sheets is read-only and requires network access. No automatic external writes or live polling.
7. Choose **Studio pack → Run Studio checks**. Resolve warnings, inspect output and test each interactive state. Download the pack. In Studio open the full **Productions → Import a package → Import a package file…** view. Install into a new production, confirm cues start off, and test again before publishing. The individual ZIP option exports a single graphic without the production.

### Other starting points

- **+ → Interview me** builds an editable brief. Controls has different questions. You can always type a brief directly.
- **+ → Start from template** offers Studio graphic types, designs and three starter packages. A package is a starting point for rehearsal. Test it with your content.
- **+ → Choose brand** saves a project accent and typeface. Preview on existing graphics separately.
- **+ → Upload files** takes one PNG, JPEG or WebP under 2 MB. Describe whether to place the logo unchanged or use the sampled color as a reference. With one graphic selected and an empty message, **Use as logo** works locally. After keeping it, use **Adjust → Logo position** to move or remove the mark. Check placement for your artwork. Structured edits share the filename and sampled color. Codex source authoring can inspect the image itself. A placed logo travels in the graphic.

## Storage and boundaries

Accepted revisions are local JSON files in `%USERPROFILE%\NoaCG Creator\Projects`. Back up this folder. Each save keeps a full revision, including embedded assets and table rows. Files are unencrypted and accumulate until you archive them. The 100-step undo history survives restart. Concurrent saves are rejected if someone else saved first. Reopen the project to read their latest revision. Unsent messages, discarded proposals and temporary controls are not restored.

Use a local NTFS drive with hard-link support. To relocate storage, set `NOACG_CREATOR_HOME` before launch. The project limit is 32 MB per request and 100 graphics. Structured edits can propose up to eight changes per turn. Use a selection for a large project. Up to 50 messages stay in a revision. The provider receives your new message, up to six recent messages, graphic metadata, field values for the active scope, selected elements, style settings and any attachment name and sampled color. Keep sensitive data out of prompts and mapped fields. File handles live in the browser.

The local process binds to 127.0.0.1. Use it under your own trusted account. Never expose the port to other machines. There is no remote MCP server, shared account, cloud sync, direct queue insertion or publish operation. Studio receives graphic sources, layers, actions, cue pins, folders, selected mapped values and production bindings. The original source connection, remaining table rows, temporary state and general dashboard layout stay in Creator. The match board travels with its graphic. Configure production feeds and pair Companion in Studio. Installation and taking a cue to air require separate operator actions.

## Building from the Studio repository

Use Node.js 24 LTS and the root lockfile. In the Studio checkout run the following.

```sh
npm ci
npm ci --prefix cli
npm run build --prefix cli
node creator/build.mjs
node creator/server.mjs --no-open
```

The optional `CREATOR_PORT` environment variable selects a fixed alternative port. The production client is a static build. No project-specific development server is needed. The source checkout includes the standalone Windows packager. Run `node creator/package-windows.mjs ../Creator-Windows.zip` from a clean Git checkout to rebuild and create a fresh ZIP. It verifies the pinned official Windows Node archive and refuses to overwrite an existing output.

From the development checkout with Playwright Chromium installed, run `node --test --test-concurrency=1 creator/*.test.mjs` after building. You can set `CHROMIUM` to an installed browser executable. The automated tests do not send prompts to real providers. See the accompanying verification report for the separate live trials.

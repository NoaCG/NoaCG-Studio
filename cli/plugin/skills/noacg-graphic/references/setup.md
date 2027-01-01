# Local toolkit setup

This toolkit runs in Claude Code, local Codex or another local MCP client with filesystem
and process access. Ordinary Claude Chat cannot run the local CLI. Installing a skill does
not install Node, a browser, account credentials or a playout server.

**Two paths.** The CLI (this toolkit) MAKES graphics and also assembles packages. A chat client
(Claude.ai, ChatGPT) with the NoaCG connector added, where the deployment has it switched on,
only ASSEMBLES: `noacg_catalog` and `noacg_library` read catalog designs and the user's own
graphics, brands and productions; `noacg_send_package` puts catalog recipes (type, design, values
by field key), copies of the user's own graphics (by id), a brand id and a rundown (cue values by
field key for a recipe, by field id for a copy) on Home → Productions, where the user presses
Install. The connector writes no graphic code and edits, publishes or plays nothing; a new or
changed graphic needs the CLI.

1. Check `node --version`: the CLI requires Node 20 or newer. Install a supported Node release
   with npm if the command is missing. Building the distribution itself requires Node 24.
2. Install the reviewed CLI: `npm i -g @noacg/cli@0.29.0`. Check `noacg --version` before using
   an existing installation. It must match 0.29.0 for this package. Otherwise install that exact
   version or use `npx -y @noacg/cli@0.29.0 <command>` for each call. A newer CLI or plugin is
   a separate reviewed version; do not silently switch to npm's latest.
3. Run `noacg doctor`. It exits 0 when ready. A non-zero exit ends with a `NOT READY:` line
   naming what failed and the fix; for no browser, install system Chrome or Edge, or name a
   supported Chromium executable in `NOACG_BROWSER`. No browser is bundled. A sandbox around your
   commands blocks the browser ("installed but could not start here") or the network, on a computer
   that has both: ask for permission to run `noacg doctor` outside it before you call anything
   missing. Each time you ask for permission, say what that one command does, such as "Opens Chrome
   to take pictures of the graphic", never the same sentence for all.
   If it still fails, or you may not ask, tell the user that line and stop. In Codex they can let you
   ask with `approval_policy = "on-request"` and `approvals_reviewer = "user"` at
   the top of `~/.codex/config.toml`, above its first `[...]` line, then a new session. The sandbox stays on.
   A `skill plugin` or `mcp plugin` line means the NoaCG plugin in the agent it names is older than the
   newest one, so these instructions may be too. Tell the user at once, and again
   in one line of the final report: "Your NoaCG plugin in <agent> is <old>, the newest
   is <new>. Update it with <the commands doctor printed>, then start a new session." In Claude
   Code, add that `/plugin`, **Marketplaces**, `noacg-studio`, **Enable auto-update** keeps it
   current. Run the update yourself only if they ask, and finish this graphic with the version you
   have: the new one loads in the next session. An `other agent` line is about the plugin of another
   agent on this computer. It changes nothing here, so do not pass it on.
4. Commands use https://noacg.studio by default. For a self-hosted deployment, explicitly set
   `NOACG_URL` to its origin and rerun doctor. Its `/bridge` page must serve the existing CLI
   protocol. Reachability or protocol failures are setup failures, not a validated graphic.
5. Connect once, before the brief: `noacg whoami` reuses a valid key; otherwise `noacg login`
   opens browser consent for the user to approve. The link it prints works in any browser on this
   computer that is signed in to the NoaCG account to connect. If consent is cancelled or a key
   is revoked, log in again or deliver without an account (`noacg pack … --out <folder>`), and say nothing was saved.
   Do not read inherited credentials to bypass consent. Author, inspect and validate each
   package locally before saving it.

The optional MCP plugin runs the same CLI version. With no installation, or another version
installed, it uses pinned npx, which downloads from registry.npmjs.org and costs an extra process.
Explicit `NOACG_CLI` selects a development entry file, prints
an override notice and bypasses the version pin; a nonexistent override fails. Use this only
when deliberately testing a checkout, not as the directory setup path.

If organization policy denies installation or execution, ask its administrator for access or
hand off the files. Do not work around the policy. Live playout needs the user's separate
CasparCG/OBS/vMix or OGraf setup and operator action; installing this toolkit grants no authority
to connect hardware, publish or take a graphic on air.

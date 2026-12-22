# Windows account checks

Use a normal Windows account, Chrome or Edge and the extracted development ZIP. No developer checkout or npm install is needed to run the check. Install your chosen CLI separately. Confirm your plan permits this use and check its usage limits.

## Choose a check

* **Agents → Check again** reads local installation, version and sign-in information. It clears the current tab's test results. Discovery sends no model prompt.
* **Test connection** sends one fixed message to the selected account. It includes no project data. An exact reply or a successful normal chat turn earns **Tested this session**. This verifies chat access. A tool call, quota or a later request can still fail.
* **Qualify-Agents.cmd** runs the full test below. Select one provider or all three. Each provider uses up to two real messages against the account. Press Q to cancel before starting. The check never selects API billing. This is separate from application startup and automated tests.

## Windows account setup

| Provider | Personal account check | If setup fails |
| --- | --- | --- |
| Codex | Run `codex login status` and confirm ChatGPT access. | Use `codex login` and select ChatGPT. Check your account can write its CLI profile. |
| Claude Code | Run `claude auth status` and check for a personal Claude sign-in. | Run `claude auth login`, choose your personal account and complete sign-in in the browser. Creator ignores environment credentials. A shell that sees only an OAuth environment variable can report success while Creator has no saved login. |
| Antigravity | Check `agy login --status` and confirm your account quota. | Run `agy login` and verify the account in Antigravity. Creator cannot determine the account's exact billing tier. |

Restart Creator after changing PATH. **Check again** after a sign-in. Never paste passwords, environment values or raw CLI output into chat or bug reports.

## What the full check proves

The check opens a temporary loopback server and real browser for each selected provider. It creates a new local project, selects the account through Creator and requests a lower third for Alex Johnson, Head Coach. It verifies the preview before keeping it. A second request changes the name to Daniel Smith. The test compares the complete saved graphic, allowing only the name field and that field's embedded default to differ. It checks revision 3, restarts the server with a fresh browser session, reopens through Projects, compares the full project and checks both text fields. Out and In must reach their expected opacity and show intermediate visual changes.

The test uses the structured template path exercised in the December Windows report. For Codex this is **Setup → Use template edits only**. To separately exercise custom source generation select **Allow draft tools** and use a new Canvas project. See README.md for a bracket prompt.

Look in `%USERPROFILE%\NoaCG Creator\Agent checks` for JSON results. They contain the build, Windows, Node, browser and CLI versions where available, provider names, passed stages, any failed stage and motion measurements. Account identifiers, message text, raw provider output, screenshots and secrets are excluded. Test projects are temporary. No production is published. A failed stage is a prompt for investigation. For example, an edit can fail because the agent changed extra fields even with successful authentication.

## Evidence from the supplied Windows report

The 22 December 2026 report tested Windows 10 Enterprise 22H2, build 19045.6456 and Node 24.13.0. Creator was identified as `0c2fbd59b` in the review packet and used Studio dependencies from `34a46af8a`. The report and its fourteen screenshots concern that combination only.

| CLI in the report | Real account result on that installation | Regression coverage here |
| --- | --- | --- |
| Codex 0.179.0-alpha.3 | ChatGPT sign-in, both turns, render, In/Out, save and reopen passed. | Profile and API-login rejection, ChatGPT selection, structured turns, exact edit, restart and motion. Separate source tool tests. |
| Claude Code 2.1.330 | Initial environment-only sign-in failed. Saved personal Claude Max sign-in succeeded and the full workflow passed. | Signed-out status with and without environment token, mismatched account methods, malformed output, personal first-party sign-in and the full template workflow. |
| Antigravity 1.5.31 | Account status and quota checks succeeded. Full workflow passed. Billing tier was not established. | Status and stream protocol, structured turns, exact edit, restart and motion. |

Regression tests use scripted provider responses and the actual Creator UI, renderer and storage. Only the optional Windows check exercises the installed accounts. Retain the report for the exact build that ran.

## Rebuilding from source

Use a clean checkout at the full commit in `dist/build.json`. Use the recorded Node version, the two committed npm lockfiles and the same platform for byte-for-byte comparison. Build outside any running Creator instance.

```sh
npm ci
npm ci --prefix cli
npm run build --prefix cli
node creator/package-windows.mjs ../Creator-Windows.zip
```

The packager builds the application from that checkout and verifies the official Windows Node archive. Supply its local path as a second argument to package offline. Use a fresh destination outside the checkout for each build. Compare the printed SHA-256 values. The package includes a runtime for Windows x64, the authoring tools, this guide and the source identification file. The build remains unsigned.

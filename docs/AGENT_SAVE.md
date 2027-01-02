# Agent save: scoped keys, the consent handoff, the save door, the boundary gates

The second phase of the agent door (`docs/AGENT_CLI.md`): how a coding agent's CLI puts a
graphic into a user's NoaCG library without ever holding the user's session, and what changed
at the library->air boundary so that a record the server never executed can still be trusted
on air.

```
 noacg login                                  browser (signed in)               /api/me
 ┌────────────────────────┐   opens           ┌──────────────────────┐  begin   ┌────────────────┐
 │ verifier (PKCE)        ├──────────────────▶│ /app?agent=<state>   ├─────────▶│ agent-keys     │
 │ listener 127.0.0.1:P   │                   │   &port=P&name=…     │◀─────────┤  code (120 s,  │
 │                        │◀──────────────────┤   &challenge=sha256  │  code    │  hashed, PKCE) │
 │ redeem(code, verifier) ├──────────────────────────────────────────────────────▶│  key, ONCE     │
 └────────────────────────┘   http://127.0.0.1:P/callback#code=…&state=…         └────────────────┘
 noacg save ./pkg        validate in the bridge -> graphicDoc -> POST /api/me/graphics (Bearer key) -> 201 {id, url}
```

## 1. The credential: a scoped agent key

- **Shape.** `noacg_ak_` + 64 hex. Stored only as `sha256` in `agent_keys.key_hash` (migration
  `0050`); the plaintext is returned exactly once by `redeem` and lives on the CLI's disk.
- **Scope.** A key carries a list of permissions (`src/entitlements/permissions.ts`). Every key
  carries `graphics:create` - it can put a graphic in the library - and, when its consent listed
  it, `productions:create`, which lets a set delivery make a new production of its graphics, and
  `productions:edit`, which lets it add them to an existing production as new cues, Off (§11), and
  `graphics:update`, which lets it save a new version of a graphic in the library (§12), and
  `profile:read` and `productions:read` (§14), which only read. A key with `productions:read` may ask to
  play a rehearsal or a published show, and a person has to allow it on the page (§15).
  Nothing else: not list the library's graphics, not change a cue already there, not publish a production,
  not use AI, not delete.
  `playout:operate` is named now and is NEVER granted to an agent key (`NEVER_ON_AGENT_KEYS`).
- **`permits(principal, key)`** asks two questions, both required: the credential carries the
  permission (a session carries all, a key its list), AND the account's entitlement allows the
  feature the permission rides on (`graphics:create` -> `sync.cloud`). So a suspended account's
  key is dead, and the instance-wide `sync.cloud` switch stops agent saves (`docs/ADMIN.md`
  enforcement table). A permission can only ever NARROW what the account may do.
- **Principal resolution** is one door, `api/_lib/principal.ts resolvePrincipal(req)`: a
  Supabase JWT -> a session (`granted: null`); `Bearer noacg_ak_…` -> hash lookup through the
  0050 `agent_key_resolve` RPC -> the key's scopes (+ `last_used_at` stamped in the same
  statement); anything else -> anonymous. Every lookup failure degrades to anonymous - fail
  closed. A future OAuth access token is one more branch here, same `permits` downstream.
- **Storage on the CLI side** (`cli/src/auth.ts`): `<config dir>/credentials.json`, keyed by
  deployment origin (`%APPDATA%\noacg`, `~/Library/Application Support/noacg`,
  `$XDG_CONFIG_HOME/noacg`); 0700/0600 on POSIX, the directory's ACL reset to the current user on
  Windows (best effort). `NOACG_CREDENTIALS_DIR` moves the file to another folder (in this
  repository each checkout's `.noacg/`, `docs/AGENT_CLI.md`). `NOACG_AGENT_KEY` (CI) beats the
  file; `noacg login --key` stores a pasted key. A keychain is a native dependency and is deliberately not in v1.

## 2. The handoff: how a key is minted without transiting the browser

1. `noacg login` invents a PKCE `verifier`, listens on `127.0.0.1:<random port>`, and opens
   `${NOACG_URL}/app?agent=<state>&port=<port>&name=<"noacg CLI on HOST">&challenge=<sha256 hex of verifier>`.
2. The consent page (`src/components/auth/AgentAccessConsent.tsx`, a query route in `App.tsx`)
   parses the request (`src/backend/agentAccess.ts
   parseAgentRequest`: state 8-128 url-safe chars, port 1024-65535, challenge 64 hex; anything
   else is refused before it asks). Signed in, it asks ONE question - *Allow "<name>" to save to
   your library?* - listing exactly what the key may do and naming the loopback port the code
   will go to. Signed out, it shows the sign-in prompt with the create-account half leading. An
   OFFLINE build (no backend) shows an honest "no account backend" card and ZERO auth UI
   (`e2e/agent-access.spec.ts`; the auth posture of root `AGENTS.md`).
3. Allow -> `POST /api/me/agent-keys {action:'begin', name, challenge}` with the user's JWT ->
   the server writes `agent_auth_codes` (hash of a fresh 256-bit code, the challenge, 120 s
   expiry) and returns the plaintext code. The page redirects ONLY to
   `http://127.0.0.1:<port>/callback#code=…&state=…` (`agentCallbackUrl` - the host is never read
   from the URL, the code rides the FRAGMENT so no server request line ever carries it).
4. The listener's page forwards the fragment to the CLI (`POST /complete` on the loopback),
   which checks `state` and calls `POST /api/me/agent-keys {action:'redeem', code, verifier}`
   (no auth). The server CONSUMES the code atomically (`agent_code_consume`: one `UPDATE …
   RETURNING`, so a racing second redeem finds nothing), checks `sha256(verifier) === challenge`,
   mints the key with the scopes the code was minted with, and returns the plaintext once. A
   wrong verifier still burns the code - an intercepted code must not stay redeemable.
5. The CLI stores the key. `noacg whoami` asks the deployment to describe it (prefix, name,
   scopes, last used, and the ACCOUNT it saves into); `noacg logout` revokes it (a key may revoke
   ITSELF and nothing else) and forgets it; Settings → Account → **Agent access** lists every live
   key with a Revoke button. Revocation takes effect on the key's next request.

**One account, named three times.** The consent card says which account and deployment the key
will save into ("Saves go to <email> on <host>"), redeem and `whoami` answer the same `account`
(`{ id, email }`) and `deployment` (the origin that answered), and every delivery receipt (§9)
carries them again. That is the key owner's own identity, not access to anything in the account.

**"Don't allow" ends the login.** A CLI that takes a refusal adds `deny=1` to the consent URL; the
page then sends `#error=access_denied&state=…` to the same loopback `/callback` (`agentDenyUrl`),
and `noacg login` stops at once with exit 1 and nothing stored. A consent URL without `deny=1` (an
older CLI) only shows "Nothing was granted", and that CLI waits out its timeout as before.

## 3. The save door: `POST /api/me/graphics`

In order - the order IS the posture (`api/_lib/me/graphics.ts`):

1. `resolvePrincipal` (a session JWT or an agent key);
2. `permits(principal, 'graphics:create')` - a revoked key, a suspended account and the
   instance-wide switch all stop here;
3. rate limits, per IP and per PRINCIPAL (the account), before a byte of body is read;
4. `readJson(req, 4 MB)` - our own 413 under the platform's ~4.5 MB cap; inline assets must
   stay small (a logo, not a video; `SHAPE_LIMITS.assetsTotal` = 3 MB);
5. `graphicSaveShape` (`api/_lib/me/graphicShape.ts`) - a PURE shape + size guard on the
   LIBRARY RECORD the bridge built (`bridge.graphicDoc` -> `model/graphicDoc.ts newGraphicDoc`):
   version 1, a real `TemplateType`, the three sources within caps, the `SPXGCTemplateDefinition`
   marker PRESENT (a regex, never a parse), assets `{path, data:URL}` with relative paths,
   entries and fields as strings. **The template code is never parsed, evaluated or validated on
   the server** - `parseDefinition` runs the definition literal through `new Function`, and this
   function holds the service key with `fetch` as a global. The code is judged where it runs in a
   sandbox: the bridge's gate in the user's own browser before the CLI saves (the CLI refuses an
   invalid package itself), and the app's re-gate when the graphic is opened, published or
   exported;
6. `newGraphicDoc` re-stamps what a server must own: a SERVER uuid (a service-role upsert on a
   client id could overwrite another user's row), the server clock (sync's LWW reads
   `body.updatedAt` - never a client clock), `origin {tool, version}` (provenance, never proof),
   AI provenance nulled;
7. `INSERT` into `documents` (kind `graphic`, `user_id` set by the service role) - never an
   upsert; `201 { id, url, receipt }` with `url = <origin>/app#/graphic/<id>` and the delivery
   receipt of §9 (additive: an older client reads `id` and `url`).

The link opens the graphic's CONTROL page: the studio rewrites `#/graphic/<id>` to
`#/control/<id>` (the old code editor it used to open is closed, `src/App.tsx`). The record then
reaches the user's browser through the ordinary sync pull, and the link is usually opened before
that pull lands - the graphic is seconds old and the reader's studio has not synced since. A link
the local library cannot answer therefore ASKS THE CLOUD and waits for the answer
(`backend/graphicWhenSynced.ts`, driven from the control page): the record resolves the moment a
pull writes it, or when a sync pass that could have seen it COMPLETES CLEANLY without it. Only that
second answer says the graphic was not found - a pass that errored, or one that could not run
because the session was still coming back, knows nothing about whether the record exists and is
not allowed to answer for it.

A reader with NO SESSION keeps the graphic's id in the address instead: the record usually exists
perfectly well in an account this browser has never signed into, so the control page offers a
sign-in and the graphic opens as soon as there is one. Replacing the URL there used to destroy the only copy of it the reader had - it
was measured on `noacg.studio` doing exactly that, 846 ms after the click, on 2026-09-16.
`e2e/configured/deep-link-boot.spec.ts` holds all three answers, and its signed-out case runs
against the deployed site itself (`playwright.production.config.ts`, from `deploy-verify.yml`).

### Error table (the CLI prints the right-hand column)

| Status | Code | When | What to do |
|---|---|---|---|
| 400 | `invalid` | not a version-1 record, unknown type, no definition marker, a cap exceeded, bad JSON | fix the package; `noacg validate` |
| 401 | `unauthorized` | no credential, an unknown or REVOKED key | `noacg login` (or set `NOACG_AGENT_KEY`) |
| 403 | `forbidden` | the key does not carry `graphics:create`, or the account's entitlement withholds it (suspended, switched off) | the account owner; `docs/ADMIN.md` |
| 413 | `too_large` | body over 4 MB | keep inline assets small |
| 429 | `rate_limited` | per-IP or per-account burst | wait for `Retry-After` |
| 503 | `unavailable` | this deployment has no account backend (offline / self-host without Supabase) | zip the package and use the studio's Import door |
| 500 | `internal` | the insert failed | retry; nothing was stored |

`/api/me/agent-keys` answers the same codes: `begin` 401 without a session, 403 when an agent
key tries to mint a key; `redeem` 400 for an unknown / used / expired code or a wrong verifier
(the code is spent either way); `DELETE` 404 for a key that is not yours or already revoked.

## 4. The boundary gates (a behaviour change for everyone)

A library record may be a broken draft - the editor saves half-finished work, and the save door
stores a record the server never executed. What may NOT happen is a broken graphic reaching a
renderer somebody else is pointing a camera at. So the library->air boundary is now gated, in
the code that crosses it rather than in the dialogs that happen to show a verdict:

- `publishGate` (`src/validation/publishGate.ts`, moved from `community/gate.ts` which
  re-exports it) = `validateTemplate` + the share-safety bench, external deps and missing
  assets promoted to errors - the one gate behind the community door, the bridge's validator,
  and now:
- `publishControlShow` (`src/control/hostedControl.ts`) refuses an invalid graphic BEFORE it
  looks for a backend or pins anything to an output URL - `assertProductionGate` over the live
  library templates of the pool;
- `buildShowZip` / `buildShowZipFor` (`src/export/showExport.ts`) refuse the same way, for every
  target, whoever calls them; the production export dialog shows the same verdict
  (`productionGateFailures`) so "the button was enabled but the build refused" cannot happen.

`src/validation/productionGate.ts` is the helper both call (`docs/ARCHITECTURE.md` §3: `control
-> validation` and `export -> validation`, `productionGate` only). **The product promise is now
literal: an invalid graphic cannot publish or export.** Pinned by `e2e/production-gate.spec.ts`.
Previously an invalid graphic could appear in a published production or be exported through the
programmatic builders. This closes both paths. Ratified by the owner 2026-08-22.

## 5. Where things live

| Piece | File |
|---|---|
| permission vocabulary, `Principal`, `permits` | `src/entitlements/permissions.ts` (pure) |
| principal resolution | `api/_lib/principal.ts` |
| key + code store (Supabase service role; in-memory for tests) | `api/_lib/agentAccessStore.ts` |
| `/api/me/agent-keys` | `api/_lib/me/agentKeys.ts` (+ `.test.ts`) |
| `/api/me/graphics` + the pure shape guard | `api/_lib/me/graphics.ts`, `graphicShape.ts` (+ `.test.ts`) |
| `/api/me/packages` + its shape guard (§7) | `api/_lib/me/packages.ts`, `packageShape.ts` (+ `packages.test.ts`) |
| `/api/me/deliveries`, the receipt (§9) | `api/_lib/me/deliveries.ts`, `deliveryReceipt.ts` (+ `deliveries.test.ts`) |
| `/api/me/graphic-sets`, a set in one delivery (§10) | `api/_lib/me/graphicSets.ts` (+ `graphicSets.test.ts`) |
| migrations | `supabase/migrations/0050_agent_keys.sql`, `0065_agent_packages.sql`, `0092_agent_deliveries.sql`, `0093_agent_graphic_sets.sql` |
| waiting packages in the studio (§7) | `src/backend/agentPackages.ts`, `src/components/home/sections/ProductionsSection.tsx` |
| consent page, browser client | `src/components/auth/AgentAccessConsent.tsx`, `src/backend/agentAccess.ts` |
| Settings list | `SettingsDialog.tsx` `AgentAccessSection` |
| CLI | `cli/src/auth.ts`, `cli/src/receipt.ts`, `cli/src/operations.ts`, `cli/src/commands/{login,logout,whoami,save,pack,status}.ts`, the `save` and `pack` verbs of the `noacg` tool in `cli/src/mcp.ts` |
| gates | `src/validation/{publishGate,productionGate}.ts` |
| specs | `e2e/agent-access.spec.ts` (offline), `e2e/configured/agent-access.spec.ts` (live), `e2e/production-gate.spec.ts` |

## 6. Stated limits

- The key sits on disk, user-ACL'd, not in a keychain (v1). Scope + revocation + `last_used_at`
  + per-user config dir is the story; a leaked key can create graphics in one library until it
  is revoked, and nothing else.
- The server stores no "validated" claim; `origin` is provenance. The gates re-run where it
  matters: the editor validates live as soon as the record is opened (its preview is a
  `sandbox="allow-scripts"` iframe, so the code runs contained), and publish / export refuse an
  invalid graphic outright (§4). What is deliberately NOT done is a screen inside the sync
  engine that refuses to land a pulled record - a refused pull would be re-pulled forever, and
  the library is allowed to hold a draft; the community importer's in-place re-gate is the model
  for a later hardening if agent-saved records ever arrive from anything but the user's own key.
- Inline assets ride in `documents.body` until the browser's next sync push externalizes them
  to Storage (the provider's ordinary path); the 3 MB cap keeps a body well inside what a row
  should hold.
- Third-party OGraf packages cannot be saved yet (`docs/AGENT_CLI.md` "Future" - package hosting
  + an OGraf host in preview/output); `noacg save` says so.

## 7. The package door: `POST /api/me/packages`

`noacg save` puts ONE graphic in the library. A show needs several, each on its own playout
layer, with a running order - and the easiest path from "an agent made my graphics package" to
"it is on air" is one the user can follow from anywhere, including when the agent ran in the
cloud. So a whole package travels through the account, not through a file:

```
 noacg pack ./a ./b ./c --name "Show" [--rundown cues.json] [--layer 10] --save
   validate every graphic in the bridge (gate + bench) -> packEntry per graphic
   -> POST /api/me/packages (Bearer key) -> 201 { id, url: <origin>/app#/home/productions/<id>, receipt }
 studio, signed in: the link opens Home -> Productions with that package selected
   Install -> parsePack -> installPack (validateTemplate per graphic, production, layers, cues)
           -> settle: the waiting row goes, the receipt records the production (§9)
           -> the production page opens with its rundown
```

**Decided 2026-09-24 (owner asked for "prompt a package, it appears on Home, press Install").**
Recorded here so each can be reverted on its own:

- **The package WAITS; it is not a production on the server.** A production is the thing that
  airs, so the user sees it arrive and chooses to set it up. It also keeps the server from
  having to build or trust a production record: Install runs the studio's own `installPack` in
  the user's session, the same path as a pack file, so the rundown, layers and validation are
  one implementation. Creating the production directly would save one click and add a second
  way to write a production.
- **It rides `graphics:create`.** Nothing becomes a production until the user presses Install,
  so no new permission is needed and no existing key has to be re-authorised. The permission's
  label now says "Create graphics in your library and send graphics packages to your Home".
- **Its own table, not a `documents` kind.** `agent_packages` (migration 0065) is read and
  deleted by the browser under RLS and written only by the service role. A new `documents` kind
  would have pulled a transient inbox into the sync engine and every device's local store.
- **The payload is the pack FILE format** (`noacg-pack` v1, `docs/GRAPHICS_PACKS.md`). `--out`
  writes exactly what `--save` sends, so a package from the terminal and a package from a file
  are one format and one parser.

The door's checks are the save door's (§3) in the same order, then `packageSaveShape` (pure;
the code inside is never run on the server), then a cap of 25 waiting packages per account
(409 `limit_exceeded` - install or dismiss some), then the INSERT. The body cap is the same
4 MB.

**In the studio.** `ProductionsSection` loads the list when a session exists and again whenever
the tab becomes visible - the usual moment is switching back to the studio after the agent says
it sent something. It shows on the Home dashboard as well as the full Productions page. A load
that FAILS shows its error with Retry, never the empty list it used to pass for. The package
link (`#/home/productions/<id>`) selects and focuses that row; once the package no longer waits,
the same link says what became of it from its receipt - installed (with its production), dismissed,
no longer waiting, or not in the account you are signed in to. Install settles the package once
the production exists (a failed settle leaves the row for Dismiss, never a failed install); Dismiss
settles it unseen. An offline build, or a signed-out visitor, asks nothing and shows no row
(`e2e/pack-import.spec.ts`); the live walk - send, the link, a failed load and Retry, dismiss,
install, the rundown, the receipt afterwards - is `e2e/configured/agent-access.spec.ts` step 4b.

**No account.** `noacg pack --out <file>` writes the same package; Home → Productions →
**Import a package** installs it. The MCP tool's `pack` verb sends when the machine holds a key
and writes `out` when given one.

## 8. The share door: `POST /api/me/community-packs`

Community packs (`docs/work-specs/community-packs/spec.md` AC-12) can be given from the CLI and
the plugins as well as from the studio's shelf, and only when the user asks for it:

```
 noacg pack ./a ./b --name "Show" --description "One line" --save \
   --share --license cc-by-4.0 --shown-as "Quizmaster K"
   §7's gate first: validate, packEntry
   bridge.communityCheck: the shelf's own checks (words, share gate per graphic, then each
     graphic played with outside requests refused) over the templates the gate validated
   -> POST /api/me/community-packs (Bearer key) { name, description, author, license, pack }
   -> community_pack_submit_for(user, ...) -> 201 { id, state: "in_review" }
   then §7's POST /api/me/packages -> the Home copy waits for Install
 studio: the pack is In review under Your packs; a NoaCG admin reviews it like any other
```

**Decided 2026-10-09 (the owner's three yeses on issue #797).** Each can be reverted on its own:

- **It rides `graphics:create`; no new scope.** The share happens only on the user's explicit
  request, a human reviews every pack before anyone sees it, and the maker withdraws it at once.
  A separate scope would put a sharing line on every CLI login's consent page and make every
  existing key log in again before its first share.
- **One submit gate for both doors.** An agent key is not a session, so the door cannot call the
  session function `community_pack_submit`. Migration 0087 moved its body into
  `community_pack_submit_for(p_uid, ...)`, granted to the service role only, with every check
  naming the account explicitly (the `community.publish` and suspension checks through the
  service-only `feature_denied_for`). The session function is now a wrapper passing
  `auth.uid()`. A change to who may submit is one function for both doors.
- **The user confirms the shown name and the licence once.** The skill's
  `references/share.md` has the agent say both in one message before the first share, unless
  the request already gave them, and the command line carries them: `--license cc-by-4.0`,
  `--shown-as` and `--description` are required and are never filled from the account (D15).
  The door refuses a body without the licence.
- **Never offered.** The skill section is OFF unless the user asks to share; the MCP schema's
  only trace is the `share` argument pointing at that reference.
- **The share comes first (#876).** `--share` needs `--save`, and the community checks and the
  share door run before the Home copy is sent, so a refused share sends nothing and the retry
  after a fix adds no second package to Home. With the Home copy first, as it was at first, each
  refused attempt left one more package on Home. The cost of this order is a share with no Home
  copy when the package door refuses after the share went through (the 25-package waiting cap,
  a rate limit); the CLI says so and says to pack it again without sharing, because a retry with
  the share would put a duplicate in the review queue. The shared copy carries no cues; a
  `--rundown` stays on the Home copy.

The door's checks are the package door's (§7) in the same order, then the shape (the three words,
the licence, a `noacg-pack` with no cues; the code inside is never run on the server), then the
submit gate. A refusal of the gate - ten packs waiting, an account that cannot submit, a size -
comes back as 409 with the database's own sentence, which the CLI prints as it is. The body cap
is the same 4 MB, below the shelf's 8 MB; a larger pack is shared from the studio. The bridge
check is additive (`BRIDGE_V` stays 1): a deployment without it gets a plain "cannot check a
pack for Community packs yet" rather than a late failure.

## 9. Delivery receipts and readback: `GET /api/me/deliveries`

Every write answers a **receipt** (`api/_lib/me/deliveryReceipt.ts`, version 1, additive) and
records it (`agent_deliveries`, migration 0092), so "which account received what, and is it really
there?" has one answer:

| Field | Meaning |
|---|---|
| `operationId` | Named by the CLI before it writes (`x-noacg-operation`, a uuid), or minted by the server |
| `deployment`, `account` | The origin that answered, and the account's `{ id, email }` (§2) |
| `destination` | `library` (Home → Graphics) or `home` (waiting on Home → Productions) |
| `state` | `saved`, `pending_install`, `installed`, `dismissed`, `missing`; the CLI adds `failed` and `delivery_unverified` |
| `resources` | Each delivered item with its id, state and exact link; an installed package adds its production |
| `link`, `nextAction` | The one link to open (the production over its package), and what to do, if anything |
| `verified` | `false` on the write's own answer (accepted and stored); `true` only from a readback that found it |

Acceptance, verified availability and "a browser opened it" are three different claims. A receipt
makes the first two and never the third.

**Readback is narrow.** `GET /api/me/deliveries?id=<operation or resource id>` with an agent key
finds only the receipts THAT key wrote, in its own account, and answers each one's current state
(a deleted graphic reads `missing`, an installed package `installed`). It returns no names and no
content and lists nothing; another key's id, another account's id and an id that never existed are
the same 404. A session (the studio) reads its own account's receipts. No key gained a scope: a
key that may create may ask what became of what it created.

**Install and Dismiss settle.** The studio posts `{ action: 'settle', package, production }` with
the user's session; `agent_package_settle` deletes the waiting row and records `installed` (with
the production) or `dismissed` in one statement. An agent key cannot settle anything. A package
from before 0092 gets its receipt at settle time; a waiting row an older studio deleted directly
reads `missing`.

**The CLI never sends a single write twice.** `pack --save`, and `save` on a deployment without
the set door, read the delivery back after the write. If
the answer is lost (a 5xx, a dropped connection), they ask by the operation id: found means it
landed; not found leaves it `delivery_unverified`, with `noacg status <operationId>` as the next
action. `noacg status <id>` reads any of this key's deliveries back later; a production id
answers the latest delivery into it. Recording a receipt is best effort - a save is never failed over its receipt, since that would invite a duplicate retry -
so a missed record reads back as a 404 and the CLI reports it unverified.

## 10. A set in one delivery: `POST /api/me/graphic-sets`

`noacg save ./a ./b ./c` puts every graphic of a set in the library as ONE operation, with no
Install step, and sending it again never adds a second copy. One graphic takes the same path.

```
 noacg save ./a ./b ./c [--folder F]
   validate every graphic in the bridge (gate + bench); one error refuses the set, nothing is sent
   bridge.graphicDoc per graphic -> the operation id: the journal's for this set, or a new one,
     written to <config>/operations.json BEFORE the write
   -> POST /api/me/graphic-sets (Bearer key, x-noacg-operation) { graphics: [record, ...] }
      201 { operationId, replayed: false, graphics: [{ id, name, url }], receipt }
      200 the same answer with replayed: true   (this operation, this payload, this key, again)
      409 conflict                              (this operation, a different payload or key)
   -> GET /api/me/deliveries?id=<operation>     (§9: every graphic, verified, in the order sent)
```

**All or nothing.** The door checks every record with the save door's shape guard (§3) before
anything is written, mints the ids and timestamps through the same `libraryRecord`, and hands the
set to `agent_deliver_graphics` (migration 0093). That one database call claims the operation in
`agent_operations`, inserts every `documents` row and every `agent_deliveries` receipt (with its
`position` in the set), and is one transaction: a failure part way leaves no record, no receipt
and no claim. Unlike the single save door, where the receipt is best effort (§9), a set's receipts
commit with its records.

**Sending it again is safe, so the CLI does.** The same operation with the same payload from the
same key answers the first delivery's ids and writes nothing. "The same payload" is the records as
stored without the ids and timestamps the bridge mints on every build, so the same packages built
again by a restarted CLI are the same set. A lost answer (a 5xx, a dropped connection) is sent
again twice under the same operation; if every answer is lost and a readback finds nothing, the
receipt is `delivery_unverified` and running the same command again resumes the operation. The
journal reuses an operation for the same deployment, key and content for 24 hours. A replay
reports what is there now: a graphic deleted since reads `missing`, the CLI says the set is not
all in the library and forgets the operation, and the same save run again delivers it anew.
A replay after the CLI's own lost answer is reported as this run's save, not an earlier one, and a
refusal that follows a lost answer (a rate limit the first send used up) is checked by readback
before it is reported. The journal is locked while it is read and written, so two saves of the same
set at once share one operation.

**Limits, against the existing ones.** One set holds 1 to 40 graphics, a pack's own cap
(`packageShape.ts`), so any pack's graphics fit one set. The whole body shares the save door's
4 MB read cap, under the platform's ~4.5 MB; the CLI measures the set before sending and asks for
smaller groups above it. Each record keeps the save door's per-graphic limits (`SHAPE_LIMITS`,
3 MB of inline assets). The per-IP and per-account save rate limits count one set as one request.

**Compatibility and rollback.** Additive: a route, a table, a nullable column and a function. The
single save door, the package door and Import are unchanged. `save` with one graphic falls back to
the single save door when a deployment answers 404 for the set door (one from before 0093); with
several it says the deployment cannot take a set yet. Reverting the code leaves every delivered
record, receipt and claim in place; nothing user-made is removed.

| Status | Code | When |
|---|---|---|
| 400 | `invalid` | no `x-noacg-operation` uuid, not 1-40 records, or one record fails the shape guard (named by its place and name) |
| 409 | `conflict` | the operation already delivered a different payload, was sent by another credential, or is a single save's |
| 413 | `too_large` | the set's body is over 4 MB |
| 500 | `internal` | the call failed: all of it was saved or none, and sending the same request again settles which |

The other codes are the save door's (§3).

**A brief (#3436, migration 0158).** The body may carry `brief`: what the user asked the agent for,
shortened to one line of at most 2000 characters. It is not part of the payload hash, so a resend
means the same with or without it. It is kept as one `agent_review_items` row for the operation
only when this call made the delivery (never on a replay) and the account's "Allow NoaCG to use my
data to improve NoaCG" (0157) is on. The database drops it otherwise, and recording "off" deletes
the account's items. The answer then carries `brief: "kept" | "not kept"`. Keeping it is best
effort after the delivery committed: a failure there never fails the save. `noacg whoami` reports
the setting as `improve` (from `GET /api/me/agent-keys`), and the skill sends
`--brief-file <file>` only when it is true. Neither the single save door nor a new version
(§12) takes a brief.

## 11. A production in the same delivery

`noacg save ./a ./b ./c --production "Evening news" [--rundown cues.json] [--layer 20,21,22]`
(MCP `save` with `production` and `rundown`) makes the set door also create a NEW production of the
set, ready to open, with no Install step. Without `--production` the delivery is library-only and
makes no production, whatever the key may do.

```
 -> POST /api/me/graphic-sets { graphics: [...], production: { name, layers?, cues?: [{ graphic, label, values?, note?, duration? }], folders?, pins? } }
    201 { ..., production: { id, name, url: <origin>/app#/production/<id> }, receipt }
    receipt.destination 'production'; resources: the graphics, then { kind: 'production', state: 'saved' }; link: the production
```

**The record** (`src/model/productionDelivery.ts`) is the one the studio's own Install builds: a
pool entry per graphic, a copy of its template linked by `graphicId`, on the layer the request
names or the next free one from 20; the rundown in the order sent, each row's values over the
graphic's field defaults, then a default row for any graphic the rundown never names. It is a new
personal production of the key's account, unpublished: no slug, nothing on air.

**From a spreadsheet** (#764): with one graphic, `--rundown guests.csv` (or `.tsv`, `.xlsx`; the CLI's
`save` and `pack`, not the MCP tools) makes a cue per row. The deployment's bridge reads the file with
the studio's own import (`sheetCues`, `src/control/sheetCues.ts`): the first row names the graphic's
fields by label, a quiz board takes Question, Answer A, Answer B and Correct (and any other field of the
board by its label), and the first wrong row refuses the file before anything is sent. A field with no
column keeps the graphic's default. A filled `Duration` cell is the cue's `duration` (below).
`noacg pack ./guest --name Guests --rundown guests.csv --out guests.noacgpack.json` shows the cues without
sending them.

**Timing** (#764): a cue's optional `duration`, seconds on air from 0.5 to 86400, makes it a timed cue
that goes Out when the time is up (`ShowCue.auto`, docs/RUNDOWN_AUTOMATION_PLAN.md §2), as the studio's own
import times a manual cue. It never takes the next cue: that is set in the studio. Anything that is not
such a number is refused, naming the cue. A package's cue takes the same key and Install applies it. A tool
from before it still has a filled Duration column refused by the bridge, since it would drop the timing
(it does drop a JSON cue's `duration`), and this tool refuses to send one to a deployment whose bridge has
no `timesCues`.

**Folders and pins** (show-control-surfaces AC-6): a `--rundown` file in the form
`{ cues, folders, pins }` (MCP: the same object as `rundown`) hands them over with the production,
by cue label and folder name, as a pack does (docs/GRAPHICS_PACKS.md). The door resolves every name
before it writes anything and refuses one that matches nothing or more than one, naming it and
every match; the record then has the folders (never collapsed), each cue's `folderId` and a
profile holding the pins. They come with a new production only: an add to an existing one that
carries them is refused, and the request hashes as before when they are absent.

**The steps to air.** A production that is all there comes back with `nextSteps`
(`cli/src/commands/onAir.ts`): open the link, Publish, add the output for the player (for CasparCG, ending with Load on CasparCG, since only a
first Publish with CasparCG already on loads the slot), Take.
`--player obs|vmix|browser|casparcg` names the player and its output; without it, and in the MCP
tool, whose schema has no room for it, the steps name every route. The terminal and the MCP tool print them with the sentence that
nothing is published or on air until the operator does that. The CLI never runs them.

**One transaction.** `agent_deliver_production` (migration 0094) runs `agent_deliver_graphics`
and, in the same call, inserts the production's `show` document and names it on every graphic's
receipt (`agent_deliveries.production_id`). The production joins the payload hash: the same
request again replays the same graphics AND the same production; the same graphics with another
production, or without one, under that operation are a conflict. The readback (§9) finds the
delivery by its operation, a graphic, or the production's id, and says `missing` for a production
deleted since.

**Consent.** A production needs `productions:create` on the credential as well as
`graphics:create`. It is a separate permission (`AGENT_KEY_OPTIONAL_PERMISSIONS`): `noacg login`
asks for it with `scopes=productions:create` on the consent URL, and the consent card lists it as
its own line ("Make new productions with rundowns from the graphics it saves (never publishes or
plays them)"). A key minted without it, every key from before it existed included, keeps exactly
`graphics:create`; its production request is refused with 403 before anything is written, saying
to log in again or save library-only. A connector grant does not carry it. It makes new
productions only: it cannot add to, change, publish or play an existing one.

**Adding to an existing production** (#3429, migration 0144). The same `--production` (and the
request's `production.name`) first names one of the caller's productions: their own personal ones
and the team productions of teams they are in, by its id, or by its name, trimmed and ignoring
case. One match ADDS the set to it, with
`productions:edit` on the credential (`noacg login` asks for both production lines in one consent,
`scopes=productions:create,productions:edit`; a key without it is refused with 403, nothing
written, saying to log in again). No match by name makes a new production as above. Refused with
nothing written: an id that matches none of the caller's productions, a name several of them share
(the refusal lists their ids, personal and team alike), `first` with nothing to add to, a
`--layer` the production already uses, and an add after a last graphic cue timed to take the next
cue (the new cue would air when that timer ends: `--first` is offered).

A team production (#3451, migration 0146 `agent_deliver_into_team_production`) takes the same add
by the same rules, written through the team record's own compare-and-swap (`team_production_save_v2`)
with the caller as its author, over the row's token as read; a teammate's save in between moves the
token and the add is built again (three tries, then 503, never an overwrite). To someone outside
its team it is no production of theirs, as in the studio, which neither lists nor opens it for them:
its id is answered as an unknown id, and its name finds nothing. Refused with nothing written as
well: a suspended account (403), and a record the database cannot add to (400, add in the studio):
a form it does not know, or a split record while the designs switch is off.

A record that keeps its designs apart (0126's split form) takes the same add (#3545, migration
0147): each new graphic's design is stored once under its content name (`team_designs_put`), its
pool entry names it with `designRef` in place of `template`, and the record is written through
the split save (`team_production_store`), in the same transaction and under the same refusals.

```
 -> POST /api/me/graphic-sets { graphics: [...], production: { name: <existing name or id>, layers?, cues?, first?: true } }
    201 { ..., production: { id, name: <its stored name>, url, added: true }, receipt }
    receipt resources: the graphics, then { kind: 'production', state: 'saved', added: true }
```

The add (`addedToProduction` in `src/model/productionDelivery.ts`) is the studio's own add: a pool
entry per graphic under a name free in the production, on the layer asked or the next free one from
20, stamped (`designAt` = `savedAt`), and one cue per graphic (or the request's rundown rows), last,
or first with `--first`. `agent_deliver_into_production` (0144) appends them to the stored record
in the same transaction as the set, under a row lock and a compare-and-swap on the stored
`updatedAt` the API read; a device that saved in between moves it, and the API builds the add
again over the newer record (three tries, then "send the same request again"). Only `graphics`,
`cues` and `updatedAt` change; the new `updatedAt` is the server's clock, or one millisecond after
a stored one from a clock running ahead. A device holding the production merges the add with its
own edits on its next sync from its kept merge base (#2562), as it does for two devices; without
a base it keeps its edit as a conflicted copy, as for two devices.

**What reaches air.** The add writes the saved record only: no publication, no live cue, no
`control_*` row, so nothing is taken, published or put on air by it, and the new cues start Off. A
published production's open page then does what it does for any graphic added by hand: with
automatic updates on it publishes the new revision, and with them off it puts new graphics on the
outputs beside what is running (live-production-reliability P2). Either way the cue waits for the
operator's Take. An operation that already delivered replays as it was made (an add or a new
production, `agent_deliveries.production_added`) before any name is looked up again.

**The same delivery, installed again.** Every record `noacg save` delivers carries its ITEM
IDENTITY (`origin.item`, the graphic's source digest), and `noacg pack` writes the same identity on
the graphic's package entry. Installing a package (§7) pools a library record with the graphic's
identity instead of saving a second copy, and new records keep the identity. Before a waiting
package is installed, Home says when Install would repeat a delivery: every graphic already
delivered and pooled by a production ("Already delivered as …", with Open it), or a graphic the
identity cannot speak for (no identity on the package or on a same-named record made outside the
studio: "may already be in your library"). The user chooses Install anyway or Cancel. A name alone
never merges two graphics.

**Rollback.** Revert the code: the destination is gone, `save` is library-only again, and delivered
productions stay ordinary productions. 0094 is one function; left in place it costs nothing. Keys
that carry `productions:create` keep it harmlessly. The library door and pending-package Install
are unchanged apart from the identity reuse.

| Status | Code | When |
|---|---|---|
| 400 | `invalid` | `production` without a name, two graphics with one name, a layer outside 1-100, or a cue naming no graphic of the set |
| 403 | `forbidden` | the key lacks `productions:create` |
| 404 | `not_found` | the deployment's database has no 0094 yet: nothing was saved |

## 12. A new version of a graphic: `POST /api/me/graphic-replace`

`noacg save ./graphic --replace <graphic id>` (#3432) saves one graphic as a NEW VERSION of a graphic
in the account's library instead of a second copy. Body `{ replace: <id>, graphic: <record> }`,
under `x-noacg-operation`. It needs `graphics:create` and `graphics:update` (the consent card's
"Save new versions of graphics" line, which `noacg login` asks for with the production lines).

`agent_replace_graphic` (0145) does it in one transaction:

- **The library record** keeps its id, name, entries, selected entry, folder and createdAt. Its
  `template` (named with the record's name), `baseline` and `origin` are the new version's, and
  `updatedAt` moves.
- **The copies** of it in the caller's own productions (pool entries whose `graphicId` is the id)
  take the new template under their pool name, with `savedAt` = `designAt` = the new stamp: what the
  studio's Update writes (`updateCopyFromLibrary`), stamped so the send-time settle keeps it, and
  equal to the library stamp so the studio offers no Update. Cues are not touched: same ids, values,
  layers and places. Each production's `updatedAt` moves.
- **One stamp** for all of it: the API's clock, or one millisecond after the latest stamp it writes
  over. The 0107 and 0117 triggers move `body_updated_at` and `rev`, so a device's stale write is
  refused and merged from its kept base on its next sync (#2562). A device holding an unsynced edit
  of the same library graphic meets a true conflict and keeps its edit as a conflicted copy, as for
  two devices.
- **Idempotent** under 0093's operation claim (`agent_operations`, one item): the same operation,
  payload and key answers `replayed` and writes nothing; anything else under it is a 409. No
  `agent_deliveries` row, since that table holds one row per resource.  A replay of a graphic deleted since is
  refused. The CLI forgets the operation once a new version has landed, so sending an earlier
  version again later (an undo) is a new version, not a replay.
- **Dropped fields.** The answer names the fields the stored version had and the new one lacks:
  values cues hold for them stay in the record and no longer show, as after the studio's Update.
- **Every personal copy** takes the new version, as the studio's Update would write each one
  (Update also replaces a copy's own script change, such as Connect data's own-reader removal).

**The version before is kept** (#4849). `agent_replace_graphic_kept` (0206) runs the same replace and,
in its transaction, puts the design it wrote over in the record's `previous`: `{ template, baseline?,
origin?, replacedAt }`. One copy: a later replace takes the slot, and a replay, a refusal or the same
design sent again leaves it. So do saves in a row: while the design written over is an agent's own
save, less than an hour old and untouched since, the slot keeps the version before the first of them
(only `replacedAt` moves). A save, rename or Restore by a person ends the row. Home's "Restore previous version" swaps the two, in the library only. An
`unedited` update after a Restore is refused as edited in the studio (the restored design carries no
design stamp); `--replace` works. A reviewer of
a shared or delivered graphic never sees `previous`. Known limits: a version somebody liked between two saves
in a row, without touching it, is not kept, a production's copy that differed from the library's is not kept, and
the record grows by the size of the kept design (its pictures are references to stored files).

**What reaches air.** No publication, live cue or `control_*` row is written. The outputs show the
new version when the production is next published: with automatic updates off, at the operator's
Publish changes; with them on, an open production page publishes the newer revision as it does any
save. A graphic already on air keeps its frame until its next Take (`src/output/swapPlan.ts`).

**Not written:** team productions (their compare-and-swap is `team_production_save`'s); the studio
offers its own Update there. Its own path, not a member of the set door's body, so a deployment
without it answers 404 and a CLI never has a replace read as a save that makes a copy.

**Rollback.** Revert the code: the route answers 404, which a CLI reports as `no-replace` with
nothing saved. 0145 is one function; left in place it costs nothing. Without 0206 the API saves
through 0145 and 0203 and keeps no version. New versions already saved
stay as ordinary library records and copies.

| Status | Code | When |
|---|---|---|
| 400 | `invalid` | no operation id, a bad id or record, an id that is not the caller's live library graphic, a community pack graphic, or another type |
| 403 | `forbidden` | the key lacks `graphics:update` |
| 404 | `not_found` | the deployment has no route or no 0145 yet: nothing was saved |
| 409 | `conflict` | the operation was used for something else, or by another credential; or an `unedited` update met records that kept changing: nothing was saved, run the command again |

## 13. What a save would do, saving it again, shared data and large files

### The plan: `POST /api/me/delivery-plan`

`noacg save ... --production N --plan` (MCP: `repeat: "plan"`) says what the save would do and
writes nothing. Body `{ graphics: [{ name, type, item?, fields?, ownReader? }], production, repeat?, files? }`,
with the save's own credential lines and refusals. The answer names the production (new or there,
a team's, published), each graphic with its layer and what happens to it, the new cues in order (a timed one with its `duration`) and
the cue they stand beside, folders, pins and shared data, what only a new production can take
(`onlyForNew`), and the account's storage with at most what this set adds. The rules are pure, in
`src/model/deliveryPlan.ts`. A deployment without the route answers 404: `--plan` then says so, and a
plain save goes on as it did before.

### The same graphic again

A save asks the plan first. A graphic an earlier delivery put in the production is recognised by its
library record: the same name, or the same item identity (`origin.item`). It is then never
added a second time unasked: the save stops with `already-there` and names two answers.

- `--update` brings those graphics to this version, each through §12 (cues keep their text, layer and
  place), leaves alone the ones that have it, and adds only what is new.
- `--again` adds all of them as new graphics with new cues.

An update never replaces work done by hand. A delivery stamps the design it wrote on the record
(`origin.design`: a hash of the code and the content names of the files, `api/_lib/me/designStamp.ts`),
and a graphic whose library record or production copy no longer matches it is `blocked`, with the
reason. §12 writes every production of the account's that holds the graphic, so the plan names the
others (`alsoIn`) and an edited copy in one of them blocks the update too. The update is sent with
`unedited: true`, and §12's door looks at the record and the copies again just before it writes, so an
edit synced after the plan is kept too. It writes only over that look: `agent_replace_graphic_seen` (0203)
locks the rows and compares the `updatedAt` of each with the one looked at (#4537). When one moved, or another
production took the graphic, nothing is written and the door looks again, three times in all, since a typed cue
moves a production too. The same operation sent again after it landed is answered, a hand edit since included. A copy whose library record the caller cannot read, deleted
since or a teammate's, is asked about by its name and never updated. What a graphic that is there
does not take, its rundown rows and another layer, is said in the plan and in the result (`leftOut`).

A lost answer is not a repeat: the same command resumes its operation (§10) without asking, unless it
never landed or the production holds another version of the graphic by then. `--update` never takes an earlier delivery's
answer for an add: a graphic taken out of the production since is added again.

### Shared data

A `--rundown` file may also carry `data`, values several graphics share, and `bindings`, which field
follows which value: `{ cues, data: { match: { score: 0 } }, bindings: { "Scorebug": { "f1": "match.score" } } }`.
They become the new production's seed and links (`Show.data`, `Show.bindings`,
docs/PRODUCTION_DATA_PLAN.md). A graphic, field or path that does not exist, and a graphic that reads a
Sheet in its own code, are refused by name before anything is written (`src/model/deliveredData.ts`).
**A Google Sheet** beside them, `sheets: [{ "name": "results", "link": "<share link of the tab>", "shape": "values" }]`,
connects a tab as Connect data does in the studio, and a binding follows it by its name:
`sheet.results.values.<name in column A>` for `values`, `sheet.<name>.lines` for `lines`, `schedule` and `credits`,
`sheet.<name>.rows` and `.headers` for `standings` (`src/control/deliveredSheets.ts`). A field takes what Connect data would
offer it: no picture or hidden field, and a list only where the graphic draws that list, or in a field of several
lines on a graphic whose list is not known. A link that names no one tab and a sheet no field follows are refused. The door fetches nothing: the page reads the tab once the production is open,
and the Sheet must be shared with "Anyone with the link".

As folders and pins, all of these come with a new production only, and the request hashes as before without
them. An unpublished production that a browser has not opened yet starts from its seed: a Take carries the
values, and nothing already on an output is sent them until somebody changes one. The first
publish carries them to the outputs, as for every production made in the studio.

### Device cues, clips and devices

A row of a `--rundown` file may hold one of `osc`, `http`, `midi`, `companion` or `clip` in place of `graphic`,
with its `label` and `note`, and `devices` beside the cues names what the OSC rows send to:

```json
{
  "devices": [{ "name": "Lighting desk", "host": "192.168.1.40", "port": 8000 }],
  "cues": [
    { "label": "Lights up", "osc": { "device": "Lighting desk", "address": "/cue/go", "args": ["main", 5, { "f": 0.5 }], "out": { "address": "/cue/off" } } },
    { "label": "Sting", "midi": { "type": "note-on", "channel": 1, "data1": 60, "data2": 127 } },
    { "label": "Desk go", "midi": { "type": "show", "show": { "command": "go", "cue": "12.5", "list": "1" } } },
    { "label": "Door", "http": { "method": "POST", "url": "http://10.0.0.5/open", "body": "" } },
    { "label": "Wide shot", "companion": { "address": "192.168.1.20:8000", "page": 1, "row": 0, "column": 2, "name": "Wide", "pageName": "Cameras" } },
    { "label": "Sponsor film", "clip": { "name": "Sponsor film, 20 s", "kind": "clip" } },
    { "graphic": "Strap", "label": "Anna" }
  ]
}
```

- **Locked.** Every device message is stored locked (`HeldControlV1`): no Take, folder or timer sends it until
  a person has tested it or allowed it in the production. The door writes the lock itself and refuses a row
  that carries `control`, `held`, `sent` or `source`.
- **A clip is a place to fill.** `clip` names the file wanted, `kind` "clip" or "sound"; a person picks the
  real one from their playout server. No file travels.
- **An OSC argument** is a text, a whole number, or `{ "f": 0.5 }` for a decimal. A device without `host` is made
  without an address, and its cues wait until a person fills it in. The port is 8000 unless given.
- **A MIDI message** names its `channel`; a `show` cue number with a point is a text, since 12.10 is not 12.1.
- **A Companion button** is named by its place, its text and its page's name, as `noacg companion` lists them.
  Leave the text out only with `"anyName": true`, for a button whose text changes by itself.
- **Checked as the studio checks them**, each fault naming its row, before anything is written
  (`src/model/deliveredCues.ts`); an unknown key is refused. A URL is stored as the browser reads it.
- They come with a new production only, a package cannot carry them, and the request hashes as before without
  them. The CLI asks the deployment's bridge what its rundown takes (`rundownTakes`) and sends nothing to one
  that would drop a row. The plan marks each such cue `needs: "approval"` or `"file"`, and the result lists what
  the user still does (`leftToDo`).

### Large files: `POST /api/me/media`

When the records do not fit one request, the CLI sends their files over 64 KB to the account's storage
first, and the records carry `spx-storage:<user>/s256-<sha-256 of the data URL>` in place of the data:
the reference the studio's own sync writes. A set that fits goes as it always did.

When that is not enough, the smaller files follow, those that take the most room in the request first and
only as many as it needs. Graphics of one look each hold the same twenty or so font files, every one under
64 KB, so eight of them came to 5.1 MB with no picture in them, and sending two font files once is enough.
What no file can make room for is code, about 0.13 MB a graphic: some 30 graphics fit one request.

1. `{ files: [{ file, type, bytes }] }` answers each file's reference, the parts still to send
   (none for a file the account has) and the storage used.
2. Each part is a raw body of at most 4 MB, `?file=&type=&bytes=&part=`. The part that completes a file
   puts it together, and it is stored only when its content hash is its name.

**Pictures written into the code.** An imported SVG carries its pictures inside `template.html`. When its
html or css is over the record's limit, the bridge's `graphicDoc` takes the largest ones out as files, as
a publish does (`src/assets/embeddedMedia.ts`); a smaller graphic is recorded as it is. A picture whose
data would not make a sound file (wrapped base64) stays, and the save is refused when that leaves
the code over the limit. The item
identity and a recorded digest describe the package, not this record.

No limit moved: about 9 MB of files in one graphic (`noacg validate` refuses more, naming the largest,
before anything is sent), one request 4 MB, one file 20 MB, one account what `storage_quotas` says, one team
200 MB, and the save's own rate limits. Storage policies do not hold the service role, so the route
measures the folder before each write and refuses when it cannot. The ceiling of the whole bucket is not
checked here. A record may refer only to the caller's own stored files. A team production gets
copies in the team's folder.

Parts wait as `part-<file>-<n>`. They go when the file is whole, and a day later when nobody finished
it, at the account's next upload. Any other file goes after 30 days in which no record named it (0181). So a
font that several graphics share stays while one of them is left, and deleting a graphic makes no room at once.

**Rollback.** Revert the code: both routes answer 404, and the CLI saves what fits one request.
Records with references stay readable, since the studio has always read them.

## 14. Reading productions: `GET /api/me/productions`

`noacg productions` (#4196) lets an agent see what the production page shows, instead of reading it off
the screen. It writes nothing (`api/_lib/me/productions.ts`).

- **Permission.** `productions:read`, its own line on the consent card. A key from before it is told to
  run `noacg login` again. It is not `graphics:read`, which chat connectors already hold: a grant made
  earlier does not start to answer what is on air.
- **Whose.** The account's own productions and those of the teams it is in now, the same rows the page's
  own policies answer (0063). Anything else is "not found".
- **The list** (no `id`): name, id, team, whether it is published, when an output was last open, and the
  names of the graphics on air. Newest first, 50 at most.
- **One production** (`?id=` with an id, or a name two productions do not share): its graphics with
  their fields, its rundown in order (cue id, label, graphic, texts, note, folder, the seconds after
  which it goes out), and what is on air. A field filled from production data is named, because its text
  in the cue is not the text that airs, and a cue with typed data says so instead of its plain texts. A
  text over 2,000 characters and a file are named, not sent.
- **On air** is what the server keeps for a published production: the last command each graphic got, the
  cue it was taken from, and the texts the output last reported, with the time. The merge of the row and
  its command head is the page's own (`control_live_cue_view`, `control_live_merged`, 0071). It covers
  graphics. Two things only the open production page knows, and every answer says so: a production that
  is not published, and clips and other server items played through NoaCG Bridge.
- **Never in the answer.** The control link, output URL and data key: whoever holds the control link
  can operate the show, so a read that answered it would be a way to play. The audience's join link
  appears only as the text of a Join card, which exists to show it on screen. A device
  cue's message, which can hold a password: only that the cue exists. Template code and files.

## 15. Playing a rehearsal, or a show on air: `/api/me/operate`

`noacg operate` lets an agent press the buttons of a production on the page the person has open: a rehearsal of
one that is not published, or a published one on air. The rules and why: `docs/work-specs/agent-operation/spec.md`. Where each is kept:

- **A person allows it, on the page.** The route can ask, press and stop, never allow. Allow is a
  database call that needs the person's own session (`agent_pass_allow`, migration 0182). No permission
  on a key grants it: asking needs `productions:read`, and `playout:operate` stays off every agent key.
- **The database decides each press.** `agent_pass_beat` hands a press to the page once, after checking
  the pass, the key, the people and that the production still is what the pass is for, in one transaction. So none is
  handed over after Stop, and none allowed for a rehearsal ever runs on air.
- **The page plays it** through the graphic verbs only (`src/control/agentOperate.ts`). Clips, devices,
  NoaCG Bridge and other systems are refused.
- **On air is another pass** (R15 to R24, migrations 0200 and 0201). The command asks for it in so many words
  (`--on-air`, `air` in the body), and it has functions of its own (`agent_air_*`), so a command, a page or a server
  from before it can neither ask, press nor allow one. It holds for one publication. Only the tab where Allow was
  pressed answers, and a press that has not arrived within 8 seconds, or at Stop, is given up.
- **An ask names its agent** (R25, migration 0204): `agent` in the body, one of the route's own list, shown before the name of
  the sign-in. It decides nothing. A database without `agent_ask_named` asks as before.
- **In a practice every cue** (`docs/work-specs/practice-run/spec.md` Q16 to Q18). A page that practises lets nothing
  out, so there the agent also takes clips, device cues and folders (`src/control/agentPractice.ts`), and reads what
  each press would have sent. Such a page names itself with its own kind of page id, so an ordinary page never
  continues its pass, and refuses every press that was made for a practice.
- **The record** (Setup, Agents…) keeps the time, the press and its outcome for 30 days, without texts.

**Rollback.** Revert the code: the route answers 404 and the page asks nothing. A pass for air is then refused
as published by the older route. The two tables and their
functions are used by nothing else and can stay.

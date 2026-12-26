# Add a playout system to NoaCG

This guide is for a developer who wants NoaCG to drive one more playout system, such as a graphics
server or a show controller. Video mixers go through Bitfocus Companion instead: see
[section 7](#7-what-is-wanted). It takes about ten minutes to read. The full Bridge reference
is `docs/BRIDGE.md`; this page is the short path through it.

## 1. How NoaCG reaches a playout system

NoaCG runs in a browser. A browser cannot open a raw TCP or UDP socket, and most playout systems
speak one (CasparCG's AMCP, vMix's TCP API, OSC over UDP). So NoaCG ships a small local program,
**NoaCG Bridge** (`noacg bridge` in the CLI, `cli/src/playout/`). It listens on `127.0.0.1` only,
requires a paired token, and turns a small JSON protocol from the page into the system's own
commands.

```
NoaCG page  --HTTP JSON-->  NoaCG Bridge  --adapter-->  CasparCG / vMix / OBS / OGraf server
(browser)                   (127.0.0.1)                 (studio network)
```

NoaCG's own graphics never travel through the Bridge as graphics. The playout system loads one
output page (`/output?production=<slug>`), and every take, update and out of a NoaCG graphic flows
to that page over NoaCG's command log. The Bridge only moves commands: put the output on air, take
it off, and play the system's own clips, stills and templates from the rundown.

An **adapter** is the part of the Bridge that knows one system. It takes a protocol action ("take
this item on this slot") and sends the commands that system needs.

## 2. The words of the protocol

The protocol is `cli/src/playout/protocol.ts`. It is copied byte for byte to
`src/control/playoutProtocol.ts` for the page, and a test in `cli/test/playout.test.mjs` fails if
the two differ. The words are deliberately not any one system's:

| Word | Type | Meaning |
|---|---|---|
| target | `Target` | which server: `{ adapter: 'casparcg', host, port }`, `{ adapter: 'vmix', port }` and so on |
| item | `ItemRef` | what to play: `{ kind: 'template' \| 'media' \| 'url', name }`; `url` is a web page, such as the NoaCG output |
| slot | `Slot` | where on the server: a CasparCG channel and layer, a vMix overlay, an OBS scene and source |
| verb | `PlayoutAction` | `take`, `update`, `next`, `out`, `pause`, `resume`, `clear`, `sequence` and a few more |
| error | `AgentError` | a refusal with a code and one sentence the operator can act on |

The adapter id list is `AdapterId`. What the Bridge build understands is `BridgeFeature`, and what
one target can do is `TargetCapability`. The page offers a control only when both say yes.

The HTTP routes (`/health`, `/status`, `/list`, `/act`, `/state` and the rest) are in
`cli/src/playout/server.ts` and described in `docs/BRIDGE.md` §3a. An adapter does not add routes;
the server reads the target and slot of each request (`readTarget`, `readSlot`) and hands it to the
adapter the target names. Those two functions know each adapter's shapes, so a new adapter adds its
own branch there; without one its target is read as a CasparCG host and port.

## 3. The interface to implement

`PlayoutAdapter` in `cli/src/playout/adapters/casparcg.ts`, shortened here:

```ts
export interface PlayoutAdapter<T extends Target = Target> {
  id: T['adapter'];
  capabilities(version?: string): { lists: ItemKind[]; thumbnails: boolean; verbs: PlayoutVerb[]; target: TargetCapability[] };
  status(target: T): Promise<AdapterResult<{ version: string }>>;
  list(target: T, kind: ItemKind, path?: string): Promise<AdapterResult<ListItem[]>>;
  thumbnail(target: T, name: string): Promise<AdapterResult<{ png: string }>>;
  act(target: T, action: PlayoutAction, context?: ActContext): Promise<ActResult>;
  // optional: renderers, channels, state, overlays, connect, scene, follow
}
```

The minimum useful adapter answers `status` (is the system there, and which version), refuses what
it cannot do in `capabilities`, and implements `act` for `take` and `out` of a `url` item. That is
enough to put the NoaCG output on air and take it off. Listing the system's own library, reading
state and running clips come after.

Rules every adapter keeps:

- **Refuse, never guess.** An action the system cannot honour returns an `AgentError` before
  anything is sent. A command with no answer is reported as uncertain and is never resent.
- **Never replace what another client put up.** Read the slot before a take that would cover it.
- **No secrets in the Bridge's files.** Read a system's password from the system's own settings
  at connect time, the way the OBS adapter does (`cli/src/playout/obsSettings.ts`).
- **Measured, not remembered.** Write down the system version you tested against, at the top of
  the adapter and the fake.

## 4. How the existing adapters do it

| System | Adapter | Talks over | Read this first |
|---|---|---|---|
| CasparCG | `cli/src/playout/adapters/casparcg.ts` (`createCasparcgAdapter`) | AMCP over TCP, `cli/src/playout/amcp.ts` | `casparLines` turns one action into AMCP lines; `slotReading` turns `INFO` into `SlotState` |
| vMix | `cli/src/playout/adapters/vmix.ts` (`createVmixAdapter`) | vMix TCP API, `cli/src/playout/vmixTcp.ts` | `functionLine` writes one vMix function; vMix answers `FUNCTION OK` to everything, so the adapter reads the XML back to confirm |
| OBS Studio | `cli/src/playout/adapters/obs.ts` (`createObsAdapter`) | obs-websocket 5, `cli/src/playout/obsSocket.ts` | the optional `connect` and `scene` methods; a browser source per output |
| OGraf server | `cli/src/playout/adapters/ograf.ts` (`createOgrafAdapter`) | the EBU OGraf HTTP API | the smallest adapter; `loadRequest` and `clearRequest` are plain request builders, easy to test |
| Lighting desk, show controller (OSC cue out) | not an adapter: `cli/src/playout/osc.ts` and the `/osc` route in `cli/src/playout/server.ts` | one OSC message per UDP datagram | `encodeOscMessage` and `destinationRefusal`. The page side is `src/control/oscSend.ts` and the cue model `src/model/controlCue.ts` (`OscControlV1`) |
| Media server, show controller, any web API (HTTP cue out) | not an adapter: `cli/src/playout/httpCue.ts` and the `/http` route in `cli/src/playout/server.ts` | one HTTP request per press, to the checked IPv4 address | `httpRequestProblem` and `HttpCueSender` (the OSC destination rule and rate limit). The page side is `src/control/httpSend.ts`, the editor `src/components/home/HttpCueEditor.tsx` and the cue model `src/model/controlCue.ts` (`HttpControlV1`) |
| Mixer, camera, router, anything Bitfocus Companion controls (Companion cue out) | not an adapter: `cli/src/playout/companion.ts` and the `/companion/` routes in `cli/src/playout/server.ts` | one press of a Companion button, after a look that it is still that button | `readCompanionPress` and `Companion`; the same address, send id and rate rules |
| Lighting desk, sound desk, any MIDI device (MIDI cue out) | not an adapter: `cli/src/playout/midi.ts`, `cli/src/playout/midiWorker.ts` and the `/midi` route in `cli/src/playout/server.ts` | one MIDI message to a MIDI output of the Bridge's computer | `encodeMidiMessage` (`cli/src/playout/midiMessage.ts`), and why the native driver runs in a process of its own. The page side is `src/control/midiSend.ts`, the editor `src/components/home/MidiCueEditor.tsx` and the cue model `src/model/controlCue.ts` (`MidiControlV1`) |
| OBS Studio's scenes (OBS scene change cue out) | not a verb of the adapter: `cli/src/playout/obsScene.ts` and the `/obs/scene` route in `cli/src/playout/server.ts` | obs-websocket 5 | `changeScene` in `cli/src/playout/adapters/obsLogic.ts`. The page side is `src/control/obsSceneSend.ts` and the editor `src/components/home/ObsSceneCueEditor.tsx` |
| Bitfocus Companion, Stream Deck | not an adapter: `companion-module/` | the NoaCG cloud, not the Bridge | `companion-module/src/protocol.ts` (`PANEL_VERBS`). A key press runs through the operator page exactly like a click there |

The adapters are registered in `cli/src/commands/bridge.ts`, in the `adapters: [...]` list passed
to the server. The page side of each system lives in `src/control/`: `playoutLink.ts` (every call
to the Bridge), `obsOutput.ts` and `vmixSetup.ts` (the per-system setup), and `serverVerbs.ts`
(which verbs a server cue offers).

Pick the closest existing adapter and copy its shape. A system that loads a web page into a
layer or input (most video mixers) is closest to vMix or OBS. A system with its own template
library and an HTTP API is closest to OGraf. A fire-and-forget cue to a device is closest to OSC,
which is a cue kind (`CueKind` is `'control'`), not an adapter. The HTTP, MIDI, Companion and OBS scene cues are the other
control cues: a new kind of control cue adds a record type to `ControlRecord`, a Bridge route behind a new
`BridgeFeature` word, and a branch in `src/control/controlSend.ts` `controlBlocker` and
`controlRowSummary` and in the page's `controlTake`.

## 5. Test without the device

You do not need the hardware to build most of an adapter. The Bridge tests run in Node against
fakes that answer the way the real system did on a recorded date:

| Fake | File | Used by |
|---|---|---|
| AMCP, one answer per line | `cli/test/_fakeCaspar.mjs` (`fakeCaspar`) | `cli/test/caspar.test.mjs` |
| CasparCG with layers and a clock | `cli/test/_fakeCasparServer.mjs` (`fakeCasparServer`) | `cli/test/runner.test.mjs`, `cli/test/state.test.mjs` |
| vMix TCP API | `cli/test/_fakeVmix.mjs` (`startFakeVmix`) | `cli/test/vmix.test.mjs` |
| obs-websocket 5 | `cli/test/_fakeObs.mjs` (`startFakeObs`) | `cli/test/obs.test.mjs` |
| OGraf server | `e2e/fixtures/ograf-server/server.mjs` | `cli/test/ograf.test.mjs`, `e2e/bridge-ograf.spec.ts` |
| OSC receiver | a UDP socket in the test | `cli/test/osc.test.mjs` |
| HTTP receiver | a local HTTP server in the test that records each request | `cli/test/http-cue.test.mjs` |
| MIDI driver | `cli/test/_fakeMidiWorker.mjs` | `cli/test/midi.test.mjs` |
| The whole Bridge, seen from the page | `e2e/_fakeBridge.ts` (`fakeBridge`) | `e2e/playout-cues.spec.ts`, `e2e/bridge-connect.spec.ts` |
| A Companion relay | `companion-module/src/__tests__/fakes.ts` | `companion-module/src/__tests__/*.test.ts` |

Each fake records what it was sent, so a test can assert the exact commands that reached the
system, and each takes a hook to answer with a refusal, silence or a dropped connection.

A new adapter brings a new fake: `cli/test/_fake<System>.mjs`, written from the system's
documentation and, wherever possible, from a capture of the real system. Say in its header which
version and which date the answers come from, and list what still needs a real device.

Run the Bridge tests:

```sh
cd cli
npm run build      # the tests import from dist/
node --test test/vmix.test.mjs
npm test           # all of them
```

From the repository root, `npx tsc --noEmit` and `npm run lint` cover the page side.

## 6. What done looks like

A first pull request for a new system is done when:

1. **The adapter.** `cli/src/playout/adapters/<system>.ts` implements `PlayoutAdapter`, with its
   `Target` and `Slot` shapes added to `cli/src/playout/protocol.ts` and copied to
   `src/control/playoutProtocol.ts`, its id added to `AdapterId`, its target and slot read in `readTarget`, `readSlot` and
   `targetLabel` (`cli/src/playout/server.ts`), and the adapter registered in
   `cli/src/commands/bridge.ts`. Any new `BridgeFeature` word goes in `BRIDGE_FEATURES` (`cli/src/playout/server.ts`), which `/health` reports.
2. **Tests against a fake.** A fake in `cli/test/` and a test file beside it that covers
   `status` (found, not running, wrong program answering), `take` and `out` of the output URL,
   every refusal, and a dropped connection. `npm test` in `cli/` passes.
3. **The page, if it needs a control.** A setup section and the calls in `src/control/`, with a
   Playwright spec that uses `e2e/_fakeBridge.ts`. A first pull request may stop at the Bridge and
   say so.
4. **The docs.** A section in `docs/BRIDGE.md` (operator steps and the adapter's verbs), a section
   in `docs/PLAYOUT_INTEGRATION.md` (the system list operators read), and an entry under
   `## Unreleased` in `cli/BRIDGE_CHANGELOG.md`. If the system renders HTML in its own browser
   engine, a measured row in `docs/PLAYOUT_COMPATIBILITY.md` and `PLAYOUT_ENGINES` in
   `src/validation/engineSupport.ts` (`scripts/engine-table.test.mjs` keeps them in step).
5. **What still needs the device**, listed in the pull request: the checks that only a real system
   can answer. A maintainer with the device runs them before a Bridge release.

A Bridge release is a maintainer's step: it moves `bridgeVersion` in `cli/package.json` and
turns the Unreleased notes into a version (`cli/BRIDGE_RELEASE.md`).

## 7. What is wanted

**Mixers go through Bitfocus Companion.** Companion already has modules for most mixers, and their
authors keep up with new firmware. So NoaCG presses Companion buttons instead of talking to each
mixer itself: today with an HTTP cue, and later with a cue of its own
([#4218](https://github.com/NoaCG/NoaCG-Studio/issues/4218)). CasparCG, OBS and vMix stay direct,
because they put NoaCG's graphics on air and the operator must see their real state. Please ask on
an issue before you build a direct adapter for another mixer.

- **Test your mixer through Companion.** No code needed.
  [#4220](https://github.com/NoaCG/NoaCG-Studio/issues/4220)
- **Share the setup for your equipment**, so that others can start from it:
  [SHARE_A_SETUP.md](SHARE_A_SETUP.md).
- **vMix: finish what can be tested without vMix** (trim, fades, clip endings, level).
  [#3150](https://github.com/NoaCG/NoaCG-Studio/issues/3150)

On hold for the reason above: a direct adapter for Blackmagic ATEM
([#3152](https://github.com/NoaCG/NoaCG-Studio/issues/3152)) and for TriCaster, Ross and Vizrt
([#3153](https://github.com/NoaCG/NoaCG-Studio/issues/3153)).

Questions go on the issue. Open a draft pull request early; a maintainer will say what a real
device check needs.

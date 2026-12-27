# NoaCG Studio

**Create live graphics and run the show from your browser.** NoaCG Studio is a free,
open-source broadcast graphics editor and playout system for live shows and streams.
Make a lower third, cue it in NoaCG Playout and take it live in OBS or on CasparCG.
Change the name while it's on air, then take it out. No export needed.

[Open the studio](https://noacg.studio/app#/new) · [Set up playout](https://noacg.studio/docs#dashboard) · [Create with Claude Code or Codex](https://noacg.studio/docs#agent-install) · [Contribute](CONTRIBUTING.md)

NoaCG is in beta. Try the editor without an account. Publishing a live output URL needs
a free account.

**Want to help?** [Test a lower third on vMix or another system](CONTRIBUTING.md#test-playout)
or [pick an issue](https://github.com/NoaCG/NoaCG-Studio/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).
Pull requests are welcome, including work with a coding agent.

![NoaCG Playout: preview and program monitors with a lower third on air, the Take, Update and Out buttons, and a cue rundown](docs/images/playout.png)

## 1. Make a graphic

- **From a template.** Pick a design from the library, one graphic or a whole kit, and set its
  text, colours, logo and motion.
- **From your own SVG.** Draw it in Illustrator or any tool that saves SVG, name the layers and
  keep text as text. Text layers become fields the operator edits. No AI is involved. PNG, JPEG,
  `.html` and `.zip` files import too. [Prepare your file](https://noacg.studio/docs#svg).
- **With the NoaCG plugin for Claude Code or Codex.** Ask for a graphic in plain language.
  The agent builds it and uses the NoaCG CLI to check it in a browser. Ask it to save the
  graphic to your library, then add it to your rundown in NoaCG Playout.
  [Set up your agent](https://noacg.studio/docs#agent-install).

> Make a scoreboard for NoaCG with home and away teams, scores and a game clock.
> Show me a preview and test a score change while the clock runs.

![The template library: live previews of lower thirds with search and style filters](docs/images/browse.png)

## 2. Run the show with NoaCG Playout

Arrange graphics in show order in the rundown. Check the next cue in **Preview**, press
**Take** to put it on air and watch **Program** to see what's live. Use **Update** to
change a name or score and **Out** to clear the graphic.

- **[CasparCG](https://noacg.studio/casparcg)**. Connect your server with
  [NoaCG Bridge for Windows](https://noacg.studio/tools#bridge). Cue the server's clips
  and your graphics from the same rundown.
- **[OBS Studio](https://noacg.studio/docs#obs)**. Add the production's output URL as a
  browser source. Put the control panel in a Custom Browser Dock to run the show inside OBS.
- **[vMix](https://noacg.studio/docs#vmix)**. Use a Web Browser input or connect through
  NoaCG Bridge. We regularly use OBS and CasparCG. We need operators to test vMix and
  other setups in rehearsal and [share what happens](CONTRIBUTING.md#test-playout).

### Optional exports

Download a standalone graphic to run without NoaCG. HTML templates include fonts and images.
Packages for vMix, SPX Graphics and LiveOS still need testing on those systems. Each graphic can
also be exported as a validated [EBU OGraf](https://ograf.ebu.io/) package. Playing OGraf
packages made elsewhere is planned.

## Free and open source

Everything in the studio is free, and there is no paid edition. The source is open under
AGPL-3.0 and this repository is the whole product, so you can host it yourself. You need a free
account only for what the hosted service runs for you, such as publishing an output URL, saving
from the CLI or running AI.

## The NoaCG CLI and NoaCG Bridge

The NoaCG CLI and MCP server are published to npm as
[`@noacg/cli`](https://www.npmjs.com/package/@noacg/cli). It makes a graphic package (one folder
that is an EBU OGraf graphic and a SPX/CasparCG template), checks it against the same gate the
studio uses, takes screenshots, and saves it to your NoaCG library with a scoped agent key
(`noacg login`).

```bash
npx @noacg/cli scaffold --type scoreboard --design neutral --name "Football scoreboard" --out ./football-scoreboard
npx @noacg/cli validate ./football-scoreboard --screenshots ./shots
npx @noacg/cli save ./football-scoreboard
```

In Claude Code, the plugin adds the `/noacg:graphic` skill. Type this in a Claude Code session (2.1.275 or later):

```text
/plugin install noacg --marketplace NoaCG/NoaCG-Studio
```

For Codex, run these two commands in a terminal.

```bash
codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli
codex plugin add noacg@noacg-studio
```

[Plugin setup](https://noacg.studio/docs#agent-install) · [Optional MCP plugin](cli/plugin-mcp/README.md) · [CLI reference](docs/AGENT_CLI.md)

NoaCG Bridge is one program that connects NoaCG Playout to CasparCG, vMix, OBS and other equipment. It has its own version number and its own Windows download on
[noacg.studio/tools](https://noacg.studio/tools#bridge), with Node inside, so the playout
machine needs nothing installed. Its code lives in the CLI package as `noacg bridge`. How it
works: [`docs/BRIDGE.md`](docs/BRIDGE.md).

## Run it locally

You need [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/) 24 (the version in
[`.nvmrc`](.nvmrc)).

```bash
git clone https://github.com/NoaCG/NoaCG-Studio.git
cd NoaCG-Studio
npm install
npm run dev
```

Open the address the dev server prints, usually <http://localhost:5174/>. The landing page is at
`/` and the studio at `/app`. Another checkout of the repository on the same machine gets its own
port; `node scripts/dev-port.mjs` prints this one's (see [`docs/DEV_PORTS.md`](docs/DEV_PORTS.md)).

You need no `.env` file and no account: you can make, preview and export graphics straight away.
Accounts, sync, published output URLs and AI are optional services, each switched on by the
variables in [`.env.example`](.env.example).

`npm run build` is the full check CI runs: the repository's checks, typecheck, lint, the unit
suites and a production build into `dist/`.

## Contributing

Bug reports, ideas and pull requests are welcome. [`CONTRIBUTING.md`](CONTRIBUTING.md) says how a
change gets from your fork to `main`, and [`ROADMAP.md`](ROADMAP.md) says where the project is
going. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems
privately as [`SECURITY.md`](SECURITY.md) describes.

## Documentation

User guides are at [noacg.studio/docs](https://noacg.studio/docs). For working on the code:

| Doc | What it covers |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Layers, allowed import edges, the repository map |
| [`docs/GOALS.md`](docs/GOALS.md) | Direction and the current state of each outcome |
| [`docs/SPX_TEMPLATE_FORMAT.md`](docs/SPX_TEMPLATE_FORMAT.md) | The SPX template contract |
| [`docs/OGRAF.md`](docs/OGRAF.md) | The EBU OGraf export |
| [`docs/STATE_MACHINE_SCHEMA.md`](docs/STATE_MACHINE_SCHEMA.md) | What a graphic is: states, transitions, controls |
| [`docs/CLOUD_PLAYOUT.md`](docs/CLOUD_PLAYOUT.md) | Productions, the output page and playout |
| [`docs/README.md`](docs/README.md) | The map of everything else in `docs/` |

[`AGENTS.md`](AGENTS.md) and [`.agent-workflows/`](.agent-workflows) hold instructions for AI coding
agents that work in this repository. You do not need them to contribute.

## License

**AGPL-3.0**, see [LICENSE](LICENSE). Graphics you make and export are yours, with no licence
obligations attached. The copyleft applies to NoaCG Studio itself: if you offer a modified version
of the app as a network service, publish your changes under the same licence.

The bundled fonts are under the SIL Open Font License (`src/assets/OFL.txt`, copied into every
export). GSAP and the Lottie player are bundled too, so an export never fetches anything from a
CDN. GSAP is a separately licensed third-party component under the
[GSAP Standard License](https://gsap.com/standard-license), not AGPL-3.0 or Apache-2.0. GSAP has
confirmed in writing that NoaCG's broadcast use, including bundling it in exports, is covered.

The `cli/` package is **Apache-2.0**, so it can be installed into anyone's toolchain. It is a
client for any NoaCG deployment; [`docs/AGENT_CLI.md`](docs/AGENT_CLI.md) gives the reasoning.
NoaCG Creator in `creator/` is **Apache-2.0** too, with the copy of Studio's code in `creator/src/shared/`.

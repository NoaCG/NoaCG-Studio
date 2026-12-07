# NoaCG Studio

NoaCG Studio makes live broadcast graphics for shows and streams: lower thirds, scoreboards,
tickers, title cards and more. Make them from a template, from your own SVG, or with your AI
coding agent. Then play them from a browser source, run them through NoaCG Playout and NoaCG
Bridge to CasparCG, or export them as HTML templates.

It is free and open source, and it runs in your browser. You need no account to make and export
graphics. NoaCG is in beta.

**Who it is for:** anyone in a live production who needs a professional graphic on air quickly
without a graphics developer: small production teams, broadcasters, streamers and event crews.

**Try it:** open [noacg.studio/app](https://noacg.studio/app) in a browser. Nothing to install.

**[noacg.studio](https://noacg.studio)** (the app) · **[Docs](https://noacg.studio/docs)** ·
**[Tools](https://noacg.studio/tools)** (NoaCG Bridge, the Companion module and the NoaCG CLI)

## 1. Make a graphic

- **From a template.** Pick a design from the library, one graphic or a whole kit, and set its
  text, colours, logo and motion.
- **From your own SVG.** Draw it in Illustrator or any tool that saves SVG, name the layers and
  keep text as text. Text layers become fields the operator edits. No AI is involved. PNG, JPEG,
  `.html` and `.zip` files import too. [Prepare your file](https://noacg.studio/docs#svg).
- **With your AI coding agent.** Ask Claude Code or Codex for a graphic "for NoaCG". The agent
  builds it, and the NoaCG CLI checks it in a live playout test and saves it to your library.
  Saving needs a free account. [Set up your agent](https://noacg.studio/docs#agent-install).

![The template library: live previews of lower thirds with search and style filters](docs/images/browse.png)

## 2. Play it or export it

NoaCG Playout is the operator page: a cue rundown, preview and program monitors, and Take, Update
and Out on the keyboard. You can change names and scores while a graphic is on air.

- **CasparCG with NoaCG Bridge.** NoaCG Bridge is a small Windows program on the playout machine.
  It connects NoaCG Playout to your CasparCG server and cues the server's clips from the same
  rundown. This is the main production setup.
- **OBS and browser sources.** Load a production's output URL as a browser source and the
  graphics play straight from NoaCG. Publishing an output URL needs a free account.
- **Export.** Download graphics as HTML templates for OGraf, CasparCG, SPX Graphics, H2R Graphics,
  LiveOS, OBS and vMix. They carry their own fonts and images and keep working without NoaCG. The
  vMix, SPX Graphics and LiveOS packages are not yet tested on those systems.

![NoaCG Playout: preview and program monitors with a lower third on air, the Take, Update and Out buttons, and a cue rundown](docs/images/playout.png)

Every graphic also exports as an [EBU OGraf](https://ograf.ebu.io/) package, validated on
export. Playing OGraf packages made in other tools is not built yet. Also in beta: making a
graphic with AI in the browser, and a workspace for rendered video.

## Free and open source

Everything in the studio is free, and there is no paid edition. The source is open under
AGPL-3.0 and this repository is the whole product, so you can host it yourself. You need a free
account only for what the hosted service runs for you, such as publishing an output URL, saving
from the CLI or running AI.

## The NoaCG CLI and NoaCG Bridge

The NoaCG CLI and MCP server is published to npm as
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

Codex and the optional MCP plugin: [`cli/plugin/README.md`](cli/plugin/README.md) and
[`cli/plugin-mcp/README.md`](cli/plugin-mcp/README.md). The full account:
[`docs/AGENT_CLI.md`](docs/AGENT_CLI.md).

NoaCG Bridge is a separate product for a different person: the operator who connects NoaCG
Playout to CasparCG or vMix. It has its own version number and its own Windows download on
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

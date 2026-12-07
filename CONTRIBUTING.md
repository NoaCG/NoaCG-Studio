# Contributing to NoaCG Studio

Thanks for looking. NoaCG Studio is free and open source under AGPL-3.0, built so that anyone
making a live production can have professional broadcast graphics without paying for them.
Bug reports, ideas and code that serve that are all welcome.

You do not need to read `AGENTS.md` or `.agent-workflows/`. They are instructions for the AI
coding agents that also work in this repository. People need only this file; the house rules
below are the ones a reviewer will hold your change to.

## Reporting a bug or asking for something

Open an issue and pick a form:

- **Bug report**: something does not work as it should. The graphic you were making and the
  system you were playing it on are usually the two facts that matter most.
- **Feature request**: something you want NoaCG to do.
- **Playout system request**: you want NoaCG to work with a playout or streaming system it does
  not support yet. [Adding a playout system](docs/playout/ADD_A_PLAYOUT_SYSTEM.md) explains what
  that takes.

Security problems do not go in a public issue: see [`SECURITY.md`](SECURITY.md).

[`ROADMAP.md`](ROADMAP.md) shows where the project is going, which helps you see whether an idea
fits now or later.

## Getting it running

You need Git and Node.js 24 (the version in `.nvmrc`).

```bash
git clone https://github.com/<your-account>/NoaCG-Studio.git
cd NoaCG-Studio
npm install
npm run dev
```

Open the address the dev server prints, usually <http://localhost:5174/>. The landing page is at
`/` and the studio, where most work happens, is at `/app`.

You need no account, API key or `.env` file to make, preview or export a graphic. Accounts, cloud
sync and hosted AI are optional services that the rest of the studio does not depend on.

## Checking your change

```bash
npm run build
```

This is the same check CI runs: typecheck, lint, the dependency rules, the unit suites and the
production build. If it passes on your machine, CI will very likely pass too. Fix lint problems
rather than adding `eslint-disable` comments.

For a change to something a user sees or does, add or update a Playwright spec under `e2e/` and
run the specs your change touches:

```bash
npm run test:e2e:affected
```

## Sending a change

1. Fork the repository and create a branch from `main`.
2. Make the change, with a test where the behaviour can be tested.
3. Run `npm run build` until it passes.
4. Open a pull request against `main`. Say what changed and why, for someone reading it later
   with no other context. If it fixes an issue, also write `Closes #<number>` on its own line in
   a commit message, so the issue closes when the change lands.
5. CI runs on your pull request. On your first pull request a maintainer has to approve the run
   first; that is a GitHub safety rule for forks, not a judgement on your change.
6. A maintainer reviews it. When it is ready, the maintainer queues it with `/queue-merge`. That
   brings your commits up to date with current `main` on a branch in this repository, and
   GitHub's merge queue runs CI on the combined result and merges it. Your commits keep your
   name, and the maintainer links the landing from your pull request. This is the only way
   anything lands on `main`, for maintainers too, so you never need to merge or rebase for the
   landing yourself.

Write commit messages as plain sentences that explain the change. Please do not add
`Co-Authored-By` trailers for AI tools.

## What good looks like here

A few house rules worth knowing before you write much:

**The code is the source of truth.** Every visual, AI or block action produces real, readable,
commented HTML, CSS and JavaScript. Nothing may hide behind an internal model the user cannot see
or edit.

**Generated code is read by users.** Prefer obvious code over clever code, and comment it. A
template a user opens should be something they can understand and change.

**No runtime dependencies in what we export.** GSAP and the Lottie player are bundled, exports
use relative paths, and exported templates never load from a CDN or call home.

**No playout system is required.** SPX, CasparCG, OGraf, OBS, vMix and the rest are export
targets, all equal. Nothing in the core may assume one of them.

**Every saved format carries a version**, and a breaking change ships its migration in the same
pull request. Saved templates are user data.

## Labels

Maintainers label issues and pull requests so they are easy to find:

- **Type**: `bug`, `enhancement` or `documentation`. The issue forms set this for you.
- **Area**: `area: <name>`, for example `area: playout`.
- **Priority**: `P1` to `P3`, set by maintainers.

## Conduct

[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) applies to every space in this project.

## Licence

By contributing you agree that your contributions are licensed under the
[GNU AGPL-3.0](LICENSE), the same licence as the project. Contributions to the `cli/` package are
under Apache-2.0, that package's licence.

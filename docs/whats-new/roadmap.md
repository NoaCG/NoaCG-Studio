# Roadmap wording

The public roadmap page (`/roadmap`) is built from this file and `docs/GOALS.md` together.
GOALS decides WHERE each item stands: an outcome marked (now) shows under Now, (next) under Next,
(later) under Later, so changing a priority in GOALS moves the item on the next build and nobody
copies anything. This file only says it in plain words for a visitor.

`node scripts/roadmap.mjs --check` (part of `npm run build`) fails when the two disagree:

- every outcome in GOALS has a `## <number>. <title>` entry here, with the title exactly as GOALS
  writes it, and no entry names an outcome GOALS does not have. When an outcome is renamed,
  re-read its wording below before you copy the new title;
- an item may name its column (`### next: ...`) only when its outcome's heading in GOALS names
  that priority too, as outcome 6's "next milestone" does;
- an item holds one or two bullets, and every bullet passes the same plain-words check as the
  What's new notes (`docs/whats-new/README.md`).

The page reads as a progression, Now to Next to Later, and within a stage in the order of this file:
put what a visitor should read first at the top. Each item is one big capability a
visitor would recognise, never a small fix. Say what it will let them do, in a single short line.
The landing page shows each Now item with its first bullet only, so make the first bullet the one
line that says the item best.

No competitors, partners, customers or shows, no people, no dates or promises, and nothing that
claims more than the current state in GOALS: what is already built belongs in What's new.

## 2. Agentic creation: the agent door

### Whole shows with your AI agent

- Ask for a show and get the graphics, the rundown and the data, ready to practise and run.
- The same result from Claude Code, Codex and Antigravity, from a short request.

### next: Your agent and your equipment

- Ask your agent to change a show you already have.
- It finds your clips and scenes, and prepares the Companion buttons for your mixer.

## 7. Data and automation

### Graphics filled from a sheet

- Fill a bracket, a line-up or a results table from one spreadsheet, with rows ready to type in.
- See which values arrive, and which do not, before the show.

## 1. Create: own designs, templates and brands

### Graphics made for your kind of show

- Sets that belong together, for more sports and events, each filled from one sheet.
- Make a brand once and apply it across a whole production.

## 5. Production, rundown and playout

### Shows tested on real equipment

- Clips and audio that play reliably from the rundown on CasparCG and vMix.
- Mixers through Bitfocus Companion, from the same rundown as your graphics.

## 6. Standards and interoperability: OGraf and EBU

### OGraf, the open standard

- Every graphic you export plays in other OGraf players, and theirs play in NoaCG.

### next: NoaCG as an OGraf server

- Let other systems control NoaCG's output through the OGraf Server API.

## 4. Behaviour and control

### Controls for any graphic

- Quiz, score and clock controls that work on any graphic, even one you drew yourself.

## 3. Editor

### The editor

- Restyle and animate the parts of an imported design without rebuilding it.

## 8. Later

### Stingers

- Transitions made to match your show, triggered from the rundown.

### SDI and NDI

- Send graphics to SDI and NDI through an OGraf server, without another playout program.

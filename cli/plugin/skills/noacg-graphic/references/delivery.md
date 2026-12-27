# What a save can refuse, and the other ways to deliver

## When the save refuses

- **Refused (403): the key may not make productions, or may not add to one.** It was made without
  that line (an older login). Nothing was saved. Ask the user: run `noacg login` again and allow
  it in the browser, or save library-only without `--production`.
- **Refused, nothing saved, for the production named**: several of theirs share the name (the
  refusal lists the ids: ask which one), the id is not one of theirs (a team production of a team
  they are not in reads the same), the deployment cannot add to that team production as it is
  stored (they add it in the studio), a layer you gave is taken, or its last cue is timed to take the next
  one by itself (a cue added after it would air on its own: offer `--first`).
- **`no-production`** (the `reason` in `--json`): the deployment is too old to make a production.
  When it says the graphics were saved, report their links and say no production was made;
  when it says nothing was saved, offer the library-only save or the package below.

## A package the user installs

**Pending packages** are the older route, only when the user asks for a file or an Install:
`noacg pack ./a ./b --name "…" [--rundown …] --save` sends a package that WAITS on Home →
Productions until the user presses **Install**. Report it as pending Install, never as installed
or as a production. `--out ./show.noacgpack.json` writes it as a file to import on Home →
Productions → **Import a package**; `--out ./show` writes the folder of step 5.

## Without an account, and other playout programs

`noacg pack ./opener ./name-strap --name "<the show>" --out ./show` writes the show to a folder that runs from the user's
own computer.
An account is only needed to control the show from another computer or to keep it in NoaCG. For
CasparCG, SPX or an OGraf renderer, deliver the package folder itself: it goes into their
templates folder as it is. Zipped, it imports through the studio's Import door later. A whole show
for SPX, with its rundown ready: the same `noacg pack` with `--for spx --out show.zip`.

# Graphics into a production

**Into a production the user already has**, when they name it (or it is the one open): add the
graphics to it in the same save. Each becomes one new cue at the end of its rundown, Off;
nothing is taken, published or put on air:

```
noacg save ./name-strap --production "Morning Show"
```

`--production` takes the production's name or its id. `--first` puts the new cues at the top
instead. When the user named no production and none is open, ask once: "Add these to a rundown,
or create a new production with a rundown?" Save to the library alone only when they want just
the graphics.

**A new production**, when the user asks for one (a show, a running order, "set it up to run"):
name it in the same save. A name that is not one of their productions makes it: the graphics,
the production, its layers and its rundown arrive together, ready to open, with no Install step.
Ask with the brief where it goes on air (OBS, vMix, a browser or CasparCG) when the user has not
said, and pass it as `--player`:

```
noacg save ./opener ./name-strap ./scorebug ./endboard --production "Friday Fight Night" \
  --rundown ./rundown.json --layer 10 --player obs
```

- `--rundown` (optional) is a JSON list of cues in show order, each naming a graphic by the name
  it is saved under: `[{ "graphic": "Name strap", "label": "Anna - host", "values": { "f0": "Anna Virtanen" } }]`.
  Write one when the brief describes a running order; the values are sample content the
  operator edits on air. `"duration": 8` on a cue takes its graphic out by itself after 8 seconds:
  only when the user asked for timing. To hand the operator folders and pins too, write it as
  `{ "cues": [ … ], "folders": [{ "name": "Breaks", "cues": ["Sponsor", "Halftime"], "mode": "together" }],
  "pins": [{ "cue": "Sponsor" }, { "folder": "Breaks" }, { "graphic": "Scorebug" }] }`: labels must be unique (a label two cues
  share is refused, naming both), `mode` is `manual` (One by one, the default) or `together`, and pins
  show in that order above the live controls. A graphic pin keeps that graphic's own buttons (a score, a
  clock) on screen whatever is selected. `noacg validate --rundown` checks it; `pack` takes it too.
- Values several graphics share (a score, a team name) go in the same object, for `save` and a new
  production only: `"data": { "match": { "home": 0 } }`, and which field follows which value,
  `"bindings": { "Scorebug": { "f1": "match.home" }, "Result": { "f0": "match.home" } }`.
- Lights, sound, a mixer, a clip or a Google Sheet in the same show: read `references/show.md`. Such cues
  arrive locked, and testing or allowing them is the user's part, never yours.
- `--layer 10` puts the first graphic on playout layer 10 and counts up (back to front, so list
  full-frame backgrounds first and bugs and tickers last), or give each one: `--layer 10,12,20`.
- `--player` is `obs`, `vmix`, `browser` or `casparcg`; the save then prints the steps to air for
  that player (every route without it), and `--json` carries them as `nextSteps`.
- `--plan` (MCP `"repeat": "plan"`) says what the save would do and saves nothing: the layers, where
  the new cues go, what is there already and the storage used. Show it to the user before adding to
  a production they run.
- `already-there` in `--json`: an earlier save put this graphic in the production. Ask the user, then
  run the save again with `--update` (the one there gets this version, its cues stay) or `--again` (a
  second one, as new). `blocked` means someone changed it in the studio: never work around that.
- As the MCP tool: `{ "command": "save", "paths": [ … ], "production": "…", "rundown": [ … ] }`.
  It adds to an existing rundown at the end only; `--first` is the terminal's.
  It takes no player: its steps name every route, and your report keeps the user's.

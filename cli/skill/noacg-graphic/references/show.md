# A whole show: lights, sound, mixer, clips and Sheets

For a new production made with `noacg save --production <name> --rundown show.json`. Beside graphics, the
rundown can hold what the rest of the show needs. You prepare it. **Nothing you deliver here reaches a light, a sound desk
or a mixer until the user has tested or allowed it in the production**, and you cannot unlock it.

```json
{
  "cues": [
    { "graphic": "Winner", "label": "Winner", "values": { "f0": "Anna" } },
    { "label": "Winner lights", "osc": { "device": "Lighting desk", "address": "/cue/go", "args": ["main", 5], "out": { "address": "/cue/off" } } },
    { "label": "Applause", "midi": { "type": "show", "show": { "format": "sound", "command": "go", "cue": 12 } } },
    { "label": "Wide shot", "companion": { "address": "192.168.1.20:8000", "page": 1, "row": 0, "column": 2, "name": "Wide", "pageName": "Cameras" } },
    { "label": "Stream marker", "http": { "method": "POST", "url": "http://192.168.1.50/api/mark" } },
    { "label": "Sponsor film", "clip": { "name": "Sponsor film, 20 s" }, "note": "After the first round" }
  ],
  "folders": [{ "name": "Winner moment", "mode": "together", "cues": ["Winner", "Winner lights", "Applause"] }],
  "devices": [{ "name": "Lighting desk" }],
  "sheets": [{ "name": "results", "link": "https://docs.google.com/spreadsheets/d/…/edit#gid=0", "shape": "values" }],
  "bindings": { "Winner": { "f1": "sheet.results.values.score" } }
}
```

## What each row holds

A row is one of these, with a `label` and, if useful, a `note` for the operator. Nothing else goes beside it.

- `graphic`: a graphic of this save, as always.
- `osc`: `device` (one of `devices`), `address`, `args` (a text, a whole number, or `{ "f": 0.5 }` for a decimal)
  and `out`, sent when the cue goes out. Lights that must go off again need `out`.
- `midi`: `type` `note-on`, `note-off`, `control` or `program` with `channel`, `data1` and `data2`; or `show` for MIDI Show
  Control, with `show`: `command`, `cue`, `list`, `device`, `format`. Leave `port` out: the user picks the output.
- `companion`: a button of Bitfocus Companion, which is how a mixer (ATEM and others) is reached. Run
  `noacg companion --address <host:port>` and copy a button exactly as it is listed. It presses nothing. If the button
  you need is not there, tell the user which one to make; do not guess a place.
- `http`: `method`, `url`, `body`. Never a user name, password or key in the address.
- `clip`: a place for a film or a sound (`"kind": "sound"`). Say in `name` what is wanted and how long. The user
  chooses the file from their own playout server. You send no file.

## Ask, do not invent

A wrong number on a real desk does something real. Take addresses, cue numbers, notes and buttons from the user or from
their documents. If they do not know a device's network address, leave `host` out: they fill it in once. If they do
not know the message itself, leave the row out and say so in the report.

A mixer cut, a light and a graphic that belong to one moment go in one folder with `"mode": "together"`. A clip
without its file cannot be taken yet, and holds such a folder until it has one, so keep it as a row of its own unless asked.

## A Google Sheet

`link` is the address of the tab, which ends in `gid=` and a number. The Sheet must be shared with "Anyone with the
link". `shape` says how it is read:

| `shape` | The tab | A field follows |
|---|---|---|
| `values` | a name in column A, its value in column B | `sheet.<name>.values.<name in column A>` |
| `lines` | a ticker's lines | `sheet.<name>.lines` |
| `schedule` | time and programme | `sheet.<name>.lines` |
| `credits` | roles and names | `sheet.<name>.lines` |
| `standings` | a table with headings | `sheet.<name>.rows` and `sheet.<name>.headers` |

Every sheet needs a field that follows it. Other sources (a news feed, a file, a service with a key) are connected in
the studio.

## Check, save, report

1. `noacg save … --plan` checks every row and saves nothing. Show the user the plan when it holds device cues.
2. Save. These rows come with a NEW production only: an existing one gets them in the studio.
3. The save lists what is left for the user (`leftToDo` in `--json`). Put it in your report as it is: which cues are
   locked, which clips need a file, which device needs an address. In the production, "Review…" over the rundown shows every locked message and
   allows them together, and Send test on a cue tries one. Say that a test really moves the light or the mixer.

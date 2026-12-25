# A whole show: lights, sound, mixer, clips and Sheets

For a new production made with `noacg save --production <name> --rundown show.json`. Beside graphics, the
rundown can hold what the rest of the show needs. You prepare it. **Nothing you deliver here reaches a light, a sound desk
or a mixer until the user has tested or allowed it in the production**. That is theirs to do: never press Send test, Review or
Allow yourself, also when you can use their browser.

```json
{
  "cues": [
    { "graphic": "Winner", "label": "Winner", "values": { "f0": "Anna" } },
    { "label": "Winner lights", "osc": { "device": "Lighting desk", "address": "/cue/go", "args": ["main", 5], "out": { "address": "/cue/off" } } },
    { "label": "Applause", "midi": { "type": "show", "show": { "device": "3", "format": "sound", "command": "go", "cue": "12", "list": "1" } } },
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

A row is one of these, with a `label` and, if useful, a `note` for the operator. Only a
`graphic` takes `values` and `duration` as well.

- `graphic`: a graphic of this save, as always.
- `osc`: `device` (one of `devices`), `address`, `args` (a text, a whole number, or `{ "f": 0.5 }` for a decimal)
  and `out`, sent when the cue goes out. Taken with its folder, it goes out when the whole folder is taken off,
  not when only the graphic beside it is; taken on its own, it goes out with Out on that cue. Only `osc` has `out`: a light run another way needs a second cue to go back, as a row of its own.
- `midi`: `type` `note-on`, `note-off` or `control` with `channel`, `data1` (note or controller) and `data2` (velocity or
  value); `program` with `channel` and `data1`. Or `show` for MIDI Show Control: `command` is go, stop or resume, `format`
  is lighting, sound or all. Write `cue` and `list` as texts, exactly as the desk shows them ("12.10" is not "12.1").
  Left out, `cue` means the desk's next cue, `device` every device and `format` lighting: ask before you leave one out.
  Leave `port` out: the user picks the output.
- `companion`: a button of Bitfocus Companion, which is how a mixer (ATEM and others) is reached. Run
  `noacg companion --address <host:port> --json` and copy `page`, `row`, `column`, `name` and `pageName` as they are, with
  the `address` as the studio computer reaches it. The command presses nothing. For a button whose text changes by
  itself (a timer, a tally) or is empty, add `"anyName": true`. A button that is not there is one the user makes.
- `http`: `method`, `url` and `body`, a text; a JSON object or list goes as `application/json`. Never a user name, password or key in the address. A cue has no place for a
  login, in the studio either: a device that asks for one refuses it. Ask the user for another way
  to reach it, such as a Companion button.
- `clip`: a place for a film or a sound (`"kind": "sound"`). Its `name` says what is wanted and how long, and is only words. The user
  chooses the file from their own playout server. You send no file.

## What only the user knows

A wrong number on a real desk does something real, so addresses, cue numbers, notes and buttons come from the user or
their documents. A `host` is as the studio computer reaches it (`127.0.0.1` is that computer). Unknown, it is left out and
the user fills it in with the port (8000 unless you give `port`). Any other missing message, button or Sheet tab is left
out and named in a `note` and in your report: it is added later with "+ Add", or a Sheet with "Connect data…".

A folder with `"mode": "together"` holds what belongs to one moment. It takes nothing, **its graphic included**, until every
device cue in it is tested or allowed and every clip has its file.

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

A name in column A may have spaces: `sheet.results.values.Winner score`. Write a dot in it as a space; a name of digits
only cannot be followed. A row arrives as one line, and the graphic must read it: `10:00 | News` in a `schedule`; in `credits`
`Camera | Anna Virtanen`, a name alone, `Camera:` for a role alone, `# Heading`, or an empty line; in `lines` the text, or
heading, tab, text. In `standings` the first row is the headings; `headers` leaves out the first of them, the name
column. Until the Sheet has been read, the cue is not taken, and text of yours in a followed field never goes out: leave it out
of `values`, or give `""` for a cue that may go out with that field empty. The save does not open the
Sheet: `noacg sheet <graphic> --check "<link>"` does, and names what does not arrive (`references/values.md`). A list goes on the field where the graphic draws it. A picture or a
hidden field cannot follow a Sheet, and every sheet needs a field that follows it. Other sources (a news feed, a file, a
service with a key) are connected in the studio.

## Save, and what is left

- `noacg save … --plan` checks every row and saves nothing. It prints labels only: show the user each device message too.
- These rows come with a NEW production only; an existing one gets them in the studio.
- The save counts what is left for the user (`leftToDo` in `--json`); name them from your rundown: locked cues, clips without a
  file, devices without an address, MIDI cues without an output.
- The user's order: connect NoaCG Bridge on the studio computer, fill in addresses and outputs, switch on CasparCG or vMix
  in the playout status and choose the files, then Send test on a cue, which really moves the light or the mixer, or
  "Review…" over the rundown, which allows several at once.

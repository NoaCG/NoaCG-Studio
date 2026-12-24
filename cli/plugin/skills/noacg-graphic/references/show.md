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
  itself (a timer, a tally) or is empty, add `"anyName": true`. If the button you need is not there, tell the user which one to
  make; do not guess a place.
- `http`: `method`, `url`, `body`. Never a user name, password or key in the address. A cue has no place for a
  login, in the studio either: a device that asks for one refuses it. Ask the user for another way
  to reach it, such as a Companion button.
- `clip`: a place for a film or a sound (`"kind": "sound"`). Say in `name` what is wanted and how long. The user
  chooses the file from their own playout server. You send no file.

## Ask, do not invent

A wrong number on a real desk does something real. Take addresses, cue numbers, notes and buttons from the user or from
their documents. Addresses are as the studio computer reaches them: `127.0.0.1` is that computer itself. If they do not
know a device's network address, leave `host` out: they fill it in once, with the port (8000 unless you give `port`).
If a message, a mixer button or the tab of a Sheet is missing, leave it out, say so in the `note` of the row beside
it, and tell them in the report. They add the cue with "+ Add", or a Sheet with "Connect data…" on the graphic's cue.

A mixer cut, a light and a graphic that belong to one moment go in one folder with `"mode": "together"`. Such a folder
takes nothing until every cue in it is ready, **its graphic included**: each device cue tested or allowed, each clip with its
file. Say so in the report, and keep a clip as a row of its own unless asked.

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
heading, tab, text. Until the Sheet has been read, the cue shows its own `values`. The save does not open the
Sheet, so check the names yourself: a misspelt one shows only in the production. A list goes on the field where the
graphic draws that list. A picture or a hidden field cannot follow a Sheet. Every sheet needs a field that follows it. Other sources (a news feed, a file, a service with a key) are connected in
the studio.

## Check, save, report

1. `noacg save … --plan` checks every row and saves nothing. It prints labels, not messages: show the user each device
   message beside it as you wrote it (device, address, values, cue number, button).
2. Save. These rows come with a NEW production only: an existing one gets them in the studio.
3. Report what is left, by name: each locked cue, each clip that needs a file, each device that needs an address, each
   MIDI cue that needs an output. The save prints it as counts (`leftToDo` in `--json`), and prints nothing when it only
   confirms an earlier save, so take the names from your own rundown.
4. Tell the user the order: connect NoaCG Bridge on the studio computer, fill in addresses and MIDI outputs, switch on
   CasparCG or vMix in the playout status at the top and choose the files, then test or allow. Send test on a cue really moves the light or the mixer, and a cue with `out` has two tests.
   "Review…" over the rundown shows every locked message whole and allows the ticked ones together.

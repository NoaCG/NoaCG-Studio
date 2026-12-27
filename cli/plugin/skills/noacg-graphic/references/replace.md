# A new version of a saved graphic

`noacg save ./name-strap --replace <graphic id>` saves the package as a new version of that graphic, never as a new copy.

The id is the one the earlier save printed (its `#/graphic/<id>` link, or `id` in `--json`); when
you no longer have it, ask the user for the graphic's link. One package per `--replace`, without
`--production`, `--name` or `--folder`: the graphic keeps its id, name, saved entries and folder.
The productions of the user's own that use it take the new version, every cue with its values,
layer and place, and the outputs show it when the production is next published (Publish changes,
or at once when automatic updates are on); a graphic already on air keeps its frame until its next
Take. Tell the user that. A team production that uses it offers Update in the studio. As the MCP
tool: `{ "command": "save", "path": "./name-strap", "replace": "<graphic id>" }`.

Refused, nothing saved: the id is not a graphic in their library (another account's, deleted, or
a production's id), it came from a community pack (its design is locked), the new version is
another type of graphic, or the key has no "new versions" line (403: run `noacg login` again).
`no-replace` in `--json`: the deployment cannot save new versions yet, and no copy was made; ask
before saving it as a new graphic.

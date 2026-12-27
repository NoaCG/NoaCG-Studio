# Starting from SVG artwork

`noacg scaffold --svg board.svg` imports SVG artwork the way the studio does: layer names
decide the fields and behaviour. A vote board named `Question`, `Option 1`.., `Bar 1`..
(drawn at FULL length) and `Vote count` gets the Question, Options and Vote count fields and
scales each bar to its share; a layer named `QR` draws the `Join link` field as a QR code.

**The user gave you their SVG: import it, never redraw it.** `noacg scaffold --svg their.svg
--out ./g` keeps their drawing, reads its type from the layer names and the drawing (add
`--as quiz|score|vote|none...` when you know it or the notes say `It may be`), and prints a Mapping: each box with its layer, or `empty -
name a layer "Selected A"`. An empty box still works (NoaCG's own look), so leave it empty
unless the file holds a drawing for it. A note `The file has N unused layers that could fill
them` says it does: rename those layers as the Mapping says in a COPY of the SVG and scaffold
again, or add `--fill` and check each `(filled: ...)` reason against the artwork. Then step 3:
validate with screenshots and look. Do not edit the drawing in the sources; to change the
drawing, change the SVG. Layer names: https://noacg.studio/docs#svg-layers.

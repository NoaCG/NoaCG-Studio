# Ticker label coverage (#3433)

The long frame currently repeats the ticker category as if it were a story.
Keep the configured category while testing longer stories. Use the ticker's
field contract so translated labels and renamed inputs work alike.

- Lengthen the story lines. Keep the label once, or use the exact replacement
  supplied through `--stress`. Clear the label in the empty frame.
- In settled coverage frames, check the label area independently of the stories.
  A wrong, missing or repeated label, or a label block left visible after
  clearing, must prevent a reviewed hand-in until coverage is run again.
- Keep other graphic types, live controls, the frame inspection requirement and
  visual design unchanged. No general duplicate-word check.

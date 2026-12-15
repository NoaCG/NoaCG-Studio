# AC-3: text typed in the preview is kept as the field's default

2026-12-15, cloud session. A clean Claude Code session (`claude -p`, resumed for each turn,
outside this repository) with only the product skill loaded (`--plugin-dir cli/plugin`, this
branch) and `noacg` pointing at this branch's CLI and this checkout's dev server.

## The run

1. **"Make me a score bug for a football match, Rovers against United. Show me as you build."**
   The agent scaffolded `--type scorebug --design neutral`, designed it, validated it and sent
   progress screenshots. It started `noacg preview` and stopped it again, judging that a page on
   the cloud machine's localhost could not reach the user. Fields: Team A and Team B are
   `textfield`, Score A and Score B are `number`.
2. **"I can reach this machine's local pages. Open the preview so I can try it."** It ran
   `noacg preview ./rovers-united-scorebug --open`, gave the address and said in four short
   bullets what the page offers.
3. **As the user**, in the preview's panel: Team A to `ROVERS FC`, Team B to `UTD`, Score A to
   `2`, then Play and Update. `noacg preview status` read `f0 = "ROVERS FC"`, `f1 = "2"`,
   `f2 = "UTD"`.
4. **"I typed new names and a score in the preview and pressed Update. Keep this text."** The
   agent read `preview status`, then:
   - wrote `"value": "ROVERS FC"` and `"value": "UTD"` into the two `textfield` definitions in
     `football-scorebug.html`, and the same words into the two elements' own text;
   - did not write the score, and said why: a number field's value is asked for, not copied
     from the screen, and it offered to set 2-0 if the user wants that;
   - ran `noacg validate --screenshots`: 0 errors. The on air frame shows `ROVERS FC 0 - 0 UTD`.

The diff of the graphic's HTML after step 4 is those four lines and nothing else.

## Result

AC-3 holds: the typed text of each text field became its default `value`, the next on air frame
shows it, and the number field was not written from `fields`.

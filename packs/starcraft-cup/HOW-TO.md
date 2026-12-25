# StarCraft II event: what goes where

Six graphics for the time around the games: Opening, Match, Bracket, Groups, Casters and Champion. The game's own observer view and its add-ons cover the screen during play, so this set leaves that alone.

One Google Sheet or Excel file fills all six. You never type into the graphics.

## Set up once

1. **The sheet.** Open `starcraft-cup-empty.xlsx` in Excel, or upload it to Google Drive and open it as a Google Sheet. `starcraft-cup-example.xlsx` is the same file filled in.
2. **The graphics.** In NoaCG open **Productions**, press **Import a package file…** and choose `starcraft-cup.noacgpack.json`.
3. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
4. **Connect the other five.** For each: **Connect data…**, then **Use existing content…**, then the same sheet. Every field finds its own row.

## What goes where

Type only in the yellow cells.

| Tab | You type | It fills |
| --- | --- | --- |
| Event | Event name, message, casters, which match is on now | Opening, Casters, titles |
| Players | Name, race, and group if you play groups | Names and race colours everywhere |
| Matches | Players of the first knockout round, and "yes" when a match is finished | Bracket. Winners move on by themselves |
| Maps | One row per game: match, map, winner | Match, scores, groups |

The match codes: A1 to D6 are group matches (the sheet pairs the players), Q1 to Q4 quarter-finals, S1 and S2 semi-finals, F the final. With four players start at S1 and S2, with two at F.

## During the event

1. Set **Match on now** in Event.
2. After each game, choose its winner in Maps.
3. When the match is over, put **yes** under Finished in Matches.

In NoaCG, press **Take** to show a graphic and **Out** to remove it. On Match, **Next** shows the maps.

## Clear everything

Select the yellow cells of a tab and press Delete, or start again from the empty file.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in the yellow cells: `Event!B2:B12`, `Players!A2:E17`, `Matches!B2:B32`, `Matches!C2:D8`, `Matches!E2:E32`, `Maps!A2:C151`. Every other cell holds a formula or a label.
- Races are `Terran`, `Zerg`, `Protoss` or `Random`. Groups are `A`, `B`, `C` or `D`, at most four players each.
- A winner in Maps is the player's name exactly as in Players. An empty winner means the game is not played yet.
- `Matches!C2:D8` takes names for the first knockout round only. Leave later rounds empty.
- Do not type scores, places or "best of". They follow from Maps.
- After writing, read `Maps!D2:D151`. Any text there is a mistake to fix. Then read the NoaCG tab to check the result.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Single elimination for up to 8 players, up to 16 players in four groups, nine games in a match. Groups are ordered by matches won, map difference, then maps won. Use Tie order in Players to split what is still level.

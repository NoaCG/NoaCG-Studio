# Duel Cup and Toon Cup: what goes where

Two looks for your own StarCraft II event, with the same six graphics: Opening, Match, Bracket, Groups, Casters and Champion. The game's own observer view and its add-ons cover the screen during play, so these sets leave that alone.

One Google Sheet or Excel file fills all six, in either look. You never need to type into the graphics.

The sets, their characters and their race marks are drawn by NoaCG. They are not connected to or endorsed by Blizzard Entertainment.

## Set up once

1. **The graphics.** In NoaCG choose **Duel Cup** or **Toon Cup** under the kits, and create the production.
2. **The sheet, the short way.** In Chrome or Edge on a computer, open the **Data** tab and press **Make my sheet…**. It saves a new, filled example where you choose and connects every graphic to it. It says first which values would change. Open the file in Excel, turn AutoSave off, and press Ctrl+S after each change. The next three steps are for a Google Sheet, another browser or a file you already have.
3. **The sheet.** Open [cup-sheet-empty.xlsx](https://noacg.studio/packs/duel-cup/cup-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [cup-sheet-example.xlsx](https://noacg.studio/packs/duel-cup/cup-sheet-example.xlsx) is the same file filled in.
4. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
5. **Connect the other five.** Open the **Data** tab and press **Fill more graphics…**. All five are ticked: confirm, and every field finds its own row.

## What goes where

Each tab looks like one graphic. Type in the cells with a dashed edge; the rest is worked out for you, and red words say what to correct.

| Tab | You type |
| --- | --- |
| Opening | The event and the message |
| Players | Up to sixteen players with their race. If you play groups, the four seats beside a letter are one group |
| Bracket | The title and the players of the quarter-finals |
| Match | The match that is on, the maps of every match with their winners, and yes when a match is finished |
| Groups | The title and how many players go through. The tables follow |
| Champion, Casters | The heading and the casters. The winner follows |

Q1 to Q4 are the quarter-finals, S1 and S2 the semi-finals, F the final, and A1 to D6 the group matches. With fewer than eight players, choose a player in the round they start in: the cells for that are under the semi-finals and the final. A player without an opponent goes there too.

## During the event

1. Choose **Match on now** at the top of Match.
2. In that match's two rows, type a map in each column from the left. When a map ends, choose its winner under it: 1 is the first player, 2 the second. The score follows.
3. When the match is over, choose **yes** under Finished. The winner then moves on.

Until a map or a name with red words is corrected, the graphics that use it keep what they had. The top of Match and of the waiting tabs says which match to look at.

In NoaCG, press **Take** to show a graphic and **Out** to remove it. On Match, **Next** shows the maps.

A map without a name is shown as Game 1, Game 2 and so on. For one you want to list before you know it, type **Game 4** as its name.

If you change a player's name, choose it again in Bracket. If somebody leaves a group, empty the name: the three matches are then not counted. Empty their maps too before somebody new takes the seat.

## Clear everything

For the next event, empty the same file, so the graphics stay connected to it. Select these cells and press Delete, and save before you type the new event:

- **Match**: F3, F6 to N67, and O6 to O67.
- **Bracket**: B5 to B6, B14 to B15, N5 to N6, N14 to N15, E12 to E13, H12 to H13, and K12 to K13.
- **Players**: C5 to F20.
- **Opening**, **Casters**: type over the event name and the casters. The titles can stay.

## Without a sheet

Maps, Bracket and Groups are tables in NoaCG, so a small event can type straight into them. **Clear all** empties a table. You then type the scores and places yourself, because only the sheet counts them.

## Your own race logos

The sets show their own race marks. An organiser who may use the real logos can put them in, once in each graphic that has a place for them: Match, Bracket and Groups, and Opening in Toon Cup.

1. In **Graphics**, open the graphic, press **Edit graphic**, then **Project**, and import the three pictures under Assets. Press **Save**.
2. In the production, select the graphic and press **Update** beside "Newer design in library".
3. Choose the pictures in **Terran logo**, **Zerg logo** and **Protoss logo**. A logo is shown unaltered on a white disc.

Before you use them, read Blizzard's [Community Competition License](https://www.blizzard.com/en-us/legal/ad996a79-1b76-47af-a586-833c8af93a3d/blizzard-community-competition-license) and [Trademark Usage Guidelines](https://www.blizzard.com/en-us/legal/38fd0408-8431-469a-99bc-2cd9eb9462c8/blizzard-entertainment-trademark-usage-guidelines). The license also limits prizes, sponsors and income, does not cover television, and forbids words such as "League", "Champion" and "Championship" in the event's name.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in the cells with a dashed edge, which are the ones that are not locked:
  - `Opening!B3` event, `C4` message. `Bracket!E2`, `Groups!B2` and `Champion!B3` titles. `Groups!K2` how many go through. `Casters!B2:B3`, `D2:D3`.
  - `Players!C5:F20`: name, race, team, tie order. Rows 5 to 8 are group A, 9 to 12 B, 13 to 16 C, 17 to 20 D.
  - `Bracket`: Q1 in `B5:B6`, Q2 in `B14:B15`, Q3 in `N5:N6`, Q4 in `N14:N15`. Players who start later: S1 in `E12:E13`, S2 in `K12:K13`, the final in `H12:H13`.
  - `Match!F3` the match that is on. Each match has two rows, with its code in column `B`: Q1 in 6, Q2 in 8, Q3 in 10, Q4 in 12, S1 in 14, S2 in 16, F in 18, then A1 in 20 to D6 in 66. `F` to `N` hold a map each: the name in the first row, the winner (1 or 2) in the second. `O` in the first row: `yes` when finished. `P` in the first row: the round's name.
- Races are `Terran`, `Zerg`, `Protoss` or `Random`.
- Write names in Bracket exactly as in Players. Leave later rounds empty: winners move on by themselves.
- Do not type scores, places or "best of". They follow from the maps.
- After writing, read `Match!B4`, `Match!Q6:Q67`, `Players!H5:H20`, `Bracket!B17` and `Groups!B13`. Any text there is a mistake to fix, or says which match a match waits for. Then read the NoaCG tab: an error there keeps what the graphic had.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Single elimination for up to 8 players, up to 16 players in four groups, nine games in a match. Groups are ordered by matches won, map difference, then maps won. Use Tie order in Players to split what is still level.

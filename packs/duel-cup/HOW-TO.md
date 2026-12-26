# Duel Cup and Toon Cup: what goes where

Two looks for your own StarCraft II event, with the same six graphics: Opening, Match, Bracket, Groups, Casters and Champion. The game's own observer view and its add-ons cover the screen during play, so these sets leave that alone.

One Google Sheet or Excel file fills all six, in either look. You never need to type into the graphics.

The sets, their characters and their race marks are drawn by NoaCG. They are not connected to or endorsed by Blizzard Entertainment.

## Set up once

1. **The graphics.** In NoaCG choose **Duel Cup** or **Toon Cup** under the kits, and create the production.
2. **The sheet.** Open [cup-sheet-empty.xlsx](https://noacg.studio/packs/duel-cup/cup-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [cup-sheet-example.xlsx](https://noacg.studio/packs/duel-cup/cup-sheet-example.xlsx) is the same file filled in.
3. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
4. **Connect the other five.** Open the **Data** tab and press **Fill more graphics…**. All five are ticked: confirm, and every field finds its own row.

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

For the next event, empty the same file, so the graphics stay connected to it:

- **Players**: select A2 to E17 and press Delete.
- **Matches**: select C2 to E32 and press Delete.
- **Maps**: select A2 to C151 and press Delete.
- **Event**: type over the event name, the casters and the match that is on. The titles can stay.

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

- Write only in the yellow cells: `Event!B2:B12`, `Players!A2:E17`, `Matches!B2:B32`, `Matches!C2:D8`, `Matches!E2:E32`, `Maps!A2:C151`. Every other cell holds a formula or a label.
- Races are `Terran`, `Zerg`, `Protoss` or `Random`. Groups are `A`, `B`, `C` or `D`, at most four players each.
- A winner in Maps is the player's name exactly as in Players. An empty winner means the game is not played yet. A name that is in neither place counts for nobody.
- `Matches!C2:D8` takes names for the first knockout round only. Leave later rounds empty.
- Do not type scores, places or "best of". They follow from Maps.
- After writing, read `Maps!D2:D151`. Any text there is a mistake to fix. Then read the NoaCG tab to check the result.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Single elimination for up to 8 players, up to 16 players in four groups, nine games in a match. Groups are ordered by matches won, map difference, then maps won. Use Tie order in Players to split what is still level.

# Squad Cup: how it works

Eight graphics for the time around the games of your own Counter-Strike event. The game already shows rounds, money, kills and the radar, so these leave that alone.

| Graphic | Shows |
| --- | --- |
| Opening | The event, a message, the next match and its time |
| Schedule | The day's matches with times and results |
| Line-ups | The five players of each team |
| Match | The score in maps. **Next** shows bans, picks and results |
| Player of the match | One player with kills, deaths and damage, over the left of the picture |
| Bracket | Knockout for 8, 4 or 2 teams |
| Champion | The winner and the players |
| Casters | One or two names |

One Google Sheet or Excel file fills all eight. You never need to type into the graphics.

The set and its map marks are drawn by NoaCG. They are not connected to or endorsed by Valve.

## Set up once

1. **The graphics.** In NoaCG choose **Squad Cup** under the kits, and create the production.
2. **The sheet.** Open [squad-sheet-empty.xlsx](https://noacg.studio/packs/squad-cup/squad-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [squad-sheet-example.xlsx](https://noacg.studio/packs/squad-cup/squad-sheet-example.xlsx) is the same file filled in.
3. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
4. **Connect the other seven.** Open the **Data** tab and press **Fill more graphics…**. All seven are ticked: confirm, and every field finds its own row.

## What goes where

Type only in the yellow cells.

| Tab | You type | It fills |
| --- | --- | --- |
| Event | Event name, message, casters, the match that is on, the player of the match | Opening, Casters, Player of the match, titles |
| Teams | Team, five players, a colour if you want a certain one | Names, players and colours everywhere |
| Matches | Start times, teams of the first round, "yes" when a match is finished | Schedule and Bracket. Winners move on by themselves |
| Maps | One row for each ban and each map, with the rounds of both teams | Match, and the score in maps everywhere |

Q1 to Q4 are the quarter-finals, S1 and S2 the semi-finals, F the final. With four teams start at S1 and S2, with two at F.

## During the event

1. Set **Match on now** in Event.
2. List the bans and picks in Maps as they happen. When a map ends, type the rounds of both teams.
3. When the match is over, put **yes** under Finished in Matches.
4. Type the player of the match and the numbers from the scoreboard in Event.

In NoaCG, press **Take** to show a graphic and **Out** to remove it. On Match, **Next** shows the maps. The full-screen graphics share a layer, so taking one replaces the one that is up. Graphics on other layers stay until you press Out.

A map counts as won with 13 rounds and a lead of two, or in overtime with 16, 19, 22 and so on. If you play by other rules, or a team gives up, choose Team 1 or Team 2 as the winner in the last yellow column of Maps.

## Clear everything

For the next event, empty the same file, so the graphics stay connected to it. Select these cells and press Delete:

- **Teams**: A2 to G9.
- **Matches**: B2 to B8, then D2 to F8.
- **Maps**: A2 to D81, then F2 to G81, then I2 to I81.
- **Event**: type over the event name, the casters, the match and the player. The titles can stay.

## Valve's rules for your event

Anyone who runs a Counter-Strike tournament needs a license from Valve. Small events can use the free [Limited Game Tournament License](https://store.steampowered.com/tourney/limited_license). Valve's [requirements for organisers](https://github.com/ValveSoftware/counter-strike_rules_and_regs/blob/main/tournament-operation-requirements.md) say what you must publish and what may not be shown on the broadcast. Read both before you announce the event. Some of what they say:

- Do not call the event "official" or "authorized", or let it look as if Valve is behind it.
- Do not mix sponsors' marks with the game's own characters, logos or artwork.
- Case opening, skin trading and key reselling sites may not be sponsors, and may not be visible on the broadcast, players' jerseys included.
- The stream may not be behind a paywall.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in the yellow cells: `Event!B2:B16`, `Teams!A2:G9`, `Matches!B2:F8`, `Maps!A2:D81`, `Maps!F2:G81`, `Maps!I2:I81`. Every other cell holds a formula or a label.
- Colours are `Orange`, `Blue`, `Yellow`, `Green`, `Red`, `Violet`, `Teal` or `Pink`. Empty gives each team its own.
- Write start times as text, such as `18:00`.
- `Matches!D2:E8` takes names for the first round only. Leave later rounds empty.
- `Maps!C` is `pick`, `ban` or `decider`. `Maps!D` is the team that chose. Team 1 and Team 2 of a match are in `Maps!E` and `Maps!H`: write the rounds in that order, as numbers.
- `Maps!I` stays empty, or takes `Team 1` or `Team 2` when the rounds do not tell the winner.
- Write team and player names exactly as in Teams.
- Do not type scores in maps or "best of". They follow from the rounds.
- After writing, read `Teams!I2:I9`, `Matches!L2:L8`, `Maps!J2:J81` and `Event!C13`. Red text, or "is not in Teams", is a mistake to fix. Then read the NoaCG tab to check the result.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Single elimination for up to 8 teams and seven matches. Groups and Swiss rounds are not in this set. Up to nine bans and maps in a match.

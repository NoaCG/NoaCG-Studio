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
2. **The sheet, the short way.** In Chrome or Edge on a computer, open the **Data** tab and press **Make my sheet…**. It saves a new, filled example where you choose and connects every graphic to it. It says first which values would change. Open the file in Excel, turn AutoSave off, and press Ctrl+S after each change. The next three steps are for a Google Sheet, another browser or a file you already have.
3. **The sheet.** Open [squad-sheet-empty.xlsx](https://noacg.studio/packs/squad-cup/squad-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [squad-sheet-example.xlsx](https://noacg.studio/packs/squad-cup/squad-sheet-example.xlsx) is the same file filled in.
4. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
5. **Connect the other seven.** Open the **Data** tab and press **Fill more graphics…**. All seven are ticked: confirm, and every field finds its own row.

## What goes where

Each tab looks like one graphic. Type in the cells with a dashed edge; the rest is worked out for you, and red words say what to correct.

| Tab | You type |
| --- | --- |
| Opening | The event and the message |
| Teams | Eight cards: a team, five players, and a colour if you want a certain one |
| Schedule | The title, the start times and the teams of the quarter-finals |
| Match | The match that is on, the bans and maps of every match, and yes when a match is finished |
| Player | The player of the match and the numbers from the scoreboard |
| Bracket, Champion, Casters | The titles and the casters. Winners and scores follow |
| Line-ups | Nothing. It follows the match that is on |

Q1 to Q4 are the quarter-finals, S1 and S2 the semi-finals, F the final. With fewer than eight teams, type a team in the round it starts in: the cells for that are on the right in Schedule. A team without an opponent goes there too.

## During the event

1. Choose **Match on now** at the top of Match.
2. In that match's rows, fill a column for each ban and each map, from the left. Type the rounds of both teams when a map ends. The score follows.
3. When the match is over, choose **yes** under Finished. The winner then moves on.
4. In Player, type the player of the match and the numbers.

Until a map or a name with red words is corrected, the graphics that use it keep what they had. The top of Match and of the waiting tabs says which match to look at.

In NoaCG, press **Take** to show a graphic and **Out** to remove it. On Match, **Next** shows the maps. The full-screen graphics share a layer, so taking one replaces the one that is up. Graphics on other layers stay until you press Out.

A map counts as won with 13 rounds and a lead of two, or in overtime with 16, 19, 22 and so on. If you play by other rules, or a team gives up, choose 1 or 2 as its winner. 1 is the upper team, 2 the lower one. For a map you do not know yet, type **Map 4** as its name.

If you change the name of a team, choose it again in Schedule. For a stand-in who is not in Teams, or a name that two teams have, also choose the team in Player.

## Clear everything

For the next event, empty the same file, so the graphics stay connected to it. Select these cells and press Delete, and save before you type the new event:

- **Match**: D3, D6 to L47, and M6 to M47.
- **Schedule**: C5 to C11, E5 to E8, H5 to H8, and J9 to K11.
- **Player**: the name, H4, and E8 to F10.
- **Opening**, **Casters**: type over the event name and the casters. The titles can stay.
- For new teams also **Teams**, a card at a time: B4 to B10, D4 to D10, F4 to F10 and H4 to H10, then B14 to B20, D14 to D20, F14 to F20 and H14 to H20.

## Valve's rules for your event

Anyone who runs a Counter-Strike tournament needs a license from Valve. Small events can use the free [Limited Game Tournament License](https://store.steampowered.com/tourney/limited_license). Valve's [requirements for organisers](https://github.com/ValveSoftware/counter-strike_rules_and_regs/blob/main/tournament-operation-requirements.md) say what you must publish and what may not be shown on the broadcast. Read both before you announce the event. Some of what they say:

- Do not call the event "official" or "authorized", or let it look as if Valve is behind it.
- Do not mix sponsors' marks with the game's own characters, logos or artwork.
- Case opening, skin trading and key reselling sites may not be sponsors, and may not be visible on the broadcast, players' jerseys included.
- The stream may not be behind a paywall.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in the cells with a dashed edge, which are the ones that are not locked:
  - `Opening!B2` event, `D5` message. `Bracket!E2` and `Champion!C3` titles. `Casters!B2:B3`, `D2:D3`.
  - `Teams`: a team is one column of seven cells, name, five players and colour. Teams 1 to 4 in `B4:B10`, `D4:D10`, `F4:F10`, `H4:H10`, teams 5 to 8 in `B14:B20`, `D14:D20`, `F14:F20`, `H14:H20`.
  - `Schedule!B2` title, `C5:C11` times, `D5:D11` round names, `E5:E8` and `H5:H8` the quarter-finals. `J9:K11` teams that start in a semi-final or the final.
  - `Match!D3` the match that is on. Each match has six rows from 6 (Q1), 12 (Q2), 18 (Q3), 24 (Q4), 30 (S1), 36 (S2) and 42 (F), a map in each column `D` to `L`: map, `pick`, `ban` or `decider`, whose (1 or 2), rounds of team 1, rounds of team 2, winner (1 or 2, only when the rounds do not tell). `M` in the first of the six rows: `yes` when finished.
  - `Player!B4` name, `H4` team when it is needed, `E8`, `E9`, `E10` numbers, `B2` heading.
- Colours are `Orange`, `Blue`, `Yellow`, `Green`, `Red`, `Violet`, `Teal` or `Pink`. Empty gives each team its own.
- Write start times as text, such as `18:00`, and rounds as numbers.
- Write team and player names exactly as in Teams.
- Do not type scores in maps or "best of". They follow from the rounds.
- After writing, read `Match!B4`, `Schedule!M5:M11`, `Teams!B11:H11`, `B21:H21` and `Player!B12`. Any text there is a mistake to fix, or says which match a match waits for. Then read the NoaCG tab: an error there keeps what the graphic had.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Single elimination for up to 8 teams and seven matches. Groups and Swiss rounds are not in this set. Up to nine bans and maps in a match.

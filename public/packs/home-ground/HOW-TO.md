# Home Ground: how it works

Graphics for a whole soccer match. The score, the clock, the added time and the red cards in the corner are buttons in NoaCG. One Google Sheet or Excel file fills everything else.

| Graphic | Shows |
| --- | --- |
| Opening | The two teams, a message and the kick-off time |
| Line-ups | Team 1 on the pitch in its formation, with substitutes and coach. **Next** shows team 2 |
| Score and clock | Score, clock, added time and red cards, in the corner during play |
| Goal celebration | "Goal!" in the colours of the team, without a name |
| Goal | "Goal!", then the scorer, the assist and the new score |
| Card | Yellow, second yellow or red, with the player and the reason |
| Substitution | Who goes off and who comes on |
| Added time | The board with the added minutes |
| Player | A shirt with the number, and up to five numbers beside it |
| Score and numbers | The score and who scored. **Next** shows possession, shots and so on |
| Penalty shoot-out | Every kick, scored or missed |
| League table | Up to 20 teams |
| Commentators | One or two names |

## Set up once

1. **The graphics.** In NoaCG choose **Home Ground** under the kits, and create the production.
2. **The sheet, the short way.** In Chrome or Edge on a computer, open the **Data** tab and press **Make my sheet…**. It saves a new, filled example where you choose and connects every graphic to it. It says first which values would change. Open the file in Excel, turn AutoSave off, and press Ctrl+S after each change. The next three steps are for a Google Sheet, another browser or a file you already have.
3. **The sheet.** Open [home-ground-sheet-empty.xlsx](https://noacg.studio/packs/home-ground/home-ground-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [home-ground-sheet-example.xlsx](https://noacg.studio/packs/home-ground/home-ground-sheet-example.xlsx) is the same file filled in.
4. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
5. **Connect the others.** Open the **Data** tab and press **Fill more graphics…**. Tick them all, Score and clock too, and confirm. Every field finds its own row. Eight fields of Score and clock stay unconnected, because its buttons set them.

## What goes where

Each tab looks like one graphic. Type in the cells with a dashed edge; the rest is worked out.

| Tab | You type |
| --- | --- |
| Opening | Both teams with their short names, colours and kits, the event, the message and the kick-off time |
| Players | Number and name of everyone who may be shown |
| Line-ups | A shirt number where each player stands on the pitch, and the coach. The formation and the substitutes follow |
| Goal | A row for each goal: minute, team (1 or 2), penalty or own goal, shirt numbers |
| Card | A row for each card: minute, team, number, card, reason |
| Substitution | A row for each: minute, team, who goes off, who comes on |
| Added time | The minutes on the board |
| Score and numbers | The title, and up to six rows such as possession and shots. The score and the scorers come from Goal |
| Penalty shoot-out | goal or miss for each kick |
| Player | The shirt number under the shirt, and up to five numbers beside it |
| League table | Wins, draws, losses and goals of each team before the match. Points and places are worked out |
| Commentators | One or two names |
| Score and clock | Only the words for the breaks. The rest is buttons in NoaCG |

Red words say what is missing or wrong. Until it is corrected the graphics keep what they had. Do not change a number in **Players** once it stands in Goal, Card or Substitution.

A line-up goes out with eleven players. For fewer, type yes beside the pitch.

A scorer you do not know yet: type **Unknown** for the number. A card for a coach: type **Coach**. A minute in added time: 45+2.

To show a player of the other team: type the new number, change what stands beside the shirt, then empty the old number.

The league table's rows can stay in any order. To decide a place yourself, type it in **Fixed place**.

No sheet? Type in the League table in NoaCG. Points and games follow the wins, draws and losses, and **Order by itself** moves the teams.

Two teams with the same colour: the second one is shown in a white shirt.

## A production on the earlier sheet

It keeps working. To move to this one, fill in the new file first. Google Sheet: press **Another sheet…** in the **Data** tab. Excel: save the new file under the name and in the place of the old one.

## During the match

One person can do it, two is easier: one at the buttons, one at the sheet.

**Always at hand**

These stay at the top, under the monitors, whatever you select in the rundown:

- The buttons of Score and clock.
- **Goal! Team 1** and **Goal! Team 2**: the celebration in the team's colours. Press Play the moment it happens, before anyone knows who scored. It goes away by itself.
- **Goal**, **Card** and **Substitution**, each with its own Play and Out.

To pin something else, press **⋯** on its row in the rundown, then **Pin cue** or **Pin live controls**. To let one go, unpin it there.

**The buttons of Score and clock**

1. **Start clock** at kick-off. It runs from 0:00.
2. **Goal** adds one to the score and says "Goal!". **−1** takes one away.
3. At 45:00 the clock stands still, and the added time runs under it. **Added time +1** shows the minutes the referee gives, once for each minute.
4. The half ends: **Stop clock**, then **Half-time**.
5. The second half: press **Second half** during the break, then **Start clock** at kick-off. It runs from 45:00 and stands still at 90:00.
6. The match ends: **Stop clock**, then **Full time**.
7. Extra time: **Extra time**, then **Start clock**. For its second half **Stop clock**, **Extra time, 2nd half**, then **Start clock**.
8. **Red card** adds a red card under the team.

Press Stop clock before Half-time, Second half, Full time or Extra time. Their buttons wait for it.

To set the clock right, type the time in the Clock box, such as 67:00. If you start in the middle of a match, also type the half in the **Half** box, such as 2. Otherwise the clock stands still at 45:00.

Halves of another length: type the minutes in **Minutes in a half**, such as 30. After **Second half** type where it starts in the Clock box, such as 30:00, before you press Start clock. Do the same after Extra time (60:00) and its second half (75:00).

**The sheet**

1. A goal: a new row in **Goal** with shirt numbers. Then press **Take** on Goal.
2. A card or a substitution: a new row in its tab. Then press **Take** on the graphic.
3. Added time: type the minutes in **Added time**. Then press **Take** on it.
4. A break: type Half-time or Full time as the title in **Score and numbers**, and the numbers under it.

Goal, Card and Substitution show the newest row. To show an older one, type its number, which stands left of the row, in **Goal to show**, **Card to show** or **Substitution to show**.

**Take** shows a graphic and **Out** removes it. Graphics that share a place on screen also share a layer, so taking one replaces the one that is up there. Graphics on other layers stay until you press **Out**. Opening, Line-ups, Score and numbers and League table fill the screen. Goal, Card, Substitution, Added time, Player, Penalty shoot-out and Commentators share the lower part. Take the shoot-out again after a goal or a player graphic.

## Clear everything

For the next match, empty the same file, so the graphics stay connected to it. Select these cells and press Delete, and save before you type the new match:

- **Goal**: B11 to F30, and Goal to show.
- **Card**: B11 to F30, and Card to show. **Substitution**: B11 to E30, and Substitution to show.
- **Added time**: C2.
- **Score and numbers**: B14 to H19. Type the new title.
- **Penalty shoot-out**: C4 to L5, and C7 to L8.
- **Player**: both shirt numbers, and K7 to L11.
- **Line-ups**: the numbers on the pitch, a line at a time without the names under them: E2 to I3, E5 to I6, E8 to I9, E11 to I12, E14 to I15 and G17. Then the coach in C19 and the yes in K6. Team 2: E22 to I23, E25 to I26, E28 to I29, E31 to I32, E34 to I35, G37, C39 and K26.
- **Opening**: type the new kick-off time.
- For new teams also **Players**: B4 to C29, and F4 to G29. Type over **Opening**.

In NoaCG set both scores and the red cards to 0, and press **Stop clock** and **Reset clock**.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in the cells with a dashed edge, which are the ones that are not locked:
  - `Opening!B10`, `J10` (names of team 1 and 2), `E14`, `N14` short names, `E15`, `N15` colours, `E16`, `N16` kits, `H3` message, `H4` kick-off time, `H7` event.
  - `Players!B4:C29` and `F4:G29`.
  - `Line-ups`, team 1: the goalkeeper in `G17`, then the lines from the back in rows 14, 11, 8, 5 and 2, columns `E` to `I`. `E` is the team's own left. Coach `C19`, `K6` yes for fewer than eleven. Team 2 stands 20 rows lower: `G37`, rows 34, 31, 28, 25 and 22, `C39`, `K26`. `B5` and `B18` are the words above the substitutes and the coach.
  - `Goal!B11:F30`, `I6` goal to show, `E6`, `E7`, `I7` words. `Card!B11:F30`, `F6`. `Substitution!B11:E30`, `F6`. `Added time!C2`, `D2`.
  - `Score and numbers!C2` title, rows 14 to 19: `B` and `H` the two values, `C` the name. `L5`, `L6` marks.
  - `Penalty shoot-out!C4:L5`, `C7:L8`, `B2` title.
  - `Player!C12` or `G12`, never both, `K3` heading, `K7:L11`.
  - `League table!C5:C24`, `E5:H24`, `J5:J24`, `L5:L24`, `P5:P6`, `B2` title, `D4:H4` and `K4` headings. `Commentators!B2:B3`, `D2:D3`. `Score and clock!B5`, `D5`.
- Colours are `Red`, `Claret`, `Orange`, `Yellow`, `Green`, `Sky`, `Blue`, `Violet`, `Black` or `White`. Kits are `Plain`, `Stripes`, `Hoops`, `Halves`, `Sash` or `Checks`.
- Write times, minutes and percentages as text, such as `15:00`, `45+2` and `56%`.
- A team is `1` or `2`, the first or the second in Opening. Players are shirt numbers, never names.
- `Goal!D` is `Penalty`, `Own goal` or empty. For an own goal the team is the one that gets the goal, and the number is the player who scored it.
- `Card!E` is `Yellow`, `Second yellow` or `Red`.
- Keep the rows in the order they happened.
- After writing, read `Opening!B17` and `K17`, `Players!D4:D29` and `H4:H29`, `Line-ups!K2` and `K22`, `Goal!K11:K30`, `Card!H11:I30`, `Substitution!H11:H30`, `Added time!B4`, `Score and numbers!B13`, `Penalty shoot-out!B9`, `Player!B13`, `League table!M5:M24` and `O7`. Red text says what to correct. Then read the NoaCG tab to check the result.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Up to 26 players in a team, of which 12 substitutes are shown, 20 goals, 20 cards and 20 substitutions. The score on Score and clock is not taken from the sheet: the buttons are faster, and the two can be compared.

Teams, players and the league in the example are invented.

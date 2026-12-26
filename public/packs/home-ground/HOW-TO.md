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
2. **The sheet.** Open [home-ground-sheet-empty.xlsx](https://noacg.studio/packs/home-ground/home-ground-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [home-ground-sheet-example.xlsx](https://noacg.studio/packs/home-ground/home-ground-sheet-example.xlsx) is the same file filled in.
3. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
4. **Connect the others.** Open the **Data** tab and press **Fill more graphics…**. Tick them all, Score and clock too, and confirm. Every field finds its own row. Eight fields of Score and clock stay unconnected, because its buttons set them.

## What goes where

Type only in the yellow cells.

| Tab | You type | It fills |
| --- | --- | --- |
| Teams | Names, short names, colours, kits, formations, coaches | Both teams on every graphic |
| Players | Number and name. The first eleven rows start, the rest are substitutes | Line-ups, and the names behind every number |
| Game | Event, message, kick-off time, added minutes, commentators, titles | Opening, Added time, Commentators, titles |
| Goals | A row for each goal: minute, team, shirt numbers | Goal, and the score and scorers in Score and numbers |
| Cards | A row for each card: minute, team, number, card, reason | Card |
| Substitutions | A row for each: minute, team, who goes off, who comes on | Substitution |
| Numbers | Up to six rows, such as possession and shots | Score and numbers |
| Shoot-out | goal or miss for each kick | Penalty shoot-out |
| Shown | The player to show, and up to five numbers | Player |
| League | Wins, draws, losses and goals of each team before the match | League table. Points and order are worked out |

The formation is written from the back, such as 4-3-3 or 4-2-3-1. The **Place** column in Players then says where each of the eleven stands. In every line of the formation the first is the player on the team's own right: 2, 5, 4, 3 for a back line.

No sheet? Type in the League table in NoaCG. Points and games follow the wins, draws and losses, and **Order by itself** moves the teams.

Two teams with the same colour: the second one is shown in a white shirt.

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

1. A goal: a new row in Goals with shirt numbers. Then press **Take** on Goal.
2. A card or a substitution: a new row in its tab. Then press **Take** on the graphic.
3. Added time: type the minutes in **Board minutes** in Game. Then press **Take** on Added time.
4. A break: type Half-time or Full time in **Score title** in Game, and the numbers in Numbers.

Goal, Card and Substitution show the newest row. To show an older one, type its number in **Show goal**, **Show card** or **Show substitution** in Game.

**Take** shows a graphic and **Out** removes it. Graphics that share a place on screen also share a layer, so taking one replaces the one that is up there. Graphics on other layers stay until you press **Out**. Opening, Line-ups, Score and numbers and League table fill the screen. Goal, Card, Substitution, Added time, Player, Penalty shoot-out and Commentators share the lower part. Take the shoot-out again after a goal or a player graphic.

## Clear everything

For the next match, empty the same file, so the graphics stay connected to it. Select these cells and press Delete:

- **Goals**: A2 to E21.
- **Cards**: A2 to E21.
- **Substitutions**: A2 to D13.
- **Numbers**: B2 to C7.
- **Shoot-out**: B2 to C21.
- **Shown**: B2 to C2, and A6 to B10.
- **Game**: B6, and B11 to B13, so that the graphics show the newest again.
- For new teams also **Players**: A3 to B28, and G3 to H28. Type over **Teams**.

In NoaCG set both scores and the red cards to 0, and press **Stop clock** and **Reset clock**.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in the yellow cells: `Game!B2:B24`, `Teams!B2:G3`, `Players!A3:B28`, `Players!G3:H28`, `Goals!A2:E21`, `Cards!A2:E21`, `Substitutions!A2:D13`, `Numbers!A2:C7`, `'Shoot-out'!B2:C21`, `Shown!A2:C2`, `Shown!A6:B10`, `League!A2:F21`, `League!M2:M3`. Every other cell holds a formula or a label.
- Colours are `Red`, `Claret`, `Orange`, `Yellow`, `Green`, `Sky`, `Blue`, `Violet`, `Black` or `White`. Kits are `Plain`, `Stripes`, `Hoops`, `Halves`, `Sash` or `Checks`.
- Write formations, times, minutes and percentages as text, such as `4-3-3`, `15:00`, `45+2` and `56%`.
- In Goals, Cards and Substitutions the team is written exactly as in Teams. Players are shirt numbers, never names.
- `Goals!E` is `Penalty`, `Own goal` or empty. For an own goal the team is the one that gets the goal, and the number is the player who scored it.
- `Cards!D` is `Yellow`, `Second yellow` or `Red`. A card without a number is shown with the coach's name.
- Keep the rows in the order they happened, with no empty rows between.
- After writing, read the Check columns: `Teams!H2:H3`, `Players!E3:E28`, `Players!K3:K28`, `Goals!J2:J21`, `Cards!G2:G21`, `Substitutions!G2:G13`, `Shown!E2`, `League!J2:J21`. Red text says what to correct. Then read the NoaCG tab to check the result.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Up to 26 players in a team, of which 12 substitutes are shown, 20 goals, 20 cards and 12 substitutions. The score on Score and clock is not taken from the sheet: the buttons are faster, and the two can be compared.

Teams, players and the league in the example are invented.

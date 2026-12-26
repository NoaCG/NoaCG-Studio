# Home Ice: how it works

Graphics for a whole ice hockey game. The score, the clock and the running penalties are buttons in NoaCG. One Google Sheet or Excel file fills everything else.

| Graphic | Shows |
| --- | --- |
| Opening | The two teams, a message and a start time |
| Line-ups | The six starters of each team on the rink |
| Score and clock | Score, period, clock and penalties, in the corner during play |
| Goal celebration | "Goal!" in the colours of the team, without a name |
| Goal | "Goal!", then the scorer, the assists and the new score |
| Penalty | The player, the minutes and the reason |
| Player | A jersey with the number, and up to four numbers beside it |
| Score by period | Goals by period, shots and penalty minutes. **Next** shows who scored |
| Three stars | The three best players of the game |
| League table | Up to 16 teams |
| Commentators | One or two names |

There are two versions of Score and clock. One counts down from 20:00, the other counts up from 0:00. Keep the one your league uses and delete the other. If you keep the one that counts up, pin it: press **⋯** on its row, then **Pin live controls**.

## Set up once

1. **The graphics.** In NoaCG choose **Home Ice** under the kits, and create the production.
2. **The sheet.** Open [home-ice-sheet-empty.xlsx](https://noacg.studio/packs/home-ice/home-ice-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [home-ice-sheet-example.xlsx](https://noacg.studio/packs/home-ice/home-ice-sheet-example.xlsx) is the same file filled in.
3. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
4. **Connect the others.** Open the **Data** tab and press **Fill more graphics…**. Tick them all and confirm. Every field finds its own row.

## What goes where

Type only in the yellow cells.

| Tab | You type | It fills |
| --- | --- | --- |
| Teams | Names, short names, colours | Both teams on every graphic |
| Players | Number and name, and the six who start: G, LD, RD, LW, C, RW | Line-ups, and the names behind every number |
| Game | Event, message, start time, commentators, titles | Opening, Commentators, titles |
| Goals | A row for each goal: period, time, team, shirt numbers | Goal, and the goals in Score by period |
| Penalties | A row for each penalty: period, time, team, number, minutes, reason | Penalty, and the penalty minutes |
| Periods | "yes" when a period is over, and the shots | Score by period |
| Shown | The player to show, and the three stars | Player, Three stars |
| League | Wins, losses and goals of each team before the game | League table. Points and order are worked out |

No sheet? Type in the League table in NoaCG. Points and games follow the wins and losses, and **Order by itself** moves the teams.

Two teams with the same colour: the second one is shown in a white jersey.

## During the game

One person can do it, two is easier: one at the buttons, one at the sheet.

**Always at hand**

These stay at the top, under the monitors, whatever you select in the rundown:

- The buttons of Score and clock.
- **Goal! Team 1** and **Goal! Team 2**: the celebration in the team's colours. Press Play the moment it happens, before anyone knows who scored. It goes away by itself.
- **Goal** and **Penalty**, each with its own Play and Out.

To pin something else, press **⋯** on its row in the rundown, then **Pin cue** or **Pin live controls**. To let one go, unpin it there.

**The buttons of Score and clock**

1. **Start clock** and **Stop clock** follow the referee.
2. **Goal** adds one to the score and says "Goal!". **−1** takes one away.
3. A penalty: stop the clock, press **2:00** for the team. It waits, and runs when you press Start clock. For another length type it in the penalty's box, such as 5:00. Four minutes is 4:00.
4. A goal ends a penalty early: press **end**.
5. A second player in the box has buttons of its own under **Second penalty**.
6. When the period ends, press **Stop clock** first, then **Next period**. Penalties that are still running wait for the next Start clock.
7. Overtime: type its length in the Clock box, such as 5:00.

To set the clock right, type the time in the Clock box.

**The sheet**

1. A goal: a new row in Goals with shirt numbers. Then press **Take** on Goal.
2. A penalty: a new row in Penalties. Then press **Take** on Penalty.
3. The end of a period: "yes" and the shots in Periods, and the title in Game.

Goal and Penalty show the newest row. To show an older one, type its number in **Show goal** or **Show penalty** in Game.

**Take** shows a graphic and **Out** removes it. Graphics that share a place on screen also share a layer, so taking one replaces the one that is up there. Graphics on other layers stay until you press **Out**. Opening, Line-ups, Score by period, Three stars and League table fill the screen. Goal, Penalty, Player and Commentators share the lower part.

## Clear everything

For the next game, empty the same file, so the graphics stay connected to it. Select these cells and press Delete:

- **Goals**: A2 to G31.
- **Penalties**: A2 to F41.
- **Periods**: B2 to B6, D2 to E6, and A10 to C11.
- **Shown**: A2 to C2, B3 to D5, and A9 to B12.
- **Game**: B10 and B11, so that Goal and Penalty show the newest again.
- For new teams also **Players**: A3 to C27, and G3 to I27. Type over **Teams**.

In NoaCG set both scores to 0 and the period to 1, and press **Reset clock**.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in the yellow cells: `Game!B2:B19`, `Teams!B2:D3`, `Players!A3:C27`, `Players!G3:I27`, `Goals!A2:G31`, `Penalties!A2:F41`, `Periods!A2:B6`, `Periods!D2:E6`, `Periods!A10:C11`, `Shown!A2:C2`, `Shown!B3:D5`, `Shown!A9:B12`, `League!A2:G17`, `League!N2:N4`. Every other cell holds a formula or a label.
- Colours are `Red`, `Blue`, `Green`, `Yellow`, `Orange`, `Violet`, `Teal` or `Black`.
- Write times as text, such as `07:41`.
- The period is a number: 4 is overtime, 5 a shoot-out. For a shoot-out add one goal in period 5 for the winner.
- In Goals and Penalties the team is written exactly as in Teams. Players are shirt numbers, never names. A penalty on the bench has no number.
- Keep the rows in the order they happened, with no empty rows between.
- `Goals!G` is `PP`, `SH`, `EN` or `PS`, or empty. Goals with `PP` are counted as power-play goals.
- After writing, read the Check columns: `Teams!E2:E3`, `Players!E3:E27`, `Players!K3:K27`, `Goals!L2:L31`, `Penalties!H2:H41`, `Shown!F2:F5`, `League!K2:K17`. Red text says what to correct. Then read the NoaCG tab to check the result.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Up to 25 players in a team, 30 goals and 40 penalties. Two running penalties for each team. The score on Score and clock is not taken from the sheet: the buttons are faster, and the two can be compared.

Teams, players and the league in the example are invented.

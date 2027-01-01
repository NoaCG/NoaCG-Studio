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

There are two versions of Score and clock. One counts down from 20:00, the other counts up from 0:00. Keep the one your league uses and delete the other. If you keep the one that counts up, pin it: press **⋯** on its row, then **Pin**.

## Set up once

1. **The graphics.** In NoaCG choose **Home Ice** under the kits, and create the production.
2. **The sheet, the short way.** In Chrome or Edge on a computer, open the **Data** tab and press **Make my sheet…**. It saves a new, filled example where you choose and connects every graphic to it. It says first which values would change. Open the file in Excel, turn AutoSave off, and press Ctrl+S after each change. The next three steps are for a Google Sheet, another browser or a file you already have.
3. **The sheet.** Open [home-ice-sheet-empty.xlsx](https://noacg.studio/packs/home-ice/home-ice-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [home-ice-sheet-example.xlsx](https://noacg.studio/packs/home-ice/home-ice-sheet-example.xlsx) is the same file filled in.
4. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
5. **Connect the others.** Open the **Data** tab and press **Fill more graphics…**. Tick them all and confirm. Every field finds its own row.

## What goes where

Each tab looks like one graphic. Type in the cells with a dashed edge; the rest is worked out.

| Tab | You type |
| --- | --- |
| Opening | Both teams with their short names and colours, the event, the message and the start time |
| Players | Number and name of everyone who may be shown |
| Line-ups | A shirt number on each of the six jerseys |
| Goal | A row for each goal: period, time, team (1 or 2), shirt numbers |
| Penalty | A row for each penalty: period, time, team (1 or 2), number, minutes, reason |
| Score by period | "yes" when a period is over, the shots and the title. The goals come from Goal |
| Player | The shirt number on the jersey, the team, and up to four numbers beside it |
| Three stars | A shirt number on each jersey, the team and a line of words |
| League table | Wins, losses and goals of each team before the game. Points and places are worked out |
| Commentators | One or two names |
| Score and clock | Only the words for a power play. The rest is buttons in NoaCG |

A goal or a penalty reaches the graphics once its row is whole. Red words beside a row say what is missing or wrong, and until it is corrected the graphics keep what they had. Do not change a number in **Players** once it stands in Goal or Penalty: its rows would turn red.

The league table's rows can stay in any order. To decide a place yourself, type it in **Fixed place**.

No sheet? Type in the League table in NoaCG. Points and games follow the wins and losses, and **Order by itself** moves the teams.

Two teams with the same colour: the second one is shown in a white jersey.

## A production on the earlier sheet

It keeps working. To move to this one, fill in the new file first. Google Sheet: press **Another sheet…** in the **Data** tab. Excel: save the new file under the name and in the place of the old one.

## During the game

One person can do it, two is easier: one at the buttons, one at the sheet.

**Always at hand**

These stay at the top, under the monitors, whatever you select in the rundown:

- The buttons of Score and clock.
- **Goal! Team 1** and **Goal! Team 2**: the celebration in the team's colours. Press Play the moment it happens, before anyone knows who scored. It goes away by itself.
- **Goal** and **Penalty**, each with its own Play and Out.

To pin something else, press **⋯** on its row in the rundown, then **Pin**. To let one go, press **Unpin** there.

**The buttons of Score and clock**

1. **Start clock** and **Stop clock** follow the referee.
2. **Goal** adds one to the score and says "Goal!". **−1** takes one away.
3. A penalty: press **2:00** for the team. While the clock is stopped it waits, and runs when you press Start clock. While the clock runs it starts at once. For another length type it in the penalty's box, such as 5:00. Four minutes is 4:00. To type the same length in the same box again, press **end** first.
4. A goal ends a penalty early: press **end**.
5. A second player in the box has buttons of its own under **Second penalty**.
6. When the period ends, press **Stop clock** first, then **Next period**. Penalties that are still running wait for the next Start clock.
7. Overtime: type its length in the Clock box, such as 5:00.

To set the clock right, type the time in the Clock box.

**The sheet**

1. A goal: a new row in **Goal** with shirt numbers. Then press **Take** on Goal.
2. A penalty: a new row in **Penalty**. Then press **Take** on Penalty.
3. The end of a period: "yes", the shots and the title in **Score by period**.

Goal and Penalty show the newest row. To show an older one, type its number in **Goal to show** or **Penalty to show**.

**Take** shows a graphic and **Out** removes it. Graphics that share a place on screen also share a layer, so taking one replaces the one that is up there. Graphics on other layers stay until you press **Out**. Opening, Line-ups, Score by period, Three stars and League table fill the screen. Goal, Penalty, Player and Commentators share the lower part.

## Clear everything

For the next game, empty the same file, so the graphics stay connected to it. Select these cells and press Delete:

- **Goal**: B11 to H40, and Goal to show.
- **Penalty**: B11 to G50, and Penalty to show.
- **Score by period**: D7 to H9 and B14 to I15. Type the new title.
- **Line-ups**: the numbers. **Player** and **Three stars**: the numbers, the teams, and the words beside or under them. Type the new heading above the player.
- **Opening**: type the new start time.
- For new teams also **Players**: B4 to C28, and F4 to G28. Type over **Opening**.

In NoaCG set both scores to 0 and the period to 1, and press **Reset clock**.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in the cells with a dashed edge, which are the ones that are not locked:
  - `Opening!B4`, `H4`, `D12`, `J12`, `D13`, `J13` (team 1 and 2: names, short names, colours), `E2` event, `D10` message, `H10` start time.
  - `Players!B4:C28` and `F4:G28`. `Goal!B11:H40`, `E6`, `I6`. `Penalty!B11:G50`, `E6`.
  - `Line-ups`, team 1: `C9` G, `E5` LD, `E13` RD, `H5` LW, `H9` C, `H13` RW. Team 2: `Q9` G, `O13` LD, `O5` RD, `L13` LW, `L9` C, `L5` RW.
  - `Score by period!D7:H9`, `C2` title, `D4:H4` period names, `C11:C13` labels, `B14:C15` and `I14:I15` two rows of your own.
  - `Player!C4` number, `C10` team, `F3` heading, `F4:G7`. `Three stars!G5`, `C5`, `K5` numbers of star 1, 2, 3, `G10`, `C10`, `K10` teams, `F12`, `B12`, `J12` lines, `F2` title.
  - `League table!C5:C20`, `E5:I20`, `K5:K20`, `M5:M20`, `Q5:Q7`, `B2` title, `D4:I4` and `L4` headings. `Commentators!C3`, `C6`, `G3`, `G6`. `Score and clock!B3`.
- Colours are `Red`, `Blue`, `Green`, `Yellow`, `Orange`, `Violet`, `Teal` or `Black`.
- Write times as text, such as `07:41`.
- The period is a number: 4 is overtime, 5 a shoot-out. For a shoot-out add one goal in period 5 for the winner.
- A team is `1` or `2`, the first or the second in Opening. Players are shirt numbers, never names. A penalty on the bench has no number.
- Keep the rows in the order they happened, with no empty rows between.
- `Goal!H` is `PP`, `SH`, `EN` or `PS`, or empty. Goals with `PP` are counted as power-play goals.
- After writing, read `Opening!B14` and `H14`, `Players!D4:D28` and `H4:H28`, the names in `Line-ups`, `Goal!M11:M40`, `Penalty!I11:I50`, `Score by period!K8`, `Player!B12`, `Three stars!B13`, `F13` and `J13`, `League table!N5:N20` and `P8`. Red text says what to correct. Then read the NoaCG tab to check the result.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Up to 25 players in a team, 30 goals and 40 penalties. Two running penalties for each team. The score on Score and clock is not taken from the sheet: the buttons are faster, and the two can be compared.

Teams, players and the league in the example are invented.

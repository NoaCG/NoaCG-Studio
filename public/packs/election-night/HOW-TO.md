# Election Night: how it works

Graphics for a whole election evening. You type votes, and the graphics work out the percentages, the order and the change from last time. One Google Sheet or Excel file fills everything.

| Graphic | Shows |
| --- | --- |
| Countdown | A clock until the polls close, with a ring that empties |
| Results | Each party's share of the votes, and the change from last time |
| Gains and losses | How far each party went up or down, in percentage points |
| Seats | Every seat in the hall, and how many make a majority |
| Parties together | The seats of the parties you name, and whether they are a majority |
| Results strip | All shares in one line at the bottom |
| Count | A small mark in the corner: how much is counted, and Preliminary or Final |
| District | The candidates of one district, beside the picture |
| Candidate | One person with a number or a photo, the votes, and whether they are elected |
| Turnout | How many voted, compared with last time |
| Name | A person's name and title, with a party or without |
| Headline | The news of the moment |

## Set up once

1. **The graphics.** In NoaCG choose **Election Night** under the kits, and create the production.
2. **The sheet.** Open [election-night-sheet-empty.xlsx](https://noacg.studio/packs/election-night/election-night-sheet-empty.xlsx) in Excel, or upload it to Google Drive and open it as a Google Sheet. [election-night-sheet-example.xlsx](https://noacg.studio/packs/election-night/election-night-sheet-example.xlsx) is the same file filled in.
3. **Connect the first graphic.** Select it in the rundown and press **Connect data…**.
   - Google Sheet: share it as "Anyone with the link", open its **NoaCG** tab, copy the address and paste it.
   - Excel: save the file and close it, press **Local file…**, choose it, and pick the sheet **NoaCG**. Then open it in Excel again. Turn AutoSave off and press Ctrl+S after each change.
4. **Connect the others.** Open the **Data** tab and press **Fill more graphics…**. Tick them all and confirm. Every field finds its own row.

The logo in Countdown and the photo in Candidate are chosen in NoaCG.

## What goes where

Type in the cells with a dashed edge. The rest is worked out.

| Tab | You type |
| --- | --- |
| Parties | The election, how much is counted, the seats in the hall, and a row for each party |
| Seats together | The short names of the parties to count together |
| District | The names of the districts, how much of each is counted, and which one to show |
| Candidates | A row for each candidate: district, name, party, number, votes, and yes when elected |
| Candidate | The row in Candidates of the one to show |
| Turnout | How many voted, now and last time |
| Name, Headline | A list, and the row to show |
| Countdown | The words, and a time of day or a number of minutes |
| Words | The small words on the full screens, the strip and the corner |

Red words say what is wrong. Until it is corrected, everything that belongs together waits, and the graphics keep what was right. One wrong cell in Parties holds the shares, the seats, how much is counted and the word Final, so that new numbers never stand beside old ones.

## The numbers

- **Votes or shares.** Type votes when you have them. When you only have percentages, choose **Percent** in the tab Parties. In NoaCG's own table, type them with the sign: 26.2%.
- **How you type them.** In the sheet 58.7 and 58.7% are the same, with a point or a comma. Votes and seats can have a mark between the thousands: 12000, 12,000, 12.000 and 12 000 are the same.
- **Rounding.** Every share has one decimal and is rounded on its own. Together they can be 99.9 or 100.1.
- **Order.** Results and the strip are sorted by votes. Two parties with the same number of votes keep the order of the table.
- **Change.** The share on screen less the share from last time. Type 0 for a party that did not stand last time. Leave it empty to show no change.
- **Seats.** They come from the election office. The graphics do not work them out from the votes.
- **The hall.** The parties sit in the order of the table, from left to right. Seats that are not given yet are empty rings.
- **A majority** is more than half of the seats in the hall: 26 of 51. Type the seats in the hall: without them no majority is shown.
- **A district** changes as a whole. While something in it has red words, its name, count and candidates all wait.
- **Counted.** It says 100% only when everything is counted: 99.97 is shown as 99.9%.
- **Decimal mark.** With a comma the numbers are written 1 234 and 23,4 %.

## During the count

1. Type the new votes, seats and how much is counted. What is on air moves to the new numbers.
2. If a number was wrong, type the right one. The shares, the order and the changes follow.
3. When everything is counted, type **Final** for the corner in the tab Words.

**Take** shows a graphic and **Out** removes it. **Count** and **Results strip** stay at the top, under the monitors, whatever you select. The full screens cover the strip and the corner, so those can stay up. Candidate, Turnout, Name and Headline share a place: taking one replaces the one that is up there. District has a place of its own on the right.

**Countdown.** With a time such as 20:00 it counts to that time of day. If the page is opened again after that time, it counts to the same time tomorrow, so press Out when the polls have closed. With minutes it starts when you press Take. Pause, resume, one minute more and one minute less are buttons.

## The next election

Empty the white cells of Parties, Seats together, District, Candidates, Turnout, Name and Headline, and type the new ones. Use the same file, so the graphics stay connected to it.

## If an agent fills it

Give the agent this file and the sheet. The rules for it:

- Write only in cells that are not locked:
  - `Parties!B2` election, `B5` counted, `C5` seats in the hall, `E5` decimal mark, `F5` `Votes` or `Percent`, `B11:H30` party, short name, colour, votes, seats, last share, last seats.
  - `Seats together!B5:I5` short names, `B2`, `B15`, `B17`, `B19` words.
  - `District!B2` the district to show, `D3` a word, `K6:L45` districts and how much is counted.
  - `Candidates!B5:G304` district, name, party short name, number, votes, `yes` or empty.
  - `Candidate!C3` a row, `C6`, `D9` words. `Turnout!C5`, `C7`, and the words in `B3`, `B7`.
  - `Name!C3` and `B6:D25`, `Headline!C3` and `B6:C25`, `Countdown!B3`, `B5`, `C7`, `C9`, `Words!C4:C12`.
- Colours are `Red`, `Orange`, `Yellow`, `Lime`, `Green`, `Teal`, `Sky`, `Blue`, `Violet`, `Pink`, `Brown`, `Grey` or `Black`, or a code such as `#2460b8`.
- Write votes and seats as numbers: `1888`. Write percentages as text: `"58.7"`. A percentage of 1 or less that is written as a number gets red words, because it may be a hundredth of what was meant.
- After writing, read `Parties!B6`, `B7` and `L11:L30`, `Seats together!B7`, `District!B4` and `M6:M45`, `Candidates!H5:H304`, `Candidate!B4`, `Turnout!B8`, `Name!B4` and `E6:E25`, `Headline!B4`, `Countdown!B10`. Red text says what to correct. Then read the NoaCG tab.
- An .xlsx written by a program must be recalculated and saved before NoaCG can read it.

## Limits

Up to 20 parties, 40 districts and 300 candidates. District shows 20 candidates. When more stand there, the sheet picks the elected and then those with most votes, and the shares are still of all votes in the district. With more than eight parties, names that do not fit are left out and the short names stay. A hall of more than 1,000 seats is drawn with 1,000 rings.

The election, parties, people and places in the example are invented.

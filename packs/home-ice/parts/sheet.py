"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/home-ice/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)
LibreOffice works the formulas out, so a program that reads only saved values finds them.
Only functions that Excel, Google Sheets and LibreOffice share are used.

A tab for each graphic, drawn like it. A fact is typed once, in a cell with a dashed edge; the
NoaCG tab is what the graphics read (docs/work-specs/type-on-graphic/spec.md, "The workbook").
"""
import json, pathlib, shutil, subprocess, sys, tempfile
from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Protection, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.properties import PageSetupProperties

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent
INK, ICE, PAPER, WHITE, RED, LINE, DIM, YELLOW, SOFT = '16222D', 'EAF3F7', 'F6FAFC', 'FFFFFF', 'CF2233', '2A5FB8', '5B7282', 'F4B91F', 'B9C7D0'
# The cloth and the letters of a team's colour. A second team in the first one's colour plays in white.
CLOTH = {'Red': ('C4202F', WHITE), 'Blue': ('1C4EA8', WHITE), 'Green': ('11714A', WHITE), 'Yellow': ('F4B91F', INK), 'Orange': ('EA641A', WHITE), 'Violet': ('5A359F', WHITE), 'Teal': ('0B7F86', WHITE), 'Black': ('252C33', WHITE)}
COLOURS = list(CLOTH)
COLOUR_LIST = '{' + ';'.join(f'"{c}"' for c in COLOURS) + '}'
BIG, TEXT = 'Impact', 'Arial Narrow'  # both come with Excel
SPOTS = ['G', 'LD', 'RD', 'LW', 'C', 'RW']
PLAYERS, GOALS, PENALTIES, CLUBS, PERIODS = 25, 30, 40, 16, 5
P0, G0, E0, C0 = 4, 11, 11, 5   # first rows of the lists
PL, GL, EL, CL = P0 + PLAYERS - 1, G0 + GOALS - 1, E0 + PENALTIES - 1, C0 + CLUBS - 1

EXAMPLE = {
    'game': {'Event name': 'Winter League', 'Start time': '18:30', 'Commentator 1': 'Ida Falk', 'Commentator 2': 'Joel Marsh', 'Period title': 'After the 2nd period', 'Table title': 'Winter League'},
    'teams': [('North Pier', 'NPI', 'Blue'), ('Timber Falls', 'TIM', 'Orange')],
    'players': [
        [(31, 'Elias Roth', 'G'), (30, 'Noah Pettersen', None), (4, 'Mika Saarni', 'LD'), (22, 'Owen Hartley', 'RD'), (5, 'Karel Blaha', None), (44, 'Ryan Maddox', None), (9, 'Leo Marchetti', 'LW'), (17, 'Viktor Lundell', 'C'), (11, 'Jonas \u00c5ker\u00f6', 'RW'), (18, 'Finn Delaney', None), (23, 'Oskar Brandt', None), (71, 'Mateusz Zawada', None)],
        [(1, 'Pavel Dvorsky', 'G'), (35, 'Eetu Rinne', None), (6, 'Tom Baird', 'LD'), (27, 'Henrik Moe', 'RD'), (3, 'Colin Ashby', None), (55, 'Jan Kratky', None), (19, 'Luc Perrin', 'LW'), (88, 'Sami Ketola', 'C'), (14, 'Adam Novotny', 'RW'), (10, 'Nils Ekdahl', None), (21, 'Dylan Foss', None), (77, 'Toma\u0161 \u010cern\u00fd', None)]],
    'goals': [(1, '07:41', 1, 17, 9, 4, 'PP'), (1, '12:05', 2, 88, 19, None, None), (2, '24:18', 1, 9, None, None, None), (2, '31:52', 2, 14, 88, 27, None), (2, '38:27', 1, 17, 11, None, None)],
    'penalties': [(1, '06:20', 2, 6, 2, 'Tripping'), (1, '15:33', 1, 5, 2, 'Interference'), (2, '22:47', 1, 18, 2, 'High-sticking'), (2, '29:14', 2, 21, 4, 'High-sticking'), (2, '35:10', 2, 27, 2, 'Hooking')],
    'periods': [('yes', 9, 14), ('yes', 12, 12)],
    'shown': [('Goalkeeper', 1, 31, None), (None, 1, 17, '2 goals'), (None, 1, 31, '24 saves'), (None, 2, 88, '1 goal, 1 assist')],
    'numbers': [('Saves', 24), ('Shots against', 26), ('Games this season', 14)],
    'table': [('Timber Falls', 11, 2, 1, 4, 66, 41), ('Copper Bay', 10, 2, 2, 4, 61, 44), ('North Pier', 10, 1, 2, 5, 58, 43), ('Stonebridge', 8, 2, 1, 7, 52, 50), ('East Harbour', 7, 1, 2, 8, 47, 52), ('Lake Orrin', 5, 2, 2, 9, 43, 57), ('Silver Creek', 4, 1, 1, 12, 38, 63), ('Old Mill', 3, 1, 1, 13, 34, 49)],
}
# What is emptied for the next game, as Start here and HOW-TO.md say it.
NEXT_GAME = [
    ('Goal', f'B{G0}:H{GL}', 'I6'), ('Penalty', f'B{E0}:G{EL}', 'E6'), ('Score by period', 'D7:H9', 'B14:I15'),
    ('Line-ups', 'C9', 'E5', 'E13', 'H5', 'H9', 'H13', 'L5', 'L9', 'L13', 'O5', 'O13', 'Q9'), ('Player', 'C4', 'C10', 'F4:G7'), ('Three stars', *(f'{c}{r}' for c in 'CGK' for r in (5, 10)), 'B12', 'F12', 'J12'),
    ('Players', f'B{P0}:C{PL}', f'F{P0}:G{PL}'),
]
T1, T2 = 'Opening!$B$4', 'Opening!$H$4'
S1, S2, K1, K2 = 'Opening!$D$12', 'Opening!$J$12', 'Opening!$D$13', 'Opening!$J$13'


# MATCH and COUNTIFS read * ? < > = in a name as signs, so names are only ever compared as text.
def same(a, b):
    return f'({a}&""={b}&"")'


def cell(ref):
    """A name inside a list for a graphic, where | parts the columns and a line break the rows."""
    return f'SUBSTITUTE(SUBSTITUTE({ref},"|","/"),CHAR(10)," ")'


def side_of(ref):
    """1 or 2 for the first or the second team. A team's name is taken too, but the number goes first: a team may be named "2"."""
    return f'IF({ref}&""="1",1,IF({ref}&""="2",2,IF({ref}&""="","",IF({same(ref, T1)},1,IF({same(ref, T2)},2,"")))))'


def player(team, number, col=1):
    """The name (or, col 0, the row) of a shirt number in team 1 or 2, or an empty text."""
    key = {1: ('$J', '$C'), 2: ('$K', '$G')}
    # MATCH takes "?" for any number, and that is what somebody types who does not know it yet.
    exact = f'SUBSTITUTE(SUBSTITUTE(SUBSTITUTE({number}&"","~","~~"),"?","~?"),"*","~*")'
    at = lambda t: f'MATCH({exact},Players!{key[t][0]}${P0}:{key[t][0]}${PL},0)'
    # Only "not found" is an empty text. Any other error stays one, so NoaCG keeps what it had.
    one = lambda t: f'IF(ISNA({at(t)}),"",INDEX(Players!{key[t][1]}${P0}:{key[t][1]}${PL},{at(t)})&"")'
    return f'IF(OR({number}&""="",{team}&""=""),"",IF({team}=1,{one(1)},{one(2)}))'


def last(ref):
    return f'TRIM(RIGHT(SUBSTITUTE(TRIM({ref})," ",REPT(" ",60)),60))'


def clock(ref):
    """A time typed as text stays; one the program took for a time of day is a part of a day."""
    mins = f'ROUND({ref}*1440,0)'
    return f'IF(ISNUMBER({ref}),TEXT(INT({mins}/60),"00")&":"&TEXT(MOD({mins},60),"00"),{ref}&"")'


def timed(ref):
    """Whether this is a time: written like one, or taken by the program for a part of a day."""
    return f'IF(ISNUMBER({ref}),{ref}<5,OR(ISNUMBER(FIND(":",{ref})),ISNUMBER(FIND(".",{ref}))))'


class Tab:
    """One tab, painted over its margins, with the words and cells of a graphic on it."""

    def __init__(self, wb, title, widths, rows, tall=24):
        self.ws, self.last = wb.create_sheet(title), get_column_letter(len(widths))
        self.ws.sheet_view.showGridLines = False
        for i, w in enumerate(widths, 1):
            self.ws.column_dimensions[get_column_letter(i)].width = w
        for r in range(1, rows + 1):
            self.ws.row_dimensions[r].height = tall
        self.paint(f'A1:{self.last}{rows}', ICE)
        self.ws.sheet_properties.tabColor = YELLOW
        self.ws.page_setup.orientation, self.ws.page_setup.fitToWidth, self.ws.page_setup.fitToHeight = 'landscape', 1, 0
        self.ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)

    def cells(self, ref):
        """The cells of a block, on a tab or on a sheet of a workbook."""
        got = getattr(self, 'ws', self)[ref]
        return [c for row in got for c in row] if isinstance(got, tuple) else [got]

    def paint(self, ref, colour):
        for c in self.cells(ref):
            c.fill = PatternFill('solid', fgColor=colour, bgColor=colour)

    def tall(self, heights):
        for r, h in heights.items():
            self.ws.row_dimensions[r].height = h

    def put(self, ref, value=None, bg=None, fg=INK, size=14, at='center', face=TEXT, bold=True, typed=False, row=False, wrap=False, fmt=None):
        """A value on one cell or on a block of them. One to type in (`typed`, or in a `row`
        of a list) has a dashed edge and is not locked."""
        if ':' in ref:
            self.ws.merge_cells(ref)
        first = self.cells(ref)[0]
        first.value = value
        for c in self.cells(ref):
            if bg:
                c.fill = PatternFill('solid', fgColor=bg, bgColor=bg)
            if typed or row:
                edge = Side(style='dashed', color=SOFT) if row else Side(style='mediumDashed', color=DIM)
                box = range_of(ref)
                c.border = Border(left=edge if c.column == box[0] else None, right=edge if c.column == box[2] else None, top=edge if c.row == box[1] else None, bottom=edge if c.row == box[3] else None)
                c.protection = Protection(locked=False)
        first.font = Font(name=face, size=size, bold=bold and face != BIG, color=fg)
        first.alignment = Alignment(horizontal=at, vertical='center', indent=1 if at != 'center' else 0, wrap_text=wrap, shrink_to_fit=not wrap)
        if fmt:
            first.number_format = fmt
        return first

    def note(self, ref, text, size=11, at='left', fg=DIM, wrap=False):
        return self.put(ref, text, None, fg, size, at, bold=False, wrap=wrap)

    def check(self, ref, formula):
        return self.put(ref, formula, None, 'C00000', 11, 'left')

    def aside(self, ref, value):
        """A cell that other cells count with, never shown."""
        self.put(ref, value, fmt=';;;')

    def cloth(self, ref, colour):
        """The colour of a team on these cells, from the cell that names it; no colour leaves them dark."""
        for name, (bg, fg) in CLOTH.items():
            self.when(ref, f'{colour}="{name}"', bg, fg)
            self.when(ref, f'{colour}="Away {name}"', WHITE, bg if name != 'Yellow' else INK)

    def when(self, ref, formula, bg, fg):
        self.ws.conditional_formatting.add(ref, FormulaRule(formula=[formula], fill=PatternFill('solid', bgColor=bg, fgColor=bg), font=Font(color=fg)))

    def menu(self, ref, source, strict=True, why=''):
        v = DataValidation(type='list', formula1=source, allow_blank=True)
        v.showErrorMessage, v.error = strict, why or 'Choose one from the list.'
        self.ws.add_data_validation(v)
        v.add(ref)

    def teams(self):
        """The names and colours of both teams in the margin, for this tab's lists and colours."""
        for r, f in enumerate((f'={T1}&""', f'={T2}&""', f'={K1}&""', f'={shirt(2)}'), 1):
            self.aside(f'A{r}', f)

    def line(self, ref):
        for c in self.cells(ref):
            c.border = Border(bottom=Side(style='thick', color=ICE), left=c.border.left, right=c.border.right, top=c.border.top)


def range_of(ref):
    from openpyxl.utils import range_boundaries
    return range_boundaries(ref)


def shirt(side):
    """The colour a team plays in. In a game of two blue teams the second plays in white, on every graphic."""
    second = f'IF(AND({K1}={K2},{K1}<>""),"Away ","")&{K2}'
    return f'{K1}&""' if side == 1 else second if side == 2 else f'IF({side}=1,{K1}&"",IF({side}=2,{second},""))'


def graphics_of_kit():
    """The kit's graphics with their fields: the title, the kind and the sample."""
    source = (pathlib.Path(__file__).resolve().parent / 'graphics.mjs').as_uri()
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', f"import {{graphics}} from '{source}';console.log(JSON.stringify(graphics))"]))


def build(filled):
    wb = Workbook()
    wb.remove(wb.active)
    game = lambda what, usual=None: EXAMPLE['game'].get(what, usual) if filled else usual
    typed, listed = dict(typed=True), dict(row=True)

    # ---- Start here ----
    st = Tab(wb, 'Start here', [3, 120, 3], 37, 22)
    text = [
        ('Home Ice', 2), ('Each tab looks like one graphic. Type where the value shows.', 1),
        ('Cells with a dashed edge are yours. Everything else is worked out for you.', 0),
        ('', 0), ('Before the game', 1),
        ('1. Opening: the two teams, their short names and colours, the event and the start time.', 0),
        ('2. Players: shirt numbers and names.', 0),
        ('3. Line-ups: a shirt number on each jersey. The names follow.', 0),
        ('4. Commentators, and League table if you want to show it.', 0),
        ('', 0), ('During the game', 1),
        ('The score, the clock and the running penalties are buttons in NoaCG. They are not in this file.', 0),
        ('1. Goal: a row for each goal, with shirt numbers. The graphic shows the newest.', 0),
        ('2. Penalty: a row for each penalty. The graphic shows the newest.', 0),
        ('3. Score by period: "yes" when a period is over, and the shots.', 0),
        ('4. Player and Three stars: the shirt numbers to show.', 0),
        ('Save the file after each change. What you save goes to the graphics, also to one that is on air.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('Excel: save and close this file. In NoaCG select the first graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Open the file in Excel again, turn AutoSave off and press Ctrl+S after each change.', 0),
        ('Google Sheets: upload this file to Google Drive, open it as a Google Sheet, share it as "Anyone with the link", open the NoaCG tab and copy the address. In NoaCG select the first graphic, press "Connect data" and paste the address.', 0),
        ('Then press "Fill more graphics" in the Data tab. It connects the others to the same file.', 0),
        ('', 0), ('The next game', 1),
        ('Empty this same file, so the graphics stay connected. Drag over the cells with a dashed edge and press Delete:', 0),
        (f'Goal: B{G0} to H{GL}, and Goal to show. Penalty: B{E0} to G{EL}, and Penalty to show. Score by period: D7 to H9 and B14 to I15, and type the new title.', 0),
        ('Line-ups: the numbers. Player and Three stars: the numbers, the teams and the words beside or under them. Type the new heading above the player, and the new start time in Opening.', 0),
        (f'For new teams also Players: B{P0} to C{PL} and F{P0} to G{PL}, and type over Opening.', 0),
        ('', 0), ('Good to know', 1),
        ('Red words say what to correct. Until then the graphics keep what they had.', 0),
        ('Do not change a number in Players once it stands in Goal or Penalty.', 0),
        ('A game won in a shoot-out: add one goal in period 5 for the winner.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for r, (words, big) in enumerate(text, 2):
        st.put(f'B{r}', words, None, INK, {0: 12, 1: 16, 2: 34}[big], 'left', BIG if big == 2 else TEXT, bool(big), wrap=True)
        st.ws.row_dimensions[r].height = {0: 20 if len(words) < 150 else 38, 1: 26, 2: 50}[big]
        if not words:
            st.ws.row_dimensions[r].height = 10

    # ---- Opening: the two teams ----
    op = Tab(wb, 'Opening', [3, 10, 14, 14, 12, 8, 3, 8, 12, 14, 14, 10, 3], 17)
    op.tall({1: 10, 2: 34, 3: 14, 4: 44, 5: 44, 6: 44, 7: 8, 8: 6, 9: 8, 10: 40, 11: 20, 12: 28, 13: 28, 14: 20, 15: 10})
    op.aside('A1', f'={K1}&""'), op.aside('A2', f'={shirt(2)}')
    # Two colour rules never share a cell: which one wins differs between programs.
    for block, side, colour in (('B3:F10', 'B3:F7 B9:F9 B10:C10', '$A$1'), ('H3:L10', 'H3:L7 H9:L9 J10:L10', '$A$2')):
        op.paint(block, INK)
        op.cloth(side, colour)
    op.paint('B8:F8', WHITE), op.paint('H8:L8', WHITE)
    for r in range(3, 11):
        op.put(f'G{r}', '╳' if r in (4, 5, 6) else None, INK, WHITE, 16)
    op.put('E2:I2', game('Event name'), PAPER, INK, 20, **typed)
    for ref, team in (('B4:F6', 0), ('H4:L6', 1)):
        op.put(ref, EXAMPLE['teams'][team][0] if filled else None, None, WHITE, 48, face=BIG, **typed)
    op.put('D10:G10', game('Message', 'Starting soon'), PAPER, INK, 20, **typed)
    op.put('H10:I10', game('Start time'), RED, WHITE, 20, fmt='@', **typed)
    for (word, cell_, chk), t in ((('B', 'D', 'B'), 0), (('H', 'J', 'H'), 1)):
        second = get_column_letter(ord(word) - 63)
        op.note(f'{word}12:{second}12', 'Short name', 12, 'right'), op.note(f'{word}13:{second}13', 'Colour', 12, 'right')
        op.put(f'{cell_}12', EXAMPLE['teams'][t][1] if filled else None, PAPER, INK, 16, **typed)
        op.put(f'{cell_}13', EXAMPLE['teams'][t][2] if filled else ('Blue', 'Red')[t], PAPER, INK, 14, **typed)
        end = get_column_letter(ord(word) - 60)
        op.check(f'{chk}14:{end}14', f'=IF(AND({cell_}13<>"",SUMPRODUCT(({COLOUR_LIST}={cell_}13)*1)=0),"Choose a colour from the list",' + (f'IF(AND(B4<>"",{same(T1, T2)}),"Both teams have the same name",IF(AND(D13=J13,D13<>""),"Same colour as the other team: shown in a white jersey",""))' if t else '""') + ')')
        op.menu(f'{cell_}13', '"' + ','.join(COLOURS) + '"')
    op.note('B16:L16', 'Leave the start time empty to hide it. Keep the short names to three letters: they stand on the score bug.')

    # ---- Players ----
    pl = Tab(wb, 'Players', [3, 9, 32, 30, 4, 9, 32, 30, 3, 3, 3], PL + 1)
    pl.teams()
    pl.tall({1: 10, 2: 40, 3: 20})
    for t, (n, name, chk, key) in enumerate((('B', 'C', 'D', 'J'), ('F', 'G', 'H', 'K'))):
        pl.put(f'{n}2:{name}2', f'=IF(A{t + 1}="","Team {t + 1}",A{t + 1})', INK, WHITE, 26, 'left', BIG)
        pl.cloth(f'{n}2:{name}2', f'$A${t + 3}')
        pl.note(f'{n}3', 'Number', 12, 'center'), pl.note(f'{name}3', 'Name', 12)
        for i in range(PLAYERS):
            r = i + P0
            row = EXAMPLE['players'][t][i] if filled and i < len(EXAMPLE['players'][t]) else (None, None, None)
            pl.put(f'{n}{r}', row[0], WHITE, INK, 16, **listed)
            pl.put(f'{name}{r}', row[1], WHITE, INK, 14, 'left', **listed)
            pl.aside(f'{key}{r}', f'={n}{r}&""')
            pl.check(f'{chk}{r}', f'=IF(AND({n}{r}<>"",SUMPRODUCT({same(f"${n}${P0}:${n}${PL}", f"{n}{r}")}*1)>1),"This number is here twice",IF(AND({n}{r}<>"",{name}{r}=""),"The name is missing",""))')
    pl.ws.freeze_panes = 'A4'

    # ---- Line-ups: a rink with a jersey for each of the six ----
    li = Tab(wb, 'Line-ups', [3, 2, 21, 2, 21, 1, 2, 21, 2, 1, 2, 21, 1, 2, 21, 2, 21, 2, 3], 17)
    li.teams()
    li.tall({1: 10, 2: 40, 3: 8, 4: 14, 8: 16, 12: 16, 16: 14, 17: 30})
    li.put('B2:I2', '=IF(A1="","Team 1",A1)', INK, WHITE, 28, face=BIG), li.put('K2:R2', '=IF(A2="","Team 2",A2)', INK, WHITE, 28, face=BIG)
    li.cloth('B2:I2', '$A$3'), li.cloth('K2:R2', '$A$4')
    li.paint('J2', INK)
    li.paint('B4:R16', PAPER)
    li.paint('F4:F16', LINE), li.paint('M4:M16', LINE), li.paint('J4:J16', RED)
    # Where each spot stands on the rink: the column, and the first of its three rows.
    spots = {1: {'G': ('C', 9), 'LD': ('E', 5), 'RD': ('E', 13), 'LW': ('H', 5), 'C': ('H', 9), 'RW': ('H', 13)},
             2: {'G': ('Q', 9), 'RD': ('O', 5), 'LD': ('O', 13), 'RW': ('L', 5), 'C': ('L', 9), 'LW': ('L', 13)}}
    # The name of each spot stands in the margin; one that begins with "? " says what is wrong.
    named = {(t, s): 5 + (t - 1) * 6 + i for t in spots for i, s in enumerate(SPOTS)}
    for t, places in spots.items():
        starts = {p[2]: p[0] for p in EXAMPLE['players'][t - 1] if p[2]} if filled else {}
        for spot, (col, r) in places.items():
            li.tall({r: 32, r + 1: 5, r + 2: 20})
            li.put(f'{col}{r}', starts.get(spot), INK, WHITE, 24, face=BIG, **typed)
            li.cloth(f'{col}{r}', f'$A${t + 2}')
            li.paint(f'{col}{r + 1}', WHITE)
            name = player(str(t), f'{col}{r}')
            often = '(' + '+'.join(f'N({c}{n}&""={col}{r}&"")' for c, n in places.values()) + ')'
            said = f'$A${named[t, spot]}'
            li.aside(said, f'=IF({col}{r}="","",IF({name}="","? not in Players",IF({often}>1,"? here twice",{name})))')
            li.put(f'{col}{r + 2}', f'="{spot}  "&{said}', INK, WHITE, 13)
            li.when(f'{col}{r + 2}', f'ISNUMBER(FIND("  ? ",{col}{r + 2}))', RED, WHITE)
    li.note('B17:R17', 'Type a shirt number on each jersey. The names come from Players.', 12)
    spot_no = lambda t, s: f"'Line-ups'!${spots[t][s][0]}${spots[t][s][1]}"

    team_list, team_head = '"1,2"', '="1 "&'+S1+'&", 2 "&'+S2

    # ---- Goal: the graphic, and a row for each goal ----
    go = Tab(wb, 'Goal', [3, 9, 10, 24, 11, 11, 11, 11, 26, 34, 9, 9, 40, 3, 3, 3, 3], GL + 1, 21)
    go.teams()
    go.tall({1: 10, 2: 36, 3: 36, 4: 30, 5: 10, 6: 28, 7: 10, 8: 4, 9: 10, 10: 22})
    # ---- Penalty: the same ----
    pe = Tab(wb, 'Penalty', [3, 9, 10, 24, 11, 11, 32, 30, 44, 3, 3, 3, 3], EL + 1, 21)
    pe.teams()
    pe.tall({1: 10, 2: 36, 3: 36, 4: 30, 5: 10, 6: 28, 7: 10, 8: 4, 9: 10, 10: 22})
    AT = {'Goal word': 'Goal!$E$6', 'Show goal': 'Goal!$I$6', 'Show penalty': 'Penalty!$E$6'}

    def nth(tab, first, end, col, show, count):
        """A column of the goal or penalty that is shown: the chosen one, else the newest."""
        key = f'{tab}!${count}${first}:${count}${end}'
        return f'INDEX({tab}!${col}${first}:${col}${end},MATCH(IF(COUNTIF({key},{AT[show]})=1,{AT[show]},MAX({key})),{key},0))'
    goal = lambda col: nth('Goal', G0, GL, col, 'Show goal', 'P')
    pen = lambda col: nth('Penalty', E0, EL, col, 'Show penalty', 'K')
    # Nothing before the first one; after that an error stays an error, so NoaCG keeps what it had.
    have = lambda f: f'IF(SUM({"Goal!$P$%d:$P$%d" % (G0, GL) if f.startswith("INDEX(Goal") else "Penalty!$K$%d:$K$%d" % (E0, EL)})=0,"",'
    safe = lambda f, show='{}&""': have(f) + show.replace('{}', f) + ')'
    safe_clock = lambda f: have(f) + clock(f) + ')'
    pick = lambda n, first, end, what: f'=IF({AT[what]}="","Empty shows the newest. 1 is the first one, 2 the second",IF(ISNUMBER({AT[what]}),IF(COUNTIF({n}${first}:{n}${end},{AT[what]})=0,"There are only "&MAX({n}${first}:{n}${end})&" finished rows, so the newest shows","Shows that one until you empty this"),"Type a number, or leave it empty"))'

    go.aside('A5', f'={have(goal("N"))}{shirt(goal("N"))})')
    go.put('B2:C3', f'={safe(goal("E"))}', INK, WHITE, 40, face=BIG), go.put('D2:I3', f'={safe(goal("I"))}', INK, WHITE, 34, 'left', BIG)
    go.cloth('B2:I3', '$A$5')
    go.paint('B4:C4', WHITE)
    go.put('D4', f'={safe_clock(goal("C"))}', INK, WHITE, 16), go.put('E4:I4', f'={safe(goal("J"))}', PAPER, INK, 15, 'left')
    for r, short, score in ((2, S1, 'K'), (3, S2, 'L')):
        go.put(f'J{r}', f'={short}&""', INK, WHITE, 20, 'left', BIG), go.put(f'K{r}', f'={safe(goal(score))}', INK, WHITE, 24, face=BIG)
    go.paint('J4:K4', INK)
    go.note('B6:D6', 'Word on the goal moment', 12, 'right'), go.put('E6:F6', 'Goal!', PAPER, INK, 14, **typed)
    go.note('G6:H6', 'Goal to show', 12, 'right'), go.put('I6', None, PAPER, INK, 14, **typed)
    go.note('J6:M6', pick('$P', G0, GL, 'Show goal'), 12)
    heads = ['Period', 'Time', team_head, 'Scorer no.', 'Assist no.', '2nd assist', 'Note', 'Scorer', 'Assists', '=A1&""', '=A2&""']
    for c, words in zip('BCDEFGHIJKL', heads):
        go.note(f'{c}10', words, 12, 'left' if c in 'IJ' else 'center')
    for i in range(GOALS):
        r = i + G0
        row = EXAMPLE['goals'][i] if filled and i < len(EXAMPLE['goals']) else (None,) * 7
        for col, v in zip('BCDEFGH', row[:2] + (row[2],) + row[3:]):
            go.put(f'{col}{r}', v, WHITE, RED if col == 'H' else INK, 14, 'center', fmt='@' if col == 'C' else None, **listed)
        of = f'Q{r}'
        go.aside(of, f'={side_of(f"D{r}")}')
        who = lambda c: player(of, f'{c}{r}')
        # Counted once it is whole and every number in it is somebody's. A goal of the shoot-out needs only its team.
        known = ','.join(f'OR({c}{r}="",{who(c)}<>"")' for c in 'EFG')
        go.aside(f'N{r}', f'=IF(ISNA(MATCH(B{r},{{1;2;3;4;5}},0)),"",IF(AND(OR(B{r}=5,AND(C{r}<>"",E{r}<>"")),OR(C{r}="",{timed(f"C{r}")}),{known}),{of},""))')
        go.put(f'I{r}', f'={who("E")}', WHITE, INK, 14, 'left')
        man = lambda c: f'IF({c}{r}&""="","",{c}{r}&IF({who(c)}="",""," "&{who(c)}))'
        go.put(f'J{r}', f'={man("F")}&IF(AND(F{r}<>"",G{r}<>""),", ","")&{man("G")}', WHITE, DIM, 12, 'left', bold=False)
        for col, n in (('K', 1), ('L', 2)):
            go.put(f'{col}{r}', f'=IF(N{r}="","",SUMPRODUCT(($N${G0}:N{r}={n})*1))', WHITE, INK, 14)
        missing = lambda c: f'IF(AND({c}{r}<>"",{who(c)}=""),"Number "&{c}{r}&" is not in Players",'
        go.check(f'M{r}', f'=IF(B{r}&C{r}&D{r}&E{r}&F{r}&G{r}&H{r}="","",IF(B{r}="","Type the period, 1 to 5",IF(ISNA(MATCH(B{r},{{1;2;3;4;5}},0)),"The period is a number from 1 to 5",IF({of}="","Type the team, 1 or 2",IF(IF(C{r}="",B{r}<>5,NOT({timed(f"C{r}")})),"Type the time, such as 12:05",IF(AND(E{r}="",B{r}<>5),"Type the number of the scorer",{missing("E")}{missing("F")}{missing("G")}"")))))))))')
        short = lambda c: f'IF({who(c)}="",{c}{r}&"",{last(who(c))})'
        go.aside(f'O{r}', f'=IF(N{r}="","",{cell(clock(f"C{r}"))}&"|"&N{r}&"|"&{cell(f"E{r}")}&"|"&{cell(f"I{r}")}&"|"&{cell(short("F"))}&IF(AND(F{r}<>"",G{r}<>""),", ","")&{cell(short("G"))}&"|"&{cell(f"H{r}")}&CHAR(10))')
        go.aside(f'P{r}', f'=IF(N{r}="","",COUNT(N${G0}:N{r}))')
    for n in (1, 2):
        for name, (bg, fg) in CLOTH.items():
            go.when(f'C{G0}:C{GL}', f'AND($N{G0}={n},$A${n + 2}="{name}")', bg, fg)
            pe.when(f'C{E0}:C{EL}', f'AND($J{E0}={n},$A${n + 2}="{name}")', bg, fg)
    go.menu(f'B{G0}:B{GL}', '"1,2,3,4,5"', why='1, 2, 3, then 4 for overtime and 5 for a shoot-out.')
    go.menu(f'D{G0}:D{GL}', team_list, why='1 or 2: the first or the second team in Opening.')
    go.menu(f'H{G0}:H{GL}', '"PP,SH,EN,PS"', strict=False)
    go.ws.freeze_panes = f'A{G0}'

    pe.aside('A5', f'={have(pen("J"))}{shirt(pen("J"))})')
    for col, bg in (('B', 'FFFFFF'), ('C', RED)):
        pe.paint(f'{col}2:{col}4', bg)
    pe.put('B2:C3', f'={safe(pen("F"))}', RED, WHITE, 40, face=BIG), pe.put('B4:C4', 'min', RED, WHITE, 14)
    pe.put('D2:D3', f'={safe(pen("E"))}', INK, WHITE, 34, 'right', BIG), pe.put('E2:H3', f'={safe(pen("H"))}', INK, WHITE, 34, 'left', BIG)
    pe.cloth('D2:H3', '$A$5')
    pe.put('D4', f'={safe_clock(pen("C"))}', INK, WHITE, 16), pe.put('E4:G4', f'={safe(pen("G"))}', PAPER, INK, 15, 'left')
    pe.put('H4', f'={have(pen("J"))}IF({pen("J")}=1,{T1},{T2})&"")', PAPER, DIM, 13, 'right', bold=False)
    pe.note('B6:D6', 'Penalty to show', 12, 'right'), pe.put('E6', None, PAPER, INK, 14, **typed), pe.note('F6:I6', pick('$K', E0, EL, 'Show penalty'), 12)
    for c, words in zip('BCDEFGH', ['Period', 'Time', team_head, 'Player no.', 'Minutes', 'Reason', 'Player']):
        pe.note(f'{c}10', words, 12, 'left' if c in 'GH' else 'center')
    for i in range(PENALTIES):
        r = i + E0
        row = EXAMPLE['penalties'][i] if filled and i < len(EXAMPLE['penalties']) else (None,) * 6
        for col, v in zip('BCDEFG', row[:2] + (row[2],) + row[3:]):
            pe.put(f'{col}{r}', v, WHITE, INK, 14, 'left' if col == 'G' else 'center', fmt='@' if col == 'C' else None, **listed)
        of = f'M{r}'
        pe.aside(of, f'={side_of(f"D{r}")}')
        pe.aside(f'J{r}', f'=IF(OR(ISNA(MATCH(B{r},{{1;2;3;4;5}},0)),C{r}="",NOT({timed(f"C{r}")}),NOT(ISNUMBER(F{r})),H{r}=""),"",{of})')
        # A penalty on the bench has no number: the team's name stands there.
        pe.put(f'H{r}', f'=IF({of}="","",IF(E{r}="",IF({of}=1,{T1},{T2})&"",{player(of, f"E{r}")}))', WHITE, INK, 14, 'left')
        pe.check(f'I{r}', f'=IF(B{r}&C{r}&D{r}&E{r}&F{r}&G{r}="","",IF(ISNA(MATCH(B{r},{{1;2;3;4;5}},0)),"Type the period, a number from 1 to 5",IF({of}="","Type the team, 1 or 2",IF(OR(C{r}="",NOT({timed(f"C{r}")})),"Type the time, such as 12:05",IF(NOT(ISNUMBER(F{r})),"Type the minutes, such as 2",IF(H{r}="",IF(E{r}="","Name the teams in Opening","Number "&E{r}&" is not in Players"),""))))))')
        pe.aside(f'K{r}', f'=IF(J{r}="","",COUNT(J${E0}:J{r}))')
        pe.aside(f'L{r}', f'=IF(J{r}="",0,F{r})')
    pe.menu(f'B{E0}:B{EL}', '"1,2,3,4,5"', why='1, 2, 3, then 4 for overtime and 5 for a shoot-out.')
    pe.menu(f'D{E0}:D{EL}', team_list, why='1 or 2: the first or the second team in Opening.')
    pe.menu(f'F{E0}:F{EL}', '"2,4,5,10,20"', strict=False)
    pe.ws.freeze_panes = f'A{E0}'

    # ---- Score by period ----
    pr = Tab(wb, 'Score by period', [3, 14, 26, 11, 11, 11, 11, 11, 14, 3, 40], 17)
    pr.teams()
    pr.tall({1: 10, 2: 36, 3: 10, 4: 24, 5: 44, 6: 44, 7: 26, 8: 26, 9: 26, 10: 14, **{r: 30 for r in range(11, 16)}, 16: 10})
    pr.put('C2:G2', game('Period title', 'After the 1st period'), PAPER, INK, 22, **typed)
    for t, r in ((1, 5), (2, 6)):
        pr.put(f'B{r}:C{r}', f'=IF(A{t}="","Team {t}",A{t})', INK, WHITE, 26, 'left', BIG)
        pr.put(f'I{r}', f'=SUM(D{r}:H{r})', INK, WHITE, 28, face=BIG)
        pr.cloth(f'B{r}:C{r}', f'$A${t + 2}'), pr.cloth(f'I{r}', f'$A${t + 2}')
        pr.note(f'B{r + 3}:C{r + 3}', f'="Shots, "&IF(A{t}="","Team {t}",A{t})', 13, 'right')
        pr.line(f'B{r}:I{r}')
    pr.note('B7:C7', 'Over', 13, 'right')
    for i, (col, name) in enumerate(zip('DEFGH', ['1st', '2nd', '3rd', 'OT', 'SO'])):
        row = EXAMPLE['periods'][i] if filled and i < len(EXAMPLE['periods']) else (None, None, None)
        pr.put(f'{col}4', name, PAPER, INK, 14, **typed)
        for n, r in ((1, 5), (2, 6)):
            pr.put(f'{col}{r}', f'=SUMPRODUCT((Goal!$N${G0}:$N${GL}={n})*(Goal!$B${G0}:$B${GL}&""="{i + 1}"))', WHITE, INK, 24, face=BIG)
            pr.when(f'{col}{r}', f'AND(${col}$7<>"yes",${col}$5+${col}$6=0)', WHITE, SOFT)
        for r, v in zip((7, 8, 9), row):
            pr.put(f'{col}{r}', v, WHITE, INK, 14, **typed)
    pr.menu('D7:H7', '"yes"')
    pr.note('K7', '"yes" when the period is over')
    pr.note('K5', 'The goals come from the Goal tab')
    pr.check('K8', '=IF(COUNT(D8:H9)<COUNTA(D8:H9),"Only numbers here",IF(SUMPRODUCT(((D8:H8="")<>(D9:H9=""))*1)>0,"Type the shots of both teams",""))')
    pr.note('K14', 'Two more rows, such as Face-offs won. Empty ones are hidden', wrap=True)
    pim = lambda n: f'SUMPRODUCT((Penalty!$J${E0}:$J${EL}={n})*(Penalty!$L${E0}:$L${EL}))'
    pp = lambda n: f'SUMPRODUCT((Goal!$N${G0}:$N${GL}={n})*(Goal!$H${G0}:$H${GL}="PP"))'
    for r, (words, a, b) in enumerate([('Shots', '=IF(COUNT(D8:H9)=0,"",SUM(D8:H8))', '=IF(COUNT(D8:H9)=0,"",SUM(D9:H9))'), ('Power-play goals', f'={pp(1)}', f'={pp(2)}'), ('Penalty minutes', f'={pim(1)}', f'={pim(2)}'), (None, None, None), (None, None, None)], 11):
        own = typed if r > 13 else {}
        pr.put(f'B{r}', a, WHITE, INK, 20, face=BIG, **own), pr.put(f'C{r}:H{r}', words, WHITE, INK, 16, **typed), pr.put(f'I{r}', b, WHITE, INK, 20, face=BIG, **own)

    # ---- Player: a jersey with numbers beside it ----
    sw = Tab(wb, 'Player', [3, 8, 28, 8, 3, 34, 16, 3, 44], 13, 30)
    sw.teams()
    sw.tall({1: 10, 2: 8, 8: 9, 9: 9, 12: 22, 13: 10})
    show = lambda i: EXAMPLE['shown'][i] if filled else (None,) * 4
    sw.aside('A5', f'={side_of("C10")}'), sw.aside('A6', f'={shirt("A5")}')
    for part in ('C2', 'C4:C9', 'B2:B5', 'D2:D5'):
        sw.paint(part, INK), sw.cloth(part, '$A$6')
    who = player('A5', 'C4')
    sw.put('C3', f'=UPPER({last(who)})', PAPER, INK, 18)
    sw.put('C4:C6', show(0)[2], None, WHITE, 60, face=BIG, **typed)
    sw.put('C10', show(0)[1], PAPER, INK, 14, **typed), sw.menu('C10', team_list, why='1 or 2: the first or the second team in Opening.')
    sw.put('B11:D11', f'={who}', INK, WHITE, 16)
    sw.check('B12:D12', '=IF(C4="","",IF(A5="","Type the team, 1 or 2",IF(B11="","Number "&C4&" is not in Players","")))')
    sw.put('F3:G3', (show(0)[0] if filled else 'Player'), PAPER, INK, 18, 'left', **typed)
    sw.note('I4', 'Type the shirt number on the jersey.', 12), sw.note('I5', 'Up to four numbers beside it: what, and how many.', 12), sw.note('F10:G10', team_head, 12)
    stats = (4, 5, 6, 7)
    for i, r in enumerate(stats):
        row = EXAMPLE['numbers'][i] if filled and i < len(EXAMPLE['numbers']) else (None, None)
        sw.put(f'F{r}', row[0], WHITE, INK, 15, 'left', **typed), sw.put(f'G{r}', row[1], WHITE, INK, 20, face=BIG, **typed)

    # ---- Three stars ----
    sa = Tab(wb, 'Three stars', [3, 7, 24, 7, 3, 7, 24, 7, 3, 7, 24, 7, 3], 14, 28)
    sa.teams()
    sa.tall({1: 10, 2: 38, 3: 6, 4: 28, 5: 40, 6: 40, 7: 9, 8: 9, 9: 26, 10: 26, 11: 26, 12: 26, 13: 22})
    sa.put('F2:H2', 'Three stars', PAPER, INK, 22, **typed)
    sa.paint('B3:L3', INK)
    stars = {1: 'G', 2: 'C', 3: 'K'}
    for i, col in stars.items():
        a, z = get_column_letter(ord(col) - 65), get_column_letter(ord(col) - 63)
        sa.aside(f'A{i + 4}', f'={side_of(f"{col}10")}'), sa.aside(f'A{i + 7}', f'={shirt(f"A{i + 4}")}')
        who = player(f'$A${i + 4}', f'{col}5')
        for part in (f'{col}5:{col}8', f'{a}4:{a}5', f'{z}4:{z}5'):
            sa.paint(part, INK), sa.cloth(part, f'$A${i + 7}')
        sa.put(f'{col}4', f'=UPPER({last(who)})', PAPER, INK, 16)
        sa.put(f'{col}5:{col}6', show(i)[2], None, WHITE, 54, face=BIG, **typed)
        sa.put(f'{a}9:{z}9', f'★ {i}', YELLOW, INK, 18)
        sa.put(f'{col}10', show(i)[1], PAPER, INK, 14, **typed), sa.menu(f'{col}10', team_list, why='1 or 2: the first or the second team in Opening.')
        sa.put(f'{a}11:{z}11', f'={who}', INK, WHITE, 16), sa.put(f'{a}12:{z}12', show(i)[3], INK, 'C9D8E0', 13, bold=False, **typed)
        sa.check(f'{a}13:{z}13', f'=IF({col}5="","",IF($A${i + 4}="","Type the team, 1 or 2",IF({a}11="","Number "&{col}5&" is not in Players","")))')
    sa.note('B14:L14', 'Type the shirt number on the jersey, choose the team, and write a line such as 2 goals.', 12)

    # ---- League table ----
    le = Tab(wb, 'League table', [3, 7, 30, 8, 8, 8, 8, 8, 8, 2.5, 8, 11, 12, 40, 3, 26, 7, 3, 3, 3], CL + 3, 27)
    le.teams()  # rows 1 to 4 of the margin; below them stand the numbers 1 to 16
    le.tall({1: 10, 2: 40, 3: 10, 4: 24, CL + 1: 10})
    le.put('B2:C2', game('Table title', 'Table'), PAPER, INK, 24, 'left', **typed)
    for ref, h in zip(['D4', 'E4', 'F4', 'G4', 'H4', 'I4:K4', 'L4'], ['GP', 'W', 'OTW', 'OTL', 'L', 'Goals', 'Pts']):
        le.put(ref, h, ICE, '35505F', 14, **typed)
    le.note('M4', 'Fixed place', 11, 'center')
    for r, (what, n) in enumerate([('Points for a win', 3), ('Points for an overtime win', 2), ('Points for an overtime loss', 1)], C0):
        le.note(f'P{r}', what, 12, 'right'), le.put(f'Q{r}', n, PAPER, INK, 14, **typed)
    le.check(f'P{C0 + 3}:Q{C0 + 3}', f'=IF(COUNT(Q{C0}:Q{C0 + 2})<3,"Type a number of points for each","")')
    span = lambda c: f'${c}${C0}:${c}${CL}'
    for i in range(CLUBS):
        r = i + C0
        row = EXAMPLE['table'][i] if filled and i < len(EXAMPLE['table']) else (None,) * 7
        le.put(f'B{r}', f'=IF(C{r}="","",MATCH({i + 1},{span("S")},0))', WHITE, INK, 16)
        le.put(f'C{r}', row[0], WHITE, INK, 16, 'left', **listed)
        for col, v in zip('EFGHIK', row[1:]):
            le.put(f'{col}{r}', v, WHITE, INK, 15, {'I': 'right', 'K': 'left'}.get(col, 'center'), bold=False, **listed)
        le.put(f'J{r}', '–', WHITE, INK, 15, bold=False)
        le.put(f'D{r}', f'=IF(C{r}="","",SUM(E{r}:H{r}))', WHITE, INK, 15, bold=False)
        le.put(f'L{r}', f'=IF(C{r}="","",N(E{r})*$Q${C0}+N(F{r})*$Q${C0 + 1}+N(G{r})*$Q${C0 + 2})', INK, WHITE, 18)
        le.put(f'M{r}', None, WHITE, INK, 14, **listed)
        # Points, then goal difference, then goals scored, then the order typed; nothing for a team whose place is fixed.
        fixed = f'COUNTIF({span("M")},M{r})'
        le.aside(f'R{r}', f'=IF(OR(C{r}="",M{r}<>""),"",L{r}*1000000+(N(I{r})-N(K{r})+500)*1000+N(I{r})-ROW()/100)')
        le.check(f'N{r}', f'=IF(C{r}="",IF(COUNTA(E{r}:I{r},K{r},M{r})=0,"","The team is missing"),IF(SUMPRODUCT({same(span("C"), f"C{r}")}*1)>1,"This team is here twice",IF(COUNT(E{r}:I{r},K{r})<COUNTA(E{r}:I{r},K{r}),"Only numbers here",IF(M{r}="","",IF(ISNA(MATCH(M{r},$A${C0}:INDEX($A${C0}:$A${CL},COUNTA({span("C")})),0)),"The place is a number from 1 to "&COUNTA({span("C")}),IF({fixed}>1,"This place is given twice",""))))))')
        le.aside(f'A{r}', i + 1)
    now = f'AND($C{C0}<>"",OR($C{C0}&""=$A$1,$C{C0}&""=$A$2))'
    le.when(f'J{C0}:L{CL}', f'$C{C0}=""', WHITE, WHITE)
    le.when(f'L{C0}:L{CL}', now, RED, WHITE), le.when(f'B{C0}:K{CL}', now, INK, WHITE)
    for k in range(1, CLUBS + 1):
        r = k + C0 - 1
        at = lambda c: f'INDEX({span(c)},$S{r})'
        playing = f'IF(OR({same(at("C"), T1)},{same(at("C"), T2)}),1,"")'
        # The team fixed at this place, else the next of the others.
        le.aside(f'S{r}', f'=IF({k}>COUNTA({span("C")}),"",IF(COUNTIF({span("M")},{k})>0,MATCH({k},{span("M")},0),MATCH(LARGE({span("R")},{k}-COUNTIF({span("M")},"<{k}")),{span("R")},0)))')
        le.aside(f'T{r}', f'=IF(S{r}="","",{cell(at("C"))}&"|"&{at("D")}&"|"&' + '&"|"&'.join(f'N({at(c)})' for c in 'EFGHIK') + f'&"|"&{at("L")}&"|"&{playing}&CHAR(10))')
    le.note(f'B{CL + 2}:N{CL + 2}', 'Rows can stay in any order. Points and places are worked out, and the graphic puts the teams in order. A number in Fixed place decides a place by hand.', 12)

    # ---- Commentators ----
    co = Tab(wb, 'Commentators', [3, 8, 34, 8, 5, 8, 34, 8, 3], 8)
    co.tall({1: 10, 2: 14, 3: 44, 4: 14, 5: 5, 6: 28, 7: 14, 8: 24})
    for col, colour, name, under, usual in (('C', RED, 'Commentator 1', 'Under commentator 1', 'Commentator'), ('G', LINE, 'Commentator 2', 'Under commentator 2', 'Expert')):
        a, z = get_column_letter(ord(col) - 65), get_column_letter(ord(col) - 63)
        co.paint(f'{a}2:{z}4', colour), co.paint(f'{a}5:{z}5', WHITE)
        co.put(f'{col}3', game(name), PAPER, colour, 26, **typed)
        co.put(f'{col}6', game(under, usual), INK, WHITE, 15, **typed)
        AT[name], AT[under] = f'Commentators!${col}$3', f'Commentators!${col}$6'
    co.note('B8:H8', 'Leave the second name empty for one commentator.', 12)

    # ---- Score and clock: buttons, but for one line of words ----
    sb = Tab(wb, 'Score and clock', [3, 16, 8, 1.5, 16, 8, 1.5, 12, 14, 3], 9)
    sb.teams()
    sb.tall({1: 10, 2: 44, 3: 30, 4: 10, 5: 24, 6: 24, 7: 24})
    for t, (a, b, short) in ((1, ('B', 'C', S1)), (2, ('E', 'F', S2))):
        sb.put(f'{a}2', f'={short}&""', INK, WHITE, 28, face=BIG), sb.put(f'{b}2', f"='Score by period'!I{t + 4}", INK, WHITE, 30, face=BIG)
        sb.cloth(f'{a}2:{b}2', f'$A${t + 2}')
    sb.put('H2', '1st', PAPER, LINE, 16), sb.put('I2', '20:00', PAPER, INK, 24, face=BIG)
    sb.put('B3:C3', 'Power play', YELLOW, INK, 15, **typed)
    AT['Power play words'] = "'Score and clock'!$B$3"
    sb.note('B5:I5', 'The score, the clock and the penalties are buttons in NoaCG. Here you change only the power play words.', 12)
    sb.note('B6:I6', 'The score above counts the rows in the Goal tab, so you can compare the two.', 12)

    # ---- What the graphics read ----
    no = wb.create_sheet('NoaCG')
    no.sheet_properties.tabColor = '8FA3B0'
    no.column_dimensions['A'].width, no.column_dimensions['B'].width = 40, 90
    tally = f'SUMPRODUCT((Goal!$N${G0}:$N${GL}={goal("N")})*(Goal!$E${G0}:$E${GL}&""={goal("E")}&"")*(ROW(Goal!$A${G0}:$A${GL})<=MATCH({goal("P")},Goal!$P$1:$P${GL},0)))'

    def six(t):
        nos = [spot_no(t, s) for s in SPOTS]
        name = lambda s: f"'Line-ups'!$A${named[t, s]}"
        one = lambda s, ref: f'"{s}|"&{cell(ref)}&"|"&IF(LEFT({name(s)},2)="? ",NA(),{cell(name(s))})'
        return '=IF(' + '&'.join(nos) + '="","",' + '&CHAR(10)&'.join(one(s, ref) for s, ref in zip(SPOTS, nos)) + ')'
    P = "'Score by period'!"
    period = lambda i, c: (lambda seen, body: body if i < 3 else f'IF({seen},{body},"")')(f'OR({P}{c}7="yes",{P}{c}5+{P}{c}6>0)', f'{cell(f"{P}{c}4")}&"|"&IF(OR({P}{c}7="yes",{P}{c}5+{P}{c}6>0),{P}{c}5&"|"&{P}{c}6,"|")&CHAR(10)')
    stat = lambda r: f'{cell(f"{P}C{r}")}&"|"&{P}B{r}&"|"&{P}I{r}&CHAR(10)'
    more = lambda r: f'IF({P}C{r}="","",{cell(f"{P}C{r}")}&"|"&{cell(f"{P}B{r}")}&"|"&{cell(f"{P}I{r}")}&CHAR(10))'
    S = "'Three stars'!"
    star = lambda i, col: f'IF({S}{col}5="","|||",{cell(f"{S}{col}5")}&"|"&{cell(f"{S}{chr(ord(col) - 1)}11")}&"|"&{S}A{i + 7}&"|"&{cell(f"{S}{chr(ord(col) - 1)}12")})'
    L = "'League table'!"
    plain_ = lambda ref: f'={ref}&""'
    rows = [
        ('Event', plain_('Opening!E2')), ('Message', plain_('Opening!D10')), ('Start time', f'={clock("Opening!H10")}'),
        ('Team 1', plain_(T1)), ('Short name 1', plain_(S1)), ('Colour 1', f'=IF(Opening!B14<>"",NA(),{K1}&"")'), ('Team 2', plain_(T2)), ('Short name 2', plain_(S2)), ('Colour 2', f'=IF(LEFT(Opening!H14,6)="Choose",NA(),{K2}&"")'),
        ('Starting six 1', six(1)), ('Starting six 2', six(2)),
        ('Period names', '=' + '&", "&'.join(f'SUBSTITUTE({P}{c}4,",","")' for c in 'DEFGH')), ('Power play words', plain_(AT['Power play words'])), ('Goal word', plain_(AT['Goal word'])),
        ('Goal number', f'={safe(goal("E"))}'), ('Goal scorer', f'={safe(goal("I"))}'), ('Goals tonight', f'={have(goal("E"))}IF({goal("E")}="","",{tally}&""))'), ('Goal assists', f'={safe(goal("J"))}'), ('Goal note', f'={safe(goal("H"))}'),
        ('Goal time', f'={safe_clock(goal("C"))}'), ('Goal side', f'={safe(goal("N"))}'), ('Goal score 1', f'={safe(goal("K"))}'), ('Goal score 2', f'={safe(goal("L"))}'),
        ('Penalty number', f'={safe(pen("E"))}'), ('Penalty player', f'={safe(pen("H"))}'), ('Penalty minutes', f'={safe(pen("F"))}'), ('Penalty reason', f'={safe(pen("G"))}'), ('Penalty time', f'={safe_clock(pen("C"))}'), ('Penalty side', f'={safe(pen("J"))}'),
        ('Player heading', plain_('Player!F3')), *((name, f'=IF(Player!B12<>"",NA(),{ref}&"")') for name, ref in (('Player number', 'Player!C4'), ('Player name', 'Player!B11'), ('Player colour', 'Player!A6'))),
        ('Player numbers', '=' + '&'.join(f'IF(OR(Player!F{r}="",Player!G{r}=""),"",{cell(f"Player!F{r}")}&"|"&{cell(f"Player!G{r}")}&CHAR(10))' for r in stats)),
        ('Period title', plain_(f'{P}C2')), ('Periods', '=' + '&'.join(period(i, c) for i, c in enumerate('DEFGH'))),
        ('Team numbers', f'=IF({P}K8<>"",NA(),"")&IF({P}B11="","",{stat(11)})&{stat(12)}&{stat(13)}&{more(14)}&{more(15)}'),
        ('Goals', '=' + '&'.join(f'Goal!O{r}' for r in range(G0, GL + 1))),
        ('Stars title', plain_(f'{S}F2')), ('Stars', f'=IF({S}B13&{S}F13&{S}J13<>"",NA(),' + '&CHAR(10)&'.join(star(i, col) for i, col in stars.items()) + ')'),
        ('Table title', plain_(f'{L}B2')), ('Table headings', '=' + '&", "&'.join(f'SUBSTITUTE({L}{c}4,",","")' for c in 'DEFGHIL')), ('Table', '=' + f'IF(SUMPRODUCT(({L}N{C0}:N{CL}<>"")*1)+({L}P{C0 + 3}<>"")>0,NA(),' + '&'.join(f'{L}T{r}' for r in range(C0, CL + 1)) + ')'),
        *((name, plain_(AT[name])) for name in ('Commentator 1', 'Under commentator 1', 'Commentator 2', 'Under commentator 2')),
    ]
    titles = {f[0] for g in graphics_of_kit() for f in g['fields']}
    full = {t.split(':')[0]: t for t in titles}
    # The two cues of the goal celebration each hold their own team, so no row fills it.
    assert set(full) - {n for n, _ in rows} <= {'Team that scored (1 or 2)'}, set(full) - {n for n, _ in rows}
    no.append(['Name', 'Value'])
    for name, value in rows:
        no.append([full.get(name, name), value])
    for row in no.iter_rows():
        for c in row:
            c.font, c.alignment = Font(bold=c.row == 1, color=INK if c.row == 1 else '51687A'), Alignment(vertical='top')
    for ws in wb:
        ws.protection.sheet = True  # without a password: it keeps formulas from being typed over
        for row in ws.iter_rows():
            for c in row:
                assert len(str(c.value)) < 8192, f'{ws.title}!{c.coordinate}: longer than Excel takes'
    order = ['Start here', 'Opening', 'Players', 'Line-ups', 'Commentators', 'League table', 'Score and clock', 'Goal', 'Penalty', 'Score by period', 'Player', 'Three stars', 'NoaCG']
    wb._sheets = [wb[n] for n in order]
    wb.active = 0
    return wb


def worked_out(wb, name, folder):
    """The workbook saved with its formulas worked out by LibreOffice."""
    raw, done = pathlib.Path(folder) / name, pathlib.Path(folder) / 'done'
    wb.save(raw)
    subprocess.run(['soffice', f'-env:UserInstallation=file://{folder}/profile', '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', str(done), str(raw)], check=True, capture_output=True)
    return done / name


def values(read):
    return {row[0].value.split(':')[0]: ('' if row[1].value is None else row[1].value) for row in read['NoaCG'].iter_rows(min_row=2)}


def check():
    """The failure cases of the spec: what the graphics read after each, and the words beside a wrong entry."""
    import datetime
    from openpyxl.cell.cell import MergedCell

    def game(change=None, filled=True):
        """What the graphics read, and the words said in red, once `change` has been typed."""
        wb = build(filled)
        for ref, value in (change or {}).items():
            tab, at = ref.split('!')
            assert not isinstance(wb[tab][at], MergedCell), ref
            # Only cells to type in, but where a formula is broken on purpose.
            assert not wb[tab][at].protection.locked or str(value).startswith('=1/0'), f'{ref} is locked'
            wb[tab][at] = value
            if isinstance(value, datetime.time):
                wb[tab][at].number_format = 'h:mm'
        with tempfile.TemporaryDirectory() as tmp:
            path = worked_out(wb, 'check.xlsx', tmp)
            assert path.stat().st_size < 1_000_000, 'larger than 1 MB'
            read = load_workbook(path, data_only=True)
        said = {f'{ws.title}!{c.coordinate}': c.value for ws in read for row in ws.iter_rows() for c in row if c.value and c.font.color and str(c.font.color.rgb).endswith('C00000')}
        return values(read), said

    def expect(what, got, want, usual=None):
        """These values, and every other one as it was."""
        for name, value in want.items():
            assert value(got[name]) if callable(value) else got[name] == value, f'{what}: {name} is {got[name]!r}'
        if usual:
            moved = {n: got[n] for n in got if n not in want and got[n] != usual[n]}
            assert not moved, f'{what}: changed too: {moved}'
    broken = lambda v: str(v).startswith('#')
    new, newp = G0 + len(EXAMPLE['goals']), E0 + len(EXAMPLE['penalties'])

    usual, said = game()
    assert not said and not any(broken(v) for v in usual.values()), (said, usual)
    # The filled example is the kit's own sample.
    sample = {f[0].split(':')[0]: f[2] for g in graphics_of_kit() for f in g['fields']}
    plain = lambda text: '\n'.join('|'.join(c.strip() for c in line.split('|')) for line in str(text).split('\n')).strip()
    for name, value in usual.items():
        # Those two are on Score and clock, whose fields scorebug.mjs holds.
        assert name in ('Period names', 'Power play words') or plain(value) == plain(sample[name]), f'the sample of {name} is {sample[name]!r}, the example {value!r}'

    # Rows that are not finished, or name a number nobody wears: nothing on any graphic moves.
    rows = {
        'only a team': ({f'Goal!D{new}': 1, f'Penalty!D{newp}': 1}, 'Type the period'),
        'no scorer yet': ({f'Goal!B{new}': 3, f'Goal!C{new}': '41:00', f'Goal!D{new}': 1, f'Penalty!B{newp}': 3, f'Penalty!C{newp}': '41:00', f'Penalty!D{newp}': 1, f'Penalty!E{newp}': 9}, 'Type the'),
        'a number nobody wears': ({f'Goal!B{new}': 3, f'Goal!C{new}': '41:00', f'Goal!D{new}': 1, f'Goal!E{new}': 99, f'Penalty!B{newp}': 3, f'Penalty!C{newp}': '41:00', f'Penalty!D{newp}': 1, f'Penalty!E{newp}': 99, f'Penalty!F{newp}': 2}, 'Number 99'),
        'no number yet': ({f'Goal!B{new}': 3, f'Goal!C{new}': '41:00', f'Goal!D{new}': 1, f'Goal!E{new}': '?', f'Penalty!B{newp}': 3, f'Penalty!C{newp}': '41:00', f'Penalty!D{newp}': 1, f'Penalty!E{newp}': '*', f'Penalty!F{newp}': 2}, 'Number '),
        'an unknown assist': ({f'Goal!B{new}': 3, f'Goal!C{new}': '41:00', f'Goal!D{new}': 1, f'Goal!E{new}': 9, f'Goal!G{new}': '??', f'Penalty!B{newp}': 3, f'Penalty!C{newp}': '41:00', f'Penalty!D{newp}': 1, f'Penalty!E{newp}': '~', f'Penalty!F{newp}': 2}, 'Number '),
        'an unknown shooter': ({f'Goal!B{new}': 5, f'Goal!D{new}': 1, f'Goal!E{new}': 99, f'Penalty!B{newp}': 3, f'Penalty!C{newp}': 741, f'Penalty!D{newp}': 1, f'Penalty!E{newp}': 9, f'Penalty!F{newp}': 2}, ('Number 99', 'Type the time')),
        'no time': ({f'Goal!B{new}': 3, f'Goal!C{new}': 'x', f'Goal!D{new}': 1, f'Goal!E{new}': 9, f'Penalty!B{newp}': 3, f'Penalty!C{newp}': 'x', f'Penalty!D{newp}': 1, f'Penalty!E{newp}': 9, f'Penalty!F{newp}': 2}, 'Type the time'),
        'no such period': ({f'Goal!B{new}': 6, f'Goal!C{new}': '41:00', f'Goal!D{new}': 1, f'Goal!E{new}': 9, f'Penalty!B{newp}': 6, f'Penalty!C{newp}': '41:00', f'Penalty!D{newp}': 1, f'Penalty!E{newp}': 9, f'Penalty!F{newp}': 2}, 'eriod'),
    }
    for what, (typed, words) in rows.items():
        got, said = game({**typed, 'Goal!I6': 9, 'Penalty!E6': 9})
        expect(what, got, {}, usual)
        for ref, word in zip((f'Goal!M{new}', f'Penalty!I{newp}'), words if isinstance(words, tuple) else (words, words)):
            assert word in said.pop(ref), (what, ref)
        assert not said, said

    # A team gets another name, and nothing else changes.
    for name in ('Harbour City', 2):
        got, said = game({'Opening!B4': name})
        expect('renamed', got, {'Team 1': str(name), 'Table': lambda v: v.split('\n')[2] == 'North Pier|18|10|1|2|5|58|43|34|'}, usual)
    # The newest goal and penalty are emptied: the ones before them show.
    got, said = game({f'{tab}!{col}{r}': None for tab, cols, r in (('Goal', 'BCDEFGH', new - 1), ('Penalty', 'BCDEFG', newp - 1)) for col in cols})
    expect('emptied', got, {'Goal scorer': 'Adam Novotny', 'Goal score 1': '2', 'Goal score 2': '2', 'Penalty player': 'Dylan Foss', 'Penalty minutes': '4'})
    # A chosen row, a goal of a shoot-out and a penalty on the bench.
    got, said = game({'Goal!I6': 1, f'Goal!B{new}': 5, f'Goal!D{new}': 2, f'Penalty!B{newp}': 4, f'Penalty!C{newp}': '61:00', f'Penalty!D{newp}': 1, f'Penalty!F{newp}': 2, 'Penalty!E6': 6})
    expect('chosen', got, {'Goal scorer': 'Viktor Lundell', 'Goal time': '07:41', 'Goals tonight': '1', 'Goal score 1': '1', 'Goal score 2': '0', 'Goal note': 'PP', 'Penalty player': 'North Pier', 'Penalty number': '', 'Penalty side': '1'})
    assert 'SO|0|1' in got['Periods'] and not said, (got['Periods'], said)

    # Names with signs in them, a team named with a number, a time taken for a time of day.
    odd = '<HC> *Nor?|, x'
    got, said = game({'Opening!B4': odd, 'Opening!H4': 1905, 'Players!C11': 'A|B *van? <Berg>, X', f'Goal!C{G0}': datetime.time(7, 41), f'League table!C{C0 + 2}': odd, f'League table!C{C0}': 1905})
    expect('signs', got, {
        'Team 1': odd, 'Team 2': '1905', 'Goal scorer': 'A|B *van? <Berg>, X', 'Goal score 1': '3', 'Goals tonight': '2',
        'Goals': lambda v: v.startswith('07:41|1|17|A/B *van? <Berg>, X|Marchetti, Saarni|PP\n'), 'Stars': lambda v: v.startswith('17|A/B *van? <Berg>, X|Blue|2 goals\n'),
        'Table': lambda v: v.startswith('1905|18|11|2|1|4|66|41|38|1\n') and '\n<HC> *Nor?/, x|18|10|1|2|5|58|43|34|1\n' in v, 'Starting six 1': lambda v: 'C|17|A/B *van? <Berg>, X' in v})
    assert not said, said

    # Entries that contradict each other are said in words.
    got, said = game({'Opening!J13': 'Blue', 'Players!B5': 31, f'League table!C{C0 + 1}': 'Timber Falls'})
    expect('twice', got, {'Colour 2': 'Blue', 'Table': broken, 'Player colour': 'Blue', 'Goal side': '1', 'Stars': lambda v: 'Sami Ketola|Away Blue|' in v})
    assert said['Opening!H14'].startswith('Same colour') and said['Players!D4'] == said['Players!D5'] == 'This number is here twice' and said[f'League table!N{C0}'] == 'This team is here twice', said
    got, said = game({'Opening!H4': 'North Pier', 'Opening!J13': 'Pink'})
    assert said == {'Opening!H14': 'Choose a colour from the list'} and broken(got['Colour 2']), said
    got, said = game({'Opening!H4': 'North Pier'})
    assert said == {'Opening!H14': 'Both teams have the same name'}, said

    # The league: equal points and goals keep the order typed, a place given by hand wins, one given twice sends nothing.
    ties = {f'League table!{col}{C0 + i}': v for i in (3, 4) for col, v in zip('EFGHIK', (8, 2, 1, 7, 50, 50))}
    teams = lambda got: [line.split('|')[0] for line in got['Table'].split('\n') if line]
    names = [row[0] for row in EXAMPLE['table']]
    got, said = game(ties)
    assert teams(got) == names and not said, (teams(got), said)
    got, said = game({**ties, f'League table!M{C0 + 7}': 1, f'League table!M{C0}': 8})
    assert teams(got) == ['Old Mill', *names[1:7], 'Timber Falls'] and not said, (teams(got), said)
    got, said = game({f'League table!M{C0}': 2, f'League table!M{C0 + 1}': 2, f'League table!M{C0 + 2}': 40})
    expect('one place twice', got, {'Table': broken}, usual)
    assert said == {f'League table!N{C0}': 'This place is given twice', f'League table!N{C0 + 1}': 'This place is given twice', f'League table!N{C0 + 2}': 'The place is a number from 1 to 8'}, said

    # A wrong number on a list or a player, and formulas that are broken: errors, never empty texts.
    for typed in ({'Line-ups!C9': 99, 'Player!C4': 99, 'Three stars!G10': 3}, {'Line-ups!C9': '?', 'Player!C4': '*', 'Three stars!G5': '??'}, {'Line-ups!C9': 17, 'Player!C10': 3, 'Three stars!G5': 99}):
        got, said = game(typed)
        expect('not in Players', got, {n: broken for n in ('Starting six 1', 'Player number', 'Player name', 'Player colour', 'Stars')}, usual)
        assert set(said) == {'Player!B12', 'Three stars!F13'}, said
    for typed, words in (({'Score by period!F8': '11 ', 'Score by period!F9': 9}, 'Only numbers here'), ({'Score by period!F8': 9}, 'Type the shots of both teams')):
        got, said = game(typed)
        expect('shots', got, {'Team numbers': broken}, usual)
        assert said == {'Score by period!K8': words}, said
    got, said = game({'League table!Q6': None, 'Score by period!F7': 'no', 'Player!F5': None})
    expect('left out', got, {'Table': broken, 'Player numbers': 'Saves|24\nGames this season|14\n'}, usual)
    assert len(said) == 1, said
    got, said = game({f'Goal!I{new - 1}': '=1/0', f'Penalty!H{newp - 1}': '=1/0', 'Players!K4': '=1/0'})
    lost = [n for n in usual if got[n] != usual[n]]
    assert {'Goal scorer', 'Goals', 'Penalty player', 'Team numbers', 'Starting six 2'} <= set(lost) and all(broken(got[n]) for n in lost), {n: got[n] for n in lost}

    one = {f'{tab}!{col}{row}': None for tab, cols, first, end in (('Goal', 'BCDEFGH', G0 + 1, new), ('Penalty', 'BCDEFG', E0 + 1, newp)) for row in range(first, end) for col in cols}
    got, said = game({**one, f'Goal!D{G0}': '=1/0', f'Penalty!D{E0}': '=1/0'})
    for name in ('Goal scorer', 'Goal number', 'Goal time', 'Goal side', 'Goal score 1', 'Penalty player', 'Penalty number', 'Penalty minutes', 'Penalty time'):
        assert broken(got[name]), f'the only row is broken: {name} is {got[name]!r}'
    # Excel reads "-Smith" as a formula: the name is an error, and nothing about that player goes empty.
    got, said = game({**one, f'Players!C{P0 + 7}': '=1/0'})
    for name in ('Goal scorer', 'Goals', 'Goal score 1', 'Periods', 'Starting six 1', 'Stars'):
        assert broken(got[name]), f'the name of the scorer is broken: {name} is {got[name]!r}'

    # The next game: the ranges that Start here names are cells to type in, and emptied they read as the empty workbook.
    empty, said = game(filled=False)
    kept = {k for k, v in empty.items() if v}
    assert not said and not any(broken(v) for v in empty.values()), (said, empty)
    assert kept == {'Message', 'Colour 1', 'Colour 2', 'Period names', 'Power play words', 'Goal word', 'Player heading', 'Period title', 'Periods', 'Team numbers', 'Stars title', 'Stars', 'Table title', 'Table headings', 'Under commentator 1', 'Under commentator 2'}, kept
    wb = build(True)
    typed = {f'{tab}!{c.coordinate}': None for tab, *refs in NEXT_GAME for ref in refs for c in Tab.cells(wb[tab], ref) if not isinstance(c, MergedCell)}
    own = {'Score by period!B14': 31, 'Score by period!C14': 'Face-offs won', 'Score by period!I14': 22}
    got, _ = game(own)
    assert got['Team numbers'].endswith('Face-offs won|31|22\n'), got['Team numbers']
    got, said = game({**own, **typed})
    for name in ('Goal scorer', 'Goals', 'Goal score 1', 'Penalty player', 'Player number', 'Player name', 'Player colour', 'Player numbers', 'Starting six 1', 'Starting six 2', 'Periods', 'Team numbers', 'Stars'):
        assert got[name] == empty[name], f'after the ranges are emptied {name} is {got[name]!r}'
    assert not said, said
    # The first number of the new game finds nothing of the last one.
    got, said = game({**own, **typed, f'Players!B{P0}': 17, f'Players!C{P0}': 'New Name', 'Three stars!G5': 17, 'Three stars!G10': 1})
    assert got['Stars'].split('\n')[0] == '17|New Name|Blue|' and not said, (got['Stars'], said)


def save(wb, name):
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(worked_out(wb, name, tmp), OUT / name)


if __name__ == '__main__':
    check()
    save(build(True), 'home-ice-sheet-example.xlsx')
    save(build(False), 'home-ice-sheet-empty.xlsx')

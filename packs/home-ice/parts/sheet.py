"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/home-ice/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)
LibreOffice works the formulas out, so a program that reads only saved values finds them.
Only functions that Excel, Google Sheets and LibreOffice share are used.
"""
import pathlib, shutil, subprocess, sys, tempfile
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent
HEAD = PatternFill('solid', fgColor='16222D')
INPUT = PatternFill('solid', fgColor='FFF1C2')
AUTO = PatternFill('solid', fgColor='E3ECF1')
LINE = Border(*[Side(style='thin', color='B9C7D0')] * 4)
COLOURS = ['Red', 'Blue', 'Green', 'Yellow', 'Orange', 'Violet', 'Teal', 'Black']
COLOUR_LIST = '{' + ';'.join(f'"{c}"' for c in COLOURS) + '}'
SPOTS = ['G', 'LD', 'RD', 'LW', 'C', 'RW']
PLAYERS, GOALS, PENALTIES, CLUBS, PERIODS = 25, 30, 40, 16, 5
PL, GL, PE, CL, PR = PLAYERS + 2, GOALS + 1, PENALTIES + 1, CLUBS + 1, PERIODS + 1   # last rows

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
    'table': [('Copper Bay', 10, 2, 2, 4, 61, 44), ('East Harbour', 7, 1, 2, 8, 47, 52), ('Lake Orrin', 5, 2, 2, 9, 43, 57), ('North Pier', 10, 1, 2, 5, 58, 43), ('Old Mill', 3, 1, 1, 13, 34, 49), ('Silver Creek', 4, 1, 1, 12, 38, 63), ('Stonebridge', 8, 2, 1, 7, 52, 50), ('Timber Falls', 11, 2, 1, 4, 66, 41)],
}
# Game: what, what stands in the empty sheet, where it shows.
GAME = [('Event name', None, 'Opening'), ('Message', 'Starting soon', 'Opening, such as Starting soon or Back at 19:25'), ('Start time', None, 'Opening. Leave it empty to hide it'),
        ('Period title', 'After the 1st period', 'Top of Score by period, such as After the 2nd period or Final score'),
        ('Commentator 1', None, 'Commentator names'), ('Under commentator 1', 'Commentator', 'Small line'), ('Commentator 2', None, 'Leave empty for one'), ('Under commentator 2', 'Expert', 'Small line'),
        ('Show goal', None, None), ('Show penalty', None, None),
        ('Stars title', 'Three stars', 'Top of Three stars'), ('Table title', 'Table', 'Top of League table'), ('Table headings', 'GP, W, OTW, OTL, L, Goals, Pts', 'League table, seven headings with commas between'),
        ('Goal word', 'Goal!', 'Goal, and Score and clock'), ('Power play words', 'Power play', 'Score and clock'), ('Shots', 'Shots', 'Name of the row in Score by period'), ('Power-play goals', 'Power-play goals', 'Name of the row'), ('Penalty minutes', 'Penalty minutes', 'Name of the row')]
AT = {what: f'Game!$B${i}' for i, (what, _, _) in enumerate(GAME, 2)}
T1, T2 = 'Teams!$B$2', 'Teams!$B$3'


# MATCH and COUNTIFS read * ? < > = in a name as signs, so names are only ever compared as text.
def same(a, b):
    return f'({a}&""={b}&"")'


def cell(ref):
    """A name inside a list for a graphic, where | parts the columns."""
    return f'SUBSTITUTE({ref},"|","/")'


def side(ref):
    """1 or 2 for the team named in `ref`; the number itself is taken too."""
    return f'IF({ref}&""="","",IF(OR({same(ref, T1)},{ref}&""="1"),1,IF(OR({same(ref, T2)},{ref}&""="2"),2,"")))'


def player(team, number, col=1):
    """The name (or, col 0, the row) of a shirt number in team 1 or 2, or an empty text."""
    key = {1: ('$D', '$B'), 2: ('$J', '$H')}
    one = lambda t: f'IFERROR(INDEX(Players!{key[t][1]}$3:{key[t][1]}${PL},MATCH({number}&"",Players!{key[t][0]}$3:{key[t][0]}${PL},0))&"","")'
    return f'IF(OR({number}&""="",{team}&""=""),"",IF({team}=1,{one(1)},{one(2)}))'


def last(ref):
    return f'TRIM(RIGHT(SUBSTITUTE(TRIM({ref})," ",REPT(" ",60)),60))'


def clock(ref):
    """A time typed as text stays; one the program took for a time of day is a part of a day."""
    mins = f'ROUND({ref}*1440,0)'
    return f'IF(ISNUMBER({ref}),TEXT(INT({mins}/60),"00")&":"&TEXT(MOD({mins},60),"00"),{ref}&"")'


def table(ws, heads, widths, row=1):
    for c, (h, w) in enumerate(zip(heads, widths), 1):
        at = ws.cell(row, c, h)
        at.font = Font(bold=True, color='FFFFFF')
        at.fill = HEAD
        at.alignment = Alignment(wrap_text=True, vertical='center')
        ws.column_dimensions[at.column_letter].width = w
    ws.row_dimensions[row].height = 34
    ws.freeze_panes = f'A{row + 1}'


def put(ws, ref, value, fill, warn=False):
    c = ws[ref]
    c.value = value
    c.fill = fill
    c.border = LINE
    if fill is AUTO:
        c.font = Font(bold=True, color='C00000') if warn else Font(color='51687A')


def menu(ws, ref, source, strict=True, why=''):
    v = DataValidation(type='list', formula1=source, allow_blank=True)
    v.showErrorMessage = strict
    v.error = why or 'Choose one from the list.'
    ws.add_data_validation(v)
    v.add(ref)


def build(filled):
    wb = Workbook()
    start = wb.active
    start.title = 'Start here'
    start.column_dimensions['A'].width = 110
    text = [
        ('This sheet fills the Home Ice graphics in NoaCG', 1), ('Type only in the yellow cells. The rest is worked out for you.', 0),
        ('', 0), ('Before the game', 1),
        ('1. Teams: the two names, their short names for the score bug, and their colours.', 0),
        ('2. Players: shirt number and name. Mark the six who start: G, LD, RD, LW, C, RW.', 0),
        ('3. Game: the event, the start time and the commentators.', 0),
        ('4. League: the table before the game, if you want to show it.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('1. Google Sheets: upload this file to Google Drive, open it as a Google Sheet, share it as "Anyone with the link", open the NoaCG tab and copy the address. In NoaCG select the first graphic, press "Connect data" and paste the address.', 0),
        ('Excel: save and close this file. In NoaCG select the first graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Open the file in Excel again, turn AutoSave off and press Ctrl+S after each change.', 0),
        ('2. In the Data tab press "Fill more graphics". It connects the others to the same sheet.', 0),
        ('', 0), ('During the game', 1),
        ('The score, the clock and the running penalties are buttons in NoaCG, on Score and clock. They are not in this sheet.', 0),
        ('1. Goals: a row for each goal, with shirt numbers. The names, the score and the scorer\'s tally follow. The Goal graphic shows the newest.', 0),
        ('2. Penalties: a row for each penalty. The Penalty graphic shows the newest.', 0),
        ('3. Periods: put "yes" when a period is over and type the shots.', 0),
        ('4. Shown: the player for the Player graphic, and the three stars.', 0),
        ('', 0), ('Clear everything', 1),
        (f'For the next game, empty this same file, so the graphics stay connected. Select these and press Delete. Goals: A2 to G{GL}. Penalties: A2 to F{PE}. Periods: B2 to B{PR}, D2 to E{PR} and A10 to C11. Shown: A2 to C2, B3 to D5 and A9 to B12. Game: B10 and B11. For new teams also Players: A3 to C{PL} and G3 to I{PL}, and type over Teams.', 0),
        ('', 0), ('Good to know', 1),
        ('Red text in a Check column says what to correct.', 0),
        ('A game won in a shoot-out: add one goal in period 5 for the winner.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for i, (line, big) in enumerate(text, 1):
        c = start.cell(i, 1, line)
        c.alignment = Alignment(wrap_text=True, vertical='top')
        c.font = Font(bold=bool(big), size=14 if big else 11, color='16222D' if big else '222222')

    ga = wb.create_sheet('Game')
    table(ga, ['What', 'Yours', 'Where it shows'], [24, 40, 74])
    pick = lambda tab, end, what: f'=IF({AT[what]}="","Empty shows the newest. Type 1 for the first in {tab}, 2 for the second",IF(ISNUMBER({AT[what]}),IF(COUNTA({tab}!$C$2:$C${end})<{AT[what]},"There are only "&COUNTA({tab}!$C$2:$C${end})&" in {tab}","Shows that one until you empty this"),"Type a number, or leave it empty"))'
    for r, (what, usual, where) in enumerate(GAME, 2):
        ga.cell(r, 1, what).font = Font(bold=True)
        put(ga, f'B{r}', EXAMPLE['game'].get(what, usual) if filled else usual, INPUT)
        ga[f'B{r}'].alignment = Alignment(horizontal='left')
        ga.cell(r, 3, where).font = Font(color='51687A')
        if what == 'Show goal':
            ga[f'C{r}'] = pick('Goals', GL, what)
        if what == 'Show penalty':
            ga[f'C{r}'] = pick('Penalties', PE, what)
        if what == 'Start time':
            ga[f'B{r}'].number_format = '@'

    te = wb.create_sheet('Teams')
    table(te, ['', 'Team', 'Short name', 'Colour', 'Check'], [12, 34, 14, 14, 60])
    for i, r in enumerate((2, 3)):
        te[f'A{r}'] = f'Team {i + 1}'
        te[f'A{r}'].font = Font(bold=True)
        for col, v in zip('BCD', EXAMPLE['teams'][i] if filled else (None, None, 'Blue' if i == 0 else 'Red')):
            put(te, f'{col}{r}', v, INPUT)
        put(te, f'E{r}', f'=IF(AND(B{r}<>"",{same(T1, T2)}),"Both teams have the same name",IF(AND(D{r}<>"",SUMPRODUCT(({COLOUR_LIST}=D{r})*1)=0),"Choose a colour from the list",IF(AND(D2=D3,D2<>"",ROW()=3),"Same colour as team 1: this team is shown in a white jersey","")))', AUTO, True)
    menu(te, 'D2:D3', '"' + ','.join(COLOURS) + '"')

    pl = wb.create_sheet('Players')
    table(pl, ['Number', 'Name', 'Starts as', 'Key', 'Check', '', 'Number', 'Name', 'Starts as', 'Key', 'Check'], [10, 28, 11, 8, 30, 4, 10, 28, 11, 8, 30], row=2)
    pl['A1'], pl['G1'] = f'=IF({T1}="","Team 1",{T1})', f'=IF({T2}="","Team 2",{T2})'
    for ref in ('A1', 'G1'):
        pl[ref].font = Font(bold=True, size=14)
    for t, (n, name, spot, key, check) in enumerate(('ABCDE', 'GHIJK')):
        for i in range(PLAYERS):
            r = i + 3
            row = EXAMPLE['players'][t][i] if filled and i < len(EXAMPLE['players'][t]) else (None, None, None)
            for col, v in zip((n, name, spot), row):
                put(pl, f'{col}{r}', v, INPUT)
            put(pl, f'{key}{r}', f'=IF({name}{r}&{n}{r}="","",{n}{r}&"")', AUTO)
            whole = lambda c: f'${c}$3:${c}${PL}'
            put(pl, f'{check}{r}', f'=IF(AND({n}{r}<>"",SUMPRODUCT({same(whole(n), f"{n}{r}")}*1)>1),"This number is here twice",IF(AND({n}{r}<>"",{name}{r}=""),"The name is missing",IF(AND({spot}{r}<>"",SUMPRODUCT(({whole(spot)}={spot}{r})*1)>1),"Two players start as "&{spot}{r},"")))', AUTO, True)
        menu(pl, f'{spot}3:{spot}{PL}', '"' + ','.join(SPOTS) + '"')

    team_list = 'Teams!$B$2:$B$3'
    named = lambda t: EXAMPLE['teams'][t - 1][0]
    go = wb.create_sheet('Goals')
    table(go, ['Period', 'Time', 'Team', 'Scorer no.', 'Assist no.', '2nd assist no.', 'Note', 'Scorer', 'Assists', 'Score 1', 'Score 2', 'Check', 'Side', 'For the list', 'Nth'], [8, 10, 24, 10, 10, 10, 10, 26, 36, 9, 9, 40, 7, 50, 7])
    for i in range(GOALS):
        r = i + 2
        row = EXAMPLE['goals'][i] if filled and i < len(EXAMPLE['goals']) else (None,) * 7
        for col, v in zip('ABCDEFG', row[:2] + (named(row[2]) if row[2] else None,) + row[3:]):
            put(go, f'{col}{r}', v, INPUT)
        go[f'B{r}'].number_format = '@'
        put(go, f'M{r}', f'={side(f"C{r}")}', AUTO)
        put(go, f'H{r}', f'={player(f"M{r}", f"D{r}")}', AUTO)
        man = lambda c, tail=True: f'IF({c}{r}&""="","",{c}{r}&IF({player(f"M{r}", f"{c}{r}")}="",""," "&{player(f"M{r}", f"{c}{r}")}))'
        put(go, f'I{r}', f'={man("E")}&IF(AND(E{r}<>"",F{r}<>""),", ","")&{man("F")}', AUTO)
        for col, n in (('J', 1), ('K', 2)):
            put(go, f'{col}{r}', f'=IF(M{r}="","",SUMPRODUCT(($M$2:M{r}={n})*1))', AUTO)
        missing = lambda c: f'IF(AND({c}{r}<>"",{player(f"M{r}", f"{c}{r}")}=""),"Number "&{c}{r}&" is not in Players",'
        put(go, f'L{r}', f'=IF(A{r}&B{r}&C{r}&D{r}&E{r}&F{r}&G{r}="","",IF(C{r}="","Choose the team",IF(M{r}="",C{r}&" is not in Teams",IF(A{r}="","Type the period, 1 to 5",IF(ISNA(MATCH(A{r},{{1;2;3;4;5}},0)),"The period is a number from 1 to 5",{missing("D")}{missing("E")}{missing("F")}""))))))))', AUTO, True)
        short = lambda c: f'IF({player(f"M{r}", f"{c}{r}")}="",{c}{r}&"",{last(player(f"M{r}", f"{c}{r}"))})'
        put(go, f'N{r}', f'=IF(M{r}="","",{cell(clock(f"B{r}"))}&"|"&M{r}&"|"&{cell(f"D{r}")}&"|"&{cell(f"H{r}")}&"|"&{cell(short("E"))}&IF(AND(E{r}<>"",F{r}<>""),", ","")&{cell(short("F"))}&"|"&{cell(f"G{r}")}&CHAR(10))', AUTO)
        put(go, f'O{r}', f'=IF(C{r}="","",COUNTA(C$2:C{r}))', AUTO)
    menu(go, f'A2:A{GL}', '"1,2,3,4,5"', why='1, 2, 3, then 4 for overtime and 5 for a shoot-out.')
    menu(go, f'C2:C{GL}', team_list, why='Pick one of the two teams.')
    menu(go, f'G2:G{GL}', '"PP,SH,EN,PS"', strict=False)

    pe = wb.create_sheet('Penalties')
    table(pe, ['Period', 'Time', 'Team', 'Player no.', 'Minutes', 'Reason', 'Player', 'Check', 'Side', 'Nth'], [8, 10, 24, 10, 10, 30, 28, 40, 7, 7])
    for i in range(PENALTIES):
        r = i + 2
        row = EXAMPLE['penalties'][i] if filled and i < len(EXAMPLE['penalties']) else (None,) * 6
        for col, v in zip('ABCDEF', row[:2] + (named(row[2]) if row[2] else None,) + row[3:]):
            put(pe, f'{col}{r}', v, INPUT)
        pe[f'B{r}'].number_format = '@'
        put(pe, f'I{r}', f'={side(f"C{r}")}', AUTO)
        # A penalty on the bench has no number: the team's name stands there.
        put(pe, f'G{r}', f'=IF(I{r}="","",IF(D{r}="",IF(I{r}=1,{T1},{T2}),{player(f"I{r}", f"D{r}")}))', AUTO)
        put(pe, f'H{r}', f'=IF(A{r}&B{r}&C{r}&D{r}&E{r}&F{r}="","",IF(C{r}="","Choose the team",IF(I{r}="",C{r}&" is not in Teams",IF(NOT(ISNUMBER(E{r})),"Type the minutes, such as 2",IF(G{r}="","Number "&D{r}&" is not in Players","")))))', AUTO, True)
        put(pe, f'J{r}', f'=IF(C{r}="","",COUNTA(C$2:C{r}))', AUTO)
    menu(pe, f'A2:A{PE}', '"1,2,3,4,5"')
    menu(pe, f'C2:C{PE}', team_list, why='Pick one of the two teams.')
    menu(pe, f'E2:E{PE}', '"2,4,5,10,20"', strict=False)

    pr = wb.create_sheet('Periods')
    table(pr, ['Period', 'Over', 'Goals 1', 'Shots 1', 'Shots 2', 'Goals 2', 'For the graphic'], [18, 10, 24, 12, 12, 12, 24])
    for i, name in enumerate(['1st', '2nd', '3rd', 'OT', 'SO']):
        r = i + 2
        row = EXAMPLE['periods'][i] if filled and i < len(EXAMPLE['periods']) else (None, None, None)
        put(pr, f'A{r}', name, INPUT)
        put(pr, f'B{r}', row[0], INPUT)
        put(pr, f'D{r}', row[1], INPUT)
        put(pr, f'E{r}', row[2], INPUT)
        for col, n in (('C', 1), ('F', 2)):
            put(pr, f'{col}{r}', f'=SUMPRODUCT((Goals!$M$2:$M${GL}={n})*(Goals!$A$2:$A${GL}&""="{i + 1}"))', AUTO)
        seen = f'OR(B{r}<>"",C{r}+F{r}>0)'
        body = f'{cell(f"A{r}")}&"|"&IF({seen},C{r}&"|"&F{r},"|")&CHAR(10)'
        put(pr, f'G{r}', f'={body}' if i < 3 else f'=IF({seen},{body},"")', AUTO)
    menu(pr, f'B2:B{PR}', '"yes"')
    for c, h in enumerate(['More numbers', 'Team 1', 'Team 2'], 1):
        pr.cell(9, c, h).font = Font(bold=True)
    for r in (10, 11):
        for col in 'ABC':
            put(pr, f'{col}{r}', None, INPUT)
    pr['D10'] = 'Two more rows for Score by period, such as Face-offs won. Leave them empty to hide them.'
    pr['D10'].font = Font(color='51687A')

    sh = wb.create_sheet('Shown')
    table(sh, ['Heading', 'Team', 'Number', 'Line under the star', 'Player', 'Check', 'Side'], [24, 24, 10, 34, 28, 36, 7])
    for i, r in enumerate(range(2, 6)):
        row = EXAMPLE['shown'][i] if filled else (None,) * 4
        if i:
            sh[f'A{r}'] = f'Star {i}'
            sh[f'A{r}'].font = Font(bold=True)
        else:
            put(sh, f'A{r}', row[0] if filled else 'Player', INPUT)
        put(sh, f'B{r}', named(row[1]) if row[1] else None, INPUT)
        put(sh, f'C{r}', row[2], INPUT)
        if i:
            put(sh, f'D{r}', row[3], INPUT)
        put(sh, f'G{r}', f'={side(f"B{r}")}', AUTO)
        put(sh, f'E{r}', f'={player(f"G{r}", f"C{r}")}', AUTO)
        put(sh, f'F{r}', f'=IF(B{r}&C{r}="","",IF(G{r}="","Choose the team",IF(E{r}="","Number "&C{r}&" is not in Players","")))', AUTO, True)
    sh['D2'] = 'Row 2 is the Player graphic'
    sh['D2'].font = Font(color='51687A')
    menu(sh, 'B2:B5', team_list, why='Pick one of the two teams.')
    sh['A8'], sh['B8'] = 'Beside the player', 'Number'
    sh['A8'].font = sh['B8'].font = Font(bold=True)
    for i, r in enumerate(range(9, 13)):
        row = EXAMPLE['numbers'][i] if filled and i < len(EXAMPLE['numbers']) else (None, None)
        put(sh, f'A{r}', row[0], INPUT)
        put(sh, f'B{r}', row[1], INPUT)

    le = wb.create_sheet('League')
    table(le, ['Team', 'Wins', 'Overtime wins', 'Overtime losses', 'Losses', 'Goals for', 'Goals against', 'Games', 'Points', 'Order', 'Check'], [28, 10, 10, 10, 10, 10, 10, 10, 10, 12, 36])
    le['M1'], le['N1'] = 'Points for a', ''
    le['M1'].font = Font(bold=True)
    le.column_dimensions['M'].width = 16
    for i, (what, n) in enumerate([('win', 3), ('overtime win', 2), ('overtime loss', 1)], 2):
        le[f'M{i}'] = what
        put(le, f'N{i}', n, INPUT)
    for i in range(CLUBS):
        r = i + 2
        row = EXAMPLE['table'][i] if filled and i < len(EXAMPLE['table']) else (None,) * 7
        for col, v in zip('ABCDEFG', row):
            put(le, f'{col}{r}', v, INPUT)
        put(le, f'H{r}', f'=IF(A{r}="","",SUM(B{r}:E{r}))', AUTO)
        put(le, f'I{r}', f'=IF(A{r}="","",N(B{r})*$N$2+N(C{r})*$N$3+N(D{r})*$N$4)', AUTO)
        # Points, then goal difference, then goals scored, then the order typed.
        put(le, f'J{r}', f'=IF(A{r}="","",I{r}*1000000+(N(F{r})-N(G{r})+500)*1000+N(F{r})-ROW()/100)', AUTO)
        put(le, f'K{r}', f'=IF(A{r}="","",IF(SUMPRODUCT({same(f"$A$2:$A${CL}", f"A{r}")}*1)>1,"This team is here twice",IF(COUNT(B{r}:G{r})<COUNTA(B{r}:G{r}),"Only numbers here","")))', AUTO, True)

    le['P1'], le['Q1'] = 'Row', 'For the graphic'
    le['P1'].font = le['Q1'].font = Font(bold=True)
    le.column_dimensions['Q'].width = 50
    for k in range(1, CLUBS + 1):
        at = lambda c: f'INDEX($' + c + f'$2:${c}${CL},$P{k + 1})'
        now = f'IF(OR({same(at("A"), T1)},{same(at("A"), T2)}),1,"")'
        put(le, f'P{k + 1}', f'=IFERROR(MATCH(LARGE($J$2:$J${CL},{k}),$J$2:$J${CL},0),"")', AUTO)
        put(le, f'Q{k + 1}', f'=IF(P{k + 1}="","",{cell(at("A"))}&"|"&{at("H")}&"|"&' + '&"|"&'.join(f'N({at(c)})' for c in 'BCDEFG') + f'&"|"&{at("I")}&"|"&{now}&CHAR(10))', AUTO)

    no = wb.create_sheet('NoaCG')
    table(no, ['Name', 'Value'], [26, 90])
    of = lambda what: f'={AT[what]}&""'

    def nth(tab, end, col, show, count='O'):
        """A column of the goal or penalty that is shown: the chosen one, else the newest."""
        key = f'{tab}!${count}$2:${count}${end}'
        return f'INDEX({tab}!${col}$2:${col}${end},MATCH(IF(ISNUMBER({AT[show]}),{AT[show]},MAX({key})),{key},0))'
    goal = lambda col: nth('Goals', GL, col, 'Show goal')
    pen = lambda col: nth('Penalties', PE, col, 'Show penalty', 'J')
    safe = lambda f: f'=IFERROR({f}&"","")'
    tally = f'SUMPRODUCT((Goals!$M$2:$M${GL}={goal("M")})*(Goals!$D$2:$D${GL}&""={goal("D")}&"")*(ROW(Goals!$A$2:$A${GL})<=MATCH({goal("O")},Goals!$O$1:$O${GL},0)))'

    def six(t):
        n, name, spot = ('A', 'B', 'C') if t == 1 else ('G', 'H', 'I')
        out = []
        for s in SPOTS:
            at = f'MATCH("{s}",Players!${spot}$3:${spot}${PL},0)'
            out.append(f'IFERROR("{s}|"&{cell(f"INDEX(Players!${n}$3:${n}${PL},{at})")}&"|"&{cell(f"INDEX(Players!${name}$3:${name}${PL},{at})")},"{s}||")')
        return f'=IF(COUNTA(Players!${spot}$3:${spot}${PL})=0,"",' + '&CHAR(10)&'.join(out) + ')'
    # In a game of two blue teams the second plays in white, on every graphic.
    colour = lambda ref: f'IF({ref}=1,Teams!$D$2,IF({ref}=2,IF(Teams!$D$2=Teams!$D$3,"Away ","")&Teams!$D$3,""))'

    pim = lambda n: f'SUMPRODUCT((Penalties!$I$2:$I${PE}={n})*(Penalties!$K$2:$K${PE}))'
    pp = lambda n: f'SUMPRODUCT((Goals!$M$2:$M${GL}={n})*(Goals!$G$2:$G${GL}="PP"))'
    for r in range(2, PE + 1):
        put(pe, f'K{r}', f'=N(E{r})', AUTO)
    pe['K1'] = 'Counted'
    pe['K1'].font, pe['K1'].fill = Font(bold=True, color='FFFFFF'), HEAD
    stat = lambda what, a, b: f'{cell(AT[what])}&"|"&{a}&"|"&{b}&CHAR(10)'
    more = lambda r: f'IF(Periods!A{r}="","",{cell(f"Periods!A{r}")}&"|"&{cell(f"Periods!B{r}")}&"|"&{cell(f"Periods!C{r}")}&CHAR(10))'
    rows = [
        ('Event', of('Event name')), ('Message', of('Message')), ('Start time', f'={clock(AT["Start time"])}'),
        ('Team 1', f'={T1}&""'), ('Short name 1', '=Teams!$C$2&""'), ('Colour 1', '=Teams!$D$2&""'), ('Team 2', f'={T2}&""'), ('Short name 2', '=Teams!$C$3&""'), ('Colour 2', '=Teams!$D$3&""'),
        ('Starting six 1', six(1)), ('Starting six 2', six(2)),
        ('Period names', '=' + '&", "&'.join(f'SUBSTITUTE(Periods!A{r},",","")' for r in range(2, PR + 1))), ('Power play words', of('Power play words')), ('Goal word', of('Goal word')),
        ('Goal number', safe(goal('D'))), ('Goal scorer', safe(goal('H'))), ('Goals tonight', f'=IFERROR(IF({goal("D")}="","",{tally}&""),"")'), ('Goal assists', safe(goal('I'))), ('Goal note', safe(goal('G'))),
        ('Goal time', '=IFERROR(' + clock(goal('B')) + ',"")'), ('Goal side', safe(goal('M'))), ('Goal score 1', safe(goal('J'))), ('Goal score 2', safe(goal('K'))),
        ('Penalty number', safe(pen('D'))), ('Penalty player', safe(pen('G'))), ('Penalty minutes', safe(pen('E'))), ('Penalty reason', safe(pen('F'))), ('Penalty time', '=IFERROR(' + clock(pen('B')) + ',"")'), ('Penalty side', safe(pen('I'))),
        ('Player heading', '=Shown!A2&""'), ('Player number', '=Shown!C2&""'), ('Player name', '=Shown!E2&""'), ('Player colour', f'={colour("Shown!G2")}&""'),
        ('Player numbers', '=' + '&'.join(f'IF(Shown!B{r}="","",{cell(f"Shown!A{r}")}&"|"&{cell(f"Shown!B{r}")}&CHAR(10))' for r in range(9, 13))),
        ('Period title', of('Period title')), ('Periods', '=' + '&'.join(f'Periods!G{r}' for r in range(2, PR + 1))),
        ('Team numbers', f'=IF(COUNT(Periods!D2:E{PR})=0,"",{stat("Shots", f"SUM(Periods!D2:D{PR})", f"SUM(Periods!E2:E{PR})")})&{stat("Power-play goals", pp(1), pp(2))}&{stat("Penalty minutes", pim(1), pim(2))}&{more(10)}&{more(11)}'),
        ('Goals', '=' + '&'.join(f'Goals!N{r}' for r in range(2, GL + 1))),
        ('Stars title', of('Stars title')), ('Stars', '=' + '&'.join(f'{cell(f"Shown!C{r}")}&"|"&{cell(f"Shown!E{r}")}&"|"&{colour(f"Shown!G{r}")}&"|"&{cell(f"Shown!D{r}")}' + ('&CHAR(10)' if r < 5 else '') for r in (3, 4, 5))),
        ('Table title', of('Table title')), ('Table headings', of('Table headings')), ('Table', '=' + '&'.join(f'League!Q{r}' for r in range(2, CL + 1))),
        ('Commentator 1', of('Commentator 1')), ('Under commentator 1', of('Under commentator 1')), ('Commentator 2', of('Commentator 2')), ('Under commentator 2', of('Under commentator 2')),
    ]
    import json
    here = pathlib.Path(__file__).resolve().parent
    titles = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', f"import {{graphics}} from '{here.as_uri()}/graphics.mjs';console.log(JSON.stringify([...new Set(graphics.flatMap((g) => g.fields.map((f) => f[0])))]))"]))
    full = {t.split(':')[0]: t for t in titles}
    assert set(full) <= {n for n, _ in rows}, set(full) - {n for n, _ in rows}
    for r, (name, value) in enumerate(rows, 2):
        no[f'A{r}'] = full.get(name, name)
        put(no, f'B{r}', value, AUTO)
        no[f'B{r}'].alignment = Alignment(wrap_text=False, vertical='top')
    for name in wb.sheetnames:
        for row in wb[name].iter_rows():
            for c in row:
                assert len(str(c.value)) < 8192, f'{name}!{c.coordinate}: longer than Excel takes'
        wb[name].sheet_properties.tabColor = {'Start here': '16222D', 'NoaCG': '8FA3B0'}.get(name, 'FFC928')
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
    """Awkward names and numbers, times taken for a time of day, a chosen goal, a shoot-out, ties in the table, wrong entries."""
    import datetime
    wb = build(True)
    te, pl, go, pe, ga, pr, sh, le = (wb[n] for n in ('Teams', 'Players', 'Goals', 'Penalties', 'Game', 'Periods', 'Shown', 'League'))
    te['B2'], te['B3'], te['D3'] = '<HC> *Nord|', 1905, 'Blue'
    for r in range(2, GL + 1):
        if go[f'C{r}'].value:
            go[f'C{r}'] = '<HC> *Nord|' if go[f'C{r}'].value == 'North Pier' else 1905
    pl['B10'], pl['A10'] = 'Jean-Luc van der Berg', '17'
    go['B2'], go['B2'].number_format = datetime.time(7, 41), 'h:mm'
    for r, row in enumerate([(3, '41:00', 'North Pier', 9), (3, '42:00', None, 9), (6, '43:00', 1905, 88), (4, '61:00', 1905, 99), (5, None, 2, None)], 7):
        for col, v in zip('ABCD', row):
            go[f'{col}{r}'] = v
    pe['C2'], pe['C3'], pe['C4'], pe['C5'], pe['C6'] = 1905, 1, 1, 2, 2
    pe['D6'], pe['E5'] = None, 'two'
    ga[AT['Show goal'][5:].replace('$', '')] = 5
    sh['B2'], sh['B3'], sh['B4'], sh['B5'] = 1, 1, 1, 1905
    le['A5'], le['A2'], le['B3'] = '<HC> *Nord|', 'A|B', 11
    wb2 = build(False)
    with tempfile.TemporaryDirectory() as tmp:
        read = load_workbook(worked_out(wb, 'check.xlsx', tmp), data_only=True)
    with tempfile.TemporaryDirectory() as tmp:
        empty = values(load_workbook(worked_out(wb2, 'empty.xlsx', tmp), data_only=True))
    got = values(read)
    want = {
        'Goal scorer': 'Jean-Luc van der Berg', 'Goal number': '17', 'Goals tonight': '2', 'Goal score 1': '3', 'Goal score 2': '2', 'Goal time': '38:27', 'Goal side': '1',
        'Penalty number': '', 'Penalty player': '1905', 'Penalty side': '2', 'Penalty minutes': '2', 'Player colour': 'Blue',
        'Periods': '1st|1|1\n2nd|2|1\n3rd||\nOT|0|1\nSO|0|1\n', 'Team numbers': 'Shots|21|26\nPower-play goals|1|0\nPenalty minutes|4|4\n',
        'Stars': '17|Jean-Luc van der Berg|Blue|2 goals\n31|Elias Roth|Blue|24 saves\n88|Sami Ketola|Away Blue|1 goal, 1 assist',
    }
    for name, value in want.items():
        assert got[name] == value, f'{name}: {got[name]!r}'
    assert got['Goals'].split('\n')[:2] == ['07:41|1|17|Jean-Luc van der Berg|Marchetti, Saarni|PP', '12:05|2|88|Sami Ketola|Perrin|'], got['Goals']
    assert got['Table'].split('\n')[0].startswith('Timber Falls|18|11|2|1|4|66|41|38|') and '<HC> *Nord/|18|10|1|2|5|58|43|34|1' in got['Table'] and 'A/B|' in got['Table'], got['Table']
    said = {c.row: c.value for c in read['Goals']['L'][1:] if c.value}
    assert said == {7: 'North Pier is not in Teams', 8: 'Choose the team', 9: 'The period is a number from 1 to 5', 10: 'Number 99 is not in Players'}, said
    said = {c.row: c.value for c in read['Penalties']['H'][1:] if c.value}
    assert said == {5: 'Type the minutes, such as 2'}, said
    assert read['Teams']['E3'].value.startswith('Same colour'), read['Teams']['E3'].value
    for ws in read:
        for row in ws.iter_rows():
            for c in row:
                assert not (isinstance(c.value, str) and c.value.startswith('#')), (ws.title, c.coordinate, c.value)
    kept = {k: v for k, v in empty.items() if v}
    assert set(kept) == {'Message', 'Colour 1', 'Colour 2', 'Period names', 'Power play words', 'Goal word', 'Player heading', 'Period title', 'Periods', 'Team numbers', 'Stars title', 'Stars', 'Table title', 'Table headings', 'Under commentator 1', 'Under commentator 2'}, kept


def save(wb, name):
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(worked_out(wb, name, tmp), OUT / name)


if __name__ == '__main__':
    check()
    save(build(True), 'home-ice-sheet-example.xlsx')
    save(build(False), 'home-ice-sheet-empty.xlsx')

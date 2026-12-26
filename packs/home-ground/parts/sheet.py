"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/home-ground/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)
LibreOffice works the formulas out, so a program that reads only saved values finds them.
Only functions that Excel, Google Sheets and LibreOffice share are used.
"""
import json, pathlib, shutil, subprocess, sys, tempfile
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

HERE = pathlib.Path(__file__).resolve().parent
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent
HEAD = PatternFill('solid', fgColor='16222D')
INPUT = PatternFill('solid', fgColor='FFF1C2')
AUTO = PatternFill('solid', fgColor='E3ECF1')
LINE = Border(*[Side(style='thin', color='B9C7D0')] * 4)
T1, T2 = 'Teams!$B$2', 'Teams!$B$3'
COLOURS = ['Red', 'Claret', 'Orange', 'Yellow', 'Green', 'Sky', 'Blue', 'Violet', 'Black', 'White']
KITS = ['Plain', 'Stripes', 'Hoops', 'Halves', 'Sash', 'Checks']
SHAPES = ['4-3-3', '4-4-2', '4-2-3-1', '4-1-4-1', '3-5-2', '3-4-3', '5-3-2', '5-4-1']
STARTERS, PLAYERS, GOALS, CARDS, SUBS, KICKS, CLUBS, STATS = 11, 26, 20, 20, 12, 20, 20, 6
PL, SL, GL, CA, SU, KI, CL, ST = PLAYERS + 2, STARTERS + 2, GOALS + 1, CARDS + 1, SUBS + 1, KICKS + 1, CLUBS + 1, STATS + 1   # last rows

EXAMPLE = {
    'game': {'Event name': 'Harbour League', 'Kick-off time': '15:00', 'Commentator 1': 'Ida Falk', 'Commentator 2': 'Joel Marsh', 'Score title': 'Full time', 'Table title': 'Harbour League', 'Board minutes': 4},
    'teams': [('Quayside Rovers', 'QUA', 'Red', 'Stripes', '4-3-3', 'Marta Quill'), ('Linden Park', 'LIN', 'Sky', 'Sash', '4-2-3-1', 'Henrik Dahl')],
    'players': [
        [(1, 'Oskar Blom'), (2, 'Nico Farrell'), (5, 'Tomas Brandt'), (4, 'Idris Cole'), (3, 'Rui Marques'), (6, 'Emil Sand'), (8, 'Mateo Rinaldi'), (10, 'Jules Ferrand'), (7, 'Kofi Adu'), (9, 'Daniel Okoro'), (11, 'Leon Vik'),
         (12, 'Ivo Kral'), (14, 'Ben Asher'), (16, 'Luka Peri\u0107'), (18, 'Theo Marsh'), (19, 'Amadou Ba'), (20, 'Jonas Falk'), (23, 'Owen Pike')],
        [(1, 'Marek Sobol'), (22, 'Finn Doyle'), (4, 'Andr\u00e9 Lopes'), (15, 'Stefan Weiss'), (3, 'Hugo Lind'), (8, 'Samir Haddad'), (6, 'Callum Reid'), (7, 'Eero Salo'), (10, 'Pablo Ibarra'), (17, 'Milan Kova\u010d'), (9, 'Victor Nystr\u00f6m'),
         (13, 'Piotr Zych'), (5, 'Lars Holm'), (11, 'Dion Baker'), (14, 'Rafael Pinto'), (18, 'Kai Ueda'), (21, 'Noah Grant'), (25, 'Aleksi Niemi')]],
    'goals': [(18, 1, 9, 7, None), (41, 2, 9, None, 'Penalty'), (67, 1, 9, 10, None)],
    'cards': [(33, 1, 6, 'Yellow', 'Foul'), (54, 2, 4, 'Yellow', 'Holding')],
    'subs': [(62, 2, 10, 14), (71, 1, 7, 18)],
    'stats': [('Possession', '56%', '44%'), ('Shots', 11, 7), ('Shots on target', 5, 3), ('Corners', 6, 2), ('Fouls', 8, 12)],
    'kicks': [('goal', 'goal'), ('miss', 'goal'), ('goal', 'miss'), ('goal', None)],
    'shown': ('Player of the match', 1, 10),
    'numbers': [('Assists', 1), ('Passes', 58), ('Distance', '10.4 km')],
    'table': [('Copper Hill', 10, 2, 2, 31, 14), ('East Harbour', 8, 3, 3, 25, 17), ('Linden Park', 7, 4, 3, 24, 16), ('Mill Lane', 4, 4, 6, 17, 22), ('North Common', 2, 4, 8, 13, 27), ('Old Quarry', 1, 3, 10, 9, 34), ('Quayside Rovers', 9, 3, 2, 28, 12), ('Stonebridge', 6, 3, 5, 20, 19)],
}
# Game: what, what stands in the empty sheet, where it shows.
GAME = [('Event name', None, 'Opening'), ('Message', 'Kick-off', 'Opening, such as Kick-off or Back at 15:47'), ('Kick-off time', None, 'Opening. Leave it empty to hide it'),
        ('Score title', 'Half-time', 'Top of Score and numbers, such as Half-time or Full time'), ('Board minutes', None, 'Added time: the minutes on the board'),
        ('Commentator 1', None, 'Commentator names'), ('Under commentator 1', 'Commentator', 'Small line'), ('Commentator 2', None, 'Leave empty for one'), ('Under commentator 2', 'Expert', 'Small line'),
        ('Show goal', None, None), ('Show card', None, None), ('Show substitution', None, None),
        ('Table title', 'Table', 'Top of League table'), ('Table headings', 'P, W, D, L, Goals, Pts', 'League table, six headings with commas between'),
        ('Goal word', 'Goal!', 'Goal, and Score and clock'), ('Break words', 'Half-time, Full time', 'Score and clock'), ('Added time words', 'Added time', 'Added time'), ('Line-up words', 'Substitutes, Coach', 'Line-ups'), ('Shoot-out title', 'Penalties', 'Penalty shoot-out'),
        ('Penalty words', 'Penalty', 'Goal, for a goal from a penalty'), ('Own goal words', 'Own goal', 'Goal, for an own goal'), ('Penalty mark', 'pen.', 'After the minute in the list of scorers'), ('Own goal mark', 'OG', 'After the minute in the list of scorers')]
AT = {what: f'Game!$B${i}' for i, (what, _, _) in enumerate(GAME, 2)}
SHOWN = {'Show goal': ('Goals', GL), 'Show card': ('Cards', CA), 'Show substitution': ('Substitutions', SU)}


# MATCH and COUNTIFS read * ? < > = in a name as signs, so names are only ever compared as text.
def same(a, b):
    return f'({a}&""={b}&"")'


def cell(ref):
    """A name inside a list for a graphic, where | parts the columns."""
    return f'SUBSTITUTE({ref},"|","/")'


def side(ref):
    """1 or 2 for the team named in `ref`; the number itself is taken too."""
    return f'IF({ref}&""="","",IF(OR({same(ref, T1)},{ref}&""="1"),1,IF(OR({same(ref, T2)},{ref}&""="2"),2,"")))'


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


def worked_out(wb, name, folder):
    """The workbook saved with its formulas worked out by LibreOffice."""
    raw, done = pathlib.Path(folder) / name, pathlib.Path(folder) / 'done'
    wb.save(raw)
    subprocess.run(['soffice', f'-env:UserInstallation=file://{folder}/profile', '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', str(done), str(raw)], check=True, capture_output=True)
    return done / name


def values(read):
    return {row[0].value.split(':')[0]: ('' if row[1].value is None else row[1].value) for row in read['NoaCG'].iter_rows(min_row=2)}


def one_of(ref, names):
    return f'SUMPRODUCT(({{{";".join(chr(34) + n + chr(34) for n in names)}}}={ref})*1)>0'


def player(team, number):
    """The name behind a shirt number in team 1 or 2, or an empty text."""
    one = lambda key, name: f'IFERROR(INDEX(Players!${name}$3:${name}${PL},MATCH({number}&"",Players!${key}$3:${key}${PL},0))&"","")'
    return f'IF(OR({number}&""="",{team}&""=""),"",IF({team}=1,{one("D", "B")},{one("J", "H")}))'


def shape(ref, n):
    """The nth row of a formation such as 4-3-3, or 0."""
    return f'IFERROR(VALUE(MID({ref},{2 * n - 1},1)),0)'


def place(ref, n):
    """Where the nth of the eleven stands in the formation, in words."""
    if n == 1:
        return '="Goalkeeper"'
    out = '"Starts"'
    for row in range(5, 0, -1):
        before = '+'.join(shape(ref, k) for k in range(1, row)) or '0'
        name = '"Defence, "' if row == 1 else f'IF({shape(ref, row + 1)}=0,"Attack, ","Midfield, ")'
        out = f'IF({n - 1}<={before}+{shape(ref, row)},{name}&({n - 1}-({before}))&" of "&{shape(ref, row)},{out})'
    return f'=IF({"+".join(shape(ref, k) for k in range(1, 6))}<>10,"Starts",{out})'


def rows_of(ws, items, columns, count, first=2, text=()):
    for i in range(count):
        for col, v in zip(columns, items[i] if i < len(items) else (None,) * len(columns)):
            put(ws, f'{col}{first + i}', v, INPUT)
            if col in text:
                ws[f'{col}{first + i}'].number_format = '@'


def build(filled):
    wb = Workbook()
    ex = EXAMPLE if filled else {**{k: [] for k in EXAMPLE}, 'game': {}, 'players': [[], []], 'teams': [(None, None, 'Red', 'Plain', '4-4-2', None), (None, None, 'Blue', 'Plain', '4-4-2', None)], 'shown': ('Player of the match', None, None), 'stats': [(w, None, None) for w in ('Possession', 'Shots', 'Shots on target', 'Corners', 'Fouls')]}
    named = lambda t: EXAMPLE['teams'][t - 1][0] if t else None
    start = wb.active
    start.title = 'Start here'
    start.column_dimensions['A'].width = 110
    text = [
        ('This sheet fills the Home Ground graphics in NoaCG', 1), ('Type only in the yellow cells. The rest is worked out for you.', 0),
        ('', 0), ('Before the match', 1),
        ('1. Teams: names, short names for the score bug, colours, kits, formations and coaches.', 0),
        ('2. Players: shirt number and name. The first eleven rows start, the rest are substitutes. The Place column says who stands where.', 0),
        ('3. Game: the event, the kick-off time and the commentators.', 0),
        ('4. League: the table before the match, if you want to show it.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('1. Google Sheets: upload this file to Google Drive, open it as a Google Sheet, share it as "Anyone with the link", open the NoaCG tab and copy the address. In NoaCG select the first graphic, press "Connect data" and paste the address.', 0),
        ('Excel: save and close this file. In NoaCG select the first graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Open the file in Excel again, turn AutoSave off and press Ctrl+S after each change.', 0),
        ('2. In the Data tab press "Fill more graphics". It connects the others to the same sheet. Tick Score and clock too.', 0),
        ('', 0), ('During the match', 1),
        ('The score, the clock, the added time and the red cards in the corner are buttons in NoaCG, on Score and clock. They are not in this sheet.', 0),
        ('1. Goals: a row for each goal, with shirt numbers. The names, the score and the list of scorers follow. The Goal graphic shows the newest.', 0),
        ('2. Cards and Substitutions: a row for each. The graphics show the newest.', 0),
        ('3. Game: type the added minutes in Board minutes, and Half-time or Full time in Score title.', 0),
        ('4. Numbers: possession, shots and up to six rows in all.', 0),
        ('5. Shoot-out: goal or miss for each kick.', 0),
        ('6. Shown: the player for the Player graphic.', 0),
        ('', 0), ('Clear everything', 1),
        (f'For the next match, empty this same file, so the graphics stay connected. Select these and press Delete. Goals: A2 to E{GL}. Cards: A2 to E{CA}. Substitutions: A2 to D{SU}. Numbers: B2 to C{ST}. Shoot-out: B2 to C{KI}. Shown: B2 to C2 and A6 to B10. Game: B6 and B11 to B13. For new teams also Players: A3 to B{PL} and G3 to H{PL}, and type over Teams.', 0),
        ('', 0), ('Good to know', 1),
        ('Red text in a Check column says what to correct.', 0),
        ('An own goal: pick the team that gets the goal, type the number of the player who scored it, and pick Own goal.', 0),
        ('A minute in added time is written 45+2.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for i, (line, big) in enumerate(text, 1):
        c = start.cell(i, 1, line)
        c.alignment = Alignment(wrap_text=True, vertical='top')
        c.font = Font(bold=bool(big), size=14 if big else 11, color='16222D' if big else '222222')

    ga = wb.create_sheet('Game')
    table(ga, ['What', 'Yours', 'Where it shows'], [24, 40, 74])
    for r, (what, usual, where) in enumerate(GAME, 2):
        ga.cell(r, 1, what).font = Font(bold=True)
        put(ga, f'B{r}', ex['game'].get(what, usual), INPUT)
        ga[f'B{r}'].alignment = Alignment(horizontal='left')
        ga.cell(r, 3, where).font = Font(color='51687A')
        if what in SHOWN:
            tab, end = SHOWN[what]
            there = f'COUNTA({tab}!$B$2:$B${end})'
            ga[f'C{r}'] = f'=IF({AT[what]}="","Empty shows the newest. Type 1 for the first in {tab}, 2 for the second",IF(ISNUMBER({AT[what]}),IF({there}<{AT[what]},"There are only "&{there}&" in {tab}","Shows that one until you empty this"),"Type a number, or leave it empty"))'
        if what == 'Kick-off time':
            ga[f'B{r}'].number_format = '@'

    te = wb.create_sheet('Teams')
    table(te, ['', 'Team', 'Short name', 'Colour', 'Kit', 'Formation', 'Coach', 'Check'], [12, 34, 14, 14, 14, 14, 28, 66])
    rows_of(te, ex['teams'], 'BCDEFG', 2, text='F')
    for i, r in enumerate((2, 3)):
        te[f'A{r}'] = f'Team {i + 1}'
        te[f'A{r}'].font = Font(bold=True)
        ten = '+'.join(shape(f'F{r}', k) for k in range(1, 6))
        put(te, f'H{r}', f'=IF(AND(B{r}<>"",{same(T1, T2)}),"Both teams have the same name",IF(AND(D{r}<>"",NOT({one_of(f"D{r}", COLOURS)})),"Choose a colour from the list",IF(AND(E{r}<>"",NOT({one_of(f"E{r}", KITS)})),"Choose a kit from the list",IF(AND(F{r}<>"",{ten}<>10),"The formation counts ten players, such as 4-3-3",IF(AND(D2=D3,D2<>"",ROW()=3),"Same colour as team 1: this team is shown in a white shirt","")))))', AUTO, True)
    menu(te, 'D2:D3', '"' + ','.join(COLOURS) + '"')
    menu(te, 'E2:E3', '"' + ','.join(KITS) + '"')
    menu(te, 'F2:F3', '"' + ','.join(SHAPES) + '"', strict=False)

    pl = wb.create_sheet('Players')
    table(pl, ['Number', 'Name', 'Place', 'Key', 'Check', '', 'Number', 'Name', 'Place', 'Key', 'Check'], [10, 28, 20, 8, 30, 4, 10, 28, 20, 8, 30], row=2)
    pl['A1'], pl['G1'] = f'=IF({T1}="","Team 1",{T1})', f'=IF({T2}="","Team 2",{T2})'
    for t, (n, name, spot, key, check) in enumerate(('ABCDE', 'GHIJK')):
        pl[f'{n}1'].font = Font(bold=True, size=14)
        rows_of(pl, ex['players'][t], (n, name), PLAYERS, first=3)
        for i in range(PLAYERS):
            r = i + 3
            put(pl, f'{spot}{r}', place(f'Teams!$F${t + 2}', i + 1) if i < STARTERS else 'Substitute', AUTO)
            put(pl, f'{key}{r}', f'=IF({name}{r}&{n}{r}="","",{n}{r}&"")', AUTO)
            all_n = f'${n}$3:${n}${PL}'
            put(pl, f'{check}{r}', f'=IF(AND({n}{r}<>"",SUMPRODUCT({same(all_n, f"{n}{r}")}*1)>1),"This number is here twice",IF(AND({n}{r}<>"",{name}{r}=""),"The name is missing",IF(AND({n}{r}="",{name}{r}<>""),"The number is missing","")))', AUTO, True)
    pl['L3'] = 'In each line of the formation, 1 is the player on the team\'s own right.'
    pl['L3'].font = Font(color='51687A')

    team_list, pick = 'Teams!$B$2:$B$3', 'Pick one of the two teams.'
    typed = lambda cols, r: '&'.join(f'{c}{r}' for c in cols)
    who = lambda team, no: f'"Number "&{no}&" is not in Players of team "&{team}'

    go = wb.create_sheet('Goals')
    table(go, ['Minute', 'Team', 'Scorer no.', 'Assist no.', 'Penalty or own goal', 'Scorer', 'Assist', 'Score 1', 'Score 2', 'Check', 'Side', 'Scorer\'s team', 'Nth', 'Same scorer', 'Minutes', 'For the list'], [9, 26, 10, 10, 16, 28, 28, 9, 9, 40, 7, 9, 7, 12, 24, 44])
    rows_of(go, [(m, named(t), a, b, k) for m, t, a, b, k in ex['goals']], 'ABCDE', GOALS, text='A')
    for r in range(2, GL + 1):
        put(go, f'K{r}', f'={side(f"B{r}")}', AUTO)
        put(go, f'L{r}', f'=IF(K{r}="","",IF(E{r}="Own goal",3-K{r},K{r}))', AUTO)
        put(go, f'F{r}', f'={player(f"L{r}", f"C{r}")}', AUTO)
        put(go, f'G{r}', f'={player(f"K{r}", f"D{r}")}', AUTO)
        for col, n in (('H', 1), ('I', 2)):
            put(go, f'{col}{r}', f'=IF(K{r}="","",SUMPRODUCT(($K$2:K{r}={n})*1))', AUTO)
        put(go, f'J{r}', f'=IF({typed("ABCDE", r)}="","",IF(B{r}="","Choose the team",IF(K{r}="",B{r}&" is not in Teams",IF(AND(C{r}<>"",F{r}=""),{who(f"L{r}", f"C{r}")},IF(AND(D{r}<>"",G{r}=""),{who(f"K{r}", f"D{r}")},IF(A{r}="","Type the minute",""))))))', AUTO, True)
        put(go, f'M{r}', f'=IF(B{r}="","",COUNTA(B$2:B{r}))', AUTO)
        # One line for each scorer, with every minute: the first goal collects the later ones.
        put(go, f'N{r}', f'=IF(K{r}="","",IF(C{r}="","row "&ROW(),K{r}&"-"&L{r}&"-"&C{r}))', AUTO)
        mark = f'IF(E{r}="Penalty"," "&{AT["Penalty mark"]},IF(E{r}="Own goal"," "&{AT["Own goal mark"]},""))'
        put(go, f'O{r}', f'=IF(K{r}="","",{cell(f"A{r}")}&{mark}&IFERROR(", "&INDEX(O{r + 1}:O${GL + 1},MATCH(N{r},N{r + 1}:N${GL + 1},0)),""))', AUTO)
        put(go, f'P{r}', f'=IF(K{r}="","",IF(SUMPRODUCT((N$1:N{r - 1}=N{r})*1)>0,"",K{r}&"|"&{cell(f"F{r}")}&"|"&{cell(f"O{r}")}&CHAR(10)))', AUTO)
    menu(go, f'B2:B{GL}', team_list, why=pick)
    menu(go, f'E2:E{GL}', '"Penalty,Own goal"', strict=False)

    ca = wb.create_sheet('Cards')
    table(ca, ['Minute', 'Team', 'Player no.', 'Card', 'Reason', 'Player', 'Check', 'Side', 'Nth'], [9, 26, 10, 16, 30, 28, 46, 7, 7])
    rows_of(ca, [(m, named(t), n, k, why) for m, t, n, k, why in ex['cards']], 'ABCDE', CARDS, text='A')
    for r in range(2, CA + 1):
        put(ca, f'H{r}', f'={side(f"B{r}")}', AUTO)
        # A card without a number is the coach's.
        put(ca, f'F{r}', f'=IF(H{r}="","",IF(C{r}="",IF(H{r}=1,Teams!$G$2,Teams!$G$3)&"",{player(f"H{r}", f"C{r}")}))', AUTO)
        before = f'SUMPRODUCT((H$1:H{r - 1}=H{r})*(C$1:C{r - 1}&""=C{r}&"")*(D$1:D{r - 1}="Yellow"))'
        put(ca, f'G{r}', f'=IF({typed("ABCDE", r)}="","",IF(B{r}="","Choose the team",IF(H{r}="",B{r}&" is not in Teams",IF(D{r}="","Choose the card",IF(F{r}="",IF(C{r}="","Type the number",{who(f"H{r}", f"C{r}")}),IF(AND(D{r}="Yellow",{before}>0),"This player has a yellow already: Second yellow?",""))))))', AUTO, True)
        put(ca, f'I{r}', f'=IF(B{r}="","",COUNTA(B$2:B{r}))', AUTO)
    menu(ca, f'B2:B{CA}', team_list, why=pick)
    menu(ca, f'D2:D{CA}', '"Yellow,Second yellow,Red"')

    su = wb.create_sheet('Substitutions')
    table(su, ['Minute', 'Team', 'Off no.', 'On no.', 'Goes off', 'Comes on', 'Check', 'Side', 'Nth'], [9, 26, 10, 10, 28, 28, 46, 7, 7])
    rows_of(su, [(m, named(t), a, b) for m, t, a, b in ex['subs']], 'ABCD', SUBS, text='A')
    for r in range(2, SU + 1):
        put(su, f'H{r}', f'={side(f"B{r}")}', AUTO)
        put(su, f'E{r}', f'={player(f"H{r}", f"C{r}")}', AUTO)
        put(su, f'F{r}', f'={player(f"H{r}", f"D{r}")}', AUTO)
        put(su, f'G{r}', f'=IF({typed("ABCD", r)}="","",IF(B{r}="","Choose the team",IF(H{r}="",B{r}&" is not in Teams",IF(OR(C{r}="",D{r}=""),"Type both numbers",IF(E{r}="",{who(f"H{r}", f"C{r}")},IF(F{r}="",{who(f"H{r}", f"D{r}")},""))))))', AUTO, True)
        put(su, f'I{r}', f'=IF(B{r}="","",COUNTA(B$2:B{r}))', AUTO)
    menu(su, f'B2:B{SU}', team_list, why=pick)

    nu = wb.create_sheet('Numbers')
    table(nu, ['What', 'Team 1', 'Team 2'], [28, 14, 14])
    # Kept as text, so that 56% stays 56% and does not become 0.56.
    rows_of(nu, ex['stats'], 'ABC', STATS, text='BC')

    sho = wb.create_sheet('Shoot-out')
    table(sho, ['Round', 'Team 1', 'Team 2'], [10, 24, 24])
    sho['B1'], sho['C1'] = f'=IF({T1}="","Team 1",{T1})', f'=IF({T2}="","Team 2",{T2})'
    for r in range(2, KI + 1):
        sho[f'A{r}'] = r - 1
    rows_of(sho, ex['kicks'], 'BC', KICKS)
    menu(sho, f'B2:C{KI}', '"goal,miss"')

    sh = wb.create_sheet('Shown')
    table(sh, ['Heading', 'Team', 'Number', 'Player', 'Check', 'Side'], [28, 26, 10, 28, 40, 7])
    head, t, n = ex['shown']
    rows_of(sh, [(head, named(t), n)], 'ABC', 1)
    put(sh, 'F2', f'={side("B2")}', AUTO)
    put(sh, 'D2', f'={player("F2", "C2")}', AUTO)
    put(sh, 'E2', f'=IF(B2&C2="","",IF(F2="","Choose the team",IF(D2="",{who("F2", "C2")},"")))', AUTO, True)
    menu(sh, 'B2:B2', team_list, why=pick)
    sh['A5'], sh['B5'] = 'Beside the player', 'Number'
    sh['A5'].font = sh['B5'].font = Font(bold=True)
    rows_of(sh, ex['numbers'], 'AB', 5, first=6, text='B')

    le = wb.create_sheet('League')
    table(le, ['Team', 'Won', 'Drawn', 'Lost', 'Goals for', 'Goals against', 'Played', 'Points', 'Order', 'Check'], [28, 10, 10, 10, 10, 10, 10, 10, 12, 36])
    le['L1'], le['O1'], le['P1'] = 'Points for a', 'Row', 'For the graphic'
    for ref in ('L1', 'O1', 'P1'):
        le[ref].font = Font(bold=True)
    le.column_dimensions['L'].width, le.column_dimensions['P'].width = 16, 50
    for i, (what, n) in enumerate([('win', 3), ('draw', 1)], 2):
        le[f'L{i}'] = what
        put(le, f'M{i}', n, INPUT)
    rows_of(le, ex['table'], 'ABCDEF', CLUBS)
    for k in range(1, CLUBS + 1):
        r = k + 1
        put(le, f'G{r}', f'=IF(A{r}="","",SUM(B{r}:D{r}))', AUTO)
        put(le, f'H{r}', f'=IF(A{r}="","",N(B{r})*$M$2+N(C{r})*$M$3)', AUTO)
        # Points, then goal difference, then goals scored, then the order typed.
        put(le, f'I{r}', f'=IF(A{r}="","",H{r}*1000000+(N(E{r})-N(F{r})+500)*1000+N(E{r})-ROW()/100)', AUTO)
        put(le, f'J{r}', f'=IF(A{r}="","",IF(SUMPRODUCT({same(f"$A$2:$A${CL}", f"A{r}")}*1)>1,"This team is here twice",IF(COUNT(B{r}:F{r})<COUNTA(B{r}:F{r}),"Only numbers here","")))', AUTO, True)
        at = lambda c: f'INDEX(${c}$2:${c}${CL},$O{r})'
        now = f'IF(OR({same(at("A"), T1)},{same(at("A"), T2)}),1,"")'
        put(le, f'O{r}', f'=IFERROR(MATCH(LARGE($I$2:$I${CL},{k}),$I$2:$I${CL},0),"")', AUTO)
        put(le, f'P{r}', f'=IF(O{r}="","",{cell(at("A"))}&"|"&{at("G")}&"|"&' + '&"|"&'.join(f'N({at(c)})' for c in 'BCDEF') + f'&"|"&{at("H")}&"|"&{now}&CHAR(10))', AUTO)

    no = wb.create_sheet('NoaCG')
    table(no, ['Name', 'Value'], [26, 90])

    def nth(show, col, count):
        """A column of the goal, card or substitution that is shown: the chosen one, else the newest."""
        tab, end = SHOWN[show]
        key = f'{tab}!${count}$2:${count}${end}'
        return f'INDEX({tab}!${col}$2:${col}${end},MATCH(IF(ISNUMBER({AT[show]}),{AT[show]},MAX({key})),{key},0))'
    goal = lambda col: nth('Show goal', col, 'M')
    card = lambda col: nth('Show card', col, 'I')
    sub = lambda col: nth('Show substitution', col, 'I')
    safe = lambda f: f'=IFERROR({f}&"","")'
    game = lambda what: (what, f'={AT[what]}&""')
    tally = f'SUMPRODUCT((Goals!$N$2:$N${GL}={goal("N")})*(ROW(Goals!$A$2:$A${GL})<=MATCH({goal("M")},Goals!$M$1:$M${GL},0)))'
    note = f'IF({goal("E")}="Penalty",{AT["Penalty words"]},IF({goal("E")}="Own goal",{AT["Own goal words"]},{goal("E")}))'
    man = lambda n, name, r: f'{cell(f"Players!{n}{r}")}&"|"&{cell(f"Players!{name}{r}")}&CHAR(10)'
    # An empty place keeps its line up to the last starter, so that the others stand where they should.
    eleven = lambda n, name: '=' + '&'.join(f'IF(COUNTA(Players!{n}{r}:{name}${SL})=0,"",{man(n, name, r)})' for r in range(3, SL + 1))
    bench = lambda n, name: '=' + '&'.join(f'IF(COUNTA(Players!{n}{r}:{name}{r})=0,"",{man(n, name, r)})' for r in range(SL + 1, PL + 1))
    goals = lambda n: f'=IF(OR({T1}&{T2}="",AND(COUNTA(Goals!$B$2:$B${GL})=0,{AT["Score title"]}="")),"",SUMPRODUCT((Goals!$K$2:$K${GL}={n})*1)&"")'
    shots = lambda col: '=TRIM(' + '&'.join(f'IF(\'Shoot-out\'!{col}{r}="goal","X ",IF(\'Shoot-out\'!{col}{r}="miss","O ",""))' for r in range(2, KI + 1)) + ')'
    of_side = lambda col: f'IF(Shown!F2=1,Teams!${col}$2,IF(Shown!F2=2,Teams!${col}$3,""))'
    # In a match of two blue teams the second plays in white, on every graphic.
    colour = f'=IF(AND(Shown!F2=2,Teams!$D$2=Teams!$D$3),"Away ","")&{of_side("D")}'
    rows = [('Event', f'={AT["Event name"]}&""'), game('Message'), ('Kick-off time', f'={clock(AT["Kick-off time"])}')]
    for i, r, (n, name) in ((1, 2, 'AB'), (2, 3, 'GH')):
        rows += [(f'{what} {i}', f'=Teams!${col}${r}&""') for what, col in (('Team', 'B'), ('Short name', 'C'), ('Colour', 'D'), ('Kit', 'E'), ('Formation', 'F'), ('Coach', 'G'))]
        rows += [(f'Starting eleven {i}', eleven(n, name)), (f'Substitutes {i}', bench(n, name))]
    rows += [game(w) for w in ('Line-up words', 'Break words', 'Goal word')]
    rows += [('Goal number', safe(goal('C'))), ('Goal scorer', safe(goal('F'))), ('Goals today', f'=IFERROR(IF(OR({goal("C")}="",{goal("E")}="Own goal"),"",{tally}&""),"")'), ('Goal assist', safe(goal('G'))), ('Goal note', safe(note)), ('Goal minute', safe(goal('A'))), ('Goal side', safe(goal('K'))), ('Goal score 1', safe(goal('H'))), ('Goal score 2', safe(goal('I')))]
    rows += [(what, safe(card(col))) for what, col in (('Card', 'D'), ('Card number', 'C'), ('Card player', 'F'), ('Card minute', 'A'), ('Card reason', 'E'), ('Card side', 'H'))]
    rows += [(what, safe(sub(col))) for what, col in (('Off number', 'C'), ('Off player', 'E'), ('On number', 'D'), ('On player', 'F'), ('Substitution minute', 'A'), ('Substitution side', 'H'))]
    rows += [game('Board minutes'), game('Added time words'), game('Score title'), ('Goals of team 1', goals(1)), ('Goals of team 2', goals(2)),
             ('Scorers', '=' + '&'.join(f'Goals!P{r}' for r in range(2, GL + 1))),
             ('Match numbers', '=' + '&'.join(f'IF(OR(Numbers!A{r}="",Numbers!B{r}&Numbers!C{r}=""),"",{cell(f"Numbers!A{r}")}&"|"&{cell(f"Numbers!B{r}")}&"|"&{cell(f"Numbers!C{r}")}&CHAR(10))' for r in range(2, ST + 1))),
             ('Kicks 1', shots('B')), ('Kicks 2', shots('C')), game('Shoot-out title'),
             ('Player heading', '=Shown!A2&""'), ('Player number', '=Shown!C2&""'), ('Player name', '=Shown!D2&""'), ('Player colour', colour), ('Player kit', f'={of_side("E")}&""'),
             ('Player numbers', '=' + '&'.join(f'IF(Shown!B{r}="","",{cell(f"Shown!A{r}")}&"|"&{cell(f"Shown!B{r}")}&CHAR(10))' for r in range(6, 11))),
             game('Table title'), game('Table headings'), ('Table', '=' + '&'.join(f'League!P{r}' for r in range(2, CL + 1)))]
    rows += [game(w) for w in ('Commentator 1', 'Under commentator 1', 'Commentator 2', 'Under commentator 2')]
    titles = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', f"import {{graphics, COLOURS, KITS}} from '{HERE.as_uri()}/graphics.mjs';console.log(JSON.stringify([[...new Set(graphics.flatMap((g) => g.fields.map((f) => f[0])))], COLOURS, KITS]))"]))
    assert titles[1:] == [COLOURS, KITS]
    full = {t.split(':')[0]: t for t in titles[0]}
    # The two cues of the goal celebration each hold their own team, so no row fills it.
    assert set(full) - {'Team that scored (1 or 2)'} | {'Break words'} == {n for n, _ in rows}, (set(full) ^ {n for n, _ in rows})
    for r, (name, value) in enumerate(rows, 2):
        no[f'A{r}'] = full.get(name, name)
        put(no, f'B{r}', value, AUTO)
        no[f'B{r}'].alignment = Alignment(wrap_text=False, vertical='top')
    for ws in wb:
        for row in ws.iter_rows():
            for c in row:
                assert len(str(c.value)) < 8192, f'{ws.title}!{c.coordinate}: longer than Excel takes'
        ws.sheet_properties.tabColor = {'Start here': '16222D', 'NoaCG': '8FA3B0'}.get(ws.title, 'FFC928')
    return wb


def read(wb):
    with tempfile.TemporaryDirectory() as tmp:
        return load_workbook(worked_out(wb, 'check.xlsx', tmp), data_only=True)


def said(ws, col, first=2):
    return {r: ws[f'{col}{r}'].value for r in range(first, ws.max_row + 1) if ws[f'{col}{r}'].value}


def check():
    """Awkward names and numbers, own goals, a chosen goal, the coach's card, ties in the table, wrong entries."""
    import datetime
    wb = build(True)
    te, pl, go, ca, su, ga, sho, sh, le, nu = (wb[n] for n in ('Teams', 'Players', 'Goals', 'Cards', 'Substitutions', 'Game', 'Shoot-out', 'Shown', 'League', 'Numbers'))
    te['B2'], te['B3'], te['D3'] = '<HC> *Nord|', 1905, 'Red'
    pl['A12'], pl['B12'] = '9', 'Jean-Luc van|der Berg'
    pl['A8'], pl['B8'] = None, None
    for r, row in enumerate([(18, '<HC> *Nord|', 9, 7, None), (41, 1905, 9, None, 'Penalty'), ('45+2', '<HC> *Nord|', 9, 10, None), (50, 1905, 9, None, 'Own goal'), (60, 1, None, None, None), (70, 1905, 9, None, None), (None, 'Quayside Rovers', 9, None, None), (80, None, 9, None, None), (81, 2, 99, None, None), (82, 1, 9, 99, None)], 2):
        for col, v in zip('ABCDE', row):
            go[f'{col}{r}'] = v
    for r, row in enumerate([(33, 1, 9, 'Yellow', 'Foul'), (54, 1905, 4, 'Yellow', None), (60, 1, 9, 'Yellow', None), (70, 2, None, 'Red', 'Words|')], 2):
        for col, v in zip('ABCDE', row):
            ca[f'{col}{r}'] = v
    su['B2'], su['B3'], su['D3'] = 1905, 1, 77
    ga[AT['Show goal'][5:].replace('$', '')] = 3
    ga['B4'], ga['B4'].number_format = datetime.time(18, 45), 'h:mm'
    sh['B2'], sh['C2'] = 1905, 10
    le['A8'], le['A2'], le['C5'] = '<HC> *Nord|', 'A|B', 'x'
    nu['B7'] = 3
    done = read(wb)
    got = values(done)
    want = {
        'Kick-off time': '18:45', 'Goal scorer': 'Jean-Luc van|der Berg', 'Goal number': '9', 'Goals today': '2', 'Goal score 1': '2', 'Goal score 2': '1', 'Goal minute': '45+2', 'Goal side': '1', 'Goal assist': 'Jules Ferrand', 'Goal note': '',
        'Card': 'Red', 'Card number': '', 'Card player': 'Henrik Dahl', 'Card side': '2', 'Off number': '7', 'Off player': 'Kofi Adu', 'On player': '', 'Player colour': 'Away Red', 'Player kit': 'Sash', 'Player name': 'Pablo Ibarra',
        'Goals of team 1': '4', 'Goals of team 2': '4', 'Kicks 1': 'X O X X', 'Kicks 2': 'X X O', 'Match numbers': 'Possession|56%|44%\nShots|11|7\nShots on target|5|3\nCorners|6|2\nFouls|8|12\n',
        'Scorers': '1|Jean-Luc van/der Berg|18, 45+2, 82\n2|Victor Nystr\u00f6m|41 pen., 70\n2|Jean-Luc van/der Berg|50 OG\n1||60\n2||81\n',
    }
    for name, value in want.items():
        assert got[name] == value, f'{name}: {got[name]!r}'
    eleven = got['Starting eleven 1'].split('\n')
    assert eleven[5] == '|' and eleven[9] == '9|Jean-Luc van/der Berg' and len(eleven) == 12, eleven
    first = got['Table'].split('\n')
    assert first[0] == 'A/B|14|10|2|2|31|14|32|' and first[1] == '<HC> *Nord/|14|9|3|2|28|12|30|1', first
    assert said(done['Goals'], 'J') == {8: 'Quayside Rovers is not in Teams', 9: 'Choose the team', 10: 'Number 99 is not in Players of team 2', 11: 'Number 99 is not in Players of team 1'}, said(done['Goals'], 'J')
    assert said(done['Cards'], 'G') == {4: 'This player has a yellow already: Second yellow?'}, said(done['Cards'], 'G')
    assert said(done['Substitutions'], 'G') == {3: 'Number 77 is not in Players of team 1'}, said(done['Substitutions'], 'G')
    assert said(done['League'], 'J') == {5: 'Only numbers here'}, said(done['League'], 'J')
    assert said(done['Teams'], 'H') == {3: 'Same colour as team 1: this team is shown in a white shirt'}, said(done['Teams'], 'H')
    places = [done['Players'][f'I{r}'].value for r in range(3, 15)]
    assert places == ['Goalkeeper', 'Defence, 1 of 4', 'Defence, 2 of 4', 'Defence, 3 of 4', 'Defence, 4 of 4', 'Midfield, 1 of 2', 'Midfield, 2 of 2', 'Midfield, 1 of 3', 'Midfield, 2 of 3', 'Midfield, 3 of 3', 'Attack, 1 of 1', 'Substitute'], places
    clean = read(build(True))
    # The example shows the graphics' own samples, so the two cannot drift apart unseen.
    assert not [s for name, col, first in (('Goals', 'J', 2), ('Cards', 'G', 2), ('Substitutions', 'G', 2), ('Teams', 'H', 2), ('Players', 'E', 3), ('Players', 'K', 3), ('League', 'J', 2), ('Shown', 'E', 2)) for s in said(clean[name], col, first).values()]
    none = read(build(False))
    for book in (done, clean, none):
        for ws in book:
            for row in ws.iter_rows():
                for c in row:
                    assert not (isinstance(c.value, str) and c.value.startswith('#')), (ws.title, c.coordinate, c.value)
    kept = {k for k, v in values(none).items() if v}
    assert kept == {'Message', 'Colour 1', 'Colour 2', 'Kit 1', 'Kit 2', 'Formation 1', 'Formation 2', 'Line-up words', 'Break words', 'Goal word', 'Added time words', 'Score title', 'Shoot-out title', 'Player heading', 'Table title', 'Table headings', 'Under commentator 1', 'Under commentator 2'}, kept
    return clean


if __name__ == '__main__':
    check()
    for filled, name in ((True, 'example'), (False, 'empty')):
        with tempfile.TemporaryDirectory() as tmp:
            file = f'home-ground-sheet-{name}.xlsx'
            shutil.copy(worked_out(build(filled), file, tmp), OUT / file)

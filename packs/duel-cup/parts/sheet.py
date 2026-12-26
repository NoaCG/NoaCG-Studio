"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/duel-cup/parts/sheet.py   (needs openpyxl and LibreOffice)
LibreOffice works the formulas out, so a program that reads only saved values finds them.
Only functions that Excel, Google Sheets and LibreOffice share are used.
"""
import pathlib, shutil, subprocess, sys, tempfile
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

OUT = pathlib.Path(__file__).resolve().parent.parent
HEAD = PatternFill('solid', fgColor='2A2274')
INPUT = PatternFill('solid', fgColor='FFF1C2')
AUTO = PatternFill('solid', fgColor='ECECF3')
LINE = Border(*[Side(style='thin', color='C9C9D6')] * 4)
PLAYERS, MAPS = 16, 150
P1, PN = 2, PLAYERS + 1            # Players rows
M1 = 2                             # Matches rows start here
KNOCK = [('Q1', 'Quarter-final'), ('Q2', 'Quarter-final'), ('Q3', 'Quarter-final'), ('Q4', 'Quarter-final'), ('S1', 'Semi-final'), ('S2', 'Semi-final'), ('F', 'Final')]
FEEDS = {'S1': ('Q1', 'Q2'), 'S2': ('Q3', 'Q4'), 'F': ('S1', 'S2')}
PAIRS = [(1, 2), (3, 4), (1, 3), (2, 4), (1, 4), (2, 3)]
CODES = [k for k, _ in KNOCK] + [f'{g}{i}' for g in 'ABCD' for i in range(1, 7)]
MN = M1 + len(CODES) - 1
ROW = {c: M1 + i for i, c in enumerate(CODES)}
G1 = M1 + len(KNOCK)               # the first group match

EXAMPLE = {
    'event': ['Winter Open', 'S2', 'Starting soon', 'Playoffs', 'Group stage', 2, 'Champion', 'Maria Lind', '@marialind', 'Tom Okafor', '@okafor_casts'],
    'players': [('Kessa', 'Terran', '', 'A'), ('Drayk', 'Zerg', '', 'A'), ('Fenn', 'Zerg', '', 'A'), ('Castellane', 'Protoss', '', 'A'),
                ('Orrin', 'Zerg', '', 'B'), ('LuMiNoS', 'Protoss', '', 'B'), ('Marrow', 'Terran', '', 'B'), ('Tazzet', 'Zerg', '', 'B'),
                ('Novik', 'Protoss', '', 'C'), ('IcEbReAkEr', 'Terran', '', 'C'), ('Vireo', 'Protoss', '', 'C'), ('Juniper', 'Zerg', '', 'C')],
    'knock': {'Q1': ('Kessa', 'Fenn'), 'Q2': ('LuMiNoS', 'Drayk'), 'Q3': ('Orrin', 'IcEbReAkEr'), 'Q4': ('Novik', 'Marrow')},
    # Group results as the winner's and loser's place in the group and the loser's games.
    'groups': {'A': [(1, 2, 1), (3, 4, 0), (1, 3, 0), (2, 4, 0), (1, 4, 0), (2, 3, 1)], 'B': [(1, 2, 0), (3, 4, 0), (1, 3, 0), (2, 4, 0), (1, 4, 0), (2, 3, 0)], 'C': [(1, 2, 1), (3, 4, 1), (1, 3, 0), (2, 4, 0), (1, 4, 0), (2, 3, 1)]},
    'series': {'Q1': '1121', 'Q2': '12212', 'Q3': '111', 'Q4': '21121', 'S1': '1121', 'S2': '112'},
}
NAMES = ['Tidewater Reach', 'Cinder Shelf', 'Pale Orchard', 'Glass Meridian', 'Low Tide Station', 'Old Harrow', 'Kestrel Point']

FAR = 999                          # a row below every table: empty


def same(a, b):
    """The two hold the same name. As text, so a name of digits is the same typed or worked out."""
    return f'({a}&""={b}&"")'


def player(ref, col):
    """A column of Players for the player named in `ref`, or an empty text. MATCH and COUNTIFS read
    * ? < > = in a name as signs (a clan tag such as <MVP>), so names are only ever compared."""
    names = f'Players!$A${P1}:$A${PN}'
    row = f'{FAR}-SUMPRODUCT(MAX({same(names, ref)}*({FAR}-ROW({names}))))'
    return f'IF({ref}&""="","",IFERROR(INDEX(Players!${col}$1:${col}${FAR},{row})&"",""))'


def cell(ref):
    """A name inside a list for a graphic, where | parts the columns."""
    return f'SUBSTITUTE({ref},"|","/")'


def games():
    rows = []
    by = {}
    for name, _, _, g in EXAMPLE['players']:
        by.setdefault(g, []).append(name)
    for g, results in EXAMPLE['groups'].items():
        for (a, b), (w, l, lost) in zip(PAIRS, results):
            code = f'{g}{PAIRS.index((a, b)) + 1}'
            winner, loser = by[g][w - 1], by[g][l - 1]
            order = [winner, loser, winner] if lost else [winner, winner]
            rows += [(code, NAMES[(i + len(rows)) % 7], n) for i, n in enumerate(order)]
    pairs = dict(EXAMPLE['knock'], S1=('Kessa', 'Drayk'), S2=('Orrin', 'Novik'))
    for code, played in EXAMPLE['series'].items():
        rows += [(code, NAMES[i], pairs[code][int(w) - 1]) for i, w in enumerate(played)]
    rows += [('S2', NAMES[3], None), ('S2', NAMES[4], None)]
    return rows


def table(ws, heads, widths):
    for c, (h, w) in enumerate(zip(heads, widths), 1):
        cell = ws.cell(1, c, h)
        cell.font = Font(bold=True, color='FFFFFF')
        cell.fill = HEAD
        cell.alignment = Alignment(wrap_text=True, vertical='center')
        ws.column_dimensions[cell.column_letter].width = w
    ws.row_dimensions[1].height = 34
    ws.freeze_panes = 'A2'


def put(ws, ref, value, fill):
    c = ws[ref]
    c.value = value
    c.fill = fill
    c.border = LINE
    if fill is AUTO:
        c.font = Font(color='6A6A80')


def menu(ws, ref, source, strict=True, why=''):
    v = DataValidation(type='list', formula1=source, allow_blank=True)
    v.showErrorMessage = strict
    v.error, v.errorTitle = why or 'Pick one from the menu.', 'Not in the list'
    ws.add_data_validation(v)
    v.add(ref)


def build(filled):
    wb = Workbook()
    start = wb.active
    start.title = 'Start here'
    start.column_dimensions['A'].width = 112
    text = [
        ('Cup sheet', 1), ('Type only in the yellow cells. Grey cells work themselves out.', 0), ('', 0),
        ('Before the event', 1),
        ('1. Event: type the name of the event and the casters.', 0),
        ('2. Players: one row per player, with name and race. Group (A, B, C or D) only if you play groups, at most four players in each.', 0),
        ('3. Matches: for the knockout, choose the players of the first round only. Eight players start at Q1 to Q4, four at S1 and S2, two at F. Winners move on by themselves. Group matches are made for you.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('1. Google Sheets: upload this file to Google Drive, open it as a Google Sheet, share it as "Anyone with the link", open the NoaCG tab and copy the address. In NoaCG select the first graphic, press "Connect data" and paste the address.', 0),
        ('Excel: save and close this file. In NoaCG select the first graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Open the file in Excel again, turn AutoSave off and press Ctrl+S after each change.', 0),
        ('2. In the Data tab press "Fill more graphics". It connects the other five to the same sheet.', 0),
        ('', 0), ('During the event', 1),
        ('1. Event: choose the match that is on (Match on now). The match screen, the map list and the opening screen follow it.', 0),
        ('2. Maps: one row per game, with match, map and winner. Leave the winner empty until the game ends. You can list the maps in advance. The score is counted for you.', 0),
        ('3. Matches: put "yes" under Finished when the match is over. The winner then moves on.', 0),
        ('', 0), ('Clear everything', 1),
        ('For the next event, empty this same file, so the graphics stay connected. Players: select A2 to E17 and press Delete. Matches: C2 to E32. Maps: A2 to C151. Event: type over what changes.', 0),
        ('', 0), ('Good to know', 1),
        ('Groups are ordered by matches won, then map difference, then maps won. If two players are still level, number them 1 and 2 under Tie order in Players.', 0),
        ('The knockout is single elimination, for up to 8 players.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for i, (line, big) in enumerate(text, 1):
        c = start.cell(i, 1, line)
        c.alignment = Alignment(wrap_text=True, vertical='top')
        c.font = Font(bold=bool(big), size=14 if big else 11, color='2A2274' if big else '222222')

    ev = wb.create_sheet('Event')
    table(ev, ['What', 'Yours', 'Where it shows'], [34, 34, 70])
    rows = [('Event name', 'Every full-screen graphic'), ('Match on now', 'The match screen, map list, opening screen and the lit match in the bracket'), ('Message', 'Opening screen, such as Starting soon or Back at 20:15'), ('Bracket title', 'Top of the bracket'), ('Groups title', 'Top of the groups'),
            ('How many go through from each group', 'These places are coloured in the group tables'), ('Champion heading', 'Above the winner of the final'), ('Caster 1', 'Caster names'), ('Under caster 1', 'Small line, such as a social name'), ('Caster 2', 'Leave empty for one caster'), ('Under caster 2', 'Small line')]
    empty = [None, None, 'Starting soon', 'Playoffs', 'Group stage', 2, 'Champion', None, None, None, None]
    for i, (what, where) in enumerate(rows):
        r = i + 2
        ev.cell(r, 1, what).font = Font(bold=True)
        put(ev, f'B{r}', (EXAMPLE['event'] if filled else empty)[i], INPUT)
        ev[f'B{r}'].alignment = Alignment(horizontal='left')
        ev.cell(r, 3, where).font = Font(color='6A6A80')
    menu(ev, 'B3', f"Matches!$A${M1}:$A${MN}", why='Pick a match code, such as S1.')

    pl = wb.create_sheet('Players')
    table(pl, ['Player', 'Race', 'Team (optional)', 'Group (optional)', 'Tie order (only to split a tie)', 'Place in group', 'Matches won', 'Matches lost', 'Maps won', 'Maps lost', 'Spot', 'Sort', 'For the graphic'], [24, 13, 22, 12, 16, 11, 11, 11, 11, 11, 8, 12, 46])
    for i in range(PLAYERS):
        r = P1 + i
        row = EXAMPLE['players'][i] if filled and i < len(EXAMPLE['players']) else (None,) * 4
        for col, v in zip('ABCD', row):
            put(pl, f'{col}{r}', v or None, INPUT)
        put(pl, f'E{r}', None, INPUT)
        rng = lambda col: f'Matches!${col}${G1}:${col}${MN}'
        me = f'A{r}'
        won = lambda a, b: f'SUMPRODUCT(({rng("K")}=D{r})*({same(rng("F"), me)}*{rng(b)}+{same(rng("G"), me)}*{rng(a)}))'
        put(pl, f'F{r}', f'=IF(L{r}="","",1+COUNTIFS($D${P1}:$D${PN},D{r},$L${P1}:$L${PN},">"&L{r}))', AUTO)
        put(pl, f'G{r}', f'=IF(OR(A{r}="",D{r}=""),"",SUMPRODUCT({same(rng("J"), me)}*1))', AUTO)
        put(pl, f'H{r}', f'=IF(OR(A{r}="",D{r}=""),"",SUMPRODUCT(({same(rng("F"), me)}+{same(rng("G"), me)})*({rng("J")}<>""))-G{r})', AUTO)
        put(pl, f'I{r}', f'=IF(OR(A{r}="",D{r}=""),"",{won("I", "H")})', AUTO)
        put(pl, f'J{r}', f'=IF(OR(A{r}="",D{r}=""),"",{won("H", "I")})', AUTO)
        put(pl, f'K{r}', f'=IF(OR(A{r}="",D{r}=""),"",D{r}&"-"&COUNTIF($D${P1}:D{r},D{r}))', AUTO)
        put(pl, f'L{r}', f'=IF(OR(A{r}="",D{r}=""),"",G{r}*100000000+(I{r}-J{r})*1000000+I{r}*10000-N(E{r})*100-ROW())', AUTO)
        put(pl, f'M{r}', f'=IF(F{r}="","",D{r}&"|"&F{r}&"|"&{cell(me)}&"|"&B{r}&"|"&G{r}&"|"&H{r}&"|"&I{r}&"|"&J{r}&"|"&IF(AND(F{r}<=N(Event!$B$7),G{r}+H{r}>0),"through",""))', AUTO)
    menu(pl, f'B{P1}:B{PN}', '"Terran,Zerg,Protoss,Random"')
    menu(pl, f'D{P1}:D{PN}', '"A,B,C,D"', why='Use A, B, C or D.')

    ma = wb.create_sheet('Matches')
    table(ma, ['Match', 'Round', 'Player 1 (first knockout round only)', 'Player 2 (first knockout round only)', 'Finished', 'Player 1', 'Player 2', 'Score 1', 'Score 2', 'Winner', 'Group', 'For the graphic'], [9, 18, 22, 22, 11, 20, 20, 9, 9, 20, 8, 60])
    for code in CODES:
        r = ROW[code]
        knock = code in dict(KNOCK)
        ma[f'A{r}'] = code
        ma[f'A{r}'].font = Font(bold=True)
        put(ma, f'B{r}', dict(KNOCK)[code] if knock else f'Group {code[0]}', INPUT)
        hand = EXAMPLE['knock'].get(code, (None, None)) if filled else (None, None)
        for col, v in zip('CD', hand):
            put(ma, f'{col}{r}', v, INPUT if knock else AUTO)
        put(ma, f'E{r}', 'yes' if filled and code not in ('S2', 'F') and code[0] != 'D' else None, INPUT)
        if code in FEEDS:
            auto = [f'J{ROW[x]}' for x in FEEDS[code]]
        elif knock:
            auto = ['""', '""']
        else:
            spots = PAIRS[int(code[1]) - 1]
            auto = [f'IFERROR(INDEX(Players!$A${P1}:$A${PN},MATCH("{code[0]}-{s}",Players!$K${P1}:$K${PN},0))&"","")' for s in spots]
        put(ma, f'F{r}', f'=IF(C{r}<>"",C{r},{auto[0]})', AUTO)
        put(ma, f'G{r}', f'=IF(D{r}<>"",D{r},{auto[1]})', AUTO)
        for col, who in (('H', 'F'), ('I', 'G')):
            put(ma, f'{col}{r}', f'=IF({who}{r}="",0,SUMPRODUCT((Maps!$A$2:$A${MAPS + 1}=A{r})*{same(f"Maps!$C$2:$C${MAPS + 1}", f"{who}{r}")}))', AUTO)
        put(ma, f'J{r}', f'=IF(OR(E{r}="",H{r}=I{r}),"",IF(H{r}>I{r},F{r},G{r}))', AUTO)
        put(ma, f'K{r}', '' if knock else code[0], AUTO)
        if knock:
            score = lambda col: f'IF(H{r}+I{r}=0,"",{col}{r})'
            put(ma, f'L{r}', f'=A{r}&"|"&B{r}&"|"&{cell(f"F{r}")}&"|"&{player(f"F{r}", "B")}&"|"&{score("H")}&"|"&{cell(f"G{r}")}&"|"&{player(f"G{r}", "B")}&"|"&{score("I")}&"|"&IF(J{r}="","",IF(H{r}>I{r},1,2))&"|"&IF(AND(A{r}=Event!$B$3,J{r}=""),"now","")', AUTO)
    menu(ma, f'C{M1}:D{G1 - 1}', f'Players!$A${P1}:$A${PN}', why='Pick a name from the Players tab.')
    menu(ma, f'E{M1}:E{MN}', '"yes"')

    mp = wb.create_sheet('Maps')
    table(mp, ['Match', 'Map (optional)', 'Winner', 'Check', 'On air'], [10, 30, 24, 40, 9])
    played = games() if filled else []
    for i in range(MAPS):
        r = i + 2
        row = played[i] if i < len(played) else (None,) * 3
        for col, v in zip('ABC', row):
            put(mp, f'{col}{r}', v, INPUT)
        at = lambda col: f'INDEX(Matches!${col}${M1}:${col}${MN},MATCH(A{r},Matches!$A${M1}:$A${MN},0))'
        put(mp, f'D{r}', f'=IF(C{r}="","",IF(A{r}="","Choose the match",IFERROR(IF(OR({same(f"C{r}", at("F"))},{same(f"C{r}", at("G"))}),"",C{r}&" is not in this match"),"No such match")))', AUTO)
        mp[f'D{r}'].font = Font(color='C00000', bold=True)
        put(mp, f'E{r}', f'=IF(OR(A{r}="",A{r}<>Event!$B$3),"",COUNTIF($A$2:A{r},A{r}))', AUTO)
    menu(mp, f'A2:A{MAPS + 1}', f'Matches!$A${M1}:$A${MN}', why='Pick a match code, such as S1.')
    menu(mp, f'C2:C{MAPS + 1}', f'Players!$A${P1}:$A${PN}', why='Pick a name from the Players tab.')

    no = wb.create_sheet('NoaCG')
    table(no, ['Name', 'Value'], [26, 90])
    on = lambda col: f'=IFERROR(INDEX(Matches!${col}${M1}:${col}${MN},MATCH(Event!$B$3,Matches!$A${M1}:$A${MN},0))&"","")'
    ev_ = lambda n: f'=Event!B{n}&""'
    nl = '&CHAR(10)&'
    # The k-th game of the match on now. A winner who is in neither place counts for nobody, as in the
    # score: Maps says beside it what is wrong.
    game = lambda k, col: f'INDEX(Maps!${col}$2:${col}${MAPS + 1},MATCH({k},Maps!$E$2:$E${MAPS + 1},0))'
    line = lambda k: (f'IFERROR(IF({game(k, "B")}="","Game {k}",{cell(game(k, "B"))})'
                      f'&"|"&IF({game(k, "C")}="","",IF({same(game(k, "C"), "$B$4")},1,IF({same(game(k, "C"), "$B$7")},2,"")))&CHAR(10),"")')
    f = ROW['F']
    champ = f'Matches!$J${f}'
    values = [
        ('Event', ev_(2)), ('Round', on('B')), ('Player 1', on('F')), ('Race 1', '=' + player('B4', 'B')), ('Team 1', '=' + player('B4', 'C')), ('Player 2', on('G')), ('Race 2', '=' + player('B7', 'B')), ('Team 2', '=' + player('B7', 'C')),
        ('Maps: map | winner 1/2', '=' + '&'.join(line(k) for k in range(1, 10))), ('Message', ev_(4)), ('Bracket title', ev_(5)), ('Bracket: match | round | player 1 | race 1 | score 1 | player 2 | race 2 | score 2 | winner 1/2 | on now', '=' + nl.join(f'Matches!L{ROW[c]}' for c, _ in KNOCK)),
        ('Groups title', ev_(6)), ('Groups: group | place | player | race | matches won | matches lost | maps won | maps lost | through', '=' + '&'.join(f'IF(Players!M{r}="","",Players!M{r}&CHAR(10))' for r in range(P1, PN + 1))),
        ('Caster 1', ev_(9)), ('Under caster 1', ev_(10)), ('Caster 2', ev_(11)), ('Under caster 2', ev_(12)),
        ('Champion heading', ev_(8)), ('Champion', f'={champ}&""'), ('Champion race', '=' + player(champ, 'B')), ('Champion team', '=' + player(champ, 'C')),
        ('Champion result', f'=IF({champ}="","",MAX(Matches!$H${f},Matches!$I${f})&"\u2013"&MIN(Matches!$H${f},Matches!$I${f})&" against "&IF({champ}=Matches!$F${f},Matches!$G${f},Matches!$F${f}))'),
    ]
    for i, (name, value) in enumerate(values):
        no.cell(i + 2, 1, name).font = Font(bold=True)
        put(no, f'B{i + 2}', value, AUTO)
        no[f'B{i + 2}'].alignment = Alignment(wrap_text=False, vertical='top')
    tabs = {'Start here': '2A2274', 'Event': 'F5B81C', 'Players': 'F5B81C', 'Matches': 'F5B81C', 'Maps': 'F5B81C', 'NoaCG': '8A8AA0'}
    for name, colour in tabs.items():
        wb[name].sheet_properties.tabColor = colour
    return wb


def worked_out(wb, name, folder):
    """The workbook saved with its formulas worked out by LibreOffice."""
    raw, done = pathlib.Path(folder) / name, pathlib.Path(folder) / 'done'
    wb.save(raw)
    subprocess.run(['soffice', f'-env:UserInstallation=file://{folder}/profile', '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', str(done), str(raw)], check=True, capture_output=True)
    return done / name


def check():
    """Real players' names: a clan tag, signs a formula reads, digits alone, and a winner nobody has."""
    wb = build(False)
    players, matches, maps = wb['Players'], wb['Matches'], wb['Maps']
    for r, (name, race, group) in enumerate([('Mika', 'Terran', 'A'), ('<MVP>Rook', 'Zerg', 'A'), (1337, 'Protoss', 'A'), ('Ro*k|?~', 'Random', 'A')], P1):
        players[f'A{r}'], players[f'B{r}'], players[f'D{r}'] = name, race, group
    matches['C2'], matches['D2'], matches['C3'], matches['D3'] = '<MVP>Rook', 'Mika', 1337, 'Ro*k|?~'
    played = [('Q1', 'Mika'), ('Q1', 'Mike'), ('Q1', '<MVP>Rook'), ('Q1', '<MVP>Rook'), ('Q2', 1337), ('A1', 'Mika'), ('A2', 1337), ('A2', 'Ro*k|?~'), ('A2', '1337')]
    for r, (code, winner) in enumerate(played, 2):
        maps[f'A{r}'], maps[f'C{r}'] = code, winner
    for code in ('Q1', 'Q2', 'A1', 'A2'):
        matches[f'E{ROW[code]}'] = 'yes'
    wb['Event']['B3'] = 'Q1'
    with tempfile.TemporaryDirectory() as tmp:
        read = load_workbook(worked_out(wb, 'check.xlsx', tmp), data_only=True)
    got = {row[0].value.split(':')[0]: (row[1].value or '').split('\n') for row in read['NoaCG'].iter_rows(min_row=2)}
    want = {
        'Race 1': ['Zerg'], 'Race 2': ['Terran'],
        'Maps': ['Game 1|2', 'Game 2|', 'Game 3|1', 'Game 4|1', ''],
        'Bracket': ['Q1|Quarter-final|<MVP>Rook|Zerg|2|Mika|Terran|1|1|', 'Q2|Quarter-final|1337|Protoss|1|Ro*k/?~|Random|0|1|'],
        'Groups': ['A|2|Mika|Terran|1|0|1|0|through', 'A|4|<MVP>Rook|Zerg|0|1|0|1|', 'A|1|1337|Protoss|1|0|2|1|through', 'A|3|Ro*k/?~|Random|0|1|1|2|', ''],
    }
    for name, lines in want.items():
        assert got[name][:len(lines)] == lines, f'{name}: {got[name]}'
    assert [c.value for c in read['Maps']['D'][1:] if c.value] == ['Mike is not in this match']


def save(wb, name):
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(worked_out(wb, name, tmp), OUT / name)


check()
save(build(True), 'cup-sheet-example.xlsx')
save(build(False), 'cup-sheet-empty.xlsx')

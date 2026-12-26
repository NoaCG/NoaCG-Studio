"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/squad-cup/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)
LibreOffice works the formulas out, so a program that reads only saved values finds them.
Only functions that Excel, Google Sheets and LibreOffice share are used.
"""
import pathlib, shutil, subprocess, sys, tempfile
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent
HEAD = PatternFill('solid', fgColor='17231F')
INPUT = PatternFill('solid', fgColor='FFF1C2')
AUTO = PatternFill('solid', fgColor='E6EDE9')
LINE = Border(*[Side(style='thin', color='BFCCC4')] * 4)
COLOURS = ['Orange', 'Blue', 'Yellow', 'Green', 'Red', 'Violet', 'Teal', 'Pink']
POOL = ['Ancient', 'Anubis', 'Cache', 'Dust II', 'Inferno', 'Mirage', 'Nuke', 'Overpass', 'Train', 'Vertigo']
TEAMS, MAPS = 8, 80
TN, PN = TEAMS + 1, MAPS + 1       # the last rows of Teams and Maps
ROUNDS = [('Q1', 'Quarter-final'), ('Q2', 'Quarter-final'), ('Q3', 'Quarter-final'), ('Q4', 'Quarter-final'), ('S1', 'Semi-final'), ('S2', 'Semi-final'), ('F', 'Final')]
FEEDS = {'S1': ('Q1', 'Q2'), 'S2': ('Q3', 'Q4'), 'F': ('S1', 'S2')}
ROW = {c: i + 2 for i, (c, _) in enumerate(ROUNDS)}
MN = len(ROUNDS) + 1
FAR = 999                          # a row below every table: empty

EXAMPLE = {
    'event': {'Event name': 'Harbour Open', 'Match on now': 'S1', 'Schedule title': 'Saturday', 'Caster 1': 'Ida Falk', 'Under caster 1': '@idafalk', 'Caster 2': 'Joel Marsh', 'Under caster 2': '@marsh_live',
              'Player of the match': 'Origami', 'Kills': 47, 'Deaths': 31, 'Damage per round': 96},
    'teams': [('Night Shift', 'mosk', 'Halden', 'tvilling', 'JUNO', 'kettle'), ('Paper Tigers', 'Origami', 'b1rch', 'Santeri', 'lowkey', 'Vance'), ('Lowlight', 'Dusker', 'ember', 'Nilo', 'pax', 'Quill'),
              ('Corner Shop', 'Biscuit', 'tilly', 'Marlow', 'receipt', 'Otto'), ('Hill Street', 'Ravn', 'Sunny', 'kolme', 'Teo', 'Brix'), ('Rotterdam Five', 'Joost', 'haven', 'Wim', 'Lotte', 'kade'),
              ('Eco Round', 'pistol', 'Sava', 'Sorrel', 'dime', 'Fenna'), ('Lunch Break', 'Soup', 'Jonne', 'crust', 'Ada', 'Miso')],
    'times': ['12:00', '13:30', '15:00', '16:30', '18:00', '19:30', '21:00'],
    'first': {'Q1': ('Night Shift', 'Lowlight'), 'Q2': ('Corner Shop', 'Paper Tigers'), 'Q3': ('Rotterdam Five', 'Eco Round'), 'Q4': ('Lunch Break', 'Hill Street')},
    'maps': [('Q1', 'Nuke', 'pick', 'Night Shift', 13, 7), ('Q1', 'Cache', 'pick', 'Lowlight', 16, 14),
             ('Q2', 'Ancient', 'pick', 'Corner Shop', 13, 10), ('Q2', 'Inferno', 'pick', 'Paper Tigers', 4, 13), ('Q2', 'Mirage', 'decider', None, 11, 13),
             ('Q3', 'Dust II', 'pick', 'Rotterdam Five', 9, 13), ('Q3', 'Anubis', 'pick', 'Eco Round', 13, 11), ('Q3', 'Nuke', 'decider', None, 19, 17),
             ('Q4', 'Cache', 'pick', 'Lunch Break', 8, 13), ('Q4', 'Mirage', 'pick', 'Hill Street', 5, 13),
             ('S1', 'Nuke', 'ban', 'Night Shift', None, None), ('S1', 'Cache', 'ban', 'Paper Tigers', None, None), ('S1', 'Mirage', 'pick', 'Night Shift', 13, 9), ('S1', 'Inferno', 'pick', 'Paper Tigers', 11, 13),
             ('S1', 'Anubis', 'ban', 'Night Shift', None, None), ('S1', 'Dust II', 'ban', 'Paper Tigers', None, None), ('S1', 'Ancient', 'decider', None, None, None)],
}
# Event: what, what stands in the empty sheet, where it shows.
EVENT = [('Event name', None, 'Opening, Match and Champion'), ('Match on now', None, 'Opening, Line-ups and Match follow it; it is lit in Schedule and Bracket'), ('Message', 'Starting soon', 'Opening, such as Starting soon or Back at 20:15'),
         ('Schedule title', 'Schedule', 'Top of the schedule'), ('Bracket title', 'Playoffs', 'Top of the bracket'), ('Champion heading', 'Champions', 'Above the winner of the final'),
         ('Caster 1', None, 'Caster names'), ('Under caster 1', None, 'Small line, such as a social name'), ('Caster 2', None, 'Leave empty for one caster'), ('Under caster 2', None, 'Small line'),
         ('Player heading', 'Player of the match', 'Above the player'), ('Player of the match', None, None), ('Kills', None, 'From the scoreboard after the match'), ('Deaths', None, 'From the scoreboard'), ('Damage per round', None, 'ADR on the scoreboard. Leave any of the three empty to hide it')]
AT = {what: f'Event!$B${i}' for i, (what, _, _) in enumerate(EVENT, 2)}


# MATCH and COUNTIFS read * ? < > = in a name as signs (a clan tag such as <MVP>), so names are only
# ever compared as text. A name of digits is then the same typed or worked out.
def same(a, b):
    return f'({a}&""={b}&"")'


def team(ref, col):
    """A column of Teams for the team named in `ref`, or an empty text."""
    names = f'Teams!$A$2:$A${TN}'
    return f'IF({ref}&""="","",IFERROR(INDEX(Teams!${col}$1:${col}${FAR},{FAR}-SUMPRODUCT(MAX({same(names, ref)}*({FAR}-ROW({names})))))&"",""))'


def known(ref):
    return f'(SUMPRODUCT({same(f"Teams!$A$2:$A${TN}", ref)}*1)>0)'


def cell(ref):
    """A name inside a list for a graphic, where | parts the columns."""
    return f'SUBSTITUTE({ref},"|","/")'


def table(ws, heads, widths):
    for c, (h, w) in enumerate(zip(heads, widths), 1):
        at = ws.cell(1, c, h)
        at.font = Font(bold=True, color='FFFFFF')
        at.fill = HEAD
        at.alignment = Alignment(wrap_text=True, vertical='center')
        ws.column_dimensions[at.column_letter].width = w
    ws.row_dimensions[1].height = 34
    ws.freeze_panes = 'A2'


def put(ws, ref, value, fill, warn=False):
    c = ws[ref]
    c.value = value
    c.fill = fill
    c.border = LINE
    if fill is AUTO:
        c.font = Font(bold=True, color='C00000') if warn else Font(color='5C6E65')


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
        ('This sheet fills the Squad Cup graphics in NoaCG', 1), ('Type only in the yellow cells. The rest is worked out for you.', 0),
        ('', 0), ('Before the event', 1),
        ('1. Teams: names and players. Choose a colour, or leave it empty and each team gets its own.', 0),
        ('2. Matches: start times, and the teams of the first round. Eight teams start at Q1 to Q4, four at S1 and S2, two at F.', 0),
        ('3. Event: the name, the titles and the casters.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('1. Google Sheets: upload this file to Google Drive, open it as a Google Sheet, share it as "Anyone with the link", open the NoaCG tab and copy the address. In NoaCG select the first graphic, press "Connect data" and paste the address.', 0),
        ('Excel: save and close this file. In NoaCG select the first graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Open the file in Excel again, turn AutoSave off and press Ctrl+S after each change.', 0),
        ('2. In the Data tab press "Fill more graphics". It connects the other seven to the same sheet.', 0),
        ('', 0), ('During the event', 1),
        ('1. Event: choose the match that is on (Match on now).', 0),
        ('2. Maps: one row for each ban and each map, in order. Type the rounds of both teams when a map ends. The winner and the score in maps follow.', 0),
        ('3. Matches: put "yes" under Finished when the match is over. The winner then moves on.', 0),
        ('4. Event: type the player of the match and the numbers from the scoreboard.', 0),
        ('', 0), ('Clear everything', 1),
        (f'For the next event, empty this same file, so the graphics stay connected. Select these and press Delete. Teams: A2 to G{TN}. Matches: B2 to B{MN}, then D2 to F{MN}. Maps: A2 to D{PN}, then F2 to G{PN}, then I2 to I{PN}. Event: type over what changes.', 0),
        ('', 0), ('Good to know', 1),
        ('A map is won with 13 rounds and a lead of two, or in overtime with 16, 19, 22 and so on. If you play by other rules, or a team gives up, choose Team 1 or Team 2 as the winner in Maps.', 0),
        ('Red text in a Check column says what to correct.', 0),
        ('The knockout is single elimination, for up to 8 teams.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for i, (line, big) in enumerate(text, 1):
        c = start.cell(i, 1, line)
        c.alignment = Alignment(wrap_text=True, vertical='top')
        c.font = Font(bold=bool(big), size=14 if big else 11, color='17231F' if big else '222222')

    ev = wb.create_sheet('Event')
    table(ev, ['What', 'Yours', 'Where it shows'], [34, 34, 70])
    who = AT['Player of the match']
    players = f'Teams!$C$2:$G${TN}'
    for r, (what, usual, where) in enumerate(EVENT, 2):
        ev.cell(r, 1, what).font = Font(bold=True)
        put(ev, f'B{r}', EXAMPLE['event'].get(what, usual) if filled else usual, INPUT)
        ev[f'B{r}'].alignment = Alignment(horizontal='left')
        ev.cell(r, 3, where).font = Font(color='5C6E65')
        if what == 'Player of the match':
            ev[f'C{r}'] = f'=IF({who}="","The name as in Teams. The team and its colour follow.",IF(SUMPRODUCT({same(players, who)}*1)=0,{who}&" is not in Teams",IF(SUMPRODUCT({same(players, who)}*1)>1,"Two players have this name. The first team is shown.","The team and its colour follow.")))'
    menu(ev, 'B3', f'Matches!$A$2:$A${MN}', why='Pick a match code, such as S1.')

    te = wb.create_sheet('Teams')
    table(te, ['Team', 'Colour (optional)', 'Player 1', 'Player 2', 'Player 3', 'Player 4', 'Player 5', 'Colour used', 'Check', 'For the graphic'], [28, 13, 18, 18, 18, 18, 18, 12, 30, 40])
    for i in range(TEAMS):
        r = i + 2
        row = EXAMPLE['teams'][i] if filled else (None,) * 6
        for col, v in zip('ABCDEFG', (row[0], None) + row[1:]):
            put(te, f'{col}{r}', v, INPUT)
        put(te, f'H{r}', f'=IF(A{r}="","",IF(B{r}="","{COLOURS[i]}",B{r}))', AUTO)
        put(te, f'I{r}', f'=IF(A{r}="","",IF(SUMPRODUCT({same(f"$A$2:$A${TN}", f"A{r}")}*1)>1,"This name is here twice",""))', AUTO, True)
        put(te, f'J{r}', '=' + '&'.join(f'IF({c}{r}="","",{cell(f"{c}{r}")}&CHAR(10))' for c in 'CDEFG'), AUTO)
    menu(te, f'B2:B{TN}', '"' + ','.join(COLOURS) + '"')

    ma = wb.create_sheet('Matches')
    table(ma, ['Match', 'Start time', 'Round', 'Team 1 (first round only)', 'Team 2 (first round only)', 'Finished', 'Team 1', 'Team 2', 'Maps 1', 'Maps 2', 'Winner', 'Check', 'Start', 'For the schedule', 'For the bracket'], [9, 11, 18, 24, 24, 11, 22, 22, 9, 9, 22, 36, 9, 50, 50])
    for i, (code, name) in enumerate(ROUNDS):
        r = ROW[code]
        ma[f'A{r}'] = code
        ma[f'A{r}'].font = Font(bold=True)
        put(ma, f'B{r}', EXAMPLE['times'][i] if filled else None, INPUT)
        ma[f'B{r}'].number_format = '@'
        put(ma, f'C{r}', name, INPUT)
        for col, v in zip('DE', EXAMPLE['first'].get(code, (None, None)) if filled else (None, None)):
            put(ma, f'{col}{r}', v, INPUT)
        put(ma, f'F{r}', 'yes' if filled and code[0] == 'Q' else None, INPUT)
        auto = [f'K{ROW[x]}' for x in FEEDS[code]] if code in FEEDS else ['""', '""']
        put(ma, f'G{r}', f'=IF(D{r}<>"",D{r},{auto[0]})', AUTO)
        put(ma, f'H{r}', f'=IF(E{r}<>"",E{r},{auto[1]})', AUTO)
        for col, n in (('I', 1), ('J', 2)):
            put(ma, f'{col}{r}', f'=SUMPRODUCT((Maps!$A$2:$A${PN}=A{r})*(Maps!$K$2:$K${PN}={n}))', AUTO)
        put(ma, f'K{r}', f'=IF(OR(F{r}="",I{r}=J{r}),"",IF(I{r}>J{r},G{r},H{r}))', AUTO)
        put(ma, f'L{r}', f'=IF(AND(D{r}<>"",NOT({known(f"D{r}")})),D{r}&" is not in Teams",IF(AND(E{r}<>"",NOT({known(f"E{r}")})),E{r}&" is not in Teams",IF(AND(G{r}<>"",{same(f"G{r}", f"H{r}")}),"The same team twice",IF(AND(F{r}<>"",I{r}=J{r}),"Finished, but no winner in Maps",""))))', AUTO, True)
        # A time typed as text stays as it is; one the program took for a clock time is a part of a day.
        mins = f'ROUND(MOD(B{r},1)*1440,0)'
        put(ma, f'M{r}', f'=IF(ISNUMBER(B{r}),TEXT(INT({mins}/60),"00")&":"&TEXT(MOD({mins},60),"00"),B{r}&"")', AUTO)
        score = lambda col: f'IF(I{r}+J{r}=0,"",{col}{r})'
        one = f'{cell(f"G{r}")}&"|"&{team(f"G{r}", "H")}&"|"&{score("I")}'
        two = f'{cell(f"H{r}")}&"|"&{team(f"H{r}", "H")}&"|"&{score("J")}'
        won = f'IF(K{r}="","",IF(I{r}>J{r},1,2))'
        now = f'IF(AND(A{r}={AT["Match on now"]},K{r}=""),"now","")'
        put(ma, f'N{r}', f'=IF(AND(M{r}="",G{r}="",H{r}=""),"",{cell(f"M{r}")}&"|"&{cell(f"C{r}")}&"|"&{one}&"|"&{two}&"|"&{won}&"|"&{now}&CHAR(10))', AUTO)
        put(ma, f'O{r}', f'=A{r}&"|"&{cell(f"C{r}")}&"|"&{one}&"|"&{two}&"|"&{won}&"|"&{now}', AUTO)
    menu(ma, f'D2:E{MN}', f'Teams!$A$2:$A${TN}', why='Pick a team from the Teams tab.')
    menu(ma, f'F2:F{MN}', '"yes"')

    mp = wb.create_sheet('Maps')
    table(mp, ['Match', 'Map', 'Pick, ban or decider', 'Chosen by', 'Team 1', 'Rounds 1', 'Rounds 2', 'Team 2', 'Winner (only if the rounds do not tell)', 'Check', 'Won by', 'Shown'], [9, 16, 12, 22, 20, 9, 9, 20, 22, 40, 8, 8])
    played = EXAMPLE['maps'] if filled else []
    for i in range(MAPS):
        r = i + 2
        row = played[i] if i < len(played) else (None,) * 6
        for col, v in zip('ABCDFGI', row + (None,)):
            put(mp, f'{col}{r}', v, INPUT)
        at = lambda col: f'IF(A{r}="","",IFERROR(INDEX(Matches!${col}$2:${col}${MN},MATCH(A{r},Matches!$A$2:$A${MN},0))&"",""))'
        put(mp, f'E{r}', '=' + at('G'), AUTO)
        put(mp, f'H{r}', '=' + at('H'), AUTO)
        here = lambda ref: f'OR({same(ref, f"E{r}")},{same(ref, f"H{r}")})'
        both, hi, lo = f'AND(ISNUMBER(F{r}),ISNUMBER(G{r}))', f'MAX(F{r},G{r})', f'MIN(F{r},G{r})'
        won = f'OR(AND({hi}=13,{lo}<=11),AND({hi}>13,MOD({hi}-13,3)=0,{hi}-{lo}>=2,{hi}-{lo}<=4))'
        # Never by a team's name: the names of a later round come from this column, so that would be a circle.
        put(mp, f'K{r}', f'=IF(OR(A{r}="",C{r}="ban"),"",IF(I{r}<>"",IF(I{r}="Team 1",1,IF(I{r}="Team 2",2,"")),IF(NOT({both}),"",IF({won},IF(F{r}>G{r},1,2),""))))', AUTO)
        put(mp, f'L{r}', f'=IF(OR(A{r}="",A{r}<>{AT["Match on now"]}),"",COUNTIF($A$2:A{r},A{r}))', AUTO)
        done = f'IFERROR(INDEX(Matches!$F$2:$F${MN},MATCH(A{r},Matches!$A$2:$A${MN},0))<>"",FALSE)'
        put(mp, f'J{r}', f'=IF(A{r}="",IF(B{r}&C{r}&D{r}&F{r}&G{r}&I{r}="","","Choose the match"),IF(ISNA(MATCH(A{r},Matches!$A$2:$A${MN},0)),"No such match",IF(AND(D{r}<>"",NOT({here(f"D{r}")})),D{r}&" is not in this match",IF(AND(I{r}<>"",I{r}<>"Team 1",I{r}<>"Team 2"),"Choose Team 1 or Team 2 as the winner",'
                         f'IF(AND(C{r}<>"ban",K{r}="",F{r}&G{r}<>"",OR(NOT({both}),{hi}-{lo}>4*({hi}>13)+13*({hi}<=13),{done})),"Not a final score. Correct it, or choose the winner","")))))', AUTO, True)
    menu(mp, f'A2:A{PN}', f'Matches!$A$2:$A${MN}', why='Pick a match code, such as S1.')
    menu(mp, f'B2:B{PN}', '"' + ','.join(POOL) + '"', strict=False)
    menu(mp, f'C2:C{PN}', '"pick,ban,decider"')
    menu(mp, f'D2:D{PN}', f'Teams!$A$2:$A${TN}', why='Pick a team from the Teams tab.')
    menu(mp, f'I2:I{PN}', '"Team 1,Team 2"')

    no = wb.create_sheet('NoaCG')
    table(no, ['Name', 'Value'], [26, 90])
    on = lambda col: f'=IFERROR(INDEX(Matches!${col}$2:${col}${MN},MATCH({AT["Match on now"]},Matches!$A$2:$A${MN},0))&"","")'
    ev_ = lambda what: f'={AT[what]}&""'
    names = ['Event', 'Message', 'Round', 'Start time', 'Team 1', 'Colour 1', 'Players 1', 'Team 2', 'Colour 2', 'Players 2']
    t1, t2 = f'$B${names.index("Team 1") + 2}', f'$B${names.index("Team 2") + 2}'

    def line(k):
        at = lambda col: f'INDEX(Maps!${col}$2:${col}${PN},MATCH({k},Maps!$L$2:$L${PN},0))'
        by = f'IF({at("D")}="","",IF({same(at("D"), t1)},1,IF({same(at("D"), t2)},2,"")))'
        rounds = lambda col: f'IF({at("C")}="ban","",{at(col)}&"")'
        return f'IFERROR(IF({at("B")}="","Map {k}",{cell(at("B"))})&"|"&IF({at("C")}="","pick",{at("C")})&"|"&{by}&"|"&{rounds("F")}&"|"&{rounds("G")}&"|"&{at("K")}&CHAR(10),"")'

    f = ROW['F']
    champ = f'Matches!$K${f}'
    # The row of the first team that has the player.
    spot = f'{FAR}-SUMPRODUCT(MAX({same(players, who)}*({FAR}-ROW({players}))))'
    his = lambda col: f'=IF({who}="","",IFERROR(INDEX(Teams!${col}$1:${col}${FAR},{spot})&"",""))'
    values = [
        ('Event', ev_('Event name')), ('Message', ev_('Message')), ('Round', on('C')), ('Start time', on('M')),
        ('Team 1', on('G')), ('Colour 1', '=' + team(t1, 'H')), ('Players 1', '=' + team(t1, 'J')), ('Team 2', on('H')), ('Colour 2', '=' + team(t2, 'H')), ('Players 2', '=' + team(t2, 'J')),
        ('Maps: map | ban/pick/decider | by 1/2 | score 1 | score 2 | winner 1/2', '=' + '&'.join(line(k) for k in range(1, 10))),
        ('Schedule title', ev_('Schedule title')), ('Schedule: time | round | team 1 | colour 1 | score 1 | team 2 | colour 2 | score 2 | winner 1/2 | on now', '=' + '&'.join(f'Matches!N{ROW[c]}' for c, _ in ROUNDS)),
        ('Bracket title', ev_('Bracket title')), ('Bracket: match | round | team 1 | colour 1 | score 1 | team 2 | colour 2 | score 2 | winner 1/2 | on now', '=' + '&CHAR(10)&'.join(f'Matches!O{ROW[c]}' for c, _ in ROUNDS)),
        ('Player heading', ev_('Player heading')), ('Player', ev_('Player of the match')), ('Player team', his('A')), ('Player colour', his('H')),
        ('Kills', ev_('Kills')), ('Deaths', ev_('Deaths')), ('Damage per round', ev_('Damage per round')),
        ('Caster 1', ev_('Caster 1')), ('Under caster 1', ev_('Under caster 1')), ('Caster 2', ev_('Caster 2')), ('Under caster 2', ev_('Under caster 2')),
        ('Champion heading', ev_('Champion heading')), ('Champion', f'={champ}&""'), ('Champion colour', '=' + team(champ, 'H')),
        ('Champion result', f'=IF({champ}="","",MAX(Matches!$I${f},Matches!$J${f})&"\u2013"&MIN(Matches!$I${f},Matches!$J${f})&" against "&IF(Matches!$I${f}>Matches!$J${f},Matches!$H${f},Matches!$G${f}))'),
        ('Champion players', '=' + team(champ, 'J')),
    ]
    assert [n for n, _ in values[:10]] == names
    for r, (name, value) in enumerate(values, 2):
        no.cell(r, 1, name).font = Font(bold=True)
        put(no, f'B{r}', value, AUTO)
        no[f'B{r}'].alignment = Alignment(wrap_text=False, vertical='top')
    for name in wb.sheetnames:
        wb[name].sheet_properties.tabColor = {'Start here': '17231F', 'NoaCG': '8FA197'}.get(name, 'FFC928')
    return wb


def worked_out(wb, name, folder):
    """The workbook saved with its formulas worked out by LibreOffice."""
    raw, done = pathlib.Path(folder) / name, pathlib.Path(folder) / 'done'
    wb.save(raw)
    subprocess.run(['soffice', f'-env:UserInstallation=file://{folder}/profile', '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', str(done), str(raw)], check=True, capture_output=True)
    return done / name


def check():
    """Four teams with awkward names, overtime, a team that gives up, a clock time, and wrong entries."""
    import datetime
    wb = build(False)
    te, ma, mp, ev = wb['Teams'], wb['Matches'], wb['Maps'], wb['Event']
    for r, name in enumerate(['<MVP> Five', 1337, 'Ro*k|?~', 'Команда'], 2):
        te[f'A{r}'], te[f'C{r}'], te[f'D{r}'] = name, f'p{r}', '=x'[1:] + str(r)
    te['B3'], te['G3'] = 'Pink', '<aim>*'
    ma['D6'], ma['E6'], ma['D7'], ma['E7'], ma['F6'], ma['F7'] = '<MVP> Five', 1337, 'Ro*k|?~', 'Команда', 'yes', 'yes'
    ma['B6'], ma['B7'] = datetime.time(9, 5), '18.30'
    ma['B6'].number_format = 'h:mm'
    rows = [('S1', 'Nuke', 'ban', '<MVP> Five', None, None, None), ('S1', 'Mirage', 'pick', 1337, 12, 16, None), ('S1', None, None, '1337', 19, 17, None), ('S1', 'Cache', 'decider', None, None, None, 'Team 2'),
            ('S2', 'Train', 'pick', 'Ro*k|?~', 13, 0, None), ('S2', 'Train', 'pick', 'Nobody', 16, 9, None), ('S2', 'Train', 'pick', None, 13, 12, None), ('S2', 'Train', 'pick', None, 13, 5, 'Rock'),
            ('F', 'Nuke', 'pick', None, 7, 5, None), ('F', 'Nuke', 'pick', None, 14, 13, None), (None, 'Nuke', None, None, None, None, None), ('F', 'Nuke', 'pick', None, 25, 22, None), ('F', 'Cache', 'decider', None, None, None, 'Team 1')]
    for r, row in enumerate(rows, 2):
        for col, v in zip('ABCDFGI', row):
            mp[f'{col}{r}'] = v
    ev['B3'], ev[AT['Player of the match'][6:].replace('$', '')] = 'S1', '<aim>*'
    with tempfile.TemporaryDirectory() as tmp:
        read = load_workbook(worked_out(wb, 'check.xlsx', tmp), data_only=True)
    got = {row[0].value.split(':')[0]: (row[1].value or '') for row in read['NoaCG'].iter_rows(min_row=2)}
    want = {
        'Start time': '09:05', 'Team 2': '1337', 'Colour 1': 'Orange', 'Colour 2': 'Pink', 'Players 2': 'p3\nx3\n<aim>*\n', 'Player team': '1337', 'Player colour': 'Pink',
        'Maps': 'Nuke|ban|1||||\nMirage|pick|2|12|16|2\nMap 3|pick|2|19|17|1\nCache|decider||||2\n'.replace('1||||', '1|||'),
        'Schedule': '09:05|Semi-final|<MVP> Five|Orange|1|1337|Pink|2|2|\n18.30|Semi-final|Ro*k/?~|Yellow|1|Команда|Green|0|1|\n|Final|1337|Pink|2|Ro*k|?~|Yellow|0||\n'.replace('Ro*k|', 'Ro*k/'),
        'Champion': '',
    }
    for name, value in want.items():
        assert got[name] == value, f'{name}: {got[name]!r}'
    assert got['Bracket'].split('\n')[4] == 'S1|Semi-final|<MVP> Five|Orange|1|1337|Pink|2|2|', got['Bracket']
    said = {c.row: c.value for c in read['Maps']['J'][1:] if c.value}
    wrong = 'Not a final score. Correct it, or choose the winner'
    assert said == {7: 'Nobody is not in this match', 8: wrong, 9: 'Choose Team 1 or Team 2 as the winner', 12: 'Choose the match'}, said


def save(wb, name):
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(worked_out(wb, name, tmp), OUT / name)


check()
save(build(True), 'squad-sheet-example.xlsx')
save(build(False), 'squad-sheet-empty.xlsx')

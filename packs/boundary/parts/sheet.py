"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/boundary/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)

A fact is typed once, in a cell with a dashed edge; the NoaCG tab is what the graphics read
(docs/work-specs/type-on-graphic/spec.md, "The workbook").
"""
import datetime, pathlib, sys
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))
sys.dont_write_bytecode = True   # nothing to clean up beside the packs
import workbook
from workbook import broken, cell, clock, expect, found, like_the_sample, same, tried

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent
INK, PAPER, WHITE, ONE, TWO = '12312A', 'FBF5E4', 'FFFFFF', 'C4273F', 'F2B632'   # common.css
PLAYERS, BATTERS, BOWLERS, OVERS, CLUBS = 15, 11, 8, 50, 12
P0, B0, W0, O0, C0 = 4, 7, 7, 5, 5   # first rows of the lists
PL, BL, WL, OL, CL = P0 + PLAYERS - 1, B0 + BATTERS - 1, W0 + BOWLERS - 1, O0 + OVERS - 1, C0 + CLUBS - 1

graphics = workbook.graphics_of(HERE)
SAMPLE = {f[0].split(':')[0]: f[2] for g in graphics for f in g['fields']}
# What the buttons and the cues hold, and pictures: no row of the workbook fills them.
NOT_HERE = {'Batter 1', 'Runs of batter 1', 'Balls faced by batter 1', 'Batter 2', 'Runs of batter 2', 'Balls faced by batter 2', 'Team batting now (1 or 2)', 'Runs', 'Wickets', 'Overs', 'Balls after those overs', 'Changes of strike',
            'Bowler', 'Bowler figures', 'Target', 'Wickets that end an innings', 'Message on the board', 'Runs of the shot', 'Word of the shot', 'Batter of the shot', 'Team of the shot (1 or 2)', 'Logo 1', 'Logo 2'}
# The words of the graphics, to translate once. The first two are read here and not by a graphic.
WORDS = [('How out, when nobody took the wicket', 'not out, retired hurt'), ('Word after the overs', 'overs'), ('Message', 'First ball'), ('Wicket word', 'Wicket!'), ('Batting headings', 'Runs, Balls'), ('Extras word', 'Extras'), ('Bowling headings', 'O, R, W'),
         ('Overs title', 'Runs by over'), ('Result title', 'Final result'), ('League headings', 'P, W, L, Pts, NRR')]
HERE_ONLY = {n for n, _ in WORDS[:2]}
SAYS = [row.split(' | ') for row in SAMPLE['Sentences'].split('\n')]
squad = lambda text: [tuple(int(c) if c.isdigit() else c for c in (x.strip() for x in row.split('|'))) for row in text.split('\n')]
numbers = {name: n for team in ('Players 1', 'Players 2') for n, name, _ in squad(SAMPLE[team])}
figure = lambda text: float(text) if '.' in text else int(text) if text else ''
def card(text): return [tuple([numbers[r[0]], *[figure(c) if c.replace('.', '').isdigit() else c for c in r[1:]]]) for r in ([x.strip() for x in row.split('|')] for row in text.split('\n'))]
by_over = lambda text: [tuple(figure(c.strip()) for c in row.split('|')[1:]) for row in text.split('\n')]
EXAMPLE = {
    'match': {'Event': 'Riverside Cup', 'Place': 'Weir Lane Ground', 'Time': '14:00', 'Overs of an innings': 20},
    'teams': [('Larks', ''), ('Otters', '')],
    'casters': [('Greta Voss', 'Commentator'), ('Daniel Okoye', 'Expert')],
    'players': [squad(SAMPLE['Players 1']), squad(SAMPLE['Players 2'])],
    'innings': [
        dict(team=1, extras=10, bats=card(SAMPLE['Batting']), bowls=card(SAMPLE['Bowling'])),
        dict(team=2, extras=6, bats=card('Nils Brook | b Cole | 22 | 18\nOmar Lindqvist | c Reyes b Obuya | 31 | 24\nKofi Osei | lbw b Ashdown | 4 | 6\nMarek Varga | not out | 71 | 44\nWill Marlowe | c Pell b Arora | 9 | 7\nAidan Frost | c Halden b Cole | 17 | 11\nHemi Tane | not out | 5 | 6'),
             bowls=card('Idris Cole | 4 | 30 | 2\nNed Ashdown | 4 | 35 | 1\nLuke Obuya | 4 | 28 | 1\nTom\u00e1s Lind | 4 | 37 | 0\nKit Arora | 3.2 | 33 | 1'))],
    'overs': [by_over(SAMPLE['Runs by over']), [(8,), (6,), (10,), (9,), (7, 1), (11,), (5,), (9,), (6, 1), (10,), (8,), (4, 1), (12,), (7, 1), (6,), (10,), (14,), (6, 1), (9,), (8,)]],
    'table': [('Canal Street', 2, 5, '', -0.73), ('Harbour Gulls', 6, 1, '', 1.204), ('Larks', 4, 3, '', 0.377), ('Mill Lane', 3, 4, '', 0.11), ('Old Orchard', 3, 4, '', -0.418), ('Otters', 5, 2, '', 0.618), ('Quarry Hill', 4, 3, '', -0.052), ('Weir End', 1, 6, '', -1.109)],
    'show': 1, 'out': (1, 3), 'player': (2, 3, '2-29', '4 overs, 14 dot balls'), 'message': ('Larks won the toss', 'They bat first', 1),
    'result': ('Otters won by 5 wickets', 'Player of the match: Marek Varga, 71 not out'), 'league': 'Riverside Cup',
}
NOTHING = {'match': {}, 'teams': [(), ()], 'casters': [(), ()], 'players': [[], []], 'innings': [dict(team=1, extras=None, bats=[], bowls=[]), dict(team=2, extras=None, bats=[], bowls=[])], 'overs': [[], []], 'table': [], 'show': 1, 'out': (), 'player': (), 'message': (), 'result': (), 'league': None}
T1, T2 = 'Match!$C$9', 'Match!$E$9'
HOW0 = 18   # the first row of the words on Match
NOWICKET, OVERWORD = f'Match!$C${HOW0}', f'Match!$C${HOW0 + 1}'
# What is emptied for the next match, as Start here and HOW-TO.md say it.
NEXT_MATCH = [('Players', f'B{P0}:D{PL}', f'G{P0}:I{PL}'), *[(f'Innings {n}', f'B{B0}:B{BL}', f'D{B0}:F{BL}', 'E19', f'I{W0}:I{WL}', f'K{W0}:M{WL}') for n in (1, 2)], ('Overs', f'C{O0}:D{OL}', f'F{O0}:G{OL}'), ('Show', 'C7:C8', 'C12:C15', 'C18:C20', 'C23:C24')]


class Tab(workbook.Tab):
    ground, ink, dim, soft, mark, big, text = PAPER, INK, '4E6B63', 'B9B196', ONE, 'Arial Black', 'Arial'

    def head(self, ref, value, colour=INK, size=18):
        self.put(ref, value, colour, INK if colour == TWO else PAPER, size, 'left', self.big)

    def teams(self, one, two):
        self.head(one, f'=IF({T1}="","Team 1",{T1})', ONE), self.head(two, f'=IF({T2}="","Team 2",{T2})', TWO)


def nobody(team, number):
    """The name of a shirt number in team 1 or 2, or an empty text."""
    one = lambda n, name: found(number, f'Players!${n}${P0}:${n}${PL}', f'Players!${name}${P0}:${name}${PL}')
    return f'IF({team}&""="2",{one("L", "H")},{one("K", "C")})'


balls = lambda c: f'(INT({c})*6+ROUND(({c}-INT({c}))*10,0))'


def build(filled):
    wb = Workbook()
    wb.remove(wb.active)
    ex = EXAMPLE if filled else NOTHING
    at = lambda rows, i, j: rows[i][j] if i < len(rows) and j < len(rows[i]) and rows[i][j] != '' else None
    typed, listed = dict(bg=WHITE, typed=True), dict(bg=WHITE, row=True)

    # ---- Start here ----
    st = Tab(wb, 'Start here', [3, 124, 3], 36, 22)
    ranges = f'B{B0} to B{BL}, D{B0} to F{BL}, E19, I{W0} to I{WL} and K{W0} to M{WL}'
    text = [
        ('Boundary', 2), ('Type in the cells with a dashed edge. Everything else is worked out for you.', 1),
        ('', 0), ('Before the match', 1),
        ('1. Match: the two teams, the event, the time and the commentators.', 0),
        ('2. Players: number, name and role of each. The numbers are used in the other tabs, so nobody is typed twice.', 0),
        ('3. League, if you want to show the table. Won and lost are enough for games, points and the order.', 0),
        ('', 0), ('During the match', 1),
        ('The score on the board is worked with buttons in NoaCG, a button for each ball. It is not in this file.', 0),
        ('Innings 1 and Innings 2: the batters and the bowlers by number. The total, the wickets and the overs are added up.', 0),
        ('Overs: the runs of each over, and the wickets that fell in it.', 0),
        ('Show: which innings, wicket and player the graphics show now, a message, and the result.', 0),
        ('Save the file after each change. What you save goes to the graphics, also to one that is on air.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('Excel: save and close this file. In NoaCG select a graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Then open the file again.', 0),
        ('Google Sheets: upload the file to Google Drive, open it as a Google Sheet and share it as "Anyone with the link". Open the NoaCG tab, copy the address and paste it in "Connect data".', 0),
        ('Then press "Fill more graphics" in the Data tab, so that every graphic reads the same file.', 0),
        ('', 0), ('The next match', 1),
        (f'Empty this same file, so the graphics stay connected. Innings 1 and Innings 2: {ranges}. Overs: C{O0} to D{OL} and F{O0} to G{OL}. Show: C7 to C8, C12 to C15, C18 to C20 and C23 to C24. For new teams also Players: B{P0} to D{PL} and G{P0} to I{PL}. Then type over Match.', 0),
        ('', 0), ('Good to know', 1),
        ('Red words say what to correct. Until then the graphics keep what they had.', 0),
        ('Another language: change the words of the graphics once, at the bottom of Match.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for r, (words, big) in enumerate(text, 2):
        st.put(f'B{r}', words, None, INK, {0: 12, 1: 14, 2: 26}[big], 'left', st.big if big == 2 else None, big > 0, wrap=True)
        st.tall({r: {0: 20 if len(words) < 140 else 38 if len(words) < 260 else 56, 1: 26, 2: 48}[big] if words else 10})

    # ---- Match ----
    ma = Tab(wb, 'Match', [3, 34, 44, 3, 44, 3], HOW0 + len(WORDS) + len(SAYS) + 4)
    ma.tall({1: 10, 2: 34, 7: 10, 8: 32, 12: 10, 15: 10})
    ma.head('B2:E2', 'The match')
    for r, what in enumerate(('Event', 'Place', 'Time', 'Overs of an innings'), 3):
        ma.note(f'B{r}', 'Time of the first ball' if what == 'Time' else what, 12, 'right')
        ma.put(f'C{r}', ex['match'].get(what), size=16, fmt='@' if what == 'Time' else None, **typed)
    for t, (c, colour) in enumerate((('C', ONE), ('E', TWO))):
        ma.head(f'{c}8', f'Team {t + 1}', colour)
        ma.put(f'{c}9', at(ex['teams'], t, 0), size=20, **typed), ma.put(f'{c}10', at(ex['teams'], t, 1), size=16, **typed)
        ma.put(f'{c}13', at(ex['casters'], t, 0), size=16, **typed), ma.put(f'{c}14', at(ex['casters'], t, 1), size=13, **typed)
    for r, words in ((9, 'Team'), (10, 'Shorter name for the score'), (13, 'Commentators'), (14, 'What stands under them')):
        ma.note(f'B{r}', words, 12, 'right')
    ma.note('C11:E11', 'Leave the shorter name empty to show the name of the team.')
    ma.head('B16:E16', 'Words of the graphics', size=15)
    word = {}
    for r, (name, usual) in enumerate(WORDS, HOW0):
        ma.note(f'B{r}', name, 11, 'right', wrap=True), ma.put(f'C{r}:E{r}', usual, size=13, at='left', **typed)
        word[name] = f'Match!C{r}'
    ma.note('B17:E17', 'The words that are no wicket stand between commas. Type "not out" for who is still in.')
    ma.tall({HOW0: 32})
    top = HOW0 + len(WORDS) + 1
    ma.head(f'B{top}:E{top}', 'Sentences of the score', size=15)
    ma.note(f'B{top + 1}:E{top + 1}', 'What stands in braces is put in by the graphic.')
    for r, (when, words) in enumerate(SAYS, top + 2):
        ma.note(f'B{r}', when, 11, 'right'), ma.put(f'C{r}:E{r}', words, size=13, at='left', **typed)
    sentences = '=' + '&'.join(f'{cell(f"Match!B{r}")}&"|"&Match!C{r}&CHAR(10)' for r in range(top + 2, top + 2 + len(SAYS)))

    # ---- Players ----
    pl = Tab(wb, 'Players', [3, 9, 34, 18, 28, 3, 9, 34, 18, 28, 3, 3, 3, 3], PL + 1)
    pl.tall({1: 10, 2: 34, 3: 20})
    pl.teams('B2:E2', 'G2:J2')
    elevens = []
    for t, (n, name, role, chk, key, row) in enumerate((tuple('BCDEKM'), tuple('GHIJLN'))):
        for c, words in ((n, 'Number'), (name, 'Name'), (role, 'Role')):
            pl.note(f'{c}3', words, 12, 'center' if c == n else 'left')
        for r in range(P0, PL + 1):
            for j, c in enumerate((n, name, role)):
                pl.put(f'{c}{r}', at(ex['players'][t], r - P0, j), size=14, at='center' if c == n else 'left', **listed)
            pl.check(f'{chk}{r}', f'=IF(AND({n}{r}<>"",SUMPRODUCT({same(f"${n}${P0}:${n}${PL}", f"{n}{r}")}*1)>1),"This number is here twice",IF(AND({n}{r}<>"",{name}{r}=""),"The name is missing",IF(AND({n}{r}="",{name}{r}<>""),"The number is missing","")))')
            pl.aside(f'{key}{r}', f'=IF({chk}{r}="",{n}{r}&"","")')
            pl.aside(f'{row}{r}', f'=IF({n}{r}&{name}{r}="","",IF({chk}{r}<>"",NA(),{cell(f"{n}{r}")}&"|"&{cell(f"{name}{r}")}&"|"&{cell(f"{role}{r}")}&CHAR(10)))')
        elevens.append('=' + '&'.join(f'Players!{row}{r}' for r in range(P0, PL + 1)))
    pl.note(f'B{PL + 1}:J{PL + 1}', 'The graphic shows the first twelve.')
    pl.ws.freeze_panes = 'A4'

    # ---- The two innings ----
    # Column P holds what the NoaCG tab reads: P2 score, P3 overs, P4 batting, P5 bowling, P6 the row of the result.
    for no, one in enumerate(ex['innings'], 1):
        tab = Tab(wb, f'Innings {no}', [3, 9, 32, 32, 9, 9, 26, 3, 9, 32, 9, 9, 9, 26, 3, 3], 21)
        tab.tall({1: 10, 2: 38, 3: 26, 4: 10, 5: 30, 6: 20, 18: 10})
        side = f'IF($C$3&""="2",2,1)'
        tab.put('B2:G2', f'=IF({side}=2,IF({T2}="","Team 2",{T2}),IF({T1}="","Team 1",{T1}))', INK, PAPER, 22, 'left', tab.big)
        tab.put('I2:N2', '=P2&IF(P3="","","   "&P3)', INK, PAPER, 22, 'left', tab.big)
        tab.note('B3', 'Bats', 12, 'right'), tab.put('C3', one['team'], size=14, **typed), tab.menu('C3', '"1,2"')
        tab.check('D3:G3', '=IF(AND(C3&""<>"1",C3&""<>"2"),"Which team bats, 1 or 2",IF(\'Innings 1\'!$C$3&""=\'Innings 2\'!$C$3&"","Innings 1 and 2 have the same team",""))')
        tab.head('B5:G5', 'Batting', size=14), tab.head('I5:N5', 'Bowling', size=14)
        for c, words in zip('BCDEFIJKLM', ('Number', 'Name', 'How out', 'Runs', 'Balls', 'Number', 'Name', 'Overs', 'Runs', 'Wickets')):
            tab.note(f'{c}6', words, 11, 'left' if c in 'CDJ' else 'center')
        for r in range(B0, BL + 1):
            for c, j in (('B', 0), ('D', 1), ('E', 2), ('F', 3)):
                tab.put(f'{c}{r}', at(one['bats'], r - B0, j), size=14, at='left' if c == 'D' else 'center', **listed)
            tab.put(f'C{r}', f'=IF(B{r}="","",{nobody(side, f"B{r}")})', size=14, at='left')
            tab.check(f'G{r}', f'=IF(B{r}="",IF(D{r}&E{r}&F{r}="","","The number is missing"),IF(C{r}="","No player has this number",IF(SUMPRODUCT({same(f"$B${B0}:$B${BL}", f"B{r}")}*1)>1,"This number is here twice",IF(OR(AND(E{r}<>"",NOT(ISNUMBER(E{r}))),AND(F{r}<>"",NOT(ISNUMBER(F{r})))),"Runs and balls are numbers",IF(AND(D{r}="",E{r}&F{r}<>""),"How out, or not out","")))))')
            tab.aside(f'O{r}', f'=IF(G{r}<>"",NA(),IF(B{r}="","",{cell(f"C{r}")}&"|"&{cell(f"D{r}")}&"|"&E{r}&"|"&F{r}&CHAR(10)))')
            # A wicket, unless the words say that nobody took it.
            tab.aside(f'P{r}', f'=IF(TRIM(D{r})="",0,IF(ISNUMBER(FIND(", "&LOWER(TRIM(D{r}))&", ",", "&LOWER({NOWICKET})&", ")),0,1))')
        for r in range(W0, WL + 1):
            for c, j in (('I', 0), ('K', 1), ('L', 2), ('M', 3)):
                tab.put(f'{c}{r}', at(one['bowls'], r - W0, j), size=14, **listed)
            tab.put(f'J{r}', f'=IF(I{r}="","",{nobody(f"(3-{side})", f"I{r}")})', size=14, at='left')
            tab.check(f'N{r}', f'=IF(I{r}="",IF(K{r}&L{r}&M{r}="","","The number is missing"),IF(J{r}="","No player has this number",IF(SUMPRODUCT({same(f"$I${W0}:$I${WL}", f"I{r}")}*1)>1,"This number is here twice",IF(OR(AND(K{r}<>"",NOT(ISNUMBER(K{r}))),AND(L{r}<>"",NOT(ISNUMBER(L{r}))),AND(M{r}<>"",NOT(ISNUMBER(M{r})))),"These are numbers, overs like 3.2",IF(N(K{r})-INT(N(K{r}))>0.55,"An over has six balls: 3.5, then 4","")))))')
            tab.aside(f'H{r}', f'=IF(N{r}<>"",NA(),IF(I{r}="","",{cell(f"J{r}")}&"|"&INT(N(K{r}))&IF(ROUND((N(K{r})-INT(N(K{r})))*10,0)=0,"","."&ROUND((N(K{r})-INT(N(K{r})))*10,0))&"|"&N(L{r})&"|"&N(M{r})&CHAR(10)))')
        tab.note('B19:D19', 'Extras: wides, no-balls, byes and leg-byes', 12, 'right'), tab.put('E19', one['extras'], size=14, **typed)
        tab.check('F19:G19', '=IF(AND(E19<>"",NOT(ISNUMBER(E19))),"Extras are a number","")')
        tab.note('B20:N20', 'The overs come from the bowlers. Rows of batters without runs and without how out are shown as still to bat.')
        bowled = '+'.join(f'IF(ISNUMBER(K{r}),{balls(f"K{r}")},0)' for r in range(W0, WL + 1))
        started = f'SUM(E{B0}:E{BL})+SUM(F{B0}:F{BL})+N(E19)+SUM(P{B0}:P{BL})'
        wrong = lambda c, first, end: f'IF(AND(F19="",D3="",SUMPRODUCT(({c}{first}:{c}{end}<>"")*1)=0),"",NA())'
        tab.aside('P1', f'={bowled}')
        tab.aside('P2', f'={wrong("G", B0, BL)}&IF({started}=0,"",SUM(E{B0}:E{BL})+N(E19)&IF(SUM(P{B0}:P{BL})>9,"","-"&SUM(P{B0}:P{BL})))')
        tab.aside('P3', f'={wrong("N", W0, WL)}&IF(P1=0,"",INT(P1/6)&IF(MOD(P1,6)=0,"","."&MOD(P1,6))&" "&{OVERWORD})')
        tab.aside('P4', '=' + '&'.join(f'O{r}' for r in range(B0, BL + 1)))
        tab.aside('P5', '=' + '&'.join(f'H{r}' for r in range(W0, WL + 1)))
        tab.aside('P6', f'=IF({started}=0,"",{cell(f"IF({side}=2,{T2},{T1})")}&"|"&P2&"|"&P3&"|"&{side}&CHAR(10))')

    # ---- Overs ----
    ov = Tab(wb, 'Overs', [3, 9, 14, 14, 3, 14, 14, 3, 34, 3, 3], OL + 1)
    ov.tall({1: 10, 2: 34, 3: 24, 4: 20})
    ov.head('B2:G2', 'Runs by over')
    for no, (a, b, x) in enumerate((('C', 'D', 'J'), ('F', 'G', 'K')), 1):
        ov.note(f'{a}3:{b}3', f'Innings {no}', 13), ov.note(f'{a}4', 'Runs', 11, 'center'), ov.note(f'{b}4', 'Wickets', 11, 'center')
        for r in range(O0, OL + 1):
            for j, c in enumerate((a, b)):
                ov.put(f'{c}{r}', at(ex['overs'][no - 1], r - O0, j), size=13, **listed)
            ov.aside(f'{x}{r}', f'=IF({a}{r}&{b}{r}="","",IF(I{r}<>"",NA(),B{r}&"|"&N({a}{r})&"|"&IF(N({b}{r})=0,"",{b}{r})&CHAR(10)))')
        ov.aside(f'{x}2', '=' + '&'.join(f'{x}{r}' for r in range(O0, OL + 1)))
    ov.note('B4', 'Over', 11, 'center')
    for r in range(O0, OL + 1):
        ov.put(f'B{r}', r - O0 + 1, size=12)
        text_in = ','.join(f'AND({c}{r}<>"",NOT(ISNUMBER({c}{r})))' for c in 'CDFG')
        ov.check(f'I{r}', f'=IF(OR({text_in}),"Runs and wickets are numbers","")')
    for no, c in ((1, 'C'), (2, 'F')):
        ov.tall({OL + 1: 24}), ov.note(f'{c}{OL + 1}', f'=SUM({c}{O0}:{c}{OL})', 13, 'center')
    ov.note(f'B{OL + 1}', 'Total', 12, 'center')
    ov.ws.freeze_panes = f'A{O0}'

    # ---- Show ----
    sh = Tab(wb, 'Show', [3, 34, 50, 40, 3], 27)
    sh.tall({1: 10, 2: 34, 4: 10, 5: 30, 9: 10, 10: 30, 16: 10, 17: 30, 21: 10, 22: 30})
    sh.head('B2:D2', 'Innings and Runs by over'), sh.head('B5:D5', 'Wicket', size=14), sh.head('B10:D10', 'Player', size=14), sh.head('B17:D17', 'Toss or message', size=14), sh.head('B22:D22', 'Result', size=14)
    sh.note('B3', 'Innings to show, 1 or 2', 12, 'right'), sh.put('C3', ex['show'], size=16, **typed), sh.menu('C3', '"1,2"')
    sh.check('D3', '=IF(AND(C3&""<>"1",C3&""<>"2"),"Choose 1 or 2","")')
    who = lambda top: nobody(f'C{top}', f'C{top + 1}')
    for top, one in ((7, ex['out']), (12, ex['player'])):
        sh.note(f'B{top}', 'Team, 1 or 2', 12, 'right'), sh.note(f'B{top + 1}', 'Shirt number', 12, 'right')
        sh.put(f'C{top}', at([one], 0, 0), size=16, **typed), sh.menu(f'C{top}', '"1,2"'), sh.put(f'C{top + 1}', at([one], 0, 1), size=18, **typed)
        sh.put(f'D{top}', f'=IF(C{top + 1}="","",{who(top)})', size=14, at='left')
    sh.note('B6:D6', 'The runs, the balls and how out come from the innings of that team.')
    sh.note('B11:D11', 'A batter or a bowler, with figures of your own.')
    # The row of the batter in the innings of that team: 1, 2 or none.
    row_in = lambda n: f'IF(AND(\'Innings {n}\'!$C$3&""=C7&"",SUMPRODUCT({same(f"\'Innings {n}\'!$B${B0}:$B${BL}", "C8")}*1)=1),SUMPRODUCT({same(f"\'Innings {n}\'!$B${B0}:$B${BL}", "C8")}*ROW(\'Innings {n}\'!$B${B0}:$B${BL}))-{B0 - 1},0)'
    sh.aside('E7', '=IF(C8="",0,' + row_in(1) + ')'), sh.aside('E8', '=IF(C8="",0,' + row_in(2) + ')')
    of_row = lambda c: f"IF(E7>0,INDEX('Innings 1'!${c}${B0}:${c}${BL},MAX(E7,1)),INDEX('Innings 2'!${c}${B0}:${c}${BL},MAX(E8,1)))"
    wrong_row = f"IF(E7>0,'Innings 1'!D3,'Innings 2'!D3)&{of_row('G')}<>\"\""
    sh.check('D8', f'=IF(C8="","",IF(AND(C7&""<>"1",C7&""<>"2"),"Choose the team",IF(D7="","No player has this number in Players",IF(E7+E8=0,"This player is in no innings yet",IF({wrong_row},"Correct the red words in the innings",IF({of_row("P")}=0,"This batter is not out",""))))))')
    sh.check('D13', '=IF(C13="","",IF(AND(C12&""<>"1",C12&""<>"2"),"Choose the team",IF(D12="","No player has this number in Players","")))')
    for r, words, value in ((14, 'Figures', at([ex['player']], 0, 2)), (15, 'Under the name', at([ex['player']], 0, 3)), (18, 'Message', at([ex['message']], 0, 0)), (19, 'Under it', at([ex['message']], 0, 1)), (20, 'Colour of team, 1 or 2', at([ex['message']], 0, 2)), (23, 'Who won', at([ex['result']], 0, 0)), (24, 'Under it', at([ex['result']], 0, 1))):
        sh.note(f'B{r}', words, 12, 'right'), sh.put(f'C{r}', value, size=14, fmt='@' if r == 14 else None, **typed)
    sh.menu('C20', '"1,2"')
    sh.note('D23', 'The scores come from Innings 1 and Innings 2.')
    gone = lambda c: f'IF(Show!E7>0,INDEX(\'Innings 1\'!${c}${B0}:${c}${BL},Show!E7),INDEX(\'Innings 2\'!${c}${B0}:${c}${BL},Show!E8))&""'
    out = lambda value: f'=IF(Show!C8="","",IF(Show!D8<>"",NA(),{value}))'
    # One wrong cell holds every row of its graphic: a new name never stands above the old figures.
    held = lambda wrong, value: f'IF({wrong},NA(),{value})'
    held_on = lambda value: held('Show!D13<>""', value)
    is_on = lambda value: f'=IF(Show!C13="","",{held_on(value)})'
    sh.aside('E3', '=IF(D3<>"",1,IF(ISERROR(IF(C3&""="2",' + ','.join('&'.join(f"'Innings {n}'!P{r}" for r in range(2, 6)) for n in (2, 1)) + ')),1,0))')
    sh.aside('E4', '=IF(D3<>"",1,IF(ISERROR(IF(C3&""="2",Overs!K2,Overs!J2)),1,IF(IF(C3&""="2",\'Innings 2\'!D3,\'Innings 1\'!D3)<>"",1,0)))')
    shown = lambda ref: held('Show!E3=1', f'IF(Show!C3&""="2",\'Innings 2\'!{ref},\'Innings 1\'!{ref})')
    result, league = "ISERROR('Innings 1'!P6&'Innings 2'!P6)", 'ISERROR(League!L1&League!L2&League!L3)'
    side_of = 'IF(IF(Show!C3&""="2",\'Innings 2\'!C3,\'Innings 1\'!C3)&""="2",2,1)'

    # ---- League ----
    ta = Tab(wb, 'League', [3, 8, 36, 11, 11, 15, 15, 11, 11, 34, 3, 3], CL + 3)
    ta.tall({1: 10, 2: 34, 3: 10, 4: 20})
    ta.put('B2:I2', ex['league'], size=20, **typed), ta.note('J2', 'The title')
    for c, words in zip('BCDEFGHI', ('Place', 'Team', 'Won', 'Lost', 'Tied, no result', 'Net run rate', 'Played', 'Points')):
        ta.note(f'{c}4', words, 11, 'left' if c == 'C' else 'center')
    names, points, net, place = (f'${c}${C0}:${c}${CL}' for c in 'CILK')
    for r in range(C0, CL + 1):
        for j, c in enumerate('CDEFG'):
            ta.put(f'{c}{r}', at(ex['table'], r - C0, j), size=15, at='left' if c == 'C' else 'center', fmt='+0.000;-0.000;0.000' if c == 'G' else None, **listed)
        ta.put(f'H{r}', f'=IF(C{r}="","",N(D{r})+N(E{r})+N(F{r}))', size=14), ta.put(f'I{r}', f'=IF(C{r}="","",2*N(D{r})+N(F{r}))', size=15)
        ta.aside(f'L{r}', f'=IF(C{r}="","",N(G{r}))')
        ta.check(f'J{r}', f'=IF(AND(C{r}="",D{r}&E{r}&F{r}&G{r}<>""),"The team is missing",IF(AND(C{r}<>"",SUMPRODUCT({same(names, f"C{r}")}*1)>1),"This team is here twice",IF(OR({",".join(f"AND({c}{r}<>{chr(34) * 2},NOT(ISNUMBER({c}{r})))" for c in "DEFG")}),"All but the team are numbers","")))')
        # More points first, then the better rate; equal ones stay in the order typed.
        ta.aside(f'K{r}', f'=IF(C{r}="","",1+SUMPRODUCT(({names}<>"")*(({points}<>"")*({points}>I{r})+({points}=I{r})*({net}>L{r})+({points}=I{r})*({net}=L{r})*(ROW({names})<ROW(C{r})))))')
        ta.put(f'B{r}', f'=K{r}', size=14, fmt='0')
    ta.note(f'B{CL + 1}:J{CL + 1}', 'Two points for a win and one for a tie or no result. The rows may stand in any order: the graphic sorts them, by points and then by net run rate.')
    line = []
    for k in range(1, CLUBS + 1):
        of = lambda c: f'INDEX(League!${c}${C0}:${c}${CL},MATCH({k},League!{place},0))'
        line.append(f'IF(COUNT(League!{place})<{k},"",IF({of("J")}<>"",NA(),{cell(of("C"))}&"|"&{of("H")}&"|"&N({of("D")})&"|"&N({of("E")})&"|"&{of("I")}&"|"&IF({of("G")}="","",TEXT({of("G")},"+0.000;-0.000;0.000"))&"|"&IF({same(of("C"), T1)},"1",IF({same(of("C"), T2)},"2",""))&CHAR(10)))')
    # In parts: a formula has a longest length.
    for i in range(3):
        ta.aside(f'L{i + 1}', '=' + '&'.join(line[i * 4:i * 4 + 4]))

    # ---- What the graphics read ----
    rows = [(n, f'=Match!C{r}&""') for r, n in ((3, 'Event'), (4, 'Place'), (6, 'Overs of an innings'))] + [('Time', f'={clock("Match!C5")}')]
    for t, c in enumerate('CE', 1):
        rows += [(f'Team {t}', f'=Match!{c}9&""'), (f'Name on the board {t}', f'=IF(Match!{c}10="",Match!{c}9,Match!{c}10)&""'), (f'Commentator {t}', f'=Match!{c}13&""'), (f'Under commentator {t}', f'=Match!{c}14&""'), (f'Players {t}', elevens[t - 1])]
    rows += [(n, f'={ref}&""') for n, ref in word.items() if n not in HERE_ONLY]
    name_of = lambda wrong: '=' + held(wrong, f'IF({side_of}=2,{T2},{T1})&""')
    number_of = lambda wrong: '=' + held(wrong, f'{side_of}&""')
    rows += [('Sentences', sentences), ('Innings team', name_of('Show!E3=1')), ('Innings score', f'={shown("P2")}&""'), ('Innings overs', f'={shown("P3")}&""'), ('Batting', f'={shown("P4")}&""'), ('Extras', f'={shown("E19")}&""'), ('Bowling', f'={shown("P5")}&""'), ('Team of the innings (1 or 2)', number_of('Show!E3=1')),
             ('Overs team', name_of('Show!E4=1')), ('Runs by over', '=' + held('Show!E4=1', 'IF(Show!C3&""="2",Overs!K2,Overs!J2)&""')), ('Team of the overs (1 or 2)', number_of('Show!E4=1')),
             ('Batter who is out', out('Show!D7')), ('How out', out(gone('D'))), ('Runs of the wicket', out(gone('E'))), ('Balls of the wicket', out(gone('F'))), ('Team that lost the wicket (1 or 2)', out('Show!C7&""')),
             ('Player figures', '=' + held_on('Show!C14&""')), ('Player name', is_on('Show!D12')), ('Player line', '=' + held_on('Show!C15&""')), ('Team of the player (1 or 2)', is_on('Show!C12&""')),
             ('Message line', '=Show!C18&""'), ('Under the message', '=Show!C19&""'), ('Team of the message (1 or 2)', '=Show!C20&""'),
             ('Innings of the match', "='Innings 1'!P6&'Innings 2'!P6"), ('Result line', '=' + held(result, 'Show!C23&""')), ('Under the result', '=' + held(result, 'Show!C24&""')),
             ('League title', '=' + held(league, 'League!B2&""')), ('League table', '=League!L1&League!L2&League!L3')]
    full = {f[0].split(':')[0]: f[0] for g in graphics for f in g['fields']}
    assert set(full) - NOT_HERE == {n for n, _ in rows}, set(full) - NOT_HERE ^ {n for n, _ in rows}
    ws = wb.create_sheet('NoaCG')
    ws.sheet_properties.tabColor = '8FA3B0'
    ws.column_dimensions['A'].width, ws.column_dimensions['B'].width = 40, 90
    for row in [('Name', 'Value')] + [(full[n], v) for n, v in rows]:
        ws.append(row)
    for row in ws.iter_rows():
        for c in row:
            c.font, c.alignment = Font(bold=c.row == 1, color=INK if c.row == 1 else '51687A'), Alignment(vertical='top')
    return workbook.finish(wb, ['Start here', 'Match', 'Players', 'Innings 1', 'Innings 2', 'Overs', 'Show', 'League', 'NoaCG'])


def check():
    usual, said = tried(build(True))
    assert not said, said
    like_the_sample(usual, HERE)
    empty, said = tried(build(False))
    assert not said, said
    words = {n for n, _ in WORDS} | {'Sentences', 'Team of the innings (1 or 2)', 'Team of the overs (1 or 2)'}
    expect('empty', empty, {n: '' for n in empty if n not in words})
    assert not any(broken(v) for v in [*usual.values(), *empty.values()])

    def case(what, change, want, red=()):
        got, told = tried(build(True), change)
        expect(what, got, want, usual)
        assert set(told) == set(red), f'{what}: {told}'
    out_of_it = {n: broken for n in ('Batter who is out', 'How out', 'Runs of the wicket', 'Balls of the wicket', 'Team that lost the wicket (1 or 2)')}
    in_match = {n: broken for n in ('Innings of the match', 'Result line', 'Under the result')}
    shown = {n: broken for n in ('Innings team', 'Innings score', 'Innings overs', 'Batting', 'Extras', 'Bowling', 'Team of the innings (1 or 2)', 'Overs team', 'Runs by over', 'Team of the overs (1 or 2)')}
    # Each case is one opening of LibreOffice, so what does not touch each other is tried together.
    case('typed once', {'Match!C5': datetime.time(11, 5), 'Match!C10': 'LAR', 'Players!H7': 'Marek V.', 'Show!C12': 1, 'Show!C13': 7, 'Show!C7': 2, 'Show!C8': 6}, {
        'Time': '11:05', 'Name on the board 1': 'LAR', 'Players 2': lambda v: '4|Marek V.|Captain' in v, 'Bowling': lambda v: 'Marek V.|4|36|0' in v,
        'Player name': 'Idris Cole', 'Team of the player (1 or 2)': '1', 'Batter who is out': 'Aidan Frost', 'How out': 'c Halden b Cole', 'Runs of the wicket': '17', 'Balls of the wicket': '11', 'Team that lost the wicket (1 or 2)': '2'})
    case('the second innings', {'Show!C3': 2, 'Innings 2!E19': 7, 'Innings 2!K11': 3.5}, {
        'Innings team': 'Otters', 'Overs team': 'Otters', 'Innings score': '166-5', 'Innings overs': '19.5 overs', 'Extras': '7', 'Team of the innings (1 or 2)': '2', 'Team of the overs (1 or 2)': '2',
        'Batting': lambda v: v.startswith('Nils Brook|b Cole|22|18'), 'Bowling': lambda v: 'Kit Arora|3.5|33|1' in v, 'Runs by over': lambda v: v.startswith('1|8|\n') and '20|8|' in v, 'Innings of the match': lambda v: 'Otters|166-5|19.5 overs|2' in v})
    case('all out, and one who left hurt', {'Innings 1!D12': 'b Osei', 'Innings 1!D15': 'b Osei', 'Innings 1!D16': 'b Tane', 'Innings 1!D17': 'not out'}, {'Innings score': '164', 'Batting': lambda v: 'Kit Arora|not out||' in v, 'Innings of the match': lambda v: v.startswith('Larks|164|20 overs|1')})
    case('retired hurt', {'Innings 1!D7': 'Retired hurt'}, {'Innings score': '164-6', 'Batting': lambda v: v.startswith('Ravi Halden|Retired hurt|34|27'), 'Innings of the match': lambda v: v.startswith('Larks|164-6|')})
    case('the order of the table', {'League!F5': 9, 'League!G7': 1.5, 'League!C8': 'A | B'}, {'League table': lambda v: v.startswith('Canal Street|16|2|5|13|-0.730|\nHarbour Gulls|') and v.index('Larks') < v.index('Quarry') and 'A / B|7' in v})
    case('wrong', {'Innings 1!B8': 77, 'Innings 1!I8': 2, 'Innings 1!K7': 3.7, 'Overs!C6': 'x', 'Show!C14': '1-1', 'Show!C13': 88, 'Show!C8': 11, 'Innings 1!E17': '5x', 'League!C7': 'Otters', 'Players!G5': 1},
         {**{n: broken for n in ('Innings team', 'Batting', 'Bowling', 'Innings score', 'Innings overs', 'Extras', 'Team of the innings (1 or 2)', 'Innings of the match', 'Result line', 'Under the result', 'Overs team', 'Runs by over', 'Team of the overs (1 or 2)', 'Player name', 'Player figures', 'Player line', 'Team of the player (1 or 2)', 'League title', 'League table', 'Players 2')}, **out_of_it},
         ('Show!D8', 'Innings 1!G8', 'Innings 1!G17', 'Innings 1!N7', 'Innings 1!N8', 'Innings 1!N11', 'Innings 2!G7', 'Innings 2!G8', 'Overs!I6', 'Show!D13', 'League!J7', 'League!J10', 'Players!J4', 'Players!J5'))
    case('nobody said who bats second', {'Show!C3': 2, 'Innings 2!C3': None}, {**shown, **in_match}, ('Innings 2!D3',))
    got, told = tried(build(True), {'Innings 1!C3': 2})
    assert {'Innings 1!D3', 'Innings 2!D3'} <= set(told) and all(broken(got[n]) for n in {**shown, **in_match, **out_of_it}), ('one team in both innings', told, got)
    case('a batter who is still in', {'Show!C7': 2, 'Show!C8': 4}, out_of_it, ('Show!D8',))
    wb = build(True)
    got, told = tried(build(True), workbook.cleared(wb, NEXT_MATCH))
    assert not told and all(got[n] == '' for n in ('Players 1', 'Batting', 'Bowling', 'Extras', 'Innings score', 'Innings overs', 'Innings of the match', 'Runs by over', 'Batter who is out', 'Player name', 'Player figures', 'Message line', 'Result line')), (told, got)


if __name__ == '__main__':
    check()
    for name, filled in (('example', True), ('empty', False)):
        workbook.save(build(filled), OUT / f'boundary-sheet-{name}.xlsx')

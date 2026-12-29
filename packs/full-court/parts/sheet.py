"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/full-court/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)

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
INK, PAPER, WHITE, HOME, AWAY = '1C1524', 'FFF6EA', 'FFFFFF', 'FF7A1F', '35C6B4'   # common.css
PLAYERS, QUARTERS, STATS, CLUBS, BEST = 15, 8, 7, 12, 4
P0, Q0, N0, C0 = 4, 5, 5, 5   # first rows of the lists
PL, QL, NL, CL = P0 + PLAYERS - 1, Q0 + QUARTERS - 1, N0 + STATS - 1, C0 + CLUBS - 1

# What the buttons and the cues hold, and pictures: no row of the workbook fills them.
NOT_HERE = {'Score 1', 'Score 2', 'Quarter', 'Clock', 'Fouls 1', 'Fouls 2', 'Timeouts left 1', 'Timeouts left 2', 'Break', 'Fouls that fill the limit',
            'Big play', 'Team of the big play (1 or 2)', 'Team that called it (1 or 2)', 'Logo 1', 'Logo 2', 'Best player picture'}
# The words of the graphics, to translate once.
WORDS = [('Message', 'Tip-off'), ('Starting five words', 'Starting fives'), ('Coach word', 'Coach'), ('Quarters, overtime, half-time, final', 'Q1, Q2, Q3, Q4, OT, Half-time, Final'), ('Fouls word', 'Fouls'),
         ('Timeout word', 'Timeout'), ('Total word', 'Total'), ('Best player heading', 'Player of the game'), ('Standings headings', 'P, W, L, Pts')]
EXAMPLE = {
    'game': {'Event': 'City League', 'Place': 'Eastmoor Arena', 'Time': '19:00'},
    'teams': [('Kestrels', '', 'Marta Quill'), ('Foxes', '', 'Henrik Dahl')],
    'casters': [('Ida Falk', 'Commentator'), ('Joel Marsh', 'Expert')],
    'players': [
        [(4, 'Jonas Ekdahl', 'Guard', 'x'), (7, 'Darius Cole', 'Guard', 'x'), (11, 'Mateo Ruiz', 'Forward', 'x'), (15, 'Emil Sandberg', 'Forward', 'x'), (23, 'Tobias Okafor', 'Center', 'x'), (5, 'Nils Berg', 'Guard'), (9, 'Owen Price', 'Forward'), (32, 'Ivo Kral', 'Center')],
        [(3, 'Luka Mare\u0161', 'Guard', 'x'), (8, 'Andre Whitlock', 'Guard', 'x'), (12, 'Oskar Nyl\u00e9n', 'Forward', 'x'), (21, 'Samir Haddad', 'Forward', 'x'), (34, 'Pavel Dvorsky', 'Center', 'x'), (6, 'Theo Lund', 'Guard'), (10, 'Rafael Pinto', 'Forward'), (41, 'Kai Ueda', 'Center')]],
    'quarters': [('Q1', 22, 18), ('Q2', 19, 25), ('Q3',), ('Q4',)],
    'numbers': [('Field goals', '47%', '41%'), ('Three-pointers', 6, 9), ('Rebounds', 21, 17), ('Assists', 12, 8), ('Turnovers', 5, 9)],
    'table': [('Copper City', 9, 5), ('Foxes', 8, 6), ('Harbor Pilots', 11, 3), ('Kestrels', 10, 4), ('North Mills', 7, 7), ('Old Town', 4, 10), ('River Kings', 5, 9), ('Stonebridge', 2, 12)],
    'player': (1, 11, '18 points, 6 rebounds'),
    'best': (1, 23), 'did': [('Points', 27), ('Rebounds', 11), ('Blocks', 4)],
    'titles': {'Quarters title': 'Half-time', 'Numbers title': 'The game in numbers', 'Standings title': 'City League'},
}
T1, T2 = 'Game!$C$8', 'Game!$E$8'
# What is emptied for the next game, as Start here and HOW-TO.md say it.
NEXT_GAME = [('Players', f'B{P0}:E{PL}', f'H{P0}:K{PL}'), ('Quarters', f'C{Q0}:D{QL}'), ('Numbers', f'C{N0}:D{NL}'), ('Player', 'C4:C6', 'C12:C13', 'C17:D20')]


class Tab(workbook.Tab):
    ground, ink, dim, soft, mark, big, text = PAPER, INK, '6B5F78', 'CDBFAE', HOME, 'Impact', 'Arial Narrow'

    def head(self, ref, value, colour=INK, size=22):
        self.put(ref, value, colour, INK if colour != INK else PAPER, size, 'left', self.big)

    def teams(self, one, two):
        self.head(one, f'=IF({T1}="","Team 1",{T1})', HOME), self.head(two, f'=IF({T2}="","Team 2",{T2})', AWAY)


def nobody(team, number):
    """The name of a shirt number in team 1 or 2. A number that no player has is an error, so NoaCG keeps what it had."""
    one = lambda n, name: found(number, f'Players!${n}${P0}:${n}${PL}', f'Players!${name}${P0}:${name}${PL}')
    return f'IF({team}&""="2",{one("O", "I")},{one("N", "C")})'


def build(filled):
    wb = Workbook()
    wb.remove(wb.active)
    ex = EXAMPLE if filled else {**{k: [] for k in EXAMPLE}, 'game': {}, 'teams': [(), ()], 'casters': [(), ()], 'players': [[], []], 'player': (), 'best': (), 'quarters': [('Q1',), ('Q2',), ('Q3',), ('Q4',)], 'numbers': [(n[0],) for n in EXAMPLE['numbers']], 'titles': {k: v for k, v in EXAMPLE['titles'].items() if k != 'Standings title'}}
    at = lambda rows, i, j: rows[i][j] if i < len(rows) and j < len(rows[i]) and rows[i][j] != '' else None
    typed, listed = dict(bg=WHITE, typed=True), dict(bg=WHITE, row=True)

    # ---- Start here ----
    st = Tab(wb, 'Start here', [3, 120, 3], 32, 22)
    text = [
        ('Full Court', 2), ('Type in the cells with a dashed edge. Everything else is worked out for you.', 1),
        ('', 0), ('Before the game', 1),
        ('1. Game: the two teams, the event, the time and the commentators.', 0),
        ('2. Players: number, name and position. An x marks the five who start.', 0),
        ('3. Standings, if you want to show the table. Won and lost are enough: games, points and the order follow.', 0),
        ('', 0), ('During the game', 1),
        ('The score, the clock, the fouls and the timeouts are buttons in NoaCG. They are not in this file.', 0),
        ('Quarters: the points of each quarter when it ends. Numbers: up to seven rows. Player: the shirt number to show.', 0),
        ('Save the file after each change. What you save goes to the graphics, also to one that is on air.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('Excel: save and close this file. In NoaCG select a graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Then open the file again.', 0),
        ('Google Sheets: upload the file to Google Drive, open it as a Google Sheet and share it as "Anyone with the link". Open the NoaCG tab, copy the address and paste it in "Connect data".', 0),
        ('Then press "Fill more graphics" in the Data tab, so that every graphic reads the same file.', 0),
        ('', 0), ('The next game', 1),
        (f'Empty this same file, so the graphics stay connected. Quarters: C{Q0} to D{QL}. Numbers: C{N0} to D{NL}. Player: C4 to C6, C12 to C13 and C17 to D20. For new teams also Players: B{P0} to E{PL} and H{P0} to K{PL}. Then type over Game.', 0),
        ('', 0), ('Good to know', 1),
        ('Red words say what to correct. Until then the graphics keep what they had.', 0),
        ('Another language: change the words of the graphics once, at the bottom of Game.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for r, (words, big) in enumerate(text, 2):
        st.put(f'B{r}', words, None, INK, {0: 12, 1: 14, 2: 30}[big], 'left', st.big if big == 2 else None, big > 0, wrap=True)
        st.tall({r: {0: 20 if len(words) < 150 else 38, 1: 26, 2: 50}[big] if words else 10})

    # ---- Game ----
    ga = Tab(wb, 'Game', [3, 24, 38, 3, 38, 3], 18 + len(WORDS))
    ga.tall({1: 10, 2: 36, 6: 10, 7: 34, 12: 10, 15: 10})
    ga.head('B2:E2', 'The game')
    for r, what in enumerate(('Event', 'Place', 'Time'), 3):
        ga.note(f'B{r}', 'Time of the tip-off' if what == 'Time' else what, 12, 'right')
        ga.put(f'C{r}', ex['game'].get(what), size=16, fmt='@' if what == 'Time' else None, **typed)
    for t, (c, colour) in enumerate((('C', HOME), ('E', AWAY))):
        ga.head(f'{c}7', f'Team {t + 1}', colour)
        for r, size in ((8, 20), (9, 16), (10, 16)):
            ga.put(f'{c}{r}', at(ex['teams'], t, r - 8), size=size, **typed)
        ga.put(f'{c}13', at(ex['casters'], t, 0), size=16, **typed), ga.put(f'{c}14', at(ex['casters'], t, 1), size=13, **typed)
    for r, words in ((8, 'Team'), (9, 'Shorter name for the score'), (10, 'Coach'), (13, 'Commentators'), (14, 'What stands under them')):
        ga.note(f'B{r}', words, 12, 'right')
    ga.note('C11:E11', 'Leave the shorter name empty to show the name of the team.')
    ga.head('B16:E16', 'Words of the graphics', size=16)
    word = {}
    for r, (name, usual) in enumerate(WORDS, 17):
        ga.note(f'B{r}', name, 11, 'right', wrap=True), ga.put(f'C{r}:E{r}', usual, size=13, at='left', **typed)
        word[name] = f'Game!C{r}'
    ga.tall({20: 32})

    # ---- Players ----
    pl = Tab(wb, 'Players', [3, 9, 32, 16, 8, 26, 3, 9, 32, 16, 8, 26, 3, *[3] * 4], PL + 1)
    pl.tall({1: 10, 2: 36, 3: 20})
    pl.teams('B2:F2', 'H2:L2')
    fives = []
    for t, (n, name, place, x, chk, key, row) in enumerate((tuple('BCDEFNP'), tuple('HIJKLOQ'))):
        for c, words in ((n, 'Number'), (name, 'Name'), (place, 'Position'), (x, 'Starts')):
            pl.note(f'{c}3', words, 12, 'left' if c == name else 'center')
        for r in range(P0, PL + 1):
            for j, c in enumerate((n, name, place, x)):
                pl.put(f'{c}{r}', at(ex['players'][t], r - P0, j), size=14, at='left' if c == name else 'center', **listed)
            many = f'COUNTA(${x}${P0}:${x}{r})>5'
            pl.check(f'{chk}{r}', f'=IF(AND({n}{r}<>"",SUMPRODUCT({same(f"${n}${P0}:${n}${PL}", f"{n}{r}")}*1)>1),"This number is here twice",IF(AND({n}{r}<>"",{name}{r}=""),"The name is missing",IF(AND({n}{r}="",{name}{r}<>""),"The number is missing",IF(AND({x}{r}<>"",{name}{r}=""),"Nobody stands here",IF(AND({x}{r}<>"",{many}),"More than five start","")))))')
            pl.aside(f'{key}{r}', f'=IF({chk}{r}="",{n}{r}&"","")')
            pl.aside(f'{row}{r}', f'=IF({x}{r}="","",IF({chk}{r}<>"",NA(),{cell(f"{n}{r}")}&"|"&{cell(f"{name}{r}")}&"|"&{cell(f"{place}{r}")}&CHAR(10)))')
        fives.append('=' + '&'.join(f'Players!{row}{r}' for r in range(P0, PL + 1)))
    pl.ws.freeze_panes = 'A4'

    # ---- Quarters and Numbers: a title and rows of two values ----
    def pairs(name, title, first, last, items, what, points):
        tab = Tab(wb, name, [3, 34, 22, 22, 34], last + 3)
        tab.tall({1: 10, 2: 36, 3: 10, first - 1: 30})
        tab.put('B2:D2', ex['titles'].get(title), size=20, **typed), tab.note('E2', 'The title')
        tab.note(f'B{first - 1}', what, 12), tab.teams(f'C{first - 1}', f'D{first - 1}')
        out = []
        for r in range(first, last + 1):
            for j, c in enumerate('BCD'):
                tab.put(f'{c}{r}', at(items, r - first, j), size=16, at='left' if c == 'B' else 'center', fmt=None if points or c == 'B' else '@', **listed)   # as text, 100% stays 100%
            wrong = f'IF(AND(B{r}="",C{r}&D{r}<>""),"The name of this row is missing",' + (f'IF(OR(AND(C{r}<>"",NOT(ISNUMBER(C{r}))),AND(D{r}<>"",NOT(ISNUMBER(D{r})))),"Points are numbers","")' if points else '""') + ')'
            tab.check(f'E{r}', '=' + wrong)
            shown = lambda c: f'IF(ISNUMBER({name}!{c}{r}),IF(AND({name}!{c}{r}<1,{name}!{c}{r}>0),TEXT({name}!{c}{r},"0%"),{name}!{c}{r}&""),{cell(f"{name}!{c}{r}")})' if not points else f'{name}!{c}{r}'
            out.append(f'IF({name}!E{r}<>"",NA(),IF({name}!B{r}="","",{cell(f"{name}!B{r}")}&"|"&{shown("C")}&"|"&{shown("D")}&CHAR(10)))')
        return tab, '=' + '&'.join(out)
    qu, quarters = pairs('Quarters', 'Quarters title', Q0, QL, ex['quarters'], 'Quarter', True)
    qu.note(f'B{QL + 1}', 'Total', 13, 'right')
    for c in 'CD':
        qu.put(f'{c}{QL + 1}', f'=SUM({c}{Q0}:{c}{QL})', size=20)
    qu.note(f'B{QL + 2}:E{QL + 2}', 'Only the points of the quarter itself. The graphic adds them up.')
    nu, numbers = pairs('Numbers', 'Numbers title', N0, NL, ex['numbers'], 'What', False)
    nu.note(f'B{NL + 1}:E{NL + 1}', 'Empty a row to leave it out.')

    # ---- Standings ----
    ta = Tab(wb, 'Standings', [3, 8, 36, 12, 12, 12, 12, 34, 3, 3], CL + 3)
    ta.tall({1: 10, 2: 36, 3: 10, 4: 20})
    ta.put('B2:G2', ex['titles'].get('Standings title'), size=20, **typed), ta.note('H2', 'The title')
    for c, words in zip('BCDEFG', ('Place', 'Team', 'Won', 'Lost', 'Games', 'Points')):
        ta.note(f'{c}4', words, 12, 'left' if c == 'C' else 'center')
    names, points, won, place = (f'${c}${C0}:${c}${CL}' for c in 'CGDJ')
    for r in range(C0, CL + 1):
        for j, c in enumerate('CDE'):
            ta.put(f'{c}{r}', at(ex['table'], r - C0, j), size=16, at='left' if c == 'C' else 'center', **listed)
        ta.put(f'F{r}', f'=IF(C{r}="","",N(D{r})+N(E{r}))', size=14), ta.put(f'G{r}', f'=IF(C{r}="","",2*N(D{r})+N(E{r}))', size=16)
        ta.check(f'H{r}', f'=IF(AND(C{r}="",D{r}&E{r}<>""),"The team is missing",IF(AND(C{r}<>"",SUMPRODUCT({same(names, f"C{r}")}*1)>1),"This team is here twice",IF(OR(AND(D{r}<>"",NOT(ISNUMBER(D{r}))),AND(E{r}<>"",NOT(ISNUMBER(E{r})))),"Won and lost are numbers","")))')
        # More points first, then more won; equal ones stay in the order typed.
        ta.aside(f'J{r}', f'=IF(C{r}="","",1+SUMPRODUCT(({names}<>"")*({points}<>"")*(({points}>G{r})+({points}=G{r})*({won}>D{r})+({points}=G{r})*({won}=D{r})*(ROW({names})<ROW(C{r})))))')
        ta.put(f'B{r}', f'=J{r}', size=14, fmt='0')
    ta.note(f'B{CL + 1}:H{CL + 1}', 'Two points for a win and one for a loss. The rows may stand in any order: the graphic sorts them. Equal teams stay in the order of the rows.')
    line = []
    for k in range(1, CLUBS + 1):
        of = lambda c: f'INDEX(Standings!${c}${C0}:${c}${CL},MATCH({k},Standings!{place},0))'
        line.append(f'IF(COUNT(Standings!{place})<{k},"",IF({of("H")}<>"",NA(),{cell(of("C"))}&"|"&{of("F")}&"|"&N({of("D")})&"|"&N({of("E")})&"|"&{of("G")}&"|"&IF({same(of("C"), T1)},"1",IF({same(of("C"), T2)},"2",""))&CHAR(10)))')
    # In two halves: a formula has a longest length.
    ta.aside('J2', '=' + '&'.join(line[:6])), ta.aside('J3', '=' + '&'.join(line[6:]))

    # ---- Player and player of the game ----
    on = Tab(wb, 'Player', [3, 24, 34, 18, 44], 22)
    on.tall({1: 10, 2: 36, 9: 10, 10: 36, 15: 10})
    on.head('B2:D2', 'Player'), on.head('B10:D10', 'Player of the game')
    for top, one in ((4, ex['player']), (12, ex['best'])):
        on.note(f'B{top}', 'Team, 1 or 2', 12, 'right'), on.note(f'B{top + 1}', 'Shirt number', 12, 'right')
        on.put(f'C{top}', at([one], 0, 0), size=16, **typed), on.put(f'C{top + 1}', at([one], 0, 1), size=20, **typed)
        on.menu(f'C{top}', '"1,2"')
        who = nobody(f'C{top}', f'C{top + 1}')
        on.put(f'D{top + 1}', f'={who}', size=14, at='left')
        on.check(f'E{top + 1}', f'=IF(C{top + 1}="","",IF(AND(C{top}&""<>"1",C{top}&""<>"2"),"Choose the team",IF({who}="","No player has this number in Players","")))')
    on.note('B6', 'Under the name', 12, 'right'), on.put('C6', at([ex['player']], 0, 2), size=14, **typed)
    on.note('C16', 'What', 12), on.note('D16', 'How many', 12)
    for r in range(17, 17 + BEST):
        for j, c in enumerate('CD'):
            on.put(f'{c}{r}', at(ex['did'], r - 17, j), size=16, fmt='@' if c == 'D' else None, **listed)   # as text, 58% stays 58%
    held = lambda top, value: f'IF(Player!E{top + 1}<>"",NA(),{value})'   # a wrong number holds the whole graphic
    right = lambda top, value: f'=IF(Player!C{top + 1}="","",{held(top, value)})'

    # So does a red row of a list, its title and the coach too.
    red = lambda tab, first, last: f'SUMPRODUCT(({tab}!$E${first}:$E${last}<>"")*1)>0'
    unless = lambda wrong, value: f'=IF({wrong},NA(),{value}&"")'

    # ---- What the graphics read ----
    rows = [(n, f'=Game!C{r}&""') for r, n in ((3, 'Event'), (4, 'Place'))] + [('Time', f'={clock("Game!C5")}')]
    for t, c in enumerate('CE', 1):
        rows += [(f'Team {t}', f'=Game!{c}8&""'), (f'Name on the board {t}', f'=IF(Game!{c}9="",Game!{c}8,Game!{c}9)&""'), (f'Coach {t}', unless(f'ISERROR({fives[t - 1][1:]})', f'Game!{c}10')),
                 (f'Commentator {t}', f'=Game!{c}13&""'), (f'Under commentator {t}', f'=Game!{c}14&""'), (f'Starting five {t}', fives[t - 1])]
    rows += [('Teams', f'={cell(T1)}&"|"&{cell(T2)}')] + [(n, f'={ref}&""') for n, ref in word.items()]
    rows += [('Quarters title', unless(red('Quarters', Q0, QL), 'Quarters!B2')), ('Points by quarter', quarters), ('Numbers title', unless(red('Numbers', N0, NL), 'Numbers!B2')), ('Team numbers', numbers),
             ('Standings title', unless('ISERROR(Standings!J2&Standings!J3)', 'Standings!B2')), ('Standings', '=Standings!J2&Standings!J3'),
             ('Player number', right(4, 'Player!C5&""')), ('Player name', right(4, 'Player!D5')), ('Player line', '=' + held(4, 'Player!C6&""')), ('Team of the player (1 or 2)', right(4, 'Player!C4&""')),
             ('Best player number', right(12, 'Player!C13&""')), ('Best player name', right(12, 'Player!D13')), ('Best player team', right(12, f'IF(Player!C12&""="2",{T2},{T1})&""')), ('Team of the best player (1 or 2)', right(12, 'Player!C12&""')),
             ('Best player numbers', '=' + held(12, '&'.join(f'IF(Player!C{r}&Player!D{r}="","",{cell(f"Player!C{r}")}&"|"&{cell(f"Player!D{r}")}&CHAR(10))' for r in range(17, 17 + BEST))))]
    full = {f[0].split(':')[0]: f[0] for g in workbook.graphics_of(HERE) for f in g['fields']}
    assert set(full) - NOT_HERE == {n for n, _ in rows}, set(full) - NOT_HERE ^ {n for n, _ in rows}
    ws = wb.create_sheet('NoaCG')
    ws.sheet_properties.tabColor = '8FA3B0'
    ws.column_dimensions['A'].width, ws.column_dimensions['B'].width = 40, 90
    for row in [('Name', 'Value')] + [(full[n], v) for n, v in rows]:
        ws.append(row)
    for row in ws.iter_rows():
        for c in row:
            c.font, c.alignment = Font(bold=c.row == 1, color=INK if c.row == 1 else '51687A'), Alignment(vertical='top')
    return workbook.finish(wb, ['Start here', 'Game', 'Players', 'Quarters', 'Numbers', 'Player', 'Standings', 'NoaCG'])


def check():
    usual, said = tried(build(True))
    assert not said, said
    like_the_sample(usual, HERE)
    empty, said = tried(build(False))
    assert not said, said
    words = {n for n, _ in WORDS} | {'Quarters title', 'Numbers title'}
    expect('empty', empty, {n: '' for n in empty if n not in words | {'Teams', 'Points by quarter', 'Team numbers'}})
    assert not any(broken(v) for v in [*usual.values(), *empty.values()])

    def case(what, change, want, red=()):
        got, told = tried(build(True), change)
        expect(what, got, want, usual)
        assert set(told) == set(red), f'{what}: {told}'
    # Each case is one opening of LibreOffice, so what does not touch each other is tried together.
    case('typed once', {'Game!C5': datetime.time(18, 5), 'Game!C9': 'KES', 'Game!E8': 'Old Town', 'Quarters!C7': 31, 'Quarters!D7': 20, 'Player!C4': 2, 'Player!C5': 41, 'Numbers!C5': '100%', 'Player!D17': '58%'}, {
        'Team numbers': lambda v: '|100%|' in v, 'Best player numbers': lambda v: v.startswith('Points|58%'),
        'Time': '18:05', 'Name on the board 1': 'KES', 'Team 2': 'Old Town', 'Name on the board 2': 'Old Town', 'Teams': 'Kestrels|Old Town',
        'Points by quarter': lambda v: 'Q3|31|20' in v, 'Player number': '41', 'Player name': 'Kai Ueda', 'Team of the player (1 or 2)': '2',
        'Standings': lambda v: 'Old Town|14|4|10|18|2' in v and 'Foxes|14|8|6|22|\n' in v})
    case('the order of the table', {'Standings!D12': 14, 'Standings!E12': 0, 'Standings!C6': 'A | B'}, {'Standings': lambda v: v.startswith('Stonebridge|14|14|0|28|') and 'A / B|14' in v})
    case('wrong', {'Players!H5': 3, 'Player!C13': 77, 'Quarters!B2': 'Final', 'Quarters!C6': 'x', 'Numbers!B7': None, 'Standings!C7': 'Foxes'}, {n: broken for n in ('Starting five 2', 'Coach 2', 'Quarters title', 'Numbers title', 'Team numbers', 'Standings title', 'Best player number', 'Best player name', 'Best player team', 'Best player numbers', 'Team of the best player (1 or 2)', 'Points by quarter', 'Standings')},
         ('Players!L4', 'Players!L5', 'Player!E13', 'Quarters!E6', 'Numbers!E7', 'Standings!H6', 'Standings!H7'))
    case('six start', {'Players!E9': 'x'}, {'Starting five 1': broken, 'Coach 1': broken}, ('Players!F9',))
    wb = build(True)
    got, told = tried(build(True), workbook.cleared(wb, NEXT_GAME))
    assert not told and got['Player name'] == got['Starting five 1'] == got['Best player numbers'] == '' and got['Points by quarter'].startswith('Q1||'), (told, got)


if __name__ == '__main__':
    check()
    for name, filled in (('example', True), ('empty', False)):
        workbook.save(build(filled), OUT / f'full-court-sheet-{name}.xlsx')

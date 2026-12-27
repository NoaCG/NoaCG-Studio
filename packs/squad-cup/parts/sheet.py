"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/squad-cup/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)

A tab for each graphic, drawn like it. A fact is typed once, in a cell with a dashed edge; the
NoaCG tab is what the graphics read (docs/work-specs/type-on-graphic/spec.md, "The workbook").
"""
import datetime, pathlib, sys
from openpyxl import Workbook

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))
sys.dont_write_bytecode = True   # nothing to clean up beside the packs
import workbook
from workbook import broken, cell, expect, like_the_sample, same, there, tried

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent
INK, PAPER, WHITE, CARD, RED, SMOKE = '17231F', 'CFDCD4', 'FFFFFF', 'FDFEFD', 'DC2F3C', 'A9B9B1'
CLOUD = {'Orange': ('FF7A1A', INK), 'Blue': ('2467E6', WHITE), 'Yellow': ('FFC928', INK), 'Green': ('1F9D55', WHITE), 'Red': ('DC2F3C', WHITE), 'Violet': ('7A43D6', WHITE), 'Teal': ('12A5A5', INK), 'Pink': ('FF6FA3', INK)}
COLOURS = list(CLOUD)
POOL = ['Ancient', 'Anubis', 'Cache', 'Dust II', 'Inferno', 'Mirage', 'Nuke', 'Overpass', 'Train', 'Vertigo']
KINDS = ('pick', 'ban', 'decider')
BIG, TEXT = 'Impact', 'Arial Narrow'   # both come with Excel
ROUNDS = [('Q1', 'Quarter-final'), ('Q2', 'Quarter-final'), ('Q3', 'Quarter-final'), ('Q4', 'Quarter-final'), ('S1', 'Semi-final'), ('S2', 'Semi-final'), ('F', 'Final')]
CODES = [c for c, _ in ROUNDS]
FEEDS = {'S1': ('Q1', 'Q2'), 'S2': ('Q3', 'Q4'), 'F': ('S1', 'S2')}
ROW = {c: i + 5 for i, c in enumerate(CODES)}          # a match's row in Schedule
BLOCK = {c: 6 + 6 * i for i, c in enumerate(CODES)}    # and the first of its six rows in Match
MAPS, HID = 'DEFGHIJKL', 'PQRSTUVWX'                   # a match's nine maps, and their columns in the margin
M1, MN = BLOCK['Q1'], BLOCK['F'] + 5
S5, S11 = ROW['Q1'], ROW['F']
PLACES = {'Q': ('$E$5:$E$8', '$H$5:$H$8'), 'S': ('$J$9:$K$10',), 'F': ('$J$11:$K$11',)}   # where a round's teams are typed in Schedule
SIDES = {'Q': '$AA$5:$AB$8', 'S': '$AA$9:$AB$10', 'F': '$AA$11:$AB$11'}                   # and all of its sides

EXAMPLE = {
    'event': {'Event name': 'Harbour Open', 'On now': 'S1', 'Schedule title': 'Saturday', 'Caster 1': 'Ida Falk', 'Under caster 1': '@idafalk', 'Caster 2': 'Joel Marsh', 'Under caster 2': '@marsh_live',
              'Player': 'Origami', 'Kills': 47, 'Deaths': 31, 'Damage per round': 96},
    'teams': [('Night Shift', 'mosk', 'Halden', 'tvilling', 'JUNO', 'kettle'), ('Paper Tigers', 'Origami', 'b1rch', 'Santeri', 'lowkey', 'Vance'), ('Lowlight', 'Dusker', 'ember', 'Nilo', 'pax', 'Quill'),
              ('Corner Shop', 'Biscuit', 'tilly', 'Marlow', 'receipt', 'Otto'), ('Hill Street', 'Ravn', 'Sunny', 'kolme', 'Teo', 'Brix'), ('Rotterdam Five', 'Joost', 'haven', 'Wim', 'Lotte', 'kade'),
              ('Eco Round', 'pistol', 'Sava', 'Sorrel', 'dime', 'Fenna'), ('Lunch Break', 'Soup', 'Jonne', 'crust', 'Ada', 'Miso')],
    'times': ['12:00', '13:30', '15:00', '16:30', '18:00', '19:30', '21:00'],
    'first': [('Night Shift', 'Lowlight'), ('Corner Shop', 'Paper Tigers'), ('Rotterdam Five', 'Eco Round'), ('Lunch Break', 'Hill Street')],
    # Map, pick or ban or decider, whose, and the rounds of both sides.
    'maps': {'Q1': [('Nuke', 'pick', 1, 13, 7), ('Cache', 'pick', 2, 16, 14)],
             'Q2': [('Ancient', 'pick', 1, 13, 10), ('Inferno', 'pick', 2, 4, 13), ('Mirage', 'decider', None, 11, 13)],
             'Q3': [('Dust II', 'pick', 1, 9, 13), ('Anubis', 'pick', 2, 13, 11), ('Nuke', 'decider', None, 19, 17)],
             'Q4': [('Cache', 'pick', 1, 8, 13), ('Mirage', 'pick', 2, 5, 13)],
             'S1': [('Nuke', 'ban', 1), ('Cache', 'ban', 2), ('Mirage', 'pick', 1, 13, 9), ('Inferno', 'pick', 2, 11, 13), ('Anubis', 'ban', 1), ('Dust II', 'ban', 2), ('Ancient', 'decider')]},
}
CARDS = [(col, row) for row in (4, 14) for col in 'BDFH']   # the eight teams: a column, and the row of the name
# What is emptied for the next event, as Start here and HOW-TO.md say it.
NEXT = [('Match', 'D3', f'D{M1}:L{MN}', f'M{M1}:M{MN}'), ('Schedule', 'C5:C11', 'E5:E8', 'H5:H8', 'J9:K11'), ('Player', 'B4:F4', 'E8:F10', 'H4'),
        ('Teams', *(f'{c}{r}:{c}{r + 6}' for c, r in CARDS))]

NAMES, LOOKS, LISTS = 'Teams!$K$4:$K$11', 'Teams!$L$4:$L$11', 'Teams!$M$4:$M$11'
MEN, MENS = 'Teams!$O$4:$O$43', 'Teams!$P$4:$P$43'
NOW = 'Match!$P$3'


def count(name, *lists):
    return '(' + '+'.join(f'SUMPRODUCT({same(x, name)}*1)' for x in lists) + ')'


def team(ref, column):
    """A column of Teams for a name that stands there once, or an empty text."""
    return f'IF({ref}&""="","",IF({count(ref, NAMES)}=1,INDEX({column},SUMPRODUCT({same(NAMES, ref)}*(ROW({NAMES})-3)))&"",NA()))'


CARDS_ = 'Teams!$N$1'   # in the margin of Teams: whether a card has red words


def comes(code):
    """Whether a match can still have a winner: both places are filled, or will be."""
    sides = [there(f'Schedule!${own}${ROW[code]}') for own in 'NO']
    return 'AND(' + ','.join(f'OR({side},{comes(before)})' for side, before in zip(sides, FEEDS[code])) + ')' if code in FEEDS else f'AND({",".join(sides)})'


def waits(field):
    """What the top of a tab says while its graphic waits."""
    return f'=IF(ISERROR({field}),"This graphic waits. "&IF(ISERROR({NOW}),"Choose the match again, at the top of Match","Look"&IF(Schedule!$AA$2="",""," at"&Schedule!$AA$2&" in Schedule")&IF(AND(Schedule!$AA$2<>"",{CARDS_}=""),"",IF(Schedule!$AA$2="",""," and")&" at the red words in Teams")),"")'


def time_of(ref):
    """A start time: as typed, or the time of day of what the program took for a time or a date."""
    mins = f'ROUND(MOD({ref},1)*1440,0)'
    return f'IF(ISNUMBER({ref}),TEXT(INT({mins}/60),"00")&":"&TEXT(MOD({mins},60),"00"),{ref}&"")'


def one_of(ref, words):
    return f'SUMPRODUCT(({{{";".join(chr(34) + w + chr(34) for w in words)}}}={ref})*1)>0'


def whole(ref):
    return f'IF(ISNUMBER({ref}),AND({ref}>=0,{ref}=INT({ref}),{ref}<1000),FALSE)'


SHOWN = {'Teams': 'I', 'Schedule': 'M', 'Match': 'O', 'Player': 'I'}   # the last column before the margin


class Tab(workbook.Tab):
    ground, ink, dim, soft, mark, big, text = PAPER, INK, '566A60', '8FA197', 'FFC928', BIG, TEXT

    def __init__(self, wb, title, widths, rows, tall=24):
        super().__init__(wb, title, widths, rows, tall)
        self.ws.print_area = f'A1:{SHOWN.get(title, self.last)}{rows}'   # the margin stays off the paper

    def cloud(self, ref, colour, only=''):
        """These cells in the colour a cell names."""
        for name, (bg, fg) in CLOUD.items():
            self.when(ref, f'AND({colour}="{name}"{only})', bg, fg)


def build(filled):
    wb = Workbook()
    wb.remove(wb.active)
    ex = EXAMPLE if filled else {'event': {}, 'teams': [], 'times': [], 'first': [], 'maps': {}}
    said = lambda what, usual=None: ex['event'].get(what, usual)
    nth = lambda rows, i, n=1: rows[i] if i < len(rows) else (None,) * n if n > 1 else None
    typed, listed = dict(typed=True), dict(row=True)

    # ---- Start here ----
    st = Tab(wb, 'Start here', [3, 120, 3], 36, 22)
    text = [
        ('Squad Cup', 2), ('Each tab looks like one graphic. Type where the value shows.', 1),
        ('Cells with a dashed edge are yours. Everything else is worked out for you.', 0),
        ('', 0), ('Before the event', 1),
        ('1. Teams: names and players. Choose a colour, or leave it empty and each team gets its own.', 0),
        ('2. Schedule: the start times, and the teams of the quarter-finals. With four or two teams, choose them on the right of the semi-finals or the final.', 0),
        ('3. Opening, Bracket, Champion and Casters: the event, the titles and the names.', 0),
        ('', 0), ('During the event', 1),
        ('1. Match: choose the match that is on, at the top. Opening, Line-ups and Match follow it.', 0),
        ('2. In its rows, fill a column for each ban and each map, in order. Type the rounds of both teams when a map ends. The score follows.', 0),
        ('3. When the match is over, choose yes under Finished. The winner then moves on.', 0),
        ('4. Player: the player of the match, with the numbers from the scoreboard.', 0),
        ('Save the file after each change. What you save goes to the graphics, also to one that is on air.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('In Chrome or Edge, press "Make my sheet" in the Data tab of NoaCG. It saves a new, filled example and connects every graphic to it. If this file came that way, it is connected already. A file that you filled in yourself is connected like this:', 0),
        ('Excel, without it: save and close this file. In NoaCG select the first graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Open the file in Excel again, turn AutoSave off and press Ctrl+S after each change.', 0),
        ('Google Sheets: upload this file to Google Drive, open it as a Google Sheet, share it as "Anyone with the link", open the NoaCG tab and copy the address. In NoaCG select the first graphic, press "Connect data" and paste the address.', 0),
        ('Then press "Fill more graphics" in the Data tab. It connects the others to the same file.', 0),
        ('', 0), ('The next event', 1),
        ('Empty this same file, so the graphics stay connected. Drag over the cells with a dashed edge and press Delete. Save before you type the new event:', 0),
        (f'Match: D3, D{M1} to L{MN}, and M{M1} to M{MN}. Schedule: C5 to C11, E5 to E8, H5 to H8, and J9 to K11. Player: the name, the team in H4, and E8 to F10. For new teams also Teams, a card at a time. Then type over Opening and Casters.', 0),
        ('', 0), ('Good to know', 1),
        ('Red words say what to correct. Until then the graphics keep what they had.', 0),
        ('A map is won with 13 rounds and a lead of two, or in overtime with 16, 19, 22 and so on. If you play by other rules, or a team gives up, choose 1 or 2 as its winner.', 0),
        ('If you change the name of a team, choose it again in Schedule. A team without an opponent is typed in the next round, on the right.', 0),
        ('A map you do not know yet: type Map 4 for its name.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for r, (words, big) in enumerate(text, 2):
        st.put(f'B{r}', words, None, INK, {0: 12, 1: 14, 2: 30}[big], 'left', BIG if big else TEXT, False, wrap=True)
        st.tall({r: {0: 20 if len(words) < 150 else 38, 1: 28, 2: 54}[big] if words else 10})

    # ---- Opening ----
    op = Tab(wb, 'Opening', [3, *[15] * 7, 3], 14, 26)
    op.tall({1: 14, 2: 34, 3: 34, 4: 12, 6: 12, 11: 14})
    op.put('B2:H3', said('Event name'), CARD, size=40, face=BIG, **typed)
    op.put('D5:F5', said('Message', 'Starting soon'), CARD, size=20, **typed)
    for t, (a, z, b, side) in enumerate((('B', 'D', 'E', 'left'), ('F', 'H', 'G', 'right'))):
        op.put(f'{a}7:{z}10' if t == 0 else 'F7:H10', f'=IFERROR(NoaCG!$B${(6, 9)[t]},"…")', SMOKE, size=26, face=BIG)
        op.cloud(f'{a}7:{z}10', f'NoaCG!$B${(7, 10)[t]}')
    op.put('E7:E8', '=IFERROR(NoaCG!$B$4,"…")', WHITE, size=13), op.put('E9:E10', '=IFERROR(NoaCG!$B$5,"…")', WHITE, size=22, face=BIG)
    op.check('B11:H11', waits('NoaCG!$B$6')), op.tall({11: 20})
    op.note('B12:H12', 'The teams, the round and the time follow the match that is on, at the top of Match.')

    # ---- Teams: eight cards like Line-ups, and what the other tabs look up ----
    te = Tab(wb, 'Teams', [3, 26, 3, 26, 3, 26, 3, 26, 3, *[3] * 8], 24, 24)
    te.tall({1: 12, 2: 46, 3: 18, 4: 32, 12: 30, 13: 18, 14: 32, 22: 30})
    te.put('B2:H2', 'TEAMS', size=32, face=BIG, at='left')
    for i, (c, r) in enumerate(CARDS):
        row = nth(ex['teams'], i, 6)
        h = i + 4
        te.note(f'{c}{r - 1}', f'Team {i + 1}')
        te.put(f'{c}{r}', row[0], SMOKE, size=20, face=BIG, **typed)
        for j in range(5):
            te.put(f'{c}{r + 1 + j}', row[j + 1], SMOKE, size=15, at='left', **listed)
            man = 4 + i * 5 + j
            te.aside(f'O{man}', f'={c}{r + 1 + j}&""'), te.aside(f'P{man}', f'=$K${h}')
        te.put(f'{c}{r + 6}', None, CARD, size=13, **typed)
        te.menu(f'{c}{r + 6}', '"' + ','.join(COLOURS) + '"')
        te.cloud(f'{c}{r}:{c}{r + 5}', f'$L${h}')
        te.aside(f'K{h}', f'={c}{r}&""')
        te.aside(f'L{h}', f'=IF({c}{r + 6}&""="","{COLOURS[i]}",IF({one_of(f"{c}{r + 6}", COLOURS)},{c}{r + 6}&"",NA()))')
        te.aside(f'M{h}', '=' + '&'.join(f'IF({c}{r + 1 + j}&""="","",{cell(f"{c}{r + 1 + j}")}&CHAR(10))' for j in range(5)))
        te.check(f'{c}{r + 7}', f'=IF(ISERROR(K{h}&M{h}),"Type the red name again",IF(K{h}="",IF(M{h}="","","Type the name of the team"),IF(IFERROR({count(f"K{h}", "$K$4:$K$11")}>1,FALSE),"This name is here twice",IF(ISERROR(L{h}),"Choose a colour from the list",""))))')
        te.when(f'{c}{r}:{c}{r + 5}', f'ISERROR({c}{r})', 'C00000', WHITE)
    te.aside('N1', f'=IF(SUMPRODUCT((B11:H11<>"")*1)+SUMPRODUCT((B21:H21<>"")*1)=0,"","x")')
    te.note('B23:H23', 'The cell under the five players is the colour. Leave it empty, and each team gets its own.')

    # ---- Schedule: the seven matches ----
    sc = Tab(wb, 'Schedule', [3, 6, 12, 18, 30, 8, 8, 30, 3, 20, 20, 3, 46, *[3] * 16], 14, 30)
    sc.tall({1: 12, 2: 46, 3: 20, 4: 20, 12: 12})
    sc.put('B2:H2', said('Schedule title', 'Schedule'), CARD, size=32, at='left', face=BIG, **typed)
    for c, what in zip('CDEH', ('Start', 'Round', 'Team 1', 'Team 2')):
        sc.note(f'{c}4', what, at='center')
    sc.note('J7:K7', 'Fewer than eight teams?', at='center'), sc.note('J8:K8', 'Type them in the round they start in', at='center')
    # Margin: N and O the sides, P and Q their colours, R and S the score, T the side that won, U its name,
    # V the time, W and X the lines of the two lists, Y whether the match is right, Z what is wrong with its teams.
    for i, (code, name) in enumerate(ROUNDS):
        r, b = ROW[code], BLOCK[code]
        sc.put(f'B{r}', code, INK, WHITE, 13), sc.put(f'C{r}', nth(ex['times'], i), CARD, size=16, face=BIG, fmt='@', **typed), sc.put(f'D{r}', name, CARD, size=13, **typed)
        pair = nth(ex['first'], i, 2)
        for t, (side, late, own, look) in enumerate((('E', 'J', 'N', 'P'), ('H', 'K', 'O', 'Q'))):
            hand = lambda ref: f'IF({ref}&""="","",IF(AND({count(ref, NAMES)}=1,{count(ref, *PLACES[code[0]])}=1),{ref}&"",NA()))'
            if code in FEEDS:
                sc.put(f'{late}{r}', None, CARD, size=13, **typed)
                sc.menu(f'{late}{r}', NAMES, why='Choose a team from the Teams tab.')
                sc.aside(f'{own}{r}', f'=IF({late}{r}&""<>"",{hand(f"{late}{r}")},U{ROW[FEEDS[code][t]]})')
                sc.put(f'{side}{r}', f'=IFERROR(IF({own}{r}="","To be decided",{own}{r}),"…")', INK, SMOKE, 16)
            else:
                sc.put(f'{side}{r}', pair[t], CARD, size=16, **typed)
                sc.menu(f'{side}{r}', NAMES, why='Choose a team from the Teams tab.')
                sc.aside(f'{own}{r}', f'={hand(f"{side}{r}")}')
            sc.aside(f'{look}{r}', f'={team(f"{own}{r}", LOOKS)}')
            sc.cloud(f'{side}{r}', f'${look}{r}')
        sc.aside(f'AA{r}', f'=IFERROR(N{r},"")'), sc.aside(f'AB{r}', f'=IFERROR(O{r},"")')
        twice = '+'.join(f'IF({own}{r}="",0,{count(f"{own}{r}", SIDES[code[0]])}-1)' for own in ('AA', 'AB'))
        won1, won2, running = f'Match!$Y${b}', f'Match!$Z${b}', f'Match!$AA${b}'
        sc.aside(f'Y{r}', f'=IF({twice}>0,NA(),IF({won1}+{won2}+{running}>0,IF(OR(N{r}="",O{r}=""),NA(),1),1))')
        sc.aside(f'R{r}', f'=IF(ISERROR(Y{r}),NA(),{won1})'), sc.aside(f'S{r}', f'=IF(ISERROR(Y{r}),NA(),{won2})')
        fin = f'Match!$M${b}'
        sc.aside(f'T{r}', f'=IF({fin}&""="","",IF({fin}&""="yes",IF(OR({running}>0,R{r}=S{r}),NA(),IF(R{r}>S{r},1,2)),NA()))')
        sc.aside(f'U{r}', f'=IF(T{r}="","",IF(T{r}=1,N{r},O{r}))')
        sc.aside(f'V{r}', f'={time_of(f"C{r}")}')
        for c, own in (('F', 'R'), ('G', 'S')):
            sc.put(f'{c}{r}', f'=IFERROR(IF(R{r}+S{r}=0,"",{own}{r}),"…")', '2E3A35', WHITE, 18, face=BIG)
        sc.when(f'F{r}', f'$T{r}=1', WHITE, INK), sc.when(f'G{r}', f'$T{r}=2', WHITE, INK)
        score = lambda own: f'IF(R{r}+S{r}=0,"",{own}{r})'
        sides = '&"|"&'.join(f'{cell(f"{own}{r}")}&"|"&{look}{r}&"|"&{score(pts)}' for own, look, pts in (('N', 'P', 'R'), ('O', 'Q', 'S')))
        end = f'T{r}&"|"&IF(AND(B{r}={NOW},T{r}=""),"now","")'
        sc.aside(f'W{r}', f'=IF(AND(V{r}="",N{r}="",O{r}=""),"",{cell(f"V{r}")}&"|"&{cell(f"D{r}")}&"|"&{sides}&"|"&{end}&CHAR(10))')
        sc.aside(f'X{r}', f'=B{r}&"|"&{cell(f"D{r}")}&"|"&{sides}&"|"&{end}')
        sc.when(f'B{r}', f'AND($B{r}={NOW},$T{r}="")', WHITE, INK)
        words = '""'
        for ref in ((f'J{r}', f'K{r}') if code in FEEDS else (f'E{r}', f'H{r}'))[::-1]:
            words = f'IF(AND({ref}&""<>"",{count(ref, NAMES)}<>1),{ref}&IF({count(ref, NAMES)}=0," is not in Teams"," is twice in Teams"),IF(AND({ref}&""<>"",{count(ref, *PLACES[code[0]])}>1),{ref}&" has two places in this round",{words}))'
        sc.aside(f'Z{r}', f'={words}')
        sc.check(f'M{r}', f'=IFERROR(IF(Z{r}<>"",Z{r},IF({twice}>0,"A team has two places in this round",IF(Match!$AC${b}<>"","Look at {code} in Match",IF(V{r}&D{r}="","","")))),"Type the time, the round or the team again")')
    sc.aside('AA3', '=IF(ISERROR(' + '&'.join(f'X{r}' for r in ROW.values()) + '),NA(),"")')
    sc.check('B12:K12', waits('$AA$3')), sc.tall({12: 20})
    sc.aside('AA2', '=' + '&'.join(f'IF(M{r}="",""," {code}")' for code, r in ROW.items()))
    # All that follows the match that is on, one under the other: it goes out together or not at all.
    on = lambda col: f'INDEX({col}{S5}:{col}{S11},MATCH({NOW},$B${S5}:$B${S11},0))'
    lines = ''.join(f'IF({NOW}="{code}",Match!$AB${b},' for code, b in BLOCK.items()) + 'NA()' + ')' * 7
    for i, value in enumerate((on('D'), on('V'), on('N'), on('P'), team('$AC$7', LISTS), on('O'), on('Q'), team('$AC$10', LISTS), lines, on('Y')), 5):
        sc.aside(f'AC{i}', f'=IF({NOW}="","",{value}&"")')
    sc.aside('AC4', '=IF(ISERROR(' + '&'.join(f'AC{i}' for i in range(5, 15)) + '),NA(),1)')
    sc.note('B13:H13', 'A winner moves on when its match has a yes under Finished, in Match.')

    # ---- Match: the match that is on, and six rows for each one, straight under each other ----
    mt = Tab(wb, 'Match', [3, 9, 27, *[13] * 9, 11, 48, 3, *[3] * 14], MN + 2, 21)
    mt.tall({1: 12, 2: 8, 3: 40, 4: 20, 5: 20})
    mt.put('B3:C3', 'MATCH ON NOW', None, INK, 24, 'right', BIG)
    mt.put('D3', said('On now'), CARD, size=24, face=BIG, **typed)
    mt.menu('D3', f'Schedule!$B${S5}:$B${S11}', why='Choose a match, such as S1.')
    mt.aside('P3', f'=IF(D3&""="","",IF({count("D3", f"Schedule!$B${S5}:$B${S11}")}=1,D3&"",NA()))')
    mt.put('E3:L3', '=IFERROR(IF(P3="","Choose the match",IF(NoaCG!$B$6="","To be decided",NoaCG!$B$6)&"  –  "&IF(NoaCG!$B$9="","To be decided",NoaCG!$B$9)),"…")', None, INK, 20, 'left', BIG)
    faults = '&'.join(f'IF($AC${b}="",""," {code}")' for code, b in BLOCK.items())
    mt.check('B4:N4', f'=IF(ISERROR(P3),"Choose a match from the list, such as S1. ","")&IF({faults}="",IF(OR(ISERROR(P3),NOT(ISERROR(Schedule!$AC$4))),"","This graphic waits. Look at"&IF(Schedule!$AA$2=""," the red words in Teams",Schedule!$AA$2&" in Schedule"&IF({CARDS_}="",""," and at the red words in Teams"))),"Red words to look at:"&{faults}&IF({CARDS_}="",""," and the red words in Teams"))')
    for i, c in enumerate(MAPS):
        mt.note(f'{c}5', i + 1, at='center')
    mt.note('M5', 'Finished', at='center')
    mt.ws.freeze_panes = 'D6'
    for n_, (code, b) in enumerate(BLOCK.items()):
        s, bg = ROW[code], (CARD, 'E8EFEA')[n_ % 2]
        end = b + 5
        mt.tall({b: 26})
        mt.put(f'B{b}:B{b + 2}', code, INK, WHITE, 22, face=BIG), mt.when(f'B{b}:B{b + 2}', f'$P$3="{code}"', 'FFC928', INK)
        for r, what in ((b, 'Map'), (b + 1, 'Pick, ban or decider'), (b + 2, 'Whose, 1 or 2'), (end, 'Winner, if the rounds do not tell')):
            mt.note(f'C{r}', what, 12, 'right')
        for t, (own, look, pts) in enumerate((('N', 'P', 'R'), ('O', 'Q', 'S'))):
            r = b + 3 + t
            mt.put(f'C{r}', f'="{t + 1}  "&IFERROR(IF(Schedule!{own}{s}="","To be decided",Schedule!{own}{s}),"…")', SMOKE, size=14, at='left'), mt.put(f'B{r}', f'=IFERROR(Schedule!{pts}{s},"…")', SMOKE, size=18, face=BIG)
            mt.cloud(f'B{r}:C{r}', f'Schedule!${look}${s}')
        for i, (c, h) in enumerate(zip(MAPS, HID)):
            m, k, y, p, q, w = (f'{c}{b + n}' for n in range(6))
            row = (*nth(ex['maps'].get(code, []), i, 5), *(None,) * 3)[:5]
            for ref, v in zip((m, k, y, p, q, w), row + (None,)):
                mt.put(ref, v, bg, size=16 if ref in (m, p, q) else 13, face=BIG if ref in (p, q) else None, **listed)
            # In the margin: what is wrong with a map, the side that won it, whether it is running, its line, its place.
            chk, won_, run, line, place = (f'{h}{b + n}' for n in range(5))
            if i == 0:      # one rule for all nine: the columns are relative
                all_nine = lambda first, last_=None: f'{first}:L{(last_ or first)[1:]}'
                mt.when(all_nine(m, w), f'{h}${b}<>""', 'F8C9CC', 'A01020')
                for ref, t, own in ((p, 1, won_), (q, 2, won_), (w, 1, w), (w, 2, w), (y, 1, y), (y, 2, y)):
                    mt.cloud(all_nine(ref), f'Schedule!${"PQ"[t - 1]}${s}', f',{own}&""="{t}"')
                mt.when(all_nine(m, k), f'{c}${b + 1}="ban"', SMOKE, '566A60')
            started = f'{m}&{k}&{y}&{p}&{q}&{w}<>""'
            side = lambda ref: f'OR({ref}&""="1",{ref}&""="2")'
            hi, lo = f'MAX({p},{q})', f'MIN({p},{q})'
            won = f'OR(AND({hi}=13,{lo}<=11),AND({hi}>13,MOD({hi}-13,3)=0,{hi}-{lo}>=2,{hi}-{lo}<=4))'
            mt.aside(chk, f'=IF(NOT({started}),"",IF(AND({k}&""<>"",NOT({one_of(k, KINDS)})),"choose pick, ban or decider",IF(AND({y}&""<>"",NOT({side(y)})),"whose it is, is 1 or 2",IF(AND({w}&""<>"",NOT({side(w)})),"the winner is 1 or 2",'
                          f'IF(AND({k}="ban",{p}&{q}&{w}<>""),"a ban has no rounds or winner",IF(AND(TRIM({m}&"")="",{k}&""<>"pick",{k}&""<>"decider"),"type the map",IF(({p}&""="")<>({q}&""=""),"type the rounds of both teams",IF({p}&""="","",IF(NOT(AND({whole(p)},{whole(q)})),"rounds are whole numbers",'
                          f'IF(AND({w}&""="",{hi}>13,OR({lo}<12,{hi}>16+3*INT(({lo}-12)/3))),"no map ends like that. Correct it, or choose the winner",""))))))))))')
            mt.aside(won_, f'=IF({chk}<>"",NA(),IF({k}="ban","",IF({w}&""<>"",VALUE({w}),IF({p}&""="","",IF({won},IF({p}>{q},1,2),"")))))')
            mt.aside(run, f'=IF({chk}<>"",NA(),IF(AND({p}&""<>"",{won_}=""),1,0))')
            mt.aside(place, f'=IF({started},COUNT($O{b + 4}:{chr(ord(h) - 1)}{b + 4})+1,"")')
            rounds = lambda ref: f'IF({k}="ban","",{ref}&"")'
            mt.aside(line, f'=IF({chk}<>"",NA(),IF({started},IF(TRIM({m}&"")="","Map "&{place},{cell(m)})&"|"&IF({k}&""="","pick",{k})&"|"&{y}&"|"&{rounds(p)}&"|"&{rounds(q)}&"|"&{won_}&CHAR(10),""))')
        mt.put(f'M{b}:M{end}', 'yes' if filled and code[0] == 'Q' else None, bg, size=20, face=BIG, **typed)
        mt.menu(f'M{b}', '"yes"', why='Choose yes, or leave it empty.')
        span = lambda n: f'P{b + n}:X{b + n}'
        for h, n in (('Y', 1), ('Z', 2)):
            mt.aside(f'{h}{b}', f'=SUMPRODUCT(({span(1)}={n})*1)')
        mt.aside(f'AA{b}', f'=SUM({span(2)})'), mt.aside(f'AB{b}', '=' + '&'.join(f'{h}{b + 3}' for h in HID))
        first = '""'
        for i, h in reversed(list(enumerate(HID, 1))):
            first = f'IF({h}{b}<>"","Map {i}: "&{h}{b},{first})'
        fin, sides = f'M{b}&""', f'OR(IFERROR(Schedule!$N${s}="",FALSE),IFERROR(Schedule!$O${s}="",FALSE))'
        # Somebody can still arrive, so the name is not to be typed: the match before has no yes yet.
        empty = '"A team is missing. Type it in Schedule"'
        for before, own in zip(FEEDS.get(code, ())[::-1], 'ON'):
            empty = f'IF(AND(NOT({there(f"Schedule!${own}${s}")}),{comes(before)}),"Waits for {before}: no yes under Finished",{empty})'
        mt.aside(f'AC{b}', f'=IF(SUMPRODUCT(({span(0)}<>"")*1)>0,{first},IF(AND({fin}<>"",{fin}<>"yes"),"Finished takes yes, or nothing",IF(AND(Y{b}+Z{b}+AA{b}>0,{sides}),{empty},'
                             f'IF({fin}="","",IF(AA{b}>0,"Finished, but a map has no winner yet",IF(Y{b}=Z{b},"Finished, but no team has won more maps",""))))))')
        # Nothing to correct here: it waits for a team.
        held = f'IF(ISERROR(Schedule!$N${s}),"Waits for {FEEDS[code][0]}",IF(ISERROR(Schedule!$O${s}),"Waits for {FEEDS[code][1]}",""))' if code in FEEDS else '""'
        held = f'IF(ISERROR(Schedule!$N${s}&Schedule!$O${s}),IF(IFERROR(Schedule!$Z${s}="",FALSE),{held if code in FEEDS else chr(34) * 2},"Look at the teams in Schedule"),"")'
        mt.note(f'N{b}', f'=Schedule!D{s}&IF($P$3="{code}"," (on now)","")', 13)
        mt.put(f'N{b + 1}:N{b + 3}', f'=IF(AC{b}<>"",AC{b},{held})', None, 'C00000', 12, 'left', wrap=True)
    for b in BLOCK.values():
        mt.menu(f'D{b}:L{b}', '"' + ','.join(POOL) + '"', strict=False)
        mt.menu(f'D{b + 1}:L{b + 1}', '"' + ','.join(KINDS) + '"')
        for r in (b + 2, b + 5):
            mt.menu(f'D{r}:L{r}', '"1,2"', why='1 is the upper team, 2 the lower one.')

    # ---- Line-ups: the match that is on ----
    li = Tab(wb, 'Line-ups', [3, *[17] * 6, 3], 12, 34)
    li.tall({1: 12, 3: 44, 10: 14, 11: 22})
    li.put('D2:E2', '=IFERROR(NoaCG!$B$4,"…")', INK, WHITE, 16)
    for t, (a, z, side) in enumerate((('B', 'D', 'left'), ('E', 'G', 'right'))):
        name = f'NoaCG!$B${(6, 9)[t]}'
        li.put(f'{a}3:{z}3', f'=IFERROR({name},"…")', SMOKE, size=28, at=side, face=BIG)
        for j in range(5):
            li.put(f'{a}{4 + j}:{z}{4 + j}', f'=IFERROR(IF({name}="","",INDEX({MEN},(SUMPRODUCT({same(NAMES, name)}*(ROW({NAMES})-3))-1)*5+{j + 1})),"…")', SMOKE, size=20, at=side)
        li.cloud(f'{a}3:{z}8', f'NoaCG!$B${(7, 10)[t]}')
    li.check('B10:G10', waits('NoaCG!$B$6')), li.tall({10: 20})
    li.note('B11:G11', 'This follows the match that is on. The players are typed in Teams.')

    # ---- Bracket ----
    br = Tab(wb, 'Bracket', [3, 22, 5, 3, 22, 5, 3, 24, 6, 3, 22, 5, 3, 22, 5, 3], 18, 24)
    br.tall({1: 12, 2: 46, 17: 12})
    br.put('E2:L2', said('Bracket title', 'Playoffs'), CARD, size=32, face=BIG, **typed)
    for code, (c, d, r) in {'Q1': ('B', 'C', 5), 'Q2': ('B', 'C', 14), 'S1': ('E', 'F', 9), 'F': ('H', 'I', 9), 'S2': ('K', 'L', 9), 'Q3': ('N', 'O', 5), 'Q4': ('N', 'O', 14)}.items():
        s = ROW[code]
        br.note(f'{c}{r - 1}:{d}{r - 1}', f'="{code}  "&Schedule!$D${s}')
        for t, (own, look, pts) in enumerate((('N', 'P', 'R'), ('O', 'Q', 'S'))):
            br.put(f'{c}{r + t}', f'=IFERROR(IF(Schedule!{own}{s}="","",Schedule!{own}{s}),"…")', SMOKE, size=16, at='left')
            br.put(f'{d}{r + t}', f'=IFERROR(IF(Schedule!R{s}+Schedule!S{s}=0,"",Schedule!{pts}{s}),"…")', SMOKE, size=16, face=BIG)
            br.cloud(f'{c}{r + t}:{d}{r + t}', f'Schedule!${look}${s}', f',Schedule!$T${s}<>{2 - t}')
    br.check('B17:O17', waits('Schedule!$AA$3')), br.tall({17: 20})
    br.note('B18:O18', 'Teams, scores and winners come from Schedule and Match.')

    # ---- Player ----
    py = Tab(wb, 'Player', [3, *[13] * 5, 3, 26, 26, *[3] * 4], 13, 30)
    py.tall({1: 12, 3: 10, 4: 48, 6: 10, 7: 10, 11: 10})
    py.paint('B2:F11', SMOKE), py.cloud('B2:F11', '$M$6')
    py.put('B2:D2', said('Player heading', 'Player of the match'), CARD, size=16, **typed)
    py.put('B4:F4', said('Player'), CARD, size=32, at='left', face=BIG, **typed)
    py.menu('B4:F4', MEN, strict=False)   # a stand-in is in no team
    py.put('B5:F5', '=IFERROR(M5,"…")', None, INK, 18, 'left'), py.cloud('B5:F5', '$M$6')
    py.note('H3:I3', 'Team, only for a stand-in or if two players share the name'), py.put('H4', None, CARD, size=16, **typed)
    py.menu('H4', NAMES, why='Choose a team from the Teams tab.')
    for r, what in zip((8, 9, 10), ('Kills', 'Deaths', 'Damage per round')):
        py.put(f'B{r}:D{r}', what, None, INK, 16, 'left'), py.cloud(f'B{r}:D{r}', '$M$6'), py.put(f'E{r}:F{r}', said(what), CARD, size=24, face=BIG, **typed)
    odd = '+'.join(f'IF(E{r}&""="",0,IF(ISNUMBER(E{r}),IF(E{r}>=0,0,1),1))' for r in (8, 9, 10))
    # How many have the name, and how many of them in the chosen team; then what is wrong.
    py.aside('M3', f'=SUMPRODUCT({same(MEN, "$B$4")}*1)'), py.aside('M7', f'=SUMPRODUCT({same(MEN, "$B$4")}*{same(MENS, "$H$4")})')
    py.aside('M4', f'=IF({odd}>0,"The three numbers are numbers, or empty",IF(B4&""="","",IF(H4&""<>"",IF({count("H4", NAMES)}<>1,H4&" is not in Teams",IF(AND(M3>0,M7=0),B4&" plays in another team. Choose it, or empty the team","")),'
                   'IF(M3=0,B4&" is not in Teams. A stand-in? Choose the team on the right",IF(M3>1,"Two players have this name. Choose the team on the right","")))))')
    py.aside('M5', f'=IF(M4<>"",NA(),IF(B4&""="","",IF(H4&""<>"",H4&"",INDEX({MENS},SUMPRODUCT({same(MEN, "$B$4")}*(ROW({MEN})-3)))&"")))')
    py.aside('M6', f'={team("M5", LOOKS)}')
    py.check('B12:I12', '=M4&IF(M4<>"","",IF(ISERROR(M6),"Correct the colour of the team in Teams",""))')
    py.note('B13:I13', '=IF(AND(M4="",M3=0,B4&""<>""),"Not in Teams: the name is shown as typed","The team and its colour follow the name. Leave any of the three numbers empty to hide it.")')

    # ---- Casters ----
    ca = Tab(wb, 'Casters', [3, 34, 6, 34, 3], 7, 30)
    ca.tall({1: 14, 2: 44, 4: 12})
    for i, c in enumerate('BD', 1):
        ca.put(f'{c}2', said(f'Caster {i}'), INK, WHITE, 28, face=BIG, **typed), ca.put(f'{c}3', said(f'Under caster {i}'), INK, 'FFC928', 15, **typed)
    ca.note('B5:D5', 'The second line is small, such as a social name. Leave the second name empty for one caster.')

    # ---- Champion ----
    ch = Tab(wb, 'Champion', [3, *[17] * 5, 3], 10, 30)
    ch.tall({1: 14, 4: 60, 5: 34, 8: 20})
    F = ROW['F']
    champ = f'Schedule!$U${F}'
    ch.aside('H1', f'={team(champ, LOOKS)}')
    ch.paint('B3:F7', SMOKE), ch.cloud('B3:F7', '$H$1')
    ch.put('C2:E2', '=Opening!$B$2&""', INK, WHITE, 16), ch.put('C3:E3', said('Champion heading', 'Champions'), CARD, size=20, **typed)
    ch.put('B4:F4', f'=IFERROR(IF({champ}="","To be decided",{champ}),"…")', SMOKE, size=44, face=BIG), ch.cloud('B4:F4', '$H$1')
    result = f'IF({champ}="","",MAX(Schedule!$R${F}:$S${F})&"\u2013"&MIN(Schedule!$R${F}:$S${F})&" against "&IF(Schedule!$T${F}=1,Schedule!$O${F},Schedule!$N${F}))'
    ch.aside('H2', f'={result}'), ch.aside('H3', f'={team(champ, LISTS)}'), ch.aside('H4', f'=IF(ISERROR({champ}&H1&H2&H3),NA(),1)')
    ch.check('B8:F8', waits('$H$4'))
    ch.put('B5:F5', f'=IFERROR({result},"…")', SMOKE, size=18), ch.cloud('B5:F5', '$H$1')
    for j, c in enumerate('BCDEF'):
        ch.put(f'{c}6', f'=IFERROR(IF({champ}="","",INDEX({MEN},(SUMPRODUCT({same(NAMES, champ)}*(ROW({NAMES})-3))-1)*5+{j + 1})),"")', INK, WHITE, 16)
    ch.note('B9:F9', 'The winner of the final, once it has a yes under Finished in Match.')

    # ---- What the graphics read ----
    follows = lambda i: f'=IF(ISERROR(Schedule!$AC$4),NA(),Schedule!$AC${i})'
    won = lambda value: f'=IF(ISERROR(Champion!$H$4),NA(),{value}&"")'
    his = lambda value: f'=IF(ISERROR(Player!$M$6),NA(),{value}&"")'
    plain = lambda ref: f'={ref}&""'
    rows = [
        ('Event', plain('Opening!$B$2')), ('Message', plain('Opening!$D$5')), *((name, follows(i)) for i, name in enumerate(('Round', 'Start time', 'Team 1', 'Colour 1', 'Players 1', 'Team 2', 'Colour 2', 'Players 2', 'Maps'), 5)),
        ('Schedule title', plain('Schedule!$B$2')), ('Schedule', '=' + '&'.join(f'Schedule!$W${r}' for r in ROW.values())),
        ('Bracket title', plain('Bracket!$E$2')), ('Bracket', '=' + '&CHAR(10)&'.join(f'Schedule!$X${r}' for r in ROW.values())),
        ('Player heading', plain('Player!$B$2')), ('Player', his('Player!$B$4')), ('Player team', his('Player!$M$5')), ('Player colour', his('Player!$M$6')),
        *((name, his(f'Player!$E${r}')) for name, r in (('Kills', 8), ('Deaths', 9), ('Damage per round', 10))),
        ('Caster 1', plain('Casters!$B$2')), ('Under caster 1', plain('Casters!$B$3')), ('Caster 2', plain('Casters!$D$2')), ('Under caster 2', plain('Casters!$D$3')),
        ('Champion heading', plain('Champion!$C$3')), ('Champion', won(champ)), ('Champion colour', won('Champion!$H$1')), ('Champion result', won('Champion!$H$2')), ('Champion players', won('Champion!$H$3')),
    ]
    workbook.noacg(wb, rows, HERE)
    return workbook.finish(wb, ['Start here', 'Opening', 'Teams', 'Schedule', 'Match', 'Line-ups', 'Bracket', 'Player', 'Casters', 'Champion', 'NoaCG'])


def check():
    """The failure cases of the spec, each typed into the filled example (or the empty workbook)."""
    usual, said = tried(build(True))
    assert not said, said
    best = {n: broken for n in ('Champion', 'Champion colour', 'Champion result', 'Champion players')}
    like_the_sample(usual, HERE, best)   # the example's final is still to come
    game = lambda change=None, filled=True: tried(build(filled), change)
    m = lambda code, n, *cells: {f'Match!{MAPS[n - 1]}{BLOCK[code] + i}': v for i, v in enumerate(cells)}      # the nth map of a match, from the top down
    yes = lambda code, v='yes': {f'Match!M{BLOCK[code]}': v}
    lists = {n: broken for n in ('Schedule', 'Bracket')}
    now = {n: broken for n in ('Round', 'Start time', 'Team 1', 'Colour 1', 'Players 1', 'Team 2', 'Colour 2', 'Players 2', 'Maps')}
    player = {n: broken for n in ('Player', 'Player team', 'Player colour', 'Kills', 'Deaths', 'Damage per round')}
    line = lambda got, code: next(x for x in got['Bracket'].split('\n') if x.startswith(code + '|'))

    # A map of the match that is on, started and not right: the lists and all that follows the match hold.
    for what, cells, words in (
        ('one side', ('Ancient', 'decider', None, 13), 'type the rounds of both teams'), ('the other side', ('Ancient', 'decider', None, None, 13), 'type the rounds of both teams'),
        ('nobody knows', ('Ancient', 'decider', None, '?', 13), 'rounds are whole numbers'), ('half a round', ('Ancient', 'decider', None, 12.5, 13), 'rounds are whole numbers'), ('below zero', ('Ancient', 'decider', None, -1, 13), 'rounds are whole numbers'),
        ('14-3', ('Ancient', 'decider', None, 14, 3), 'no map ends like that'), ('a wrong word', ('Ancient', 'veto'), 'choose pick, ban or decider'), ('a wrong chooser', ('Ancient', 'pick', 3), 'whose it is, is 1 or 2'),
        ('a wrong winner', ('Ancient', 'decider', None, None, None, 'x'), 'the winner is 1 or 2'), ('a ban with rounds', ('Ancient', 'ban', 1, 13, 5), 'a ban has no rounds'), ('a ban with a winner', ('Ancient', 'ban', 1, None, None, 2), 'a ban has no rounds'),
        *((f'{hi}-{lo}', ('Ancient', 'decider', None, lo, hi), 'no map ends like that') for hi, lo in ((14, 11), (15, 11), (17, 13), (17, 14), (20, 16))),
        ('a ban of nothing', (None, 'ban'), 'type the map'), ('only whose', (None, None, 1), 'type the map'), ('only rounds', (None, None, None, 13, 5), 'type the map'),
    ):
        got, said = game(m('S1', 7, *cells))
        expect(what, got, {**lists, **now}, usual)
        assert words in said[f'Match!N{BLOCK["S1"] + 1}'] and 'Map 7' in said[f'Match!N{BLOCK["S1"] + 1}'], said
        assert said['Match!B4'].endswith(' S1') and said['Schedule!M9'] == 'Look at S1 in Match' and all(' S1 in Schedule' in said[at] for at in ('Schedule!B12', 'Bracket!B17', 'Opening!B11', 'Line-ups!B10')), said
    # In another match only the lists hold.
    got, said = game(m('Q3', 3, 'Nuke', 'decider', None, 19, None))
    expect('an earlier match', got, lists, usual)
    assert said['Match!B4'].endswith(' Q3') and 'Opening!B11' not in said, said

    # Right as they are: a running score, no name, only a kind, a gap, a winner by hand against the rounds, a ban that was a pick.
    maps = lambda got: got['Maps'].split('\n')[6:-1]
    for cells, want, score in ((('Ancient', 'decider', None, 13, 12), 'Ancient|decider||13|12|', '1|'), (('Ancient', 'decider', None, 12, 12), 'Ancient|decider||12|12|', '1|'), (('Ancient', 'decider', None, 16, 14), 'Ancient|decider||16|14|1', '2|'), (('Ancient', 'decider', None, 15, 12), 'Ancient|decider||15|12|', '1|'), (('Ancient', 'decider', None, 16, 18), 'Ancient|decider||16|18|', '1|'), ((None, 'pick', None, 5, 13), 'Map 7|pick||5|13|2', '1|'),
                              ((None, 'decider'), 'Map 7|decider||||', '1|'), (('Map 7',), 'Map 7|pick||||', '1|'), (('A|B', 'pick', '2', 13, 5, 2), 'A/B|pick|2|13|5|2', '1|'), (('Ancient', 'decider', None, None, None, 1), 'Ancient|decider||||1', '2|')):
        got, said = game({**m('S1', 7, *[None] * 6), **m('S1', 7, *cells)})
        assert maps(got) == [want] and line(got, 'S1').startswith(f'S1|Semi-final|Night Shift|Orange|{score}') and not said, (cells, maps(got), line(got, 'S1'), said)
    got, said = game({**m('S1', 7, *[None] * 6), **m('S1', 9, 'Ancient', 'decider')})
    expect('a gap', got, {}, usual)
    got, said = game(m('S1', 1, 'Nuke', 'pick', 1, 13, 1))
    assert got['Maps'].startswith('Nuke|pick|1|13|1|1\nCache|ban|2|||\n') and not said, said

    # Finished: with a winner, with a listed map not played, level, without maps, with a running map, another word.
    got, said = game({**m('S1', 7, 'Ancient', 'decider', None, 13, 5), **yes('S1')})
    expect('finished', got, {'Maps': lambda v: v.endswith('Ancient|decider||13|5|1\n'), 'Schedule': lambda v: 'Night Shift|Orange|2|Paper Tigers|Blue|1|1|\n' in v and '21:00|Final|Night Shift|Orange||||||\n' in v, 'Bracket': lambda v: v.endswith('F|Final|Night Shift|Orange||||||')}, usual)
    assert not said, said
    got, said = game({**m('S1', 6, 'Dust II', 'pick', 2), **m('S1', 5, 'Anubis', 'pick', 1, 13, 5), **yes('S1')})
    assert line(got, 'S1').endswith('|1|') and not said, said
    for change, words in ((yes('S1'), 'no team has won more'), (yes('S2'), 'no team has won more'), ({**yes('S1'), **m('S1', 7, 'Ancient', 'decider', None, 9, 5)}, 'has no winner yet'), (yes('S1', 'no'), 'Finished takes yes')):
        got, said = game(change)
        expect(words, got, lists, None if 'running' in words or 'yet' in words else usual)
        assert any(words in v for v in said.values()), said

    # The champion, and the final in the making.
    final = {**m('S1', 7, 'Ancient', 'decider', None, 5, 13), **yes('S1'), **m('S2', 1, 'Nuke', None, None, 5, 13), **yes('S2'), **m('F', 1, 'Nuke', None, None, 13, 5), **m('F', 2, 'Train', None, None, 13, 5), 'Match!D3': 'F'}
    got, said = game({**final, **yes('F')})
    expect('the champion', got, {'Champion': 'Paper Tigers', 'Champion colour': 'Blue', 'Champion result': '2\u20130 against Hill Street', 'Champion players': 'Origami\nb1rch\nSanteri\nlowkey\nVance\n', 'Team 2': 'Hill Street'})
    assert not said, said
    got, said = game({**final, **yes('F'), **m('F', 2, 'Train', None, None, 14, 5)})
    expect('the final corrected', got, {**best, **lists, **now})
    got, said = game({**final, **yes('F', 'ye')})
    expect('a half word', got, {**best, **lists})
    # A quarter-final opened again while the semi-final has maps: held. Before it has any, its place is empty.
    got, said = game(yes('Q1', None))
    expect('opened again', got, {**lists, **now}, usual)
    assert said['Schedule!M9'] == 'Look at S1 in Match' and said[f'Match!N{BLOCK["S1"] + 1}'] == 'Waits for Q1: no yes under Finished', said
    got, said = game(yes('Q3', None))
    assert line(got, 'S2') == 'S2|Semi-final||||Hill Street|Red|||' and not said, said
    # A typing mistake there: it says which match it waits for, not that a team is missing.
    got, said = game(m('Q1', 1, 'Nuke', 'pick', 1, 14, 3))
    expect('waits for Q1', got, {**lists, **now}, usual)
    assert said[f'Match!N{BLOCK["S1"] + 1}'] == 'Waits for Q1' and said['Match!B4'].endswith('look at: Q1'), said
    got, said = game({'Teams!B4': 'Day Shift'})
    assert said[f'Match!N{BLOCK["Q1"] + 1}'] == 'Look at the teams in Schedule' and said[f'Match!N{BLOCK["S1"] + 1}'] == 'Waits for Q1', said
    # Its winner corrected: the results stay with the place.
    got, said = game({**m('Q1', 1, 'Nuke', 'pick', 1, 7, 13), **m('Q1', 2, 'Cache', 'pick', 2, 14, 16)})
    assert line(got, 'S1') == 'S1|Semi-final|Lowlight|Yellow|1|Paper Tigers|Blue|1||now' and got['Team 1'] == 'Lowlight' and not said, said

    # Match on now: a held one, none, another word, a small letter.
    got, said = game({'Match!D3': 'S2', **m('S2', 1, 'Nuke', 'pick', 1, 13)})
    expect('changed to a held match', got, {**lists, **now}, usual)
    got, said = game({'Match!D3': None})
    expect('no match on', got, {**{n: '' for n in now}, 'Schedule': lambda v: 'now' not in v, 'Bracket': lambda v: 'now' not in v}, usual)
    assert not said, said
    got, said = game({'Match!D3': 'S3'})
    expect('no such match', got, {**now, **lists}, usual)
    assert said['Match!B4'] == 'Choose a match from the list, such as S1. ' and said['Bracket!B17'].endswith('at the top of Match'), said
    got, said = game({'Match!D3': 'F'})
    expect('the empty final', got, {**{n: '' for n in now}, 'Round': 'Final', 'Start time': '21:00', 'Schedule': lambda v: v.endswith('||now\n'), 'Bracket': lambda v: v.endswith('||now')}, usual)
    got, said = game({'Match!D3': 'F', **m('F', 1, 'Nuke'), **m('F', 2, 'Cache')})
    assert got['Maps'] == 'Nuke|pick||||\nCache|pick||||\n' and not said, said

    # The names of the first round.
    for change, words, held in (
        ({'Teams!B4': 'Day Shift'}, 'Night Shift is not in Teams', {**lists, **now}), ({'Teams!F4': 'Lowlights'}, 'Lowlight is not in Teams', {**lists, **now}),
        ({'Schedule!E7': 'Night Shift'}, 'has two places in this round', {**lists, **now}), ({'Teams!H4': 'Night Shift'}, 'is twice in Teams', {**lists, **now}),
        ({'Schedule!K9': 'Night Shift'}, 'two places in this round', {**lists, **now}), ({'Schedule!J11': 'Nobody'}, 'Nobody is not in Teams', lists), ({'Schedule!J11': '?'}, '? is not in Teams', lists),
    ):
        got, said = game(change)
        expect(change, got, held, None if 'Teams!H4' in change else usual)
        assert any(words in str(v) for at, v in said.items() if at.startswith('Schedule!M')), (change, said)
    got, said = game({'Schedule!K9': 'Corner Shop'})
    assert line(got, 'S1') == 'S1|Semi-final|Night Shift|Orange|1|Corner Shop|Green|1||now' and got['Team 2'] == 'Corner Shop' and got['Players 2'].startswith('Biscuit\n') and not said, said
    got, said = game({'Teams!B4': 1337, 'Schedule!E5': '1337', 'Teams!B5': '<MVP>*?', 'Teams!D4': 'Ro*k|?~', 'Schedule!H6': 'Ro*k|?~', 'Player!B4': '<MVP>*?', 'Schedule!C9': datetime.time(9, 5)})
    expect('signs', got, {'Team 1': '1337', 'Players 1': lambda v: v.startswith('<MVP>*?\n'), 'Team 2': 'Ro*k|?~', 'Colour 2': 'Blue', 'Start time': '09:05', 'Player': '<MVP>*?', 'Player team': '1337', 'Bracket': lambda v: 'S1|Semi-final|1337|Orange|1|Ro*k/?~|Blue|1||now' in v})
    assert not said, said
    got, said = game({'Teams!B10': 'Pink', 'Teams!D10': 'Mauve'})
    expect('a colour', got, {**{n: broken for n in lists}, **now, **player})
    assert said['Teams!D11'] == 'Choose a colour from the list' and said['Match!B4'] == 'This graphic waits. Look at the red words in Teams', said
    got, said = game({'Teams!B10': 'Pink'})
    assert got['Colour 1'] == 'Pink' and not said, said

    # Six, four and two teams to start.
    small = {f'Teams!{c}{r}': n for (c, r), n in zip(CARDS, 'ABCDEF')}
    got, said = game({**small, 'Schedule!J9': 'A', 'Schedule!K9': 'B', 'Schedule!J10': 'C', 'Schedule!K10': 'D', **m('S1', 1, 'Nuke', None, None, 13, 1), **yes('S1'), 'Match!D3': 'F'}, False)
    assert line(got, 'S1') == 'S1|Semi-final|A|Orange|1|B|Blue|0|1|' and line(got, 'F') == 'F|Final|A|Orange||||||now' and got['Team 1'] == 'A' and not said, (got, said)
    got, said = game({**small, 'Schedule!J11': 'A', 'Schedule!K11': 'B', **m('F', 1, None, 'pick', None, None, None, 2), **yes('F')}, False)
    assert got['Champion'] == 'B' and got['Champion result'] == '1\u20130 against A' and not said, (got, said)
    got, said = game({**small, 'Schedule!E6': 'C', 'Schedule!H6': 'D', 'Schedule!J9': 'A', 'Schedule!E7': 'E', 'Schedule!H7': 'F', 'Schedule!K10': 'B', **m('Q2', 1, 'Nuke', None, None, 5, 13), **yes('Q2')}, False)
    assert line(got, 'S1') == 'S1|Semi-final|A|Orange||D|Green|||' and line(got, 'S2') == 'S2|Semi-final||||B|Blue|||' and not said, (got, said)
    got, said = game({**small, 'Schedule!E5': 'A', **yes('Q1')}, False)
    expect('nobody to play', got, lists)

    # The player of the match: unknown, a stand-in, a team left from the last one, a name in two teams, numbers.
    for change, words in (({'Player!B4': 'Nobody'}, 'A stand-in?'), ({'Player!B4': 'mosk', 'Player!H4': 'Paper Tigers'}, 'plays in another team'), ({'Teams!F5': 'Origami'}, 'Two players have this name'), ({'Player!H4': 'Nobody'}, 'Nobody is not in Teams'),
                          ({'Player!E8': '?'}, 'The three numbers'), ({'Player!E10': -4}, 'The three numbers'), ({'Teams!D4': 'Tigers', 'Schedule!H6': 'Tigers', 'Player!H4': 'Paper Tigers'}, 'Paper Tigers is not in Teams')):
        got, said = game(change)
        expect(change, got, player)
        assert words in said['Player!B12'], said
    for change, team_, look in (({'Player!B4': 'Nobody', 'Player!H4': 'Lowlight'}, 'Lowlight', 'Yellow'), ({'Teams!F5': 'Origami', 'Player!H4': 'Lowlight'}, 'Lowlight', 'Yellow'), ({'Player!B4': 'mosk'}, 'Night Shift', 'Orange')):
        got, said = game(change)
        assert (got['Player team'], got['Player colour']) == (team_, look) and not said, (change, got, said)
    got, said = game({'Player!B4': None, 'Player!E8': None, 'Player!E9': None, 'Player!E10': None})
    expect('no player', got, {n: '' for n in player}, usual)

    # Broken formulas and names: errors, never empty texts.
    got, said = game({'Schedule!R9': '=1/0', 'Champion!H1': '=1/0', 'Player!M5': '=1/0'})
    expect('broken', got, {**lists, **best, **player}, usual)
    got, said = game({'Teams!B5': '=1/0', 'Schedule!E7': '=1/0'})     # Excel reads "-Smith" as a formula
    expect('a broken name', got, {**lists, **now, **player}, usual)
    assert said['Teams!B11'] == 'Type the red name again' and said['Schedule!M7'].startswith('Type the time'), said
    got, said = game({'Teams!B4': '=1/0'})
    expect('a broken team', got, {**lists, **now, **player}, usual)
    assert [k for k in said if k[:5] == 'Teams'] == ['Teams!B11'] and all(said[f'{at}'].endswith('at the red words in Teams') for at in ('Opening!B11', 'Schedule!B12', 'Line-ups!B10', 'Bracket!B17')) and 'the red words in Teams' in said['Match!B4'], said
    # Alone in a quarter-final nobody can win, so a yes there is not what is missing.
    got, said = game({'Schedule!H5': None, **m('Q1', 1, *(None,) * 6), **m('Q1', 2, *(None,) * 6), f'Match!M{BLOCK["Q1"]}': None})
    assert said[f'Match!N{BLOCK["S1"] + 1}'] == 'A team is missing. Type it in Schedule', said

    # The next event: the ranges that Start here names are cells to type in, and emptied they read as the empty workbook.
    empty, said = game(filled=False)
    kept = {k for k, v in empty.items() if v}
    assert not said and kept == {'Message', 'Schedule title', 'Bracket title', 'Bracket', 'Player heading', 'Champion heading'}, (said, kept)
    emptied = workbook.cleared(build(True), NEXT)
    got, said = game({**{f'Match!M{b}': 'yes' for b in BLOCK.values()}, **emptied})
    expect('emptied', got, {n: empty[n] for n in usual if n not in ('Event', 'Schedule title', 'Bracket title') and not n.startswith(('Caster', 'Under'))})
    assert not said, said
    got, said = game({**emptied, 'Teams!B4': 'New', 'Teams!D4': 'Newer', 'Schedule!E5': 'New', 'Schedule!H5': 'Newer', 'Match!D3': 'Q1', **m('Q1', 1, 'Nuke', None, None, 3, 2)})
    expect('the next event', got, {'Maps': 'Nuke|pick||3|2|\n', 'Team 1': 'New', 'Players 1': '', 'Champion': '', 'Player': ''})
    assert not said, said


if __name__ == '__main__':
    check()
    workbook.save(build(True), OUT / 'squad-sheet-example.xlsx')
    workbook.save(build(False), OUT / 'squad-sheet-empty.xlsx')

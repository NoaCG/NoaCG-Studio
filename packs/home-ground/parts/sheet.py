"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/home-ground/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)

A tab for each graphic, drawn like it. A fact is typed once, in a cell with a dashed edge; the
NoaCG tab is what the graphics read (docs/work-specs/type-on-graphic/spec.md, "The workbook").
"""
import datetime, pathlib, sys
from openpyxl import Workbook

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))
sys.dont_write_bytecode = True   # nothing to clean up beside the packs
import workbook
from workbook import Shown, broken, cell, clock, exact, expect, found, like_the_sample, same, tried

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent
INK, PAPER, SHADE, WHITE, CARD, RED = '1D1A16', 'F5EBD7', 'E9DABD', 'FFF8EA', 'FFFDF8', 'D92B22'
GRASS, PLACE = ('33804F', '3B8A57'), '5BA873'   # the pitch, and a place on it to type in
# A kit's cloth: its first colour, the letters on it, and its second colour (common.js).
CLOTH = {'Red': ('D63427', WHITE, WHITE), 'Claret': ('7C1D3F', WHITE, '8CC7E6'), 'Orange': ('EE6F1F', INK, INK), 'Yellow': ('F5BD1F', INK, '1F4A9C'), 'Green': ('13774B', WHITE, WHITE),
         'Sky': ('74BFE3', '17335F', '17335F'), 'Blue': ('1F4A9C', WHITE, WHITE), 'Violet': ('5E3B92', WHITE, 'F5BD1F'), 'Black': ('2A2622', WHITE, WHITE), 'White': (WHITE, INK, INK)}
COLOURS, KITS = list(CLOTH), ['Plain', 'Stripes', 'Hoops', 'Halves', 'Sash', 'Checks']
HOW, CARD_KINDS = ('Penalty', 'Own goal'), ('Yellow', 'Second yellow', 'Red')
BIG, TEXT = 'Arial Black', 'Arial Narrow'  # both come with Excel
PLAYERS, GOALS, CARDS, SUBS, CLUBS, STATS, LINES = 26, 20, 20, 20, 20, 6, 5
P0, G0, C0, STAT0 = 4, 11, 5, 14   # first rows of the lists; Card and Substitution begin where Goal does
PITCH, MEN = (2, 22), 1 + LINES * 5   # where each team's pitch begins, and the places on it
PL, GL, AL, UL, CL = P0 + PLAYERS - 1, G0 + GOALS - 1, G0 + CARDS - 1, G0 + SUBS - 1, C0 + CLUBS - 1

# Margin columns. On the pitch: a number, its name or what is wrong with it, its line for the graphic. In
# the lists: whose side a row is, the row's number, and the side again once the row is right.
SPOT = ('L', 'M', 'N'), ('O', 'P', 'Q')
SIDE, KEY, DONE, CHECK = 'L', 'N', 'V', {'Goal': 'K', 'Card': 'H', 'Substitution': 'H'}

EXAMPLE = {
    'game': {'Event name': 'Harbour League', 'Kick-off time': '15:00', 'Commentator 1': 'Ida Falk', 'Commentator 2': 'Joel Marsh', 'Score title': 'Full time', 'Table title': 'Harbour League', 'Board minutes': 4},
    'teams': [('Quayside Rovers', 'QUA', 'Red', 'Stripes', 'Marta Quill'), ('Linden Park', 'LIN', 'Sky', 'Sash', 'Henrik Dahl')],
    'players': [
        [(1, 'Oskar Blom'), (2, 'Nico Farrell'), (5, 'Tomas Brandt'), (4, 'Idris Cole'), (3, 'Rui Marques'), (6, 'Emil Sand'), (8, 'Mateo Rinaldi'), (10, 'Jules Ferrand'), (7, 'Kofi Adu'), (9, 'Daniel Okoro'), (11, 'Leon Vik'),
         (12, 'Ivo Kral'), (14, 'Ben Asher'), (16, 'Luka Peri\u0107'), (18, 'Theo Marsh'), (19, 'Amadou Ba'), (20, 'Jonas Falk'), (23, 'Owen Pike')],
        [(1, 'Marek Sobol'), (22, 'Finn Doyle'), (4, 'Andr\u00e9 Lopes'), (15, 'Stefan Weiss'), (3, 'Hugo Lind'), (8, 'Samir Haddad'), (6, 'Callum Reid'), (7, 'Eero Salo'), (10, 'Pablo Ibarra'), (17, 'Milan Kova\u010d'), (9, 'Victor Nystr\u00f6m'),
         (13, 'Piotr Zych'), (5, 'Lars Holm'), (11, 'Dion Baker'), (14, 'Rafael Pinto'), (18, 'Kai Ueda'), (21, 'Noah Grant'), (25, 'Aleksi Niemi')]],
    # Where the eleven stand: the goalkeeper, then five lines from the back, each from the team's left to its right.
    'pitch': [(1, (3, 4, None, 5, 2), (), (10, None, 8, None, 6), (), (11, None, 9, None, 7)),
              (1, (3, 15, None, 4, 22), (None, 6, None, 8, None), (17, None, 10, None, 7), (), (None, None, 9, None, None))],
    'goals': [('18', 1, None, 9, 7), ('41', 2, 'Penalty', 9, None), ('67', 1, None, 9, 10)],
    'cards': [('33', 1, 6, 'Yellow', 'Foul'), ('54', 2, 4, 'Yellow', 'Holding')],
    'subs': [('62', 2, 10, 14), ('71', 1, 7, 18)],
    'stats': [('Possession', '56%', '44%'), ('Shots', 11, 7), ('Shots on target', 5, 3), ('Corners', 6, 2), ('Fouls', 8, 12)],
    'kicks': [('goal', 'goal'), ('miss', 'goal'), ('goal', 'miss'), ('goal', None)],
    'shown': ('Player of the match', 1, 10),
    'numbers': [('Assists', 1), ('Passes', 58), ('Distance', '10.4 km')],
    'table': [('Copper Hill', 10, 2, 2, 31, 14), ('East Harbour', 8, 3, 3, 25, 17), ('Linden Park', 7, 4, 3, 24, 16), ('Mill Lane', 4, 4, 6, 17, 22), ('North Common', 2, 4, 8, 13, 27), ('Old Quarry', 1, 3, 10, 9, 34), ('Quayside Rovers', 9, 3, 2, 28, 12), ('Stonebridge', 6, 3, 5, 20, 19)],
}
# What is emptied for the next match, as Start here and HOW-TO.md say it.
NEXT_GAME = [
    ('Goal', f'B{G0}:F{GL}', 'I6'), ('Card', f'B{G0}:F{AL}', 'F6'), ('Substitution', f'B{G0}:E{UL}', 'F6'), ('Added time', 'C2:C3'),
    ('Score and numbers', f'B{STAT0}:H{STAT0 + STATS - 1}'), ('Penalty shoot-out', 'C4:L5', 'C7:L8'), ('Player', 'C12:D12', 'G12:H12', 'K7:L11'),
    ('Line-ups', *(f'{a}{r}:{z}{r + 1}' for top in PITCH for a, z, r in [('E', 'I', top + 3 * i) for i in range(LINES)] + [('G', 'G', top + 15)]), *(f'C{top + 17}' for top in PITCH), *(f'K{top + 4}' for top in PITCH)),
    ('Players', f'B{P0}:C{PL}', f'F{P0}:G{PL}'),
]
T1, T2, S1, S2 = 'Opening!$B$10', 'Opening!$J$10', 'Opening!$E$14', 'Opening!$N$14'
C1, C2, K1, K2 = 'Opening!$E$15', 'Opening!$N$15', 'Opening!$E$16', 'Opening!$N$16'
SAME = f'AND({C1}={C2},{C1}<>"")'
AT = {'Word': 'Goal!$E$6', 'Penalty': 'Goal!$E$7', 'Own goal': 'Goal!$I$7', 'pen.': "'Score and numbers'!$L$5", 'OG': "'Score and numbers'!$L$6"}


def side_of(ref):
    return workbook.side_of(ref, T1, T2)


def keys(team):
    """The numbers of a team's players. One that stands there twice is nobody's."""
    return f'Players!${"JK"[team - 1]}${P0}:${"JK"[team - 1]}${PL}'


def player(team, number):
    """The name of a shirt number in team 1 or 2, or an empty text."""
    one = lambda t: found(number, keys(t), f'Players!${"CG"[t - 1]}${P0}:${"CG"[t - 1]}${PL}')
    return f'IF(OR({number}&""="",{team}&""=""),"",IF({team}=1,{one(1)},{one(2)}))'


def one_of(ref, names):
    return f'SUMPRODUCT(({{{";".join(chr(34) + n + chr(34) for n in names)}}}={ref})*1)>0'


def minute(ref):
    """The minute without a mark after it: the graphics write their own."""
    out = f'{ref}&""'
    for mark in "'’′ ":
        out = f'SUBSTITUTE({out},"{mark}","")'
    return out


def is_minute(ref):
    """Digits, or 45+2. A time or a date the program made of it is a part of a day or a large number."""
    m = minute(ref)
    whole = f'VALUE(SUBSTITUTE({m},"+",""))'
    return f'IF(ISNUMBER({whole}),IF(ISNUMBER(VALUE(LEFT({m},1)))*ISNUMBER(VALUE(RIGHT({m},1))),AND({whole}>=1,{whole}<13100,{whole}=INT({whole}),LEN({m})-LEN(SUBSTITUTE({m},"+",""))<2),FALSE),FALSE)'


class Tab(workbook.Tab):
    ground, ink, dim, soft, mark, big, text = PAPER, INK, '7B6D57', 'C9B78F', 'D63427', BIG, TEXT

    def teams(self):
        """The names of both teams in the margin, then the first and the second colour each plays in."""
        away = lambda one, two: f'IF({SAME},IF({C2}="White","{one}",{two}),'
        for r, f in enumerate((f'={T1}&""', f'={T2}&""', f'={C1}&""', f'={away("Black", chr(34) + "White" + chr(34))}{C2}&"")', f'={C1}&"2"', f'={away("Black2", C2)}{C2}&"2")'), 1):
            self.aside(f'A{r}', f)

    def cloth(self, ref, colour, only=''):
        """The colour a team plays in on these cells, from the cell that names it."""
        for name, (bg, fg, _) in CLOTH.items():
            self.when(ref, f'AND({colour}="{name}"{only})', bg, fg)

    def weave(self, ref, kit, first, second, rules=None):
        """The pattern of a kit, a colour in each cell: every cell holds the name of its own."""
        rows = self.ws[ref]
        h, w = len(rows), len(rows[0])
        for i, row in enumerate(rows):
            for j, c in enumerate(row):
                there = [name for name, yes in (('Stripes', j % 2), ('Hoops', i % 2), ('Halves', j >= w / 2), ('Sash', abs((j + .5) / w - (i + .5) / h) < .24), ('Checks', (i + j) % 2)) if yes]
                self.aside(c.coordinate, f'=IF({one_of(kit, there)},{second},{first})' if there else f'={first}')
        at = rows[0][0].coordinate
        for name, (bg, _, two) in CLOTH.items():
            self.when(rules or ref, f'{at}="{name}"', bg, bg), self.when(rules or ref, f'{at}="{name}2"', two, two)


def shape(t):
    """The formation, counted from the pitch: the lines with somebody on them, from the back."""
    counts = [f"COUNTA(E{PITCH[t] + 12 - 3 * n}:I{PITCH[t] + 12 - 3 * n})" for n in range(LINES)]
    return 'MID(' + '&'.join(f'IF({c}=0,"","-"&{c})' for c in counts) + ',2,20)'


def build(filled):
    wb = Workbook()
    wb.remove(wb.active)
    ex = EXAMPLE if filled else {**{k: [] for k in EXAMPLE}, 'game': {}, 'players': [[], []], 'pitch': [(None, *[()] * LINES)] * 2, 'teams': [(None, None, 'Red', 'Plain', None), (None, None, 'Blue', 'Plain', None)], 'shown': ('Player of the match', None, None), 'stats': [(w, None, None) for w in ('Possession', 'Shots', 'Shots on target', 'Corners', 'Fouls')]}
    game = lambda what, usual=None: ex['game'].get(what, usual)
    typed, listed = dict(typed=True), dict(row=True)
    none = lambda i, rows, n: rows[i] if i < len(rows) else (None,) * n

    # ---- Start here ----
    st = Tab(wb, 'Start here', [3, 120, 3], 40, 22)
    text = [
        ('Home Ground', 2), ('Each tab looks like one graphic. Type where the value shows.', 1),
        ('Cells with a dashed edge are yours. Everything else is worked out for you.', 0),
        ('', 0), ('Before the match', 1),
        ('1. Opening: the two teams, their short names, colours and kits, the event and the kick-off time.', 0),
        ('2. Players: shirt numbers and names.', 0),
        ('3. Line-ups: a shirt number where each player stands on the pitch. The names, the formation and the substitutes follow.', 0),
        ('4. Commentators, and League table if you want to show it.', 0),
        ('', 0), ('During the match', 1),
        ('The score, the clock, the added time and the red cards in the corner are buttons in NoaCG. They are not in this file.', 0),
        ('1. Goal, Card and Substitution: a row for each, with shirt numbers. The graphic shows the newest.', 0),
        ('2. Added time: the minutes on the board.', 0),
        ('3. Score and numbers: the title, such as Half-time, and up to six rows of numbers.', 0),
        ('4. Penalty shoot-out: goal or miss for each kick. Player: the shirt number to show.', 0),
        ('Save the file after each change. What you save goes to the graphics, also to one that is on air.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('In Chrome or Edge, press "Make my sheet" in the Data tab of NoaCG. It saves a new, filled example and connects every graphic to it. If this file came that way, it is connected already. A file that you filled in yourself is connected like this:', 0),
        ('Excel, without it: save and close this file. In NoaCG select the first graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Open the file in Excel again, turn AutoSave off and press Ctrl+S after each change.', 0),
        ('Google Sheets: upload this file to Google Drive, open it as a Google Sheet, share it as "Anyone with the link", open the NoaCG tab and copy the address. In NoaCG select the first graphic, press "Connect data" and paste the address.', 0),
        ('Then press "Fill more graphics" in the Data tab. It connects the others to the same file. Tick Score and clock too.', 0),
        ('', 0), ('The next match', 1),
        ('Empty this same file, so the graphics stay connected. Drag over the cells with a dashed edge and press Delete. Save before you type the new match:', 0),
        (f'Goal: B{G0} to F{GL}, and Goal to show. Card: B{G0} to F{AL}, and Card to show. Substitution: B{G0} to E{UL}, and the one to show. Added time: C2. Score and numbers: B{STAT0} to H{STAT0 + STATS - 1}, and type the new title.', 0),
        ('Penalty shoot-out: C4 to L5 and C7 to L8. Player: both numbers, and K7 to L11. Type the new kick-off time in Opening.', 0),
        (f'Line-ups: the numbers on the pitch, a line at a time without the names under them: E2 to I3, E5 to I6, E8 to I9, E11 to I12, E14 to I15 and G17. Then the coach and the yes for fewer than eleven. Team 2 the same, from E22. For new teams also Players: B{P0} to C{PL} and F{P0} to G{PL}, and type over Opening.', 0),
        ('', 0), ('Good to know', 1),
        ('Red words say what to correct. Until then the graphics keep what they had.', 0),
        ('Do not change a number in Players once it stands in Goal, Card or Substitution.', 0),
        ('An own goal: type the team that gets the goal, pick Own goal, then type the number of the player who scored it.', 0),
        ('A scorer you do not know yet: type Unknown for the number. A card for a coach: type Coach. A minute in added time: 45+2.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for r, (words, big) in enumerate(text, 2):
        st.put(f'B{r}', words, None, INK, {0: 12, 1: 14, 2: 30}[big], 'left', BIG if big else TEXT, False, wrap=True)
        st.tall({r: {0: 20 if len(words) < 150 else 38 if len(words) < 290 else 56, 1: 28, 2: 54}[big] if words else 10})

    # ---- Opening: the two kits, the circle and the names ----
    op = Tab(wb, 'Opening', [3, *[9] * 6, *[11] * 3, *[9] * 6, 3], 18, 26)
    op.teams()
    op.tall({1: 12, 9: 8, 10: 34, 11: 34, 12: 10, 13: 12, 14: 28, 15: 28, 16: 28, 17: 22, 18: 22})
    op.weave('B2:G8', K1, '$A$3', '$A$5'), op.weave('K2:P8', K2, '$A$4', '$A$6')
    op.paint('H2:J8', PAPER), op.paint('B9:P9', INK)
    op.put('H3:J3', game('Message', 'Kick-off'), CARD, size=20, **typed)
    op.put('H4:J5', game('Kick-off time'), CARD, 'D63427', 30, face=BIG, fmt='@', **typed)
    op.put('H7:J7', game('Event name'), CARD, size=18, **typed)
    op.put('B10:H11', ex['teams'][0][0], CARD, size=32, at='left', face=BIG, **typed), op.put('J10:P11', ex['teams'][1][0], CARD, size=32, at='right', face=BIG, **typed)
    op.paint('B12:H12', INK), op.cloth('B12:H12', '$A$3'), op.paint('J12:P12', INK), op.cloth('J12:P12', '$A$4')
    for t, (a, b, c, d, z) in enumerate(('BDEGH', 'KMNPP')):
        for r, what, v in zip((14, 15, 16), ('Short name', 'Colour', 'Kit'), ex['teams'][t][1:4]):
            op.note(f'{a}{r}:{b}{r}', what, 13, 'right'), op.put(f'{c}{r}:{d}{r}', v, CARD, size=16, **typed)
        op.menu(f'{c}15', '"' + ','.join(COLOURS) + '"'), op.menu(f'{c}16', '"' + ','.join(KITS) + '"')
        more = f'IF(AND(B10<>"",{same(T1, T2)}),"Both teams have the same name",IF(AND(E15=N15,E15<>""),"Same colour as the other team: shown in "&IF(N15="White","black","white"),""))' if t else '""'
        op.check(f'{a}17:{z}17', f'=IF(AND({c}15<>"",NOT({one_of(f"{c}15", COLOURS)})),"Choose a colour from the list",IF(AND({c}16<>"",NOT({one_of(f"{c}16", KITS)})),"Choose a kit from the list",{more}))')
    op.note('B18:P18', 'Leave the time empty to hide it. Keep the short names to three letters: they stand on the score bug.')

    # ---- Players ----
    pl = Tab(wb, 'Players', [3, 9, 32, 30, 4, 9, 32, 30, 3, *[3] * 6], PL + 1)
    pl.teams()
    pl.tall({1: 10, 2: 40, 3: 20})
    for t, (n, name, chk, key, sub, nth_) in enumerate((('B', 'C', 'D', 'J', 'L', 'N'), ('F', 'G', 'H', 'K', 'M', 'O'))):
        pl.put(f'{n}2:{name}2', f'=IF(A{t + 1}="","Team {t + 1}",A{t + 1})', INK, WHITE, 22, 'left', BIG)
        pl.cloth(f'{n}2:{name}2', f'$A${t + 3}')
        pl.note(f'{n}3', 'Number', 12, 'center'), pl.note(f'{name}3', 'Name', 12)
        for i in range(PLAYERS):
            r = i + P0
            number, who = none(i, ex['players'][t], 2)
            pl.put(f'{n}{r}', number, CARD, size=16, **listed), pl.put(f'{name}{r}', who, CARD, size=14, at='left', **listed)
            pl.check(f'{chk}{r}', f'=IF(AND({n}{r}<>"",SUMPRODUCT({same(f"${n}${P0}:${n}${PL}", f"{n}{r}")}*1)>1),"This number is here twice",IF(AND({n}{r}<>"",{name}{r}=""),"The name is missing",IF(AND({n}{r}="",{name}{r}<>""),"The number is missing","")))')
            pl.aside(f'{key}{r}', f'=IF({chk}{r}="",{n}{r}&"","")')
            # A substitute is a player who does not stand on the pitch.
            pl.aside(f'{sub}{r}', f'=IF({n}{r}&{name}{r}="","",IF({chk}{r}<>"",NA(),IF(SUMPRODUCT((\'Line-ups\'!${SPOT[t][0]}$2:${SPOT[t][0]}${1 + MEN}={n}{r}&"")*1)>0,"",{cell(f"{n}{r}")}&"|"&{cell(f"{name}{r}")}&CHAR(10))))')
            pl.aside(f'{nth_}{r}', f'=IF(ISERROR({sub}{r}),"",IF({sub}{r}="","",1+COUNT({nth_}${P0 - 1}:{nth_}{r - 1})))')
    pl.ws.freeze_panes = 'A4'

    # ---- Line-ups: a pitch for each team, with the numbers typed where the players stand ----
    li = Tab(wb, 'Line-ups', [3, 7, 25, 3, *[17] * 5, 3, 46, *[3] * 6], PITCH[1] + 19, 19)
    li.teams()
    li.tall({1: 10, PITCH[1] - 1: 26})
    for t, top in enumerate(PITCH):
        ref, said, line = SPOT[t]
        stand = [(3, 5)] + [(5 - k, n) for n in range(LINES) for k in range(5)]
        men, end = f'{ref}$2:{ref}${1 + MEN}', top + 17
        li.put(f'B{top}:C{top + 1}', f'=IF(A{t + 1}="","Team {t + 1}",A{t + 1})', PAPER, INK, 22, 'left', BIG)
        li.put(f'B{top + 2}:C{top + 2}', f'={shape(t)}', INK, WHITE, 14), li.cloth(f'B{top + 2}:C{top + 2}', f'$A${t + 3}')
        li.put(f'B{top + 3}:C{top + 3}', 'Substitutes' if t == 0 else "=B5&\"\"", None if t else CARD, Tab.dim, 12, 'left', bold=False, **({} if t else typed))
        for i in range(12):
            r, key = top + 4 + i, 'NO'[t]
            for col, name in (('B', 'BF'[t]), ('C', 'CG'[t])):
                li.put(f'{col}{r}', f'=IFERROR(INDEX(Players!${name}${P0}:${name}${PL},MATCH({i + 1},Players!${key}${P0}:${key}${PL},0))&"","")', None, INK, 12, 'left')
        li.put(f'B{end - 1}:C{end - 1}', 'Coach' if t == 0 else "=B18&\"\"", None if t else CARD, Tab.dim, 12, 'left', bold=False, **({} if t else typed))
        li.put(f'B{end}', None), li.put(f'C{end}', ex['teams'][t][4], CARD, size=14, at='left', **typed)
        for n in range(LINES + 1):
            li.paint(f'E{end - 2 - 3 * n}:I{end - 3 * n}', GRASS[n % 2])
        at = lambda n: end - 2 - 3 * n     # the first row of the nth line from the back
        starts = [(ex['pitch'][t][0], 'G', 0)] + [(ex['pitch'][t][n + 1][4 - k] if ex['pitch'][t][n + 1] else None, 'IHGFE'[k], n + 1) for n in range(LINES) for k in range(5)]
        for i, (number, col, n) in enumerate(starts):
            r, m = at(n), i + 2
            li.put(f'{col}{r}:{col}{r + 1}', number, PLACE, WHITE, 18, face=BIG, **typed)
            li.put(f'{col}{r + 2}', f'={said}{m}', None, INK, 12)
            li.aside(f'{ref}{m}', f'={col}{r}&""')
            li.aside(f'{said}{m}', f'=IF({ref}{m}="","",IF({player(str(t + 1), f"{ref}{m}")}="","? not in Players",IF(SUMPRODUCT(({men}={ref}{m})*1)>1,"? here twice",{player(str(t + 1), f"{ref}{m}")})))')
            li.aside(f'{line}{m}', f'=IF({ref}{m}="","",{cell(f"{ref}{m}")}&"|"&{cell(f"{said}{m}")}&CHAR(10))')
        pitch = f'E{top}:I{end}'
        for n in range(LINES + 1):
            cols = 'G:G' if n == 0 else 'E:I'
            a, z = cols.split(':')
            li.cloth(f'{a}{at(n)}:{z}{at(n) + 1}', f'$A${t + 3}', f',{a}${at(n)}<>""')
            li.when(f'{a}{at(n) + 2}:{z}{at(n) + 2}', f'LEFT({a}{at(n) + 2},2)="? "', RED, WHITE)
            li.when(f'{a}{at(n) + 2}:{z}{at(n) + 2}', f'AND({a}{at(n) + 2}<>"",LEFT({a}{at(n) + 2},2)<>"? ")', PAPER, INK)
        count = f'SUMPRODUCT(({men}<>"")*1)'
        li.check(f'K{top}', f'=IF({count}=0,"",IF(SUMPRODUCT((LEFT({said}2:{said}{1 + MEN},2)="? ")*1)>0,"Correct the names on red",IF({ref}2="","Type the goalkeeper\'s number",IF({count}>11,{count}&" players: eleven at most",IF(AND({count}<11,LOWER(K{top + 4}&"")<>"yes"),{count}&" of 11 players",IF(SUMPRODUCT((Players!{"DH"[t]}{P0}:{"DH"[t]}{PL}<>"")*1)>0,"Correct the red words in Players",""))))))')
        li.note(f'K{top + 1}', 'Type a shirt number where each player stands.', 12)
        li.note(f'K{top + 2}', 'The formation and the substitutes follow.', 12)
        li.note(f'K{top + 3}', 'Fewer than eleven? Type yes here:', 12), li.put(f'K{top + 4}', None, CARD, size=14, **typed)
        li.menu(f'K{top + 4}', '"yes"')
        li.note(f'K{top + 5}', f'=IF(MAX(Players!{"NO"[t]}{P0}:{"NO"[t]}{PL})>12,"The graphic shows the first 12 substitutes","")', 12)
    coach = [f"'Line-ups'!$C${top + 17}" for top in PITCH]

    team_list, team_head, team_why = '"1,2"', '="1 "&' + S1 + '&", 2 "&' + S2, '1 or 2: the first or the second team in Opening.'

    goal, card, sub = Shown('Goal', G0, GL, '$I$6', KEY, 'I'), Shown('Card', G0, AL, '$F$6', KEY, DONE), Shown('Substitution', G0, UL, '$F$6', KEY, DONE)

    minute_mark = '{}&"′"'

    def rows(tab, end, columns, items):
        """The list under the graphic: each row's number, its cells to type in and whose side it is."""
        for i in range(end - G0 + 1):
            r = i + G0
            for col, v in zip(columns, none(i, items, len(columns))):
                tab.put(f'{col}{r}', v, CARD, size=14, at='left' if tab.ws.title == 'Card' and col == 'F' else 'center', fmt='@' if col == 'B' else None, **listed)
            tab.aside(f'{SIDE}{r}', f'={side_of(f"C{r}")}')
            tab.aside(f'{KEY}{r}', f'=IF({"&".join(f"{c}{r}" for c in columns)}="","",1+COUNT({KEY}${G0 - 1}:{KEY}{r - 1}))')
            tab.put(f'A{r}', f'={KEY}{r}', fg=Tab.dim, size=10, bold=False, fmt='0')
        for n in (1, 2):
            tab.cloth(f'C{G0}:C{end}', f'$A${n + 2}', f',${SIDE}{G0}={n}')
        tab.menu(f'C{G0}:C{end}', team_list, why=team_why)
        tab.ws.freeze_panes = f'A{G0}'

    def chooser(tab, one, label, ref, note, first, waits='IF(ISERROR(A7)," Until then the graphic waits.","")'):
        tab.note(label, f'{tab.ws.title} to show', 12, 'right'), tab.put(ref, None, CARD, **typed)
        tab.note(note, f'={one.told()}', 12)
        tab.check(first, f'=IF(SUMPRODUCT(({CHECK[tab.ws.title]}{G0}:{CHECK[tab.ws.title]}{one.end}<>"")*1)>0,"Correct the red words below."&{waits},"")')
    ask = lambda r, side, steps, last_='""': f'IF(NOT({is_minute(f"B{r}")}),"Type the minute, such as 67 or 45+2",IF({side}="","Type the team, 1 or 2",' + ''.join(f'IF({test},{words},' for test, words in steps) + last_ + ')' * (len(steps) + 2)
    nobody = lambda ref: f'"Number "&{ref}&" is not in Players, or is there twice"'

    # ---- Goal ----
    go = Tab(wb, 'Goal', [4, 11, 12, 16, 13, 13, 28, 28, 10, 10, 46, *[3] * 13], GL + 1, 21)
    go.teams()
    go.tall({1: 10, 2: 32, 3: 24, 4: 26, 5: 10, 6: 26, 7: 26, 8: 22, 9: 8, 10: 22})
    go.aside('A7', f'={goal.read(DONE, "{}")}')
    colour_of = lambda tab: tab.aside('A8', '=IF(ISERROR(A7),"",IF(A7=1,$A$3,IF(A7=2,$A$4,"")))')
    colour_of(go)
    go.put('B2:B4', f'={goal.picture("P")}', INK, WHITE, 32, face=BIG), go.cloth('B2:B4', '$A$8')
    go.paint('C2:J4', CARD)
    go.put('C2:H3', f'={goal.picture("G")}', CARD, INK, 30, 'left', BIG)
    go.put('C4', f'={goal.picture("M", minute_mark)}', INK, WHITE, 16), go.put('D4:H4', f'={goal.picture("X")}', CARD, INK, 16, 'left')
    for col, short, score in (('I', S1, 'I'), ('J', S2, 'J')):
        go.put(f'{col}2:{col}3', f'={goal.picture(score)}', CARD, INK, 28, face=BIG), go.put(f'{col}4', f'={short}&""', CARD, Tab.dim, 14)
    for r, label, ref, usual in ((6, 'B6:D6', 'E6:F6', 'Goal!'), (7, 'B7:D7', 'E7:F7', 'Penalty')):
        go.note(label, 'Word on the goal moment' if r == 6 else 'Words for a penalty', 12, 'right'), go.put(ref, usual, CARD, **typed)
    go.note('G7:H7', 'Words for an own goal', 12, 'right'), go.put('I7:J7', 'Own goal', CARD, **typed)
    chooser(go, goal, 'G6:H6', 'I6', 'J6:K6', 'B8:K8', '" Until then "&IF(ISERROR(A7),"the goal, ","")&"the score and the scorers wait."')
    for c, words in zip('BCDEFGHIJ', ['Minute', team_head, 'Penalty or own goal', 'Scorer no.', 'Assist no.', 'Scorer', 'Assist', f'={S1}&""', f'={S2}&""']):
        go.note(f'{c}10', words, 12, 'left' if c in 'GH' else 'center')
    rows(go, GL, 'BCDEF', ex['goals'])
    for r in range(G0, GL + 1):
        own = f'IF(D{r}="Own goal",3-{SIDE}{r},{SIDE}{r})'
        go.aside(f'O{r}', f'=IF({SIDE}{r}="","",{own})')          # the scorer's own team
        scorer, helper, new = player(f'O{r}', f'E{r}'), player(f'{SIDE}{r}', f'F{r}'), f'E{r}&""="Unknown"'
        go.put(f'G{r}', f'={scorer}', CARD, INK, 14, 'left'), go.put(f'H{r}', f'={helper}', CARD, INK, 14, 'left')
        go.check(f'K{r}', f'=IF({KEY}{r}="","",' + ask(r, f'{SIDE}{r}', [(f'AND(D{r}<>"",NOT({one_of(f"D{r}", HOW)}))', '"Choose Penalty or Own goal, or leave it empty"'), (f'E{r}=""', '"Type the number of the scorer, or Unknown"'), (f'AND(NOT({new}),G{r}="")', nobody(f'E{r}')), (f'AND(F{r}<>"",H{r}="")', nobody(f'F{r}')), (f'AND(F{r}<>"",F{r}&""=E{r}&"",D{r}="")', '"The scorer and the assist are the same number"')]) + ')')
        # The side of a finished goal. One that is not holds the score, and all that counts it.
        go.aside(f'{DONE}{r}', f'=IF({KEY}{r}="","",IF(K{r}="",{SIDE}{r},NA()))')
        go.aside(f'M{r}', f'={minute(f"B{r}")}'), go.aside(f'P{r}', f'=IF({new},"",E{r}&"")')
        go.aside(f'Q{r}', f'=IF(D{r}="Penalty",{AT["Penalty"]},IF(D{r}="Own goal",{AT["Own goal"]},""))&""')
        for col, n in (('I', 1), ('J', 2)):
            go.put(f'{col}{r}', f'=IF({KEY}{r}="","",SUMPRODUCT(({DONE}${G0}:{DONE}{r}={n})*1))', CARD, INK, 14)
        # One line for each scorer, with every minute: the first goal collects the later ones.
        place = lambda t: f'MATCH({exact(f"E{r}")},{keys(t)},0)'
        go.aside(f'R{r}', f'=IF({KEY}{r}="","",IF({new},"row "&ROW(),{DONE}{r}&"-"&O{r}&"-"&IF(O{r}=1,{place(1)},{place(2)})))')
        go.aside(f'S{r}', f'=IF({KEY}{r}="","",{cell(f"M{r}")}&IF(D{r}="Penalty"," "&{AT["pen."]},IF(D{r}="Own goal"," "&{AT["OG"]},""))&IF(ISNA(MATCH(R{r},R{r + 1}:R${GL + 1},0)),"",", "&INDEX(S{r + 1}:S${GL + 1},MATCH(R{r},R{r + 1}:R${GL + 1},0))))')
        go.aside(f'T{r}', f'=IF({KEY}{r}="","",IF(SUMPRODUCT((R${G0 - 1}:R{r - 1}=R{r})*1)>0,"",{DONE}{r}&"|"&{cell(f"G{r}")}&"|"&{cell(f"S{r}")}&CHAR(10)))')
        go.aside(f'U{r}', f'=IF(ISERROR(T{r}),"",IF(T{r}="","",{DONE}{r}&"-"&(1+SUMPRODUCT((LEFT(U${G0 - 1}:U{r - 1},2)={DONE}{r}&"-")*1))))')
    for r in range(G0, GL + 1):
        go.aside(f'X{r}', f'=H{r}&IF(Q{r}="",""," ("&Q{r}&")")')
        go.aside(f'W{r}', f'=IF(OR({KEY}{r}="",E{r}&""="Unknown",D{r}="Own goal"),"",SUMPRODUCT((R${G0}:R{r}=R{r})*1))')
    go.hush(f'I{G0}:J{GL}', CARD)
    go.menu(f'D{G0}:D{GL}', '"' + ','.join(HOW) + '"', why='Penalty, Own goal, or empty.')

    # ---- Card ----
    ca = Tab(wb, 'Card', [4, 11, 12, 16, 18, 30, 28, 50, *[3] * 14], AL + 1, 21)
    ca.teams()
    ca.tall({1: 10, 2: 28, 3: 28, 4: 26, 5: 10, 6: 26, 7: 22, 8: 4, 9: 4, 10: 22})
    ca.aside('A7', f'={card.read(DONE, "{}")}'), colour_of(ca)
    ca.aside('A9', f'={card.picture("E")}')
    ca.paint('B2:B4', SHADE)
    ca.when('B2', 'OR($A$9="Yellow",$A$9="Second yellow")', 'F8C61C', 'F8C61C'), ca.when('B3:B4', '$A$9="Yellow"', 'F8C61C', 'F8C61C')
    ca.when('B2', '$A$9="Red"', RED, RED), ca.when('B3:B4', 'OR($A$9="Red",$A$9="Second yellow")', RED, RED)
    ca.put('C2:C3', f'={card.picture("P")}', INK, WHITE, 28, face=BIG), ca.cloth('C2:C3', '$A$8')
    ca.put('D2:G3', f'={card.picture("G")}', CARD, INK, 30, 'left', BIG)
    ca.put('C4', f'={card.picture("M", minute_mark)}', INK, WHITE, 16), ca.put('D4:F4', f'={card.picture("F")}', CARD, INK, 16, 'left')
    ca.put('G4', '=IF(ISERROR(A7),"",IF(A7=1,$A$1,IF(A7=2,$A$2,"")))', CARD, Tab.dim, 14, 'right', bold=False)
    chooser(ca, card, 'B6:E6', 'F6', 'G6:H6', 'B7:H7')
    for c, words in zip('BCDEFG', ['Minute', team_head, 'Player no.', 'Card', 'Reason', 'Player']):
        ca.note(f'{c}10', words, 12, 'left' if c in 'FG' else 'center')
    rows(ca, AL, 'BCDEF', ex['cards'])
    for r in range(G0, AL + 1):
        boss = f'D{r}&""="Coach"'
        ca.put(f'G{r}', f'=IF({SIDE}{r}="","",IF({boss},IF({SIDE}{r}=1,{coach[0]},{coach[1]})&"",{player(f"{SIDE}{r}", f"D{r}")}))', CARD, INK, 14, 'left')
        before = f'SUMPRODUCT(({SIDE}${G0 - 1}:{SIDE}{r - 1}={SIDE}{r})*(D${G0 - 1}:D{r - 1}&""=D{r}&"")*(E${G0 - 1}:E{r - 1}="Yellow"))'
        ca.check(f'H{r}', f'=IF({KEY}{r}="","",' + ask(r, f'{SIDE}{r}', [(f'D{r}=""', '"Type the number of the player, or Coach"'), (f'G{r}=""', f'IF({boss},"Type the name of the coach in Line-ups",{nobody(f"D{r}")})'), (f'E{r}=""', '"Choose the card"'), (f'NOT({one_of(f"E{r}", CARD_KINDS)})', '"Choose the card from the list"')]) + ')')
        # Asked about, but shown as typed.
        ca.check(f'I{r}', f'=IF({KEY}{r}="","",IF(H{r}<>"","",IF(AND(E{r}="Yellow",{before}>0),"A yellow already: Second yellow?","")))')
        ca.aside(f'{DONE}{r}', f'=IF({KEY}{r}="","",IF(H{r}="",{SIDE}{r},NA()))')
        ca.aside(f'M{r}', f'={minute(f"B{r}")}'), ca.aside(f'P{r}', f'=IF({boss},"",D{r}&"")')
    ca.ws.column_dimensions['I'].width = 34
    ca.menu(f'E{G0}:E{AL}', '"' + ','.join(CARD_KINDS) + '"')

    # ---- Substitution ----
    su = Tab(wb, 'Substitution', [4, 13, 13, 13, 13, 30, 30, 50, *[3] * 14], UL + 1, 21)
    su.teams()
    su.tall({1: 10, 2: 34, 3: 34, 4: 26, 5: 10, 6: 26, 7: 22, 8: 4, 9: 4, 10: 22})
    su.aside('A7', f'={sub.read(DONE, "{}")}'), colour_of(su)
    su.put('B2:B3', f'={sub.picture("D")}', '14120F', 'FF4A3A', 32, face=BIG), su.put('C2:C3', f'={sub.picture("E")}', '14120F', '5EE57C', 32, face=BIG)
    su.put('D2', '▼', CARD, RED, 18), su.put('D3', '▲', CARD, '13774B', 18)
    su.put('E2:G2', f'={sub.picture("F")}', CARD, INK, 22, 'left', BIG), su.put('E3:G3', f'={sub.picture("G")}', CARD, INK, 22, 'left', BIG)
    su.put('B4:C4', f'={sub.picture("M", minute_mark)}', INK, WHITE, 16), su.cloth('B4:C4', '$A$8')
    su.put('D4:G4', '=IF(ISERROR(A7),"",IF(A7=1,$A$1,IF(A7=2,$A$2,"")))', CARD, Tab.dim, 14, 'right', bold=False)
    chooser(su, sub, 'B6:E6', 'F6', 'G6:H6', 'B7:H7')
    for c, words in zip('BCDEFG', ['Minute', team_head, 'Off no.', 'On no.', 'Goes off', 'Comes on']):
        su.note(f'{c}10', words, 12, 'left' if c in 'FG' else 'center')
    rows(su, UL, 'BCDE', ex['subs'])
    for r in range(G0, UL + 1):
        su.put(f'F{r}', f'={player(f"{SIDE}{r}", f"D{r}")}', CARD, INK, 14, 'left'), su.put(f'G{r}', f'={player(f"{SIDE}{r}", f"E{r}")}', CARD, INK, 14, 'left')
        su.check(f'H{r}', f'=IF({KEY}{r}="","",' + ask(r, f'{SIDE}{r}', [(f'OR(D{r}="",E{r}="")', '"Type both numbers"'), (f'F{r}=""', nobody(f'D{r}')), (f'G{r}=""', nobody(f'E{r}')), (same(f'D{r}', f'E{r}'), '"The same number twice"')]) + ')')
        su.aside(f'{DONE}{r}', f'=IF({KEY}{r}="","",IF(H{r}="",{SIDE}{r},NA()))')
        su.aside(f'M{r}', f'={minute(f"B{r}")}')

    # ---- Added time ----
    ad = Tab(wb, 'Added time', [3, 9, 16, 34, 3, 60], 5, 24)
    ad.tall({1: 10, 2: 36, 3: 36, 4: 24})
    ad.put('B2:B3', '+', '14120F', '5EE57C', 40, face=BIG), ad.put('C2:C3', game('Board minutes'), '14120F', '5EE57C', 48, face=BIG, **typed)
    ad.put('D2:D3', 'Added time', CARD, size=24, **typed)
    AT['Added time words'] = "'Added time'!$D$2"
    plus = 'IF(LEFT(C2&"",1)="+",MID(C2&"",2,9),C2&"")'
    ad.check('B4:F4', f'=IF(C2&""="","",IF(ISNUMBER(VALUE({plus})),IF(AND(ISERROR(FIND("+",{plus})),VALUE({plus})>=0,VALUE({plus})<100,VALUE({plus})=INT(VALUE({plus}))),"","Type whole minutes, such as 4"),"Type whole minutes, such as 4"))')
    ad.note('F2', 'Type the minutes on the board.', 12), ad.note('F3', 'The added time under the clock is a button in NoaCG.', 12)

    # ---- Score and numbers ----
    nu = Tab(wb, 'Score and numbers', [3, 13, 20, 15, 4, 15, 20, 13, 3, 3, 30, 14, 3], STAT0 + STATS + 1, 25)
    nu.teams()
    nu.tall({1: 10, 2: 34, 3: 10, 4: 34, 5: 34, 6: 10, 7: 20, STAT0 - 1: 22, STAT0 + STATS: 10})
    nu.put('C2:G2', game('Score title', 'Half-time'), CARD, size=22, **typed)
    nu.put('B4:C5', '=IF(A1="","Team 1",A1)', PAPER, INK, 22, 'left', BIG), nu.put('G4:H5', '=IF(A2="","Team 2",A2)', PAPER, INK, 22, 'right', BIG)
    scored = lambda n: f'SUMPRODUCT((Goal!${DONE}${G0}:${DONE}${GL}={n})*1)'
    for t, (ref, col, wide, at_) in enumerate((('D4:D5', 'B', 'C', 'D'), ('F4:F5', 'F', 'G', 'H'))):
        nu.put(ref, f'=IFERROR({scored(t + 1)},"…")', INK, WHITE, 34, face=BIG), nu.cloth(ref, f'$A${t + 3}')
        for i in range(5):
            line = f'MATCH("{t + 1}-{i + 1}",Goal!$U${G0}:$U${GL},0)'
            nu.put(f'{col}{8 + i}:{wide}{8 + i}', f'=IFERROR(INDEX(Goal!$G${G0}:$G${GL},{line})&"","")', PAPER, INK, 14, 'left'), nu.put(f'{at_}{8 + i}', f'=IFERROR(INDEX(Goal!$S${G0}:$S${GL},{line})&"","")', PAPER, INK, 14, 'right')
    nu.note('B7:H7', 'The score and the scorers come from the Goal tab', 11, 'center')
    nu.note('K4', 'Marks after a minute', 12, 'right'), nu.note('K5', 'A penalty', 12, 'right'), nu.note('K6', 'An own goal', 12, 'right')
    nu.put('L5', 'pen.', CARD, **typed), nu.put('L6', 'OG', CARD, **typed)
    nu.tall({6: 24})
    nu.check(f'B{STAT0 - 1}:H{STAT0 - 1}', '=IF(' + '+'.join(f'AND(B{r}&C{r}&H{r}<>"",OR(C{r}="",(B{r}="")<>(H{r}="")))' for r in range(STAT0, STAT0 + STATS)) + '>0,"Each row needs a name and the numbers of both teams","")')
    for i in range(STATS):
        r, (what, a, b) = STAT0 + i, none(i, ex['stats'], 3)
        # Kept as text, so that 56% stays 56% and does not become 0.56.
        nu.put(f'B{r}', a, CARD, size=18, face=BIG, fmt='@', **typed), nu.put(f'C{r}:G{r}', what, CARD, size=16, **typed), nu.put(f'H{r}', b, CARD, size=18, face=BIG, fmt='@', **typed)
    nu.note(f'K{STAT0}', 'Empty rows are hidden.', 12)

    # ---- Penalty shoot-out ----
    so = Tab(wb, 'Penalty shoot-out', [3, 14, *[8] * 10, 10, 3], 10, 26)
    so.teams()
    so.tall({1: 10, 2: 32, 3: 20, 4: 40, 5: 40, 6: 20, 9: 24, 10: 22})
    so.put('B2:E2', 'Penalties', CARD, size=20, **typed)
    AT['Shoot-out title'] = "'Penalty shoot-out'!$B$2"
    for i in range(20):
        col, down = chr(67 + i % 10), 3 if i > 9 else 0
        so.note(f'{col}{3 + down}', i + 1, 12, 'center')
        for t in (0, 1):
            so.put(f'{col}{4 + down + t}', none(i, ex['kicks'], 2)[t], CARD, size=14, **typed)
    for t, short in enumerate((S1, S2)):
        for r in (4 + t, 7 + t):
            so.put(f'B{r}', f'={short}&""', INK, WHITE, 18, face=BIG), so.cloth(f'B{r}', f'$A${t + 3}')
        so.put(f'M{4 + t}', f'=COUNTIF(C{4 + t}:L{4 + t},"goal")+COUNTIF(C{7 + t}:L{7 + t},"goal")', CARD, INK, 26, face=BIG)
    for block in ('C4:L5', 'C7:L8'):
        so.menu(block, '"goal,miss"')
        so.when(block, f'{block[:2]}="goal"', '13774B', WHITE), so.when(block, f'{block[:2]}="miss"', RED, WHITE)
    odd = '+'.join(f'SUMPRODUCT(({b}<>"")*({b}<>"goal")*({b}<>"miss"))' for b in ('C4:L5', 'C7:L8'))
    gap = '+'.join(f'SUMPRODUCT((C{r}:K{r}="")*(D{r}:L{r}<>""))' for r in (4, 5, 7, 8)) + '+SUMPRODUCT((L4:L5="")*(C7:C8<>""))'
    so.check('B9:M9', f'=IF({odd}>0,"Choose goal or miss",IF({gap}>0,"A kick is missing before another one",""))')
    so.note('B10:M10', 'Choose goal or miss for each kick. The second pair of rows is for kicks 11 to 20.', 12)

    # ---- Player: a shirt with the numbers beside it ----
    sw = Tab(wb, 'Player', [3, 7, *[6.5] * 6, 7, 3, 34, 16, 3, 44], 14, 26)
    sw.teams()
    sw.tall({1: 10, 2: 8, 11: 24, 12: 30, 13: 22})
    heading, t, number = ex['shown']
    sw.aside('A7', '=IF((C12&""<>"")*(G12&""<>""),"",IF(C12&""<>"",1,IF(G12&""<>"",2,"")))')
    sw.aside('A8', '=IF(A7=2,G12,C12)&""')
    sw.aside('A9', '=IF(A7=2,$A$4,$A$3)'), sw.aside('A10', '=IF(A7=2,$A$6,$A$5)'), sw.aside('A11', f'=IF(A7=2,{K2},{K1})&""'), sw.aside('A12', f'={player("A7", "A8")}')
    for part, around in (('C3:H10', 'C3:H4 C5:C7 H5:H7 C8:H10'), ('B3:B5', None), ('I3:I5', None)):
        sw.weave(part, '$A$11', '$A$9', '$A$10', around)
    sw.put('D5:G7', '=A8', INK, WHITE, 40, face=BIG), sw.cloth('D5:G7', '$A$9')
    for side_, ref, short in ((1, 'C', S1), (2, 'G', S2)):
        z = chr(ord(ref) + 1)
        sw.note(f'{ref}11:{z}11', f'={short}&" no."', 12, 'center'), sw.put(f'{ref}12:{z}12', number if side_ == t else None, CARD, size=20, face=BIG, **typed)
    sw.check('B13:L13', f'=IF(AND(C12&""<>"",G12&""<>""),"Type a number for one team only",IF(AND(A8<>"",A12=""),{nobody("A8")},""))')
    sw.put('K3:L3', heading, CARD, Tab.dim, 16, 'left', **typed)
    sw.put('K4:L6', '=A12', CARD, INK, 28, 'left', BIG, wrap=True)
    for i in range(5):
        what, n = none(i, ex['numbers'], 2)
        sw.put(f'K{7 + i}', what, CARD, size=16, at='left', **typed), sw.put(f'L{7 + i}', n, CARD, size=18, face=BIG, fmt='@', **typed)
    sw.note('N3', 'Type the shirt number under the shirt, for one team.', 12), sw.note('N4', 'To the other team: type the new number and what stands', 12), sw.note('N5', 'beside the player, then empty the old number.', 12), sw.note('N7', 'Up to five numbers beside the player.', 12)

    # ---- League table ----
    le = Tab(wb, 'League table', [3, 7, 32, 8, 8, 8, 8, 8, 2.5, 8, 11, 12, 40, 3, 18, 7, 3, 3, 3], CL + 3, 26)
    le.teams()
    le.tall({1: 10, 2: 40, 3: 10, 4: 24, CL + 1: 10})
    le.put('B2:F2', game('Table title', 'Table'), CARD, size=24, at='left', face=BIG, **typed)
    heads = ['D4', 'E4', 'F4', 'G4', 'H4:J4', 'K4']
    for ref, h in zip(heads, ['P', 'W', 'D', 'L', 'Goals', 'Pts']):
        le.put(ref, h, CARD, Tab.dim, 14, **typed)
    le.note('L4', 'Fixed place', 11, 'center')
    for r, (what, n) in enumerate((('Points for a win', 3), ('Points for a draw', 1)), C0):
        le.note(f'O{r}', what, 12, 'right'), le.put(f'P{r}', n, CARD, **typed)
    le.check(f'O{C0 + 2}:P{C0 + 2}', f'=IF(COUNT(P{C0}:P{C0 + 1})<2,"Type both numbers","")')
    span = lambda c: f'${c}${C0}:${c}${CL}'
    for i in range(CLUBS):
        r, row = i + C0, none(i, ex['table'], 6)
        le.put(f'B{r}', f'=IF(C{r}="","",IFERROR(MATCH({i + 1},{span("R")},0),""))', PAPER, INK, 15)
        le.put(f'C{r}', row[0], CARD, size=16, at='left', **listed)
        for col, v in zip('EFGHJ', row[1:]):
            le.put(f'{col}{r}', v, CARD, size=15, at={'H': 'right', 'J': 'left'}.get(col, 'center'), bold=False, **listed)
        le.put(f'I{r}', '–', CARD, INK, 15, bold=False)
        le.put(f'D{r}', f'=IF(C{r}="","",SUM(E{r}:G{r}))', PAPER, INK, 15, bold=False)
        le.put(f'K{r}', f'=IF(C{r}="","",N(E{r})*$P${C0}+N(F{r})*$P${C0 + 1})', PAPER, INK, 16, face=BIG)
        le.put(f'L{r}', None, CARD, **listed)
        # Points, then goal difference, then goals scored, then the order typed; nothing for a team whose place is fixed.
        le.aside(f'Q{r}', f'=IF(OR(C{r}="",L{r}<>""),"",K{r}*1000000+(N(H{r})-N(J{r})+500)*1000+N(H{r})-ROW()/100)')
        fixed = f'COUNTIF({span("L")},L{r})'
        le.check(f'M{r}', f'=IF(C{r}="",IF(COUNTA(E{r}:H{r},J{r},L{r})=0,"","The team is missing"),IF(SUMPRODUCT({same(span("C"), f"C{r}")}*1)>1,"This team is here twice",IF(COUNT(E{r}:H{r},J{r})<COUNTA(E{r}:H{r},J{r}),"Only numbers here",IF(L{r}="","",IF(ISNA(MATCH(L{r},$S${C0}:INDEX({span("S")},COUNTA({span("C")})),0)),"The place is a number from 1 to "&COUNTA({span("C")}),IF({fixed}>1,"This place is given twice",""))))))')
        le.aside(f'S{r}', i + 1)
    now = f'AND($C{C0}<>"",OR($C{C0}&""=$A$1,$C{C0}&""=$A$2))'
    le.when(f'I{C0}:I{CL}', f'$C{C0}=""', CARD, CARD), le.when(f'B{C0}:K{CL}', now, INK, WHITE)
    for k in range(1, CLUBS + 1):
        r = k + C0 - 1
        at = lambda c: f'INDEX({span(c)},$R{r})'
        # The team fixed at this place, else the next of the others.
        le.aside(f'R{r}', f'=IF({k}>COUNTA({span("C")}),"",IF(COUNTIF({span("L")},{k})>0,MATCH({k},{span("L")},0),MATCH(LARGE({span("Q")},{k}-COUNTIF({span("L")},"<{k}")),{span("Q")},0)))')
        le.aside(f'N{r}', f'=IF(R{r}="","",{cell(at("C"))}&"|"&{at("D")}&"|"&' + '&"|"&'.join(f'N({at(c)})' for c in 'EFGHJ') + f'&"|"&{at("K")}&"|"&IF(OR({same(at("C"), T1)},{same(at("C"), T2)}),1,"")&CHAR(10))')
    le.note(f'B{CL + 2}:M{CL + 2}', 'Rows can stay in any order. Points and places are worked out, and the graphic puts the teams in order. A number in Fixed place decides a place by hand.', 12)

    # ---- Commentators ----
    co = Tab(wb, 'Commentators', [3, 40, 5, 40, 3], 6)
    co.tall({1: 10, 2: 46, 3: 28, 4: 14, 5: 24})
    for col, name, under, usual, colour in (('B', 'Commentator 1', 'Under commentator 1', 'Commentator', 'D63427'), ('D', 'Commentator 2', 'Under commentator 2', 'Expert', '17335F')):
        co.put(f'{col}2', game(name), CARD, colour, 24, 'left', BIG, **typed), co.put(f'{col}3', usual, CARD, size=16, at='left', **typed)
        AT[name], AT[under] = f'Commentators!${col}$2', f'Commentators!${col}$3'
    co.note('B5:D5', 'Leave the second name empty for one commentator.', 12)

    # ---- Score and clock: buttons, but for two words ----
    sb = Tab(wb, 'Score and clock', [3, 15, 10, 10, 15, 3, 16, 16, 3], 8)
    sb.teams()
    sb.tall({1: 10, 2: 40, 3: 14, 4: 24, 5: 28, 6: 14})
    for t, (a, b, short) in enumerate((('B', 'C', S1), ('E', 'D', S2))):
        sb.put(f'{a}2', f'={short}&""', INK, WHITE, 22, face=BIG), sb.cloth(f'{a}2', f'$A${t + 3}'), sb.put(f'{b}2', f'=IFERROR({scored(t + 1)},"…")', CARD, INK, 22, face=BIG)
    sb.put('G2', '45:00', INK, WHITE, 22, face=BIG)
    sb.note('B4:F4', 'In place of the clock in the breaks', 12)
    sb.put('B5:C5', 'Half-time', CARD, size=16, **typed), sb.put('D5:E5', 'Full time', CARD, size=16, **typed)
    sb.note('B7:H7', 'The score, the clock, the added time and the red cards are buttons in NoaCG.', 12)
    sb.note('B8:H8', 'The score above counts the rows in the Goal tab, so you can compare the two.', 12)

    # ---- What the graphics read ----
    read = lambda ref: f'={ref}&""'
    listed_ = lambda ref, names: f'=IF(AND({ref}<>"",NOT({one_of(ref, names)})),NA(),{ref}&"")'
    pair_ = lambda a, b: f'=IF({a}&{b}="","",SUBSTITUTE({a},",","")&", "&SUBSTITUTE({b},",",""))'
    N_, P_, L_, O_ = "'Score and numbers'!", 'Player!', "'League table'!", "'Penalty shoot-out'!"
    rows_ = [('Event', read('Opening!H7')), ('Message', read('Opening!H3')), ('Kick-off time', f'={clock("Opening!H4")}')]
    for t, (name, short, colour, kit) in enumerate(((T1, S1, C1, K1), (T2, S2, C2, K2))):
        top, (ref, said, line) = PITCH[t], SPOT[t]
        held = f"IF('Line-ups'!K{top}<>\"\",NA(),IF(SUMPRODUCT(('Line-ups'!{ref}2:{ref}{1 + MEN}<>\"\")*1)=0,\"\","
        rows_ += [(f'Team {t + 1}', read(name)), (f'Short name {t + 1}', read(short)), (f'Colour {t + 1}', listed_(colour, COLOURS)), (f'Kit {t + 1}', listed_(kit, KITS)), (f'Coach {t + 1}', read(coach[t])),
                  (f'Formation {t + 1}', f"={held}'Line-ups'!B{top + 2}&\"\"))"),
                  (f'Starting eleven {t + 1}', f'={held}' + '&'.join(f"'Line-ups'!{line}{m}" for m in range(2, 2 + MEN)) + '))'),
                  (f'Substitutes {t + 1}', f'={held}' + '&'.join(f'Players!{"LM"[t]}{r}' for r in range(P0, PL + 1)) + '))')]
    rows_ += [('Line-up words', pair_("'Line-ups'!$B$5", "'Line-ups'!$B$18")), ('Break words', pair_("'Score and clock'!$B$5", "'Score and clock'!$D$5")), ('Goal word', read(AT['Word']))]
    rows_ += [(what, f'={goal.read(col)}') for what, col in (('Goal number', 'P'), ('Goal scorer', 'G'), ('Goals today', 'W'), ('Goal assist', 'H'), ('Goal note', 'Q'), ('Goal minute', 'M'), ('Goal side', DONE), ('Goal score 1', 'I'), ('Goal score 2', 'J'))]
    rows_ += [(what, f'={card.read(col)}') for what, col in (('Card', 'E'), ('Card number', 'P'), ('Card player', 'G'), ('Card minute', 'M'), ('Card reason', 'F'), ('Card side', DONE))]
    rows_ += [(what, f'={sub.read(col)}') for what, col in (('Off number', 'D'), ('Off player', 'F'), ('On number', 'E'), ('On player', 'G'), ('Substitution minute', 'M'), ('Substitution side', DONE))]
    rows_ += [('Board minutes', "=IF('Added time'!B4<>\"\",NA(),'Added time'!C2&\"\")"), ('Added time words', read(AT['Added time words'])), ('Score title', read(f'{N_}C2'))]
    rows_ += [(f'Goals of team {n}', f'=IF(OR({T1}&{T2}="",AND(SUM(Goal!${KEY}${G0}:${KEY}${GL})=0,{N_}C2="")),"",{scored(n)}&"")') for n in (1, 2)]
    rows_ += [('Scorers', '=' + '&'.join(f'Goal!T{r}' for r in range(G0, GL + 1))),
              ('Match numbers', f'=IF({N_}B{STAT0 - 1}<>"",NA(),' + '&'.join(f'IF({N_}B{r}&{N_}H{r}="","",{cell(f"{N_}C{r}")}&"|"&{cell(f"{N_}B{r}")}&"|"&{cell(f"{N_}H{r}")}&CHAR(10))' for r in range(STAT0, STAT0 + STATS)) + ')'),
              *((f'Kicks {t + 1}', f'=IF({O_}B9<>"",NA(),TRIM(' + '&'.join(f'IF({O_}{c}{r + t}="goal","X ",IF({O_}{c}{r + t}="miss","O ",""))' for r in (4, 7) for c in 'CDEFGHIJKL') + '))') for t in (0, 1)), ('Shoot-out title', read(AT['Shoot-out title'])),
              ('Player heading', f'=IF({P_}B13<>"",NA(),{P_}K3&"")'),
              *((name, f'=IF({P_}B13<>"",NA(),{value})') for name, value in (('Player number', f'{P_}A8'), ('Player name', f'{P_}A12'), ('Player colour', f'IF({P_}A7="","",IF({one_of(f"IF({P_}A7=1,{C1},{C2})", COLOURS)},IF({P_}A7=1,{C1},IF({SAME},"Away ","")&{C2}),NA()))'), ('Player kit', f'IF({P_}A7="","",IF({one_of(f"{P_}A11", KITS)},{P_}A11,NA()))'))),
              ('Player numbers', f'=IF({P_}B13<>"",NA(),' + '&'.join(f'IF(OR({P_}K{r}="",{P_}L{r}=""),"",{cell(f"{P_}K{r}")}&"|"&{cell(f"{P_}L{r}")}&CHAR(10))' for r in range(7, 12)) + ')'),
              ('Table title', read(f'{L_}B2')), ('Table headings', '=' + '&", "&'.join(f'SUBSTITUTE({L_}{h[:2]},",","")' for h in heads)),
              ('Table', f'=IF(SUMPRODUCT(({L_}M{C0}:M{CL}<>"")*1)+({L_}O{C0 + 2}<>"")>0,NA(),' + '&'.join(f'{L_}N{r}' for r in range(C0, CL + 1)) + ')')]
    rows_ += [(name, read(AT[name])) for name in ('Commentator 1', 'Under commentator 1', 'Commentator 2', 'Under commentator 2')]
    workbook.noacg(wb, rows_, HERE)
    return workbook.finish(wb, ['Start here', 'Opening', 'Players', 'Line-ups', 'Commentators', 'League table', 'Score and clock', 'Goal', 'Card', 'Substitution', 'Added time', 'Score and numbers', 'Penalty shoot-out', 'Player', 'NoaCG'])


def check():
    """The failure cases of the spec: what the graphics read after each, and the words beside a wrong entry."""
    game = lambda change=None, filled=True: tried(build(filled), change)
    usual, said = game()
    assert not said and not any(broken(v) for v in usual.values()), (said, usual)
    like_the_sample(usual, HERE, ('Break words',))
    new, newc, news = (G0 + len(EXAMPLE[k]) for k in ('goals', 'cards', 'subs'))
    row = lambda tab, r, *cells: {f'{tab}!{c}{r}': v for c, v in zip('BCDEF', cells)}
    of_goal = {n: broken for n in usual if n.startswith('Goal') and n != 'Goal word'}      # the two totals too
    of_goals = {**of_goal, 'Scorers': broken}
    of_card = {n: broken for n in usual if n.startswith('Card')}
    of_sub = {n: broken for n in ('Off number', 'Off player', 'On number', 'On player', 'Substitution minute', 'Substitution side')}
    totals = ('Goals of team 1', 'Goals of team 2')

    # Rows that are started and not right: they hold what would use them, and nothing else moves.
    for what, goal, card, sub, words in (
        ('minute and team', ('70', 1), ('70', 1), ('70', 1), ('Type the number of the scorer', 'Type the number of the player', 'Type both numbers')),
        ('no team', ('70', None, None, 9), ('70', None, 4, 'Red'), ('70', None, 7, 18), ('Type the team',) * 3),
        ('nobody knows yet', ('70', 1, None, '?'), ('70', 1, '*', 'Red'), ('70', 1, '~', 18), ('Number ',) * 3),
        ('a wrong number', ('70', 1, None, 99), ('70', 1, 99, 'Red'), ('70', 1, 9, 99), ('Number 99',) * 3),
        ('a wrong assist', ('70', 1, None, 9, 99), ('70', 1, 4), ('70', 1, 9, 9), ('Number 99', 'Choose the card', 'The same number twice')),
        ('one player twice', ('70', 1, None, 9, 9), ('70', 1, 4), ('70', 1, 9, 9), ('The scorer and the assist', 'Choose the card', 'The same number twice')),
        ('another word', ('70', 1, 'OG', 9), ('70', 1, 4, 'Blue'), ('70', 1, 9), ('Choose Penalty or Own goal', 'Choose the card', 'Type both')),
        ('no minute', ('x', 1, None, 9), ('45+', 1, 4, 'Red'), (None, 1, 7, 18), ('Type the minute',) * 3),
        ('a time', (datetime.time(12, 5), 1, None, 9), ('12:05', 1, 4, 'Red'), ('4+5+1', 1, 7, 18), ('Type the minute',) * 3),
        ('the other team', ('70', 'x', None, 9), ('70', 3, 4, 'Red'), ('70', 'x', 7, 18), ('Type the team',) * 3),
    ):
        got, said = game({**row('Goal', new, *goal), **row('Card', newc, *card), **row('Substitution', news, *sub), 'Goal!I6': 9})
        expect(what, got, {**of_goals, **of_card, **of_sub}, usual)
        for ref, word in zip((f'Goal!K{new}', f'Card!H{newc}', f'Substitution!H{news}'), words):
            assert word in said.pop(ref), (what, ref)
        assert set(said) == {'Goal!B8', 'Card!B7', 'Substitution!B7'}, said

    # The newest rows corrected to a wrong number: the ones before them do not come back on air. Emptied, they do.
    got, said = game({f'Goal!E{new - 1}': 99, f'Card!D{newc - 1}': 99, f'Substitution!E{news - 1}': None})
    expect('corrected', got, {**of_goals, **of_card, **of_sub}, usual)
    got, said = game({**row('Goal', new - 1, *[None] * 5), **row('Card', newc - 1, *[None] * 5), **row('Substitution', news - 1, *[None] * 4)})
    expect('emptied', got, {'Goal scorer': 'Victor Nystr\u00f6m', 'Goal minute': '41', 'Goals today': '1', 'Goal assist': '', 'Goal note': 'Penalty', 'Goal side': '2', 'Goal score 1': '1', 'Goals of team 1': '1', 'Scorers': '1|Daniel Okoro|18\n2|Victor Nystr\u00f6m|41 pen.\n',
           'Card number': '6', 'Card player': 'Emil Sand', 'Card minute': '33', 'Card reason': 'Foul', 'Card side': '1',
           'Off number': '10', 'Off player': 'Pablo Ibarra', 'On number': '14', 'On player': 'Rafael Pinto', 'Substitution minute': '62', 'Substitution side': '2'}, usual)
    assert not said, said
    # An older card that is wrong holds only itself; an older goal holds the score after it.
    got, said = game({f'Card!D{G0}': 99, f'Goal!E{G0}': 99, f'Substitution!D{G0}': 99})
    expect('an older one', got, of_goals, usual)
    assert 'graphic waits' not in said['Card!B7'] + said['Substitution!B7'] and 'the goal, the score' in said['Goal!B8'], said
    # Chosen by hand: shown, whatever is started under it.
    got, said = game({'Goal!I6': 1, 'Card!F6': 1, 'Substitution!F6': 1, **row('Goal', new, '70', 1), **row('Card', newc, '70', 1), **row('Substitution', news, '70', 1)})
    expect('chosen', got, {'Goal scorer': 'Daniel Okoro', 'Goal minute': '18', 'Goals today': '1', 'Goal assist': 'Kofi Adu', 'Goal score 1': '1', 'Goal score 2': '0', 'Card player': 'Emil Sand', 'On player': 'Rafael Pinto', 'Scorers': broken, **{n: broken for n in totals}})

    # Own goals, scorers nobody knows, one scorer around another, marks after a minute.
    got, said = game({**row('Goal', new, "78'", 2, 'Own goal', 9), **row('Goal', new + 1, '80', 1, None, 'Unknown'), **row('Goal', new + 2, '81', 1, None, 'unknown'), **row('Goal', new + 3, '90+3\u2032', 2, None, 9)})
    expect('own goal', got, {'Goal scorer': 'Victor Nystr\u00f6m', 'Goals today': '2', 'Goal minute': '90+3', 'Goal score 1': '4', 'Goal score 2': '3', 'Goals of team 1': '4', 'Goals of team 2': '3',
           'Scorers': '1|Daniel Okoro|18, 67\n2|Victor Nystr\u00f6m|41 pen., 90+3\n2|Daniel Okoro|78 OG\n1||80\n1||81\n'})
    assert not said, said
    got, said = game({**row('Goal', new, '78', 1, None, 'Unknown')})
    expect('unknown', got, {'Goal scorer': '', 'Goal number': '', 'Goals today': '', 'Goal score 1': '3', 'Goal side': '1'})
    late = row('Goal', new, '78', 2, None, 9)
    assert game(late)[0]['Goal scorer'] == 'Victor Nystr\u00f6m'
    got, said = game({**late, f'Goal!D{new}': 'Own goal'})
    expect('own goal picked late', got, {'Goal scorer': 'Daniel Okoro', 'Goals today': '', 'Goal note': 'Own goal', 'Goal side': '2'})

    # Cards: the coach's, a second yellow asked about and shown as typed.
    coach = row('Card', newc, '70', 2, 'Coach', 'Red', 'Words|')
    got, said = game(coach)
    expect('coach', got, {'Card': 'Red', 'Card number': '', 'Card player': 'Henrik Dahl', 'Card minute': '70', 'Card reason': 'Words|'}, usual)
    got, said = game({**coach, "Line-ups!C39": None})
    expect('no coach named', got, {**of_card, 'Coach 2': ''}, usual)
    assert said[f'Card!H{newc}'] == 'Type the name of the coach in Line-ups', said
    got, said = game(row('Card', newc, '70', 2, 4, 'Yellow'))
    expect('second yellow', got, {'Card player': 'Andr\u00e9 Lopes', 'Card minute': '70', 'Card reason': ''}, usual)
    assert said == {f'Card!I{newc}': 'A yellow already: Second yellow?'}, said

    # The line-ups: the formation, the eleven and the bench hold together.
    of_line = lambda t: {f'{n} {t}': broken for n in ('Formation', 'Starting eleven', 'Substitutes')}
    for what, change, words in (
        ('an unknown number', {'Line-ups!G2': 99}, 'Correct the names'), ('a question mark', {'Line-ups!G2': '?'}, 'Correct the names'), ('one number twice', {'Line-ups!G2': 11}, 'Correct the names'),
        ('no goalkeeper', {'Line-ups!G17': None, 'Line-ups!F2': 12}, 'Type the goalkeeper'), ('twelve', {'Line-ups!F2': 12}, '12 players'), ('ten', {'Line-ups!F14': None}, '10 of 11'),
        ('a substitute without a name', {f'Players!C{P0 + 12}': None}, 'Correct the red words in Players'), ('two substitutes with one number', {f'Players!B{P0 + 12}': 12}, 'Correct the red words in Players'), ('a name without a number', {f'Players!C{PL}': 'Somebody'}, 'Correct the red words in Players'),
        ('a broken number', {'Line-ups!M4': '=1/0'}, '#'), ('a broken name', {f'Players!C{P0 + 15}': '=1/0'}, ''),
    ):
        got, said = game(change)
        expect(what, got, of_line(1), usual)
        assert not words or words in str(said.get('Line-ups!K2', '')) or words == '#', (what, said)
    got, said = game({'Line-ups!F14': None, 'Line-ups!K6': 'yes'})
    expect('ten on purpose', got, {'Formation 1': '3-3-3', 'Starting eleven 1': lambda v: v.count('\n') == 10 and 'Idris Cole' not in v, 'Substitutes 1': lambda v: v.startswith('4|Idris Cole\n12|')}, usual)
    assert not said, said
    got, said = game({'Line-ups!G2': 12})
    expect('from the bench', got, {'Starting eleven 1': lambda v: '10|Jules Ferrand\n7|Kofi Adu\n12|Ivo Kral\n11|' in v, 'Substitutes 1': lambda v: v.startswith('9|Daniel Okoro\n14|')}, usual)
    pitches = [(tab, *refs) for tab, *refs in NEXT_GAME if tab == 'Line-ups']
    nobody = workbook.cleared(build(True), pitches)
    got, said = game(nobody)
    expect('an empty pitch', got, {f'{n} {t}': '' for n in ('Formation', 'Starting eleven', 'Substitutes', 'Coach') for t in (1, 2)}, usual)
    assert not said, said

    # Kicks, match numbers, added minutes and the player to show.
    for change, names, where in (
        ({'Penalty shoot-out!G4': 'yes'}, ('Kicks 1', 'Kicks 2'), 'Penalty shoot-out!B9'), ({'Penalty shoot-out!D4': None}, ('Kicks 1', 'Kicks 2'), 'Penalty shoot-out!B9'), ({'Penalty shoot-out!C8': 'goal'}, ('Kicks 1', 'Kicks 2'), 'Penalty shoot-out!B9'),
        ({f'Score and numbers!B{STAT0}': None}, ('Match numbers',), f'Score and numbers!B{STAT0 - 1}'), ({f'Score and numbers!C{STAT0}': None}, ('Match numbers',), f'Score and numbers!B{STAT0 - 1}'),
        *(({'Added time!C2': v}, ('Board minutes',), 'Added time!B4') for v in ('x', '3+1', '4+', '++3')), ({'Added time!C2': 2.5}, ('Board minutes',), 'Added time!B4'),
        *((c, ('Player heading', 'Player number', 'Player name', 'Player colour', 'Player kit', 'Player numbers'), 'Player!B13') for c in ({'Player!G12': 7}, {'Player!G12': 10, 'Player!K3': 'Top scorer'}, {'Player!C12': 99}, {'Player!C12': '*'}, {'Player!C12': None, 'Player!G12': '?'})),
    ):
        got, said = game(change)
        expect(change, got, {n: broken for n in names}, usual)
        assert set(said) == {where}, (change, said)
    got, said = game({'Player!C12': None, 'Player!G12': 10, 'Added time!C2': '+3', f'Score and numbers!C{STAT0}': 'A|B', **{f'Penalty shoot-out!{c}{r}': 'goal' for r in (4, 5) for c in 'DEFGHIJKL'}, 'Penalty shoot-out!C7': 'miss'})
    expect('changed', got, {'Player name': 'Pablo Ibarra', 'Player number': '10', 'Player colour': 'Sky', 'Player kit': 'Sash', 'Board minutes': '+3', 'Match numbers': lambda v: v.startswith('A/B|56%|44%\n'), 'Kicks 1': 'X ' * 10 + 'O', 'Kicks 2': ('X ' * 10).strip()}, usual)
    assert not said, said

    # Names with signs in them, a team named with a number, one colour for both, a shirt number twice.
    odd = '<HC> *Nor?|, x'
    got, said = game({'Opening!B10': odd, 'Opening!J10': 1905, f'Players!C{P0 + 9}': 'A|B *van? <Berg>, X', 'Opening!H4': datetime.time(18, 45), f'League table!C{C0 + 6}': odd, f'League table!C{C0}': 1905})
    expect('signs', got, {'Team 1': odd, 'Team 2': '1905', 'Kick-off time': '18:45', 'Goal scorer': 'A|B *van? <Berg>, X', 'Scorers': lambda v: v.startswith('1|A/B *van? <Berg>, X|18, 67\n'), 'Starting eleven 1': lambda v: '9|A/B *van? <Berg>, X\n' in v,
           'Table': lambda v: v.startswith('1905|14|10|2|2|31|14|32|1\n<HC> *Nor?/, x|14|9|3|2|28|12|30|1\n')})
    assert not said, said
    for name in ('Harbour City', 2):
        got, said = game({'Opening!B10': name})
        expect('renamed', got, {'Team 1': str(name), 'Table': lambda v: v.split('\n')[1] == 'Quayside Rovers|14|9|3|2|28|12|30|'}, usual)
    for colour, shown in (('Red', 'white'), ('White', 'black')):
        got, said = game({'Opening!E15': colour, 'Opening!N15': colour, 'Player!C12': None, 'Player!G12': 10})
        expect('one colour', got, {'Colour 1': colour, 'Colour 2': colour, 'Player colour': f'Away {colour}'})
        assert said == {'Opening!K17': f'Same colour as the other team: shown in {shown}'}, said
    got, said = game({'Opening!E15': 'Pink', 'Opening!E16': 'Dots'})
    expect('no such colour', got, {n: broken for n in ('Colour 1', 'Kit 1', 'Player colour', 'Player kit')}, usual)
    got, said = game({'Opening!J10': 'Quayside Rovers', f'Players!B{P0 + 7}': 9})
    assert said['Opening!K17'] == 'Both teams have the same name' and said[f'Players!D{P0 + 7}'] == said[f'Players!D{P0 + 9}'] == 'This number is here twice', said
    expect('nobody is 9', got, {'Goal scorer': broken, 'Starting eleven 1': broken})

    # The league: a place given by hand, one given twice, words for numbers.
    teams = lambda got: [line.split('|')[0] for line in got['Table'].split('\n') if line]
    names = teams(usual)
    ties = {f'League table!{c}{C0 + i}': v for i in (3, 4) for c, v in zip('EFGHJ', (3, 4, 7, 15, 25))}
    got, said = game({**ties, f'League table!L{C0 + 5}': 1})
    assert teams(got)[0] == 'Old Quarry' and teams(got).index('Mill Lane') + 1 == teams(got).index('North Common') and not said, (teams(got), said)
    for change, words in (({f'League table!L{C0}': 2, f'League table!L{C0 + 1}': 2}, 'This place is given twice'), ({f'League table!H{C0}': 'x'}, 'Only numbers here'), ({f'League table!C{C0 + 1}': 'Copper Hill'}, 'This team is here twice'), ({'League table!P6': None}, 'Type both numbers')):
        got, said = game(change)
        expect(words, got, {'Table': broken}, usual)
        assert words in said.values(), said

    # Broken formulas and names: errors, never empty texts.
    got, said = game({f'Goal!G{new - 1}': '=1/0', f'Card!G{newc - 1}': '=1/0', f'Substitution!F{news - 1}': '=1/0', f'Goal!E{G0}': '=1/0', 'Penalty shoot-out!C4': '=1/0', 'Player!L7': '=1/0'})
    expect('broken', got, {**of_goals, **of_card, **of_sub, 'Kicks 1': broken, 'Kicks 2': broken, 'Player numbers': broken}, usual)
    got, said = game({f'Players!C{P0 + 9}': '=1/0'})     # Excel reads "-Smith" as a formula
    expect('a broken name', got, {**of_goals, **of_line(1)}, usual)

    # The next match: the ranges that Start here names are cells to type in, and emptied they read as the empty workbook.
    empty, said = game(filled=False)
    kept = {k for k, v in empty.items() if v}
    assert not said and not any(broken(v) for v in empty.values()), (said, empty)
    assert kept == {'Message', 'Colour 1', 'Colour 2', 'Kit 1', 'Kit 2', 'Line-up words', 'Break words', 'Goal word', 'Added time words', 'Score title', 'Shoot-out title', 'Player heading', 'Table title', 'Table headings', 'Under commentator 1', 'Under commentator 2'}, kept
    emptied = workbook.cleared(build(True), NEXT_GAME)
    yes = {'Line-ups!K6': 'yes', 'Line-ups!K26': 'yes'}
    got, said = game({**yes, **emptied})
    of_match = [n for n in usual if n.split()[0] in ('Goal', 'Card', 'Off', 'On', 'Substitution', 'Board', 'Scorers', 'Match', 'Formation', 'Starting', 'Substitutes', 'Coach', 'Kicks') or n.startswith('Player ')]
    for name in {*of_match, 'Goals today'} - {'Player heading'}:
        assert got[name] == empty[name], f'after the ranges are emptied {name} is {got[name]!r}'
    assert not said and got['Goals of team 1'] == '0', (said, got['Goals of team 1'])
    # The first entries of the new match find nothing of the last one.
    got, said = game({**emptied, f'Players!B{P0}': 9, f'Players!C{P0}': 'New Name', **row('Goal', G0, '5', 1, None, 9), 'Line-ups!G17': 9})
    expect('the new match', got, {'Goal scorer': 'New Name', 'Goals today': '1', 'Goal score 1': '1', 'Scorers': '1|New Name|5\n', **of_line(1)})


if __name__ == '__main__':
    check()
    workbook.save(build(True), OUT / 'home-ground-sheet-example.xlsx')
    workbook.save(build(False), OUT / 'home-ground-sheet-empty.xlsx')

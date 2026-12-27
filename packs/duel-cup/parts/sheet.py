"""Writes the two workbooks of Duel Cup and Toon Cup: a filled example and an empty one to start from.

Run: python3 packs/duel-cup/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)

A tab for each graphic, drawn like Duel Cup. A fact is typed once, in a cell with a dashed edge; the
NoaCG tab is what the graphics read (docs/work-specs/type-on-graphic/spec.md, "The workbook").
"""
import pathlib, sys
from openpyxl import Workbook

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))
sys.dont_write_bytecode = True   # nothing to clean up beside the packs
import workbook
from workbook import broken, cell, expect, like_the_sample, same, there, tried

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent
INK, GROUND, PLATE, WHITE, CARD, LIGHT = '0B0C22', '2A2274', '12122E', 'FFFFFF', 'FBFAFF', 'C9C4F5'
RACES = {'Terran': ('1C4BE8', WHITE), 'Zerg': ('B01A63', WHITE), 'Protoss': ('F5B81C', '1B1203'), 'Random': ('26786F', WHITE)}
BIG, TEXT = 'Impact', 'Arial Narrow'   # both come with Excel
KNOCK = [('Q1', 'Quarter-final'), ('Q2', 'Quarter-final'), ('Q3', 'Quarter-final'), ('Q4', 'Quarter-final'), ('S1', 'Semi-final'), ('S2', 'Semi-final'), ('F', 'Final')]
FEEDS = {'S1': ('Q1', 'Q2'), 'S2': ('Q3', 'Q4'), 'F': ('S1', 'S2')}
PAIRS = [(1, 2), (3, 4), (1, 3), (2, 4), (1, 4), (2, 3)]
KO = [c for c, _ in KNOCK]
CODES = KO + [f'{g}{i}' for g in 'ABCD' for i in range(1, 7)]
ROW = {c: 6 + 2 * i for i, c in enumerate(CODES)}      # the first of a match's two rows in Match
M1, MN = ROW['Q1'], ROW['D6'] + 1
MAPS, HID = 'FGHIJKLMN', ['S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA']   # a match's nine maps, and their columns in the margin
SEAT = {(g, n): 5 + 4 * i + n - 1 for i, g in enumerate('ABCD') for n in (1, 2, 3, 4)}   # a seat's row in Players
SPOT = {'Q1': ('B', 5), 'Q2': ('B', 14), 'Q3': ('N', 5), 'Q4': ('N', 14), 'S1': ('E', 9), 'F': ('H', 9), 'S2': ('K', 9)}   # where a match stands in Bracket
TYPED = {c: (at[0], at[1] + (3 if c in FEEDS else 0)) for c, at in SPOT.items()}                                              # and where its players are typed
PLACES = {k: [f'Bracket!${c}${r}:${c}${r + 1}' for code, (c, r) in TYPED.items() if code[0] == k] for k in 'QSF'}
SIDES = {'Q': '$AD$6:$AE$13', 'S': '$AD$14:$AE$17', 'F': '$AD$18:$AE$19'}

NAMES, LOOKS, TEAMS = 'Players!$C$5:$C$20', 'Players!$D$5:$D$20', 'Players!$E$5:$E$20'
CODE_LIST, NOW = f'Match!$B${M1}:$B${MN}', 'Match!$S$3'
KNOCKOUT, GROUPS, ON, SEATS = (f'Match!${ref}' for ref in ('S$1', 'T$1', 'T$2', 'T$3'))   # in the margin of Match: what each of them has to correct

TITLES = ['Tidewater Reach', 'Cinder Shelf', 'Pale Orchard', 'Glass Meridian', 'Low Tide Station', 'Old Harrow', 'Kestrel Point']
EXAMPLE = {
    'event': {'Event name': 'Winter Open', 'On now': 'S2', 'Caster 1': 'Maria Lind', 'Under caster 1': '@marialind', 'Caster 2': 'Tom Okafor', 'Under caster 2': '@okafor_casts'},
    'players': [('Kessa', 'Terran'), ('Drayk', 'Zerg'), ('Fenn', 'Zerg'), ('Castellane', 'Protoss'), ('Orrin', 'Zerg'), ('LuMiNoS', 'Protoss'), ('Marrow', 'Terran'), ('Tazzet', 'Zerg'),
                ('Novik', 'Protoss'), ('IcEbReAkEr', 'Terran'), ('Vireo', 'Protoss'), ('Juniper', 'Zerg')],
    'knock': {'Q1': ('Kessa', 'Fenn'), 'Q2': ('LuMiNoS', 'Drayk'), 'Q3': ('Orrin', 'IcEbReAkEr'), 'Q4': ('Novik', 'Marrow')},
    # Who won each map, 1 or 2; a dot is a map still to come.
    'won': {'Q1': '1121', 'Q2': '12212', 'Q3': '111', 'Q4': '21121', 'S1': '1121', 'S2': '112..',
            'A1': '121', 'A2': '11', 'A3': '11', 'A4': '11', 'A5': '11', 'A6': '121', 'B1': '11', 'B2': '11', 'B3': '11', 'B4': '11', 'B5': '11', 'B6': '11',
            'C1': '121', 'C2': '121', 'C3': '11', 'C4': '11', 'C5': '11', 'C6': '121'},
}
# What is emptied for the next event, as Start here and HOW-TO.md say it.
NEXT = [('Match', 'F3', f'F{M1}:N{MN}', f'O{M1}:O{MN}'), ('Bracket', *(f'{c}{r}:{c}{r + 1}' for c, r in TYPED.values())), ('Players', 'C5:F20')]


def count(name, *lists):
    return '(' + '+'.join(f'SUMPRODUCT({same(x, name)}*1)' for x in lists) + ')'


def sure(ref):
    """A name in Players that can go out: it stands there once, and is more than a space."""
    return f'AND({count(ref, NAMES)}=1,TRIM({ref}&"")<>"")'


def player(ref, column):
    """A column of Players for a name that stands there once, or an empty text."""
    return f'IF({ref}&""="","",IF({count(ref, NAMES)}=1,INDEX({column},SUMPRODUCT({same(NAMES, ref)}*(ROW({NAMES})-4)))&"",NA()))'


def race(ref):
    """A race as it stands in the list. Empty is right, any other word is an error."""
    return f'IF({ref}&""="","",IF(SUMPRODUCT(({{{";".join(chr(34) + r + chr(34) for r in RACES)}}}={ref})*1)>0,{ref}&"",NA()))'


def whole(ref, most):
    return f'IF(ISNUMBER({ref}),AND({ref}>=0,{ref}=INT({ref}),{ref}<={most}),{ref}&""="")'


def comes(code):
    """Whether a knockout match can still have a winner: both places are filled, or will be."""
    sides = [there(f'{own}{ROW[code]}') for own in ('AB', 'AC')]
    return 'AND(' + ','.join(f'OR({side},{comes(before)})' for side, before in zip(sides, FEEDS[code])) + ')' if code in FEEDS else f'AND({",".join(sides)})'


def waits(field, matches, follows=True):
    """What the top of a tab says while its graphic waits: only the matches that feed it, and Players if there is anything."""
    look = f'"Look"&IF({matches}="",""," in Match at"&{matches})&IF(AND({matches}<>"",{SEATS}=""),"",IF({matches}="",""," and")&" at the red words in Players")'
    return f'=IF(ISERROR({field}),"This graphic waits. "&' + (f'IF(ISERROR({NOW}),"Choose the match again, at the top of Match",{look})' if follows else look) + ',"")'


SHOWN = {'Players': 'I', 'Match': 'R', 'Groups': 'M'}   # the last column before the margin


class Tab(workbook.Tab):
    ground, ink, dim, soft, mark, big, text = GROUND, INK, LIGHT, '8F88D8', '2A2274', BIG, TEXT

    def __init__(self, wb, title, widths, rows, tall=24):
        super().__init__(wb, title, widths, rows, tall)
        self.ws.print_area = f'A1:{SHOWN.get(title, self.last)}{rows}'   # the margin stays off the paper

    def look(self, ref, race_, only=''):
        """These cells in the colour of the race a cell names."""
        for name, (bg, fg) in RACES.items():
            self.when(ref, f'AND({race_}="{name}"{only})', bg, fg)

    def check(self, ref, formula):
        """Red words need a light ground, while there are any."""
        self.when(ref, f'{ref.split(":")[0]}<>""', 'FFE3E8', 'C00000')
        return super().check(ref, formula)


def build(filled):
    wb = Workbook()
    wb.remove(wb.active)
    ex = EXAMPLE if filled else {'event': {}, 'players': [], 'knock': {}, 'won': {}}
    said = lambda what, usual=None: ex['event'].get(what, usual)
    typed, listed = dict(typed=True), dict(row=True)

    # ---- Start here ----
    st = Tab(wb, 'Start here', [3, 120, 3], 36, 22)
    text = [
        ('Duel Cup and Toon Cup', 2), ('Each tab looks like one graphic. Type where the value shows.', 1),
        ('Cells with a dashed edge are yours. Everything else is worked out for you.', 0),
        ('', 0), ('Before the event', 1),
        ('1. Players: up to sixteen, with name and race. If you play groups, the four seats beside each letter are a group.', 0),
        ('2. Bracket: the players of the quarter-finals. With fewer than eight, choose a player in the round they start in.', 0),
        ('3. Opening, Groups, Champion and Casters: the event, the titles and the names.', 0),
        ('', 0), ('During the event', 1),
        ('1. Match: choose the match that is on, at the top. Opening and Match follow it.', 0),
        ('2. In its two rows, type the maps from the left, and 1 or 2 under each one when it has a winner. The score, the bracket and the groups follow.', 0),
        ('3. When the match is over, choose yes under Finished. The winner then moves on.', 0),
        ('Save the file after each change. What you save goes to the graphics, also to one that is on air.', 0),
        ('', 0), ('Connect it in NoaCG', 1),
        ('In Chrome or Edge, press "Make my sheet" in the Data tab of NoaCG. It saves a new, filled example and connects every graphic to it. If this file came that way, it is connected already. A file that you filled in yourself is connected like this:', 0),
        ('Excel, without it: save and close this file. In NoaCG select the first graphic, press "Connect data", then "Local file", and pick the NoaCG sheet. Open the file in Excel again, turn AutoSave off and press Ctrl+S after each change.', 0),
        ('Google Sheets: upload this file to Google Drive, open it as a Google Sheet, share it as "Anyone with the link", open the NoaCG tab and copy the address. In NoaCG select the first graphic, press "Connect data" and paste the address.', 0),
        ('Then press "Fill more graphics" in the Data tab. It connects the others to the same file.', 0),
        ('', 0), ('The next event', 1),
        ('Empty this same file, so the graphics stay connected. Drag over the cells with a dashed edge and press Delete. Save before you type the new event:', 0),
        (f'Match: F3, F{M1} to N{MN}, and O{M1} to O{MN}. Bracket: the two names of each match, and the cells under the semi-finals and the final. Players: C5 to F20. Then type over Opening and Casters.', 0),
        ('', 0), ('Good to know', 1),
        ('Red words say what to correct. Until then the graphics keep what they had.', 0),
        ('Groups are ordered by matches won, then map difference, then maps won. If two players are still level, type 1 and 2 under Tie order in Players.', 0),
        ('If somebody leaves a group, empty the name and the matches are not counted. Empty the maps too before somebody new sits there.', 0),
        ('If you change a name, choose it again in Bracket. A map you do not know yet: type Game 4 for its name.', 0),
        ('The NoaCG tab is what the graphics read. Do not type there or rename it.', 0),
    ]
    for r, (words, big) in enumerate(text, 2):
        st.put(f'B{r}', words, None, WHITE, {0: 12, 1: 14, 2: 30}[big], 'left', BIG if big else TEXT, False, wrap=True)
        st.tall({r: {0: 20 if len(words) < 150 else 38, 1: 28, 2: 54}[big] if words else 10})

    # ---- Opening ----
    op = Tab(wb, 'Opening', [3, *[15] * 7, 3], 12, 26)
    op.tall({1: 14, 2: 24, 3: 58, 4: 34, 5: 12, 8: 14, 9: 20})
    for a, z, name in (('B', 'C', 'Terran'), ('D', 'F', 'Zerg'), ('G', 'H', 'Protoss')):
        op.paint(f'{a}2:{z}7', RACES[name][0])
    op.put('B3:H3', said('Event name'), PLATE, WHITE, 40, face=BIG, **typed)
    op.put('C4:G4', said('Message', 'Starting soon'), CARD, size=22, face=BIG, **typed)
    op.put('B6:D7', '=IFERROR(NoaCG!$B$3,"…")', PLATE, WHITE, 18)
    for (a, z), name, look in ((('E', 'F'), 4, 5), (('G', 'H'), 7, 8)):
        op.put(f'{a}6:{z}7', f'=IFERROR(IF(NoaCG!$B${name}="","To be decided",NoaCG!$B${name}),"…")', '3B3F73', WHITE, 20, face=BIG), op.look(f'{a}6:{z}7', f'NoaCG!$B${look}')
    op.check('B9:H9', waits('NoaCG!$B$4', ON))
    op.note('B10:H10', 'The round and the players follow the match that is on, at the top of Match.')

    # ---- Players: four groups of four seats ----
    pl = Tab(wb, 'Players', [3, 9, 32, 16, 26, 13, 3, 44, 3, *[3] * 8], 22, 25)
    pl.tall({1: 10, 2: 46, 3: 20, 4: 20})
    pl.put('B2:F2', 'PLAYERS', None, WHITE, 32, 'left', BIG)
    for c, words in zip('BCDEF', ('Group', 'Name', 'Race', 'Team (optional)', 'Tie order')):
        pl.note(f'{c}4', words, at='center')
    for i, g in enumerate('ABCD'):
        pl.put(f'B{5 + 4 * i}:B{8 + 4 * i}', g, PLATE, WHITE, 34, face=BIG)
    # Margin: J the race, K to N matches and maps won and lost, O the order, P the place in the group, Q the line.
    for (g, n), r in SEAT.items():
        i = r - 5
        name, kind = ex['players'][i] if i < len(ex['players']) else (None, None)
        bg = (CARD, 'E9E6FA')[(i // 4) % 2]
        pl.put(f'C{r}', name, bg, size=18, at='left', face=BIG, **listed), pl.put(f'D{r}', kind, bg, size=14, **listed), pl.put(f'E{r}', None, bg, size=14, **listed), pl.put(f'F{r}', None, bg, size=14, **listed)
        pl.look(f'C{r}:D{r}', f'$D{r}')
        pl.aside(f'J{r}', f'={race(f"D{r}")}')
        mine = [(ROW[f'{g}{k}'], pair.index(n)) for k, pair in enumerate(PAIRS, 1) if n in pair]
        total = lambda col: '+'.join(col(b, side) for b, side in mine)
        pl.aside(f'K{r}', '=' + total(lambda b, side: f'IF(Match!$AK${b}={side + 1},1,0)')), pl.aside(f'L{r}', '=' + total(lambda b, side: f'IF(Match!$AK${b}={2 - side},1,0)'))
        pl.aside(f'M{r}', '=' + total(lambda b, side: f'Match!${"AI AJ".split()[side]}${b}')), pl.aside(f'N{r}', '=' + total(lambda b, side: f'Match!${"AJ AI".split()[side]}${b}'))
        pl.aside(f'O{r}', f'=IF(C{r}&""="","",IF(AND({sure(f"C{r}")},{whole(f"F{r}", 99)}),K{r}*100000000+(M{r}-N{r})*1000000+M{r}*10000-N(F{r})*100-ROW(),NA()))')
        top = 5 + 4 * (i // 4)
        pl.aside(f'P{r}', f'=IF(O{r}="","",1+' + '+'.join(f'IF($O${x}="",0,IF($O${x}>O{r},1,0))' for x in range(top, top + 4)) + ')')
        pl.aside(f'Q{r}', f'=IF(P{r}="","","{g}|"&P{r}&"|"&{cell(f"C{r}")}&"|"&J{r}&"|"&K{r}&"|"&L{r}&"|"&M{r}&"|"&N{r}&"|"&IF(AND(P{r}<=Groups!$T$3,K{r}+L{r}>0),"through","")&CHAR(10))')
        pl.when(f'C{r}:F{r}', f'ISERROR($C{r}&$D{r}&$E{r}&$F{r})', 'C00000', WHITE)
        pl.check(f'H{r}', f'=IF(ISERROR(C{r}&D{r}&E{r}&F{r}),"Type the red cell again",IF(C{r}&""="","",IF(TRIM(C{r}&"")="","Type the name, or empty the cell",IF(IFERROR({count(f"C{r}", NAMES)}>1,FALSE),"This name is here twice",IF(ISERROR(J{r}),"Choose a race from the list",IF({whole(f"F{r}", 99)},"","The tie order is a whole number, such as 1"))))))')
    pl.menu('D5:D20', '"' + ','.join(RACES) + '"')
    pl.note('B21:F21', 'Without groups the letters mean nothing: use any seat.')
    pl.note('B22:F22', 'Tie order: only to split players who are level after a group. 1 stands above 2.')

    # ---- Match: the match that is on, and two rows for each one, straight under each other ----
    mt = Tab(wb, 'Match', [3, 8, 26, 7, 15, *[14] * 9, 11, 18, 52, 3, *[3] * 28], MN + 1, 21)
    mt.tall({1: 12, 2: 8, 3: 40, 4: 20, 5: 20})
    mt.put('B3:E3', 'MATCH ON NOW', None, WHITE, 24, 'right', BIG)
    mt.put('F3', said('On now'), CARD, size=24, face=BIG, **typed)
    mt.menu('F3', '"' + ','.join(CODES) + '"', why='Choose a match, such as S1 or A3.')
    mt.aside('S3', f'=IF(F3&""="","",IF({count("F3", CODE_LIST)}=1,F3&"",NA()))')
    mt.put('G3:O3', '=IFERROR(IF(S3="","Choose the match",IF(NoaCG!$B$4="","To be decided",NoaCG!$B$4)&"  –  "&IF(NoaCG!$B$7="","To be decided",NoaCG!$B$7)),"…")', None, WHITE, 20, 'left', BIG)
    # What to look at, with its row: the matches with a fault, the knockout and the groups.
    for ref, codes in (('S1', KO), ('T1', CODES[7:])):
        mt.aside(ref, '=' + '&'.join(f'IF($AN${ROW[c]}="",""," {c} (row {ROW[c]})")' for c in codes))
    mt.aside('S2', '=S1&T1')
    on = lambda col: f'INDEX(${col}${M1}:${col}${MN},MATCH($S$3,$B${M1}:$B${MN},0))'
    feeds = lambda c: (c, *(x for later, before in FEEDS.items() if c in before for x in feeds(later)))      # a match and those it leads to
    fed = '&'.join(f'IF(OR($AN${ROW[c]}="",AND({",".join(f"$S$3<>{chr(34)}{x}{chr(34)}" for x in feeds(c))})),""," {c} (row {ROW[c]})")' for c in KO)
    mt.aside('T2', f'=IFERROR(IF(S3="","",IF(COUNT(MATCH(S3,$B${M1}:$B${ROW["F"]},0))=1,{fed},IF({on("AN")}="",""," "&S3&" (row "&(MATCH(S3,$B${M1}:$B${MN},0)+{M1 - 1})&")"))),"")')
    mt.aside('T3', '=IF(SUMPRODUCT((Players!$H$5:$H$20<>"")*1)=0,"","x")')
    mt.check('B4:Q4', '=IF(ISERROR(S3),"Choose a match from the list, such as S1 or A3. ","")&IF(S2="","","Red words to look at:"&S2)&IF(T3="","",IF(S2="","Look at"," and")&" the red words in Players")')
    for i, c in enumerate(MAPS):
        mt.note(f'{c}5', i + 1, at='center')
    mt.note('O5', 'Finished', at='center'), mt.note('P5', 'Round', at='center')
    mt.ws.freeze_panes = 'F6'
    for i, code in enumerate(CODES):
        b, knock = ROW[code], code in KO
        band = i % 2 if knock else (i - 7) // 6 % 2
        bg = (CARD, 'E9E6FA')[band]
        mt.put(f'B{b}:B{b + 1}', code, PLATE, WHITE, 18, face=BIG), mt.when(f'B{b}:B{b + 1}', f'$S$3="{code}"', WHITE, INK)
        mt.note(f'E{b}', 'Map', 11, 'right'), mt.note(f'E{b + 1}', 'Winner, 1 or 2', 11, 'right')
        # In the margin: AB and AC the players, AD and AE the same without errors, AF and AG races, AH an error while the
        # match can't go out, AI and AJ the score, AK the side that won, AL its name, AM the line of the bracket,
        # AN what is wrong, AO the maps, AP and AQ the teams.
        if knock:
            c, r = TYPED[code]
            hand = [f'Bracket!${c}${r + t}' for t in (0, 1)]
            for t, own in enumerate(('AB', 'AC')):
                arrives = f'AL{ROW[FEEDS[code][t]]}' if code in FEEDS else '""'
                mt.aside(f'{own}{b}', f'=IF({hand[t]}&""="",{arrives},IF(AND({count(hand[t], NAMES)}=1,{count(hand[t], *PLACES[code[0]])}=1),{hand[t]}&"",NA()))')
            for own, col, source in (('AB', 'AF', LOOKS), ('AC', 'AG', LOOKS), ('AB', 'AP', TEAMS), ('AC', 'AQ', TEAMS)):
                found = player(f'{own}{b}', source.replace('$D', '$J') if source == LOOKS else source)
                mt.aside(f'{col}{b}', f'={found}')
        else:
            for t, (own, col, team) in enumerate((('AB', 'AF', 'AP'), ('AC', 'AG', 'AQ'))):
                seat = SEAT[code[0], PAIRS[int(code[1]) - 1][t]]
                mt.aside(f'{own}{b}', f'=IF(Players!$C${seat}&""="","",IF({sure(f"Players!$C${seat}")},Players!$C${seat}&"",NA()))'), mt.aside(f'{col}{b}', f'=IF({own}{b}="","",Players!$J${seat})'), mt.aside(f'{team}{b}', f'=IF({own}{b}="","",Players!$E${seat}&"")')
        mt.aside(f'AD{b}', f'=IFERROR(AB{b},"")'), mt.aside(f'AE{b}', f'=IFERROR(AC{b},"")')
        for t, (own, look, pts) in enumerate((('AB', 'AF', 'AI'), ('AC', 'AG', 'AJ'))):
            mt.put(f'C{b + t}', f'="{t + 1}  "&IFERROR(IF({own}{b}="","To be decided",{own}{b}),"…")', '3B3F73', WHITE, 14, 'left')
            mt.put(f'D{b + t}', f'=IFERROR({pts}{b},"…")', '3B3F73', WHITE, 16, face=BIG)
            mt.look(f'C{b + t}:D{b + t}', f'${look}${b}')
        won = ex['won'].get(code, '')
        for k, (c, h) in enumerate(zip(MAPS, HID)):
            m, w = f'{c}{b}', f'{c}{b + 1}'
            mt.put(m, TITLES[(k + (0 if knock else i)) % 7] if k < len(won) else None, bg, size=13, **listed), mt.put(w, int(won[k]) if k < len(won) and won[k] != '.' else None, bg, size=14, face=BIG, **listed)
            if k == 0:      # one rule for all nine: the columns are relative
                for t in (1, 2):
                    mt.look(f'{m}:N{b + 1}', f'${("AF", "AG")[t - 1]}${b}', f',{c}${b + 1}&""="{t}"')
                mt.when(f'{m}:N{b + 1}', f'ISERROR({h}${b})', 'F8C9CC', 'A01020')
            mt.aside(f'{h}{b + 1}', f'=IF({w}&""="","",IF(OR({w}&""="1",{w}&""="2"),VALUE({w}),NA()))')
            place = '1' if k == 0 else f'1+SUMPRODUCT((TRIM($F{b}:{MAPS[k - 1]}{b}&$F{b + 1}:{MAPS[k - 1]}{b + 1})<>"")*1)'
            mt.aside(f'{h}{b}', f'=IF(TRIM({m}&"")&{w}="","",IF(TRIM({m}&"")="","Game "&{place},{cell(m)})&"|"&{h}{b + 1}&CHAR(10))')
        end = b + 1
        mt.put(f'O{b}:O{end}', 'yes' if filled and code not in ('S2', 'F') and code[0] != 'D' else None, bg, size=16, face=BIG, **typed)
        mt.menu(f'O{b}', '"yes"', why='Choose yes, or leave it empty.')
        mt.put(f'P{b}:P{end}', dict(KNOCK)[code] if knock else f'Group {code[0]}', bg, size=13, **typed)
        half = lambda n: f'SUMPRODUCT(($S{end}:$AA{end}={n})*1)'
        missing, fin = f'OR(AD{b}="",AE{b}="")', f'O{b}&""'
        twice = '+'.join(f'IF({own}{b}="",0,{count(f"{own}{b}", SIDES[code[0]])}-1)' for own in ('AD', 'AE')) if knock else '0'
        # A knockout match with a result and nobody on one side is a fault. In a group the player has left: the match no longer counts.
        mt.aside(f'AH{b}', f'=IF({twice}>0,NA(),IF({half(1)}+{half(2)}>0,IF({missing},NA(),1),1))')
        for own, n in (('AI', 1), ('AJ', 2)):
            sum_ = f'IF(SUMPRODUCT(ISERROR($S{b}:$AA{b})*1)>0,NA(),{half(n)})'     # a map name that is an error holds the result too
            mt.aside(f'{own}{b}', f'=IF(ISERROR(AH{b}),NA(),{sum_})' if knock else f'=IF({missing},0,{sum_})')
        over = f'IF({fin}="","",IF({fin}="yes",IF(AI{b}=AJ{b},NA(),IF(AI{b}>AJ{b},1,2)),NA()))'
        mt.aside(f'AK{b}', f'={over}' if knock else f'=IF({missing},"",{over})')
        mt.aside(f'AL{b}', f'=IF(AK{b}="","",IF(AK{b}=1,AB{b},AC{b}))')
        score = lambda own: f'IF(AI{b}+AJ{b}=0,"",{own}{b})'
        mt.aside(f'AM{b}', f'=B{b}&"|"&{cell(f"P{b}")}&"|"&{cell(f"AB{b}")}&"|"&AF{b}&"|"&{score("AI")}&"|"&{cell(f"AC{b}")}&"|"&AG{b}&"|"&{score("AJ")}&"|"&AK{b}&"|"&IF(AND(B{b}=$S$3,AK{b}=""),"now","")' if knock else None)
        mt.aside(f'AO{b}', '=' + '&'.join(f'{h}{b}' for h in HID))
        gone = f'OR(IFERROR(AB{b}="",FALSE),IFERROR(AC{b}="",FALSE))'
        words = f'IF({half(1)}+{half(2)}=0,IF({fin}="","",IF({fin}<>"yes","Finished takes yes, or nothing","Finished, but no map has a winner")),IF({gone},{{gone}},IF({fin}="","",IF({fin}<>"yes","Finished takes yes, or nothing",IF({half(1)}={half(2)},"Finished, but nobody has won more maps","")))))'
        if knock:
            # Somebody can still arrive, so the name is not to be typed: the match before has no yes yet.
            empty = '"A player is missing. Type the name in Bracket"'
            for before, own in zip(FEEDS.get(code, ())[::-1], ('AC', 'AB')):
                empty = f'IF(AND(NOT({there(f"{own}{b}")}),{comes(before)}),"Waits for {before}: no yes under Finished",{empty})'
            words = words.replace('{gone}', empty)
            names = '""'
            for ref in hand[::-1]:
                names = f'IF(AND({ref}&""<>"",{count(ref, NAMES)}<>1),{ref}&IF({count(ref, NAMES)}=0," is not in Players"," is twice in Players"),IF(AND({ref}&""<>"",{count(ref, *PLACES[code[0]])}>1),{ref}&" has two places in this round",{names}))'
            mt.aside(f'AR{b}', f'={names}')
            words = f'IF(AR{b}<>"",AR{b},IF({twice}>0,"A player has two places in this round",{words}))'
        else:
            # Said, but no fault: only the graphic of the match that is on waits for it.
            words = words.replace('{gone}', f'IF($S$3="{code}","A player has left, so this match waits","")')
        mt.aside(f'AN{b}', f'=IFERROR(IF(SUMPRODUCT(ISERROR($S{end}:$AA{end})*1)>0,"A winner is 1 or 2, or empty",IF(SUMPRODUCT(ISERROR($S{b}:$AA{b})*1)>0,"Type the red map again",IF(ISERROR(P{b}),"Type the name of the round again",{words}))),"Type the red cell again, here or in Bracket")')
        # Nothing to correct here: it waits for a player, or for nobody.
        left = f'IF(AND(ISERROR(AB{b}),{hand[0]}&""=""),"Waits for {FEEDS[code][0]}",IF(AND(ISERROR(AC{b}),{hand[1]}&""=""),"Waits for {FEEDS[code][1]}",""))' if code in FEEDS else '""' if knock else f'IF(ISERROR(AB{b}&AC{b}),"Look at the red words in Players",IF(AND({missing},COUNTA(F{end}:N{end})>0),"A player has left, so this match is not in the table",""))'
        mt.put(f'Q{b}:Q{end}', f'=IF(AN{b}<>"",AN{b},{left})', None, 'C00000', 12, 'left', wrap=True), mt.when(f'Q{b}:Q{end}', f'$Q${b}<>""', 'FFE3E8', 'C00000')
        mt.menu(f'F{end}:N{end}', '"1,2"', why='1 is the upper player, 2 the lower one.')
    # All that follows the match that is on, one under the other: it goes out together or not at all.
    FOLLOW = ('P', 'AB', 'AF', 'AP', 'AC', 'AG', 'AQ', 'AO', 'AH')
    for i, col in enumerate(FOLLOW, 6):
        mt.aside(f'AT{i}', f'=IF($S$3="","",{on(col)}&"")')
    mt.aside('AT5', '=IF(ISERROR(' + '&'.join(f'AT{i}' for i in range(6, 6 + len(FOLLOW))) + '),NA(),1)')

    # ---- Bracket: the first round is typed here ----
    br = Tab(wb, 'Bracket', [3, 24, 6, 3, 24, 6, 3, 26, 7, 3, 24, 6, 3, 24, 6, 3], 19, 24)
    br.tall({1: 12, 2: 46, 17: 20})
    br.put('E2:L2', 'Playoffs', CARD, size=32, face=BIG, **typed)
    for code, (c, r) in SPOT.items():
        b, d = ROW[code], chr(ord(c) + 1)
        br.note(f'{c}{r - 1}:{d}{r - 1}', f'="{code}  "&Match!$P${b}')
        hand = ex['knock'].get(code, (None, None))
        for t, (own, look, pts) in enumerate((('AB', 'AF', 'AI'), ('AC', 'AG', 'AJ'))):
            here = f'{c}{r + t}'
            if code in FEEDS:
                br.put(here, f'=IFERROR(Match!{own}{b}&"","…")', PLATE, WHITE, 16, 'left')
                br.put(f'{c}{r + 3 + t}', None, CARD, size=13, at='left', **typed), br.menu(f'{c}{r + 3 + t}', NAMES, why='Choose a player from the Players tab.')
            else:
                br.put(here, hand[t], CARD, size=16, at='left', **typed), br.menu(here, NAMES, why='Choose a player from the Players tab.')
            br.put(f'{d}{r + t}', f'=IFERROR(IF(Match!AI{b}+Match!AJ{b}=0,"",Match!{pts}{b}),"…")', PLATE, WHITE, 16, face=BIG)
            br.look(f'{here}:{d}{r + t}', f'Match!${look}${b}', f',Match!$AK${b}<>{2 - t}')
            if code not in FEEDS:
                br.when(here, f'Match!$AK${b}={2 - t}', PLATE, WHITE)     # who lost, dark as on the graphic
        if code in FEEDS:
            br.note(f'{c}{r + 2}:{d}{r + 2}', 'Starts in this round:')
    br.check('B17:O17', waits('$R$3', KNOCKOUT))
    br.aside('R3', '=IF(ISERROR(' + '&'.join(f'Match!AM{ROW[c]}' for c in KO) + '),NA(),"")')
    br.note('B18:O18', 'Eight players start in the quarter-finals, four in the semi-finals, two in the final. A player without an opponent starts in the next round.')
    br.note('B19:O19', 'A winner moves on when its match has a yes under Finished, in Match.')

    # ---- Groups ----
    gr = Tab(wb, 'Groups', [3, *[27, 9, 3] * 4, *[3] * 8], 17, 24)
    gr.tall({1: 12, 2: 46, 4: 36, 13: 20})
    gr.put('B2:F2', 'Group stage', CARD, size=32, at='left', face=BIG, **typed)
    gr.note('H2:I2', 'How many go through from each group', 13, 'right'), gr.put('K2', 2, CARD, size=22, face=BIG, **typed)
    gr.aside('T3', f'=IF({whole("K2", 4)},N(K2),NA())')
    for i, g in enumerate('ABCD'):
        c, d = 'BEHK'[i], 'CFIL'[i]
        gr.put(f'{c}4', g, None, WHITE, 28, 'left', BIG)
        top = 5 + 4 * i
        for k in range(1, 5):
            r = 3 + 2 * k
            seat = f'MATCH({k},Players!$P${top}:$P${top + 3},0)'
            at = lambda col: f'INDEX(Players!${col}${top}:${col}${top + 3},{seat})'
            shown = lambda words: f'=IF(COUNT(Players!$P${top}:$P${top + 3})+SUMPRODUCT(ISERROR(Players!$P${top}:$P${top + 3})*1)<{k},"",IFERROR({words},"…"))'
            gr.aside(f'{"PQRS"[i]}{r}', f'=IFERROR({at("J")},"")'), gr.aside(f'{"PQRS"[i]}{r + 1}', f'=IFERROR(AND({k}<=$T$3,{at("K")}+{at("L")}>0),FALSE)')
            gr.put(f'{c}{r}', shown(f'{at("C")}&""'), PLATE, WHITE, 18, 'left', BIG), gr.put(f'{c}{r + 1}', shown(f'"Maps "&{at("M")}&"\u2013"&{at("N")}'), PLATE, WHITE, 11, 'left', bold=False)
            gr.put(f'{d}{r}:{d}{r + 1}', shown(f'{at("K")}&"\u2013"&{at("L")}'), PLATE, WHITE, 20, face=BIG)
            gr.look(f'{c}{r}:{d}{r + 1}', f'${"PQRS"[i]}${r}', f',${"PQRS"[i]}${r + 1}')
    gr.aside('T4', '=IF(ISERROR(' + '&'.join(f'Players!Q{r}' for r in SEAT.values()) + '),NA(),"")')
    gr.check('B13:L13', '=IF(ISERROR(T3),"Type how many go through: a number from 0 to 4",' + waits('$T$4', GROUPS, False)[1:] + ')')
    gr.note('B14:L14', 'The order follows the results: matches won, then map difference, then maps won. Players and Tie order are in Players.')

    # ---- Casters ----
    ca = Tab(wb, 'Casters', [3, 34, 6, 34, 3], 7, 30)
    ca.tall({1: 14, 2: 44, 4: 12})
    for i, c in enumerate('BD', 1):
        ca.put(f'{c}2', said(f'Caster {i}'), PLATE, WHITE, 28, face=BIG, **typed), ca.put(f'{c}3', said(f'Under caster {i}'), PLATE, LIGHT, 15, **typed)
    ca.note('B5:D5', 'The second line is small, such as a social name. Leave the second name empty for one caster.')

    # ---- Champion ----
    ch = Tab(wb, 'Champion', [3, *[17] * 5, 3], 9, 30)
    ch.tall({1: 14, 4: 60, 5: 34, 7: 20})
    F = ROW['F']
    champ = f'Match!$AL${F}'
    side = lambda one, two: f'IF({champ}="","",IF(Match!$AK${F}=1,Match!${one}${F},Match!${two}${F}))'
    ch.paint('B2:F6', PLATE), ch.look('B2:F6', '$H$1')
    ch.put('B2:C2', '=Opening!$B$3&""', PLATE, WHITE, 14, 'left'), ch.look('B2:C2', '$H$1')
    ch.put('B3:D3', 'Champion', CARD, size=22, at='left', face=BIG, **typed)
    ch.put('B4:F4', f'=IFERROR(IF({champ}="","To be decided",{champ}),"…")', PLATE, WHITE, 44, 'left', BIG), ch.look('B4:F4', '$H$1')
    result = f'IF({champ}="","",MAX(Match!$AI${F}:$AJ${F})&"\\u2013"&MIN(Match!$AI${F}:$AJ${F})&" against "&{side("AC", "AB")})'.replace('\\u2013', '\u2013')
    ch.aside('H1', f'={side("AF", "AG")}'), ch.aside('H2', f'={result}'), ch.aside('H3', f'={side("AP", "AQ")}'), ch.aside('H4', f'=IF(ISERROR({champ}&H1&H2&H3),NA(),1)')
    ch.put('B5:D5', '=IFERROR(H2,"…")', PLATE, WHITE, 18, 'left')
    ch.check('B7:F7', waits('$H$4', KNOCKOUT, False))
    ch.note('B8:F8', 'The winner of the final, once it has a yes under Finished in Match.')

    # ---- What the graphics read ----
    follows = lambda i: f'=IF(ISERROR(Match!$AT$5),NA(),Match!$AT${i})'
    best = lambda value: f'=IF(ISERROR(Champion!$H$4),NA(),{value}&"")'
    plain = lambda ref: f'={ref}&""'
    rows = [
        ('Event', plain('Opening!$B$3')), *((name, follows(i)) for i, name in enumerate(('Round', 'Player 1', 'Race 1', 'Team 1', 'Player 2', 'Race 2', 'Team 2', 'Maps'), 6)),
        ('Message', plain('Opening!$C$4')), ('Bracket title', plain('Bracket!$E$2')), ('Bracket', '=' + '&CHAR(10)&'.join(f'Match!$AM${ROW[c]}' for c in KO)),
        ('Groups title', plain('Groups!$B$2')), ('Groups', '=' + '&'.join(f'Players!$Q${r}' for r in SEAT.values())),
        ('Caster 1', plain('Casters!$B$2')), ('Under caster 1', plain('Casters!$B$3')), ('Caster 2', plain('Casters!$D$2')), ('Under caster 2', plain('Casters!$D$3')),
        ('Champion heading', plain('Champion!$B$3')), ('Champion', best(champ)), ('Champion race', best('Champion!$H$1')), ('Champion team', best('Champion!$H$3')), ('Champion result', best('Champion!$H$2')),
    ]
    workbook.noacg(wb, rows, HERE)
    return workbook.finish(wb, ['Start here', 'Opening', 'Players', 'Match', 'Bracket', 'Groups', 'Casters', 'Champion', 'NoaCG'])


def check():
    """The failure cases of the spec, each typed into the filled example (or the empty workbook)."""
    usual, said = tried(build(True))
    assert not said, said
    game = lambda change=None, filled=True: tried(build(filled), change)
    m = lambda code, won, *maps: {f'Match!{MAPS[k]}{ROW[code] + 1}': w for k, w in enumerate(won)} | {f'Match!{MAPS[k]}{ROW[code]}': name for k, name in enumerate(maps)}
    yes = lambda code, v='yes': {f'Match!O{ROW[code]}': v}
    lists = {'Bracket': broken}
    now = {n: broken for n in ('Round', 'Player 1', 'Race 1', 'Team 1', 'Player 2', 'Race 2', 'Team 2', 'Maps')}
    best = {n: broken for n in ('Champion', 'Champion race', 'Champion team', 'Champion result')}
    like_the_sample(usual, HERE, {*now, *best, 'Bracket', 'Groups'})   # the graphics' samples show another match
    line = lambda got, code: next(x for x in got['Bracket'].split('\n') if x.startswith(code + '|'))
    seat = lambda got, name: next(x for x in got['Groups'].split('\n') if f'|{name}|' in x)

    # A winner that is not 1 or 2: in the match that is on, in an earlier one, in a group.
    for w in ('x', 3, 'Orrin', '?', 1.5):
        got, said = game(m('S2', (1, 1, 2, w)))
        expect(w, got, {**lists, **now}, usual)
        assert said[f'Match!Q{ROW["S2"]}'] == 'A winner is 1 or 2, or empty' and said['Match!B4'].endswith(f' S2 (row {ROW["S2"]})') and 'S2 (row' in said['Bracket!B17'] and 'S2 (row' in said['Opening!B9'], said
    got, said = game(m('Q2', (1, 'x')))
    expect('an earlier match', got, lists, usual)
    got, said = game(m('A3', (1, 'x')))
    expect('a group match', got, {'Groups': broken}, usual)
    assert f'A3 (row {ROW["A3"]})' in said['Groups!B13'], said
    # Right as they are: text for a number, no name, a gap, a map listed and not played.
    got, said = game(m('S2', ('1', 1, 2, None, None, 1), 'A|B', None))
    expect('names', got, {'Maps': 'A/B|1\nGame 2|1\nPale Orchard|2\nGlass Meridian|\nLow Tide Station|\nGame 6|1\n', 'Bracket': lambda v: 'S2|Semi-final|Orrin|Zerg|3|Novik|Protoss|1||now' in v}, usual)
    assert not said, said
    got, said = game({**m('S2', (1, 1, 2, None), None, None, None, None), f'Match!F{ROW["S2"] + 1}': None})
    assert got['Maps'] == 'Game 1|1\nGame 2|2\nLow Tide Station|\n' and not said, (got['Maps'], said)

    # Finished: with maps not played, level, without maps, another word.
    got, said = game(yes('S2'))
    expect('finished', got, {'Bracket': lambda v: 'Orrin|Zerg|2|Novik|Protoss|1|1|\n' in v and v.endswith('F|Final|Kessa|Terran||Orrin|Zerg|||')}, usual)
    assert not said, said
    for change, words in (({**m('S2', (1, 1, 2, 2)), **yes('S2')}, 'nobody has won more'), (yes('F'), 'no map has a winner'), (yes('Q1', 'no'), 'Finished takes yes')):
        got, said = game(change)
        expect(words, got, lists)
        assert any(words in v for v in said.values()), said
    got, said = game({**m('B1', (1, 2)), **yes('B1')})
    expect('a level group match', got, {'Groups': broken}, usual)
    got, said = game({**m('B1', (1, 2)), **yes('B1', None)})
    assert seat(got, 'Orrin') == 'B|1|Orrin|Zerg|2|0|5|1|through' and not said, (seat(got, 'Orrin'), said)

    # The champion; a final that is corrected; a quarter-final opened again while the semi-final has maps, and corrected.
    final = {**yes('S2'), **m('F', (1, 2, 1)), 'Match!F3': 'F'}
    got, said = game({**final, **yes('F'), 'Players!E5': 'Red|Team'})
    expect('the champion', got, {'Champion': 'Kessa', 'Champion race': 'Terran', 'Champion team': 'Red|Team', 'Champion result': '2\u20131 against Orrin', 'Team 1': 'Red|Team', 'Player 2': 'Orrin'})
    assert not said, said
    got, said = game({**final, **yes('F'), **m('F', (1, 2, 'x'))})
    expect('the final corrected', got, {**best, **lists, **now})
    assert 'F (row' in said['Champion!B7'], said
    got, said = game(yes('Q3', None))
    expect('opened again', got, {**lists, **now}, usual)
    assert said[f'Match!Q{ROW["S2"]}'] == 'Waits for Q3: no yes under Finished', said
    got, said = game({**yes('S1', None), **m('F', (1,))})
    assert said[f'Match!Q{ROW["F"]}'] == 'Waits for S1: no yes under Finished', said
    got, said = game(m('Q3', (1, 'x')))
    assert said[f'Match!Q{ROW["S2"]}'] == 'Waits for Q3' and said['Match!B4'].endswith(f'look at: Q3 (row {ROW["Q3"]})'), said
    got, said = game({**yes('Q3', None), **m('S2', (None,) * 5)})
    assert got['Player 1'] == '' and got['Maps'].startswith('Tidewater Reach|\n') and not said, (got, said)      # listed before the players are known
    got, said = game(m('Q3', (2, 2, 2)))
    expect('another winner', got, {'Player 1': 'IcEbReAkEr', 'Race 1': 'Terran', 'Bracket': lambda v: 'S2|Semi-final|IcEbReAkEr|Terran|2|Novik|Protoss|1||now' in v and 'IcEbReAkEr|Terran|3|2|' in v}, usual)

    # Match on now: a held one, none, another word, a group match.
    got, said = game({'Match!F3': 'S1', **m('S1', (1, 'x'))})
    expect('changed to a held match', got, {**lists, **now}, usual)
    got, said = game({'Match!F3': None})
    expect('no match on', got, {**{n: '' for n in now}, 'Bracket': lambda v: 'now' not in v}, usual)
    got, said = game({'Match!F3': 'E1'})
    expect('no such match', got, {**now, **lists}, usual)
    assert said['Match!B4'] == 'Choose a match from the list, such as S1 or A3. ' and said['Bracket!B17'].endswith('at the top of Match'), said
    got, said = game({'Match!F3': 'A6'})
    expect('a group match', got, {'Round': 'Group A', 'Player 1': 'Drayk', 'Race 1': 'Zerg', 'Player 2': 'Fenn', 'Race 2': 'Zerg', 'Maps': lambda v: v.count('\n') == 3, 'Bracket': lambda v: 'now' not in v}, usual)

    # The names of the first round, and those typed later.
    for change, words, held in (
        ({'Players!C5': 'Kesha'}, 'Kessa is not in Players', lists), ({'Players!C9': 'Orin'}, 'Orrin is not in Players', {**lists, **now}), ({'Bracket!N14': 'Kessa'}, 'has two places in this round', {**lists, **now}),
        ({'Players!C16': 'Orrin'}, 'is twice in Players', {**lists, **now, 'Groups': broken}), ({'Bracket!K13': 'Orrin'}, 'two places in this round', {**lists, **now}), ({'Bracket!H12': '?'}, '? is not in Players', lists),
    ):
        got, said = game(change)
        expect(change, got, held)
        assert any(words in str(v) for v in said.values()), (change, said)
    got, said = game({'Bracket!K12': 'IcEbReAkEr'})      # who lost to somebody who left
    expect('a loser stands in', got, {'Player 1': 'IcEbReAkEr', 'Race 1': 'Terran', 'Bracket': lambda v: 'S2|Semi-final|IcEbReAkEr|Terran|2|' in v}, usual)
    assert not said, said
    got, said = game({'Players!C9': 1337, 'Bracket!N5': '1337', 'Players!C13': 'Ro*k|?~', 'Bracket!N14': 'Ro*k|?~', 'Players!C5': '<MVP>*?', 'Bracket!B5': '<MVP>*?'})
    expect('signs', got, {'Player 1': '1337', 'Race 1': 'Zerg', 'Player 2': 'Ro*k|?~', 'Bracket': lambda v: 'S2|Semi-final|1337|Zerg|2|Ro*k/?~|Protoss|1||now\nF|Final|<MVP>*?|Terran|' in v, 'Groups': lambda v: v.startswith('A|1|<MVP>*?|Terran|') and '\nC|1|Ro*k/?~|Protoss|' in v})
    assert not said, said
    got, said = game({'Players!D9': 'Zorg'})
    expect('a race', got, {**lists, **now, 'Groups': broken}, usual)
    assert said['Players!H9'] == 'Choose a race from the list' and 'Look at the red words' in said['Groups!B13'], said
    got, said = game({'Players!D9': None, 'Players!D7': 'Random'})
    expect('no race', got, {'Race 1': '', 'Groups': lambda v: '|Fenn|Random|' in v, 'Bracket': lambda v: 'Orrin||2|' in v}, usual)

    # Six, four and two to start, without groups.
    small = {f'Players!C{5 + i}': n for i, n in enumerate('ABCDEF')} | {f'Players!D{5 + i}': 'Zerg' for i in range(6)}
    got, said = game({**small, 'Bracket!E12': 'A', 'Bracket!E13': 'B', 'Bracket!K12': 'C', 'Bracket!K13': 'D', **m('S1', (1,)), **yes('S1'), 'Match!F3': 'F'}, False)
    assert line(got, 'S1') == 'S1|Semi-final|A|Zerg|1|B|Zerg|0|1|' and line(got, 'F') == 'F|Final|A|Zerg||||||now' and got['Player 1'] == 'A' and not said, (got, said)
    got, said = game({**small, 'Bracket!H12': 'A', 'Bracket!H13': 'B', **m('F', (2,)), **yes('F')}, False)
    assert got['Champion'] == 'B' and got['Champion result'] == '1\u20130 against A' and not said, (got, said)
    got, said = game({**small, 'Bracket!B14': 'C', 'Bracket!B15': 'D', 'Bracket!E12': 'A', 'Bracket!N5': 'E', 'Bracket!N6': 'F', 'Bracket!K13': 'B', **m('Q2', (2,)), **yes('Q2')}, False)
    assert line(got, 'S1') == 'S1|Semi-final|A|Zerg||D|Zerg|||' and line(got, 'S2') == 'S2|Semi-final||||B|Zerg|||' and not said, (got, said)
    got, said = game({**small, 'Bracket!B5': 'A', **m('Q1', (1,)), **yes('Q1')}, False)
    expect('nobody to play', got, lists)

    # What each tab is told to look at: only what feeds it.
    got, said = game({'Players!D9': 'Zorg', **m('A3', (1, 'x'))})
    assert said['Opening!B9'] == said['Bracket!B17'] == 'This graphic waits. Look at the red words in Players' and f'A3 (row {ROW["A3"]}) and at the red words in Players' in said['Groups!B13'], said
    got, said = game({'Players!F5': 'x', **m('Q2', (1, 'x'))})
    assert said['Groups!B13'] == 'This graphic waits. Look at the red words in Players' and f'Q2 (row {ROW["Q2"]})' in said['Bracket!B17'], said
    # A name that is there twice without a place in the bracket, a space for a name, and cells that Excel took for formulas.
    for change, held in (({'Players!C16': 'Vireo'}, {}), ({'Players!C8': ' '}, {}), ({'Players!C6': 'Kessa', 'Match!F3': 'A1'}, {**lists, **now})):
        got, said = game(change)
        expect(change, got, {'Groups': broken, **held}, usual)
    got, said = game({f'Match!I{ROW["S2"]}': '=1/0'})
    expect('a broken map', got, {**now, **lists}, usual)
    assert said[f'Match!Q{ROW["S2"]}'] == 'Type the red map again', said
    expect('a broken map in a group', game({f'Match!F{ROW["A1"]}': '=1/0'})[0], {'Groups': broken}, usual)
    got, said = game({f'Match!P{ROW["Q1"]}': '=1/0'})
    expect('a broken round', got, lists, usual)
    assert 'Q1 (row' in said['Bracket!B17'], said

    # Groups: three in one, somebody who leaves, a tie split by hand, wrong numbers.
    got, said = game({'Players!C8': None, 'Players!D8': None})
    expect('Castellane has left', got, {'Groups': lambda v: v.startswith('A|1|Kessa|Terran|2|0|4|1|through\nA|2|Drayk|Zerg|1|1|3|3|through\nA|3|Fenn|Zerg|0|2|1|4|\nB|1|')}, usual)
    assert len(said) == 3 and all(v == 'A player has left, so this match is not in the table' for v in said.values()), said
    assert game({'Players!C8': None})[0] == got      # the race may stay
    got, said = game({'Players!C8': None, 'Players!D8': None, 'Match!F3': 'A2'})
    expect('and is on', got, now)
    assert 'A2 (row' in said['Match!B4'], said
    tie = {**small, 'Players!C10': None, 'Players!D10': None}
    got, said = game(tie, False)
    assert got['Groups'] == 'A|1|A|Zerg|0|0|0|0|\nA|2|B|Zerg|0|0|0|0|\nA|3|C|Zerg|0|0|0|0|\nA|4|D|Zerg|0|0|0|0|\nB|1|E|Zerg|0|0|0|0|\n' and not said, (got['Groups'], said)
    even = {**small, **m('A1', (1,)), **yes('A1'), **m('A6', (1,)), **yes('A6'), **m('A3', (2,)), **yes('A3')}
    order = lambda got: [x.split('|')[2] for x in sorted(got['Groups'].split('\n')) if x.startswith('A')]
    assert order(game(even, False)[0]) == list('ABCD') and order(game({**even, 'Players!F5': 3, 'Players!F6': 2, 'Players!F7': 1}, False)[0]) == list('CBAD')
    for change, at, words in (({'Players!F5': 'x'}, 'Players!H5', 'a whole number'), ({'Players!F5': 1.5}, 'Players!H5', 'a whole number'), ({'Groups!K2': 'two'}, 'Groups!B13', 'how many go through'), ({'Groups!K2': 9}, 'Groups!B13', 'how many go through')):
        got, said = game(change)
        expect(change, got, {'Groups': broken}, usual)
        assert words in said[at], said
    got, said = game({'Groups!K2': None})
    expect('nobody through', got, {'Groups': lambda v: 'through' not in v}, usual)

    # Broken formulas and names: errors, never empty texts.
    got, said = game({f'Match!AI{ROW["S2"]}': '=1/0', 'Champion!H1': '=1/0', 'Players!O9': '=1/0'})
    expect('broken', got, {**lists, **best, 'Groups': broken}, usual)
    got, said = game({'Players!C9': '=1/0'})     # Excel reads "-Smith" as a formula
    expect('a broken name', got, {**lists, **now, 'Groups': broken}, usual)
    assert [k for k in said if k[:7] == 'Players'] == ['Players!H9'] and said['Players!H9'] == 'Type the red cell again', said
    assert all(said[at].endswith('the red words in Players') for at in ('Opening!B9', 'Match!B4', 'Bracket!B17', 'Groups!B13')), said
    # Alone in a quarter-final nobody can win, so a yes there is not what is missing.
    got, said = game({'Bracket!N6': None, **m('Q3', (None,) * 3), **yes('Q3', None)})
    assert said[f'Match!Q{ROW["S2"]}'] == 'A player is missing. Type the name in Bracket', said
    got, said = game({'Match!F3': 'Q1', 'Players!D5': 'Zorg', **m('Q3', (1, 'x'))})
    assert said['Opening!B9'] == 'This graphic waits. Look at the red words in Players' and f'Q3 (row {ROW["Q3"]})' in said['Bracket!B17'], said

    # The next event: the ranges that Start here names are cells to type in, and emptied they read as the empty workbook.
    empty, said = game(filled=False)
    kept = {k for k, v in empty.items() if v}
    assert not said and kept == {'Message', 'Bracket title', 'Bracket', 'Groups title', 'Champion heading'}, (said, kept)
    emptied = workbook.cleared(build(True), NEXT)
    got, said = game({**yes('F'), **yes('D3'), **emptied})
    expect('emptied', got, {n: empty[n] for n in usual if n != 'Event' and not n.startswith(('Caster', 'Under'))})
    assert not said, said
    got, said = game({**emptied, 'Players!C5': 'New', 'Players!C6': 'Newer', 'Bracket!B5': 'New', 'Bracket!B6': 'Newer', 'Match!F3': 'Q1', **m('Q1', (1,))})
    expect('the next event', got, {'Maps': 'Game 1|1\n', 'Player 1': 'New', 'Race 1': '', 'Champion': '', 'Groups': 'A|1|New||0|0|0|0|\nA|2|Newer||0|0|0|0|\n'})
    assert not said, said


if __name__ == '__main__':
    check()
    workbook.save(build(True), OUT / 'cup-sheet-example.xlsx')
    workbook.save(build(False), OUT / 'cup-sheet-empty.xlsx')

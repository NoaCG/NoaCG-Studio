"""Writes the set's two workbooks: a filled example and an empty one to start from.

Run: python3 packs/election-night/parts/sheet.py [folder]   (needs openpyxl and LibreOffice)

A fact is typed once, in a cell with a dashed edge. The NoaCG tab is what the graphics read
(docs/work-specs/type-on-graphic/spec.md, "The workbook"). Percentages are worked out by the graphics;
the ones shown here use the same arithmetic, so the two always agree.
"""
import concurrent.futures, datetime, pathlib, re, sys, zipfile
from openpyxl import Workbook

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent))
sys.dont_write_bytecode = True   # nothing to clean up beside the packs
import workbook
from workbook import broken, cell, clock, exact, expect, found, like_the_sample, tried

# This set's fields begin with the name that their code uses, and a picture is chosen in NoaCG, not here.
read_graphics = workbook.graphics_of
workbook.graphics_of = lambda parts: [{**g, 'fields': [f[1:] for f in g['fields'] if f[2] != 'filelist']} for g in read_graphics(parts)]

OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent
INK, PAPER, WHITE, BLUE, PALE, RED = '14162B', 'ECEEF5', 'FFFFFF', '252A6A', 'F8F9FC', 'C00000'
COLOURS = {'Red': 'D3382F', 'Orange': 'EE7D1D', 'Yellow': 'F3C21B', 'Lime': '8FBF3A', 'Green': '1F8A4C', 'Teal': '17908D', 'Sky': '4FB0E0', 'Blue': '2460B8',
           'Violet': '7547A8', 'Pink': 'DF5F95', 'Brown': '8A5A3A', 'Grey': '8A9099', 'Black': '2B2B30'}
DARK = {'Red', 'Green', 'Teal', 'Blue', 'Violet', 'Brown', 'Black'}
PARTIES, DISTRICTS, CANDIDATES, SHOWN, LINES, TOGETHER = 20, 40, 300, 20, 20, 8
P0, C0, D0, L0 = 11, 5, 6, 6     # first rows of the lists
PL, CL, DL, LL = P0 + PARTIES - 1, C0 + CANDIDATES - 1, D0 + DISTRICTS - 1, L0 + LINES - 1
SHORT, COLOUR, NAMES = (f'Parties!${c}${P0}:${c}${PL}' for c in 'CQB')   # column Q is the colour, once it is one
PLACES, PLACES_COUNTED = f'District!$K${D0}:$K${DL}', f'District!$O${D0}:$O${DL}'   # column O is the number that is typed in L

EXAMPLE = {
    'election': 'Alderby council election', 'counted': 64.3, 'hall': 51,
    'parties': [('Old Quarter', 'OLD', 'Red', 1888, 5, 15.8, 8), ('Open Gate', 'OPN', 'Violet', 3211, 9, 13.9, 7), ('The Lanterns', 'LAN', 'Yellow', 2654, 7, 12.2, 6), ('Fair Wind', 'FWD', 'Sky', 1115, 3, 0, 0),
                ('Independents', 'IND', 'Grey', 769, 2, 10.6, 5), ('Town and Field', 'TAF', 'Green', 3977, 11, 23.4, 12), ('Harbour List', 'HAR', 'Blue', 4832, 14, 24.1, 13)],
    'together': ('HAR', 'OPN', 'FWD'),
    'districts': [('Harbour ward', 100), ('Mill ward', 82.5), ('Orchard ward', 0)],
    'candidates': [('Harbour ward', 'Ida Falkner', 'HAR', 27, 1204, 'yes'), ('Harbour ward', 'Oskar Brandt', 'TAF', 14, 987, 'yes'), ('Harbour ward', 'Mira Solheim', 'OPN', 31, 986, None), ('Harbour ward', 'Jonas Weir', 'OLD', 5, 431, None),
                   ('Mill ward', 'Tuva Hallin', 'TAF', 16, 1530, None), ('Mill ward', 'Emil Norrby', 'LAN', 40, 1411, None), ('Mill ward', 'Sara Lindqvist', 'HAR', 29, 1188, None), ('Orchard ward', 'Nils Aker', 'OPN', 33, None, None), ('Orchard ward', 'Vera Stone', 'IND', 51, None, None)],
    'show': {'District': 'Harbour ward', 'Candidate': 1, 'Name': 1, 'Headline': 1},
    'turnout': (58.7, 55.1), 'line': 'First results soon after 20:00',
    'names': [('Henrik Vassdal', 'Leader of the Lanterns', 'LAN'), ('Ida Falkner', 'Leader of the Harbour List', 'HAR'), ('Agnes Rowe', 'Reporter, town hall', None)],
    'headlines': [('Result', 'The Harbour List is the largest party'), ('Count', 'Two wards are still counting')],
}
NOTHING = {**{k: None for k in EXAMPLE}, **{k: [] for k in ('parties', 'together', 'districts', 'candidates', 'names', 'headlines')}, 'show': {}, 'turnout': (None, None)}
# What is emptied for the next election, as Start here and HOW-TO.md say it.
NEXT = [('Parties', 'B2:H2', 'B5:C5', f'B{P0}:H{PL}'), ('Seats together', 'B5:I5'), ('District', 'B2:F2', f'K{D0}:L{DL}'), ('Candidates', f'B{C0}:G{CL}'), ('Candidate', 'C3'), ('Turnout', 'C5', 'C7'), ('Name', 'C3', f'B{L0}:D{LL}'), ('Headline', 'C3', f'B{L0}:C{LL}')]


def whole(ref):
    return f'IF({ref}="",TRUE,IF(ISNUMBER({ref}),AND({ref}>=0,{ref}=INT({ref}),{ref}<1000000000),FALSE))'


def percent(ref):
    return f'IF({ref}="",TRUE,IF(ISNUMBER({ref}),AND({ref}>=0,{ref}<=100),FALSE))'


def number(tab, ref, words, value, shares='FALSE'):
    """Reads a number that is typed in a cell for text. In a cell for numbers the program makes 0.587 of 58.7%,
    and 12 of 12.000 or 12,000, by its country, and nobody sees it. `words` and `value` are asides: `value` holds
    the number, nothing, or an x that every check refuses. `shares` is when it is a percentage: 58.7, 58,7 and
    58.7% are the same. Otherwise it is a count: 12000, 12,000, 12.000 and 12 000 are, and 12,5 is none."""
    text = f'TRIM({ref}&"")'
    pick = lambda share, count: count if shares == 'FALSE' else share if shares == 'TRUE' else f'IF({shares},{share},{count})'
    # A share of 1 or less that is not text was made from a percentage somewhere else.
    share = f'IF(IF(ISNUMBER({ref}),AND({ref}>0,{ref}<=1),FALSE),"x",SUBSTITUTE(IF(RIGHT({text},1)="%",TRIM(LEFT({text},LEN({text})-1)),{text}),",","."))'
    count = text
    for mark in (',', '.', ' ', "'", '\u2019', '\u00a0', '\u202f'):
        count = f'SUBSTITUTE({count},"{mark}","")'
    tab.aside(words, f'=IF({text}="","",{pick(share, count)})')
    def strange(digits):
        for digit in '0123456789':
            digits = f'SUBSTITUTE({digits},"{digit}","")'
        return digits
    digits = f'SUBSTITUTE({words},".","",1)'
    share = f'IF(OR({digits}="",{strange(digits)}<>""),"x",VALUE({digits})/10^IF(ISNUMBER(FIND(".",{words})),LEN({words})-FIND(".",{words}),0))'
    # Groups are right when the digits, written in threes with the mark that stands before the last three, are what was typed.
    mark = f'MID({text},LEN({text})-3,1)'
    groups = f'IF(LEFT({words},1)="0","x",IF(LEN({words})<=6,LEFT({words},LEN({words})-3)&{mark}&RIGHT({words},3),LEFT({words},LEN({words})-6)&{mark}&MID({words},LEN({words})-5,3)&{mark}&RIGHT({words},3)))'
    count = f'IF(ISNUMBER({ref}),IF({ref}=INT({ref}),{ref},"x"),IF(OR({words}="",LEN({words})>9,{strange(words)}<>""),"x",IF({text}={words},VALUE({words}),IF(LEN({words})<4,"x",IF({text}={groups},VALUE({words}),"x")))))'
    tab.aside(value, f'=IF({text}="","",{pick(share, count)})')
    tab.ws[ref].number_format = '@'


def known(ref, names):
    return f'SUMPRODUCT(({names}={ref})*1)>0'


def listed(ref):
    names = ';'.join(f'"{name}"' for name in COLOURS)
    return f'SUMPRODUCT(({{{names}}}={ref})*1)>0'


def first_of(*tests):
    """The words of the first test that is true. An error in a cell has words too."""
    out = '""'
    for test, words in reversed(tests):
        out = f'IF({test},{words[1:] if words.startswith("=") else chr(34) + words + chr(34)},{out})'
    return f'=IFERROR({out},"A cell here holds an error")'


def tenths(votes, total):
    """The share in tenths, a half rounded up: the arithmetic of the graphics (shared.js, electionShares)."""
    return f'INT(({votes}*2000+{total})/(2*{total}))'


class Tab(workbook.Tab):
    ground, ink, dim, soft, mark, big, text = PAPER, INK, '5A5F78', 'B4B9D0', BLUE, 'Arial', 'Arial'

    def head(self, ref, words):
        return self.put(ref, words, None, self.dim, 11, 'left')

    def type(self, ref, value, size=16, at='left', **more):
        return self.put(ref, value, WHITE, INK, size, at, typed=True, **more)

    def colours(self, ref, at):
        """These cells in the party colour that a cell names."""
        for name, colour in COLOURS.items():
            self.when(ref, f'{at}="{name}"', colour, WHITE if name in DARK else INK)

    def rows(self, first, last, columns):
        """A list to type in: `columns` is the letter, the size and the side of each."""
        for r in range(first, last + 1):
            for col, at in columns:
                self.put(f'{col}{r}', None, WHITE if (r - first) % 2 else PALE, INK, 13, at, bold=False, row=True)


def fill(tab, first, columns, rows):
    for i, row in enumerate(rows):
        for col, value in zip(columns, row):
            tab.ws[f'{col}{first + i}'].value = value


def build(filled):
    wb = Workbook()
    wb.remove(wb.active)
    ex = EXAMPLE if filled else NOTHING

    # ---- Start here ----
    st = Tab(wb, 'Start here', [3, 118, 3], 30, 24)
    for i, (words, big) in enumerate([
        ('Election Night', 2), ('Type in the white cells with a dashed edge. Everything else is worked out for you.', 0), ('', 0),
        ('Before the evening', 1),
        ('1. Parties: the election, the seats in the hall, and each party with its short name, colour and numbers from last time.', 0),
        ('    Put the parties in the order they sit in the hall, from left to right. Results are sorted by votes by themselves.', 0),
        ('2. District: the names of the districts. Candidates: everyone who stands, with the short name of the party.', 0),
        ('3. Name and Headline: the people and the news you know already. Countdown: when the polls close.', 0), ('', 0),
        ('During the count', 1),
        ('Type the votes and seats in Parties, and how much is counted. All full screens, the strip and the corner mark follow.', 0),
        ('A number was wrong? Type the right one. Percentages, order and changes follow on air.', 0),
        ('Choose what to show on Seats together, District, Candidate, Name and Headline.', 0), ('', 0),
        ('Good to know', 1),
        ('Red words say what is wrong. Until it is corrected, everything that belongs together waits, and the graphics keep what was right.', 0),
        ('15.8 and 15.8% are the same, and so are 12000 and 12,000.', 0),
        ('A party that did not stand last time: type 0 for last time. Empty means that no change is shown.', 0),
        ('Percentages are rounded one by one, so they can add up to 99.9 or 100.1.', 0),
        ('Seats are what the election office gives. This file does not work them out from the votes.', 0), ('', 0),
        ('The next election', 1),
        ('Empty the white cells of Parties, Seats together, District, Candidates, Turnout, Name and Headline, and type the new ones.', 0),
        ('Do not rename or move the tabs. The NoaCG tab is what the graphics read.', 0),
    ], 2):
        st.put(f'B{i}', words, None, BLUE if big else INK, {2: 28, 1: 16, 0: 13}[big], 'left', bold=bool(big))
    st.tall({2: 44})

    # ---- Parties ----
    pa = Tab(wb, 'Parties', [5, 30, 13, 13, 14, 11, 13, 13, 11, 11, 11, 46], PL + 3, 24)
    pa.tall({2: 40, 5: 34})
    pa.type('B2:H2', ex['election'], 22)
    for ref, words in (('B4', 'Counted, %'), ('C4:D4', 'Seats in the hall'), ('E4', 'Decimal mark'), ('F4:G4', 'You type')):
        pa.head(ref, words)
    pa.type('B5', ex['counted'], 20), pa.type('C5:D5', ex['hall'], 20), pa.type('E5', '.', 20, 'center'), pa.type('F5:G5', 'Votes', 16, 'center')
    pa.menu('F5', '"Votes,Percent"')
    B, KIND = {r: f'$B${r}:$H${r}' for r in range(P0, PL + 1)}, '$F$5="Percent"'
    votes, seats, last, before = (f'${c}${P0}:${c}${PL}' for c in 'SWUY')   # what is typed in E, F, G and H
    pa.check('B6:L6', first_of((f'NOT({percent("$S$5")})', 'Counted: a number from 0 to 100, such as 64.3 or 0.6'), (f'NOT({whole("$U$5")})', 'Seats in the hall: a whole number'), ('AND($E$5<>".",$E$5<>",")', 'Decimal mark: type . or ,')))
    pa.check('B7:L7', first_of(('AND($F$5<>"Votes",$F$5<>"Percent")', 'Choose Votes or Percent'),
        (f'AND(ISNUMBER($U$5),SUM({seats})>$U$5)', f'="The parties have "&SUM({seats})&" seats together, and the hall has "&$U$5'), (f'SUM({last})>100.5', 'The shares from last time are over 100 together'),
        (f'AND({KIND},SUM({votes})>100.5)', 'The shares are over 100 together')))
    for ref, words in (('B', 'Party'), ('C', 'Short name'), ('D', 'Colour'), ('F', 'Seats'), ('G', 'Last time, %'), ('H', 'Seats last time'), ('I', 'Share, %'), ('J', 'Change'), ('K', 'Seats, change')):
        pa.head(f'{ref}{P0 - 1}', words)
    pa.head(f'E{P0 - 1}', f'=IF({KIND},"Share, %","Votes")')
    pa.head(f'B{P0 - 2}:F{P0 - 2}', 'In the order they sit in the hall, from left to right')
    pa.rows(P0, PL, [('B', 'left'), *((c, 'center') for c in 'CDEFGH')])
    pa.menu(f'D{P0}:D{PL}', '"' + ','.join(COLOURS) + '"', False)
    total = f'SUM({votes})'
    number(pa, 'B5', 'R5', 'S5', 'TRUE'), number(pa, 'C5', 'T5', 'U5')
    for r in range(P0, PL + 1):
        pa.put(f'A{r}', r - P0 + 1, None, pa.dim, 11)
        pa.colours(f'C{r}:D{r}', f'$D${r}')
        number(pa, f'E{r}', f'R{r}', f'S{r}', KIND), number(pa, f'G{r}', f'T{r}', f'U{r}', 'TRUE'), number(pa, f'F{r}', f'V{r}', f'W{r}'), number(pa, f'H{r}', f'X{r}', f'Y{r}')
        pa.check(f'L{r}', first_of((f'COUNTA({B[r]})=0', '=""'), (f'TRIM(B{r})=""', 'The name of the party is missing'), (f'TRIM(C{r})=""', 'The short name is missing'), (f'SUMPRODUCT(($C${P0}:$C${PL}=C{r})*1)>1', 'Two parties have this short name'),
            (f'AND(NOT({listed(f"D{r}")}),LEFT(D{r},1)<>"#")', 'Choose a colour from the list'),
            (f'IF({KIND},NOT({percent(f"S{r}")}),NOT({whole(f"S{r}")}))', f'=IF({KIND},"Share: a number from 0 to 100","Votes: a whole number")'), (f'NOT({whole(f"W{r}")})', 'Seats: a whole number'), (f'NOT({percent(f"U{r}")})', 'Last time: a number from 0 to 100, such as 15.8'), (f'NOT({whole(f"Y{r}")})', 'Seats last time: a whole number')))
        pa.aside(f'N{r}', f'=IF(S{r}="","",IF({KIND},ROUND(S{r}*10,0),IF({total}=0,"",{tenths(f"S{r}", total)})))')
        pa.put(f'I{r}', f'=IFERROR(IF(B{r}="","",IF(N{r}="","–",N{r}/10)),"")', size=13, fmt='0.0')
        pa.put(f'J{r}', f'=IFERROR(IF(OR(N{r}="",U{r}=""),"",(N{r}-ROUND(U{r}*10,0))/10),"")', size=13, fmt='+0.0;−0.0;0.0')
        pa.put(f'K{r}', f'=IFERROR(IF(OR(W{r}="",Y{r}=""),"",W{r}-Y{r}),"")', size=13, fmt='+0;−0;0')
        pa.aside(f'O{r}', f'=IF(TRIM(B{r})="","",{cell(f"TRIM(B{r})")}&"|"&{cell(f"TRIM(C{r})")}&"|"&{cell(f"D{r}")}&"|"&S{r}&IF(AND({KIND},S{r}<>""),"%","")&"|"&W{r}&"|"&U{r}&"|"&Y{r}&CHAR(10))')
        pa.aside(f'Q{r}', f'=IF(D{r}="","",IF(OR({listed(f"D{r}")},LEFT(D{r},1)="#"),D{r}&"",NA()))')
        # 1 when the party is one of those that are counted together.
        pa.aside(f'P{r}', f"=IF(C{r}=\"\",0,IF(SUMPRODUCT(('Seats together'!$B$5:$I$5=C{r})*1)>0,1,0))")
    t = PL + 2
    pa.put(f'B{t}', 'Together', at='left')
    for col, ref in (('E', votes), ('F', seats), ('G', last), ('H', before)):
        pa.put(f'{col}{t}', f'=IF(COUNT({ref})=0,"",SUM({ref}))', size=13, fmt='#,##0.0' if col == 'G' else 'General')
    pa.note(f'I{t}:L{t}', f'=IF(AND(ISNUMBER($U$5),COUNT({seats})>0,SUM({seats})<$U$5),$U$5-SUM({seats})&" seats are not given yet","")')
    PARTIES_OK = f"COUNTIF(Parties!$L${P0}:$L${PL},\"?*\")+COUNTIF(Parties!$B$6:$B$7,\"?*\")=0"
    ALL = f'(IF(ISNUMBER(Parties!$U$5),Parties!$U$5,0))'

    # ---- Seats together ----
    to = Tab(wb, 'Seats together', [4] + [13] * TOGETHER + [4], 20, 26)
    cols = 'BCDEFGHI'
    to.tall({2: 40, 5: 38, 11: 92, 12: 40})
    to.type('B2:E2', 'Seats together', 22)
    to.head('B4:E4', 'Short names of the parties')
    for i, c in enumerate(cols):
        to.type(f'{c}5', ex['together'][i] if i < len(ex['together']) else None, 18, 'center')
        to.colours(f'{c}5', f'${c}$9')
        to.put(f'{c}6', f'=IF({c}5="","",IFERROR(INDEX(Parties!$W${P0}:$W${PL},MATCH({exact(f"{c}5")},{SHORT},0))&"","?"))', size=16)
        to.aside(f'{c}9', f'=IF({c}5="","",{found(f"{c}5", SHORT, COLOUR)})')
    to.menu('B5:I5', SHORT, False)
    unknown = '+'.join(f'IF({c}5="",0,IF({known(f"{c}5", SHORT)},0,1))' for c in cols)
    to.check('B7:I7', f'=IFERROR(IF({unknown}>0,"No party in Parties has that short name",IF({PARTIES_OK},"","This waits for the red words in Parties")),"A cell here holds an error")')
    hall = f'MAX({ALL},SUM(Parties!$W${P0}:$W${PL}))'
    have = f'SUMPRODUCT(Parties!$P${P0}:$P${PL},Parties!$W${P0}:$W${PL})'
    chosen, given = f'SUM(Parties!$P${P0}:$P${PL})', f'SUMPRODUCT(Parties!$P${P0}:$P${PL}*(Parties!$W${P0}:$W${PL}<>""))'
    to.put('B11:D11', f'=IFERROR({have},"")', size=66)
    to.put('E11:F11', f'=IFERROR(IF({ALL}=0,"","/ "&{hall}),"")', fg=to.dim, size=26, at='left')
    to.put('G11:I11', f'=IFERROR(IF({ALL}=0,"",IF({have}>INT({hall}/2),B15,IF(OR({chosen}=0,{given}<{chosen}),"",B17&" "&(INT({hall}/2)+1-{have})))),"")', BLUE, WHITE, 18)
    to.put('B12:F12', f'=IFERROR(IF({ALL}=0,"",INT({hall}/2)+1&" "&B19),"")', size=16, at='left')
    for r, words, value in ((14, 'Words when it is a majority', 'A majority'), (16, 'Words when it is not. The number of missing seats follows', 'Seats missing'), (18, 'Words after the number for a majority, here and on Seats', 'for a majority')):
        to.head(f'B{r}:I{r}', words), to.type(f'B{r + 1}:E{r + 1}', value, 14)

    # ---- Candidates ----
    ca = Tab(wb, 'Candidates', [7, 26, 32, 13, 13, 13, 12, 46], CL + 1, 22)
    ca.put('B2:D2', 'Candidates', size=22, at='left'), ca.tall({2: 36})
    for ref, words in zip('ABCDEFG', ('Row', 'District', 'Name', 'Party', 'Number', 'Votes', 'Elected')):
        ca.head(f'{ref}{C0 - 1}', words)
    ca.rows(C0, CL, [('B', 'left'), ('C', 'left'), *((c, 'center') for c in 'DEFG')])
    ca.menu(f'B{C0}:B{CL}', PLACES, False), ca.menu(f'D{C0}:D{CL}', SHORT, False), ca.menu(f'G{C0}:G{CL}', '"yes"', False)
    for r in range(C0, CL + 1):
        number(ca, f'F{r}', f'M{r}', f'N{r}')
        ca.put(f'A{r}', r - C0 + 1, None, ca.dim, 11)
        ca.check(f'H{r}', first_of((f'COUNTA(B{r}:G{r})=0', '=""'), (f'TRIM(C{r})=""', 'The name is missing'), (f'B{r}=""', 'The district is missing'), (f'NOT({known(f"B{r}", PLACES)})', 'No such district on the tab District'), (f'IF(D{r}="",FALSE,NOT({known(f"D{r}", SHORT)}))', 'No party has this short name'),
            (f'NOT({whole(f"N{r}")})', 'Votes: a whole number'), (f'AND(G{r}<>"",G{r}<>"yes")', 'Elected: yes, or empty')))
        # Who comes first when not everyone fits: the elected, then those with most votes. Then the shown ones, in the order of the list.
        ca.aside(f'J{r}', f'=IF(District!$B$2="","",IF(B{r}=District!$B$2,IF(ISNUMBER(N{r}),N{r},-1)+IF(G{r}="yes",10000000000,0),""))')
        ca.aside(f'K{r}', f'=IF(J{r}="","",IF(COUNTIF(J${C0}:J${CL},">"&J{r})+COUNTIF(J${C0}:J{r},J{r})<={SHOWN},MAX(K${C0 - 1}:K{r - 1})+1,""))')
    of_all = lambda c: f'Candidates!${c}${C0}:${c}${CL}'

    # ---- District ----
    di = Tab(wb, 'District', [4, 12, 34, 13, 13, 8, 4, 4, 4, 3, 30, 14, 40], DL + 1, 24)
    di.tall({2: 44})
    di.head('B1:F1', 'District to show'), di.type('B2:F2', ex['show'].get('District'), 22), di.menu('B2', PLACES, False)
    di.put('B3:C3', f'=IF(B2="","",IF({found("B2", PLACES, PLACES_COUNTED)}="","",{found("B2", PLACES, PLACES_COUNTED)}&"%"))', size=14, at='left')
    di.type('D3:F3', 'counted', 13)
    mine = f'SUMPRODUCT(({of_all("B")}=$B$2)*({of_all("H")}<>""))'
    di.check('B4:F4', f'=IFERROR(IF(B2="","",IF(NOT({known("B2", PLACES)}),"No such district in the list",IF({mine}>0,"A candidate of this district has red words",IF(SUMPRODUCT(({PLACES}=B2)*($M${D0}:$M${DL}<>""))>0,"This district has red words in the list",IF(SUMPRODUCT(ISERROR($G${D0}:$G${D0 + SHOWN - 1})*1)>0,"The colour of a party is wrong in Parties",IF(SUMPRODUCT(({of_all("B")}=$B$2)*({of_all("G")}="yes"))>{SHOWN},"More than {SHOWN} are elected here, and only {SHOWN} fit",IF(COUNT({of_all("J")})>{SHOWN},"Only {SHOWN} fit: the elected, then those with most votes",""))))))),"A cell here holds an error")')
    for ref, words in (('B', 'Party'), ('C', 'Candidate'), ('D', 'Votes'), ('E', 'Share, %')):
        di.head(f'{ref}{D0 - 1}', words)
    di.aside(f'J{D0 - 1}', f'=IF($B$2="","",SUMPRODUCT(({of_all("B")}=$B$2)*1,{of_all("N")}))')   # everyone's votes, also of those who do not fit
    votes_in_all = f'$J${D0 - 1}'
    # A row of the district: where it stands in Candidates, then what is there.
    for i in range(SHOWN):
        r = D0 + i
        di.aside(f'H{r}', f'=IFERROR(MATCH({i + 1},{of_all("K")},0),"")')
        at = lambda c: f'INDEX({of_all(c)},$H{r})'
        di.put(f'B{r}', f'=IF($H{r}="","",{at("D")}&"")', WHITE, size=13), di.put(f'C{r}', f'=IF($H{r}="","",{at("C")}&IF({at("G")}="yes"," ⊗",""))', WHITE, size=13, at='left')
        di.put(f'D{r}', f'=IF($H{r}="","",IF({at("N")}="","",{at("N")}))', WHITE, size=13)
        di.put(f'E{r}', f'=IFERROR(IF(OR(D{r}="",{votes_in_all}=0),"",{tenths(f"D{r}", votes_in_all)}/10),"")', WHITE, size=13, fmt='0.0')
        di.aside(f'G{r}', f'=IF($H{r}="","",{cell(at("C"))}&"|"&{cell(at("D"))}&"|"&IF({at("D")}="","Grey",{found(at("D"), SHORT, COLOUR)})&"|"&{at("N")}&"|"&{at("G")}&CHAR(10))')
        di.aside(f'I{r}', f'=IF($H{r}="","",IF({at("D")}="","Grey",{found(at("D"), SHORT, COLOUR)}))')
        di.colours(f'B{r}', f'$I${r}')
    di.head(f'K{D0 - 1}', 'Districts'), di.head(f'L{D0 - 1}', 'Counted, %')
    di.rows(D0, DL, [('K', 'left'), ('L', 'center')])
    for r in range(D0, DL + 1):
        number(di, f'L{r}', f'N{r}', f'O{r}', 'TRUE')
        di.check(f'M{r}', first_of((f'COUNTA(K{r}:L{r})=0', '=""'), (f'TRIM(K{r})=""', 'The name is missing'), (f'SUMPRODUCT(($K${D0}:$K${DL}=K{r})*1)>1', 'This district is here twice'), (f'NOT({percent(f"O{r}")})', 'A number from 0 to 100')))

    # ---- Candidate ----
    cd = Tab(wb, 'Candidate', [4, 18, 18, 42, 20, 4], 14, 28)
    cd.tall({3: 38, 6: 34, 7: 48, 8: 32, 9: 38})
    cd.head('B2:D2', 'Row in Candidates of the one to show'), cd.type('C3', ex['show'].get('Candidate'), 20, 'center'), cd.put('B3', 'Row', at='right')
    one = lambda c, at='$C$3': f'INDEX({of_all(c)},{at})'
    there = lambda c: one(c, 'Candidate!$C$3')
    cd.check('B4:E4', f'=IFERROR(IF(C3="","",IF(NOT({whole("C3")}),"A row number, such as 1",IF(OR(C3<1,C3>{CANDIDATES}),"There is no such row",IF({one("C")}="","That row is empty",IF({one("H")}<>"","That row has red words",IF(ISERROR(IF({one("D")}="","",{found(one("D"), SHORT, COLOUR)})),"The colour of the party is wrong in Parties","")))))),"A cell here holds an error")')
    CD = lambda f: f'IF(Candidate!$C$3="","",IF(Candidate!$B$4<>"",NA(),{f}))'
    about = lambda at: f'{found(at("D"), SHORT, NAMES)}&IF({at("D")}="","",", ")&{at("B")}'
    cd.type('C6', 'Elected', 14)
    cd.head('D6:E6', 'Word for who is elected')
    cd.put('B7:B9', f'=IFERROR(IF(C3="","",{one("E")}&""),"")', WHITE, INK, 34)
    cd.put('C7:E7', f'=IFERROR(IF(C3="","",{one("C")}&""),"")', BLUE, WHITE, 26, 'left')
    cd.put('C8:E8', f'=IFERROR(IF(C3="","",{about(one)}),"")', WHITE, INK, 14, 'left')
    cd.put('C9', f'=IFERROR(IF(OR(C3="",{one("N")}=""),"",{one("N")}),"")', WHITE, INK, 20, 'left'), cd.type('D9:E9', 'votes', 14)
    cd.aside('B12', f'=IFERROR(IF(C3="","",IF({one("D")}="","Grey",{found(one("D"), SHORT, COLOUR)})),"")')
    cd.colours('B6', '$B$12')

    # ---- Turnout ----
    tu = Tab(wb, 'Turnout', [4, 26, 22, 30, 4], 10, 30)
    tu.tall({3: 44, 5: 50})
    tu.type('B3:C3', 'Turnout', 26)
    tu.put('B5', 'How many voted, %', at='left', size=13), tu.type('C5', ex['turnout'][0], 26, 'center')
    tu.type('B7', 'Last election', 13), tu.type('C7', ex['turnout'][1], 18, 'center')
    number(tu, 'C5', 'G5', 'H5', 'TRUE'), number(tu, 'C7', 'G7', 'H7', 'TRUE')
    tu.put('D7', '=IFERROR(IF(OR(H5="",H7=""),"",(ROUND(H5*10,0)-ROUND(H7*10,0))/10),"")', size=16, fmt='+0.0;−0.0;0.0')
    tu.check('B8:D8', first_of((f'NOT({percent("H5")})', 'How many voted: a number from 0 to 100'), (f'NOT({percent("H7")})', 'Last election: a number from 0 to 100')))

    # ---- Name and Headline: a list, and the row to show ----
    def chosen(title, widths, heads, rows, checks):
        tab = Tab(wb, title, widths, LL + 1, 26)
        tab.tall({3: 36})
        tab.head('B2:C2', 'Row to show. Empty shows row 1'), tab.put('B3', 'Row', at='right'), tab.type('C3', ex['show'].get(title), 20, 'center' if title == 'Name' else 'left')
        tab.check('B4:D4', f'=IFERROR(IF(IF(C3="",FALSE,NOT({whole("C3")})),"A row number, such as 1",IF(IF(C3="",FALSE,OR(C3<1,C3>{LINES})),"There is no such row",{checks})),"A cell here holds an error")')
        for c, words in heads:
            tab.head(f'{c}{L0 - 1}', words)
        tab.rows(L0, LL, [(c, 'left' if c != 'D' else 'center') for c, _ in heads])
        for r in range(L0, LL + 1):
            tab.put(f'A{r}', r - L0 + 1, None, tab.dim, 11)
        fill(tab, L0, [c for c, _ in heads], rows)
        return tab, lambda c, at="": f'INDEX({at}${c}${L0}:${c}${LL},IF({at}$C$3="",1,{at}$C$3))'
    row = lambda c: f'INDEX(${c}${L0}:${c}${LL},IF($C$3="",1,$C$3))'
    na, who = chosen('Name', [5, 36, 48, 14, 40], [('B', 'Name'), ('C', 'Title'), ('D', 'Party')], ex['names'],
        f'IF({row("E")}<>"","That row has red words",IF(ISERROR(IF({row("D")}="","",{found(row("D"), SHORT, COLOUR)})),"The colour of the party is wrong in Parties",""))')
    na.menu(f'D{L0}:D{LL}', SHORT, False)
    for r in range(L0, LL + 1):
        na.check(f'E{r}', f'=IFERROR(IF(D{r}="","",IF({known(f"D{r}", SHORT)},"","No party has this short name")),"A cell here holds an error")')
    he, news = chosen('Headline', [5, 26, 100, 4], [('B', 'Small line'), ('C', 'Headline')], ex['headlines'], '""')

    # ---- Countdown ----
    co = Tab(wb, 'Countdown', [4, 40, 22, 40, 4], 13, 30)
    co.tall({3: 48})
    co.type('B3:D3', 'The polls close in', 28), co.type('B5:D5', ex['line'], 16)
    co.put('B7', 'Count to this time, such as 20:00', at='left', size=13), co.type('C7', None, 18, 'center')
    co.put('B9', 'or count this many minutes', at='left', size=13), co.type('C9', 15, 18, 'center')
    co.check('B10:D10', '=IFERROR(IF(C7="","",IF(IF(ISNUMBER(C7),AND(C7>=0,C7<1),OR(ISNUMBER(FIND(":",C7)),ISNUMBER(FIND(".",C7)))),"","A time, such as 20:00"))&IF(OR(C9="",ISNUMBER(C9)),"","Minutes: a number"),"A cell here holds an error")')
    co.note('B11:D11', 'The logo is chosen in NoaCG.')

    # ---- Words ----
    wo = Tab(wb, 'Words', [4, 44, 62, 4], 14, 28)
    wo.put('B2:C2', 'Words on the full screens, the strip and the corner', size=20, at='left')
    words = [('Results heading', 'Results: heading', 'Share of votes, %'), ('Gains heading', 'Gains and losses: heading', 'Gains and losses'), ('Seats heading', 'Seats: heading', 'Seats'), ('Change words', 'Results and Seats: about the change', 'Change from the last election'),
             ('Gains words', 'Gains and losses: about the change', 'Percentage points from the last election'), ('Counted words', 'Under the ring', 'of the votes counted'), ('Strip heading', 'Results strip: first word', 'Counted'), ('Corner words', 'Corner: after the percentage', 'counted'), ('Status', 'Corner: how sure it is, such as Preliminary or Final', 'Preliminary')]
    for r, (_, what, value) in enumerate(words, 4):
        wo.put(f'B{r}', what, at='left', size=13, bold=False), wo.type(f'C{r}', value, 14)

    fill(pa, P0, 'BCDEFGH', ex['parties']), fill(di, D0, 'KL', ex['districts']), fill(ca, C0, 'BCDEFG', ex['candidates'])

    # ---- What the graphics read ----
    # What is said together waits together: with a red word on a tab, nothing of what belongs to it changes.
    hold = lambda bad, value: f'=IF({bad},NA(),{value})'
    results = lambda value: f'=IF({PARTIES_OK},{value},NA())'
    table = '&'.join(f'Parties!$O${r}' for r in range(P0, PL + 1))
    named = "'Seats together'!"
    together = lambda value: hold(f'{named}$B$7<>""', value)
    turnout, countdown = (lambda value: hold('Turnout!$B$8<>""', value)), (lambda value: hold('Countdown!$B$10<>""', value))
    line = lambda c: f'IF(Name!$B$4<>"",NA(),{who(c, "Name!")}&"")'
    head = lambda c: f'IF(Headline!$B$4<>"",NA(),{news(c, "Headline!")}&"")'
    party = who('D', 'Name!')
    # A district is its name, its count and its candidates. One of them alone would stand beside another's.
    waits = 'AND(District!$B$4<>"",COUNTIF(District!$B$4,"Only*")=0)'
    rows = [
        ('Election', results('Parties!$B$2&""')), ('Counted (%)', results('Parties!$S$5&""')), ('Seats in all', results('Parties!$U$5&""')), ('Decimal mark', results('Parties!$E$5')), ('Parties', results(table)),
        ('Parties together (short names, with commas)', together('MID(' + '&'.join(f'IF({named}${c}$5="","",", "&{cell(f"{named}${c}$5")})' for c in cols) + ',3,500)')),
        ('Together heading', together(f'{named}$B$2&""')), ('Words when it is a majority', together(f'{named}$B$15&""')), ('Words when it is not (the number follows)', together(f'{named}$B$17&""')), ('Majority words', f'={named}$B$19&""'),
        ('District', f'=IF({waits},NA(),District!$B$2&"")'), ('District counted (%)', f'=IF({waits},NA(),IF(District!$B$2="","",{found("District!$B$2", PLACES, PLACES_COUNTED)}))'),
        ('District words', '=District!$D$3&""'), ('Candidates', f'=IF({waits},NA(),' + '&'.join(f'District!$G${r}' for r in range(D0, D0 + SHOWN)) + ')'), ('All votes in the district, when not everyone is listed', f'=IF({waits},NA(),IF(COUNT({of_all("J")})>{SHOWN},District!$J${D0 - 1}&"",""))'),
        *((title, '=' + CD(f)) for title, f in (('Candidate name', f'{there("C")}&""'), ('Candidate line below', about(there)), ('Candidate number', f'{there("E")}&""'), ('Candidate colour', 'Candidate!$B$12'),
            ('Candidate votes', f'{there("N")}&""'), ('Elected words (empty when not elected)', f'IF({there("G")}="yes",Candidate!$C$6&"","")'))),
        ('Votes words', '=Candidate!$D$9&""'),
        ('Turnout heading', turnout('Turnout!$B$3&""')), ('Turnout (%)', turnout('Turnout!$H$5&""')), ('Turnout words', turnout('Turnout!$B$7&""')), ('Turnout last time (%)', turnout('Turnout!$H$7&""')),
        ('Name', '=' + line('B')), ('Title', '=' + line('C')), ('Party short name', '=' + line('D')), ('Party colour', f'=IF(Name!$B$4<>"",NA(),IF({party}="","Grey",IF({known(party, SHORT)},{found(party, SHORT, COLOUR)},NA())))'),
        ('Headline small line', '=' + head('B')), ('Headline', '=' + head('C')),
        ('Countdown title', countdown('Countdown!$B$3&""')), ('Countdown line below', countdown('Countdown!$B$5&""')), ('Count to this time of day, or leave empty', countdown(f'IF(Countdown!$C$7="","",{clock("Countdown!$C$7")})')), ('Minutes, when there is no time', countdown('Countdown!$C$9&""')),
        *((title, results(f'Words!$C${r}&""') if title == 'Status' else f'=Words!$C${r}&""') for r, (title, _, _) in enumerate(words, 4)),
    ]
    workbook.noacg(wb, rows, HERE)
    return workbook.finish(wb, ['Start here', 'Parties', 'Seats together', 'District', 'Candidates', 'Candidate', 'Turnout', 'Name', 'Headline', 'Countdown', 'Words', 'NoaCG'])


def no_green_corners(file):
    """Excel marks a number in a cell for text as a mistake. Here it is meant."""
    typed = {'Parties': f'B5:C5 E{P0}:H{PL}', 'Candidates': f'F{C0}:F{CL}', 'District': f'L{D0}:L{DL}', 'Turnout': 'C5 C7'}
    with zipfile.ZipFile(file) as old:
        parts = [(info, old.read(info)) for info in old.infolist()]
    names = re.findall(r'<sheet name="([^"]+)"', next(data for info, data in parts if info.filename == 'xl/workbook.xml').decode())
    with zipfile.ZipFile(file, 'w', zipfile.ZIP_DEFLATED) as new:
        for info, data in parts:
            sheet = re.fullmatch(r'xl/worksheets/sheet(\d+)\.xml', info.filename)
            cells = sheet and typed.get(names[int(sheet[1]) - 1])
            if cells:
                data, n = re.subn(r'(?=<(?:smartTags|drawing|legacyDrawing|tableParts|extLst)\b|</worksheet>)', f'<ignoredErrors><ignoredError sqref="{cells}" numberStoredAsText="1"/></ignoredErrors>', data.decode(), count=1)
                assert n == 1
            new.writestr(info, data)


def check():
    """Tries the example, and every fault that somebody can type in the middle of a count."""
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        jobs = {}
        def game(name, change=None, filled=True):
            jobs[name] = pool.submit(lambda: tried(build(filled), change))
        old, har, tog = P0, P0 + 6, "Seats together!"
        game('example'), game('empty', filled=False)
        # Every fault: what is typed, the values that must wait, and where the red words are.
        RESULTS = ('Election', 'Counted (%)', 'Seats in all', 'Decimal mark', 'Parties', 'Status', 'Parties together (short names, with commas)', 'Together heading', 'Words when it is a majority', 'Words when it is not (the number follows)')
        SUM, DISTRICT = RESULTS[6:], ('District', 'District counted (%)', 'Candidates', 'All votes in the district, when not everyone is listed')
        CANDIDATE = ('Candidate name', 'Candidate line below', 'Candidate number', 'Candidate colour', 'Candidate votes', 'Elected words (empty when not elected)')
        TURNOUT, NAME = ('Turnout heading', 'Turnout (%)', 'Turnout words', 'Turnout last time (%)'), ('Name', 'Title', 'Party short name', 'Party colour')
        COUNTDOWN = ('Countdown title', 'Countdown line below', 'Count to this time of day, or leave empty', 'Minutes, when there is no time')
        faults = [
            *(({f'Parties!E{old}': v}, RESULTS, f'Parties!L{old}') for v in ('1 88', 'x', -5, '-5', 12.5, 1.888, '12.5', '12,5', '1,23,456', '1,234.000', '1234,000', '0,123', ',000', '26.2%', '=1/0')),
            *(({f'Parties!{c}{old}': v}, RESULTS, f'Parties!L{old}') for c, v in (('F', 2.5), ('F', '2,5'), ('H', '1.00'), ('G', 101), ('G', 'x'), ('G', 0.158), ('H', 'x'))), ({f'Parties!D{old}': 'Pinkish'}, RESULTS + DISTRICT, f'Parties!L{old}'),
            ({f'Parties!F{old}': 6}, RESULTS, 'Parties!B7'), ({'Parties!C5': 50}, RESULTS, 'Parties!B7'), ({'Parties!C5': 11}, RESULTS, 'Parties!B7'), ({'Parties!C5': 'x'}, RESULTS, 'Parties!B6'),
            ({'Parties!F5': 'Percent'}, RESULTS, None), *(({'Parties!B5': v}, RESULTS, 'Parties!B6') for v in (101, '64.3.1', 0.587, 1, '%', '6 4')), ({'Parties!E5': ';'}, RESULTS, 'Parties!B6'),
            *(({tog + 'E5': v}, SUM, 'Seats together!B7') for v in ('XYZ', '*')),
            ({'District!B2': 'Hill ward'}, DISTRICT, 'District!B4'), *(({f'Candidates!F{C0 + 1}': v}, DISTRICT, 'District!B4') for v in ('x', '9,8', 9.87)), *(({f'District!L{D0}': v}, DISTRICT, f'District!M{D0}') for v in ('x', 0.825, 101)),
            *(({'Candidate!C3': v}, CANDIDATE, 'Candidate!B4') for v in (99, 'x', 301)),
            *(({f'Turnout!{c}': v}, TURNOUT, 'Turnout!B8') for c, v in (('C5', 158), ('C5', 0.587), ('C5', 'x'), ('C7', 'x'))), ({'Name!C3': 21}, NAME, 'Name!B4'), ({'Headline!C3': 'x'}, ('Headline small line', 'Headline'), 'Headline!B4'),
            ({f'Name!D{L0}': 'XYZ'}, NAME, 'Name!B4'), ({f'Parties!D{P0 + 2}': 'Pinkish'}, RESULTS + NAME, 'Name!B4'),
            ({'Countdown!C7': 'soon'}, COUNTDOWN, 'Countdown!B10'), ({'Countdown!C9': 'x'}, COUNTDOWN, 'Countdown!B10'),
        ]
        for i, (change, *_) in enumerate(faults):
            game(i, change)
        rows = [f'|'.join(map(str, row)) for row in EXAMPLE['parties']]
        # A whole table, shares instead of votes, signs in names, a party's name with a |, a tie.
        long = {f'Parties!{c}{P0 + i}': v for i in range(PARTIES) for c, v in zip('BCDEFGH', (f'Party of Åre and Örebro number {i + 1}', f'P{i + 1}', 'Teal', 123456 + i, 2, 5, 2))}
        game('twenty', {**long, 'Parties!C5': 40, **{f'Seats together!{c}5': None for c in 'BCD'}, **{f'Candidates!D{C0 + i}': None for i in range(9)}, **{f'Name!D{L0 + i}': None for i in range(2)}})
        game('percent', {'Parties!F5': 'Percent', **{f'Parties!E{P0 + i}': v for i, v in enumerate((10.2, 17.4, 14.4, 6, 4.2, 21.6, 26.2))}})
        game('too much', {'Parties!F5': 'Percent', **{f'Parties!E{P0 + i}': v for i, v in enumerate((10.2, 17.4, 14.4, 6, 4.2, 21.6, 46.2))}})
        # A sign or a comma that is typed is read, not taken for a hundredth.
        game('with signs', {'Parties!B5': '58.7%', f'Parties!G{old}': '15,8 %', 'Turnout!C5': '58.7%', 'Turnout!C7': '55,1', f'District!L{D0}': '0.6%', f'Parties!E{old}': '1888'})
        # A count is written with a mark between the thousands, or without. The largest is worth its shares.
        thousands = ('12,000', '12.000', '5.000', '1,888', '1,234,000', '12 000', '1\u00a0888')
        game('thousands', {**{f'Parties!E{P0 + i}': v for i, v in enumerate(thousands)}, 'Parties!C5': '1,051', f'Parties!F{old}': '1.005', f'Parties!H{old}': '1,000', f'Candidates!F{C0}': '12.000', f'Candidates!F{C0 + 1}': '1,888'})
        game('all counted', {'Parties!B5': '100%'}), game('percent with signs', {'Parties!F5': 'Percent', **{f'Parties!E{P0 + i}': v for i, v in enumerate(('10.2%', '17.4', '14,4%', 6, '0.5', '21.6', '26.2%'))}})
        # 24 stand in one district: 23 rows of 100 votes and more, and an elected one with the fewest at the end.
        crowd = {f'Candidates!{c}{C0 + 9 + i}': v for i in range(24) for c, v in zip('BCDEFG', ('Mill ward', f'Person {i + 1}', 'HAR', i + 1, 100 + i if i < 23 else 7, 'yes' if i == 23 else None))}
        game('crowd', {**crowd, 'District!B2': 'Mill ward'}), game('too many elected', {**crowd, **{f'Candidates!G{C0 + 9 + i}': 'yes' for i in range(24)}, 'District!B2': 'Mill ward'})
        game('parts of one', {f'Parties!G{P0 + i}': v / 100 for i, v in enumerate((15.8, 13.9, 12.2, 0, 10.6, 23.4, 24.1))})
        game('signs', {f'Parties!B{old}': '<Old> *Quarter?|, x', f'Parties!C{old}': 'O*?', f'Candidates!D{C0 + 3}': 'O*?', 'Seats together!B5': 'O*?', 'Candidate!C3': 4})
        game('twice', {f'Parties!C{old}': 'har'})
        game('corrected', {f'Parties!E{har}': 3977, f'Parties!F{old}': None, f'Parties!E{P0 + 3}': None, 'Parties!E5': ','})
        game('other district', {'District!B2': 'Orchard ward', 'Candidate!C3': 8, 'Name!C3': 3, 'Headline!C3': 2, 'Countdown!C7': datetime.time(20, 0)})
        emptied = workbook.cleared(build(True), NEXT)
        game('emptied', emptied)
        game('next election', {**emptied, f'Parties!B{P0}': 'New', f'Parties!C{P0}': 'NEW', f'Parties!D{P0}': 'Pink', f'Parties!E{P0}': 7})
        jobs = {name: job.result() for name, job in jobs.items()}
    usual, said = jobs['example']
    assert not said, said
    like_the_sample(usual, HERE)
    for i, (change, names, where) in enumerate(faults):
        got, said = jobs[i]
        expect(change, got, {n: broken for n in names}, usual)
        assert said and (where is None or where in said), (change, said)
    table = lambda name: jobs[name][0]['Parties'].strip().split('\n')
    for name in ('twenty', 'percent', 'signs', 'corrected', 'other district', 'emptied', 'next election', 'empty'):
        assert not jobs[name][1], (name, jobs[name][1])
        assert not any(broken(v) for v in jobs[name][0].values()), (name, jobs[name][0])
    assert len(table('twenty')) == PARTIES and table('twenty')[-1] == 'Party of Åre and Örebro number 20|P20|Teal|123475|2|5|2', table('twenty')
    assert table('percent')[0] == 'Old Quarter|OLD|Red|10.2%|5|15.8|8' and table('percent')[3].split('|')[3] == '6%', table('percent')
    assert broken(jobs['too much'][0]['Parties']) and jobs['too much'][1]['Parties!B7'] == 'The shares are over 100 together', jobs['too much'][1]
    assert broken(jobs['parts of one'][0]['Parties']) and 'Parties!L11' in jobs['parts of one'][1], jobs['parts of one'][1]
    expect('with signs', jobs['with signs'][0], {'Counted (%)': '58.7', 'District counted (%)': '0.6'}, usual)
    assert not jobs['with signs'][1] and jobs['all counted'][0]['Counted (%)'] == '100', jobs['with signs'][1]
    assert [row.split('|')[3] for row in table('percent with signs')] == ['10.2%', '17.4%', '14.4%', '6%', '0.5%', '21.6%', '26.2%'], table('percent with signs')
    got, said = jobs['thousands']
    assert not said and [row.split('|')[3] for row in table('thousands')] == ['12000', '12000', '5000', '1888', '1234000', '12000', '1888'] and table('thousands')[0] == 'Old Quarter|OLD|Red|12000|1005|15.8|1000', (said, table('thousands'))
    assert got['Seats in all'] == '1051' and got['Candidate votes'] == '12000' and [row.split('|')[3] for row in got['Candidates'].strip().split('\n')] == ['12000', '1888', '986', '431'], got
    got, said = jobs['crowd']
    listed = [row.split('|') for row in got['Candidates'].strip().split('\n')]
    everyone = 1530 + 1411 + 1188 + sum(range(100, 123)) + 7
    assert [row[0] for row in listed] == ['Tuva Hallin', 'Emil Norrby', 'Sara Lindqvist', *(f'Person {n}' for n in range(8, 25))], listed
    assert got['All votes in the district, when not everyone is listed'] == str(everyone) and got['District'] == 'Mill ward' and set(said) == {'District!B4'}, (got, said)
    assert all(broken(jobs['too many elected'][0][n]) for n in DISTRICT), jobs['too many elected']
    expect('signs', jobs['signs'][0], {'Parties': lambda v: v.startswith('<Old> *Quarter?/, x|O*?|Red|1888|'), 'Parties together (short names, with commas)': 'O*?, OPN, FWD', 'Candidates': lambda v: 'Jonas Weir|O*?|Red|431|' in v,
        'Candidate name': 'Jonas Weir', 'Candidate number': '5', 'Candidate colour': 'Red', 'Candidate votes': '431', 'Elected words (empty when not elected)': '', 'Candidate line below': '<Old> *Quarter?|, x, Harbour ward'}, usual)
    assert broken(jobs['twice'][0]['Parties']) and set(jobs['twice'][1].values()) >= {'Two parties have this short name'}, jobs['twice'][1]
    assert table('corrected')[0] == 'Old Quarter|OLD|Red|1888||15.8|8' and table('corrected')[3] == 'Fair Wind|FWD|Sky||3|0|0', table('corrected')
    expect('other district', jobs['other district'][0], {'District': 'Orchard ward', 'District counted (%)': '0', 'Candidates': 'Nils Aker|OPN|Violet||\nVera Stone|IND|Grey||\n', 'Candidate name': 'Nils Aker', 'Candidate line below': 'Open Gate, Orchard ward', 'Candidate number': '33', 'Candidate colour': 'Violet',
        'Candidate votes': '', 'Elected words (empty when not elected)': '', 'Name': 'Agnes Rowe', 'Title': 'Reporter, town hall', 'Party short name': '', 'Party colour': 'Grey', 'Headline small line': 'Count', 'Headline': 'Two wards are still counting', 'Count to this time of day, or leave empty': '20:00'}, usual)
    empty = jobs['empty'][0]
    for name, value in jobs['emptied'][0].items():
        assert value == empty[name] or name in ('Countdown line below',), f'after the ranges are emptied {name} is {value!r}, and in the empty file {empty[name]!r}'
    assert jobs['next election'][0]['Parties'] == 'New|NEW|Pink|7|||\n', jobs['next election'][0]['Parties']


if __name__ == '__main__':
    check()
    workbook.save(build(True), OUT / 'election-night-sheet-example.xlsx')
    workbook.save(build(False), OUT / 'election-night-sheet-empty.xlsx')
    for file in ('example', 'empty'):
        no_green_corners(OUT / f'election-night-sheet-{file}.xlsx')

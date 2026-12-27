"""What the kits' workbooks share: a tab drawn like a graphic, names compared as text, and the trial
of each failure case (docs/work-specs/type-on-graphic/spec.md, "The workbook").

LibreOffice works the formulas out, so a program that reads only saved values finds them.
Only functions that Excel, Google Sheets and LibreOffice share are used.
"""
import datetime, json, pathlib, re, shutil, subprocess, tempfile
from openpyxl import load_workbook
from openpyxl.cell.cell import MergedCell
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Protection, Side
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.properties import PageSetupProperties


# MATCH and COUNTIFS read * ? < > = in a name as signs, so names are only ever compared as text.
def same(a, b):
    return f'({a}&""={b}&"")'


def cell(ref):
    """A name inside a list for a graphic, where | parts the columns and a line break the rows."""
    return f'SUBSTITUTE(SUBSTITUTE({ref},"|","/"),CHAR(10)," ")'


def there(ref):
    """Whether a place is filled. An error in it is a name that is not right yet."""
    return f'NOT(IFERROR({ref}="",FALSE))'


def side_of(ref, one, two):
    """1 or 2 for the first or the second team. A team's name is taken too, but the number goes first: a team may be named "2"."""
    return f'IF({ref}&""="1",1,IF({ref}&""="2",2,IF({ref}&""="","",IF({same(ref, one)},1,IF({same(ref, two)},2,"")))))'


def exact(ref):
    """What MATCH looks for. It takes "?" for any number, and that is what somebody types who does not know it yet."""
    return f'SUBSTITUTE(SUBSTITUTE(SUBSTITUTE({ref}&"","~","~~"),"?","~?"),"*","~*")'


def found(number, keys, names):
    """The name beside a number in a list, or an empty text."""
    # Only "not found" is an empty text. Any other error stays one, so NoaCG keeps what it had.
    return f'IF(ISNA(MATCH({exact(number)},{keys},0)),"",INDEX({names},MATCH({exact(number)},{keys},0))&"")'


def last(ref):
    return f'TRIM(RIGHT(SUBSTITUTE(TRIM({ref})," ",REPT(" ",60)),60))'


def clock(ref):
    """A time typed as text stays; one the program took for a time of day is a part of a day."""
    mins = f'ROUND({ref}*1440,0)'
    return f'IF(ISNUMBER({ref}),TEXT(INT({mins}/60),"00")&":"&TEXT(MOD({mins},60),"00"),{ref}&"")'


def timed(ref):
    """Whether this is a time: written like one, or taken by the program for a part of a day."""
    return f'IF(ISNUMBER({ref}),{ref}<5,OR(ISNUMBER(FIND(":",{ref})),ISNUMBER(FIND(".",{ref}))))'


class Shown:
    """The row of a list that a graphic shows: the one chosen by hand, else the newest that is started.

    `key` is the column that numbers the started rows, `sure` one that is an error while the row is not right.
    Nothing typed is an empty text. An error stays one, so NoaCG keeps what it had."""

    def __init__(self, tab, first, end, show, key, sure):
        self.tab, self.first, self.end, self.sure = tab, first, end, sure
        self.keys, self.show = f'{tab}!${key}${first}:${key}${end}', f'{tab}!{show}'

    def at(self, col):
        return f'INDEX({self.tab}!${col}${self.first}:${col}${self.end},MATCH(IF(COUNTIF({self.keys},{self.show})=1,{self.show},MAX({self.keys})),{self.keys},0))'

    def read(self, col, form='{}&""'):
        return f'IF(SUM({self.keys})=0,"",IF({self.at(self.sure)}="","",{form.replace("{}", self.at(col))}))'

    def picture(self, col, form='{}&""'):
        """The same on the drawn graphic, where a row in the making is three dots."""
        return f'IFERROR({self.read(col, form)},"…")'

    def told(self):
        return f'IF({self.show}="","Empty shows the newest",IF(COUNTIF({self.keys},{self.show})=0,"There are only "&MAX({self.keys})&", so the newest shows",IF(ISERROR({self.at(self.sure)}),"That one waits for its red words","Shows that one until you empty this")))'


class Tab:
    """One tab, painted over its margins, with the words and cells of a graphic on it. A kit's own
    tab names its colours and fonts."""
    ground, ink, dim, soft, mark, big, text = 'FFFFFF', '16222D', '5B7282', 'B9C7D0', 'F4B91F', 'Impact', 'Arial Narrow'
    far = 'BA'   # a column of the margin that no kit uses itself

    def __init__(self, wb, title, widths, rows, tall=24):
        self.ws, self.last = wb.create_sheet(title), get_column_letter(len(widths))
        self.ws.sheet_view.showGridLines = False
        for i, w in enumerate(widths, 1):
            self.ws.column_dimensions[get_column_letter(i)].width = w
        for r in range(1, rows + 1):
            self.ws.row_dimensions[r].height = tall
        self.paint(f'A1:{self.last}{rows}', self.ground)
        self.ws.sheet_properties.tabColor = self.mark
        self.ws.page_setup.orientation, self.ws.page_setup.fitToWidth, self.ws.page_setup.fitToHeight = 'landscape', 1, 0
        self.ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)

    def cells(self, ref):
        """The cells of a block, on a tab or on a sheet of a workbook."""
        got = getattr(self, 'ws', self)[ref]
        return [c for row in got for c in row] if isinstance(got, tuple) else [got]

    def paint(self, ref, colour):
        for c in self.cells(ref):
            c.fill = PatternFill('solid', fgColor=colour, bgColor=colour)

    def tall(self, heights):
        for r, h in heights.items():
            self.ws.row_dimensions[r].height = h

    def put(self, ref, value=None, bg=None, fg=None, size=14, at='center', face=None, bold=True, typed=False, row=False, wrap=False, fmt=None):
        """A value on one cell or on a block of them. One to type in (`typed`, or in a `row`
        of a list) has a dashed edge and is not locked."""
        if ':' in ref:
            self.ws.merge_cells(ref)
        first = self.cells(ref)[0]
        first.value = value
        for c in self.cells(ref):
            if bg:
                c.fill = PatternFill('solid', fgColor=bg, bgColor=bg)
            if typed or row:
                edge = Side(style='dashed', color=self.soft) if row else Side(style='mediumDashed', color=self.dim)
                box = range_boundaries(ref)
                c.border = Border(left=edge if c.column == box[0] else None, right=edge if c.column == box[2] else None, top=edge if c.row == box[1] else None, bottom=edge if c.row == box[3] else None)
                c.protection = Protection(locked=False)
        first.font = Font(name=face or self.text, size=size, bold=bold and face != self.big, color=fg or self.ink)
        first.alignment = Alignment(horizontal=at, vertical='center', indent=1 if at != 'center' else 0, wrap_text=wrap, shrink_to_fit=not wrap)
        first.number_format = fmt or 'General'
        return first

    def note(self, ref, text, size=11, at='left', fg=None, wrap=False):
        return self.put(ref, text, None, fg or self.dim, size, at, bold=False, wrap=wrap)

    def check(self, ref, formula):
        return self.put(ref, formula, None, 'C00000', 11, 'left')

    def aside(self, ref, value):
        """A cell that other cells count with, never shown."""
        self.put(ref, value, fg=self.ground, fmt=';;;')

    def here(self, source):
        """A cell on this tab that repeats one of another tab: Google Sheets takes no other tab in a colour rule."""
        copies = self.__dict__.setdefault('copies', {})
        if source not in copies:
            copies[source] = f'${self.far}${len(copies) + 1}'
            self.aside(copies[source].replace('$', ''), f'=IFERROR({source},"")')
        return copies[source]

    def when(self, ref, formula, bg, fg):
        formula = re.sub(r"(?:'[^']+'|\w+)!\$[A-Z]+\$\d+", lambda found: self.here(found[0]), formula)
        self.ws.conditional_formatting.add(ref, FormulaRule(formula=[formula], fill=PatternFill('solid', bgColor=bg, fgColor=bg), font=Font(color=fg)))

    def hush(self, ref, bg):
        """An error here waits for a row in the making, which has its own red words."""
        self.when(ref, f'ISERROR({ref.split(":")[0]})', bg, bg)

    def menu(self, ref, source, strict=True, why=''):
        v = DataValidation(type='list', formula1=source, allow_blank=True)
        v.showErrorMessage, v.error = strict, why or 'Choose one from the list.'
        self.ws.add_data_validation(v)
        v.add(ref)

    def line(self, ref):
        for c in self.cells(ref):
            c.border = Border(bottom=Side(style='thick', color=self.ground), left=c.border.left, right=c.border.right, top=c.border.top)


def graphics_of(parts):
    """A kit's graphics with their fields: the title, the kind and the sample."""
    source = (pathlib.Path(parts) / 'graphics.mjs').as_uri()
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', f"import {{graphics}} from '{source}';console.log(JSON.stringify(graphics))"]))


def worked_out(wb, name, folder):
    """The workbook saved with its formulas worked out by LibreOffice."""
    raw, done = pathlib.Path(folder) / name, pathlib.Path(folder) / 'done'
    wb.save(raw)
    subprocess.run(['soffice', f'-env:UserInstallation=file://{folder}/profile', '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', str(done), str(raw)], check=True, capture_output=True)
    return done / name


def values(read):
    return {row[0].value.split(':')[0]: ('' if row[1].value is None else row[1].value) for row in read['NoaCG'].iter_rows(min_row=2)}


def noacg(wb, rows, parts):
    """The tab the graphics read: a row for each field, by the field's own title."""
    ws = wb.create_sheet('NoaCG')
    ws.sheet_properties.tabColor = '8FA3B0'
    ws.column_dimensions['A'].width, ws.column_dimensions['B'].width = 40, 90
    full = {f[0].split(':')[0]: f[0] for g in graphics_of(parts) for f in g['fields']}
    # The two cues of a goal celebration each hold their own team, so no row fills it.
    assert set(full) - {n for n, _ in rows} <= {'Team that scored (1 or 2)'}, set(full) - {n for n, _ in rows}
    ws.append(['Name', 'Value'])
    for name, value in rows:
        ws.append([full.get(name, name), value])
    for row in ws.iter_rows():
        for c in row:
            c.font, c.alignment = Font(bold=c.row == 1, color=Tab.ink if c.row == 1 else '51687A'), Alignment(vertical='top')


def finish(wb, order):
    for ws in wb:
        ws.protection.sheet = True  # without a password: it keeps formulas from being typed over
        for row in ws.iter_rows():
            for c in row:
                assert len(str(c.value)) < 8192, f'{ws.title}!{c.coordinate}: longer than Excel takes'
                bare = re.sub('"[^"]*"', '', str(c.value)) if str(c.value).startswith('=') else ''
                assert bare.count('(') == bare.count(')'), f'{ws.title}!{c.coordinate}: a bracket is missing or one too many'
    wb._sheets = [wb[n] for n in order]
    wb.active = 0
    return wb


def tried(wb, change=None):
    """What the graphics read, and the words said in red, once `change` has been typed."""
    for ref, value in (change or {}).items():
        tab, at = ref.split('!')
        assert not isinstance(wb[tab][at], MergedCell), ref
        # Only cells to type in, but where a formula is broken on purpose.
        assert not wb[tab][at].protection.locked or str(value).startswith('=1/0'), f'{ref} is locked'
        wb[tab][at] = value
        if isinstance(value, datetime.time):
            wb[tab][at].number_format = 'h:mm'
    with tempfile.TemporaryDirectory() as tmp:
        path = worked_out(wb, 'check.xlsx', tmp)
        assert path.stat().st_size < 1_000_000, 'larger than 1 MB'
        read = load_workbook(path, data_only=True)
    said = {f'{ws.title}!{c.coordinate}': c.value for ws in read for row in ws.iter_rows() for c in row if c.value and c.font.color and str(c.font.color.rgb).endswith('C00000')}
    return values(read), said


def expect(what, got, want, usual=None):
    """These values, and every other one as it was."""
    for name, value in want.items():
        assert value(got[name]) if callable(value) else got[name] == value, f'{what}: {name} is {got[name]!r}'
    if usual:
        moved = {n: got[n] for n in got if n not in want and got[n] != usual[n]}
        assert not moved, f'{what}: changed too: {moved}'


def broken(value):
    return str(value).startswith('#')


def like_the_sample(usual, parts, besides=()):
    """The filled example is the kit's own sample; the fields of Score and clock stand in scorebug.mjs."""
    sample = {f[0].split(':')[0]: f[2] for g in graphics_of(parts) for f in g['fields']}
    plain = lambda text: '\n'.join('|'.join(c.strip() for c in line.split('|')) for line in str(text).split('\n')).strip()
    for name, value in usual.items():
        assert name in besides or plain(value) == plain(sample[name]), f'the sample of {name} is {sample[name]!r}, the example {value!r}'


def cleared(wb, ranges):
    """The change that empties these ranges, as Start here and HOW-TO.md say it for the next game."""
    return {f'{tab}!{c.coordinate}': None for tab, *refs in ranges for ref in refs for c in Tab.cells(wb[tab], ref) if not isinstance(c, MergedCell)}


def save(wb, file):
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(worked_out(wb, file.name, tmp), file)

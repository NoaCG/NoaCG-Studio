"""Writes fonts/toon-letters.woff2: the accented letters Lilita One lacks (Polish, Czech, Turkish, ...).

Each is the font's own letter with the font's own accent. The licence reserves the name Lilita, so the
new file has a name of its own. Run: python3 packs/toon-cup/parts/letters.py (needs fonttools, brotli)
"""
import pathlib, unicodedata
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

FONTS = pathlib.Path(__file__).resolve().parent / 'fonts'
base, ext = TTFont(FONTS / 'lilita-one.woff2'), TTFont(FONTS / 'lilita-one-latin-ext.woff2')
LETTERS = 'ĄĆĈĊČĎĘĚĖĒĞĢİĪĮĶĹĻĽŃŅŇŌŐŔŖŘŚŞŤŪŮŰŲŹŻĀĂȘȚąćĉċčďęěėēğģīįķĺļľńņňōőŕŗřśşťūůűųźżāășț'


def shape(ch):
    for font in (base, ext):
        name = font.getBestCmap().get(ord(ch))
        if name:
            glyphs = font.getGlyphSet()
            pen, box = DecomposingRecordingPen(glyphs), BoundsPen(glyphs)
            glyphs[name].draw(pen)
            glyphs[name].draw(box)
            return pen, box.bounds, glyphs[name].width
    raise SystemExit('no glyph for ' + ch)


def block(pen, points):
    pen.moveTo(points[0])
    for p in points[1:]:
        pen.lineTo(p)
    pen.closePath()


def add(pen, rec, bounds, x, y, sx=1, sy=1):
    """The shape with its box's lower left corner at x, y."""
    target = TransformPen(pen, (sx, 0, 0, sy, x - (bounds[0] if sx > 0 else bounds[2]) * sx, y - bounds[1] * sy))
    rec.replay(target)


def compose(ch):
    letter, mark = unicodedata.normalize('NFD', ch)
    body = 'ı' if letter == 'i' and mark != '\u0328' else letter
    rec, (x0, y0, x1, y1), width = shape(body)
    pen = TTGlyphPen(None)
    rec.replay(pen)
    middle, top = (x0 + x1) / 2, max(y1, 510) + 20
    if mark in '\u0327\u0326\u0328':                      # below: cedilla, comma, ogonek
        cedilla, box, _ = shape('¸')
        comma, cbox, _ = shape(',')
        if mark == '\u0328':
            add(pen, cedilla, box, x1 - (box[2] - box[0]) * 0.9, -172, -1, 1)
        elif ch in 'ŞşȘșȚț' and mark == '\u0327':
            add(pen, cedilla, box, middle - (box[2] - box[0]) / 2, -172)
        else:
            w, h = cbox[2] - cbox[0], cbox[3] - cbox[1]
            s = 150 / h
            add(pen, comma, cbox, middle - w * s / 2, top if letter == 'g' else y0 - 175, s, s)   # g wears it on top
        return pen.glyph(), width
    if mark == '\u030c' and letter in 'dtlL':                # the caron of these is an apostrophe beside
        quote, box, _ = shape('’')
        s = 210 / (box[3] - box[1])
        add(pen, quote, box, x1 + 14, (709 if letter != 't' else 640) - 180, s, s)
        return pen.glyph(), int(width + 14 + (box[2] - box[0]) * s)
    if mark == '\u0304':
        half = min(130, (x1 - x0) / 2)
        block(pen, [(middle - half, top + 20), (middle - half, top + 120), (middle + half, top + 120), (middle + half, top + 20)])
    elif mark == '\u0306':
        block(pen, [(middle - 130, top + 170), (middle - 40, top + 170), (middle - 18, top + 110), (middle + 18, top + 110), (middle + 40, top + 170), (middle + 130, top + 170), (middle + 70, top + 30), (middle - 70, top + 30)])
    elif mark == '\u030b':
        acute, box, _ = shape('´')
        w = (box[2] - box[0]) * 0.75
        add(pen, acute, box, middle - w - 2, top, 0.75, 1)
        add(pen, acute, box, middle + 12, top, 0.75, 1)
    elif mark == '\u0307':
        block(pen, [(middle - 76, top + 80), (middle - 50, top + 134), (middle, top + 156), (middle + 50, top + 134), (middle + 76, top + 80), (middle + 50, top + 26), (middle, top + 4), (middle - 50, top + 26)])
    else:
        rec, box, _ = shape({'\u0301': '´', '\u030c': 'ˇ', '\u030a': '˚', '\u0302': 'ˇ'}[mark])
        w = box[2] - box[0]
        if mark == '\u0302':
            rec.replay(TransformPen(pen, (1, 0, 0, -1, middle - w / 2 - box[0], top + box[3])))
        else:
            add(pen, rec, box, middle - w / 2, top)
    return pen.glyph(), width


names = ['.notdef'] + [f'uni{ord(c):04X}' for c in LETTERS]
glyphs, widths = {'.notdef': TTGlyphPen(None).glyph()}, {'.notdef': (500, 0)}
for c in LETTERS:
    glyph, width = compose(c)
    glyphs[f'uni{ord(c):04X}'], widths[f'uni{ord(c):04X}'] = glyph, (int(width), 0)
out = FontBuilder(1000, isTTF=True)
out.setupGlyphOrder(names)
out.setupCharacterMap({ord(c): f'uni{ord(c):04X}' for c in LETTERS})
out.setupGlyf(glyphs)
out.setupHorizontalMetrics({n: (w, out.font['glyf'][n].xMin if out.font['glyf'][n].numberOfContours else 0) for n, (w, _) in widths.items()})
hhea = base['hhea']
out.setupHorizontalHeader(ascent=hhea.ascent, descent=hhea.descent, lineGap=hhea.lineGap)
os2 = base['OS/2']
out.setupOS2(sTypoAscender=os2.sTypoAscender, sTypoDescender=os2.sTypoDescender, usWinAscent=os2.usWinAscent, usWinDescent=os2.usWinDescent)
out.setupNameTable({'familyName': 'Toon Letters', 'styleName': 'Regular', 'copyright': 'Accented letters composed from Copyright (c) 2011 Juan Montoreano (juan@remolacha.biz)', 'licenseDescription': 'SIL Open Font License, Version 1.1'})
out.setupPost()
out.font.flavor = 'woff2'
out.font.save(FONTS / 'toon-letters.woff2')
print('unicode-range:', ', '.join(f'U+{ord(c):04X}' for c in sorted(LETTERS)))

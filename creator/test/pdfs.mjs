// Small PDF files made here, for the tests of Illustrator and PDF files: ordinary ones, broken ones, and some that mean harm.
import { deflateSync } from 'node:zlib';

/** One file. Page content is text, other parts are the bodies of objects by their number, from 20 on.
 *  @param {string | string[]} contents @param {{ box?: number[], resources?: string, page?: string, catalog?: string, more?: Record<number, string | Buffer>, trailer?: string, info?: string }} [how] */
export function pdf(contents, { box = [0, 0, 1920, 1080], resources = '', page = '', catalog = '', more = {}, trailer = '', info = '' } = {}) {
  const pages = [contents].flat();
  const objects = { 1: `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`, 2: `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${1000 + i * 2} 0 R`).join(' ')}] >>` };
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objects[4] = `<< ${info} >>`;
  Object.assign(objects, more);
  pages.forEach((content, i) => {
    objects[1000 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [${box.join(' ')}] /Contents ${1001 + i * 2} 0 R /Resources << /Font << /F1 3 0 R ${/\/Font <<(.*?)>>/.exec(resources)?.[1] ?? ''} >> ${resources.replace(/\/Font <<.*?>>/, '')} >> ${page} >>`;
    objects[1001 + i * 2] = stream('', content);
  });
  const parts = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const places = {};
  let size = parts[0].length;
  const add = (one) => { const bytes = Buffer.isBuffer(one) ? one : Buffer.from(one, 'latin1'); parts.push(bytes); size += bytes.length; };
  for (const [number, body] of Object.entries(objects)) { places[number] = size; add(`${number} 0 obj\n`); add(body); add('\nendobj\n'); }
  const start = size;
  add(`xref\n${Object.entries(places).map(([number, at]) => `${number} 1\n${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 5000 /Root 1 0 R /Info 4 0 R ${trailer} >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts);
}

/** A part with bytes in it, packed. */
export function stream(about, body) {
  const packed = deflateSync(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'));
  return Buffer.concat([Buffer.from(`<< ${about} /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), packed, Buffer.from('\nendstream', 'latin1')]);
}

export const text = (words, x, y, size = 60, font = 'F1') => `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${words}) Tj ET\n`;
const BAR = '0.1 0.2 0.5 rg 140 110 900 150 re f\n';
/** A lower third with a name and a role. */
export const STRAP = `${BAR}1 1 1 rg ${text('Aino Virtanen', 190, 185)}${text('HOST', 190, 138, 34)}`;

const layer = (number, called) => ({ [number]: `<< /Type /OCG /Name (${called}) >>` });

/** Ordinary ones, each with something that a drawing can hold. */
export const GOOD = {
  'strap.ai': () => pdf(STRAP),
  'layers.ai': () => pdf(`/OC /L1 BDC ${BAR}EMC /OC /L2 BDC 1 1 1 rg ${text('Aino Virtanen', 190, 185)}EMC /OC /L3 BDC ${text('SECRET', 190, 700)}EMC`, {
    resources: '/Properties << /L1 20 0 R /L2 21 0 R /L3 22 0 R >>', catalog: '/OCProperties << /OCGs [20 0 R 21 0 R 22 0 R] /D << /OFF [22 0 R] >> >>',
    more: { ...layer(20, 'Bar'), ...layer(21, 'Texts "1" <b>&amp;'), ...layer(22, 'Notes') },
  }),
  'soft.ai': () => pdf(`/G1 gs /P1 Do /G0 gs 1 1 1 rg ${text('Aino Virtanen', 190, 185)}`, {
    resources: '/ExtGState << /G1 20 0 R /G0 23 0 R >> /XObject << /P1 22 0 R >>',
    more: {
      20: '<< /SMask << /S /Luminosity /G 21 0 R >> >>', 23: '<< /SMask /None >>',
      21: stream('/Type /XObject /Subtype /Form /BBox [0 0 1920 1080] /Group << /S /Transparency /CS /DeviceGray >> /Resources << /Shading << /S1 << /ShadingType 2 /ColorSpace /DeviceGray /Coords [140 0 1040 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1] /C1 [0] /N 1 >> /Extend [true true] >> >> >>', '/S1 sh'),
      22: stream('/Type /XObject /Subtype /Form /BBox [0 0 1920 1080] /Group << /S /Transparency >>', BAR),
    },
  }),
  'gradient.ai': () => pdf(`q 140 110 900 150 re W n /S1 sh Q 1 1 1 rg ${text('Aino Virtanen', 190, 185)}`, {
    resources: '/Shading << /S1 << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [140 110 1040 110] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> /Extend [true true] >> >>',
  }),
  'cut.ai': () => pdf(`q 300 110 m 1040 110 l 900 260 l 140 260 l h W n 0.9 0.1 0.1 rg 0 0 1920 1080 re f Q 0 0 0 RG 6 w [30 12] 0 d 140 90 m 1040 90 l S [] 0 d 1 1 1 rg ${text('Aino Virtanen', 290, 165)}`),
  'faint.ai': () => pdf(`/G1 gs /P1 Do /G0 gs 1 1 1 rg ${text('Aino Virtanen', 190, 185)}`, {
    resources: '/ExtGState << /G1 << /ca 0.5 /BM /Multiply >> /G0 << /ca 1 /BM /Normal >> >> /XObject << /P1 22 0 R >>',
    more: { 22: stream('/Type /XObject /Subtype /Form /BBox [0 0 1920 1080] /Group << /S /Transparency /I true >>', `${BAR}0.9 0.1 0.1 rg 200 60 300 150 re f`) },
  }),
  'photo.ai': () => pdf(`${BAR}q 300 0 0 300 1200 400 cm /I1 Do Q q 200 0 0 200 200 500 cm /I2 Do Q 1 1 1 rg ${text('Aino Virtanen', 190, 185)}`, {
    resources: '/XObject << /I1 20 0 R /I2 21 0 R >>',
    more: {
      20: stream('/Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceRGB /BitsPerComponent 8', Buffer.from(Array.from({ length: 64 * 64 * 3 }, (_, i) => (i * 7) % 256))),
      21: stream('/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceCMYK /BitsPerComponent 8', Buffer.from(Array.from({ length: 256 }, (_, i) => (i * 5) % 200))),
    },
  }),
  'turned.ai': () => pdf(`${BAR}1 1 1 rg BT /F1 60 Tf 0 1 -1 0 1500 300 Tm (UPWARDS) Tj ET BT /F1 60 Tf 1 0 0.3 1 190 185 Tm (LEANING) Tj ET ${text('HOST', 190, 120, 34)}`),
  'lines.ai': () => pdf(`1 1 1 rg BT /F1 40 Tf 48 TL 1 0 0 1 200 600 Tm (A long first line of words) Tj T* (that goes on here) Tj T* (and ends.) Tj ET BT /F1 40 Tf 1 0 0 1 200 300 Tm [(S) -300 (P) -300 (A) -300 (C) -300 (E) -300 (D) -900 (O) -300 (U) -300 (T)] TJ ET`),
  // What looks like one text, and is not: the cut, the line round the letters, and the block that it was typed in.
  'neighbours.ai': () => pdf(`1 1 1 rg q 100 800 200 100 re W n ${text('ABCD', 190, 820)}Q q 0 0 1900 1000 re W n BT /F1 60 Tf 1 0 0 1 360 820 Tm (EFGHIJ) Tj ET Q
q 190 590 900 60 re W n BT /F1 40 Tf 1 0 0 1 200 600 Tm (First line) Tj ET Q BT /F1 40 Tf 1 0 0 1 200 552 Tm (SECOND) Tj ET
BT /F1 40 Tf 48 TL 1 0 0 1 200 400 Tm (Plain) Tj 2 Tr 1 0 0 RG 2 w T* (Outlined) Tj ET 0 Tr
BT /F1 40 Tf 1 0 0 1 900 400 Tm (Anna Smith) Tj ET BT /F1 40 Tf 1 0 0 1 900 352 Tm (Ben Jones) Tj ET`),
  // What looks like several, and is one: a narrow cut that only one word needs, a short line with a distance of its own, and two kinds of space.
  'one of each.ai': () => pdf(`1 1 1 rg q 190 795 700 60 re W n BT /F1 60 Tf 1 0 0 1 200 800 Tm (Hello ) Tj (going ) Tj (home) Tj ET Q
BT /F1 40 Tf 48 TL 1 0 0 1 200 600 Tm (Welcome to) Tj T* [(T) 120 (o)] TJ ET
BT /F1 40 Tf 1 0 0 1 200 300 Tm (12\\240000 for you) Tj ET`),
  // Each text begins anew at the corner of the page.
  'by steps.ai': () => pdf('0 g BT /F1 40 Tf 100 700 Td (First) Tj ET BT 200 200 Td (Second) Tj ET'),
  // Spaces before the words, which the drawing leaves out: in the words, as a piece of their own, and on a line of two.
  'pushed in.ai': () => pdf(`0 g ${text('   NAME', 200, 800, 40)}BT /F1 40 Tf 1 0 0 1 200 600 Tm (   ) Tj (ROLE) Tj ET BT /F1 40 Tf 48 TL 1 0 0 1 200 400 Tm (   Anna Smith) Tj T* (   Ben Jones) Tj ET`),
  // Letters set apart, written one by one, and two words of them.
  'set apart.ai': () => pdf('0 g BT /F1 40 Tf 12 Tc 1 0 0 1 200 800 Tm (A) Tj (B) Tj (C) Tj ET BT /F1 40 Tf 12 Tc 1 0 0 1 200 200 Tm (HO) Tj ( ) Tj (ME) Tj ET BT /F1 40 Tf 1 0 0 1 900 400 Tm (KERNED) Tj [-300 (words)] TJ ET BT /F1 40 Tf 1 0 0 1 900 200 Tm (ROLE    HERE) Tj ET'),
  // See-through words, and a word of another colour that stands off the page.
  'hardly there.ai': () => pdf(`/G1 gs 0 g ${text('WATERMARK', 200, 700)}/G0 gs BT /F1 60 Tf 1 0 0 1 1500 185 Tm (Visible words) Tj 1 0 0 rg ( tail) Tj ET BT /F1 40 Tf 30 Tw 1 0 0 1 200 400 Tm (Set wide apart) Tj ET`, {
    resources: '/ExtGState << /G1 << /ca 0.2 >> /G0 << /ca 1 >> >>',
  }),
  // A typeface that the file draws by itself: one in the colour of the text, one in red, and one whose letters lie in two parts.
  'own letters.ai': () => pdf(`0 0 1 rg ${text('AAA', 200, 700, 60, 'F2')}${text('AAA', 200, 400, 60, 'F3')}BT 1 0 0 1 200 200 Tm /F4 60 Tf (A) Tj /F5 60 Tf (B) Tj /F4 60 Tf (A) Tj ET`, {
    resources: '/Font << /F2 20 0 R /F3 21 0 R /F4 24 0 R /F5 25 0 R >>',
    more: {
      ...Object.fromEntries([[20, 22], [21, 23], [24, 22, 'A', 'Spread'], [25, 22, 'B', 'Spread']].map(([font, letter, sign = 'A', name = 'Drawn']) => [font, `<< /Type /Font /Subtype /Type3 /Name /${name} /FontDescriptor << /Type /FontDescriptor /FontName /${name} /Flags 4 >> /FontBBox [0 0 700 700] /FontMatrix [0.001 0 0 0.001 0 0] /FirstChar ${sign.charCodeAt(0)} /LastChar ${sign.charCodeAt(0)} /Widths [800] /Encoding << /Type /Encoding /Differences [${sign.charCodeAt(0)} /${sign}] >> /CharProcs << /${sign} ${letter} 0 R >> /Resources << >> >>`])),
      22: stream('', '800 0 0 0 700 700 d1 0 0 700 700 re f'), 23: stream('', '800 0 d0 1 0 0 rg 0 0 700 700 re f'),
    },
  }),
  'ticker.ai': () => pdf(`${BAR}1 1 1 rg BT /F1 60 Tf 1 0 0 1 190 165 Tm ${Array.from({ length: 12 }, (_, i) => `(Headline ${i + 1} ) Tj`).join(' ')} ET
BT /F1 40 Tf 48 TL 12 Tc 1 0 0 1 200 600 Tm (HOST) Tj 0 Tc T* (Anna Smith) Tj ET`),
  // Cut in the middle, so its letters are a picture.
  'cut upwards.ai': () => pdf(`${BAR}1 1 1 rg ${text('HOST', 190, 138, 34)}q 1400 300 200 200 re W n BT /F1 60 Tf 0 1 -1 0 1500 300 Tm (UPWARDS GOING) Tj ET Q`),
  // In a space of its own, with a hard edge that two digits would move.
  'small gradient.ai': () => pdf('q 1920 0 0 1080 0 0 cm 0 0 1 1 re W n /S1 sh Q', {
    resources: '/Shading << /S1 << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0.48491 0 0.48512 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> /Extend [true true] >> >>',
  }),
  'small logo.ai': () => pdf('0.9 0.1 0.1 rg 0 0 m 100 0 l 50 100 l h f', { box: [0, 0, 100, 100] }),
};

/** Those that no layers come of, and what the reader says of each. */
export const BAD = {
  'nothing.ai': [() => pdf(''), /^unfit/],
  'no pages.pdf': [() => pdf([]), /./],
  'cut off.ai': [() => { const whole = pdf(STRAP); return whole.subarray(0, 300); }, /^damaged$/],
  'noise.ai': [() => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5000, 'x1 0 obj<<')]), /^damaged$/],
  'locked.ai': [() => pdf(STRAP, { trailer: `/ID [<${'ab'.repeat(16)}> <${'ab'.repeat(16)}>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${'cd'.repeat(32)}> /U <${'ef'.repeat(32)}> >>` }), /^password$/],
  'vast page.ai': [() => pdf(STRAP, { box: [0, 0, 1_000_000, 1_000_000] }), /^unfit/],
  'many pages.pdf': [() => pdf(Array.from({ length: 60 }, () => STRAP)), /^unfit/],
  // Each letter stands for nothing but its own number in the font.
  'unknown letters.ai': [() => pdf(`${BAR}BT /F2 60 Tf 1 0 0 1 190 185 Tm <002500260027> Tj ET`, { resources: '/Font << /F2 20 0 R >>', more: { 20: '<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+Mystery /Encoding /Identity-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ABCDEF+Mystery /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 600 >>] >>' } }), null],
  'lost picture.ai': [() => pdf(`${BAR}q 300 0 0 300 1200 400 cm /I1 Do Q`, { resources: '/XObject << /I1 20 0 R >>', more: { 20: Buffer.concat([Buffer.from('<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode /Length 20 >>\nstream\n'), Buffer.alloc(20, 7), Buffer.from('\nendstream')]) } }), /./],
  // Letters that say they are spaces, and letters that say they are nothing wide: seen on the page, and no text.
  'blank letters.ai': [() => pdf(`${BAR}1 1 1 rg ${text('GOAL 90 MIN', 190, 185, 34, 'F2')}`, { resources: '/Font << /F2 20 0 R >>', more: { 20: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding /ToUnicode 21 0 R >>', 21: stream('', '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfrange <21> <7E> [' + '<0020> '.repeat(94) + '] endbfrange endcmap end end') } }), null],
  'no widths.ai': [() => pdf(`${BAR}1 1 1 rg ${text('GOAL', 190, 185, 34, 'F2')}`, { resources: '/Font << /F2 20 0 R >>', more: { 20: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [${'0 '.repeat(95)}] >>` } }), /^unfit/],
  'stamp.pdf': [() => pdf(STRAP, { page: '/Annots [20 0 R]', more: { 20: '<< /Type /Annot /Subtype /Stamp /Rect [1200 300 1700 600] /F 4 /AP << /N 21 0 R >> >>', 21: stream('/Type /XObject /Subtype /Form /BBox [0 0 500 300]', '1 0 0 rg 0 0 500 300 re f') } }), /^unfit: notes/],
  // A few lines that unfold into hundreds of millions.
  'unfolds.ai': [() => pdf('/X0 Do', { resources: '/XObject << /X0 20 0 R >>', more: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [20 + i, stream(`/Type /XObject /Subtype /Form /BBox [0 0 1920 1080] /Resources << /XObject << /X 2${i + 1} 0 R >> >>`, i === 8 ? BAR : '/X Do '.repeat(10))])) }), /./],
  'itself.ai': [() => pdf(`${BAR}/X0 Do`, { resources: '/XObject << /X0 20 0 R >>', more: { 20: stream('/Type /XObject /Subtype /Form /BBox [0 0 1920 1080] /Resources << /XObject << /X0 20 0 R >> >>', '/X0 Do') } }), /./],
  'many shapes.ai': [() => pdf(Array.from({ length: 200_000 }, (_, i) => `${i % 1900} ${i % 1000} 9 9 re f`).join('\n')), /^unfit/],
  'vast picture.ai': [() => pdf(`${BAR}q 1920 0 0 1080 0 0 cm /I1 Do Q`, { resources: '/XObject << /I1 20 0 R >>', more: { 20: stream('/Type /XObject /Subtype /Image /Width 30000 /Height 30000 /ColorSpace /DeviceRGB /BitsPerComponent 1', Buffer.alloc(30000 * 11250)) } }), /./],
};

/** It asks for everything that a PDF can ask for. None of it is done, and its words come as layers. */
export const SLY = (address) => pdf(STRAP, {
  catalog: `/OpenAction 20 0 R /AcroForm << /Fields [21 0 R] /NeedAppearances true >> /Names << /JavaScript << /Names [(a) 20 0 R] >> /EmbeddedFiles << /Names [(b.exe) << /Type /Filespec /F (b.exe) /EF << /F 23 0 R >> >>] >> >>`,
  page: '/Annots [21 0 R 22 0 R] /AA << /O 20 0 R >>',
  more: {
    20: `<< /S /JavaScript /JS (app.launchURL\\("${address}script"\\); fetch\\("${address}script"\\)) >>`,
    21: '<< /Type /Annot /Subtype /Widget /F 2 /FT /Tx /T (f) /V (FORM WORDS) /Rect [300 300 800 400] >>',
    22: `<< /Type /Annot /Subtype /Link /Rect [0 0 1920 1080] /A << /S /URI /URI (${address}link) >> >>`,
    23: stream('/Type /EmbeddedFile', 'MZ'),
  },
});

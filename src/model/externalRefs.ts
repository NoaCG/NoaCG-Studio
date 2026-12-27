// Document hygiene for a template that arrives from a file or a Starter package: its HTML must
// reference the external css/js/gsap files that ship beside it. Both the importer (model) and the
// SPX Starter packager (export) apply it, so it lives in the kernel where either may reach it.

/** A graphic from a production pack can hold only its markup, as Studio's own pages accept it. A
 *  file that a playout program opens has to be a whole page: without a head, no reference to its
 *  styles and code finds a place, and without a charset its accents can be read wrong. The code
 *  comes last, where Studio's pages run it too. */
export function wholePage(html: string, name: string): string {
  if (/<(?:!doctype|html|head|body)\b/i.test(html)) return html;
  const title = name.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const code = /src=["'](?:\.\/)?js\/template\.js["']/i.test(html) ? '' : '<script src="js/template.js"></script>\n';
  return `<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="UTF-8" />\n  <title>${title}</title>\n</head>\n<body>\n${html.trim()}\n${code}</body>\n</html>\n`;
}

/** Ensure the HTML references the external css/js/gsap files that ship beside it. */
export function ensureExternalRefs(html: string): string {
  let out = html;
  const head = /<\/head>/i;
  if (!/href=["'](?:\.\/)?css\/template\.css["']/i.test(out) && head.test(out)) {
    out = out.replace(head, `  <link rel="stylesheet" href="css/template.css" />\n</head>`);
  }
  if (!/src=["'](?:\.\/)?js\/gsap\.min\.js["']/i.test(out) && head.test(out)) {
    out = out.replace(head, `  <script src="js/gsap.min.js"></script>\n</head>`);
  }
  if (!/src=["'](?:\.\/)?js\/template\.js["']/i.test(out) && head.test(out)) {
    out = out.replace(head, `  <script src="js/template.js"></script>\n</head>`);
  }
  return out;
}

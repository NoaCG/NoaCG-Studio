// Runs in the closed window of ../pages.mjs: reads the one file that is handed in there, and hands back what came of it.
import * as lib from './pdf.mjs';
import { layersOf, MOST, pagesOf, Unfit } from './layers.mjs';

// A window that nobody sees is never drawn, and PDF.js waits for that between its steps.
globalThis.requestAnimationFrame = (go) => setTimeout(go, 0);
const give = (what, body) => fetch(`give/${what}`, { method: 'POST', body });
try {
  const { page } = await (await fetch('ask')).json();
  const worker = new lib.PDFWorker({ port: new Worker('worker.mjs', { type: 'module' }) });
  const pdf = await lib.getDocument({
    data: await (await fetch('file')).arrayBuffer(), worker, verbosity: 0,
    // What is faulty in the file is not left out in silence. Its fonts tell their names.
    stopAtErrors: true, fontExtraProperties: true,
    // Nothing else is fetched, and the letters of this computer are used only where the file has none.
    useWasm: false, useSystemFonts: true, useWorkerFetch: false, enableXfa: false, disableWorkerRendering: true,
    disableRange: true, disableStream: true, disableAutoFetch: true, maxImageSize: MOST.picture, canvasMaxAreaInBytes: MOST.canvas,
  }).promise;
  const pages = await pagesOf(pdf);
  if (page === null && pages.length > 1) await give('pages', JSON.stringify(pages));
  else {
    const { info } = await pdf.getMetadata().catch(() => ({ info: {} }));
    const { svg, picture, report } = await layersOf(lib, pdf, (page ?? 0) + 1, { paper: /^Skia\b/.test(info?.Producer ?? '') });
    await give('drawing', svg);
    await give('picture', picture);
    await give('report', JSON.stringify(report));
  }
  await give('done', '');
} catch (error) {
  await give('failed', JSON.stringify({ why: error?.name === 'PasswordException' ? 'password' : error?.name === 'InvalidPDFException' ? 'damaged' : error instanceof Unfit ? `unfit: ${error.message}` : 'other', ...(error?.share && { share: error.share }) }));
}

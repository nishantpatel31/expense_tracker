// Reads a PDF in the browser with PDF.js (vendored in /vendor/pdfjs, nothing loaded from the internet)
// and turns each page into text lines that keep the table's column gaps: cells on one row are
// joined with 3+ spaces, words inside a cell with one. The bank parsers split rows on 2+ spaces.

import { ParsingError } from './errors.js';

let pdfjs = null;
/** Tests inject the Node build of PDF.js; the browser loads the vendored copy on first use. */
export function setPdfjs(lib) { pdfjs = lib; }

async function load() {
  if (!pdfjs) {
    const lib = await import('../../vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    pdfjs = lib;
  }
  return pdfjs;
}

const WRONG = 'Could not open the PDF with the provided password. Please check the password and try again.';
const NEEDED = 'This PDF is password protected. Please enter the PDF password and try again.';

/** Group text items into rows by vertical position, then lay each row out left to right. */
export function itemsToLines(items) {
  const cells = items.filter((i) => typeof i.str === 'string' && i.str.trim() !== '')
    .map((i) => ({ text: i.str, x: i.transform[4], y: i.transform[5], w: i.width || 0 }));
  cells.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const cell of cells) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - cell.y) <= 2.5) row.cells.push(cell);
    else rows.push({ y: cell.y, cells: [cell] });
  }
  return rows.map((row) => {
    row.cells.sort((a, b) => a.x - b.x);
    let line = '';
    let prev = null;
    for (const c of row.cells) {
      if (prev) {
        const charW = prev.w / Math.max(prev.text.length, 1) || 4;
        const gap = c.x - (prev.x + prev.w);
        line += gap > 1.5 * charW ? '   ' : gap > 0.15 * charW ? ' ' : '';
      }
      line += c.text.trim();
      prev = c;
    }
    return line;
  });
}

/** All pages' lines, top to bottom. The password is used for this call only and never kept. */
export async function extractPdfLines(bytes, password = null) {
  const lib = await load();
  let doc;
  try {
    doc = await lib.getDocument({
      data: new Uint8Array(bytes),            // a copy: PDF.js takes ownership of the buffer it is given
      password: password || undefined,
      isEvalSupported: false, useSystemFonts: false, disableFontFace: true,
    }).promise;
  } catch (e) {
    if (e?.name === 'PasswordException') throw new ParsingError(e.code === lib.PasswordResponses.INCORRECT_PASSWORD ? WRONG : NEEDED);
    throw new ParsingError(password
      ? WRONG
      : 'Could not open the PDF. If the file is password protected, provide the PDF password and try again.');
  }
  try {
    const lines = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      lines.push(...itemsToLines((await page.getTextContent()).items));
    }
    if (!lines.length) {
      throw new ParsingError('This PDF has no readable text (it may be a scanned image). Scanned statements need OCR, which is not built yet.');
    }
    return lines;
  } finally {
    await doc.destroy();
  }
}

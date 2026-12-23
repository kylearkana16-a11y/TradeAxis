/**
 * Reads a PDF printed by headless Chrome (page.pdf) for the acceptance tests: its text, its page size and count, and every piece of text
 * that lies outside its page, which is what a clipped column looks like. Uses pdf.js in Node, with no service and no network.
 */
export interface PdfReading {
  pages: number;
  /** Width and height of the first page, in points (1/72 inch). */
  size: { width: number; height: number };
  /** All text, page by page, pieces joined with spaces and runs of whitespace collapsed. */
  text: string;
  /** Text pieces that start before the page's left edge or end after its right edge. */
  outside: string[];
}

export async function readPdf(bytes: Uint8Array): Promise<PdfReading> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  const doc = await task.promise;
  const texts: string[] = [];
  const outside: string[] = [];
  let size = { width: 0, height: 0 };
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const view = page.getViewport({ scale: 1 });
    if (n === 1) size = { width: Math.round(view.width), height: Math.round(view.height) };
    const content = await page.getTextContent();
    const pieces: string[] = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      pieces.push(item.str);
      const x = item.transform[4];
      // Half a point of tolerance for rounding in the PDF's own coordinates.
      if (x < -0.5 || x + item.width > view.width + 0.5) outside.push(item.str);
    }
    texts.push(pieces.join(" "));
  }
  const pages = doc.numPages;
  await task.destroy();
  return { pages, size, text: texts.join(" ").replace(/\s+/g, " "), outside };
}

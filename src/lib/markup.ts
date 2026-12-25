/**
 * P2K.2: reading the markup of an uploaded report in one pass. A regular expression that looks for a closing tag from every opening tag
 * reads the rest of the file again each time, so its work can grow with the square of the size. Here every search only moves forward: the
 * work grows with the size of the file, whatever the file holds. Nothing is run, loaded or expanded; tags are only positions in a text.
 */

/** The next position of one fixed text. Positions asked for never go back, so all calls together read the text once. */
export class Finder {
  private at = -1;
  constructor(private readonly text: string, private readonly needle: string) {}
  next(from: number): number {
    if (this.at < from) {
      const found = this.text.indexOf(this.needle, from);
      this.at = found < 0 ? Infinity : found;
    }
    return this.at;
  }
}

const isWord = (code: number) => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || code === 95 || (code >= 97 && code <= 122);

export interface XmlElement {
  name: string;
  /** The text between the element's name and the end of its opening tag. */
  attrs: string;
  body: string;
}

/**
 * The elements of the given names, in order, each ending at its first closing tag. For elements that never contain themselves (rows, cells,
 * texts). An element that is never closed is left out.
 */
export function* elements(xml: string, ...names: string[]): Generator<XmlElement> {
  const opens = names.map((name) => new Finder(xml, `<${name}`));
  const closes = names.map((name) => new Finder(xml, `</${name}>`));
  const ends = new Finder(xml, ">");
  let at = 0;
  for (;;) {
    let start = Infinity;
    let name = "";
    opens.forEach((open, i) => {
      const found = open.next(at);
      if (found < start) [start, name] = [found, names[i]];
    });
    if (start === Infinity) return;
    const after = start + 1 + name.length;
    if (after < xml.length && isWord(xml.charCodeAt(after))) {
      at = after;
      continue;
    }
    const end = ends.next(after);
    if (end === Infinity) return;
    at = end + 1;
    if (end > after && xml[end - 1] === "/") {
      yield { name, attrs: xml.slice(after, end - 1), body: "" };
      continue;
    }
    let close = Infinity;
    let closeLength = 0;
    closes.forEach((c, i) => {
      const found = c.next(at);
      if (found < close) [close, closeLength] = [found, names[i].length + 3];
    });
    if (close === Infinity) continue;
    yield { name, attrs: xml.slice(after, end), body: xml.slice(at, close) };
    at = close + closeLength;
  }
}

export function firstElement(xml: string, ...names: string[]): XmlElement | undefined {
  for (const element of elements(xml, ...names)) return element;
  return undefined;
}

/** The attributes of every opening tag of a name, closed or not. */
export function* openTags(xml: string, name: string): Generator<string> {
  const opens = new Finder(xml, `<${name}`);
  const ends = new Finder(xml, ">");
  for (let start = opens.next(0); start !== Infinity; ) {
    const after = start + 1 + name.length;
    if (after < xml.length && isWord(xml.charCodeAt(after))) {
      start = opens.next(after);
      continue;
    }
    const end = ends.next(after);
    if (end === Infinity) return;
    yield xml.slice(after, end);
    start = opens.next(end + 1);
  }
}

/** The text with every tag replaced by `by`. A "<" that no ">" follows is text. */
export function withoutTags(html: string, by = " "): string {
  let start = html.indexOf("<");
  if (start < 0) return html;
  let out = "";
  let at = 0;
  while (start >= 0) {
    const end = html.indexOf(">", start);
    if (end < 0) break;
    out += html.slice(at, start) + by;
    at = end + 1;
    start = html.indexOf("<", at);
  }
  return out + html.slice(at);
}

const STRUCTURE = /<(?:(\/?)(td|th|tr)\b|(\/table)\s*>|(!--)|(script|style|noscript|template|iframe|object|svg|math)\b)/gi;

export interface HtmlRowReader {
  /** A table cell: the text between "<td" and ">", and the raw content without comments and scripts. */
  cell(attrs: string, content: string): void;
  /** The end of a table row. */
  row(): void;
}

/** Table rows and cells of an HTML file, in order. Comments, scripts, styles and embedded objects are skipped, never read. */
export function readHtmlRows(html: string, reader: HtmlRowReader): void {
  const tags = new RegExp(STRUCTURE.source, STRUCTURE.flags);
  const ends = new Finder(html, ">");
  const comments = new Finder(html, "-->");
  /** Where the content of a skipped element ends, per name; Infinity once the file holds no further closing tag. */
  const skips = new Map<string, { at: number; end: number }>();
  const skipTo = (name: string, from: number): number => {
    const known = skips.get(name);
    if (known && known.at >= from) return known.end;
    const closing = new RegExp(`</${name}\\s*>`, "gi");
    closing.lastIndex = from;
    const found = closing.exec(html);
    const next = found ? { at: found.index, end: closing.lastIndex } : { at: Infinity, end: Infinity };
    skips.set(name, next);
    return next.end;
  };

  let inRow = false;
  let attrs: string | null = null;
  let content = "";
  let from = 0;
  const endCell = (at: number) => {
    if (attrs !== null) reader.cell(attrs, content + html.slice(from, at));
    attrs = null;
    content = "";
  };
  const endRow = () => {
    if (inRow) reader.row();
    inRow = false;
  };
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    const [, slash, cellOrRow, table, comment, skipped] = tag;
    if (comment || skipped) {
      const close = comment ? comments.next(tag.index + 4) + 3 : skipTo(skipped.toLowerCase(), tags.lastIndex);
      if (close === Infinity) continue; // never closed: an ordinary tag
      if (attrs !== null) content += `${html.slice(from, tag.index)} `;
      from = close;
      tags.lastIndex = close;
      continue;
    }
    endCell(tag.index);
    if (table) {
      endRow();
      continue;
    }
    if (slash) continue;
    const end = ends.next(tags.lastIndex);
    if (end === Infinity) break;
    if (cellOrRow.toLowerCase() === "tr") {
      endRow();
      inRow = true;
    } else if (inRow) {
      attrs = html.slice(tags.lastIndex, end);
      from = end + 1;
    }
    tags.lastIndex = end + 1;
  }
  endCell(html.length);
  endRow();
}

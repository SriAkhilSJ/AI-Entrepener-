/**
 * The code-built document (u4-shop, functional-spec §2, logical-components.md).
 *
 * A PDF from the listing's own title and body — never a model call, never an
 * invented line. The same input renders the same bytes, which is what lets a
 * test say "this is the file that was stored" rather than "it stored something".
 *
 * Written by hand rather than pulled in: the unit ships on a free host with no
 * paid asset pipeline, and the subset it needs is a catalog, a font, and a
 * content stream of text lines.
 */

export const PAGE_WIDTH = 595;
export const PAGE_HEIGHT = 842;
export const MARGIN = 64;
export const BODY_SIZE = 11;
export const TITLE_SIZE = 20;
export const LEADING = 16;
/** About 46 body lines fit between the margins. */
export const LINES_PER_PAGE = 44;

export type PdfInput = {
  title: string;
  body: string;
  /** One footer line on every page. */
  footer?: string;
};

/**
 * WinAnsi-safe text: a byte outside it would break the stream, so anything the
 * standard-14 font cannot show becomes `?`. The owner's own words stay as they are.
 */
export function toWinAnsi(text: string): string {
  return text
    .replaceAll('\u2019', "'")
    .replaceAll('\u2018', "'")
    .replaceAll('\u201C', '"')
    .replaceAll('\u201D', '"')
    .replaceAll('\u2013', '-')
    .replaceAll('\u2014', '-')
    .replaceAll('\u20B9', 'Rs ')
    .replaceAll(/[^\x20-\x7E\n]/g, '?');
}

/** `(`, `)` and `\` are the three characters a PDF string cannot hold bare. */
function escapeText(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

/** A greedy wrap at `max` characters, on words where it can. */
export function wrapText(text: string, max = 88): string[] {
  const lines: string[] = [];
  for (const paragraph of toWinAnsi(text).split('\n')) {
    const trimmed = paragraph.trim();
    if (trimmed === '') {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of trimmed.split(/\s+/)) {
      if (current === '') {
        current = word;
        continue;
      }
      if (`${current} ${word}`.length <= max) {
        current = `${current} ${word}`;
        continue;
      }
      lines.push(current);
      current = word;
    }
    if (current !== '') lines.push(current);
  }
  return lines;
}

type Block = { kind: 'title' | 'body' | 'footer'; text: string };

/** The blocks in reading order: the title, then the body, then the footer. */
export function blocksOf(input: PdfInput): Block[] {
  return [
    { kind: 'title', text: input.title },
    ...wrapText(input.body).map((text) => ({ kind: 'body' as const, text })),
    ...(input.footer === undefined ? [] : [{ kind: 'footer' as const, text: input.footer }]),
  ];
}

/** Content stream operators for one page. */
function contentFor(blocks: readonly Block[], first: boolean): string {
  const parts: string[] = ['BT', `${MARGIN} ${PAGE_HEIGHT - MARGIN} Td`];
  let previous: Block['kind'] | null = null;

  for (const block of blocks) {
    const size = block.kind === 'title' ? (first ? TITLE_SIZE : BODY_SIZE) : BODY_SIZE;
    if (previous !== null) {
      const step = previous === 'title' ? LEADING + 10 : LEADING;
      parts.push(`0 -${step} Td`);
    }
    parts.push(`/F1 ${size} Tf`);
    parts.push(`(${escapeText(block.text)}) Tj`);
    previous = block.kind;
  }

  parts.push('ET');
  return parts.join('\n');
}

/**
 * The document, as bytes.
 *
 * Layout: catalog (1), pages (2), font (3), then page/content pairs from 4.
 * The xref table is written last from the real offsets, so a reader that trusts
 * it lands exactly where each object starts.
 */
export function renderPdf(input: PdfInput): Uint8Array {
  const blocks = blocksOf(input);

  const pages: Block[][] = [];
  for (let index = 0; index < blocks.length; index += LINES_PER_PAGE) {
    pages.push(blocks.slice(index, index + LINES_PER_PAGE));
  }
  if (pages.length === 0) pages.push([{ kind: 'title', text: input.title }]);

  const pageIds = pages.map((_, index) => 4 + index * 2);
  const objects: string[] = [];

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

  pages.forEach((pageBlocks, index) => {
    const contentId = pageIds[index]! + 1;
    objects.push(
      [
        '<< /Type /Page',
        '/Parent 2 0 R',
        `/MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}]`,
        '/Resources << /Font << /F1 3 0 R >> >>',
        `/Contents ${contentId} 0 R >>`,
      ].join(' '),
    );
    const stream = contentFor(pageBlocks, index === 0);
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  });

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const chunks: string[] = [header];
  const offsets: number[] = [];
  let position = Buffer.byteLength(header, 'latin1');

  objects.forEach((body, index) => {
    offsets.push(position);
    const chunk = `${index + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(chunk);
    position += Buffer.byteLength(chunk, 'latin1');
  });

  const xrefStart = position;
  const xrefLines = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (const offset of offsets) {
    xrefLines.push(`${offset.toString().padStart(10, '0')} 00000 n `);
  }
  const trailer = [
    xrefLines.join('\n'),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R /Producer (AI Founder) >>`,
    'startxref',
    String(xrefStart),
    '%%EOF',
    '',
  ].join('\n');
  chunks.push(trailer);

  return new Uint8Array(Buffer.from(chunks.join(''), 'latin1'));
}

/** The text of the finished document, for the guardrail that runs on it (BR1.1). */
export function pdfText(input: PdfInput): string {
  return [input.title, input.body, input.footer ?? ''].filter((part) => part !== '').join('\n\n');
}

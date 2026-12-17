/**
 * The code-built document (u4-shop, plan Step 7, pdf.ts).
 *
 * A PDF that is deterministic, valid enough to open, and made only from the
 * listing's own words — which is what lets "the file we stored" be an assertion
 * rather than a hope.
 */

import { describe, expect, it } from 'vitest';
import {
  LINES_PER_PAGE,
  blocksOf,
  pdfText,
  renderPdf,
  toWinAnsi,
  wrapText,
} from '../../src/foundation/shop/pdf';

const INPUT = {
  title: 'The Friday Invoice Kit',
  body: 'Three invoice templates plus the Friday routine, written out.',
  footer: 'Made by AI Founder',
};

function asText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

describe('the document', () => {
  it('is the same bytes for the same input', () => {
    const first = renderPdf(INPUT);
    const second = renderPdf(INPUT);
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  });

  it('is a PDF a reader can open: header, catalog, xref and EOF', () => {
    const text = asText(renderPdf(INPUT));
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain('/Type /Font');
    expect(text).toContain('startxref');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('carries the listing’s own title and body', () => {
    const text = asText(renderPdf(INPUT));
    expect(text).toContain('The Friday Invoice Kit');
    expect(text).toContain('Three invoice templates plus the Friday routine, written out.');
    expect(text).toContain('Made by AI Founder');
  });

  it('writes the escaped form of a string a PDF cannot hold bare', () => {
    const text = asText(renderPdf({ title: 'A (very) good kit', body: 'Back\\slash.' }));
    expect(text).toContain('A \\(very\\) good kit');
    expect(text).toContain('Back\\\\slash.');
  });

  it('splits a long body across pages', () => {
    const body = Array.from({ length: LINES_PER_PAGE * 3 }, (_, index) => `Line ${index + 1} of the body`).join('\n');
    const text = asText(renderPdf({ title: 'Long', body }));
    expect(text).toMatch(/\/Count [2-9]/);
    expect(text).toContain('(Line 1 of the body) Tj');
  });

  it('always has at least one page', () => {
    const text = asText(renderPdf({ title: 'Only a title', body: '' }));
    expect(text).toContain('/Count 1');
  });
});

describe('the text it draws', () => {
  it('replaces what the standard font cannot show', () => {
    expect(toWinAnsi('It’s ₹299 — “ready”')).toBe("It's Rs 299 - \"ready\"");
    expect(toWinAnsi('café')).toBe('caf?');
  });

  it('wraps on words, and keeps blank lines as blank lines', () => {
    const lines = wrapText('one two three four five six', 10);
    expect(lines).toEqual(['one two', 'three four', 'five six']);
    const spaced = wrapText('first\n\nsecond');
    expect(spaced).toEqual(['first', '', 'second']);
  });

  it('puts the title first and the footer last', () => {
    const blocks = blocksOf(INPUT);
    expect(blocks[0]?.kind).toBe('title');
    expect(blocks[blocks.length - 1]?.kind).toBe('footer');
    const text = pdfText(INPUT);
    expect(text).toContain('The Friday Invoice Kit');
    expect(text).toContain('Made by AI Founder');
  });
});

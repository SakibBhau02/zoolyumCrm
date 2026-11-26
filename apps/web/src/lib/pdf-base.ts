import { jsPDF } from "jspdf";

/**
 * Shared PDF foundation.
 *
 * Two rules every export follows:
 *  1. The page is always A4 portrait in millimetres. Nothing else.
 *  2. Latin copy is set in Helvetica; Hind Siliguri is used only for strings
 *     that actually contain Bengali glyphs. A Bengali font renders Latin
 *     characters with odd proportions at 6-8pt, which is what made every
 *     export look slightly "off".
 */

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;

export const LATIN_FONT = "helvetica";
export const BENGALI_FONT = "hind-siliguri";

/** Create the one document shape all exports use. */
export function createA4Pdf(opts: { compress?: boolean } = {}): jsPDF {
  const doc = new jsPDF({
    unit: "mm",
    format: "a4",
    orientation: "portrait",
    compress: opts.compress ?? true,
  });
  // Hard contract: an export that is not A4 is a bug, not a preference.
  const page = doc.internal.pageSize;
  const w = page.getWidth();
  const h = page.getHeight();
  if (Math.abs(w - A4_WIDTH_MM) > 0.5 || Math.abs(h - A4_HEIGHT_MM) > 0.5) {
    throw new Error(`PDF page must be A4 (${w.toFixed(1)}x${h.toFixed(1)}mm)`);
  }
  return doc;
}

/** True when the string contains at least one Bengali code point. */
export function containsBengali(text: unknown): boolean {
  const value = Array.isArray(text) ? text.join(" ") : String(text ?? "");
  return /[\u0980-\u09FF]/.test(value);
}

function fontStyle(doc: jsPDF): string {
  const current = doc.getFont() as { fontStyle?: string } | undefined;
  return current?.fontStyle || "normal";
}

/**
 * Per-document Latin family. Defaults to Helvetica (every jsPDF build ships it,
 * so an export can never fail on a missing font). A builder that embeds the
 * product typeface — invoices use Inter to match the on-screen sheet — points
 * its own document at it, and every measurement/`pdfText` call follows.
 */
export function setDocFontFamily(doc: jsPDF, family: string): void {
  (doc as { __bodyFontFamily?: string }).__bodyFontFamily = family;
}

export function docFontFamily(doc: jsPDF): string {
  return (doc as { __bodyFontFamily?: string }).__bodyFontFamily || LATIN_FONT;
}

/**
 * Point the document at the right family for this string. The style
 * (bold/italic) is preserved so a bold heading stays bold when it switches.
 */
export function usePdfFontFor(doc: jsPDF, text: unknown): void {
  const latin = docFontFamily(doc);
  const target = containsBengali(text) ? BENGALI_FONT : latin;
  const current = (doc.getFont() as { fontName?: string } | undefined)?.fontName ?? "";
  const currentName = String(current).toLowerCase();
  // Decorative faces (the italic signature on invoices) are deliberate: never
  // override them. Only the body families are swapped per string.
  const isBodyFont =
    !currentName || currentName === LATIN_FONT || currentName === BENGALI_FONT || currentName === latin.toLowerCase();
  if (!isBodyFont) return;
  if (currentName !== target) {
    doc.setFont(target, fontStyle(doc) as never);
  }
}

/** Draw text with the correct family for its glyphs. Drop-in for `doc.text`. */
export function pdfText(
  doc: jsPDF,
  text: string | string[],
  x: number,
  y: number,
  options?: unknown,
  transform?: unknown
): jsPDF {
  usePdfFontFor(doc, text);
  return (doc.text as (...args: unknown[]) => jsPDF)(
    text,
    x,
    y,
    options,
    transform
  );
}

/** Measure/wrap with the same family the text will be drawn in. */
export function pdfSplit(doc: jsPDF, text: string, width: number): string[] {
  usePdfFontFor(doc, text);
  return doc.splitTextToSize(text, width);
}

/** Measure text with the same family it will be drawn in. */
export function pdfWidth(doc: jsPDF, text: string): number {
  usePdfFontFor(doc, text);
  return doc.getTextWidth(text);
}

/**
 * Fit a single line into `room` mm without slicing a word in half.
 *
 * Footers used to call `text.slice(0, 95)`, which cut addresses mid-word
 * ("Mirpur, D"). This keeps whole words and marks the cut with an ellipsis.
 * Measured in the family the line will actually be drawn in.
 */
export function fitTextToWidth(doc: jsPDF, text: string, room: number, ellipsis = "…"): string {
  if (!text) return text;
  if (pdfWidth(doc, text) <= room) return text;
  let out = "";
  for (const word of text.split(" ")) {
    const next = out ? `${out} ${word}` : word;
    if (pdfWidth(doc, `${next}${ellipsis}`) > room) break;
    out = next;
  }
  return out ? `${out.replace(/[\s,•-]+$/, "")}${ellipsis}` : text;
}

/**
 * The A4 contract, asserted at runtime. Every builder creates its document
 * through `createA4Pdf`, so this is a cheap guard against a future edit
 * silently switching to Letter or a custom size.
 */
export function isA4(doc: jsPDF): boolean {
  const page = doc.internal.pageSize;
  const w = page.getWidth();
  const h = page.getHeight();
  return Math.abs(w - A4_WIDTH_MM) < 0.5 && Math.abs(h - A4_HEIGHT_MM) < 0.5;
}

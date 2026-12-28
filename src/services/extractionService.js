/**
 * Client-side Invoice Extraction Service (100% browser-local, zero backend uploads).
 * Strategy (grounded in Literature Survey Slide 4 & Competitive Analysis):
 *  1. Born-digital PDF text extraction first via pdfjs-dist (instant, ~99% accurate).
 *  2. Image / Scanned PDF OCR fallback via Tesseract.js (Smith 2007).
 *  3. Heuristic + regex key-information parser with OCR post-correction & confidence scores.
 */
import { createRowId } from '../models/invoiceModels.js';
import { suggestSerialCorrection } from './validationService.js';

/**
 * Parses raw text extracted from PDF text layer or Tesseract OCR into structured OneEntry fields.
 */
export function parseInvoiceText(rawText, { fileName = '', mode = 'ocr', wordConfidence = 80 } = {}) {
  const text = String(rawText || '');
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Invoice Number
  const invMatch =
    text.match(/(?:invoice\s*(?:no|number|#)|inv\s*(?:no|#)|bill\s*no)[:\s.#-]*([A-Z0-9][A-Z0-9/-]{2,20})/i) ||
    text.match(/\b(INV[-/]\d{3,10})\b/i);
  const number = invMatch ? invMatch[1].trim() : '';

  // Date normalization -> YYYY-MM-DD (valid calendar range check)
  let date = new Date().toISOString().slice(0, 10);
  const validIso = (y, m, d) => {
    const yy = Number(y);
    const mm = Number(m);
    const dd = Number(d);
    if (yy < 2000 || yy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
    const probe = new Date(Date.UTC(yy, mm - 1, dd));
    if (probe.getUTCFullYear() !== yy || probe.getUTCMonth() + 1 !== mm || probe.getUTCDate() !== dd) return null;
    return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  };
  const isoMatch = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  const dmyMatch = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
  if (isoMatch && validIso(isoMatch[1], isoMatch[2], isoMatch[3])) {
    date = validIso(isoMatch[1], isoMatch[2], isoMatch[3]);
  } else if (dmyMatch && validIso(dmyMatch[3], dmyMatch[2], dmyMatch[1])) {
    date = validIso(dmyMatch[3], dmyMatch[2], dmyMatch[1]);
  }

  // Supplier (first non-header line or explicit label)
  const supplierLabelMatch = text.match(/(?:supplier|vendor|from|sold by|billed by)[:\s]+([^\n]{3,60})/i);
  let supplier = supplierLabelMatch ? supplierLabelMatch[1].trim() : '';
  if (!supplier && lines.length > 0) {
    const candidate = lines.find(
      (l) => l.length > 3 && !/^(tax invoice|invoice|receipt|date|gstin|bill to|page)/i.test(l)
    );
    supplier = candidate ? candidate.slice(0, 60) : 'Detected Supplier';
  }

  // GSTIN
  const gstinMatch = text.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/);
  const supplierGstin = gstinMatch ? gstinMatch[1] : '';

  // Serial numbers anywhere in text
  const serialCandidates = [];
  const snLineRegex = /(?:s\/?n|serial(?:\s*(?:no|num|number|id))?)[:\s#-]*([A-Z0-9,\s/-]{4,120})/gi;
  let snMatch;
  while ((snMatch = snLineRegex.exec(text)) !== null) {
    const tokens = snMatch[1]
      .split(/[,;\s]+/)
      .map((t) => suggestSerialCorrection(t))
      .filter((t) => t.length >= 5 && /[0-9]/.test(t));
    serialCandidates.push(...tokens);
  }
  const uniqueSerials = Array.from(new Set(serialCandidates));

  // Total & Tax Rate
  const totalMatch = text.match(/(?:grand\s*total|total\s*amount|net\s*total|amount\s*payable|^total)[:\s₹$€£]*([0-9,]+(?:\.\d{1,2})?)/im);
  const statedTotal = totalMatch ? Number(totalMatch[1].replace(/,/g, '')) : null;
  const taxMatch = text.match(/(?:gst|vat|tax)\s*(?:@|\()?(\d{1,2})\s*%/i);
  const taxRate = taxMatch ? Number(taxMatch[1]) : 18;

  // Attempt line-item extraction from structured lines
  const rows = [];
  const itemRegex = /^(.{3,48}?)\s+(\d{1,3})\s+(?:[₹$€£]?\s*)?([0-9,]+(?:\.\d{1,2})?)(?:\s+(?:[₹$€£]?\s*)?[0-9,]+(?:\.\d{1,2})?)?$/;

  for (const line of lines) {
    if (/(subtotal|grand total|gst|cgst|sgst|igst|tax|invoice|date|gstin|phone|email|page)/i.test(line)) {
      continue;
    }
    const m = line.match(itemRegex);
    if (m) {
      const name = m[1].trim();
      const qty = Number(m[2]);
      const price = Number(m[3].replace(/,/g, ''));
      if (qty > 0 && qty < 500 && price >= 50) {
        rows.push({
          id: createRowId(),
          name,
          model: '',
          hsn: '',
          quantity: qty,
          price,
          serials: [],
          confidence: {
            name: Math.min(96, Math.round(wordConfidence)),
            model: 70,
            quantity: Math.min(95, Math.round(wordConfidence)),
            price: Math.min(94, Math.round(wordConfidence)),
            serials: uniqueSerials.length > 0 ? Math.max(55, Math.round(wordConfidence - 8)) : 60,
          },
        });
      }
    }
  }

  // Assign extracted serials sequentially if line items were found
  if (rows.length > 0 && uniqueSerials.length > 0) {
    let cursor = 0;
    for (const row of rows) {
      row.serials = uniqueSerials.slice(cursor, cursor + row.quantity);
      cursor += row.quantity;
    }
  }

  // Always guarantee at least one editable row so the user can review/fill in Verify step
  if (rows.length === 0) {
    rows.push({
      id: createRowId(),
      name: lines.find((l) => l.length > 4 && !/invoice|date|gst/i.test(l))?.slice(0, 48) || 'Extracted Item (Review Required)',
      model: '',
      hsn: '',
      quantity: uniqueSerials.length || 1,
      price: statedTotal ? Number((statedTotal / (1 + taxRate / 100)).toFixed(2)) : 0,
      serials: uniqueSerials,
      confidence: {
        name: 62,
        model: 50,
        quantity: 65,
        price: statedTotal ? 72 : 50,
        serials: uniqueSerials.length > 0 ? 68 : 50,
      },
    });
  }

  return {
    number: number || `DRAFT-${Math.floor(1000 + Math.random() * 9000)}`,
    date,
    supplier,
    supplierGstin,
    currency: /\$|USD/i.test(text) ? 'USD' : 'INR',
    taxRate,
    statedTotal,
    rows,
    fileName,
    extractionMode: mode,
    overallConfidence: Math.round(wordConfidence),
    rawText: text,
  };
}

/**
 * Loads pdfjs-dist lazily so the initial bundle stays lightweight.
 */
async function loadPdfJs() {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
  ).toString();
  return pdfjs;
}

/**
 * Renders the first page of a PDF file to a data URL preview AND extracts its embedded text.
 */
export async function processPdfFile(file) {
  const pdfjs = await loadPdfJs();
  const buffer = await file.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: buffer }).promise;
  const page = await doc.getPage(1);

  // Extract embedded text layer across up to 3 pages
  let text = '';
  const maxPages = Math.min(doc.numPages, 3);
  for (let p = 1; p <= maxPages; p++) {
    const pg = await doc.getPage(p);
    const content = await pg.getTextContent();
    let lastY = null;
    const pageLines = [];
    let currentLine = '';
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = Math.round(item.transform[5]);
      if (lastY !== null && Math.abs(y - lastY) > 4) {
        pageLines.push(currentLine.trim());
        currentLine = item.str;
      } else {
        currentLine += (currentLine ? ' ' : '') + item.str;
      }
      lastY = y;
    }
    if (currentLine.trim()) pageLines.push(currentLine.trim());
    text += pageLines.join('\n') + '\n';
  }

  // Render preview canvas for page 1
  const viewport = page.getViewport({ scale: 1.5 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  const previewUrl = canvas.toDataURL('image/png');

  return { previewUrl, text: text.trim(), numPages: doc.numPages };
}

/**
 * Runs Tesseract.js OCR strictly in the browser (zero uploads).
 */
export async function runBrowserOcr(imageSource, onProgress = () => {}) {
  const Tesseract = await import('tesseract.js');
  onProgress({ status: 'Initializing Tesseract OCR engine…', progress: 0.1 });
  const result = await Tesseract.recognize(imageSource, 'eng', {
    logger: (m) => {
      if (typeof m.progress === 'number') {
        const label =
          m.status === 'recognizing text'
            ? 'Recognizing invoice text…'
            : m.status === 'loading language traineddata'
              ? 'Loading English OCR model…'
              : m.status;
        onProgress({ status: label, progress: Math.max(0.05, Math.min(1, m.progress)) });
      }
    },
  });
  return {
    text: result.data.text || '',
    confidence: result.data.confidence || 0,
  };
}

/**
 * Validation & Verification engine for OneEntry.
 * Checks:
 *  - Required invoice header fields & GSTIN format
 *  - Duplicate serial numbers within current invoice AND across local history
 *  - Quantity vs. serial count mismatches
 *  - Ambiguous OCR character confusions (O/0, I/1/l, S/5, B/8)
 *  - Arithmetic reconciliation (subtotal + GST vs stated invoice total)
 */

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function normalizeSerial(serial) {
  return String(serial ?? '').trim().toUpperCase();
}

export function detectAmbiguousSerialChars(serial) {
  const s = String(serial ?? '').trim();
  const warnings = [];
  if (/[0][O]|[O][0]/i.test(s)) warnings.push('O/0');
  if (/[1][Il]|[Il][1]/i.test(s)) warnings.push('I/1');
  if (/[5][S]|[S][5]/i.test(s)) warnings.push('S/5');
  if (/[8][B]|[B][8]/i.test(s)) warnings.push('B/8');
  return warnings;
}

/**
 * Common domain OCR post-correction helper (mirrors ml/ocr_post_correct.py).
 */
export function suggestSerialCorrection(serial) {
  const trimmed = String(serial ?? '').trim().toUpperCase();
  if (!trimmed) return trimmed;
  // In suffix digit runs after a dash/prefix, replace common letter lookalikes with digits
  const parts = trimmed.split('-');
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    if (/\d/.test(last)) {
      const fixedLast = last
        .replace(/O/g, '0')
        .replace(/[IL]/g, '1')
        .replace(/S/g, '5')
        .replace(/B/g, '8');
      return [...parts.slice(0, -1), fixedLast].join('-');
    }
  }
  return trimmed;
}

export function validateInvoice(invoice, historyInvoices = []) {
  const errors = [];
  const warnings = [];
  const rowIssues = {};
  const serialSeenInInvoice = new Map();

  // Build cross-invoice historical serial lookup
  const historicalSerials = new Map();
  for (const h of historyInvoices || []) {
    if (h.number && h.number === invoice.number && h.id === invoice.id) continue;
    for (const r of h.rows || []) {
      for (const sn of r.serials || []) {
        const key = normalizeSerial(sn);
        if (key) {
          historicalSerials.set(key, {
            invoiceNumber: h.number || 'Unknown',
            date: h.date || '',
          });
        }
      }
    }
  }

  // Header validation
  if (!invoice.number || !invoice.number.trim()) {
    errors.push({ field: 'number', message: 'Invoice number is required.' });
  }
  if (!invoice.date || !/^\d{4}-\d{2}-\d{2}$/.test(invoice.date)) {
    warnings.push({ field: 'date', message: 'Invoice date should use YYYY-MM-DD format.' });
  }
  if (!invoice.supplier || !invoice.supplier.trim()) {
    errors.push({ field: 'supplier', message: 'Supplier name is required.' });
  }
  if (invoice.supplierGstin && !GSTIN_REGEX.test(invoice.supplierGstin.toUpperCase())) {
    warnings.push({
      field: 'supplierGstin',
      message: `GSTIN "${invoice.supplierGstin}" does not match the 15-character standard format.`,
    });
  }

  if (!invoice.rows || invoice.rows.length === 0) {
    errors.push({ field: 'rows', message: 'Add at least one product row before confirming.' });
  }

  // Row & serial validation
  for (const row of invoice.rows || []) {
    const issues = { errors: [], warnings: [], duplicateSerials: [], historyDuplicates: [], ambiguousSerials: {} };
    rowIssues[row.id] = issues;

    if (!row.name || !row.name.trim()) {
      issues.errors.push('Product name is required.');
      errors.push({ field: `row-${row.id}-name`, message: 'A product row is missing its name.' });
    }
    if (!Number.isFinite(Number(row.quantity)) || Number(row.quantity) <= 0) {
      issues.errors.push('Quantity must be greater than 0.');
      errors.push({ field: `row-${row.id}-qty`, message: `Invalid quantity on "${row.name || 'row'}".` });
    }
    if (!Number.isFinite(Number(row.price)) || Number(row.price) < 0) {
      issues.errors.push('Unit price cannot be negative.');
      errors.push({ field: `row-${row.id}-price`, message: `Invalid price on "${row.name || 'row'}".` });
    }

    const cleanSerials = (row.serials || []).map((s) => String(s).trim()).filter(Boolean);
    if (cleanSerials.length > 0 && cleanSerials.length !== Number(row.quantity)) {
      issues.warnings.push(
        `Serial count (${cleanSerials.length}) does not match quantity (${row.quantity}).`
      );
      warnings.push({
        field: `row-${row.id}-serials`,
        message: `"${row.name || 'Item'}": ${cleanSerials.length} serial(s) for Qty ${row.quantity}.`,
      });
    }

    for (const sn of cleanSerials) {
      const norm = normalizeSerial(sn);
      if (serialSeenInInvoice.has(norm)) {
        issues.duplicateSerials.push(norm);
        const msg = `Duplicate serial number "${sn}" found in this invoice.`;
        issues.errors.push(msg);
        errors.push({ field: `row-${row.id}-serials`, message: msg });
      } else {
        serialSeenInInvoice.set(norm, row.id);
      }

      if (historicalSerials.has(norm)) {
        const hit = historicalSerials.get(norm);
        issues.historyDuplicates.push({ serial: norm, ...hit });
        const msg = `Serial "${sn}" was previously recorded in invoice ${hit.invoiceNumber}${hit.date ? ` (${hit.date})` : ''}.`;
        issues.warnings.push(msg);
        warnings.push({ field: `row-${row.id}-serials`, message: msg });
      }

      const ambig = detectAmbiguousSerialChars(sn);
      if (ambig.length > 0) {
        issues.ambiguousSerials[norm] = ambig;
        issues.warnings.push(`Check lookalike characters (${ambig.join(', ')}) in "${sn}".`);
      }
    }

    if ((row.confidence?.serials ?? 100) < 75) {
      issues.warnings.push('Low OCR confidence on serial numbers — double-check against source invoice.');
    }
  }

  // Arithmetic reconciliation
  const subtotal = (invoice.rows || []).reduce(
    (sum, r) => sum + (Number(r.quantity) || 0) * (Number(r.price) || 0),
    0
  );
  const taxAmount = (subtotal * (Number(invoice.taxRate) || 0)) / 100;
  const computedTotal = Number((subtotal + taxAmount).toFixed(2));
  const totalDiff =
    invoice.statedTotal !== null && invoice.statedTotal !== undefined && invoice.statedTotal !== ''
      ? Number((computedTotal - Number(invoice.statedTotal)).toFixed(2))
      : null;

  if (totalDiff !== null && Math.abs(totalDiff) > 1) {
    warnings.push({
      field: 'total',
      message: `Computed total (${computedTotal.toLocaleString('en-IN')}) differs from stated invoice total (${Number(invoice.statedTotal).toLocaleString('en-IN')}) by ${totalDiff > 0 ? '+' : ''}${totalDiff}.`,
    });
  }

  const uniqueSerialCount = serialSeenInInvoice.size;

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    rowIssues,
    summary: {
      subtotal: Number(subtotal.toFixed(2)),
      taxAmount: Number(taxAmount.toFixed(2)),
      computedTotal,
      totalDiff,
      rowCount: (invoice.rows || []).length,
      totalUnits: (invoice.rows || []).reduce((sum, r) => sum + (Number(r.quantity) || 0), 0),
      uniqueSerialCount,
      duplicateCount: errors.filter((e) => e.message.toLowerCase().includes('duplicate serial')).length,
    },
  };
}

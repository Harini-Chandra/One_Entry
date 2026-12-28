import { useMemo, useState } from 'react';
import { Invoice, ProductRow, createRowId } from '../models/invoiceModels.js';
import {
  normalizeSerial,
  suggestSerialCorrection,
  validateInvoice,
} from '../services/validationService.js';
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconArrowRight,
  IconBarcode,
  IconCheckCircle,
  IconPlus,
  IconSparkles,
  IconTrash,
  IconZoomIn,
} from './Icons.jsx';

function ConfidencePill({ score }) {
  if (typeof score !== 'number') return null;
  const cls =
    score >= 88
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : score >= 75
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-red-50 text-red-700 border-red-200';
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${cls}`}>
      {score}%
    </span>
  );
}

export function VerifyView({ invoice, previewUrl, history, onChangeInvoice, onConfirm, onBack }) {
  const [scanInput, setScanInput] = useState('');
  const [scanFeedback, setScanFeedback] = useState(null); // { tone, text }
  const [showPreview, setShowPreview] = useState(true);
  const [zoom, setZoom] = useState(1);
  // Preserves trailing commas/newlines while the user is actively typing serial numbers
  const [serialDrafts, setSerialDrafts] = useState({});

  const validation = useMemo(() => validateInvoice(invoice, history), [invoice, history]);

  const updateHeader = (field, value) => {
    const next = new Invoice({
      ...invoice.toJSON(),
      [field]: value,
      verified: false,
    });
    onChangeInvoice(next);
  };

  const updateRow = (rowId, patch) => {
    const nextRows = invoice.rows.map((r) => {
      if (r.id !== rowId) return r;
      const base = r instanceof ProductRow ? r.toJSON() : { ...r };
      return new ProductRow({ ...base, ...patch });
    });
    onChangeInvoice(new Invoice({ ...invoice.toJSON(), rows: nextRows, verified: false }));
  };

  const addRow = () => {
    const newRow = new ProductRow({
      id: createRowId(),
      name: '',
      model: '',
      hsn: '',
      quantity: 1,
      price: 0,
      serials: [],
      confidence: { name: 100, model: 100, quantity: 100, price: 100, serials: 100 },
    });
    onChangeInvoice(new Invoice({ ...invoice.toJSON(), rows: [...invoice.rows, newRow], verified: false }));
  };

  const removeRow = (rowId) => {
    setSerialDrafts((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    const nextRows = invoice.rows.filter((r) => r.id !== rowId);
    onChangeInvoice(new Invoice({ ...invoice.toJSON(), rows: nextRows, verified: false }));
  };

  const handleAutoFixSerials = (row) => {
    const fixed = row.serials.map((s) => suggestSerialCorrection(s));
    setSerialDrafts((prev) => {
      const next = { ...prev };
      delete next[row.id];
      return next;
    });
    updateRow(row.id, { serials: fixed });
  };

  const handleBarcodeScanSubmit = (e) => {
    e.preventDefault();
    const scanned = normalizeSerial(scanInput);
    if (!scanned) return;

    let matchedRow = null;
    for (const r of invoice.rows) {
      if (r.serials.some((sn) => normalizeSerial(sn) === scanned)) {
        matchedRow = r;
        break;
      }
    }

    if (matchedRow) {
      const existing = matchedRow.scannedSerials || [];
      if (existing.includes(scanned)) {
        setScanFeedback({ tone: 'amber', text: `Already verified "${scanned}" on ${matchedRow.name}.` });
      } else {
        updateRow(matchedRow.id, { scannedSerials: [...existing, scanned] });
        setScanFeedback({ tone: 'emerald', text: `Exact match! "${scanned}" verified for ${matchedRow.name}.` });
      }
    } else {
      setScanFeedback({
        tone: 'red',
        text: `No match found for "${scanned}" in this invoice — check box or add it to the right product row.`,
      });
    }
    setScanInput('');
  };

  const handleToggleVerified = (checked) => {
    if (checked && !validation.isValid) return;
    onChangeInvoice(new Invoice({ ...invoice.toJSON(), verified: checked }));
  };

  const totalScannedCount = invoice.rows.reduce((sum, r) => sum + (r.scannedSerials?.length || 0), 0);

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 oe-animate-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Verify information
            </h1>
            {invoice.extractionMode === 'sample' && (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                Sample data
              </span>
            )}
            {invoice.extractionMode === 'pdf-text' && (
              <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                PDF Text Layer
              </span>
            )}
            {invoice.extractionMode === 'ocr' && (
              <span className="rounded-full border border-blue-300 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                Tesseract.js OCR
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Review every field, resolve duplicate serial numbers or mismatches, and confirm before exporting.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowPreview((v) => !v)}
          className="hidden min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 lg:inline-flex"
        >
          {showPreview ? 'Hide invoice preview' : 'Show invoice preview'}
        </button>
      </div>

      {/* Validation summary */}
      {!validation.isValid && (
        <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <div className="flex items-start gap-2.5">
            <IconAlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
            <div>
              <p className="font-bold">
                {validation.errors.length} blocking issue{validation.errors.length > 1 ? 's' : ''} must be fixed before confirmation:
              </p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs">
                {validation.errors.slice(0, 5).map((err, i) => (
                  <li key={i}>{err.message}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {validation.isValid && validation.warnings.length > 0 && (
        <div role="status" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="flex items-start gap-2.5">
            <IconAlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">
                {validation.warnings.length} review warning{validation.warnings.length > 1 ? 's' : ''} detected:
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                {validation.warnings.slice(0, 4).map((w, i) => (
                  <li key={i}>{w.message}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      <div className={`grid gap-6 ${showPreview && previewUrl ? 'lg:grid-cols-12' : ''}`}>
        {/* Split-screen source preview */}
        {showPreview && previewUrl && (
          <aside className="lg:col-span-3">
            <div className="sticky top-28 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <h2 className="truncate text-xs font-bold uppercase tracking-wide text-slate-500">
                  Source Invoice
                </h2>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Zoom out preview"
                    onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50"
                  >
                    −
                  </button>
                  <span className="w-10 text-center font-mono text-[11px] text-slate-600 tabular-nums">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    aria-label="Zoom in preview"
                    onClick={() => setZoom((z) => Math.min(2, Number((z + 0.25).toFixed(2))))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"
                  >
                    <IconZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-3 max-h-[65vh] overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                <img
                  src={previewUrl}
                  alt="Uploaded invoice preview for verification"
                  style={{ width: `${zoom * 100}%`, maxWidth: 'none' }}
                  className="mx-auto rounded bg-white shadow-2xs transition-[width] duration-150"
                />
              </div>
            </div>
          </aside>
        )}

        {/* Right: Editable Invoice Form + Product Table + Gate */}
        <div className={`space-y-5 ${showPreview && previewUrl ? 'lg:col-span-8' : ''}`}>
          {/* Invoice Metadata Card */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900">Invoice Details</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label htmlFor="inv-number" className="block text-xs font-semibold text-slate-700">
                  Invoice Number <span className="text-red-600" aria-hidden="true">*</span>
                </label>
                <input
                  id="inv-number"
                  type="text"
                  required
                  value={invoice.number}
                  onChange={(e) => updateHeader('number', e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="inv-date" className="block text-xs font-semibold text-slate-700">
                  Invoice Date
                </label>
                <input
                  id="inv-date"
                  type="date"
                  value={invoice.date}
                  onChange={(e) => updateHeader('date', e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="inv-supplier" className="block text-xs font-semibold text-slate-700">
                  Supplier Name <span className="text-red-600" aria-hidden="true">*</span>
                </label>
                <input
                  id="inv-supplier"
                  type="text"
                  required
                  value={invoice.supplier}
                  onChange={(e) => updateHeader('supplier', e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="inv-gstin" className="block text-xs font-semibold text-slate-700">
                  Supplier GSTIN (optional)
                </label>
                <input
                  id="inv-gstin"
                  type="text"
                  placeholder="29AABCA1234F1Z5"
                  value={invoice.supplierGstin}
                  onChange={(e) => updateHeader('supplierGstin', e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm uppercase text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="inv-tax-rate" className="block text-xs font-semibold text-slate-700">
                  Tax / GST (%)
                </label>
                <input
                  id="inv-tax-rate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={invoice.taxRate}
                  onChange={(e) => updateHeader('taxRate', e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="inv-stated-total" className="block text-xs font-semibold text-slate-700">
                  Stated Invoice Total
                </label>
                <input
                  id="inv-stated-total"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Optional check"
                  value={invoice.statedTotal ?? ''}
                  onChange={(e) => updateHeader('statedTotal', e.target.value === '' ? null : Number(e.target.value))}
                  className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
                />
              </div>
            </div>
          </section>

          {/* Barcode / HID Scanner Cross-Check Bar (Slide 20 Differentiator) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <form onSubmit={handleBarcodeScanSubmit} className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <IconBarcode className="h-4 w-4 text-brand-600" />
                <label htmlFor="barcode-scanner-input">Barcode / Serial Cross-Check</label>
              </div>
              <input
                id="barcode-scanner-input"
                type="text"
                placeholder="Scan barcode or enter S/N…"
                autoComplete="off"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                className="min-h-10 flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-sm text-slate-900"
              />
              <button
                type="submit"
                className="min-h-10 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Verify S/N
              </button>
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                {totalScannedCount}/{validation.summary.uniqueSerialCount} scanned
              </span>
            </form>
            {scanFeedback && (
              <p
                role="status"
                className={`mt-2 text-xs font-medium ${
                  scanFeedback.tone === 'emerald'
                    ? 'text-emerald-700'
                    : scanFeedback.tone === 'amber'
                      ? 'text-amber-700'
                      : 'text-red-700'
                }`}
              >
                {scanFeedback.text}
              </p>
            )}
          </section>

          {/* Editable Responsive Product Table */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
              <div>
                <h2 id="product-rows-heading" className="text-sm font-bold text-slate-900">
                  Product Rows ({invoice.rows.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Separate multiple serial numbers with commas or new lines.
                </p>
              </div>
              <button
                type="button"
                id="btn-add-row"
                onClick={addRow}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100"
              >
                <IconPlus className="h-3.5 w-3.5" />
                Add row
              </button>
            </div>

            <div tabIndex={0} role="region" aria-labelledby="product-rows-heading" className="oe-table-wrapper">
              <table className="oe-table oe-table-responsive text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="min-w-[205px] px-2 py-2.5">Product &amp; Model</th>
                    <th className="w-20 px-2 py-2.5">HSN</th>
                    <th className="w-18 px-2 py-2.5">Qty</th>
                    <th className="w-24 px-2 py-2.5">Unit Price</th>
                    <th className="min-w-[195px] px-2 py-2.5">Serial Numbers</th>
                    <th className="w-24 px-2 py-2.5 text-right">Line Total</th>
                    <th className="w-10 px-2 py-2.5"><span className="visually-hidden">Remove</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {invoice.rows.map((row) => {
                    const issues = validation.rowIssues[row.id] || {
                      errors: [],
                      warnings: [],
                      duplicateSerials: [],
                      ambiguousSerials: {},
                    };
                    const hasAmbiguous = Object.keys(issues.ambiguousSerials || {}).length > 0;
                    const hasError = issues.errors.length > 0;
                    const hasWarn = issues.warnings.length > 0;
                    const lineTotal = Number(((Number(row.quantity) || 0) * (Number(row.price) || 0)).toFixed(2));

                    return (
                      <tr
                        key={row.id}
                        className={`align-top ${hasError ? 'bg-red-50/40' : hasWarn ? 'bg-amber-50/30' : ''}`}
                      >
                        <td data-label="Product & Model" className="px-2 py-3">
                          <input
                            type="text"
                            aria-label="Product name"
                            value={row.name}
                            onChange={(e) => updateRow(row.id, { name: e.target.value })}
                            placeholder="Product name"
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-900"
                          />
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <input
                              type="text"
                              aria-label="Model or SKU"
                              value={row.model}
                              onChange={(e) => updateRow(row.id, { model: e.target.value })}
                              placeholder="Model / SKU"
                              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-700"
                            />
                            <ConfidencePill score={row.confidence?.name} />
                          </div>
                        </td>

                        <td data-label="HSN" className="px-2 py-3">
                          <input
                            type="text"
                            aria-label="HSN code"
                            value={row.hsn}
                            onChange={(e) => updateRow(row.id, { hsn: e.target.value })}
                            placeholder="8471"
                            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900"
                          />
                        </td>

                        <td data-label="Qty" className="px-2 py-3">
                          <input
                            type="number"
                            min="1"
                            aria-label="Quantity"
                            value={row.quantity}
                            onChange={(e) => updateRow(row.id, { quantity: Number(e.target.value) })}
                            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-sm text-slate-900 tabular-nums"
                          />
                        </td>

                        <td data-label="Unit Price" className="px-2 py-3">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            aria-label="Unit price"
                            value={row.price}
                            onChange={(e) => updateRow(row.id, { price: Number(e.target.value) })}
                            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-sm text-slate-900 tabular-nums"
                          />
                        </td>

                        <td data-label="Serial Numbers" className="px-2 py-3">
                          <textarea
                            rows={2}
                            aria-label="Serial numbers"
                            value={serialDrafts[row.id] ?? row.serials.join(', ')}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setSerialDrafts((prev) => ({ ...prev, [row.id]: raw }));
                              updateRow(row.id, {
                                serials: raw
                                  .split(/[\n,;]+/)
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              });
                            }}
                            onBlur={() => {
                              setSerialDrafts((prev) => {
                                const next = { ...prev };
                                delete next[row.id];
                                return next;
                              });
                            }}
                            placeholder="SN001, SN002"
                            spellCheck="false"
                            className={`w-full rounded-md border bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 ${
                              issues.duplicateSerials.length > 0
                                ? 'border-red-500 ring-1 ring-red-400'
                                : hasAmbiguous
                                  ? 'border-amber-400'
                                  : 'border-slate-300'
                            }`}
                          />
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <ConfidencePill score={row.confidence?.serials} />
                            <span className="text-[10px] font-medium text-slate-500 tabular-nums">
                              {row.serials.length}/{row.quantity} serials
                            </span>
                            {(row.scannedSerials?.length || 0) > 0 && (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                {row.scannedSerials.length} scanned ✓
                              </span>
                            )}
                            {hasAmbiguous && (
                              <button
                                type="button"
                                onClick={() => handleAutoFixSerials(row)}
                                className="inline-flex min-h-7 items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-200"
                                title="Replace common OCR lookalike letters in numeric suffix (O→0, I→1, S→5, B→8)"
                              >
                                <IconSparkles className="h-3 w-3" />
                                Auto-fix OCR
                              </button>
                            )}
                          </div>
                          {(issues.errors.length > 0 || issues.warnings.length > 0) && (
                            <ul className="mt-1.5 space-y-0.5 text-[11px]">
                              {issues.errors.map((m, idx) => (
                                <li key={`e-${idx}`} className="font-semibold text-red-700">
                                  • {m}
                                </li>
                              ))}
                              {issues.warnings.map((m, idx) => (
                                <li key={`w-${idx}`} className="text-amber-800">
                                  • {m}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>

                        <td data-label="Line Total" className="px-2 py-3 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {lineTotal.toLocaleString('en-IN')}
                        </td>

                        <td className="px-2 py-3 text-right">
                          <button
                            type="button"
                            aria-label={`Remove ${row.name || 'row'}`}
                            onClick={() => removeRow(row.id)}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <IconTrash className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Totals reconciliation bar */}
            <div className="mt-5 flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
                <span>
                  Units: <strong className="text-slate-900 tabular-nums">{validation.summary.totalUnits}</strong>
                </span>
                <span>
                  Unique Serials: <strong className="text-slate-900 tabular-nums">{validation.summary.uniqueSerialCount}</strong>
                </span>
                <span>
                  Duplicates:{' '}
                  <strong className={`tabular-nums ${validation.summary.duplicateCount > 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                    {validation.summary.duplicateCount}
                  </strong>
                </span>
              </div>

              <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1 font-mono text-xs tabular-nums">
                <div>
                  <dt className="inline text-slate-500">Subtotal: </dt>
                  <dd className="inline font-semibold text-slate-900">
                    {validation.summary.subtotal.toLocaleString('en-IN')}
                  </dd>
                </div>
                <div>
                  <dt className="inline text-slate-500">Tax ({invoice.taxRate}%): </dt>
                  <dd className="inline font-semibold text-slate-900">
                    {validation.summary.taxAmount.toLocaleString('en-IN')}
                  </dd>
                </div>
                <div className="text-sm">
                  <dt className="inline font-sans font-bold text-slate-900">Total: </dt>
                  <dd className="inline font-bold text-brand-700">
                    {validation.summary.computedTotal.toLocaleString('en-IN')}
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          {/* Mandatory Verification Gate (Slide 3 / Slide 17) */}
          <section className="rounded-2xl border-2 border-brand-200 bg-brand-50/60 p-5">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                id="verify-confirm-checkbox"
                type="checkbox"
                checked={invoice.verified}
                disabled={!validation.isValid}
                onChange={(e) => handleToggleVerified(e.target.checked)}
                className="mt-0.5 h-5 w-5 rounded border-slate-400"
              />
              <span className="text-sm leading-snug text-slate-900">
                <strong className="font-bold">I have checked these details</strong> — product names, quantities,
                unit prices, and serial numbers match the source invoice.
                {!validation.isValid && (
                  <span className="mt-1 block text-xs font-semibold text-red-700">
                    Export is locked until all blocking errors above are resolved.
                  </span>
                )}
              </span>
            </label>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <IconArrowLeft className="h-4 w-4" />
                Back
              </button>

              <button
                type="button"
                id="btn-verify-confirm"
                disabled={!invoice.verified || !validation.isValid}
                onClick={onConfirm}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-600 px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <IconCheckCircle className="h-4 w-4" />
                Confirm &amp; Map Fields
                <IconArrowRight className="h-4 w-4" />
              </button>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

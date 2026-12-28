import { useMemo, useState } from 'react';
import { CsvExporter } from '../models/invoiceModels.js';
import {
  IconArrowLeft,
  IconCheckCircle,
  IconCopy,
  IconDownload,
  IconFileText,
  IconShieldCheck,
} from './Icons.jsx';

export function ExportView({
  invoice,
  fieldMapping,
  excelSafe,
  onDownloadComplete,
  onStartNew,
  onBack,
}) {
  const [includeBom, setIncludeBom] = useState(true);
  const [viewMode, setViewMode] = useState('table'); // 'table' | 'raw'
  const [feedback, setFeedback] = useState('');

  const built = useMemo(
    () => CsvExporter.buildRows(invoice, fieldMapping, { excelSafe }),
    [invoice, fieldMapping, excelSafe]
  );

  const exportFilename = `OneEntry_${invoice.number || 'invoice'}_${fieldMapping.destination}.csv`;

  const handleDownloadCsv = () => {
    const res = CsvExporter.download(exportFilename, built.csv, { includeBom });
    onDownloadComplete(res.filename);
    setFeedback(`Downloaded ${res.filename} (${res.bytes.toLocaleString()} bytes).`);
  };

  const handleCopyCsv = async () => {
    try {
      await navigator.clipboard.writeText(built.csv);
      setFeedback('CSV content copied to clipboard.');
    } catch {
      setFeedback('Clipboard access unavailable — use Download CSV instead.');
    }
  };

  const handleDownloadAuditJson = () => {
    const audit = {
      platform: 'OneEntry',
      schemaVersion: '1.0',
      exportedAt: new Date().toISOString(),
      destination: fieldMapping.destinationName,
      mapping: fieldMapping.toObject(),
      invoice: invoice.toJSON(),
      privacyNote: 'Generated locally in the user browser; no data was sent to external software.',
    };
    const blob = new Blob([JSON.stringify(audit, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `OneEntry_Audit_${invoice.number || 'invoice'}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFeedback('Verification audit snapshot (JSON) downloaded.');
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 oe-animate-in">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
            <IconCheckCircle className="h-8 w-8" />
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Export ready
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            CSV file prepared for import into compatible software ({fieldMapping.destinationName}).
          </p>
        </div>

        {/* 3 honest confirmation cards matching Slide 19 mockup */}
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-center">
            <p className="text-xs font-bold text-emerald-900">CSV file prepared for import</p>
            <p className="mt-1 font-mono text-[11px] text-emerald-700 tabular-nums">
              {built.headers.length} columns · {built.rows.length} rows
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
            <p className="text-xs font-bold text-slate-900">All verified product rows included</p>
            <p className="mt-1 text-[11px] text-slate-600">
              Invoice <span className="font-mono font-semibold">{invoice.number}</span> verified ✓
            </p>
          </div>
          <div className="rounded-xl border border-brand-200 bg-brand-50/70 p-4 text-center">
            <p className="inline-flex items-center justify-center gap-1 text-xs font-bold text-brand-900">
              <IconShieldCheck className="h-3.5 w-3.5" />
              No data is sent to external software
            </p>
            <p className="mt-1 text-[11px] text-brand-700">Exported directly via browser Blob API</p>
          </div>
        </div>

        {/* Primary download actions */}
        <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <button
            type="button"
            id="btn-download-csv"
            onClick={handleDownloadCsv}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-7 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 sm:w-auto"
          >
            <IconDownload className="h-4 w-4" />
            Download CSV
          </button>

          <button
            type="button"
            onClick={handleCopyCsv}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 sm:w-auto"
          >
            <IconCopy className="h-4 w-4" />
            Copy CSV
          </button>

          <button
            type="button"
            onClick={handleDownloadAuditJson}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 sm:w-auto"
          >
            <IconFileText className="h-4 w-4" />
            Audit JSON
          </button>
        </div>

        <div className="mt-4 flex justify-center">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={includeBom}
              onChange={(e) => setIncludeBom(e.target.checked)}
            />
            Include UTF-8 BOM (recommended for Microsoft Excel)
          </label>
        </div>

        {feedback && (
          <p role="status" aria-live="polite" className="mt-4 text-center text-xs font-semibold text-emerald-700">
            {feedback}
          </p>
        )}

        {/* Export preview toggle */}
        <div className="mt-8 border-t border-slate-200 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">Export preview</h2>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`rounded-md px-3 py-1 ${viewMode === 'table' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'}`}
              >
                Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`rounded-md px-3 py-1 ${viewMode === 'raw' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'}`}
              >
                Raw CSV
              </button>
            </div>
          </div>

          {viewMode === 'table' ? (
            <div className="oe-table-wrapper mt-3 rounded-xl border border-slate-200">
              <table className="oe-table text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 text-[11px] font-semibold text-slate-600">
                    {built.headers.map((h, i) => (
                      <th key={i} className="whitespace-nowrap border-b border-slate-200 px-3 py-2.5">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {built.rows.map((r, ri) => (
                    <tr key={ri}>
                      {r.map((cell, ci) => (
                        <td key={ci} className="whitespace-nowrap px-3 py-2 font-mono text-slate-800">
                          {cell === '' ? <span className="text-slate-300">—</span> : String(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <pre className="mt-3 max-h-64 overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs text-emerald-300">
              {built.csv}
            </pre>
          )}
        </div>

        <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <IconArrowLeft className="h-4 w-4" />
            Adjust Mapping
          </button>

          <button
            type="button"
            onClick={onStartNew}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Process another invoice
          </button>
        </div>
      </div>
    </main>
  );
}

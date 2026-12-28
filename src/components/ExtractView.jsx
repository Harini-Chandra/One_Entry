import { useEffect, useRef, useState } from 'react';
import { Invoice } from '../models/invoiceModels.js';
import { parseInvoiceText, runBrowserOcr } from '../services/extractionService.js';
import { IconArrowLeft, IconArrowRight, IconCheckCircle, IconSparkles } from './Icons.jsx';

export function ExtractView({ uploadedDoc, onExtracted, onBack }) {
  const [status, setStatus] = useState('Preparing extraction…');
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState('running'); // 'running' | 'done' | 'error'
  const [resultSummary, setResultSummary] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const ranRef = useRef(false);

  useEffect(() => {
    if (!uploadedDoc || ranRef.current) return;
    ranRef.current = true;
    let cancelled = false;

    async function extract() {
      try {
        if (uploadedDoc.kind === 'sample') {
          setStatus('Loading clearly labelled sample computer invoice data…');
          setProgress(0.45);
          await new Promise((r) => setTimeout(r, 320));
          if (cancelled) return;
          setProgress(1);
          const inv = new Invoice({
            ...uploadedDoc.sampleData,
            verified: false,
            rawText: `[LABELED SAMPLE DATA]\nInvoice: ${uploadedDoc.sampleData.number}\nSupplier: ${uploadedDoc.sampleData.supplier}\nDate: ${uploadedDoc.sampleData.date}\nItems: ${uploadedDoc.sampleData.rows.map((r) => `${r.name} x${r.quantity}`).join(', ')}`,
          });
          setResultSummary({
            modeLabel: 'Labeled Sample Data',
            rows: inv.rows.length,
            serials: inv.rows.reduce((s, r) => s + r.serials.length, 0),
            confidence: inv.overallConfidence,
            rawText: inv.rawText,
          });
          setPhase('done');
          setStatus('Sample invoice fields extracted and ready for mandatory verification.');
          onExtracted(inv);
          return;
        }

        // Real file path: 1) Born-digital PDF text layer first!
        if (uploadedDoc.fileType === 'application/pdf' && uploadedDoc.pdfText && uploadedDoc.pdfText.trim().length > 40) {
          setStatus('Reading embedded PDF text layer (zero OCR noise)…');
          setProgress(0.6);
          await new Promise((r) => setTimeout(r, 250));
          if (cancelled) return;
          const parsed = parseInvoiceText(uploadedDoc.pdfText, {
            fileName: uploadedDoc.fileName,
            mode: 'pdf-text',
            wordConfidence: 96,
          });
          const inv = new Invoice({ ...parsed, verified: false });
          setProgress(1);
          setResultSummary({
            modeLabel: 'Embedded PDF Text Extraction',
            rows: inv.rows.length,
            serials: inv.rows.reduce((s, r) => s + r.serials.length, 0),
            confidence: 96,
            rawText: parsed.rawText,
          });
          setPhase('done');
          setStatus('PDF text extracted successfully. Please verify all fields next.');
          onExtracted(inv);
          return;
        }

        // 2) Fallback: Browser-local Tesseract.js OCR (Smith 2007)
        setStatus('Starting client-side Tesseract.js OCR (runs inside your browser)…');
        const ocr = await runBrowserOcr(uploadedDoc.previewUrl, (m) => {
          if (cancelled) return;
          setStatus(m.status);
          setProgress(m.progress);
        });
        if (cancelled) return;
        const parsed = parseInvoiceText(ocr.text, {
          fileName: uploadedDoc.fileName,
          mode: 'ocr',
          wordConfidence: Math.max(45, Math.round(ocr.confidence || 65)),
        });
        const inv = new Invoice({ ...parsed, verified: false });
        setProgress(1);
        setResultSummary({
          modeLabel: 'Tesseract.js Browser OCR',
          rows: inv.rows.length,
          serials: inv.rows.reduce((s, r) => s + r.serials.length, 0),
          confidence: inv.overallConfidence,
          rawText: ocr.text || '(No text detected — you can type fields manually in the Verify step.)',
        });
        setPhase('done');
        setStatus('OCR completed. Low-confidence fields will be highlighted for verification.');
        onExtracted(inv);
      } catch (err) {
        if (cancelled) return;
        setPhase('error');
        setErrorMsg(
          err?.message ||
            'OCR engine could not finish reading this image. You can continue to Verify and enter the invoice fields manually.'
        );
        const fallbackInv = new Invoice({
          number: `MANUAL-${Math.floor(1000 + Math.random() * 9000)}`,
          supplier: '',
          fileName: uploadedDoc.fileName,
          extractionMode: 'manual',
          overallConfidence: null,
          rows: [{ name: '', model: '', quantity: 1, price: 0, serials: [] }],
        });
        onExtracted(fallbackInv);
      }
    }

    extract();
    return () => {
      cancelled = true;
    };
  }, [uploadedDoc, onExtracted]);

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 oe-animate-in">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
              phase === 'done'
                ? 'bg-emerald-100 text-emerald-700'
                : phase === 'error'
                  ? 'bg-amber-100 text-amber-700'
                  : 'bg-brand-50 text-brand-600'
            }`}
          >
            {phase === 'done' ? <IconCheckCircle className="h-6 w-6" /> : <IconSparkles className="h-6 w-6" />}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              {phase === 'done'
                ? 'Extraction complete'
                : phase === 'error'
                  ? 'Manual review ready'
                  : 'Extracting invoice fields…'}
            </h1>
            <p role="status" aria-live="polite" className="mt-1 text-sm text-slate-600">
              {status}
            </p>
          </div>
        </div>

        <div className="mt-6">
          <label htmlFor="extraction-progress" className="mb-1.5 flex justify-between text-xs font-medium text-slate-600">
            <span>{uploadedDoc?.fileName}</span>
            <span className="tabular-nums">{Math.round(progress * 100)}%</span>
          </label>
          <progress
            id="extraction-progress"
            className="oe-progress"
            max="1"
            value={progress > 0 ? progress : undefined}
          />
        </div>

        {errorMsg && (
          <div role="alert" className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            {errorMsg}
          </div>
        )}

        {resultSummary && (
          <div className="mt-6 space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Method</p>
                <p className="mt-1 text-xs font-bold text-slate-900">{resultSummary.modeLabel}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Rows Found</p>
                <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">{resultSummary.rows}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Serials</p>
                <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">{resultSummary.serials}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Avg Confidence</p>
                <p
                  className={`mt-1 text-lg font-bold tabular-nums ${
                    (resultSummary.confidence ?? 0) >= 85
                      ? 'text-emerald-700'
                      : (resultSummary.confidence ?? 0) >= 70
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }`}
                >
                  {resultSummary.confidence !== null ? `${resultSummary.confidence}%` : '—'}
                </p>
              </div>
            </div>

            {resultSummary.rawText && (
              <details className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <summary className="cursor-pointer text-xs font-semibold text-slate-700">
                  Inspect raw extracted text
                </summary>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 font-mono text-[11px] text-slate-700 border border-slate-200">
                  {resultSummary.rawText}
                </pre>
              </details>
            )}
          </div>
        )}

        <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <IconArrowLeft className="h-4 w-4" />
            Back to Upload
          </button>

          <button
            type="button"
            id="btn-extract-continue"
            disabled={phase === 'running'}
            onClick={() => onExtracted(null, true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-600 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            Review &amp; Verify Fields
            <IconArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </main>
  );
}

import { useRef, useState } from 'react';
import { SAMPLE_INVOICES, buildSampleInvoiceSvg } from '../data/sampleInvoices.js';
import { processPdfFile } from '../services/extractionService.js';
import { IconArrowRight, IconFileText, IconShieldCheck, IconUpload } from './Icons.jsx';

const ACCEPTED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

export function UploadView({ uploadedDoc, onSelectDoc, onContinue }) {
  const inputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isReading, setIsReading] = useState(false);

  const handleFile = async (file) => {
    setErrorMsg('');
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type) && !/\.(pdf|jpe?g|png|webp)$/i.test(file.name)) {
      setErrorMsg('Please choose a PDF, JPG, PNG, or WebP invoice file.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg('File exceeds the 15 MB browser preview limit. Please upload a smaller scan or PDF.');
      return;
    }

    setIsReading(true);
    try {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        const pdfResult = await processPdfFile(file);
        onSelectDoc({
          kind: 'file',
          file,
          fileName: file.name,
          fileType: 'application/pdf',
          fileSize: file.size,
          previewUrl: pdfResult.previewUrl,
          pdfText: pdfResult.text,
          numPages: pdfResult.numPages,
        });
      } else {
        const previewUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        onSelectDoc({
          kind: 'file',
          file,
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size,
          previewUrl,
          pdfText: '',
          numPages: 1,
        });
      }
    } catch {
      setErrorMsg('Could not preview this file. Try another PDF/image or choose a sample invoice below.');
    } finally {
      setIsReading(false);
    }
  };

  const handleSelectSample = (sample) => {
    setErrorMsg('');
    const svg = buildSampleInvoiceSvg(sample.data);
    const previewUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    onSelectDoc({
      kind: 'sample',
      sampleId: sample.id,
      sampleData: sample.data,
      fileName: sample.data.fileName,
      fileType: 'image/svg+xml',
      fileSize: 0,
      previewUrl,
      pdfText: '',
      numPages: 1,
    });
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 oe-animate-in">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Upload invoice</h1>
        <p className="mt-1 text-sm text-slate-600">
          Choose a PDF, JPG, or PNG purchase invoice, or start with a clearly labelled sample computer invoice.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Dropzone + Sample Selector */}
        <section className="space-y-6 lg:col-span-7">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-2xl border-2 border-dashed p-8 text-center transition ${
              isDragging
                ? 'border-brand-600 bg-brand-50'
                : 'border-slate-300 bg-white hover:border-brand-400'
            }`}
          >
            <input
              ref={inputRef}
              id="invoice-file-input"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
              className="visually-hidden"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />

            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <IconUpload className="h-6 w-6" />
            </div>

            <h2 className="mt-4 text-base font-semibold text-slate-900">
              {isReading ? 'Reading invoice preview…' : 'Drop your invoice here'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Supports born-digital PDFs (instant text read), JPG, and PNG scans up to 15 MB.
            </p>

            <button
              type="button"
              disabled={isReading}
              onClick={() => inputRef.current?.click()}
              className="mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-slate-800 shadow-2xs transition hover:border-brand-400 hover:bg-brand-50/40"
            >
              Choose a PDF, JPG or PNG file
            </button>

            <p className="mt-4 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
              <IconShieldCheck className="h-3.5 w-3.5" />
              Files stay on your device — nothing is uploaded to any server.
            </p>
          </div>

          {errorMsg && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {errorMsg}
            </div>
          )}

          <div>
            <h2 className="text-sm font-bold text-slate-900">Or use a sample computer invoice</h2>
            <div className="mt-3 space-y-2.5">
              {SAMPLE_INVOICES.map((sample) => {
                const isSelected = uploadedDoc?.sampleId === sample.id;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleSelectSample(sample)}
                    className={`flex w-full items-start gap-3 rounded-xl border p-4 text-left transition ${
                      isSelected
                        ? 'border-brand-600 bg-brand-50/70 ring-1 ring-brand-600'
                        : 'border-slate-200 bg-white hover:border-brand-300 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        isSelected ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <IconFileText className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{sample.label}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            sample.badge === 'Validation Demo'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-blue-100 text-blue-800'
                          }`}
                        >
                          {sample.badge}
                        </span>
                      </span>
                      <span className="mt-1 block text-xs text-slate-600">{sample.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right: Preview card */}
        <aside className="lg:col-span-5">
          <div className="sticky top-28 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-bold text-slate-900">Document preview</h2>
              {uploadedDoc && (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                  {uploadedDoc.kind === 'sample'
                    ? 'Sample Data'
                    : uploadedDoc.fileType === 'application/pdf'
                      ? `PDF · ${uploadedDoc.numPages} page${uploadedDoc.numPages > 1 ? 's' : ''}`
                      : 'Image Scan'}
                </span>
              )}
            </div>

            {uploadedDoc ? (
              <div className="mt-4">
                <p className="truncate font-mono text-xs font-medium text-slate-700" title={uploadedDoc.fileName}>
                  {uploadedDoc.fileName}
                </p>
                {uploadedDoc.kind === 'file' && uploadedDoc.fileType === 'application/pdf' && (
                  <p className="mt-1 text-[11px] font-medium text-emerald-700">
                    {uploadedDoc.pdfText?.length > 40
                      ? `Embedded text layer detected (${uploadedDoc.pdfText.length} chars) — fast high-accuracy extraction ready.`
                      : 'Scanned/image PDF detected — will run browser Tesseract.js OCR.'}
                  </p>
                )}
                <div className="mt-3 max-h-[380px] overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <img
                    src={uploadedDoc.previewUrl}
                    alt={`Preview of ${uploadedDoc.fileName}`}
                    className="mx-auto w-full rounded object-contain shadow-2xs"
                  />
                </div>
              </div>
            ) : (
              <div className="mt-4 flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center">
                <IconFileText className="h-9 w-9 text-slate-300" />
                <p className="mt-2 text-xs font-medium text-slate-500">
                  No document selected yet. Upload a file or choose a sample invoice.
                </p>
              </div>
            )}

            <button
              type="button"
              id="btn-upload-continue"
              disabled={!uploadedDoc || isReading}
              onClick={onContinue}
              className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              Continue to Extraction
              <IconArrowRight className="h-4 w-4" />
            </button>
          </div>
        </aside>
      </div>
    </main>
  );
}

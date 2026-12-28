import {
  IconArrowRight,
  IconBarcode,
  IconCheckCircle,
  IconFileText,
  IconMap,
  IconShieldCheck,
  IconUpload,
} from './Icons.jsx';

export function DashboardView({ onStartNew, onQuickSample, historyCount, totalSerialsLogged, templateCount }) {
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14 oe-animate-in">
      <section className="text-center">
        <p className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
          <IconShieldCheck className="h-3.5 w-3.5" />
          Works alongside TallyPrime, Zoho, Vyapar &amp; Spreadsheets
        </p>

        <h1 className="mt-5 text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Enter once, verify, reuse.
        </h1>

        <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
          Capture invoice details once, verify every product row and serial number with mandatory checks,
          map fields to your destination software, and export a clean CSV — all privately inside your browser.
        </p>

        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <button
            type="button"
            onClick={onStartNew}
            id="btn-new-document"
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-7 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-[0.99] sm:w-auto"
          >
            New document
            <IconArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onQuickSample}
            id="btn-try-sample"
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-3 text-base font-semibold text-slate-800 transition hover:border-brand-300 hover:bg-brand-50/40 sm:w-auto"
          >
            <IconFileText className="h-4 w-4 text-brand-600" />
            Try sample invoice (INV-1042)
          </button>
        </div>
      </section>

      {/* Core 4-stage workflow strip matching Slide 15 mockup */}
      <section aria-label="OneEntry workflow overview" className="mt-12">
        <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:grid-cols-4 sm:p-5">
          {[
            { icon: IconUpload, title: '1. Upload', desc: 'PDF, JPG, PNG or sample computer invoice with preview.' },
            { icon: IconFileText, title: '2. Extract', desc: 'PDF text layer first, Tesseract.js OCR fallback with confidence.' },
            { icon: IconCheckCircle, title: '3. Verify', desc: 'Mandatory human check, duplicate S/N & math guardrails.' },
            { icon: IconMap, title: '4. Map & Export', desc: 'Smart field mapping, saved templates & Excel-safe CSV.' },
          ].map((item) => (
            <div key={item.title} className="rounded-xl bg-slate-50/80 p-4 text-left">
              <item.icon className="h-5 w-5 text-brand-600" />
              <h2 className="mt-2.5 text-sm font-bold text-slate-900">{item.title}</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Why OneEntry is safer than manual typing or blind OCR */}
      <section className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
            <IconBarcode className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-sm font-bold text-slate-900">Serial-Number First</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Catches duplicate serials, quantity mismatches, and <code className="font-mono">O/0</code> or{' '}
            <code className="font-mono">I/1</code> lookalikes — with USB barcode scanner cross-checking.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
            <IconShieldCheck className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-sm font-bold text-slate-900">No Forced Migration</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Keep using your current billing or inventory software. Export Excel-safe CSVs that preserve long numeric serial numbers.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-bold text-slate-900">Local Workspace Status</h3>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-slate-50 px-2 py-2.5">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Invoices</dt>
              <dd className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">{historyCount}</dd>
            </div>
            <div className="rounded-lg bg-slate-50 px-2 py-2.5">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Serials</dt>
              <dd className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">{totalSerialsLogged}</dd>
            </div>
            <div className="rounded-lg bg-slate-50 px-2 py-2.5">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Templates</dt>
              <dd className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">{templateCount}</dd>
            </div>
          </dl>
          <p className="mt-2.5 text-[11px] text-slate-500">
            Stored only in this browser&apos;s <code className="font-mono">localStorage</code>.
          </p>
        </div>
      </section>
    </main>
  );
}

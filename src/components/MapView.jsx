import { useMemo, useState } from 'react';
import { CsvExporter, DESTINATIONS, FieldMapping, SOURCE_FIELDS } from '../models/invoiceModels.js';
import { autoMatchDestinationHeaders, computeMappingConfidence } from '../services/schemaMatcher.js';
import {
  IconArrowLeft,
  IconArrowRight,
  IconCheckCircle,
  IconSparkles,
  IconTrash,
} from './Icons.jsx';

export function MapView({
  invoice,
  fieldMapping,
  templates,
  excelSafe,
  onChangeExcelSafe,
  onChangeMapping,
  onSaveTemplate,
  onDeleteTemplate,
  onExport,
  onBack,
}) {
  const [templateName, setTemplateName] = useState(
    invoice.supplier ? `${invoice.supplier} → ${fieldMapping.destinationName}` : ''
  );
  const [headerInput, setHeaderInput] = useState('');
  const [matchNotice, setMatchNotice] = useState('');

  const preview = useMemo(
    () => CsvExporter.buildRows(invoice, fieldMapping, { excelSafe }),
    [invoice, fieldMapping, excelSafe]
  );

  const handleSelectDestination = (destId) => {
    const preset = DESTINATIONS.find((d) => d.id === destId);
    if (!preset) return;
    onChangeMapping(new FieldMapping(preset.id, preset.defaultMapping, preset.explodeSerials));
    setMatchNotice(`Loaded ${preset.name} preset mapping.`);
  };

  const handleFieldChange = (srcKey, value) => {
    const next = fieldMapping.clone();
    next.setField(srcKey, value);
    onChangeMapping(next);
  };

  const handleToggleExplode = (checked) => {
    const next = new FieldMapping(fieldMapping.destination, fieldMapping.toObject(), checked);
    onChangeMapping(next);
  };

  const handleAutoMatch = (e) => {
    e.preventDefault();
    const cols = headerInput
      .split(/[\t,;]+/)
      .map((c) => c.trim())
      .filter(Boolean);
    if (cols.length === 0) return;

    const { mapping, scores } = autoMatchDestinationHeaders(cols);
    const matchedCount = Object.keys(mapping).length;
    if (matchedCount === 0) {
      setMatchNotice('No confident column matches found. Try standard names like Item Name, Qty, Rate, Serial ID.');
      return;
    }

    const next = fieldMapping.clone();
    for (const [k, v] of Object.entries(mapping)) {
      next.setField(k, v);
    }
    onChangeMapping(next);
    const avgScore = Math.round(Object.values(scores).reduce((a, b) => a + b, 0) / matchedCount);
    setMatchNotice(`Auto-matched ${matchedCount} field${matchedCount > 1 ? 's' : ''} (avg ${avgScore}% confidence).`);
  };

  const handleSaveTpl = (e) => {
    e.preventDefault();
    const trimmed = templateName.trim();
    if (!trimmed) return;
    onSaveTemplate({
      name: trimmed,
      supplier: invoice.supplier,
      destination: fieldMapping.destination,
      fields: fieldMapping.toObject(),
      explodeSerials: fieldMapping.explodeSerials,
    });
    setMatchNotice(`Saved template "${trimmed}" locally for reuse.`);
  };

  const handleApplyTemplate = (tpl) => {
    onChangeMapping(new FieldMapping(tpl.destination, tpl.fields, tpl.explodeSerials));
    setMatchNotice(`Applied saved template "${tpl.name}".`);
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 oe-animate-in">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          Destination and field mapping
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Choose a demonstration destination, customize column names, or reuse saved mapping templates.
        </p>
      </div>

      {/* Destination presets (radio cards) */}
      <fieldset className="mb-6">
        <legend className="text-sm font-bold text-slate-900">1. Select destination format</legend>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {DESTINATIONS.map((dest) => {
            const active = fieldMapping.destination === dest.id;
            return (
              <label
                key={dest.id}
                className={`cursor-pointer rounded-xl border p-4 transition ${
                  active
                    ? 'border-brand-600 bg-brand-50/70 ring-1 ring-brand-600'
                    : 'border-slate-200 bg-white hover:border-brand-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="destination"
                      value={dest.id}
                      checked={active}
                      onChange={() => handleSelectDestination(dest.id)}
                    />
                    <span className="text-sm font-bold text-slate-900">{dest.name}</span>
                  </div>
                </div>
                <p className="mt-1.5 pl-6 text-xs text-slate-600">{dest.description}</p>
              </label>
            );
          })}
        </div>
      </fieldset>

      {matchNotice && (
        <div role="status" className="mb-5 flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-xs font-semibold text-brand-800">
          <IconCheckCircle className="h-4 w-4 text-brand-600" />
          {matchNotice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Mapping Table */}
        <section className="space-y-5 lg:col-span-7">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-bold text-slate-900">2. Map extracted fields to destination columns</h2>
              <span className="text-[11px] font-medium text-slate-500">Leave blank to omit a column</span>
            </div>

            <div className="mt-4 space-y-2.5">
              {SOURCE_FIELDS.map((field) => {
                const targetVal = fieldMapping.getField(field.key);
                const conf = targetVal ? computeMappingConfidence(field.key, targetVal) : 0;
                return (
                  <div
                    key={field.key}
                    className="grid grid-cols-12 items-center gap-2 rounded-lg bg-slate-50/80 px-3 py-2"
                  >
                    <label
                      htmlFor={`map-${field.key}`}
                      className="col-span-5 text-xs font-semibold text-slate-800"
                    >
                      {field.label}
                    </label>
                    <span className="col-span-1 text-center text-slate-400" aria-hidden="true">
                      →
                    </span>
                    <div className="col-span-6 flex items-center gap-2">
                      <input
                        id={`map-${field.key}`}
                        type="text"
                        value={targetVal}
                        onChange={(e) => handleFieldChange(field.key, e.target.value)}
                        placeholder="(skip column)"
                        className="min-h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900"
                      />
                      {targetVal && (
                        <span
                          title="Schema matching confidence (Rahm & Bernstein 2001)"
                          className={`hidden shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums sm:inline ${
                            conf >= 80
                              ? 'bg-emerald-100 text-emerald-800'
                              : conf >= 50
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {conf}%
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex flex-col gap-2.5 border-t border-slate-100 pt-4 text-xs text-slate-700">
              <label className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={fieldMapping.explodeSerials}
                  onChange={(e) => handleToggleExplode(e.target.checked)}
                />
                <span>
                  <strong>One row per serial number</strong> (recommended for inventory &amp; warranty tracking)
                </span>
              </label>
              <label className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={excelSafe}
                  onChange={(e) => onChangeExcelSafe(e.target.checked)}
                />
                <span>
                  <strong>Excel-safe serial formatting</strong> (preserves long numeric serials &amp; leading zeros)
                </span>
              </label>
            </div>
          </div>
        </section>

        {/* Right: Auto-matcher, Templates, and Live Preview */}
        <aside className="space-y-5 lg:col-span-5">
          {/* Rahm & Bernstein Automatic Schema Matcher */}
          <form onSubmit={handleAutoMatch} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <IconSparkles className="h-4 w-4 text-brand-600" />
              Auto-match destination CSV headers
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Paste the header row from your existing software&apos;s CSV import template to map automatically.
            </p>
            <textarea
              rows={2}
              value={headerInput}
              onChange={(e) => setHeaderInput(e.target.value)}
              placeholder="e.g. Bill_Date, Voucher_No, Party_Ledger, Item_Name, Qty, Rate, Serial_ID"
              className="mt-3 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900"
            />
            <button
              type="submit"
              className="mt-2.5 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Auto-map headers
            </button>
          </form>

          {/* Saved Reusable Templates (Slide 20) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900">Saved mapping templates</h2>
            <form onSubmit={handleSaveTpl} className="mt-2.5 flex gap-2">
              <input
                type="text"
                aria-label="Template name"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="Template name…"
                className="min-h-9 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
              />
              <button
                type="submit"
                className="min-h-9 rounded-lg border border-brand-300 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100"
              >
                Save
              </button>
            </form>

            {templates.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {templates.slice(0, 5).map((tpl) => (
                  <li
                    key={tpl.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => handleApplyTemplate(tpl)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="block truncate text-xs font-semibold text-slate-900 hover:text-brand-700">
                        {tpl.name}
                      </span>
                      <span className="block text-[10px] text-slate-500">
                        {tpl.destination} · {tpl.explodeSerials ? '1 row/serial' : 'grouped'}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete template ${tpl.name}`}
                      onClick={() => onDeleteTemplate(tpl.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <IconTrash className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2.5 text-xs text-slate-500">
                Save supplier-specific mappings here to reuse them on future invoices.
              </p>
            )}
          </div>

          {/* Mini live preview */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Preview ({preview.rows.length} CSV row{preview.rows.length !== 1 ? 's' : ''})
            </h2>
            <div className="mt-2.5 max-h-40 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3">
              <pre className="font-mono text-[11px] leading-relaxed text-emerald-300">{preview.csv}</pre>
            </div>
          </div>
        </aside>
      </div>

      <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <IconArrowLeft className="h-4 w-4" />
          Back to Verify
        </button>

        <button
          type="button"
          id="btn-map-export"
          disabled={preview.headers.length === 0}
          onClick={onExport}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-600 px-6 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          Export CSV
          <IconArrowRight className="h-4 w-4" />
        </button>
      </div>
    </main>
  );
}

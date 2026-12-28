import { useEffect, useRef } from 'react';
import { IconTrash } from './Icons.jsx';

/**
 * Native <dialog> modal following Modern Web Guidance (focus containment, Esc close, backdrop).
 */
export function HistoryDialog({ open, onClose, history, templates, onDeleteHistory, onClearHistory, onDeleteTemplate }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={() => {
        if (ref.current) ref.current.returnValue = '';
        onClose();
      }}
      aria-labelledby="history-dialog-title"
      className="m-auto w-[min(92vw,720px)] max-h-[85vh] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
        <div>
          <h2 id="history-dialog-title" className="text-lg font-bold text-slate-900">
            Local History &amp; Templates
          </h2>
          <p className="text-xs text-slate-500">
            Stored strictly in this browser. Used automatically to warn about duplicate serial numbers across invoices.
          </p>
        </div>
        <form method="dialog">
          <button
            type="submit"
            autoFocus
            className="min-h-9 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Close
          </button>
        </form>
      </div>

      <div className="max-h-[68vh] space-y-6 overflow-y-auto p-6">
        <section>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Exported Invoices ({history.length})</h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="text-xs font-semibold text-red-600 hover:underline"
              >
                Clear all
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <p className="mt-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
              No exported invoices logged yet. Download a CSV to record its serial numbers for future duplicate checks.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {history.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">{item.number}</span>
                      <span className="text-xs text-slate-600">{item.supplier}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                      {item.date} · {item.rowCount} row(s) · {item.serialCount} serial(s) · Dest: {item.destinationName}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete invoice ${item.number} from history`}
                    onClick={() => onDeleteHistory(item.id)}
                    className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <IconTrash className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="border-t border-slate-200 pt-5">
          <h2 className="text-sm font-bold text-slate-900">Saved Mapping Templates ({templates.length})</h2>
          {templates.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No saved templates yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {templates.map((tpl) => (
                <li
                  key={tpl.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5"
                >
                  <div>
                    <p className="text-xs font-bold text-slate-900">{tpl.name}</p>
                    <p className="text-[11px] text-slate-500">
                      Destination: {tpl.destination} · {tpl.explodeSerials ? '1 row per serial' : 'Grouped rows'}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete template ${tpl.name}`}
                    onClick={() => onDeleteTemplate(tpl.id)}
                    className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <IconTrash className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </dialog>
  );
}

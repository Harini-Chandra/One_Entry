import { IconHistory, IconShieldCheck } from './Icons.jsx';

const WORKFLOW_STEPS = [
  { id: 'upload', label: 'Upload' },
  { id: 'extract', label: 'Extract' },
  { id: 'verify', label: 'Verify' },
  { id: 'map', label: 'Map' },
  { id: 'export', label: 'Export' },
];

export function StepperHeader({
  currentStep,
  maxReachedIndex,
  onNavigate,
  onGoHome,
  onOpenHistory,
  historyCount,
  isVerified,
}) {
  const currentIndex = WORKFLOW_STEPS.findIndex((s) => s.id === currentStep);

  return (
    <header className="sticky top-0 z-30 border-b border-blue-900/15 bg-brand-600 text-white shadow-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <button
          type="button"
          onClick={onGoHome}
          className="flex min-h-11 items-center gap-2.5 rounded-lg py-1 pr-2 text-left transition hover:bg-white/10"
        >
          <span
            aria-hidden="true"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-sm font-bold text-brand-700 shadow-xs"
          >
            OE
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-lg font-bold tracking-tight">OneEntry</span>
            <span aria-hidden="true" className="hidden text-[11px] font-medium text-blue-100 sm:block">
              Enter once, verify, reuse
            </span>
          </span>
        </button>

        <div className="flex items-center gap-2 sm:gap-3">
          <span
            className="hidden items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-medium text-blue-50 md:inline-flex"
            title="All OCR, validation, and CSV export run locally in your browser."
          >
            <IconShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
            100% Local &amp; Private
          </span>

          <button
            type="button"
            onClick={onOpenHistory}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 sm:text-sm"
          >
            <IconHistory className="h-4 w-4" />
            <span>History</span>
            {historyCount > 0 && (
              <span className="ml-0.5 rounded-full bg-white px-1.5 py-0.5 text-[10px] font-bold text-brand-700 tabular-nums">
                {historyCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {currentStep !== 'dashboard' && (
        <nav aria-label="Workflow progress" className="border-t border-blue-500/40 bg-brand-700/60">
          <ol className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-4 py-2 sm:gap-2 sm:px-6">
            {WORKFLOW_STEPS.map((step, idx) => {
              const isCurrent = step.id === currentStep;
              const isDone = idx < currentIndex;
              const isLockedByVerify = idx >= 3 && !isVerified;
              const canJump = idx <= maxReachedIndex && !isLockedByVerify;

              return (
                <li key={step.id} className="flex shrink-0 items-center gap-1 sm:gap-2">
                  <button
                    type="button"
                    disabled={!canJump}
                    onClick={() => canJump && onNavigate(step.id)}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition sm:px-3.5 ${
                      isCurrent
                        ? 'bg-white text-brand-700 shadow-xs'
                        : isDone
                          ? 'bg-emerald-500/25 text-emerald-50 hover:bg-emerald-500/35'
                          : canJump
                            ? 'text-blue-100 hover:bg-white/15'
                            : 'cursor-not-allowed text-blue-200/55'
                    }`}
                  >
                    <span
                      className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                        isCurrent
                          ? 'bg-brand-600 text-white'
                          : isDone
                            ? 'bg-emerald-400 text-slate-900'
                            : 'bg-white/20 text-white'
                      }`}
                    >
                      {isDone ? '✓' : idx + 1}
                    </span>
                    {step.label}
                  </button>
                  {idx < WORKFLOW_STEPS.length - 1 && (
                    <span className="text-blue-300/60" aria-hidden="true">
                      ›
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      )}
    </header>
  );
}

import { useCallback, useMemo, useState } from 'react';
import { FieldMapping, Invoice } from './models/invoiceModels.js';
import { SAMPLE_INVOICES, buildSampleInvoiceSvg } from './data/sampleInvoices.js';
import {
  clearInvoiceHistory,
  deleteHistoryItem,
  deleteMappingTemplate,
  loadInvoiceHistory,
  loadMappingTemplates,
  saveInvoiceToHistory,
  saveMappingTemplate,
} from './services/storageService.js';
import { StepperHeader } from './components/StepperHeader.jsx';
import { DashboardView } from './components/DashboardView.jsx';
import { UploadView } from './components/UploadView.jsx';
import { ExtractView } from './components/ExtractView.jsx';
import { VerifyView } from './components/VerifyView.jsx';
import { MapView } from './components/MapView.jsx';
import { ExportView } from './components/ExportView.jsx';
import { HistoryDialog } from './components/HistoryDialog.jsx';

const STEP_ORDER = ['upload', 'extract', 'verify', 'map', 'export'];

export function App() {
  const [step, setStep] = useState('dashboard');
  const [maxReachedIndex, setMaxReachedIndex] = useState(0);
  const [uploadedDoc, setUploadedDoc] = useState(null);
  const [invoice, setInvoice] = useState(() => new Invoice());
  const [fieldMapping, setFieldMapping] = useState(() => new FieldMapping('inventory'));
  const [excelSafe, setExcelSafe] = useState(true);
  const [extractSessionKey, setExtractSessionKey] = useState(0);

  const [history, setHistory] = useState(() => loadInvoiceHistory());
  const [templates, setTemplates] = useState(() => loadMappingTemplates());
  const [historyOpen, setHistoryOpen] = useState(false);

  const totalSerialsLogged = useMemo(
    () => history.reduce((sum, h) => sum + (Number(h.serialCount) || 0), 0),
    [history]
  );

  const goToStep = useCallback((nextStep) => {
    setStep(nextStep);
    const idx = STEP_ORDER.indexOf(nextStep);
    if (idx >= 0) {
      setMaxReachedIndex((prev) => Math.max(prev, idx));
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleStartNew = () => {
    setUploadedDoc(null);
    setInvoice(new Invoice());
    setMaxReachedIndex(0);
    goToStep('upload');
  };

  const handleQuickSample = () => {
    const sample = SAMPLE_INVOICES[0];
    const svg = buildSampleInvoiceSvg(sample.data);
    const previewUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    setUploadedDoc({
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
    setInvoice(new Invoice({ ...sample.data, verified: false }));
    setMaxReachedIndex(2);
    goToStep('verify');
  };

  const handleUploadContinue = () => {
    setExtractSessionKey((k) => k + 1);
    goToStep('extract');
  };

  const handleExtracted = useCallback(
    (extractedInvoice, shouldAdvance = false) => {
      if (extractedInvoice) {
        setInvoice(extractedInvoice);
      }
      if (shouldAdvance) {
        goToStep('verify');
      }
    },
    [goToStep]
  );

  const handleSaveTemplate = (tplData) => {
    setTemplates(saveMappingTemplate(tplData));
  };

  const handleDeleteTemplate = (id) => {
    setTemplates(deleteMappingTemplate(id));
  };

  const handleDownloadComplete = (filename) => {
    setHistory(saveInvoiceToHistory(invoice, fieldMapping.destinationName, filename));
  };

  return (
    <div className="flex min-h-svh flex-col bg-slate-50 text-slate-900">
      <StepperHeader
        currentStep={step}
        maxReachedIndex={maxReachedIndex}
        onNavigate={goToStep}
        onGoHome={() => setStep('dashboard')}
        onOpenHistory={() => setHistoryOpen(true)}
        historyCount={history.length}
        isVerified={invoice.verified}
      />

      <div className="flex-1">
        {step === 'dashboard' && (
          <DashboardView
            onStartNew={handleStartNew}
            onQuickSample={handleQuickSample}
            historyCount={history.length}
            totalSerialsLogged={totalSerialsLogged}
            templateCount={templates.length}
          />
        )}

        {step === 'upload' && (
          <UploadView
            uploadedDoc={uploadedDoc}
            onSelectDoc={setUploadedDoc}
            onContinue={handleUploadContinue}
          />
        )}

        {step === 'extract' && (
          <ExtractView
            key={extractSessionKey}
            uploadedDoc={uploadedDoc}
            onExtracted={handleExtracted}
            onBack={() => goToStep('upload')}
          />
        )}

        {step === 'verify' && (
          <VerifyView
            invoice={invoice}
            previewUrl={uploadedDoc?.previewUrl || ''}
            history={history}
            onChangeInvoice={setInvoice}
            onConfirm={() => goToStep('map')}
            onBack={() => goToStep('upload')}
          />
        )}

        {step === 'map' && (
          <MapView
            invoice={invoice}
            fieldMapping={fieldMapping}
            templates={templates}
            excelSafe={excelSafe}
            onChangeExcelSafe={setExcelSafe}
            onChangeMapping={setFieldMapping}
            onSaveTemplate={handleSaveTemplate}
            onDeleteTemplate={handleDeleteTemplate}
            onExport={() => goToStep('export')}
            onBack={() => goToStep('verify')}
          />
        )}

        {step === 'export' && (
          <ExportView
            invoice={invoice}
            fieldMapping={fieldMapping}
            excelSafe={excelSafe}
            onDownloadComplete={handleDownloadComplete}
            onStartNew={handleStartNew}
            onBack={() => goToStep('map')}
          />
        )}
      </div>

      <footer className="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4">
          <span>
            <strong className="font-semibold text-slate-700">OneEntry</strong> — Enter once, verify, reuse
          </span>
          <span aria-hidden="true">·</span>
          <span>React · JavaScript · Tailwind CSS · Vite · Browser File &amp; Blob APIs · CSV</span>
          <span aria-hidden="true">·</span>
          <span>100% browser-local processing</span>
        </div>
      </footer>

      <HistoryDialog
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        history={history}
        templates={templates}
        onDeleteHistory={(id) => setHistory(deleteHistoryItem(id))}
        onClearHistory={() => setHistory(clearInvoiceHistory())}
        onDeleteTemplate={handleDeleteTemplate}
      />
    </div>
  );
}

export default App;

/**
 * Browser-local persistence service (localStorage) for:
 *  - Saved reusable Field Mapping Templates per supplier/destination (Slide 20)
 *  - Processed Invoice History & cross-invoice duplicate serial lookup
 * Zero data is ever transmitted to an external server.
 */

const TEMPLATES_KEY = 'oneentry_mapping_templates_v1';
const HISTORY_KEY = 'oneentry_invoice_history_v1';

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadMappingTemplates() {
  return readJson(TEMPLATES_KEY, []);
}

export function saveMappingTemplate({ name, supplier = '', destination, fields, explodeSerials }) {
  const templates = loadMappingTemplates();
  const entry = {
    id: `tpl-${Date.now()}`,
    name: String(name || 'Untitled Template').trim(),
    supplier: String(supplier || '').trim(),
    destination,
    fields: { ...fields },
    explodeSerials: Boolean(explodeSerials),
    updatedAt: new Date().toISOString(),
  };
  const updated = [entry, ...templates.filter((t) => t.name.toLowerCase() !== entry.name.toLowerCase())];
  writeJson(TEMPLATES_KEY, updated.slice(0, 30));
  return updated.slice(0, 30);
}

export function deleteMappingTemplate(id) {
  const updated = loadMappingTemplates().filter((t) => t.id !== id);
  writeJson(TEMPLATES_KEY, updated);
  return updated;
}

export function loadInvoiceHistory() {
  return readJson(HISTORY_KEY, []);
}

export function saveInvoiceToHistory(invoice, destinationName, exportedFilename) {
  const history = loadInvoiceHistory();
  const snapshot = {
    id: invoice.id || `inv-${Date.now()}`,
    number: invoice.number,
    date: invoice.date,
    supplier: invoice.supplier,
    supplierGstin: invoice.supplierGstin || '',
    total: typeof invoice.computedTotal === 'number' ? invoice.computedTotal : 0,
    currency: invoice.currency || 'INR',
    rowCount: (invoice.rows || []).length,
    serialCount: (invoice.rows || []).reduce((sum, r) => sum + (r.serials?.length || 0), 0),
    rows: (invoice.rows || []).map((r) => ({
      name: r.name,
      model: r.model,
      quantity: r.quantity,
      price: r.price,
      serials: [...(r.serials || [])],
    })),
    destinationName,
    exportedFilename,
    extractionMode: invoice.extractionMode,
    exportedAt: new Date().toISOString(),
  };
  const updated = [snapshot, ...history.filter((h) => h.id !== snapshot.id)].slice(0, 50);
  writeJson(HISTORY_KEY, updated);
  return updated;
}

export function deleteHistoryItem(id) {
  const updated = loadInvoiceHistory().filter((h) => h.id !== id);
  writeJson(HISTORY_KEY, updated);
  return updated;
}

export function clearInvoiceHistory() {
  writeJson(HISTORY_KEY, []);
  return [];
}

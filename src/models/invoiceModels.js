/**
 * Core domain models for OneEntry.
 * Directly implements the UML Class Diagram (Slide 11 of OneEntry_Presentation.pptx):
 *   - Invoice (number, date, supplier, verified, ...)
 *   - ProductRow (name, model, quantity, price, serials, ...)
 *   - FieldMapping (destination, fields Map, setField())
 *   - CsvExporter (buildRows(), download())
 */

export const SOURCE_FIELDS = [
  { key: 'invoiceNumber', label: 'Invoice Number', group: 'Invoice' },
  { key: 'invoiceDate', label: 'Invoice Date', group: 'Invoice' },
  { key: 'supplier', label: 'Supplier Name', group: 'Invoice' },
  { key: 'productName', label: 'Product Name', group: 'Product' },
  { key: 'model', label: 'Model / SKU', group: 'Product' },
  { key: 'hsn', label: 'HSN / Category Code', group: 'Product' },
  { key: 'quantity', label: 'Quantity', group: 'Product' },
  { key: 'price', label: 'Purchase Price', group: 'Product' },
  { key: 'lineTotal', label: 'Line Total', group: 'Product' },
  { key: 'serialNumber', label: 'Serial Number', group: 'Serial' },
];

export const DESTINATIONS = [
  {
    id: 'inventory',
    name: 'Inventory Management System',
    badge: 'Demo Preset',
    description: 'Optimized for stock intake, asset registers, and warranty serial tracking.',
    defaultMapping: {
      invoiceNumber: 'PO_Reference',
      invoiceDate: 'Purchase_Date',
      supplier: 'Vendor_Name',
      productName: 'Item_Name',
      model: 'Model_SKU',
      hsn: 'HSN_Code',
      quantity: 'Stock_Quantity',
      price: 'Unit_Cost',
      lineTotal: 'Extended_Cost',
      serialNumber: 'Serial_ID',
    },
    explodeSerials: true,
  },
  {
    id: 'billing',
    name: 'Billing / Accounting Software',
    badge: 'Demo Preset',
    description: 'Compatible with purchase vouchers in TallyPrime, Zoho, Vyapar, or QuickBooks.',
    defaultMapping: {
      invoiceNumber: 'Voucher_No',
      invoiceDate: 'Bill_Date',
      supplier: 'Party_Ledger',
      productName: 'Particulars',
      model: 'Part_No',
      hsn: 'HSN_SAC',
      quantity: 'Billed_Qty',
      price: 'Rate',
      lineTotal: 'Amount',
      serialNumber: 'Batch_Serial_No',
    },
    explodeSerials: false,
  },
  {
    id: 'spreadsheet',
    name: 'Spreadsheet (Excel / Google Sheets)',
    badge: 'Demo Preset',
    description: 'Human-readable columns formatted with Excel-safe serial preservation.',
    defaultMapping: {
      invoiceNumber: 'Invoice #',
      invoiceDate: 'Date',
      supplier: 'Supplier',
      productName: 'Product Name',
      model: 'Model',
      hsn: 'HSN Code',
      quantity: 'Qty',
      price: 'Unit Price',
      lineTotal: 'Total Price',
      serialNumber: 'Serial Numbers',
    },
    explodeSerials: false,
  },
];

let rowCounter = 1;
export function createRowId() {
  return `row-${Date.now()}-${rowCounter++}`;
}

export class ProductRow {
  constructor({
    id = createRowId(),
    name = '',
    model = '',
    hsn = '',
    quantity = 1,
    price = 0,
    serials = [],
    confidence = {},
    scannedSerials = [],
  } = {}) {
    this.id = id;
    this.name = String(name ?? '').trim();
    this.model = String(model ?? '').trim();
    this.hsn = String(hsn ?? '').trim();
    this.quantity = Number.isFinite(Number(quantity)) ? Math.max(0, Number(quantity)) : 0;
    this.price = Number.isFinite(Number(price)) ? Math.max(0, Number(price)) : 0;
    this.serials = Array.isArray(serials)
      ? serials.map((s) => String(s).trim()).filter(Boolean)
      : String(serials ?? '')
          .split(/[\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    this.confidence = {
      name: confidence.name ?? 100,
      model: confidence.model ?? 100,
      quantity: confidence.quantity ?? 100,
      price: confidence.price ?? 100,
      serials: confidence.serials ?? 100,
    };
    this.scannedSerials = Array.isArray(scannedSerials) ? [...scannedSerials] : [];
  }

  get lineTotal() {
    return Number((this.quantity * this.price).toFixed(2));
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      model: this.model,
      hsn: this.hsn,
      quantity: this.quantity,
      price: this.price,
      serials: [...this.serials],
      confidence: { ...this.confidence },
      scannedSerials: [...this.scannedSerials],
    };
  }
}

export class Invoice {
  constructor({
    id = `inv-${Date.now()}`,
    number = '',
    date = new Date().toISOString().slice(0, 10),
    supplier = '',
    supplierGstin = '',
    currency = 'INR',
    taxRate = 18,
    statedTotal = null,
    verified = false,
    rows = [],
    fileName = '',
    extractionMode = 'sample',
    overallConfidence = null,
    rawText = '',
    createdAt = new Date().toISOString(),
  } = {}) {
    this.id = id;
    this.number = String(number ?? '').trim();
    this.date = String(date ?? '').trim();
    this.supplier = String(supplier ?? '').trim();
    this.supplierGstin = String(supplierGstin ?? '').trim().toUpperCase();
    this.currency = currency;
    this.taxRate = Number.isFinite(Number(taxRate)) ? Math.max(0, Number(taxRate)) : 0;
    this.statedTotal = statedTotal !== null && statedTotal !== '' && Number.isFinite(Number(statedTotal))
      ? Number(statedTotal)
      : null;
    this.verified = Boolean(verified);
    this.rows = rows.map((r) => (r instanceof ProductRow ? r : new ProductRow(r)));
    this.fileName = fileName;
    this.extractionMode = extractionMode; // 'sample' | 'pdf-text' | 'ocr' | 'manual'
    this.overallConfidence = overallConfidence;
    this.rawText = rawText;
    this.createdAt = createdAt;
  }

  get subtotal() {
    return Number(
      this.rows.reduce((sum, r) => sum + (Number(r.quantity) || 0) * (Number(r.price) || 0), 0).toFixed(2)
    );
  }

  get taxAmount() {
    return Number(((this.subtotal * this.taxRate) / 100).toFixed(2));
  }

  get computedTotal() {
    return Number((this.subtotal + this.taxAmount).toFixed(2));
  }

  toJSON() {
    return {
      id: this.id,
      number: this.number,
      date: this.date,
      supplier: this.supplier,
      supplierGstin: this.supplierGstin,
      currency: this.currency,
      taxRate: this.taxRate,
      statedTotal: this.statedTotal,
      verified: this.verified,
      rows: this.rows.map((r) => (r instanceof ProductRow ? r.toJSON() : new ProductRow(r).toJSON())),
      fileName: this.fileName,
      extractionMode: this.extractionMode,
      overallConfidence: this.overallConfidence,
      rawText: this.rawText,
      createdAt: this.createdAt,
    };
  }
}

export class FieldMapping {
  constructor(destination = 'inventory', fields = null, explodeSerials = null) {
    const preset = DESTINATIONS.find((d) => d.id === destination) || DESTINATIONS[0];
    this.destination = preset.id;
    this.destinationName = preset.name;
    this.explodeSerials = explodeSerials ?? preset.explodeSerials;
    this.fields = new Map(Object.entries(fields || preset.defaultMapping));
  }

  setField(sourceKey, destinationHeader) {
    this.fields.set(sourceKey, String(destinationHeader ?? '').trim());
    return this;
  }

  getField(sourceKey) {
    return this.fields.get(sourceKey) ?? '';
  }

  getActiveEntries() {
    return Array.from(this.fields.entries()).filter(([, dest]) => dest && dest.trim().length > 0);
  }

  toObject() {
    return Object.fromEntries(this.fields.entries());
  }

  clone() {
    return new FieldMapping(this.destination, this.toObject(), this.explodeSerials);
  }
}

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and formats RFC 4180 CSV cells.
 * Optionally wraps long numeric-only serials to prevent Excel scientific notation truncation.
 */
export function sanitizeCsvCell(value, { excelSafe = false, isSerial = false } = {}) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (excelSafe && isSerial && /^\d{8,}$/.test(str)) {
    return `="${str}"`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export class CsvExporter {
  static buildRows(invoice, fieldMapping, { excelSafe = true } = {}) {
    const activeEntries = fieldMapping.getActiveEntries();
    const headers = activeEntries.map(([, dest]) => dest);
    const dataRows = [];

    for (const rawRow of invoice.rows) {
      const row = rawRow instanceof ProductRow ? rawRow : new ProductRow(rawRow);
      const lineTotal = Number((row.quantity * row.price).toFixed(2));

      const makeRecord = (serialValue, qtyValue) => {
        const sourceValues = {
          invoiceNumber: invoice.number,
          invoiceDate: invoice.date,
          supplier: invoice.supplier,
          productName: row.name,
          model: row.model,
          hsn: row.hsn,
          quantity: qtyValue,
          price: row.price,
          lineTotal: Number((qtyValue * row.price).toFixed(2)),
          serialNumber: serialValue,
        };
        return activeEntries.map(([srcKey]) => ({
          key: srcKey,
          value: sourceValues[srcKey] ?? '',
          isSerial: srcKey === 'serialNumber',
        }));
      };

      if (fieldMapping.explodeSerials && row.serials.length > 0) {
        const unitCount = Math.max(row.serials.length, row.quantity);
        for (let i = 0; i < unitCount; i++) {
          dataRows.push(makeRecord(row.serials[i] ?? '', 1));
        }
      } else {
        dataRows.push(makeRecord(row.serials.join('; '), row.quantity || 0));
      }
      void lineTotal;
    }

    const csvLines = [
      headers.map((h) => sanitizeCsvCell(h)).join(','),
      ...dataRows.map((record) =>
        record
          .map((cell) => sanitizeCsvCell(cell.value, { excelSafe, isSerial: cell.isSerial }))
          .join(',')
      ),
    ];

    return {
      headers,
      rows: dataRows.map((record) => record.map((c) => c.value)),
      csv: csvLines.join('\r\n'),
    };
  }

  static download(filename, csvContent, { includeBom = true } = {}) {
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.csv$/i, '') + '.csv';
    const payload = includeBom ? `\uFEFF${csvContent}` : csvContent;
    const blob = new Blob([payload], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', safeName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { filename: safeName, bytes: blob.size };
  }
}

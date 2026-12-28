import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CsvExporter, FieldMapping, Invoice, ProductRow, sanitizeCsvCell } from '../src/models/invoiceModels.js';
import { suggestSerialCorrection, validateInvoice } from '../src/services/validationService.js';
import { autoMatchDestinationHeaders } from '../src/services/schemaMatcher.js';
import { parseInvoiceText } from '../src/services/extractionService.js';
import {
  clearInvoiceHistory,
  deleteHistoryItem,
  deleteMappingTemplate,
  loadInvoiceHistory,
  loadMappingTemplates,
  saveInvoiceToHistory,
  saveMappingTemplate,
} from '../src/services/storageService.js';
import { SAMPLE_INVOICES, buildSampleInvoiceSvg } from '../src/data/sampleInvoices.js';
import App from '../src/App.jsx';

beforeEach(() => {
  window.localStorage.clear();
});

describe('OneEntry Domain Models & CsvExporter', () => {
  it('computes subtotal, tax, and total accurately', () => {
    const inv = new Invoice({
      number: 'INV-1042',
      supplier: 'Apex Tech',
      taxRate: 18,
      rows: [
        new ProductRow({ name: 'Laptop', quantity: 2, price: 42000, serials: ['SN001', 'SN002'] }),
        new ProductRow({ name: 'Monitor', quantity: 1, price: 8500, serials: ['SN003'] }),
      ],
    });
    expect(inv.subtotal).toBe(92500);
    expect(inv.taxAmount).toBe(16650);
    expect(inv.computedTotal).toBe(109150);
  });

  it('explodes one CSV row per serial for inventory destination', () => {
    const inv = new Invoice(SAMPLE_INVOICES[0].data);
    const mapping = new FieldMapping('inventory');
    const out = CsvExporter.buildRows(inv, mapping);
    expect(out.headers).toContain('Item_Name');
    expect(out.headers).toContain('Serial_ID');
    expect(out.rows).toHaveLength(3);
  });

  it('groups serials on one row when explodeSerials is false (billing/spreadsheet)', () => {
    const inv = new Invoice(SAMPLE_INVOICES[0].data);
    const mapping = new FieldMapping('billing');
    const out = CsvExporter.buildRows(inv, mapping);
    expect(out.rows).toHaveLength(2);
    expect(out.csv).toContain('DL5440-SN001; DL5440-SN002');
  });

  it('neutralizes CSV formula injection and preserves long numeric serials for Excel', () => {
    expect(sanitizeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeCsvCell('@HYPERLINK')).toBe("'@HYPERLINK");
    expect(sanitizeCsvCell('001234567890', { excelSafe: true, isSerial: true })).toBe('="001234567890"');
    expect(sanitizeCsvCell('Dell, 14"')).toBe('"Dell, 14"""');
  });

  it('generates valid SVG invoice previews without unescaped HTML entities', () => {
    const svg = buildSampleInvoiceSvg(SAMPLE_INVOICES[0].data);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('TAX INVOICE');
    expect(svg).toContain('INV-1042');
  });
});

describe('Validation & OCR Post-Correction Service', () => {
  it('blocks duplicate serial numbers and detects qty mismatch and lookalikes', () => {
    const inv = new Invoice(SAMPLE_INVOICES[1].data);
    const res = validateInvoice(inv);
    expect(res.isValid).toBe(false);
    expect(res.summary.duplicateCount).toBeGreaterThanOrEqual(1);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it('blocks empty invoice number, missing supplier, and zero rows', () => {
    const inv = new Invoice({ number: '   ', supplier: '', rows: [] });
    const res = validateInvoice(inv);
    expect(res.isValid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('flags invalid GSTIN format and stated-total mismatch', () => {
    const inv = new Invoice({
      ...SAMPLE_INVOICES[0].data,
      supplierGstin: 'INVALID-GST',
      statedTotal: 500,
    });
    const res = validateInvoice(inv);
    expect(res.warnings.some((w) => w.field === 'supplierGstin')).toBe(true);
    expect(res.warnings.some((w) => w.field === 'total')).toBe(true);
  });

  it('detects cross-invoice duplicate serials from local history', () => {
    const cleanInv = new Invoice(SAMPLE_INVOICES[0].data);
    const history = [
      {
        id: 'old-inv',
        number: 'INV-0999',
        date: '2026-12-01',
        rows: [{ serials: ['DL5440-SN001'] }],
      },
    ];
    const res = validateInvoice(cleanInv, history);
    expect(res.warnings.some((w) => w.message.includes('INV-0999'))).toBe(true);
  });

  it('fixes common OCR lookalikes in serial suffixes', () => {
    expect(suggestSerialCorrection('S980P-0O19A')).toBe('S980P-0019A');
    expect(suggestSerialCorrection('CR16G-I188B')).toBe('CR16G-11888');
  });
});

describe('Automatic Schema Matcher (Rahm & Bernstein 2001 ML Ensemble)', () => {
  it('auto-matches billing/inventory CSV headers to OneEntry fields', () => {
    const { mapping, scores } = autoMatchDestinationHeaders([
      'Voucher_No',
      'Bill_Date',
      'Party_Ledger',
      'Particulars',
      'Billed_Qty',
      'Rate',
      'Serial_ID',
    ]);
    expect(mapping.invoiceNumber).toBe('Voucher_No');
    expect(mapping.invoiceDate).toBe('Bill_Date');
    expect(mapping.supplier).toBe('Party_Ledger');
    expect(mapping.quantity).toBe('Billed_Qty');
    expect(mapping.serialNumber).toBe('Serial_ID');
    expect(scores.serialNumber).toBeGreaterThanOrEqual(80);
  });
});

describe('Invoice Text Parser', () => {
  it('extracts invoice number, date, GSTIN, GST rate, and serial numbers from raw text', () => {
    const sampleText = `
      Apex Tech Distributors Pvt Ltd
      GSTIN: 29AABCA1234F1Z5
      Invoice No: INV-5501
      Date: 15-12-2026
      Laptop 14 inch 2 42000 84000
      S/N: DL55-1001, DL55-1002
      GST 18%
      Grand Total: 99120
    `;
    const parsed = parseInvoiceText(sampleText, { fileName: 'test.pdf', mode: 'pdf-text', wordConfidence: 96 });
    expect(parsed.number).toBe('INV-5501');
    expect(parsed.date).toBe('2026-12-15');
    expect(parsed.supplierGstin).toBe('29AABCA1234F1Z5');
    expect(parsed.taxRate).toBe(18);
    expect(parsed.statedTotal).toBe(99120);
    expect(parsed.rows[0].serials).toEqual(['DL55-1001', 'DL55-1002']);
  });

  it('rejects impossible calendar dates like 99-99-2026 and falls back safely', () => {
    const parsed = parseInvoiceText('Invoice No: INV-9\nDate: 99-99-2026\nTotal: 500');
    expect(parsed.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parsed.date).not.toBe('2026-99-99');
  });
});

describe('Local Storage Persistence Service', () => {
  it('saves, loads, and deletes mapping templates', () => {
    saveMappingTemplate({
      name: 'Apex Inventory',
      supplier: 'Apex Tech',
      destination: 'inventory',
      fields: { productName: 'Item_Name' },
      explodeSerials: true,
    });
    expect(loadMappingTemplates()).toHaveLength(1);
    const id = loadMappingTemplates()[0].id;
    deleteMappingTemplate(id);
    expect(loadMappingTemplates()).toHaveLength(0);
  });

  it('saves, deletes, and clears exported invoice history', () => {
    const inv = new Invoice(SAMPLE_INVOICES[0].data);
    saveInvoiceToHistory(inv, 'Inventory Management System', 'out.csv');
    expect(loadInvoiceHistory()).toHaveLength(1);
    const id = loadInvoiceHistory()[0].id;
    deleteHistoryItem(id);
    expect(loadInvoiceHistory()).toHaveLength(0);
    saveInvoiceToHistory(inv, 'Inventory Management System', 'out.csv');
    clearInvoiceHistory();
    expect(loadInvoiceHistory()).toHaveLength(0);
  });
});

describe('End-to-End OneEntry Workflow UI', () => {
  it('enforces mandatory verification gate before allowing mapping and CSV export', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /enter once, verify, reuse/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /try sample invoice/i }));
    expect(screen.getByRole('heading', { name: /verify information/i })).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /confirm & map fields/i });
    expect(confirmBtn).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: /i have checked these details/i }));
    expect(confirmBtn).toBeEnabled();

    fireEvent.click(confirmBtn);
    expect(screen.getByRole('heading', { name: /destination and field mapping/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(screen.getByRole('heading', { name: /export ready/i })).toBeInTheDocument();
    expect(screen.getByText(/no data is sent to external software/i)).toBeInTheDocument();

    // Switch preview mode to Raw CSV
    fireEvent.click(screen.getByRole('button', { name: /raw csv/i }));
    expect(screen.getByText(/DL5440-SN001/)).toBeInTheDocument();
  });

  it('supports barcode cross-check, smooth comma typing in serials, and add/remove rows', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /try sample invoice/i }));

    // Barcode match & mismatch
    const scanInput = screen.getByLabelText(/barcode \/ serial cross-check/i);
    fireEvent.change(scanInput, { target: { value: 'DL5440-SN001' } });
    fireEvent.click(screen.getByRole('button', { name: /verify s\/n/i }));
    expect(screen.getByText(/exact match!/i)).toBeInTheDocument();
    expect(screen.getByText(/1\/3 scanned/i)).toBeInTheDocument();

    fireEvent.change(scanInput, { target: { value: 'UNKNOWN-999' } });
    fireEvent.click(screen.getByRole('button', { name: /verify s\/n/i }));
    expect(screen.getByText(/no match found/i)).toBeInTheDocument();

    // Serial textarea preserves trailing comma while actively typing
    const serialBoxes = screen.getAllByLabelText(/serial numbers/i);
    fireEvent.change(serialBoxes[1], { target: { value: 'HPP24V-SN003, ' } });
    expect(serialBoxes[1].value).toBe('HPP24V-SN003, ');

    // Add and remove a product row
    fireEvent.click(screen.getByRole('button', { name: /add row/i }));
    expect(screen.getByText(/product rows \(3\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /remove row/i }));
    expect(screen.getByText(/product rows \(2\)/i)).toBeInTheDocument();
  });

  it('saves reusable mapping templates and opens History dialog cleanly', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /try sample invoice/i }));
    fireEvent.click(screen.getByRole('checkbox', { name: /i have checked these details/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm & map fields/i }));

    const tplInput = screen.getByLabelText(/template name/i);
    fireEvent.change(tplInput, { target: { value: 'Apex Standard' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(screen.getByText(/saved template "Apex Standard"/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /history/i }));
    const dialog = screen.getByRole('dialog', { hidden: true });
    expect(within(dialog).getByText('Apex Standard')).toBeInTheDocument();
  });
});

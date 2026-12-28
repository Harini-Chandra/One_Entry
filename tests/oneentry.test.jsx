import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CsvExporter, FieldMapping, Invoice, ProductRow, sanitizeCsvCell } from '../src/models/invoiceModels.js';
import { suggestSerialCorrection, validateInvoice } from '../src/services/validationService.js';
import { autoMatchDestinationHeaders } from '../src/services/schemaMatcher.js';
import { parseInvoiceText } from '../src/services/extractionService.js';
import { SAMPLE_INVOICES } from '../src/data/sampleInvoices.js';
import App from '../src/App.jsx';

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
    expect(out.rows).toHaveLength(3); // 2 laptops + 1 monitor
  });

  it('neutralizes CSV formula injection and preserves long numeric serials for Excel', () => {
    expect(sanitizeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvCell('001234567890', { excelSafe: true, isSerial: true })).toBe('="001234567890"');
    expect(sanitizeCsvCell('Dell, 14"')).toBe('"Dell, 14"""');
  });
});

describe('Validation & OCR Post-Correction Service', () => {
  it('blocks duplicate serial numbers and detects qty mismatch and lookalikes', () => {
    const inv = new Invoice(SAMPLE_INVOICES[1].data); // validation demo sample
    const res = validateInvoice(inv);
    expect(res.isValid).toBe(false);
    expect(res.summary.duplicateCount).toBeGreaterThanOrEqual(1);
    expect(res.warnings.length).toBeGreaterThan(0);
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

describe('Automatic Schema Matcher (Rahm & Bernstein 2001)', () => {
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
  });
});

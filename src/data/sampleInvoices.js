/**
 * Clearly labelled sample computer sales & service invoices for prototype testing and demos.
 * Matches Slide 16 & Slide 17 mockups (e.g., INV-1042, Laptop 14 inch, Monitor 24 inch).
 */
export const SAMPLE_INVOICES = [
  {
    id: 'sample-inv-1042',
    label: 'Standard Hardware Purchase (INV-1042)',
    badge: 'Clean Sample',
    description: 'Matches the OneEntry presentation mockup: 2 laptops, 1 monitor with serial numbers.',
    data: {
      number: 'INV-1042',
      date: '2026-12-18',
      supplier: 'Apex Tech Distributors Pvt. Ltd.',
      supplierGstin: '29AABCA1234F1Z5',
      currency: 'INR',
      taxRate: 18,
      statedTotal: 109150,
      fileName: 'sample_invoice_INV-1042.pdf',
      extractionMode: 'sample',
      overallConfidence: 96,
      rows: [
        {
          id: 's1-r1',
          name: 'Laptop 14 inch',
          model: 'Dell Latitude 5440 i5/16GB/512GB',
          hsn: '8471',
          quantity: 2,
          price: 42000,
          serials: ['DL5440-SN001', 'DL5440-SN002'],
          confidence: { name: 99, model: 96, quantity: 99, price: 98, serials: 94 },
        },
        {
          id: 's1-r2',
          name: 'Monitor 24 inch',
          model: 'HP P24v G5 FHD IPS',
          hsn: '8528',
          quantity: 1,
          price: 8500,
          serials: ['HPP24V-SN003'],
          confidence: { name: 98, model: 97, quantity: 99, price: 97, serials: 92 },
        },
      ],
    },
  },
  {
    id: 'sample-inv-2089',
    label: 'Bulk IT Components (Needs Review)',
    badge: 'Validation Demo',
    description: 'Includes a duplicate serial number, qty/serial mismatch, and low-confidence OCR lookalikes to demonstrate mandatory verification.',
    data: {
      number: 'INV-2089',
      date: '2026-12-22',
      supplier: 'Metro Silicon Wholesale',
      supplierGstin: '27AADCM9988K1Z2',
      currency: 'INR',
      taxRate: 18,
      statedTotal: 34810,
      fileName: 'scan_metro_silicon_2089.jpg',
      extractionMode: 'sample',
      overallConfidence: 78,
      rows: [
        {
          id: 's2-r1',
          name: 'NVMe SSD 1TB',
          model: 'Samsung 980 Pro M.2',
          hsn: '8471',
          quantity: 3,
          price: 6500,
          serials: ['S980P-0O19A', 'S980P-0O19A'], // Duplicate + qty mismatch + O/0 lookalike!
          confidence: { name: 95, model: 91, quantity: 92, price: 89, serials: 61 },
        },
        {
          id: 's2-r2',
          name: 'DDR5 RAM 16GB',
          model: 'Crucial CT16G48C40U5',
          hsn: '8473',
          quantity: 2,
          price: 3800,
          serials: ['CR16G-I188B', 'CR16G-2299C'], // Ambiguous I/1/8/B lookalike
          confidence: { name: 93, model: 82, quantity: 96, price: 94, serials: 68 },
        },
        {
          id: 's2-r3',
          name: 'Wireless Keyboard & Mouse',
          model: 'Logitech MK270r',
          hsn: '8471',
          quantity: 2,
          price: 1450,
          serials: ['LG270-9910', 'LG270-9911'],
          confidence: { name: 97, model: 95, quantity: 98, price: 95, serials: 91 },
        },
      ],
    },
  },
  {
    id: 'sample-inv-3115',
    label: 'Office Networking & Printer Setup',
    badge: 'Clean Sample',
    description: 'Multi-category service & hardware purchase invoice for testing Inventory vs. Billing CSV mapping.',
    data: {
      number: 'INV-3115',
      date: '2026-12-26',
      supplier: 'CloudLink Systems India',
      supplierGstin: '33AAFCC4421R1Z9',
      currency: 'INR',
      taxRate: 18,
      statedTotal: 51330,
      fileName: 'cloudlink_invoice_3115.png',
      extractionMode: 'sample',
      overallConfidence: 93,
      rows: [
        {
          id: 's3-r1',
          name: 'LaserJet Multifunction Printer',
          model: 'HP LaserJet M233sdw',
          hsn: '8443',
          quantity: 1,
          price: 19500,
          serials: ['HPLJ233-44102X'],
          confidence: { name: 97, model: 94, quantity: 99, price: 96, serials: 89 },
        },
        {
          id: 's3-r2',
          name: 'Managed Gigabit Switch 24-Port',
          model: 'TP-Link TL-SG1024DE',
          hsn: '8517',
          quantity: 2,
          price: 8200,
          serials: ['TPL24-77801A', 'TPL24-77802B'],
          confidence: { name: 96, model: 92, quantity: 99, price: 95, serials: 90 },
        },
        {
          id: 's3-r3',
          name: 'Wi-Fi 6 Dual-Band Router',
          model: 'ASUS RT-AX55',
          hsn: '8517',
          quantity: 1,
          price: 7600,
          serials: ['ASAX55-61209Z'],
          confidence: { name: 95, model: 93, quantity: 99, price: 97, serials: 91 },
        },
      ],
    },
  },
];

/**
 * Generates a realistic downloadable SVG preview graphic for a sample invoice
 * so the Upload & Verify split-screen shows a visual invoice document.
 */
export function buildSampleInvoiceSvg(sampleData) {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const subtotal = sampleData.rows.reduce((sum, r) => sum + r.quantity * r.price, 0);
  const tax = Math.round((subtotal * (sampleData.taxRate || 0)) / 100);
  const total = subtotal + tax;

  const rowSvgs = sampleData.rows
    .map((r, i) => {
      const y = 215 + i * 64;
      const serialText = r.serials.join(', ');
      const shortModel = r.model.length > 34 ? `${r.model.slice(0, 33)}…` : r.model;
      const shortSerial = serialText.length > 38 ? `${serialText.slice(0, 37)}…` : serialText;
      return `
        <rect x="28" y="${y}" width="544" height="54" rx="4" fill="${i % 2 === 0 ? '#f8fafc' : '#ffffff'}" stroke="#e2e8f0"/>
        <text x="40" y="${y + 18}" font-family="Inter, sans-serif" font-size="11" font-weight="600" fill="#0f172a">${esc(r.name)}</text>
        <text x="40" y="${y + 33}" font-family="monospace" font-size="8.5" fill="#475569">${esc(shortModel)}</text>
        <text x="40" y="${y + 46}" font-family="monospace" font-size="8.5" fill="#1e40af">S/N: ${esc(shortSerial)}</text>
        <text x="402" y="${y + 30}" font-family="monospace" font-size="10.5" fill="#0f172a" text-anchor="end">${r.quantity}</text>
        <text x="480" y="${y + 30}" font-family="monospace" font-size="10.5" fill="#0f172a" text-anchor="end">${Number(r.price).toLocaleString('en-IN')}</text>
        <text x="558" y="${y + 30}" font-family="monospace" font-size="10.5" font-weight="600" fill="#0f172a" text-anchor="end">${(r.quantity * r.price).toLocaleString('en-IN')}</text>
      `;
    })
    .join('');

  const bottomY = 232 + sampleData.rows.length * 64;
  const height = Math.max(460, bottomY + 120);

  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 ${height}" width="600" height="${height}">
      <rect width="600" height="${height}" fill="#ffffff" rx="8"/>
      <rect width="600" height="8" fill="#1d4ed8" rx="4"/>
      <text x="28" y="48" font-family="Inter, sans-serif" font-size="19" font-weight="700" fill="#1e3a8a">TAX INVOICE</text>
      <text x="572" y="45" font-family="Inter, sans-serif" font-size="10" font-weight="600" fill="#d97706" text-anchor="end">LABELED SAMPLE DATA</text>
      <text x="28" y="76" font-family="Inter, sans-serif" font-size="12.5" font-weight="600" fill="#0f172a">${esc(sampleData.supplier)}</text>
      <text x="28" y="94" font-family="monospace" font-size="10" fill="#64748b">GSTIN: ${esc(sampleData.supplierGstin || 'N/A')}</text>

      <rect x="28" y="114" width="544" height="52" rx="6" fill="#eff6ff" stroke="#bfdbfe"/>
      <text x="42" y="135" font-family="Inter, sans-serif" font-size="9.5" fill="#1e40af" font-weight="600">INVOICE NUMBER</text>
      <text x="42" y="153" font-family="monospace" font-size="12" fill="#0f172a" font-weight="600">${esc(sampleData.number)}</text>
      <text x="240" y="135" font-family="Inter, sans-serif" font-size="9.5" fill="#1e40af" font-weight="600">INVOICE DATE</text>
      <text x="240" y="153" font-family="monospace" font-size="12" fill="#0f172a" font-weight="600">${esc(sampleData.date)}</text>
      <text x="440" y="135" font-family="Inter, sans-serif" font-size="9.5" fill="#1e40af" font-weight="600">CURRENCY</text>
      <text x="440" y="153" font-family="monospace" font-size="12" fill="#0f172a" font-weight="600">${esc(sampleData.currency || 'INR')}</text>

      <rect x="28" y="182" width="544" height="28" rx="4" fill="#1e293b"/>
      <text x="40" y="200" font-family="Inter, sans-serif" font-size="9.5" font-weight="600" fill="#ffffff">ITEM / MODEL / SERIALS</text>
      <text x="395" y="200" font-family="Inter, sans-serif" font-size="9.5" font-weight="600" fill="#ffffff" text-anchor="end">QTY</text>
      <text x="475" y="200" font-family="Inter, sans-serif" font-size="9.5" font-weight="600" fill="#ffffff" text-anchor="end">RATE</text>
      <text x="558" y="200" font-family="Inter, sans-serif" font-size="9.5" font-weight="600" fill="#ffffff" text-anchor="end">AMOUNT</text>

      ${rowSvgs}

      <line x1="340" y1="${bottomY}" x2="572" y2="${bottomY}" stroke="#cbd5e1"/>
      <text x="440" y="${bottomY + 22}" font-family="Inter, sans-serif" font-size="10.5" fill="#475569" text-anchor="end">Subtotal</text>
      <text x="558" y="${bottomY + 22}" font-family="monospace" font-size="10.5" fill="#0f172a" text-anchor="end">${subtotal.toLocaleString('en-IN')}</text>
      <text x="440" y="${bottomY + 42}" font-family="Inter, sans-serif" font-size="10.5" fill="#475569" text-anchor="end">GST (${sampleData.taxRate || 0}%)</text>
      <text x="558" y="${bottomY + 42}" font-family="monospace" font-size="10.5" fill="#0f172a" text-anchor="end">${tax.toLocaleString('en-IN')}</text>
      <rect x="340" y="${bottomY + 54}" width="232" height="32" rx="6" fill="#eff6ff" stroke="#1d4ed8"/>
      <text x="355" y="${bottomY + 74}" font-family="Inter, sans-serif" font-size="11.5" font-weight="700" fill="#1e3a8a">GRAND TOTAL</text>
      <text x="558" y="${bottomY + 74}" font-family="monospace" font-size="12" font-weight="700" fill="#1e3a8a" text-anchor="end">${total.toLocaleString('en-IN')}</text>
    </svg>
  `.trim();
}

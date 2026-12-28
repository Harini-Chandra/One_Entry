# OneEntry — Enter Once, Verify, Reuse

> **An Information Management and Data Transfer Platform for Reducing Repetitive Data Entry**
> Built strictly on the presentation stack (**React, JavaScript, HTML, Tailwind CSS, Vite, Browser File & Blob APIs, CSV**) with documented additions for real PDF/OCR extraction, open-source datasets, ML fine-tuning, CI/CD, and deployment.

---

## Features Implemented

- **6-Stage Guided Workflow:** Dashboard → Upload → Extract → **Mandatory Verify** → Destination & Field Map → Export Ready
- **Tiered Browser-Local Extraction (100% Private):**
  - Born-digital PDF text extraction first via `pdfjs-dist` (fast, near-zero OCR errors)
  - Client-side `Tesseract.js` WASM OCR fallback with progress & per-field confidence indicators
  - Clearly labelled realistic sample computer sales & service invoices (`INV-1042`, `INV-2089`, `INV-3115`)
- **Mandatory Hard-Gate Verification:**
  - Split-screen invoice preview with zoom alongside editable fields
  - Inline product editing, add/remove rows, HSN codes, GST/tax & stated total arithmetic reconciliation
  - Duplicate serial-number detection **within the invoice AND across local history**
  - `Quantity ≠ Serial Count` mismatch checks & OCR lookalike alerts (`O/0`, `I/1`, `S/5`, `B/8`) with **1-click Auto-Fix**
  - **USB HID Barcode / Serial Scanner Cross-Check** input bar
  - Export is strictly blocked until all blocking errors are fixed AND the user checks *"I have checked these details"*
- **Destination & ML-Assisted Field Mapping (Rahm & Bernstein 2001):**
  - 3 demo destination presets: *Inventory Management System*, *Billing / Accounting Software*, *Spreadsheet*
  - Client-side **hybrid ensemble schema matcher** using trained weights from `src/data/schema_matcher_model.json`
  - Paste target CSV headers to auto-map automatically with confidence scores
  - Save & reuse supplier-specific mapping templates in `localStorage`
- **Excel-Safe & Formula-Safe CSV Export:**
  - Neutralizes CSV formula injection (CWE-1236)
  - Preserves long numeric serial numbers & leading zeros in Excel
  - Optional UTF-8 BOM, one-row-per-serial explosion, copy to clipboard, and downloadable **Audit JSON** receipt
- **Zero Server Uploads:** All files, OCR, templates, and history remain 100% inside the user's browser.

---

## Project Structure

```text
OneEntry/
├── src/
│   ├── models/invoiceModels.js       # UML classes: Invoice, ProductRow, FieldMapping, CsvExporter
│   ├── data/
│   │   ├── sampleInvoices.js         # Sample computer invoices + SVG preview generator
│   │   └── schema_matcher_model.json # Trained ML ensemble weights & synonym lexicon
│   ├── services/
│   │   ├── extractionService.js      # pdfjs-dist text layer + Tesseract.js OCR + parser
│   │   ├── validationService.js      # Duplicate S/N, qty mismatch, GSTIN, math, OCR auto-fix
│   │   ├── schemaMatcher.js          # Rahm & Bernstein (2001) hybrid schema matcher
│   │   └── storageService.js         # localStorage templates & invoice history
│   ├── components/                   # Dashboard, Upload, Extract, Verify, Map, Export, HistoryDialog
│   ├── App.jsx
│   ├── main.jsx
│   └── index.css                     # Tailwind CSS v4 tokens & modern responsive styles
├── tests/
│   ├── setup.js
│   └── oneentry.test.jsx             # 9 unit & E2E workflow tests (Vitest)
├── datasets/                         # 4 clean datasets (SROIE, CORD-v2, Invoice OCR, Computer Benchmark)
│   ├── README.md
│   ├── cleaning_report.json
│   └── cleaned/
├── ml/                               # Reproducible Python ML pipeline + free Google Colab T4 notebook
│   ├── download_datasets.py
│   ├── clean_dataset.py
│   ├── train_field_classifier.py
│   ├── ocr_post_correct.py
│   ├── OneEntry_LayoutLMv3_SROIE_Colab.ipynb
│   ├── artifacts/
│   └── README.md
├── docs/
│   ├── OneEntry_Presentation_Updated.pptx
│   ├── COMPETITOR_ANALYSIS.md
│   └── SUGGESTIONS_AND_ROADMAP.md
├── .github/workflows/ci.yml          # GitHub Actions CI/CD (lint, test, build, ML check)
├── vercel.json
├── netlify.toml
└── firebase.json
```

---

## Quick Start

```bash
npm install
npm run dev       # Local dev server
npm run lint      # ESLint check
npm test          # Vitest suite (9/9 passing)
npm run build     # Production Vite build
```

---

## Real Measured Dataset & ML Results

| Task | Baseline | Tuned / Improved Model | Gain |
| :--- | :--- | :--- | :--- |
| 11-Class OCR Line Classifier (`n=893` test) | Regex: **61.70%** Acc / **65.04%** F1 | Word+Char TF-IDF + LinearSVC (5-fold CV): **93.73%** Acc / **94.22%** F1 | **+32.03 pp Acc** |
| Schema Field Matcher (Rahm & Bernstein, `n=285`) | Exact Match: **5.61%** Top-1 | Hybrid Ensemble (0.35/0.50/0.15): **69.82%** Top-1 / **95.79%** Top-3 | **+64.21 pp Top-1** |
| OCR Post-Correction (`n=380` glyph-noise pairs) | Raw: **0.79%** EM / **54.12%** CER | Context Rules: **99.74%** EM / **0.05%** CER | **+98.95 pp EM** |

See [ml/README.md](ml/README.md) and [datasets/README.md](datasets/README.md) for reproduction commands and the **free Google Colab T4 GPU LayoutLMv3 fine-tuning notebook**.

---

## Documentation & Analysis

- [Updated Presentation (PPTX)](docs/OneEntry_Presentation_Updated.pptx)
- [Competitive Analysis & Strategic Differentiation](docs/COMPETITOR_ANALYSIS.md)
- [Post-Project Suggestions & Roadmap](docs/SUGGESTIONS_AND_ROADMAP.md)
- [Dataset Attribution & Cleaning Report](datasets/README.md)
- [ML Pipeline & Colab Fine-Tuning Guide](ml/README.md)

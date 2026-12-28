# OneEntry Datasets

Compact, cleaned, open-source receipt & invoice annotation datasets plus a realistic **Computer Sales & Service** benchmark for **OneEntry** (~9.4 MB total, well under GitHub's 25 MB budget; image binaries intentionally excluded).

## Sources, Licenses & Citations

| Dataset | Raw Records | Clean Records | Source URL | License | Citation |
|---|---:|---:|---|---|---|
| **ICDAR 2019 SROIE** (`sroie_2019`) | 626 | 616 | https://github.com/zzzDavid/ICDAR-2019-SROIE (`data/box/*.csv`, `data/key/*.json`) | MIT (repo mirror) | Huang et al., *ICDAR 2019 Competition on Scanned Receipt OCR and Information Extraction* |
| **CORD-v2** (`cord_v2`) | 200 | 199 | https://huggingface.co/datasets/naver-clova-ix/cord-v2 (`validation` + `test` splits via HF Datasets Server API) | CC BY 4.0 | Park et al., *CORD: A Consolidated Receipt Dataset for Post-OCR Parsing* (NeurIPS 2019 Workshop) |
| **Invoice OCR JSON** (`invoice_ocr_json`) | 600 | 546 | https://huggingface.co/datasets/GokulRajaR/invoice-ocr-json (`train` 400 + `val` 100 + `test` 100) | CC BY-SA 4.0 | Gokul Raja (2025), GPT-4o mini structured JSON annotations of open-source synthetic invoices |
| **OneEntry Computer Invoices** (`oneentry_computer_invoices`) | 249 | 227 | Generated reproducibly by `ml/download_datasets.py` (`SEED=42`) | Project-owned / CC0 | Realistic Indian/global computer retail & service benchmark with intentional dirty/OCR test cases |

> **Note on CORD-v2 splits:** The Hugging Face `datasets-server` `/rows` API enforces a 300 MB random-access parquet scan limit, so the lightweight local download fetches the `validation` (100) and `test` (100) splits (199 after deduplication). The Google Colab notebook (`ml/OneEntry_LayoutLMv3_SROIE_Colab.ipynb`) loads the full 1,000-image `naver-clova-ix/cord-v2` dataset (800 train / 100 val / 100 test) directly via `datasets.load_dataset()`.

## Directory Structure

```text
datasets/
├── README.md
├── cleaning_report.json                  # Exact before/after cleaning statistics
├── raw/                                  # 5.2 MB total
│   ├── sroie_2019_annotations.jsonl      # 3.7 MB — 626 receipts (OCR lines + bboxes + GT entities)
│   ├── cord_v2_annotations.jsonl         # 504 KB — 200 receipts (word/line quads + semantic labels)
│   ├── invoice_ocr_json_sample.jsonl     # 784 KB — 600 B2B invoices (parsed from Python dict literals)
│   └── computer_invoices_raw.jsonl       # 295 KB — 249 invoices incl. dupes, nulls & dirty test cases
└── cleaned/                              # 4.3 MB total
    ├── sroie_clean.jsonl                 # 2.0 MB — 616 normalized, deduplicated receipts
    ├── cord_clean.jsonl                  # 335 KB — 199 cleaned CORD-v2 receipts
    ├── invoices_clean.jsonl              # 588 KB — 546 standardized B2B invoices
    ├── computer_invoices_clean.jsonl     # 308 KB — 227 cleaned invoices with validation flags
    ├── computer_invoices_clean.csv       # 137 KB — 596 flattened line items for spreadsheet audit
    ├── token_classification_lines.jsonl  # 452 KB — 5,979 deduplicated 11-class OCR lines
    ├── train.jsonl                       # 317 KB — 4,185 lines (70% stratified split)
    ├── val.jsonl                         #  68 KB —   901 lines (15% stratified split)
    ├── test.jsonl                        #  68 KB —   893 lines (15% stratified split)
    ├── schema_matching_pairs.jsonl       #  18 KB — 285 messy headers -> 14 canonical fields
    └── ocr_correction_benchmark.jsonl    #  32 KB — 380 clean-vs-noisy OCR test pairs
```

## Cleaning & Validation Steps (`ml/clean_dataset.py`)

Exact measured cleaning statistics from `datasets/cleaning_report.json`:

| Dataset | Raw | Clean | Key Cleaning Actions |
|---|---:|---:|---|
| `sroie_2019` | 626 | 616 | Normalized 476 dates to ISO `YYYY-MM-DD`; dropped 6 exact duplicates, 2 near-duplicates, 1 missing required field, 1 invalid total |
| `cord_v2` | 200 | 199 | Stripped OCR edge noise & collapsed whitespace; dropped 1 exact duplicate |
| `invoice_ocr_json` | 600 | 546 | Parsed single-quoted Python dict strings safely via `ast.literal_eval`; standardized heterogeneous field names (`invoice_no`/`invoice_number`, `qty`/`quantity`, `net_price`/`unit_price`); normalized 462 dates; dropped 30 duplicates, 16 missing required, 8 no valid items; flagged 60 invoices with arithmetic mismatches vs 486 valid |
| `computer_invoices` | 249 | 227 | Normalized 246 dates, `Rs.` currency strings, whitespace, and GSTINs; dropped 5 exact duplicates, 2 null/empty records, 1 invalid item record; **retained and flagged** 52 intentional dirty cases for validation benchmarking (13 duplicate serial numbers, 13 serial-count mismatches vs `qty`, 13 line arithmetic mismatches, 13 grand-total mismatches) and 175 fully valid invoices |

> **Why keep flagged dirty invoices in `computer_invoices_clean.jsonl`?** Each record has a structured `validation` object (`valid`, `flags`, `duplicate_serials`, `computed_subtotal`, `expected_grand_total`, `grand_total_ok`) so OneEntry's UI and QA tests can verify anomaly detection on real-looking dirty records (filter by `validation.valid == true` for clean-only training).

## Key Schemas

### `computer_invoices_clean.csv` (flattened line items, 596 rows)
`doc_id`, `invoice_no`, `invoice_date`, `supplier_name`, `supplier_gstin`, `buyer_name`, `line_no`, `category`, `brand`, `product_name`, `model_code`, `qty`, `unit_price`, `gst_rate_pct`, `line_total`, `serial_numbers` (`;`-delimited), `warranty_months`, `invoice_grand_total`, `arithmetic_ok`, `serial_count_ok`, `validation_flags`.

### `token_classification_lines.jsonl` (5,979 unique lines, 11 classes)
Each JSON line contains `{"text": "...", "label": "...", "source": "..."}`:
- **Sources:** `sroie_2019` (1,917), `invoice_ocr_json` (1,916), `oneentry_computer` (1,251), `cord_v2` (895).
- **Classes (11):** `DATE` (650), `INVOICE_NO` (572), `MODEL` (112), `OTHER` (650), `PRICE` (650), `PRODUCT` (650), `QTY` (220), `SERIAL_NO` (650), `SUPPLIER` (525), `TAX_GST` (650), `TOTAL` (650).
- **Leakage guarantee:** Deduplicated on lowercased/whitespace-normalized `text` before deterministic stratified 70 / 15 / 15 splitting (`train`/`test` text overlap = `0`).

### `schema_matching_pairs.jsonl` (285 pairs → 14 canonical fields)
`{"source_header": "Inv #", "target_field": "invoice_no"}` covering `invoice_no`, `invoice_date`, `supplier_name`, `supplier_gstin`, `product_name`, `model_code`, `qty`, `unit_price`, `serial_no`, `line_total`, `tax_gst`, `grand_total`, `warranty_months`, and `buyer_name`.

### `ocr_correction_benchmark.jsonl` (380 pairs)
`{"field_type": "serial_no|amount|date|invoice_no|gstin", "noisy_ocr": "...", "ground_truth": "..."}` — controlled synthetic OCR glyph-confusion benchmark (`O/Q↔0`, `I/l/|↔1`, `S↔5`, `B↔8`, `Z↔2`, `G↔6`, currency/separator quirks) derived from real & computer-invoice ground truth.

## Reproducing

```bash
python3 ml/download_datasets.py   # Downloads SROIE/CORD/Invoice-OCR-JSON + generates computer benchmark
python3 ml/clean_dataset.py       # Cleans, validates, splits, writes datasets/cleaning_report.json
```

## Limitations & Transparency

- `invoice_ocr_json` records are synthetic/anonymized and auto-annotated via GPT-4o mini, so a small fraction contain arithmetic inconsistencies (explicitly flagged in `arithmetic_ok`).
- `oneentry_computer_invoices` is a domain-authored synthetic benchmark (no real customer PII) designed to cover hardware serial tracking, Indian GSTIN formats, and OCR failure modes missing from public retail-receipt datasets.
- `ocr_correction_benchmark.jsonl` specifically measures recovery on *glyph-substitution and formatting confusions*, not unconstrained wild-scan character drops/insertions.

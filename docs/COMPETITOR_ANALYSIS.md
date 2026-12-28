# OneEntry Competitive Analysis & Strategic Feedback

> **Data note:** Pricing ranges and plan limits reflect published industry tiers and benchmarks as of late 2026; always verify live vendor pricing pages before purchasing decisions.

---

## 1. Executive Comparison Matrix

| Tool / Platform | Category | Target User | Cost Barrier | Serial-Number Validation & Dedupe | Mandatory Human Gate | Reusable Mapping & Templates | Privacy Model | Lock-In vs Side-by-Side |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **OneEntry (This Project)** | Staging & Transfer Web App | SMBs (computer/IT hardware shops) | **Free / OSS** (browser-local) | **Built-in**: in-invoice + cross-invoice history dedupe, qty-vs-serial check, OCR lookalike auto-fix, USB barcode cross-check | **Mandatory hard gate** (blocks export until confirmed & error-free) | **Built-in**: visual mapping, Rahm & Bernstein auto-matcher, saved templates | **100% browser-local** (zero server uploads) | **Zero lock-in** — works alongside existing software via Excel-safe CSV |
| **Rossum** | Enterprise AP/IDP | Large AP departments | Very high (~$18k+/yr annual contract) | Duplicate *invoice* check only | Configurable validation UI | Yes — custom schemas | Cloud SaaS | High ERP coupling (SAP/Coupa/NetSuite) |
| **Nanonets** | Commercial OCR/AP | Mid-market & enterprise ops | Credits/blocks (~$0.02–$0.30/block) | Custom field capture; no S/N registry | Configurable approvals | Trainable models & workflows | Cloud SaaS | Medium (ERP/AP connectors) |
| **Docparser** | Commercial PDF Parser | SMB–Mid-market ops | ~$32.50–$159+/mo tiered | Rule-based; no S/N dedupe | No mandatory review gate | Strong zonal rules (technical setup) | Cloud SaaS | Low (CSV/Sheets/Webhook) |
| **Veryfi** | Commercial OCR API + SDK | Developers, mid-market AP | ~$500/mo Starter min (~$0.16/invoice) | Duplicate *doc* detection only | API-first (build your own UI) | Fixed schema + API custom fields | Cloud API | Medium (API dependency) |
| **Mindee / Docsumo / Klippa** | Commercial IDP/AP | Developers & mid-market | Freemium to custom volume contracts | Line-items/totals; weak S/N lifecycle | Optional / dev-built | Custom templates | Cloud SaaS | Medium |
| **AWS Textract / Google Doc AI / Azure Doc Intel** | Cloud OCR APIs | Engineering teams | ~$0.01/page raw + heavy engineering cost | Raw tables/KV only | None turnkey | Dev builds mapper | Cloud region | Cloud vendor dependency |
| **Tesseract / PaddleOCR / Invoice2Data** | Open-Source OCR | Developers / researchers | Free (Apache/MIT) + dev time | None built in | None | Regex YAML (brittle) or none | Local / Self-hosted | Zero lock-in |
| **LayoutLMv3 / Donut** | Open-Source Document AI | ML engineers | Free weights (verify NC license on LayoutLMv3!) | Needs fine-tuning + deterministic checks | None | Needs post-processing | Local / GPU infra | Low |
| **TallyPrime / Zoho / Vyapar / QuickBooks** | SMB Accounting / ERP | Small shops & accountants | Free tier to annual license | Post-entry serial tracking (varies) | Manual voucher entry | Fixed rigid import schema | Desktop or Cloud SaaS | **High lock-in** (system of record) |
| **Excel / Google Sheets** | Spreadsheets | General SMB fallback | Free–Low | **High error risk** (strips leading zeros, scientific notation) | None | Manual copy-paste | Local / Cloud | Zero lock-in |

---

## 2. Key Gaps in Existing Apps & Websites

1. **No serial-number-first staging workflow for hardware SMBs:** Commercial AP tools check invoice totals and duplicate invoice IDs — not 12–20 character alphanumeric hardware serial numbers where one `O↔0` or `I↔1` error breaks warranty claims and RMA history.
2. **Missing mandatory human-in-the-loop gate:** Enterprise IDP chases straight-through processing; cloud APIs ship no UI; spreadsheets allow silent paste errors. Small shops need a fast, **forced 30-second verification checkpoint**.
3. **The "Replace vs. Coexist" trap:** TallyPrime, Vyapar, Zoho Books, and QuickBooks require migrating your whole business into them. Shops already committed to legacy billing software lack a universal clean-CSV staging companion.
4. **Price–complexity chasm & privacy risk:** Enterprise tools cost thousands/year; APIs require engineering; SMBs hesitate to upload purchase prices, margins, and vendor GSTINs to third-party clouds.
5. **Silent Excel CSV corruption:** Opening standard CSVs in Excel silently truncates long numeric serials/IMEIs (`1.23E+14`) and strips leading zeros.

---

## 3. How OneEntry Proceeds Better Than Existing Solutions

Implemented right now in this codebase:
- **Tiered Browser-Local Extraction:** Reads **born-digital PDF text layers first** (`pdfjs-dist`, near-100% character accuracy, zero OCR noise) and falls back to **Tesseract.js client-side OCR** for scans/photos with per-field confidence indicators.
- **Serial-Number Guardrails:** Flags in-invoice duplicates, **cross-invoice duplicates from local history**, `quantity ≠ serial count` mismatches, and ambiguous OCR lookalikes (`O/0`, `I/1/l`, `S/5`, `B/8`) with **1-click Auto-Fix**.
- **USB HID Barcode / Serial Cross-Check:** Scan the physical laptop/monitor box barcode directly into Verify to match exact serials against the invoice with green checkmarks.
- **Mandatory Verification Gate:** Blocks Mapping & Export completely until all blocking errors are fixed AND the user explicitly checks *"I have checked these details"*.
- **Rahm & Bernstein (2001) Automatic Schema Matching + Reusable Templates:** Paste target CSV headers from Tally/Zoho/Inventory to auto-map fields with confidence scores, and save supplier-specific templates in `localStorage`.
- **Excel-Safe & Formula-Safe CSV Export:** Neutralizes CSV formula injection (CWE-1236), includes optional UTF-8 BOM, wraps long numeric serials so Excel never truncates them, and exports an optional **Audit JSON** snapshot.
- **100% Local Privacy:** Invoices never leave the user's device.

---

## 4. Prioritized Next Steps to Stay Ahead

1. **Camera-based Barcode Scanning (`BarcodeDetector` / ZXing WASM):** Complement USB HID scanners on phones/tablets.
2. **Full Indian GST / HSN Pack:** Checksum validation for 15-char GSTINs and automatic CGST+SGST vs. IGST state-code checking.
3. **Optional Opt-In Cloud Sync (Firebase Auth + Firestore):** Keep Core free & 100% local, offer Pro multi-device history & manager approvals only for shops that request it.
4. **Commercial-Safe Fine-Tuned Hybrid Model:** Use MIT/Apache-licensed **Donut / PaddleOCR** alongside deterministic validation after evaluating `microsoft/layoutlmv3-base` in the provided Google Colab notebook (note: verify non-commercial checkpoint licensing before monetization!).
5. **5-Shop Real-World Pilot:** Benchmark 30–50 anonymized computer-shop invoices comparing manual typing time & serial CER vs. OneEntry.

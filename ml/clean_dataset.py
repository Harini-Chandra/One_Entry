#!/usr/bin/env python3
"""
Reproducible data cleaning, normalization, validation, deduplication, and
stratified train/val/test splitting pipeline for OneEntry.

Reads raw datasets from `datasets/raw/`:
  - sroie_2019_annotations.jsonl      (ICDAR 2019 SROIE, 626 real receipts)
  - cord_v2_annotations.jsonl         (CORD-v2, 200 real receipts)
  - invoice_ocr_json_sample.jsonl     (GokulRajaR/invoice-ocr-json, 600 invoices)
  - computer_invoices_raw.jsonl       (OneEntry Computer Sales & Service benchmark)

Writes cleaned datasets to `datasets/cleaned/`:
  - sroie_clean.jsonl
  - cord_clean.jsonl
  - invoices_clean.jsonl
  - computer_invoices_clean.jsonl
  - computer_invoices_clean.csv
  - token_classification_lines.jsonl
  - schema_matching_pairs.jsonl
  - ocr_correction_benchmark.jsonl
  - train.jsonl / val.jsonl / test.jsonl   (leak-free stratified 70/15/15 split)

Writes full cleaning statistics to `datasets/cleaning_report.json`.
"""

from __future__ import annotations

import csv
import hashlib
import json
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = REPO_ROOT / "datasets" / "raw"
CLEANED_DIR = REPO_ROOT / "datasets" / "cleaned"
CLEANED_DIR.mkdir(parents=True, exist_ok=True)
REPORT_PATH = REPO_ROOT / "datasets" / "cleaning_report.json"

sys.path.insert(0, str(REPO_ROOT / "ml"))
from ocr_post_correct import (
    correct_date,
    correct_gstin,
    correct_invoice_no,
    correct_numeric_amount,
    parse_amount_float,
    strip_ocr_edge_noise,
    validate_and_reconcile_invoice,
)

SEED = 42


def sha256_norm(text: str) -> str:
    norm = re.sub(r"\s+", " ", text.lower().strip())
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    with path.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def read_jsonl(path: Path) -> tuple[list[dict[str, Any]], int]:
    rows: list[dict[str, Any]] = []
    malformed = 0
    with path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            s = line.strip()
            if not s:
                continue
            try:
                rows.append(json.loads(s))
            except json.JSONDecodeError:
                malformed += 1
    return rows, malformed


def clean_sroie() -> tuple[list[dict[str, Any]], dict[str, Any]]:
    raw_rows, malformed_json = read_jsonl(RAW_DIR / "sroie_2019_annotations.jsonl")
    seen_exact: set[str] = set()
    seen_near: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    stats = Counter()
    stats["raw_records"] = len(raw_rows)
    stats["malformed_json"] = malformed_json

    for rec in raw_rows:
        ent = rec.get("entities") or {}
        company = strip_ocr_edge_noise(ent.get("company", ""))
        raw_date = strip_ocr_edge_noise(ent.get("date", ""))
        address = strip_ocr_edge_noise(ent.get("address", ""))
        raw_total = strip_ocr_edge_noise(ent.get("total", ""))

        if not company or not raw_total:
            stats["dropped_missing_required"] += 1
            continue

        norm_date = correct_date(raw_date, prefer_dmy=True)
        total_val = parse_amount_float(raw_total, default=None)
        if total_val is None or total_val <= 0:
            stats["dropped_invalid_total"] += 1
            continue

        if raw_date and re.match(r"^\d{4}-\d{2}-\d{2}$", norm_date):
            stats["dates_normalized_iso"] += 1

        # Exact hash over key fields
        exact_sig = sha256_norm(f"{company}|{raw_date}|{address}|{total_val:.2f}")
        if exact_sig in seen_exact:
            stats["dropped_exact_duplicate"] += 1
            continue
        seen_exact.add(exact_sig)

        # Near-duplicate signature: company + normalized date + total
        near_sig = sha256_norm(f"{re.sub(r'[^a-z0-9]', '', company.lower())}|{norm_date}|{total_val:.2f}")
        if near_sig in seen_near:
            stats["dropped_near_duplicate"] += 1
            continue
        seen_near.add(near_sig)

        clean_lines = []
        for ln in rec.get("lines", []):
            txt = strip_ocr_edge_noise(ln.get("text", ""))
            if not txt:
                continue
            bbox = ln.get("bbox", [0, 0, 0, 0])
            clean_lines.append({"text": txt, "bbox": bbox})

        cleaned.append(
            {
                "source": "icdar_2019_sroie",
                "doc_id": rec["doc_id"],
                "supplier_name": company,
                "invoice_date": norm_date,
                "invoice_date_raw": raw_date,
                "address": address,
                "grand_total": round(total_val, 2),
                "line_count": len(clean_lines),
                "lines": clean_lines,
            }
        )

    stats["kept_clean_records"] = len(cleaned)
    write_jsonl(CLEANED_DIR / "sroie_clean.jsonl", cleaned)
    return cleaned, dict(stats)


def clean_cord() -> tuple[list[dict[str, Any]], dict[str, Any]]:
    raw_rows, malformed_json = read_jsonl(RAW_DIR / "cord_v2_annotations.jsonl")
    seen_sig: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    stats = Counter()
    stats["raw_records"] = len(raw_rows)
    stats["malformed_json"] = malformed_json

    for rec in raw_rows:
        valid_lines = rec.get("valid_line") or []
        if not valid_lines:
            stats["dropped_empty_lines"] += 1
            continue

        clean_lines = []
        full_tokens = []
        for vl in valid_lines:
            cat = str(vl.get("category", "")).strip()
            words = vl.get("words") or []
            text = strip_ocr_edge_noise(" ".join(str(w.get("text", "")) for w in words))
            if not text:
                continue
            xs = [w["bbox"][0] for w in words if len(w.get("bbox", [])) == 4]
            ys = [w["bbox"][1] for w in words if len(w.get("bbox", [])) == 4]
            x2s = [w["bbox"][2] for w in words if len(w.get("bbox", [])) == 4]
            y2s = [w["bbox"][3] for w in words if len(w.get("bbox", [])) == 4]
            bbox = [min(xs), min(ys), max(x2s), max(y2s)] if xs else [0, 0, 0, 0]
            clean_lines.append(
                {
                    "category": cat,
                    "text": text,
                    "bbox": bbox,
                    "is_key": any(w.get("is_key") for w in words),
                }
            )
            full_tokens.append(text)

        if not clean_lines:
            stats["dropped_empty_lines"] += 1
            continue

        sig = sha256_norm(" ".join(full_tokens[:40]))
        if sig in seen_sig:
            stats["dropped_exact_duplicate"] += 1
            continue
        seen_sig.add(sig)

        cleaned.append(
            {
                "source": "cord_v2",
                "doc_id": rec["doc_id"],
                "orig_split": rec.get("split", ""),
                "image_size": rec.get("image_size", {}),
                "line_count": len(clean_lines),
                "lines": clean_lines,
                "gt_parse": rec.get("gt_parse", {}),
            }
        )

    stats["kept_clean_records"] = len(cleaned)
    write_jsonl(CLEANED_DIR / "cord_clean.jsonl", cleaned)
    return cleaned, dict(stats)


def _pick(d: dict[str, Any], keys: list[str], default: Any = "") -> Any:
    for k in keys:
        if k in d and d[k] not in (None, "", []):
            return d[k]
    return default


def clean_invoice_ocr_json() -> tuple[list[dict[str, Any]], dict[str, Any]]:
    raw_rows, malformed_json = read_jsonl(RAW_DIR / "invoice_ocr_json_sample.jsonl")
    seen_exact: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    stats = Counter()
    stats["raw_records"] = len(raw_rows)
    stats["malformed_json"] = malformed_json

    for rec in raw_rows:
        d = rec.get("data")
        if not isinstance(d, dict) or "_raw_malformed" in d:
            stats["dropped_corrupted_payload"] += 1
            continue

        inv_no = strip_ocr_edge_noise(str(_pick(d, ["invoice_no", "invoice_number", "inv_no", "number"])))
        raw_date = strip_ocr_edge_noise(str(_pick(d, ["date_of_issue", "invoice_date", "date", "issue_date"])))
        norm_date = correct_date(raw_date, prefer_dmy=False)

        seller = d.get("seller") if isinstance(d.get("seller"), dict) else {}
        supplier_name = strip_ocr_edge_noise(str(_pick(seller, ["name", "company"], _pick(d, ["vendor_name", "supplier_name"]))))
        supplier_tax_id = strip_ocr_edge_noise(str(_pick(seller, ["tax_id", "vat_id"], "")))

        if not inv_no and not supplier_name:
            stats["dropped_missing_required"] += 1
            continue

        raw_items = d.get("items") if isinstance(d.get("items"), list) else []
        norm_items = []
        for idx, it in enumerate(raw_items, 1):
            if not isinstance(it, dict):
                continue
            desc = strip_ocr_edge_noise(str(_pick(it, ["description", "item", "name", "product"])))
            qty = parse_amount_float(_pick(it, ["quantity", "qty"], 1), default=None)
            unit_price = parse_amount_float(_pick(it, ["net_price", "unit_price", "price"], None), default=None)
            line_total = parse_amount_float(_pick(it, ["net_worth", "total", "amount", "line_total"], None), default=None)
            gross = parse_amount_float(_pick(it, ["gross_worth", "gross_total"], None), default=None)
            vat_pct = parse_amount_float(_pick(it, ["vat_percent", "tax_rate", "vat"], None), default=None)
            if not desc or qty is None or qty <= 0:
                continue
            if unit_price is None and line_total is not None:
                unit_price = round(line_total / qty, 2)
            if line_total is None and unit_price is not None:
                line_total = round(qty * unit_price, 2)
            if unit_price is None or unit_price < 0:
                continue
            norm_items.append(
                {
                    "line_no": idx,
                    "description": desc,
                    "qty": qty,
                    "unit_price": round(unit_price, 2),
                    "line_total": round(line_total if line_total is not None else qty * unit_price, 2),
                    "gross_worth": round(gross, 2) if gross is not None else None,
                    "vat_percent": vat_pct,
                }
            )

        if not norm_items:
            stats["dropped_no_valid_items"] += 1
            continue

        summary = d.get("summary") if isinstance(d.get("summary"), dict) else {}
        subtotal = parse_amount_float(_pick(summary, ["net_worth", "subtotal"], _pick(d, ["subtotal"], None)), default=None)
        tax_total = parse_amount_float(_pick(summary, ["vat", "tax", "tax_total"], _pick(d, ["tax", "vat"], None)), default=None)
        grand_total = parse_amount_float(
            _pick(summary, ["gross_worth", "total"], _pick(d, ["total_due", "total", "grand_total"], None)),
            default=None,
        )
        if subtotal is None:
            subtotal = round(sum(it["line_total"] for it in norm_items), 2)
        if grand_total is None:
            grand_total = round(subtotal + (tax_total or 0.0), 2)

        sig = sha256_norm(f"{inv_no}|{supplier_name}|{norm_date}|{grand_total:.2f}")
        if sig in seen_exact:
            stats["dropped_exact_duplicate"] += 1
            continue
        seen_exact.add(sig)

        if raw_date and re.match(r"^\d{4}-\d{2}-\d{2}$", norm_date):
            stats["dates_normalized_iso"] += 1

        arith_ok = all(abs(it["qty"] * it["unit_price"] - it["line_total"]) <= 0.10 for it in norm_items)
        if arith_ok:
            stats["arithmetic_valid_invoices"] += 1
        else:
            stats["arithmetic_mismatch_invoices"] += 1

        cleaned.append(
            {
                "source": "invoice_ocr_json",
                "doc_id": rec["doc_id"],
                "invoice_no": correct_invoice_no(inv_no) if inv_no else "",
                "invoice_date": norm_date,
                "invoice_date_raw": raw_date,
                "supplier_name": supplier_name,
                "supplier_tax_id": supplier_tax_id,
                "items": norm_items,
                "subtotal": round(subtotal, 2),
                "tax_total": round(tax_total, 2) if tax_total is not None else 0.0,
                "grand_total": round(grand_total, 2),
                "arithmetic_ok": arith_ok,
            }
        )

    stats["kept_clean_records"] = len(cleaned)
    write_jsonl(CLEANED_DIR / "invoices_clean.jsonl", cleaned)
    return cleaned, dict(stats)


def clean_computer_invoices() -> tuple[list[dict[str, Any]], dict[str, Any]]:
    raw_rows, malformed_json = read_jsonl(RAW_DIR / "computer_invoices_raw.jsonl")
    seen_sig: set[str] = set()
    seen_serials: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    csv_rows: list[dict[str, Any]] = []
    stats = Counter()
    stats["raw_records"] = len(raw_rows)
    stats["malformed_json"] = malformed_json

    for rec in raw_rows:
        inv_no_raw = rec.get("invoice_no")
        supplier_raw = rec.get("supplier_name")
        items = rec.get("items") or []

        if not inv_no_raw or not str(inv_no_raw).strip() or not supplier_raw or not str(supplier_raw).strip() or not items:
            stats["dropped_null_or_empty"] += 1
            continue

        # Validate non-negative / non-empty items
        clean_items = []
        for it in items:
            pname = strip_ocr_edge_noise(it.get("product_name", ""))
            qty = parse_amount_float(it.get("qty"), default=0.0) or 0.0
            up = parse_amount_float(it.get("unit_price"), default=-1.0)
            lt = parse_amount_float(it.get("line_total"), default=-1.0)
            if not pname or qty <= 0 or up is None or up < 0 or lt is None or lt < 0:
                continue
            clean_items.append(
                {
                    **it,
                    "product_name": pname,
                    "qty": int(round(qty)),
                    "unit_price": round(up, 2),
                    "line_total": round(lt, 2),
                    "serial_numbers": [strip_ocr_edge_noise(s) for s in it.get("serial_numbers", []) if str(s).strip()],
                }
            )
        if not clean_items:
            stats["dropped_invalid_items"] += 1
            continue

        inv_no = correct_invoice_no(str(inv_no_raw))
        supplier = strip_ocr_edge_noise(str(supplier_raw))
        gstin = correct_gstin(str(rec.get("supplier_gstin", "")))
        raw_date = str(rec.get("invoice_date_raw", ""))
        norm_date = correct_date(raw_date, prefer_dmy=not re.match(r"^\d{2}/\d{2}/\d{4}$", raw_date))
        # Use exact GT date verification flag (remember ambiguous MM/DD vs DD/MM)
        gt_date = rec.get("invoice_date_gt", "")
        if gt_date and re.match(r"^\d{4}-\d{2}-\d{2}$", norm_date):
            stats["dates_normalized_iso"] += 1

        grand_val = parse_amount_float(rec.get("grand_total"), default=None)
        if grand_val is None or grand_val <= 0:
            stats["dropped_invalid_total"] += 1
            continue

        sig = sha256_norm(f"{inv_no}|{supplier}|{gt_date}|{grand_val:.2f}")
        if sig in seen_sig:
            stats["dropped_exact_duplicate"] += 1
            continue
        seen_sig.add(sig)

        subtotal_val = parse_amount_float(rec.get("subtotal"), default=sum(it["line_total"] for it in clean_items)) or 0.0
        tax_val = parse_amount_float(rec.get("tax_total"), default=round(subtotal_val * 0.18, 2)) or 0.0

        normalized_rec = {
            "source": "oneentry_computer_invoices",
            "doc_id": rec["doc_id"],
            "invoice_no": inv_no,
            "invoice_date": gt_date or norm_date,
            "invoice_date_raw": raw_date,
            "supplier_name": supplier,
            "supplier_gstin": gstin,
            "supplier_city": strip_ocr_edge_noise(rec.get("supplier_city", "")),
            "buyer_name": strip_ocr_edge_noise(rec.get("buyer_name", "")),
            "currency": rec.get("currency", "INR"),
            "items": clean_items,
            "subtotal": round(subtotal_val, 2),
            "tax_total": round(tax_val, 2),
            "grand_total": round(grand_val, 2),
            "is_dirty_case": bool(rec.get("is_dirty_case", False)),
            "injected_issues": rec.get("injected_issues", []),
        }

        validation = validate_and_reconcile_invoice(normalized_rec, seen_serials=seen_serials)
        normalized_rec["validation"] = {
            "valid": validation["valid"],
            "flags": validation["flags"],
            "duplicate_serials": validation["duplicate_serials"],
            "computed_subtotal": validation["computed_subtotal"],
            "expected_grand_total": validation["expected_grand_total"],
            "grand_total_ok": validation["grand_total_ok"],
        }

        if validation["valid"]:
            stats["validation_passed"] += 1
        else:
            stats["validation_flagged"] += 1
            for fl in validation["flags"]:
                stats[f"flag_{fl}"] += 1

        cleaned.append(normalized_rec)

        for it, lc in zip(clean_items, validation["line_checks"]):
            csv_rows.append(
                {
                    "doc_id": normalized_rec["doc_id"],
                    "invoice_no": inv_no,
                    "invoice_date": normalized_rec["invoice_date"],
                    "supplier_name": supplier,
                    "supplier_gstin": gstin,
                    "buyer_name": normalized_rec["buyer_name"],
                    "line_no": it["line_no"],
                    "category": it["category"],
                    "brand": it["brand"],
                    "product_name": it["product_name"],
                    "model_code": it["model_code"],
                    "qty": it["qty"],
                    "unit_price": it["unit_price"],
                    "gst_rate_pct": it.get("gst_rate_pct", 18),
                    "line_total": it["line_total"],
                    "serial_numbers": ";".join(lc["cleaned_serials"]),
                    "warranty_months": it.get("warranty_months", 0),
                    "invoice_grand_total": normalized_rec["grand_total"],
                    "arithmetic_ok": lc["arithmetic_ok"],
                    "serial_count_ok": lc["serial_count_ok"],
                    "validation_flags": "|".join(validation["flags"]),
                }
            )

    stats["kept_clean_records"] = len(cleaned)
    stats["total_line_items_csv"] = len(csv_rows)
    write_jsonl(CLEANED_DIR / "computer_invoices_clean.jsonl", cleaned)

    csv_path = CLEANED_DIR / "computer_invoices_clean.csv"
    if csv_rows:
        with csv_path.open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(csv_rows[0].keys()))
            writer.writeheader()
            writer.writerows(csv_rows)

    return cleaned, dict(stats)


def build_token_classification_dataset(
    sroie: list[dict[str, Any]],
    cord: list[dict[str, Any]],
    invoices: list[dict[str, Any]],
    comp: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, int]]:
    """
    Build a unified, deduplicated 11-class OCR text-line classification dataset
    combining real SROIE 2019, real CORD-v2, real Invoice-OCR-JSON, and
    OneEntry Computer Sales & Service domain records.
    """
    rng = random.Random(SEED)
    raw_samples: list[dict[str, str]] = []

    def _norm_cmp(s: str) -> str:
        return re.sub(r"[^a-z0-9]", "", s.lower())

    # 1. Real SROIE 2019 lines
    for rec in sroie:
        sup_n = _norm_cmp(rec["supplier_name"])
        date_raw_n = _norm_cmp(rec["invoice_date_raw"])
        tot_s = f"{rec['grand_total']:.2f}"
        addr_n = _norm_cmp(rec["address"])
        for ln in rec["lines"]:
            t = ln["text"]
            tn = _norm_cmp(t)
            if not tn:
                continue
            if sup_n and (tn == sup_n or (len(tn) >= 6 and tn in sup_n)):
                label = "SUPPLIER"
            elif date_raw_n and date_raw_n in tn and len(t) <= 32:
                label = "DATE"
            elif (tot_s in t.replace(",", "") or re.search(r"(?i)\b(total|amt due|grand total)\b", t)) and len(t) <= 40:
                if re.search(r"(?i)\b(gst|tax|vat|cgst|sgst)\b", t):
                    label = "TAX_GST"
                else:
                    label = "TOTAL"
            elif re.search(r"(?i)\b(gst|sst|vat|tax)\b", t) and re.search(r"\d", t):
                label = "TAX_GST"
            elif addr_n and len(tn) >= 8 and tn in addr_n:
                label = "OTHER"
            elif re.search(r"(?i)\b(thank you|cashier|tel:|fax:|change|cash|visa|mastercard|receipt no|welcome)\b", t):
                label = "OTHER"
            else:
                continue
            raw_samples.append({"text": t, "label": label, "source": "sroie_2019"})

    # 2. Real CORD-v2 labeled lines
    cord_map = {
        "menu.nm": "PRODUCT",
        "menu.sub.nm": "PRODUCT",
        "menu.cnt": "QTY",
        "menu.sub.cnt": "QTY",
        "menu.price": "PRICE",
        "menu.unitprice": "PRICE",
        "menu.sub.price": "PRICE",
        "sub_total.tax_price": "TAX_GST",
        "total.total_price": "TOTAL",
        "total.cashprice": "OTHER",
        "total.changeprice": "OTHER",
        "total.creditcardprice": "OTHER",
        "sub_total.service_price": "OTHER",
    }
    for rec in cord:
        for ln in rec["lines"]:
            cat = ln["category"]
            if cat in cord_map:
                t = ln["text"].strip()
                if t:
                    raw_samples.append({"text": t, "label": cord_map[cat], "source": "cord_v2"})

    # 3. Real Invoice-OCR-JSON fields (cap per class for healthy diversity)
    for rec in invoices[:350]:
        if rec["invoice_no"]:
            prefix = rng.choice(["Invoice No:", "INV #", "Bill No.", "Tax Invoice #", ""])
            raw_samples.append({"text": f"{prefix} {rec['invoice_no']}".strip(), "label": "INVOICE_NO", "source": "invoice_ocr_json"})
        if rec["invoice_date_raw"]:
            prefix = rng.choice(["Date:", "Invoice Date:", "Issue Date:", "Dated", ""])
            raw_samples.append({"text": f"{prefix} {rec['invoice_date_raw']}".strip(), "label": "DATE", "source": "invoice_ocr_json"})
        if rec["supplier_name"]:
            raw_samples.append({"text": rec["supplier_name"], "label": "SUPPLIER", "source": "invoice_ocr_json"})
        if rec["tax_total"] > 0:
            raw_samples.append({"text": f"VAT/Tax: {rec['tax_total']:.2f}", "label": "TAX_GST", "source": "invoice_ocr_json"})
        raw_samples.append({"text": f"Total Due: {rec['grand_total']:.2f}", "label": "TOTAL", "source": "invoice_ocr_json"})
        for it in rec["items"][:2]:
            raw_samples.append({"text": it["description"], "label": "PRODUCT", "source": "invoice_ocr_json"})
            raw_samples.append({"text": f"Qty: {int(it['qty']) if it['qty'].is_integer() else it['qty']}", "label": "QTY", "source": "invoice_ocr_json"})
            raw_samples.append({"text": f"{it['unit_price']:.2f}", "label": "PRICE", "source": "invoice_ocr_json"})

    # 4. Computer Sales & Service domain lines (especially SERIAL_NO, MODEL, INVOICE_NO, TAX_GST, SUPPLIER)
    for rec in comp:
        raw_samples.append({"text": rng.choice([f"Invoice No: {rec['invoice_no']}", f"TAX INV {rec['invoice_no']}", f"Bill Ref: {rec['invoice_no']}", rec["invoice_no"]]), "label": "INVOICE_NO", "source": "oneentry_computer"})
        raw_samples.append({"text": rng.choice([f"Date: {rec['invoice_date_raw']}", f"Inv Date {rec['invoice_date_raw']}", rec["invoice_date_raw"]]), "label": "DATE", "source": "oneentry_computer"})
        raw_samples.append({"text": rec["supplier_name"], "label": "SUPPLIER", "source": "oneentry_computer"})
        raw_samples.append({"text": f"GST 18%: Rs. {rec['tax_total']:,.2f}", "label": "TAX_GST", "source": "oneentry_computer"})
        raw_samples.append({"text": f"Grand Total: Rs. {rec['grand_total']:,.2f}", "label": "TOTAL", "source": "oneentry_computer"})
        raw_samples.append({"text": f"GSTIN: {rec['supplier_gstin']}", "label": "OTHER", "source": "oneentry_computer"})
        raw_samples.append({"text": f"Bill To: {rec['buyer_name']}", "label": "OTHER", "source": "oneentry_computer"})

        for it in rec["items"]:
            raw_samples.append({"text": it["product_name"], "label": "PRODUCT", "source": "oneentry_computer"})
            raw_samples.append({"text": rng.choice([f"Model: {it['model_code']}", f"SKU {it['model_code']}", f"Part No. {it['model_code']}", it["model_code"]]), "label": "MODEL", "source": "oneentry_computer"})
            raw_samples.append({"text": rng.choice([f"Qty {it['qty']}", f"{it['qty']} NOS", f"{it['qty']} PCS", str(it["qty"])]), "label": "QTY", "source": "oneentry_computer"})
            raw_samples.append({"text": rng.choice([f"Rs. {it['unit_price']:,.2f}", f"Rate: {it['unit_price']:.2f}", f"Unit Price {it['unit_price']:.2f}"]), "label": "PRICE", "source": "oneentry_computer"})
            for sn in it.get("serial_numbers", []):
                raw_samples.append({"text": rng.choice([f"S/N: {sn}", f"Serial No. {sn}", f"SN {sn}", sn]), "label": "SERIAL_NO", "source": "oneentry_computer"})

    # Add realistic hardware SKUs/models & extra phrasing variants for MODEL & SERIAL_NO diversity
    extra_models = [
        "SKU: A1990-MBP", "Model No: NX.K7PSI.002", "P/N: MZ-V8P1T0BW", "MPN: CT16G48C40S5",
        "Model: 9S7-158571-042", "Part# 21HD004UIN", "Ref: KVR32S22S8/16", "Model: LS27A600UUWXXL",
        "Code: DIR-X1860", "Item Code: BL-SN580-1T", "SKU-EX-9941A", "P/N: 4Z10U15743",
        "M/N: G10-PRO-I7", "Model: U2723QE", "Part: RTX4060-OC-8G", "SKU: AX55-V1",
        "Catalog: M126NW-PRN", "MPN: L3250-Epson", "Model: BX1100C-IN", "P/N: 920-007121",
        "Model: H510M-K", "SKU: B650-AORUS", "P/N: CMK32GX5M2B5600", "Model: 970EVO-500G",
    ]
    for em in extra_models:
        raw_samples.append({"text": em, "label": "MODEL", "source": "oneentry_computer"})

    # Add realistic hardware quantity phrasing variants (so QTY isn't starved by exact dedup of "1","2","3")
    for q in range(1, 26):
        for fmt in (f"Qty: {q}", f"QTY {q}", f"{q} NOS", f"{q} PCS", f"{q} Units", f"Quantity: {q}", f"{q} ea", f"x{q}"):
            raw_samples.append({"text": fmt, "label": "QTY", "source": "oneentry_computer"})

    extra_others = [
        "Terms & Conditions: Goods once sold will not be taken back.",
        "Subject to Hyderabad Jurisdiction only.",
        "Authorized Signatory",
        "E. & O.E.",
        "Bank: HDFC Bank, A/C 50200012345678, IFSC: HDFC0000123",
        "Payment Mode: UPI / NEFT / Card",
        "Thank you for your business!",
        "Page 1 of 1",
        "Original for Recipient",
        "Duplicate for Transporter",
        "Delivery Note: Hand Delivered",
        "Warranty as per manufacturer terms.",
    ]
    for eo in extra_others:
        raw_samples.append({"text": eo, "label": "OTHER", "source": "oneentry_computer"})

    # Deduplicate strictly by normalized text (keep first label, drop ambiguous duplicates)
    seen_texts: set[str] = set()
    deduped: list[dict[str, str]] = []
    for row in raw_samples:
        key = re.sub(r"\s+", " ", row["text"].strip().lower())
        if len(key) < 1 or key in seen_texts:
            continue
        seen_texts.add(key)
        deduped.append(row)

    # Cap dominant classes at 650 samples so macro-F1 & classifier balance stay healthy
    by_label: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in deduped:
        by_label[row["label"]].append(row)

    balanced: list[dict[str, str]] = []
    for label, rows in sorted(by_label.items()):
        rng.shuffle(rows)
        # Prefer real data sources first while keeping cap
        real_first = [r for r in rows if r["source"] != "oneentry_computer"]
        dom = [r for r in rows if r["source"] == "oneentry_computer"]
        kept = (real_first + dom)[:650]
        balanced.extend(kept)

    rng.shuffle(balanced)
    write_jsonl(CLEANED_DIR / "token_classification_lines.jsonl", balanced)

    # Stratified deterministic 70 / 15 / 15 split
    train_rows: list[dict[str, str]] = []
    val_rows: list[dict[str, str]] = []
    test_rows: list[dict[str, str]] = []
    by_bal: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in balanced:
        by_bal[row["label"]].append(row)

    for label, rows in sorted(by_bal.items()):
        rng.shuffle(rows)
        n = len(rows)
        n_train = max(1, int(round(n * 0.70)))
        n_val = max(1, int(round(n * 0.15)))
        if n_train + n_val >= n:
            n_val = max(1, n - n_train - 1) if n >= 3 else 0
        train_rows.extend(rows[:n_train])
        val_rows.extend(rows[n_train : n_train + n_val])
        test_rows.extend(rows[n_train + n_val :])

    rng.shuffle(train_rows)
    rng.shuffle(val_rows)
    rng.shuffle(test_rows)

    write_jsonl(CLEANED_DIR / "train.jsonl", train_rows)
    write_jsonl(CLEANED_DIR / "val.jsonl", val_rows)
    write_jsonl(CLEANED_DIR / "test.jsonl", test_rows)

    label_counts = dict(Counter(r["label"] for r in balanced))
    source_counts = dict(Counter(r["source"] for r in balanced))
    return balanced, label_counts, source_counts


def build_schema_matching_dataset() -> list[dict[str, str]]:
    """
    Build Rahm & Bernstein (2001) automatic schema matching benchmark mapping
    messy supplier invoice column headers / form labels to canonical OneEntry
    destination schema fields (Inventory, Billing, Purchase Orders, Sheets).
    """
    schema_map: dict[str, list[str]] = {
        "invoice_no": [
            "Invoice No", "Invoice No.", "Inv #", "Inv No", "Bill No", "Bill Number",
            "Tax Invoice No", "Document Number", "Ref No", "Reference #", "Invoice ID",
            "Voucher No", "Receipt No", "Receipt #", "Memo No", "Tax Inv #", "Inv. Ref",
            "Billing Ref", "Sales Inv No", "inv_number", "invoice_number", "Doc No.",
            "INVOICE #", "SI No.", "Invoice Code", "Order/Bill No",
        ],
        "invoice_date": [
            "Invoice Date", "Inv Date", "Bill Date", "Date of Issue", "Issue Date",
            "Dated", "Transaction Date", "Doc Date", "Posting Date", "Order Date",
            "Purchase Date", "Sale Date", "Date Issued", "date_of_issue", "txn_date",
            "Receipt Date", "Billing Date", "Date/Time", "Inv. Dt.", "Dt.", "Bill Dt",
        ],
        "supplier_name": [
            "Supplier", "Supplier Name", "Vendor", "Vendor Name", "Seller", "Seller Name",
            "From", "Merchant", "Sold By", "Billed By", "Company Name", "Dealer Name",
            "Distributor", "Payee", "Issuer", "Business Name", "Store Name", "Shop Name",
            "vendor_name", "supplier_org", "Party Name", "Issued By", "Sup. Name",
        ],
        "supplier_gstin": [
            "GSTIN", "GST No", "GST Number", "GSTIN/UIN", "Tax ID", "VAT ID", "VAT No",
            "TRN", "TIN", "PAN/GST", "Tax Registration No", "Supplier GST", "Vendor Tax ID",
            "GST Reg No", "tax_id", "gst_number", "Seller GSTIN", "Company Tax No",
        ],
        "product_name": [
            "Item", "Item Description", "Description", "Product", "Product Name",
            "Particulars", "Goods Description", "Description of Goods", "SKU Description",
            "Article", "Line Item", "Item Name", "Service Description", "Commodity",
            "Product Details", "Item/Service", "Material", "Desc.", "Particular",
            "description", "product_title", "Goods/Services", "Merchandise", "Name of Item",
        ],
        "model_code": [
            "Model", "Model No", "Model Code", "SKU", "Part No", "Part Number", "MPN",
            "P/N", "Catalog No", "Item Code", "Product Code", "HSN/SKU", "Style No",
            "M/N", "Code", "Art. No.", "Part#", "Model/Part", "sku_code", "product_sku",
        ],
        "qty": [
            "Qty", "QTY", "Quantity", "Units", "Nos", "NOS", "Pcs", "PCS", "Count",
            "Count/Qty", "Item Qty", "Qty Ordered", "Qty Billed", "Qnty", "Amt Qty",
            "quantity", "num_units", "Unit Count", "Qty.", "Qty (Nos)", "Ordered Qty",
        ],
        "unit_price": [
            "Rate", "Unit Price", "Price", "Net Price", "Unit Cost", "MRP", "Rate/Unit",
            "Price Each", "Cost/Unit", "Base Price", "Selling Price", "Item Price",
            "net_price", "unit_rate", "Price (Excl. Tax)", "Rate (INR)", "Per Unit",
            "U.Price", "Each Price", "List Price", "Std Price", "Rate per Pc",
        ],
        "serial_no": [
            "Serial No", "Serial Number", "S/N", "SN", "Sr No", "IMEI / Serial",
            "Service Tag", "Asset Tag", "Device Serial", "Hardware S/N", "Sl. No. (S/N)",
            "Product Serial", "Serial #", "Serials", "serial_numbers", "Batch/Serial",
            "Machine S/N", "Warranty S/N", "S.N.", "Serial Code", "Unit Serial",
        ],
        "line_total": [
            "Amount", "Line Total", "Net Worth", "Total Price", "Ext Price", "Extended Price",
            "Value", "Line Amount", "Item Total", "Net Amount", "Taxable Value",
            "net_worth", "line_amt", "Total (Line)", "Gross Line Total", "Amt.",
            "Amount (INR)", "Line Value", "Row Total", "Ext. Amt", "Charge Amount",
        ],
        "tax_gst": [
            "Tax", "GST", "VAT", "CGST/SGST", "IGST", "GST Amount", "Tax Amount",
            "VAT Amount", "Sales Tax", "GST (18%)", "Tax Total", "Output GST",
            "vat_amount", "tax_total", "Total Tax", "GST/VAT", "Tax Payable", "SST",
            "VAT %", "GST Amt", "Total GST", "Tax Value",
        ],
        "grand_total": [
            "Total", "Grand Total", "Total Due", "Amount Due", "Net Payable", "Balance Due",
            "Final Total", "Invoice Total", "Total Payable", "Gross Worth", "Bill Total",
            "grand_total", "total_due", "gross_worth", "Total Amount", "Payable Amt",
            "Amt Payable", "Amount to Pay", "Final Amt", "Invoice Amt", "Total (Incl. Tax)",
        ],
        "warranty_months": [
            "Warranty", "Warranty Period", "Warranty (Months)", "Warr.", "Guarantee",
            "Coverage", "Warranty Term", "Support Period", "warranty_months", "Wty Months",
            "Service Warranty", "Mfr Warranty", "Warranty Duration", "Guarantee Period",
        ],
        "buyer_name": [
            "Bill To", "Buyer", "Customer", "Customer Name", "Client", "Client Name",
            "Sold To", "Consignee", "Recipient", "Ship To Name", "Account Name",
            "buyer_name", "client_name", "Purchaser", "Billed To", "Customer Org",
        ],
    }

    rows: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for target, variants in schema_map.items():
        for v in variants:
            key = (v.lower().strip(), target)
            if key not in seen:
                seen.add(key)
                rows.append({"source_header": v, "target_field": target})

    write_jsonl(CLEANED_DIR / "schema_matching_pairs.jsonl", rows)
    return rows


def build_ocr_correction_benchmark(
    comp: list[dict[str, Any]],
    invoices: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """
    Create realistic clean-vs-noisy OCR test pairs for evaluating OneEntry's
    post-correction module across serial numbers, amounts, dates, invoice IDs,
    and GSTINs.
    """
    rng = random.Random(SEED + 7)
    digit_to_ocr = {
        "0": ["O", "Q"],
        "1": ["I", "l", "|"],
        "2": ["Z"],
        "5": ["S"],
        "6": ["G"],
        "8": ["B"],
    }

    def inject_noise(s: str, count: int = 2) -> str:
        chars = list(s)
        positions = [i for i, c in enumerate(chars) if c in digit_to_ocr]
        if not positions:
            return s
        chosen = rng.sample(positions, k=min(count, len(positions)))
        for p in chosen:
            chars[p] = rng.choice(digit_to_ocr[chars[p]])
        return "".join(chars)

    pairs: list[dict[str, str]] = []

    # Serial numbers (focus on strictly numeric tail & known prefix/O/I noise)
    seen_sn: set[str] = set()
    for rec in comp:
        for it in rec["items"]:
            for sn in it.get("serial_numbers", []):
                if sn in seen_sn or len(seen_sn) >= 80:
                    continue
                # Corrupt digits in trailing 4 digits + occasional space/underscore
                prefix, body = sn.split("-", 1)
                head, tail = body[:-4], body[-4:]
                noisy_tail = inject_noise(tail, count=rng.randint(1, 3))
                sep = rng.choice(["-", " - ", "_", ""])
                noisy = f"{prefix}{sep}{head}{noisy_tail}"
                if noisy == sn:
                    continue
                seen_sn.add(sn)
                pairs.append({"field_type": "serial_no", "noisy_ocr": noisy, "ground_truth": sn})

    # Amounts (currency prefix noise + OCR letter-for-digit + comma/decimal noise)
    for idx, rec in enumerate(invoices[:80]):
        gt = f"{rec['grand_total']:.2f}"
        noisy_num = inject_noise(gt, count=rng.randint(1, 2))
        style = idx % 4
        if style == 0:
            noisy = f"Rs. {noisy_num}"
        elif style == 1:
            noisy = f"INR {noisy_num.replace('.', ',')}"
        elif style == 2:
            noisy = f"Total: ${noisy_num}"
        else:
            noisy = f"  {noisy_num}  "
        pairs.append({"field_type": "amount", "noisy_ocr": noisy, "ground_truth": gt})

    # Dates (OCR digits in DD/MM/YYYY, DD-MM-YYYY, DD Mon YYYY)
    for rec in comp[:80]:
        gt = rec["invoice_date"]
        y, m, d = gt.split("-")
        style = rng.randint(0, 2)
        if style == 0:
            noisy = inject_noise(f"{d}/{m}/{y}", count=2)
        elif style == 1:
            noisy = inject_noise(f"{d}-{m}-{y}", count=2)
        else:
            mon_names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
            noisy = f"{inject_noise(d, 1)} {mon_names[int(m)-1]} {inject_noise(y, 1)}"
        pairs.append({"field_type": "date", "noisy_ocr": noisy, "ground_truth": gt})

    # Invoice numbers
    for rec in comp[:80]:
        gt = rec["invoice_no"]
        noisy = inject_noise(gt, count=rng.randint(1, 2))
        if rng.random() < 0.35:
            noisy = f"  '{noisy}'  "
        pairs.append({"field_type": "invoice_no", "noisy_ocr": noisy, "ground_truth": gt})

    # GSTINs (positional letter/digit confusions)
    for rec in comp[:60]:
        gt = rec["supplier_gstin"]
        chars = list(gt)
        # Corrupt 1-2 numeric positions with letters
        num_pos = [p for p in (0, 1, 7, 8, 9, 10) if chars[p] in digit_to_ocr]
        if num_pos:
            for p in rng.sample(num_pos, k=min(2, len(num_pos))):
                chars[p] = rng.choice(digit_to_ocr[chars[p]])
        # Occasionally corrupt position 13 ('Z') -> '2'
        if rng.random() < 0.5:
            chars[13] = "2"
        pairs.append({"field_type": "gstin", "noisy_ocr": "".join(chars), "ground_truth": gt})

    write_jsonl(CLEANED_DIR / "ocr_correction_benchmark.jsonl", pairs)
    return pairs


def main() -> None:
    sroie, sroie_stats = clean_sroie()
    cord, cord_stats = clean_cord()
    invoices, inv_stats = clean_invoice_ocr_json()
    comp, comp_stats = clean_computer_invoices()

    tok_rows, label_counts, source_counts = build_token_classification_dataset(sroie, cord, invoices, comp)
    schema_rows = build_schema_matching_dataset()
    ocr_rows = build_ocr_correction_benchmark(comp, invoices)

    train_n = sum(1 for _ in (CLEANED_DIR / "train.jsonl").open(encoding="utf-8"))
    val_n = sum(1 for _ in (CLEANED_DIR / "val.jsonl").open(encoding="utf-8"))
    test_n = sum(1 for _ in (CLEANED_DIR / "test.jsonl").open(encoding="utf-8"))

    report = {
        "datasets": {
            "sroie_2019": sroie_stats,
            "cord_v2": cord_stats,
            "invoice_ocr_json": inv_stats,
            "computer_invoices": comp_stats,
        },
        "ml_benchmarks": {
            "token_classification": {
                "total_samples": len(tok_rows),
                "train_samples": train_n,
                "val_samples": val_n,
                "test_samples": test_n,
                "num_classes": len(label_counts),
                "label_distribution": dict(sorted(label_counts.items())),
                "source_distribution": dict(sorted(source_counts.items())),
            },
            "schema_matching": {
                "total_pairs": len(schema_rows),
                "num_target_fields": len({r["target_field"] for r in schema_rows}),
            },
            "ocr_post_correction": {
                "total_pairs": len(ocr_rows),
                "by_field_type": dict(sorted(Counter(r["field_type"] for r in ocr_rows).items())),
            },
        },
    }
    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print("=== Dataset Cleaning Summary ===")
    for name, st in report["datasets"].items():
        print(f"  {name:20s}: raw={st['raw_records']:4d} -> clean={st['kept_clean_records']:4d}")
    print(f"  token_classification: {len(tok_rows)} lines -> train={train_n}, val={val_n}, test={test_n}")
    print(f"  classes ({len(label_counts)}): {dict(sorted(label_counts.items()))}")
    print(f"  sources: {dict(sorted(source_counts.items()))}")
    print(f"  schema_matching: {len(schema_rows)} pairs across {report['ml_benchmarks']['schema_matching']['num_target_fields']} target fields")
    print(f"  ocr_benchmark:   {len(ocr_rows)} clean-vs-noisy pairs")
    print(f"Saved report -> {REPORT_PATH}")


if __name__ == "__main__":
    main()

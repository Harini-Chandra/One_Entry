#!/usr/bin/env python3
"""
Download and assemble compact, open-source receipt/invoice annotation datasets
plus a realistic Computer Sales & Service benchmark for OneEntry.

Sources:
1. ICDAR 2019 SROIE (Huang et al., 2019; mirror: zzzDavid/ICDAR-2019-SROIE, MIT)
2. CORD-v2 (Park et al., 2019; naver-clova-ix/cord-v2, CC BY 4.0)
3. Invoice OCR JSON (GokulRajaR/invoice-ocr-json, CC BY-SA 4.0)
4. OneEntry Computer Sales & Service Synthetic Benchmark (CC0 / project-owned)

All image binaries are intentionally excluded so the dataset stays compact
(< 25 MB total) for GitHub versioning while preserving full OCR text, bounding
boxes, and ground-truth key-information annotations.
"""

from __future__ import annotations

import ast
import csv
import hashlib
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import requests

REPO_ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = REPO_ROOT / "datasets" / "raw"
RAW_DIR.mkdir(parents=True, exist_ok=True)

HF_ROWS_URL = "https://datasets-server.huggingface.co/rows"
SROIE_REPO_URL = "https://github.com/zzzDavid/ICDAR-2019-SROIE.git"
SEED = 42


def fetch_hf_rows(
    dataset: str,
    split: str,
    max_rows: int,
    page_size: int = 100,
    config: str = "default",
    max_retries: int = 4,
) -> list[dict[str, Any]]:
    """Fetch rows from Hugging Face datasets-server API with retries."""
    collected: list[dict[str, Any]] = []
    offset = 0
    session = requests.Session()
    session.headers.update({"User-Agent": "OneEntry-Dataset-Curator/1.0"})

    while offset < max_rows:
        length = min(page_size, max_rows - offset)
        params = {
            "dataset": dataset,
            "config": config,
            "split": split,
            "offset": offset,
            "length": length,
        }
        payload = None
        for attempt in range(1, max_retries + 1):
            try:
                resp = session.get(HF_ROWS_URL, params=params, timeout=45)
                if resp.status_code == 200:
                    payload = resp.json()
                    break
                if resp.status_code in (429, 500, 502, 503, 504):
                    time.sleep(1.5 * attempt)
                    continue
                raise RuntimeError(
                    f"HF API {resp.status_code} for {dataset}/{split}@{offset}: {resp.text[:200]}"
                )
            except requests.RequestException as exc:
                if attempt == max_retries:
                    raise
                print(f"  [retry {attempt}/{max_retries}] {dataset}/{split}@{offset}: {exc}")
                time.sleep(1.5 * attempt)

        rows = (payload or {}).get("rows", [])
        if not rows:
            break
        collected.extend(r["row"] for r in rows)
        offset += len(rows)
        if len(rows) < length:
            break
        time.sleep(0.2)

    return collected


def parse_sroie_box_csv(path: Path) -> list[dict[str, Any]]:
    """Parse an ICDAR-2019-SROIE box CSV line into bbox + text."""
    lines: list[dict[str, Any]] = []
    raw_text = path.read_text(encoding="utf-8", errors="replace")
    for row in raw_text.splitlines():
        row = row.strip()
        if not row:
            continue
        parts = row.split(",", 8)
        if len(parts) < 9:
            continue
        try:
            coords = [int(p.strip()) for p in parts[:8]]
        except ValueError:
            continue
        text = parts[8].strip()
        if not text:
            continue
        xs = coords[0::2]
        ys = coords[1::2]
        lines.append(
            {
                "bbox": [min(xs), min(ys), max(xs), max(ys)],
                "quad": coords,
                "text": text,
            }
        )
    return lines


def build_sroie_dataset(existing_clone: Path | None = None) -> int:
    """Assemble ICDAR-2019-SROIE box + key annotations into a single JSONL."""
    out_path = RAW_DIR / "sroie_2019_annotations.jsonl"
    temp_dir: Path | None = None

    try:
        if existing_clone and (existing_clone / "data" / "box").is_dir():
            data_root = existing_clone / "data"
        else:
            temp_dir = Path(tempfile.mkdtemp(prefix="sroie_dl_"))
            print(f"[SROIE] Sparse-cloning annotations from {SROIE_REPO_URL}...")
            subprocess.run(
                [
                    "git",
                    "clone",
                    "--depth",
                    "1",
                    "--filter=blob:none",
                    "--no-checkout",
                    SROIE_REPO_URL,
                    str(temp_dir),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            subprocess.run(
                ["git", "-C", str(temp_dir), "sparse-checkout", "init", "--cone"],
                check=True,
            )
            subprocess.run(
                ["git", "-C", str(temp_dir), "sparse-checkout", "set", "data/box", "data/key"],
                check=True,
            )
            subprocess.run(["git", "-C", str(temp_dir), "checkout"], check=True)
            data_root = temp_dir / "data"

        box_dir = data_root / "box"
        key_dir = data_root / "key"
        ids = sorted({p.stem for p in key_dir.glob("*.json")})
        count = 0
        with out_path.open("w", encoding="utf-8") as f:
            for doc_id in ids:
                key_path = key_dir / f"{doc_id}.json"
                box_path = box_dir / f"{doc_id}.csv"
                try:
                    entities = json.loads(key_path.read_text(encoding="utf-8", errors="replace"))
                except json.JSONDecodeError:
                    entities = {}
                lines = parse_sroie_box_csv(box_path) if box_path.exists() else []
                record = {
                    "source": "icdar_2019_sroie",
                    "doc_id": f"sroie_{doc_id}",
                    "entities": entities,
                    "lines": lines,
                }
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
                count += 1
        print(f"[SROIE] Saved {count} records -> {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")
        return count
    finally:
        if temp_dir and temp_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)


def build_cord_dataset() -> int:
    """Download CORD-v2 ground-truth annotations (text + quad bboxes + labels).

    Note: The Hugging Face datasets-server `/rows` API caps single-shard scans
    at 300 MB; the CORD-v2 `validation` (100) and `test` (100) splits fit
    cleanly within that limit and yield ~3,000+ labeled receipt lines without
    downloading gigabytes of images. The Colab notebook loads all 1,000 rows.
    """
    out_path = RAW_DIR / "cord_v2_annotations.jsonl"
    splits = [("validation", 100), ("test", 100)]
    count = 0
    with out_path.open("w", encoding="utf-8") as f:
        for split, max_rows in splits:
            print(f"[CORD-v2] Downloading split={split} (up to {max_rows} rows)...")
            rows = fetch_hf_rows("naver-clova-ix/cord-v2", split=split, max_rows=max_rows, page_size=50)
            for idx, row in enumerate(rows):
                gt_raw = row.get("ground_truth", "")
                try:
                    gt = json.loads(gt_raw) if isinstance(gt_raw, str) else gt_raw
                except json.JSONDecodeError:
                    continue
                valid_lines = []
                for vl in gt.get("valid_line", []):
                    words = []
                    for w in vl.get("words", []):
                        q = w.get("quad", {})
                        xs = [q.get("x1", 0), q.get("x2", 0), q.get("x3", 0), q.get("x4", 0)]
                        ys = [q.get("y1", 0), q.get("y2", 0), q.get("y3", 0), q.get("y4", 0)]
                        words.append(
                            {
                                "text": w.get("text", ""),
                                "is_key": int(w.get("is_key", 0)),
                                "bbox": [min(xs), min(ys), max(xs), max(ys)],
                            }
                        )
                    valid_lines.append(
                        {
                            "category": vl.get("category", ""),
                            "group_id": vl.get("group_id"),
                            "words": words,
                        }
                    )
                meta = gt.get("meta", {})
                img_sz = meta.get("image_size", {})
                record = {
                    "source": "cord_v2",
                    "doc_id": f"cord_{split}_{idx:04d}",
                    "split": split,
                    "image_size": {
                        "width": img_sz.get("width", 0),
                        "height": img_sz.get("height", 0),
                    },
                    "gt_parse": gt.get("gt_parse", {}),
                    "valid_line": valid_lines,
                }
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
                count += 1
            print(f"  split={split}: {len(rows)} rows fetched")
    print(f"[CORD-v2] Saved {count} records -> {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")
    return count


def build_invoice_ocr_json_dataset() -> int:
    """Download a compact 600-invoice subset from GokulRajaR/invoice-ocr-json."""
    out_path = RAW_DIR / "invoice_ocr_json_sample.jsonl"
    splits = [("train", 400), ("validation", 100), ("test", 100)]
    count = 0
    with out_path.open("w", encoding="utf-8") as f:
        for split, max_rows in splits:
            print(f"[Invoice-OCR-JSON] Downloading split={split} ({max_rows} rows)...")
            rows = fetch_hf_rows(
                "GokulRajaR/invoice-ocr-json", split=split, max_rows=max_rows, page_size=100
            )
            for idx, row in enumerate(rows):
                raw_data = row.get("data", "")
                if isinstance(raw_data, str):
                    try:
                        parsed = json.loads(raw_data)
                    except json.JSONDecodeError:
                        try:
                            parsed = ast.literal_eval(raw_data)
                        except (ValueError, SyntaxError):
                            parsed = {"_raw_malformed": raw_data[:300]}
                else:
                    parsed = raw_data
                record = {
                    "source": "invoice_ocr_json",
                    "doc_id": f"invocr_{split}_{idx:04d}",
                    "split": split,
                    "data": parsed,
                }
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
                count += 1
            print(f"  split={split}: {len(rows)} rows fetched")
    print(
        f"[Invoice-OCR-JSON] Saved {count} records -> {out_path} "
        f"({out_path.stat().st_size / 1024:.1f} KB)"
    )
    return count


def _ocr_corrupt_text(text: str, rng: random.Random, rate: float = 0.25) -> str:
    """Inject realistic OCR confusion errors into serials/codes/numbers."""
    mapping = {
        "0": "O",
        "O": "0",
        "1": "I",
        "I": "1",
        "5": "S",
        "S": "5",
        "8": "B",
        "B": "8",
        "2": "Z",
        "6": "G",
    }
    chars = list(text)
    changed = False
    for i, ch in enumerate(chars):
        if ch in mapping and rng.random() < rate:
            chars[i] = mapping[ch]
            changed = True
    if not changed:
        for i, ch in enumerate(chars):
            if ch in mapping:
                chars[i] = mapping[ch]
                break
    return "".join(chars)


def _gen_serial(prefix: str, rng: random.Random) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"
    body = "".join(rng.choices(alphabet, k=4))
    digits = f"{rng.randint(1000, 9999)}"
    return f"{prefix}-{body}{digits}"


def build_computer_invoices_benchmark(n_invoices: int = 240) -> int:
    """
    Create a realistic Computer Sales & Service invoice benchmark with both
    clean ground-truth records and intentionally dirty/noisy cases for testing
    cleaning, deduplication, serial count validation, arithmetic checks, and
    OCR post-correction.
    """
    rng = random.Random(SEED)
    out_path = RAW_DIR / "computer_invoices_raw.jsonl"

    suppliers = [
        ("TechPulse Systems Pvt Ltd", "29AABCT1234F1Z5", "Bengaluru, KA", "INR"),
        ("Sri Sai Infotech Distributors", "36AADCS4512K1Z8", "Hyderabad, TS", "INR"),
        ("Apex Compute Solutions", "27AAECA9811M1Z2", "Pune, MH", "INR"),
        ("Metro Digital Peripherals", "07AACCM2045P1Z4", "New Delhi, DL", "INR"),
        ("Deccan Hardware & Networking", "36AAFFD7781B1Z9", "Secunderabad, TS", "INR"),
        ("Prime Byte Technologies", "33AABCP6621N1Z1", "Chennai, TN", "INR"),
        ("CloudCore IT Supplies", "29AAFCC3109R1Z6", "Bengaluru, KA", "INR"),
        ("Kiran Electronics & Service", "37AAKCK9934D1Z3", "Visakhapatnam, AP", "INR"),
        ("Horizon Workstation Hub", "24AADCH5502Q1Z7", "Ahmedabad, GJ", "INR"),
        ("Vertex Systems India", "19AAACV8841E1Z0", "Kolkata, WB", "INR"),
    ]

    buyers = [
        "Navodaya Engineering College",
        "Kaveri Diagnostics Lab",
        "PixelCraft Design Studio",
        "Surya Logistics Pvt Ltd",
        "Mithra Co-Working Spaces",
        "Ananya Software Services",
        "GreenLeaf Accounting Firm",
        "Bharat Retail Mart",
        "Orbit Training Institute",
        "Arjun Freelance Studio",
    ]

    catalog = [
        ("Laptop", "Dell", "Latitude 5440 i5-1345U 16GB/512GB", "DL5440", 62500.0, 18, "DL"),
        ("Laptop", "HP", "ProBook 450 G10 i5/16GB/512GB", "HP450G10", 58900.0, 18, "HP"),
        ("Laptop", "Lenovo", "ThinkPad E14 Gen 5 Ryzen 5", "LNE14G5", 54500.0, 18, "LN"),
        ("Laptop", "ASUS", "ExpertBook B1 i7/16GB/1TB", "ASB1502", 67200.0, 18, "AS"),
        ("Monitor", "LG", "24MP60G 24-inch IPS FHD 75Hz", "LG24MP60", 9850.0, 18, "LG"),
        ("Monitor", "Dell", "P2422H 24-inch Ergonomic IPS", "DLP2422H", 16400.0, 18, "DM"),
        ("Monitor", "Samsung", "LS27R350 27-inch Frameless LED", "SM27R350", 12900.0, 18, "SM"),
        ("SSD", "Samsung", "980 Pro 1TB NVMe M.2 Gen4", "SM980P1T", 8450.0, 18, "NV"),
        ("SSD", "Crucial", "BX500 500GB SATA 2.5-inch", "CRBX500", 2850.0, 18, "CR"),
        ("SSD", "WD", "Blue SN580 1TB NVMe SSD", "WDSN580", 5600.0, 18, "WD"),
        ("RAM", "Crucial", "16GB DDR5 4800MHz SODIMM", "CR16D5", 4150.0, 18, "RM"),
        ("RAM", "Kingston", "Fury Beast 16GB DDR4 3200MHz", "KGD416", 3200.0, 18, "KG"),
        ("Router", "TP-Link", "Archer AX53 AX3000 Dual-Band Wi-Fi 6", "TPLAX53", 4899.0, 18, "TP"),
        ("Router", "D-Link", "DIR-X1560 AX1500 Wi-Fi 6 Router", "DLX1560", 3650.0, 18, "DR"),
        ("Printer", "HP", "LaserJet Pro M126a All-in-One", "HPM126A", 16950.0, 18, "PR"),
        ("Printer", "Epson", "EcoTank L3250 Wi-Fi Color Tank", "EPL3250", 14800.0, 18, "EP"),
        ("Keyboard", "Logitech", "MK275 Wireless Keyboard & Mouse Combo", "LGMK275", 1599.0, 18, "LK"),
        ("Keyboard", "Keychron", "K2 V2 Wireless Mechanical Brown", "KCK2V2", 7999.0, 18, "KC"),
        ("UPS", "APC", "Back-UPS BX600C-IN 600VA", "APCBX600", 3450.0, 18, "AP"),
        ("Service", "OneEntry Care", "OS Installation & SSD Data Migration", "SRV-MIG", 1200.0, 18, "SV"),
        ("Service", "OneEntry Care", "Laptop Motherboard Diagnostics & Thermal Paste", "SRV-MBD", 1850.0, 18, "SV"),
        ("Mouse", "Logitech", "MX Master 3S Wireless Ergonomic", "LGMX3S", 8495.0, 18, "LM"),
    ]

    date_formats = [
        lambda d: d.strftime("%Y-%m-%d"),
        lambda d: d.strftime("%d/%m/%Y"),
        lambda d: d.strftime("%d-%m-%Y"),
        lambda d: d.strftime("%d %b %Y"),
        lambda d: d.strftime("%m/%d/%Y"),
    ]

    header_variants = [
        "INV-{y}-{seq:04d}",
        "GST/{y}/{seq:04d}",
        "TP-{seq:05d}",
        "BILL-{y}{seq:03d}",
    ]

    start_date = date(2025, 1, 5)
    records: list[dict[str, Any]] = []
    global_serial_pool: list[str] = []

    for i in range(n_invoices):
        sup_name, gstin, city, currency = rng.choice(suppliers)
        buyer = rng.choice(buyers)
        inv_date = start_date + timedelta(days=rng.randint(0, 680))
        raw_date_fmt = rng.choice(date_formats)
        inv_no = rng.choice(header_variants).format(y=inv_date.year, seq=100 + i)
        n_items = rng.randint(1, 4)
        chosen = rng.sample(catalog, k=n_items)

        items = []
        subtotal = 0.0
        for item_idx, (cat, brand, model, sku, base_price, gst_rate, sn_prefix) in enumerate(chosen, 1):
            is_service = cat == "Service"
            qty = rng.randint(1, 2) if is_service else rng.randint(1, 3)
            # Slight supplier price variation (±6%)
            unit_price = round(base_price * rng.uniform(0.94, 1.06), 2)
            line_total = round(qty * unit_price, 2)
            serials = [] if is_service else [_gen_serial(sn_prefix, rng) for _ in range(qty)]
            global_serial_pool.extend(serials)
            subtotal += line_total

            items.append(
                {
                    "line_no": item_idx,
                    "category": cat,
                    "brand": brand,
                    "product_name": f"{brand} {model}",
                    "model_code": sku,
                    "qty": qty,
                    "unit_price": unit_price,
                    "gst_rate_pct": gst_rate,
                    "line_total": line_total,
                    "serial_numbers": serials,
                    "warranty_months": 0 if is_service else rng.choice([12, 24, 36]),
                }
            )

        tax_total = round(subtotal * 0.18, 2)
        grand_total = round(subtotal + tax_total, 2)
        injected_issues: list[str] = []

        # Intentionally inject realistic dirty/edge cases in ~32% of invoices
        if i % 3 == 0:
            issue_type = (i // 3) % 6
            if issue_type == 0:
                # OCR noise in serial number (O<->0, I<->1, S<->5, B<->8)
                for it in items:
                    if it["serial_numbers"]:
                        orig = it["serial_numbers"][0]
                        it["serial_numbers"][0] = _ocr_corrupt_text(orig, rng, rate=0.45)
                        it["_ground_truth_serial_0"] = orig
                        injected_issues.append("ocr_serial_confusion")
                        break
            elif issue_type == 1:
                # Duplicate serial number across items or within line
                target = next((it for it in items if it["serial_numbers"]), None)
                if target and len(global_serial_pool) > 3:
                    dup_sn = rng.choice(global_serial_pool[:-3])
                    target["serial_numbers"][0] = dup_sn
                    injected_issues.append("duplicate_serial_number")
            elif issue_type == 2:
                # Serial count mismatch vs qty
                target = next((it for it in items if it["category"] != "Service" and it["qty"] >= 1), None)
                if target:
                    target["serial_numbers"] = target["serial_numbers"][:-1]
                    injected_issues.append("serial_count_mismatch")
            elif issue_type == 3:
                # Arithmetic mismatch (qty * unit_price != line_total)
                target = items[0]
                wrong_total = round(target["line_total"] + rng.choice([150.0, -250.0, 500.0, 100.0]), 2)
                target["line_total"] = max(1.0, wrong_total)
                injected_issues.append("line_arithmetic_mismatch")
            elif issue_type == 4:
                # Currency symbol formatting noise + OCR invoice number noise
                inv_no = f"  {inv_no}  "
                grand_total = f"Rs. {grand_total:,.2f}"  # type: ignore[assignment]
                injected_issues.append("formatting_noise")
            elif issue_type == 5:
                # Subtotal / tax mismatch & messy whitespace on supplier
                sup_name = f"  {sup_name}   "
                grand_total = round(subtotal + tax_total + 45.0, 2)
                injected_issues.append("grand_total_mismatch")

        record = {
            "source": "oneentry_computer_invoices",
            "doc_id": f"comp_{i + 1:04d}",
            "invoice_no": inv_no,
            "invoice_date_raw": raw_date_fmt(inv_date),
            "invoice_date_gt": inv_date.isoformat(),
            "supplier_name": sup_name,
            "supplier_gstin": gstin,
            "supplier_city": city,
            "buyer_name": buyer,
            "currency": currency,
            "items": items,
            "subtotal": round(subtotal, 2),
            "tax_total": tax_total,
            "grand_total": grand_total,
            "is_dirty_case": bool(injected_issues),
            "injected_issues": injected_issues,
        }
        records.append(record)

    # Inject 6 exact duplicates & 4 malformed/null records so cleaning script proves real filtering
    for dup_idx in [2, 11, 27, 45, 88, 120]:
        records.append(json.loads(json.dumps(records[dup_idx])))

    records.append({"source": "oneentry_computer_invoices", "doc_id": "corrupt_null_1", "invoice_no": None, "items": []})
    records.append({"source": "oneentry_computer_invoices", "doc_id": "corrupt_empty_2", "invoice_no": "", "supplier_name": "", "items": []})
    records.append({"source": "oneentry_computer_invoices", "doc_id": "corrupt_bad_total_3", "invoice_no": "BAD-001", "supplier_name": "Unknown", "grand_total": "N/A", "items": [{"product_name": "", "qty": 0, "unit_price": -100, "line_total": -100}]})

    with out_path.open("w", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    print(
        f"[Computer Invoices] Saved {len(records)} raw records (incl. injected dirty/dup/corrupt) "
        f"-> {out_path} ({out_path.stat().st_size / 1024:.1f} KB)"
    )
    return len(records)


def main() -> None:
    sroie_check = Path("/tmp/sroie_check")
    existing = sroie_check if sroie_check.exists() else None

    c_sroie = build_sroie_dataset(existing_clone=existing)
    c_cord = build_cord_dataset()
    c_inv = build_invoice_ocr_json_dataset()
    c_comp = build_computer_invoices_benchmark(n_invoices=240)

    total_kb = sum(p.stat().st_size for p in RAW_DIR.glob("*")) / 1024
    print(f"\nDONE downloading raw datasets:")
    print(f"  SROIE 2019:        {c_sroie}")
    print(f"  CORD-v2:           {c_cord}")
    print(f"  Invoice-OCR-JSON:  {c_inv}")
    print(f"  Computer Invoices: {c_comp}")
    print(f"  Total raw size:    {total_kb / 1024:.2f} MB")


if __name__ == "__main__":
    main()

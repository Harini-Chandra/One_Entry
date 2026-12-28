#!/usr/bin/env python3
"""
Domain-specific OCR post-correction, normalization, and invoice validation
module for OneEntry.

Handles common optical character recognition confusions:
- Serial numbers: brand-prefix preservation + numeric segment repair (O/Q->0, I/l->1, S->5, B->8, Z->2, G->6)
- Currency / numeric amounts: symbol stripping, separator disambiguation, digit repair
- Dates: OCR digit repair + multi-locale parsing -> ISO YYYY-MM-DD
- Invoice numbers: prefix preservation + sequence digit repair
- Indian GSTIN (15-char): positional letter/digit schema enforcement
- Arithmetic reconciliation & serial-count/duplicate validation

Can be imported by other scripts or executed directly to benchmark Raw OCR
vs Post-Corrected accuracy and Character Error Rate (CER).
"""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
CLEANED_DIR = REPO_ROOT / "datasets" / "cleaned"
ARTIFACTS_DIR = REPO_ROOT / "ml" / "artifacts"

# Maps visually confusable letters -> digits
TO_DIGIT = str.maketrans(
    {
        "O": "0",
        "o": "0",
        "Q": "0",
        "D": "0",
        "I": "1",
        "l": "1",
        "|": "1",
        "!": "1",
        "Z": "2",
        "z": "2",
        "S": "5",
        "s": "5",
        "G": "6",
        "B": "8",
        "b": "8",
    }
)

# Maps visually confusable digits -> letters (for alphabetic-only slots)
TO_ALPHA = str.maketrans(
    {
        "0": "O",
        "1": "I",
        "2": "Z",
        "5": "S",
        "6": "G",
        "8": "B",
    }
)

KNOWN_SERIAL_PREFIXES = {
    "DL", "HP", "LN", "AS", "LG", "DM", "SM", "NV", "CR", "WD",
    "RM", "KG", "TP", "DR", "PR", "EP", "LK", "KC", "AP", "SV", "LM",
}

MONTH_MAP = {
    "JAN": "01", "FEB": "02", "MAR": "03", "APR": "04",
    "MAY": "05", "JUN": "06", "JUL": "07", "AUG": "08",
    "SEP": "09", "OCT": "10", "NOV": "11", "DEC": "12",
}


def levenshtein_distance(a: str, b: str) -> int:
    """Standard dynamic programming Levenshtein edit distance."""
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i] + [0] * len(b)
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev = curr
    return prev[-1]


def cer(pred: str, ref: str) -> float:
    """Character Error Rate (edit distance / max(1, len(ref)))."""
    if not ref:
        return 0.0 if not pred else 1.0
    return levenshtein_distance(pred, ref) / len(ref)


def strip_ocr_edge_noise(text: str) -> str:
    """Strip common OCR border artifacts and collapse repeated whitespace.
    Note: '|' is intentionally NOT stripped because OCR often reads '1' as '|'.
    """
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", str(text or ""))
    cleaned = cleaned.strip().strip("`'\"~^[]{}<>")
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned.strip()


def correct_serial(raw: str, known_prefixes: set[str] | None = None) -> str:
    """
    Repair OCR errors in hardware serial numbers of form `PREFIX-BODY4DIGITS4`
    (e.g., `DL-A8K94O21` -> `DL-A8K94021` or `1N-K9R2O5B1` -> `LN-K9R20581`).
    Uses structural slot rules:
    - First 2 chars are alphabetic brand/category prefix (fixed via TO_ALPHA if known)
    - Trailing 4 chars are strictly numeric (fixed via TO_DIGIT)
    - Middle alphanumeric body preserves genuine SKU chars and fixes unambiguous
      OCR-only glyphs (`l`, `|`, `!`, `o`) while restoring hyphenation.
    """
    prefixes = known_prefixes or KNOWN_SERIAL_PREFIXES
    raw_clean = strip_ocr_edge_noise(raw)
    # Pre-convert lowercase 'l' and '|'/'!' -> '1' BEFORE uppercasing
    raw_clean = raw_clean.replace("l", "1").replace("|", "1").replace("!", "1")
    s = raw_clean.upper()
    s = s.replace(" ", "").replace("_", "-").replace("—", "-").replace("–", "-")
    s = re.sub(r"^[.:;,]+|[.:;,]+$", "", s)

    m = re.match(r"^([A-Z0-9]{2})[-.:;/]?([A-Z0-9]{6,12})$", s)
    if not m:
        return s

    raw_prefix, body = m.group(1), m.group(2)
    if raw_prefix in prefixes:
        prefix = raw_prefix
    else:
        alpha_prefix = raw_prefix.translate(TO_ALPHA)
        prefix = alpha_prefix if alpha_prefix in prefixes else raw_prefix

    if len(body) >= 5:
        head_len = len(body) - 4
        head = body[:head_len]
        tail = body[head_len:]
        tail_fixed = tail.translate(TO_DIGIT)
        head_fixed = head.replace("O", "0").replace("I", "1")
        return f"{prefix}-{head_fixed}{tail_fixed}"

    return f"{prefix}-{body}"


def correct_numeric_amount(raw: Any) -> str:
    """
    Normalize OCR-noisy currency strings into clean canonical `%.2f` format.
    Handles symbols (`Rs.`, `INR`, `RM`, `$`, `€`, `₹`), OCR letter-for-digit
    errors (`O->0`, `I/l->1`, `S->5`, `B->8`), and comma/dot decimal quirks.
    """
    if isinstance(raw, (int, float)):
        return f"{float(raw):.2f}"

    s = strip_ocr_edge_noise(str(raw))
    # Remove currency codes/symbols
    s = re.sub(r"(?i)\b(rs\.?|inr|rm|usd|eur|gbp|sgd|myr|total|amt|amount)\b", "", s)
    s = re.sub(r"[₹$€£¥:]", "", s)
    s = s.replace(" ", "")
    if not s:
        return ""

    # Apply OCR digit repair only if the token looks numeric
    candidate = s.translate(TO_DIGIT)
    candidate = re.sub(r"[^0-9.,-]", "", candidate)
    if not candidate:
        return ""

    # Handle multiple dots/commas cleanly
    if "," in candidate and "." in candidate:
        last_comma = candidate.rfind(",")
        last_dot = candidate.rfind(".")
        if last_comma > last_dot:
            # European format 1.234,56
            candidate = candidate.replace(".", "").replace(",", ".")
        else:
            # Standard format 1,234.56
            candidate = candidate.replace(",", "")
    elif candidate.count(",") > 1:
        parts = candidate.split(",")
        if len(parts[-1]) == 2:
            candidate = "".join(parts[:-1]) + "." + parts[-1]
        else:
            candidate = "".join(parts)
    elif candidate.count(",") == 1:
        left, right = candidate.split(",")
        if len(right) == 2:
            candidate = f"{left}.{right}"
        else:
            candidate = f"{left}{right}"
    elif candidate.count(".") > 1:
        parts = candidate.split(".")
        if len(parts[-1]) == 2:
            candidate = "".join(parts[:-1]) + "." + parts[-1]
        else:
            candidate = "".join(parts)

    try:
        return f"{float(candidate):.2f}"
    except ValueError:
        return ""


def parse_amount_float(raw: Any, default: float | None = None) -> float | None:
    """Parse an OCR-noisy numeric amount to float, or return default."""
    norm = correct_numeric_amount(raw)
    if not norm:
        return default
    try:
        return float(norm)
    except ValueError:
        return default


def correct_date(raw: str, prefer_dmy: bool = True) -> str:
    """
    Repair OCR digit confusions in dates and normalize to ISO `YYYY-MM-DD`.
    """
    s = strip_ocr_edge_noise(raw)
    if not s:
        return ""

    # Text month format: e.g., "05 Mar 2O25", "3l Mar 202G", "Q7 Feb 2O25"
    m_txt = re.match(
        r"^([0-9OoQqDdIl|!SsBbZzGg]{1,2})[\s\-/.,]+([A-Za-z]{3,9})[\s\-/.,]+([0-9OoQqDdIl|!SsBbZzGg]{2,4})$",
        s,
    )
    if m_txt:
        day_s = m_txt.group(1).translate(TO_DIGIT)
        mon_s = m_txt.group(2).upper()[:3]
        yr_s = m_txt.group(3).translate(TO_DIGIT)
        if mon_s in MONTH_MAP:
            if len(yr_s) == 2:
                yr_s = f"20{yr_s}"
            try:
                dt = datetime(int(yr_s), int(MONTH_MAP[mon_s]), int(day_s))
                return dt.strftime("%Y-%m-%d")
            except ValueError:
                pass

    # Replace confusable chars inside numeric date
    norm = s.replace("\\", "/").replace(".", "/").replace("-", "/")
    norm = norm.translate(TO_DIGIT)
    norm = re.sub(r"[^0-9/]", "", norm)
    norm = re.sub(r"/+", "/", norm).strip("/")

    parts = norm.split("/")
    if len(parts) == 3:
        a, b, c = parts
        try:
            ia, ib, ic = int(a), int(b), int(c)
            if len(a) == 4 and 1990 <= ia <= 2035:
                # YYYY/MM/DD
                return datetime(ia, ib, ic).strftime("%Y-%m-%d")
            if len(c) == 2:
                ic += 2000
            if len(c) == 4 and 1990 <= ic <= 2035:
                if ia > 12 and ib <= 12:
                    return datetime(ic, ib, ia).strftime("%Y-%m-%d")
                if ib > 12 and ia <= 12:
                    return datetime(ic, ia, ib).strftime("%Y-%m-%d")
                if prefer_dmy:
                    return datetime(ic, ib, ia).strftime("%Y-%m-%d")
                return datetime(ic, ia, ib).strftime("%Y-%m-%d")
        except ValueError:
            pass

    return norm


def correct_invoice_no(raw: str) -> str:
    """
    Repair OCR confusions in invoice numbers (`INV-2O25-0I23` -> `INV-2025-0123`,
    `GST/2O25/O123` -> `GST/2025/0123`, `TP-O0123` -> `TP-00123`).
    """
    raw_clean = strip_ocr_edge_noise(raw).replace("|", "1").replace("!", "1").replace("l", "1")
    s = raw_clean.upper().replace(" ", "")
    if not s:
        return ""
    tokens = re.split(r"([-/])", s)
    out: list[str] = []
    for idx, tok in enumerate(tokens):
        if tok in ("-", "/"):
            out.append(tok)
        elif idx == 0 and len(tok) <= 4:
            fixed_alpha = tok.translate(TO_ALPHA)
            out.append(fixed_alpha if fixed_alpha in {"INV", "GST", "TP", "BILL", "PO", "TX", "REF"} else tok)
        elif idx >= 2 or re.search(r"\d", tok):
            out.append(tok.translate(TO_DIGIT))
        else:
            out.append(tok)
    return "".join(out)


def correct_gstin(raw: str) -> str:
    """
    Enforce the 15-character Indian GSTIN positional format:
      [0:2]   State code (2 digits)
      [2:7]   PAN alpha (5 letters)
      [7:11]  PAN numeric (4 digits)
      [11]    PAN check alpha (1 letter)
      [12]    Entity code (1 alnum, usually digit 1-9)
      [13]    Default 'Z'
      [14]    Checksum (1 alnum)
    """
    raw_clean = strip_ocr_edge_noise(raw).replace("|", "1").replace("!", "1").replace("l", "1")
    s = re.sub(r"[^A-Za-z0-9]", "", raw_clean).upper()
    if len(s) != 15:
        return s
    chars = list(s)
    for i in (0, 1, 7, 8, 9, 10):
        chars[i] = chars[i].translate(TO_DIGIT)
    for i in (2, 3, 4, 5, 6, 11):
        chars[i] = chars[i].translate(TO_ALPHA)
    chars[13] = "Z"
    return "".join(chars)


def validate_and_reconcile_invoice(
    invoice: dict[str, Any],
    seen_serials: set[str] | None = None,
) -> dict[str, Any]:
    """
    Validate a structured invoice dict for:
    - Line arithmetic (`qty * unit_price == line_total`, tol 0.05)
    - Serial count match (`len(serial_numbers) == qty` for non-service items)
    - Duplicate serial numbers (within invoice and across batch if `seen_serials` passed)
    - Grand total match (`subtotal + tax_total == grand_total`, tol 1.00)
    Returns validation report with flags and reconciled numeric suggestions.
    """
    flags: list[str] = []
    line_checks: list[dict[str, Any]] = []
    computed_subtotal = 0.0
    local_serials: set[str] = set()
    dup_serials: list[str] = []

    for it in invoice.get("items", []):
        qty = parse_amount_float(it.get("qty"), default=0.0) or 0.0
        unit_price = parse_amount_float(it.get("unit_price"), default=0.0) or 0.0
        line_total = parse_amount_float(it.get("line_total"), default=0.0) or 0.0
        expected_total = round(qty * unit_price, 2)
        arith_ok = abs(expected_total - line_total) <= 0.05
        if not arith_ok:
            flags.append("line_arithmetic_mismatch")
        computed_subtotal += expected_total

        cat = str(it.get("category", "")).lower()
        serials = [correct_serial(sn) for sn in it.get("serial_numbers", []) if str(sn).strip()]
        is_service = cat == "service"
        serial_count_ok = True if is_service else (len(serials) == int(round(qty)))
        if not serial_count_ok:
            flags.append("serial_count_mismatch")

        for sn in serials:
            if sn in local_serials or (seen_serials is not None and sn in seen_serials):
                dup_serials.append(sn)
                flags.append("duplicate_serial_number")
            local_serials.add(sn)

        line_checks.append(
            {
                "line_no": it.get("line_no"),
                "expected_line_total": expected_total,
                "reported_line_total": line_total,
                "arithmetic_ok": arith_ok,
                "serial_count_ok": serial_count_ok,
                "cleaned_serials": serials,
            }
        )

    if seen_serials is not None:
        seen_serials.update(local_serials)

    reported_subtotal = parse_amount_float(invoice.get("subtotal"), default=computed_subtotal) or 0.0
    tax_total = parse_amount_float(invoice.get("tax_total"), default=0.0) or 0.0
    reported_grand = parse_amount_float(invoice.get("grand_total"), default=0.0) or 0.0
    expected_grand = round(reported_subtotal + tax_total, 2)
    grand_ok = abs(expected_grand - reported_grand) <= 1.00
    if not grand_ok:
        flags.append("grand_total_mismatch")

    return {
        "valid": len(flags) == 0,
        "flags": sorted(set(flags)),
        "duplicate_serials": sorted(set(dup_serials)),
        "computed_subtotal": round(computed_subtotal, 2),
        "expected_grand_total": expected_grand,
        "reported_grand_total": reported_grand,
        "grand_total_ok": grand_ok,
        "line_checks": line_checks,
    }


def correct_by_field_type(raw: str, field_type: str) -> str:
    """Dispatch OCR post-correction based on field type."""
    if field_type == "serial_no":
        return correct_serial(raw)
    if field_type == "amount":
        return correct_numeric_amount(raw)
    if field_type == "date":
        return correct_date(raw)
    if field_type == "invoice_no":
        return correct_invoice_no(raw)
    if field_type == "gstin":
        return correct_gstin(raw)
    return strip_ocr_edge_noise(raw)


def evaluate_benchmark(bench_path: Path, report_path: Path) -> dict[str, Any]:
    """Run quantitative CER and Exact Match evaluation on the OCR benchmark."""
    rows = [
        json.loads(line)
        for line in bench_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    by_type: dict[str, dict[str, list[float]]] = {}
    all_raw_em, all_fix_em = [], []
    all_raw_cer, all_fix_cer = [], []
    sample_fixes: list[dict[str, str]] = []

    for r in rows:
        ft = r["field_type"]
        raw = r["noisy_ocr"]
        ref = r["ground_truth"]
        pred = correct_by_field_type(raw, ft)

        r_em = 1.0 if raw.strip() == ref.strip() else 0.0
        f_em = 1.0 if pred == ref else 0.0
        r_cer = cer(raw, ref)
        f_cer = cer(pred, ref)

        bucket = by_type.setdefault(ft, {"raw_em": [], "fix_em": [], "raw_cer": [], "fix_cer": []})
        bucket["raw_em"].append(r_em)
        bucket["fix_em"].append(f_em)
        bucket["raw_cer"].append(r_cer)
        bucket["fix_cer"].append(f_cer)

        all_raw_em.append(r_em)
        all_fix_em.append(f_em)
        all_raw_cer.append(r_cer)
        all_fix_cer.append(f_cer)

        if f_em == 1.0 and r_em == 0.0 and len(sample_fixes) < 12:
            sample_fixes.append({"field_type": ft, "raw": raw, "corrected": pred, "gt": ref})

    def _avg(xs: list[float]) -> float:
        return round(sum(xs) / max(1, len(xs)), 4)

    summary_by_type = {}
    for ft, b in sorted(by_type.items()):
        raw_cer_v = _avg(b["raw_cer"])
        fix_cer_v = _avg(b["fix_cer"])
        summary_by_type[ft] = {
            "count": len(b["raw_em"]),
            "raw_exact_match": _avg(b["raw_em"]),
            "corrected_exact_match": _avg(b["fix_em"]),
            "exact_match_gain": round(_avg(b["fix_em"]) - _avg(b["raw_em"]), 4),
            "raw_cer": raw_cer_v,
            "corrected_cer": fix_cer_v,
            "cer_reduction_pct": round((raw_cer_v - fix_cer_v) / max(1e-9, raw_cer_v) * 100, 2),
        }

    overall_raw_cer = _avg(all_raw_cer)
    overall_fix_cer = _avg(all_fix_cer)
    report = {
        "benchmark_samples": len(rows),
        "overall": {
            "raw_exact_match": _avg(all_raw_em),
            "corrected_exact_match": _avg(all_fix_em),
            "exact_match_gain": round(_avg(all_fix_em) - _avg(all_raw_em), 4),
            "raw_cer": overall_raw_cer,
            "corrected_cer": overall_fix_cer,
            "cer_reduction_pct": round(
                (overall_raw_cer - overall_fix_cer) / max(1e-9, overall_raw_cer) * 100, 2
            ),
        },
        "by_field_type": summary_by_type,
        "sample_corrections": sample_fixes,
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def main() -> None:
    bench = CLEANED_DIR / "ocr_correction_benchmark.jsonl"
    if not bench.exists():
        raise FileNotFoundError(f"Benchmark not found: {bench}. Run ml/clean_dataset.py first.")
    out = ARTIFACTS_DIR / "ocr_correction_report.json"
    report = evaluate_benchmark(bench, out)
    ov = report["overall"]
    print(f"=== OCR Post-Correction Evaluation ({report['benchmark_samples']} samples) ===")
    print(f"  Exact Match: {ov['raw_exact_match']*100:.2f}% -> {ov['corrected_exact_match']*100:.2f}% (+{ov['exact_match_gain']*100:.2f} pp)")
    print(f"  CER:         {ov['raw_cer']*100:.2f}% -> {ov['corrected_cer']*100:.2f}% ({ov['cer_reduction_pct']:.1f}% relative reduction)")
    for ft, st in report["by_field_type"].items():
        print(
            f"    [{ft:10s}] n={st['count']:3d} | EM {st['raw_exact_match']*100:5.1f}% -> {st['corrected_exact_match']*100:5.1f}% "
            f"| CER {st['raw_cer']*100:5.2f}% -> {st['corrected_cer']*100:5.2f}% (-{st['cer_reduction_pct']:.1f}%)"
        )
    print(f"Saved -> {out}")


if __name__ == "__main__":
    main()

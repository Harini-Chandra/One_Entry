#!/usr/bin/env python3
"""
Train, tune, compare, and export OneEntry's local ML models:

1. Invoice OCR Line / Token Key-Information Classifier (11 classes):
   - Baseline:  Deterministic keyword/regex matcher (legacy parser baseline)
   - Default:   Word TF-IDF + LogisticRegression (untuned)
   - Tuned:     FeatureUnion(Word TF-IDF + Char-wb TF-IDF) + GridSearchCV
                (5-fold StratifiedKFold) comparing LogisticRegression & LinearSVC
   Evaluated strictly on held-out `datasets/cleaned/test.jsonl` (zero leakage).

2. Automatic Schema Field Matching (Rahm & Bernstein, 2001):
   - Baseline:  Exact normalized string match against canonical field names
   - Hybrid ML: Tuned Character n-gram TF-IDF cosine + RapidFuzz similarity +
                token-overlap ensemble evaluated via 5-fold Stratified CV on
                unseen supplier headers (`datasets/cleaned/schema_matching_pairs.jsonl`).

Saves artifacts to `ml/artifacts/`:
  - field_classifier_pipeline.joblib
  - schema_matcher_model.json         (compact JS-ready weights/prototypes)
  - evaluation_report.json            (all verified before/after metrics)
"""

from __future__ import annotations

import json
import re
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from rapidfuzz import fuzz
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
)
from sklearn.model_selection import GridSearchCV, StratifiedKFold
from sklearn.pipeline import FeatureUnion, Pipeline
from sklearn.svm import LinearSVC

REPO_ROOT = Path(__file__).resolve().parents[1]
CLEANED_DIR = REPO_ROOT / "datasets" / "cleaned"
ARTIFACTS_DIR = REPO_ROOT / "ml" / "artifacts"
ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
SEED = 42


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    return [
        json.loads(line)
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]


# ---------------------------------------------------------------------------
# Task A: 11-Class Invoice OCR Line Classifier
# ---------------------------------------------------------------------------

def baseline_keyword_regex_predict(texts: list[str]) -> list[str]:
    """Simple keyword/regex rule baseline typical of legacy invoice parsers."""
    preds: list[str] = []
    for t in texts:
        tl = t.lower().strip()
        if re.search(r"\b(serial|s/n|sn)\b", tl):
            preds.append("SERIAL_NO")
        elif re.search(r"\b(inv|invoice|bill\s*no|tax\s*inv)\b", tl) and re.search(r"\d", tl):
            preds.append("INVOICE_NO")
        elif re.search(r"\b(gst|vat|cgst|sgst|igst|tax)\b", tl) and re.search(r"\d", tl):
            preds.append("TAX_GST")
        elif re.search(r"\b(grand\s*total|total\s*due|net\s*payable|total)\b", tl):
            preds.append("TOTAL")
        elif re.search(r"\b(date|dated)\b", tl) or re.search(r"\d{1,4}[/-]\d{1,2}[/-]\d{2,4}", tl):
            preds.append("DATE")
        elif re.search(r"\b(qty|quantity|nos|pcs|units)\b", tl):
            preds.append("QTY")
        elif re.search(r"\b(model|sku|part\s*no|p/n|mpn)\b", tl):
            preds.append("MODEL")
        elif re.search(r"\b(pvt|ltd|inc|llc|sdn|bhd|solutions|systems|technologies)\b", tl):
            preds.append("SUPPLIER")
        elif re.search(r"\b(rs\.?|inr|\$|rm|rate|price)\b", tl) or re.match(r"^\d+[.,]\d{2}$", tl):
            preds.append("PRICE")
        else:
            preds.append("OTHER")
    return preds


def run_field_classifier_experiment() -> dict[str, Any]:
    train = load_jsonl(CLEANED_DIR / "train.jsonl")
    val = load_jsonl(CLEANED_DIR / "val.jsonl")
    test = load_jsonl(CLEANED_DIR / "test.jsonl")

    X_train = [r["text"] for r in train]
    y_train = [r["label"] for r in train]
    X_val = [r["text"] for r in val]
    y_val = [r["label"] for r in val]
    X_test = [r["text"] for r in test]
    y_test = [r["label"] for r in test]

    # Verify zero text leakage across splits
    train_set = {x.lower().strip() for x in X_train}
    test_set = {x.lower().strip() for x in X_test}
    overlap = len(train_set & test_set)
    assert overlap == 0, f"Detected train/test text leakage: {overlap} overlapping lines!"

    labels = sorted(set(y_train) | set(y_val) | set(y_test))

    # 1. Baseline: keyword/regex matcher
    base_val_pred = baseline_keyword_regex_predict(X_val)
    base_test_pred = baseline_keyword_regex_predict(X_test)
    base_metrics = {
        "val_accuracy": round(float(accuracy_score(y_val, base_val_pred)), 4),
        "val_macro_f1": round(float(f1_score(y_val, base_val_pred, average="macro", zero_division=0)), 4),
        "test_accuracy": round(float(accuracy_score(y_test, base_test_pred)), 4),
        "test_macro_f1": round(float(f1_score(y_test, base_test_pred, average="macro", zero_division=0)), 4),
        "test_micro_f1": round(float(f1_score(y_test, base_test_pred, average="micro", zero_division=0)), 4),
        "test_weighted_f1": round(float(f1_score(y_test, base_test_pred, average="weighted", zero_division=0)), 4),
    }

    # 2. Untuned default ML model: Word TF-IDF + LogisticRegression
    default_pipe = Pipeline(
        [
            ("tfidf", TfidfVectorizer(ngram_range=(1, 2), max_features=12000)),
            ("clf", LogisticRegression(max_iter=1000, random_state=SEED)),
        ]
    )
    default_pipe.fit(X_train, y_train)
    def_val_pred = default_pipe.predict(X_val)
    def_test_pred = default_pipe.predict(X_test)
    default_metrics = {
        "val_accuracy": round(float(accuracy_score(y_val, def_val_pred)), 4),
        "val_macro_f1": round(float(f1_score(y_val, def_val_pred, average="macro", zero_division=0)), 4),
        "test_accuracy": round(float(accuracy_score(y_test, def_test_pred)), 4),
        "test_macro_f1": round(float(f1_score(y_test, def_test_pred, average="macro", zero_division=0)), 4),
        "test_micro_f1": round(float(f1_score(y_test, def_test_pred, average="micro", zero_division=0)), 4),
        "test_weighted_f1": round(float(f1_score(y_test, def_test_pred, average="weighted", zero_division=0)), 4),
    }

    # 3. Tuned hybrid char+word n-gram pipeline with GridSearchCV (5-fold StratifiedKFold)
    t0 = time.time()
    features = FeatureUnion(
        [
            (
                "word",
                TfidfVectorizer(
                    analyzer="word",
                    ngram_range=(1, 2),
                    sublinear_tf=True,
                    max_features=15000,
                    token_pattern=r"(?u)\b\w+\b|[/$#:%.-]",
                ),
            ),
            (
                "char_wb",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(2, 5),
                    sublinear_tf=True,
                    max_features=25000,
                ),
            ),
        ]
    )

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
    lr_pipe = Pipeline([("features", features), ("clf", LogisticRegression(max_iter=2000, random_state=SEED))])
    lr_grid = GridSearchCV(
        lr_pipe,
        param_grid={
            "clf__C": [1.0, 3.0, 8.0],
            "clf__class_weight": [None, "balanced"],
        },
        scoring="f1_macro",
        cv=cv,
        n_jobs=-1,
    )
    lr_grid.fit(X_train, y_train)

    svc_pipe = Pipeline([("features", features), ("clf", LinearSVC(random_state=SEED, max_iter=3000))])
    svc_grid = GridSearchCV(
        svc_pipe,
        param_grid={
            "clf__C": [0.3, 1.0, 3.0],
            "clf__class_weight": [None, "balanced"],
        },
        scoring="f1_macro",
        cv=cv,
        n_jobs=-1,
    )
    svc_grid.fit(X_train, y_train)
    tune_secs = round(time.time() - t0, 2)

    lr_val_f1 = float(f1_score(y_val, lr_grid.best_estimator_.predict(X_val), average="macro"))
    svc_val_f1 = float(f1_score(y_val, svc_grid.best_estimator_.predict(X_val), average="macro"))

    if svc_val_f1 >= lr_val_f1:
        best_name = "LinearSVC (Word+Char TF-IDF, tuned)"
        best_est = svc_grid.best_estimator_
        best_params = svc_grid.best_params_
        best_cv_f1 = float(svc_grid.best_score_)
    else:
        best_name = "LogisticRegression (Word+Char TF-IDF, tuned)"
        best_est = lr_grid.best_estimator_
        best_params = lr_grid.best_params_
        best_cv_f1 = float(lr_grid.best_score_)

    best_val_pred = best_est.predict(X_val)
    best_test_pred = best_est.predict(X_test)
    best_metrics = {
        "model_name": best_name,
        "best_params": best_params,
        "cv_5fold_macro_f1": round(best_cv_f1, 4),
        "tuning_time_seconds": tune_secs,
        "val_accuracy": round(float(accuracy_score(y_val, best_val_pred)), 4),
        "val_macro_f1": round(float(f1_score(y_val, best_val_pred, average="macro", zero_division=0)), 4),
        "test_accuracy": round(float(accuracy_score(y_test, best_test_pred)), 4),
        "test_macro_f1": round(float(f1_score(y_test, best_test_pred, average="macro", zero_division=0)), 4),
        "test_micro_f1": round(float(f1_score(y_test, best_test_pred, average="micro", zero_division=0)), 4),
        "test_weighted_f1": round(float(f1_score(y_test, best_test_pred, average="weighted", zero_division=0)), 4),
        "lr_val_macro_f1": round(lr_val_f1, 4),
        "svc_val_macro_f1": round(svc_val_f1, 4),
    }

    # Save trained best pipeline artifact
    model_path = ARTIFACTS_DIR / "field_classifier_pipeline.joblib"
    joblib.dump(best_est, model_path, compress=3)

    per_class = classification_report(y_test, best_test_pred, labels=labels, output_dict=True, zero_division=0)
    per_class_clean = {
        lbl: {
            "precision": round(float(per_class[lbl]["precision"]), 4),
            "recall": round(float(per_class[lbl]["recall"]), 4),
            "f1": round(float(per_class[lbl]["f1-score"]), 4),
            "support": int(per_class[lbl]["support"]),
        }
        for lbl in labels
    }

    cm = confusion_matrix(y_test, best_test_pred, labels=labels).tolist()
    errors = []
    for txt, yt, yp, rec in zip(X_test, y_test, best_test_pred, test):
        if yt != yp and len(errors) < 15:
            errors.append({"text": txt, "true": yt, "pred": yp, "source": rec.get("source", "")})

    return {
        "split_sizes": {"train": len(X_train), "val": len(X_val), "test": len(X_test)},
        "train_test_text_overlap": overlap,
        "labels": labels,
        "baseline_keyword_regex": base_metrics,
        "untuned_word_tfidf_lr": default_metrics,
        "tuned_hybrid_model": best_metrics,
        "improvement_vs_baseline": {
            "accuracy_gain_pp": round((best_metrics["test_accuracy"] - base_metrics["test_accuracy"]) * 100, 2),
            "macro_f1_gain_pp": round((best_metrics["test_macro_f1"] - base_metrics["test_macro_f1"]) * 100, 2),
        },
        "improvement_vs_untuned": {
            "accuracy_gain_pp": round((best_metrics["test_accuracy"] - default_metrics["test_accuracy"]) * 100, 2),
            "macro_f1_gain_pp": round((best_metrics["test_macro_f1"] - default_metrics["test_macro_f1"]) * 100, 2),
        },
        "per_class_test": per_class_clean,
        "confusion_matrix": {"labels": labels, "matrix": cm},
        "sample_errors": errors,
        "artifact_path": str(model_path.relative_to(REPO_ROOT)),
        "artifact_size_kb": round(model_path.stat().st_size / 1024, 1),
    }


# ---------------------------------------------------------------------------
# Task B: Automatic Schema Field Matching (Rahm & Bernstein, 2001)
# ---------------------------------------------------------------------------

def _norm_header(h: str) -> str:
    s = re.sub(r"[_\-/.#()]+", " ", h.lower())
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _token_jaccard(a: str, b: str) -> float:
    sa = set(_norm_header(a).split())
    sb = set(_norm_header(b).split())
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


def _score_hybrid(
    query: str,
    prototypes_by_field: dict[str, list[str]],
    vec: TfidfVectorizer,
    proto_matrix: dict[str, np.ndarray],
    weights: tuple[float, float, float],
) -> list[tuple[str, float]]:
    w_tfidf, w_fuzzy, w_tok = weights
    qn = _norm_header(query)
    qv = vec.transform([qn])
    scored: list[tuple[str, float]] = []
    for field, protos in prototypes_by_field.items():
        # 1. Char n-gram TF-IDF max cosine similarity
        sims = (qv @ proto_matrix[field].T).toarray().ravel()
        s_tfidf = float(sims.max()) if sims.size else 0.0
        # 2. RapidFuzz max hybrid ratio (normalized 0..1)
        s_fuzzy = max(
            (0.55 * fuzz.ratio(qn, _norm_header(p)) + 0.45 * fuzz.token_set_ratio(qn, _norm_header(p))) / 100.0
            for p in protos
        )
        # 3. Token Jaccard overlap
        s_tok = max(_token_jaccard(qn, p) for p in protos)
        total = w_tfidf * s_tfidf + w_fuzzy * s_fuzzy + w_tok * s_tok
        scored.append((field, total))
    scored.sort(key=lambda x: x[1], reverse=True)
    return scored


def run_schema_matching_experiment() -> dict[str, Any]:
    rows = load_jsonl(CLEANED_DIR / "schema_matching_pairs.jsonl")
    headers = [r["source_header"] for r in rows]
    targets = [r["target_field"] for r in rows]
    canonical_fields = sorted(set(targets))

    skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)

    # Baseline: Exact normalized string match against canonical field name only
    exact_top1 = 0
    for h, t in zip(headers, targets):
        pred = _norm_header(h).replace(" ", "_")
        if pred == t:
            exact_top1 += 1
    baseline_acc = exact_top1 / len(rows)

    # Candidate weight grids for hybrid Rahm & Bernstein (2001) matcher
    weight_grid = [
        (1.0, 0.0, 0.0),  # TF-IDF only
        (0.0, 1.0, 0.0),  # Fuzzy only
        (0.45, 0.40, 0.15),
        (0.50, 0.35, 0.15),
        (0.55, 0.35, 0.10),
        (0.35, 0.50, 0.15),
    ]

    grid_results: dict[str, dict[str, float]] = {}
    best_weights = weight_grid[0]
    best_top1 = -1.0
    best_detail: dict[str, Any] = {}

    for weights in weight_grid:
        top1_hits = 0
        top3_hits = 0
        rr_sum = 0.0
        sample_preds: list[dict[str, Any]] = []

        for fold_idx, (tr_idx, te_idx) in enumerate(skf.split(headers, targets)):
            protos: dict[str, list[str]] = defaultdict(list)
            train_texts: list[str] = []
            for i in tr_idx:
                protos[targets[i]].append(headers[i])
                train_texts.append(_norm_header(headers[i]))
            vec = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), sublinear_tf=True)
            vec.fit(train_texts)
            proto_matrix = {
                f: vec.transform([_norm_header(p) for p in ps]) for f, ps in protos.items()
            }

            for i in te_idx:
                ranked = _score_hybrid(headers[i], protos, vec, proto_matrix, weights)
                ranked_fields = [f for f, _ in ranked]
                if ranked_fields[0] == targets[i]:
                    top1_hits += 1
                if targets[i] in ranked_fields[:3]:
                    top3_hits += 1
                rank = ranked_fields.index(targets[i]) + 1
                rr_sum += 1.0 / rank
                if fold_idx == 0 and len(sample_preds) < 12:
                    sample_preds.append(
                        {
                            "input_header": headers[i],
                            "true_field": targets[i],
                            "pred_top1": ranked_fields[0],
                            "score": round(ranked[0][1], 4),
                            "correct": ranked_fields[0] == targets[i],
                        }
                    )

        top1 = top1_hits / len(rows)
        top3 = top3_hits / len(rows)
        mrr = rr_sum / len(rows)
        wkey = f"tfidf={weights[0]}_fuzzy={weights[1]}_tok={weights[2]}"
        grid_results[wkey] = {
            "top1_accuracy": round(top1, 4),
            "top3_accuracy": round(top3, 4),
            "mrr": round(mrr, 4),
        }
        if top1 > best_top1:
            best_top1 = top1
            best_weights = weights
            best_detail = {
                "top1_accuracy": round(top1, 4),
                "top3_accuracy": round(top3, 4),
                "mrr": round(mrr, 4),
                "sample_predictions": sample_preds,
            }

    # Export compact JS-ready schema matcher model JSON for zero-backend React integration
    all_protos: dict[str, list[str]] = defaultdict(list)
    for r in rows:
        all_protos[r["target_field"]].append(r["source_header"])

    # Fit final char-ngram vocabulary & top discriminative weights per field (compact!)
    vec_full = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), sublinear_tf=True)
    corpus = [_norm_header(h) for h in headers]
    vec_full.fit(corpus)
    vocab_names = vec_full.get_feature_names_out()
    idf_map = {str(tok): round(float(val), 4) for tok, val in zip(vocab_names, vec_full.idf_)}

    field_meta = {
        "invoice_no": {"label": "Invoice Number", "destination": "billing.invoice_no", "type": "string"},
        "invoice_date": {"label": "Invoice Date", "destination": "billing.invoice_date", "type": "date"},
        "supplier_name": {"label": "Supplier / Vendor", "destination": "suppliers.name", "type": "string"},
        "supplier_gstin": {"label": "Supplier GSTIN / Tax ID", "destination": "suppliers.gstin", "type": "string"},
        "product_name": {"label": "Product Description", "destination": "inventory.product_name", "type": "string"},
        "model_code": {"label": "Model / SKU Code", "destination": "inventory.model_code", "type": "string"},
        "qty": {"label": "Quantity", "destination": "inventory.qty", "type": "number"},
        "unit_price": {"label": "Unit Price", "destination": "inventory.unit_price", "type": "currency"},
        "serial_no": {"label": "Serial Number", "destination": "inventory.serial_numbers", "type": "serial"},
        "line_total": {"label": "Line Total", "destination": "billing.line_total", "type": "currency"},
        "tax_gst": {"label": "Tax / GST Amount", "destination": "billing.tax_total", "type": "currency"},
        "grand_total": {"label": "Grand Total", "destination": "billing.grand_total", "type": "currency"},
        "warranty_months": {"label": "Warranty (Months)", "destination": "inventory.warranty_months", "type": "number"},
        "buyer_name": {"label": "Buyer / Customer", "destination": "billing.buyer_name", "type": "string"},
    }

    js_model = {
        "model": "OneEntry-SchemaMatcher-v1",
        "reference": "Rahm & Bernstein (2001) hybrid schema matching",
        "char_ngram_range": [2, 4],
        "weights": {
            "tfidf_char_ngram": best_weights[0],
            "fuzzy_similarity": best_weights[1],
            "token_overlap": best_weights[2],
        },
        "cv_5fold_metrics": {
            "baseline_exact_match_top1": round(baseline_acc, 4),
            "hybrid_top1_accuracy": best_detail["top1_accuracy"],
            "hybrid_top3_accuracy": best_detail["top3_accuracy"],
            "hybrid_mrr": best_detail["mrr"],
        },
        "fields": {
            f: {
                **field_meta.get(f, {"label": f, "destination": f, "type": "string"}),
                "synonyms": sorted(set(all_protos[f])),
            }
            for f in canonical_fields
        },
        "idf": idf_map,
    }
    js_model_path = ARTIFACTS_DIR / "schema_matcher_model.json"
    js_model_path.write_text(json.dumps(js_model, indent=2), encoding="utf-8")

    return {
        "total_pairs": len(rows),
        "num_canonical_fields": len(canonical_fields),
        "baseline_exact_match": {"top1_accuracy": round(baseline_acc, 4)},
        "tfidf_only_5fold_cv": grid_results["tfidf=1.0_fuzzy=0.0_tok=0.0"],
        "fuzzy_only_5fold_cv": grid_results["tfidf=0.0_fuzzy=1.0_tok=0.0"],
        "tuned_hybrid_5fold_cv": {
            "weights": {
                "tfidf_char_ngram": best_weights[0],
                "fuzzy_similarity": best_weights[1],
                "token_overlap": best_weights[2],
            },
            **best_detail,
        },
        "improvement_vs_baseline": {
            "top1_gain_pp": round((best_detail["top1_accuracy"] - baseline_acc) * 100, 2),
        },
        "js_model_path": str(js_model_path.relative_to(REPO_ROOT)),
        "js_model_size_kb": round(js_model_path.stat().st_size / 1024, 1),
    }


def main() -> None:
    print("=== Running Task A: 11-Class Invoice OCR Line Classifier ===")
    cls_report = run_field_classifier_experiment()
    print(f"  Train/Val/Test: {cls_report['split_sizes']} (overlap={cls_report['train_test_text_overlap']})")
    b = cls_report["baseline_keyword_regex"]
    u = cls_report["untuned_word_tfidf_lr"]
    t = cls_report["tuned_hybrid_model"]
    print(f"  Baseline (Regex):        Test Acc={b['test_accuracy']*100:.2f}% | Macro F1={b['test_macro_f1']*100:.2f}%")
    print(f"  Default (Word LR):       Test Acc={u['test_accuracy']*100:.2f}% | Macro F1={u['test_macro_f1']*100:.2f}%")
    print(f"  Tuned ({t['model_name']}):")
    print(f"    5-fold CV Macro F1={t['cv_5fold_macro_f1']*100:.2f}% | Test Acc={t['test_accuracy']*100:.2f}% | Macro F1={t['test_macro_f1']*100:.2f}% | Micro F1={t['test_micro_f1']*100:.2f}%")
    print(f"    Params: {t['best_params']} ({t['tuning_time_seconds']}s)")
    print(f"    Gain vs Baseline: Acc +{cls_report['improvement_vs_baseline']['accuracy_gain_pp']:.2f} pp | Macro F1 +{cls_report['improvement_vs_baseline']['macro_f1_gain_pp']:.2f} pp")
    print(f"    Artifact: {cls_report['artifact_path']} ({cls_report['artifact_size_kb']} KB)")

    print("\n=== Running Task B: Automatic Schema Field Matching (Rahm & Bernstein 2001) ===")
    sm_report = run_schema_matching_experiment()
    print(f"  Pairs: {sm_report['total_pairs']} across {sm_report['num_canonical_fields']} canonical fields (5-fold Stratified CV)")
    print(f"  Baseline (Exact Match):  Top-1={sm_report['baseline_exact_match']['top1_accuracy']*100:.2f}%")
    print(f"  TF-IDF only (5-fold CV): Top-1={sm_report['tfidf_only_5fold_cv']['top1_accuracy']*100:.2f}% | Top-3={sm_report['tfidf_only_5fold_cv']['top3_accuracy']*100:.2f}%")
    print(f"  Fuzzy only  (5-fold CV): Top-1={sm_report['fuzzy_only_5fold_cv']['top1_accuracy']*100:.2f}% | Top-3={sm_report['fuzzy_only_5fold_cv']['top3_accuracy']*100:.2f}%")
    sh = sm_report["tuned_hybrid_5fold_cv"]
    print(f"  Tuned Hybrid (5-fold):   Top-1={sh['top1_accuracy']*100:.2f}% | Top-3={sh['top3_accuracy']*100:.2f}% | MRR={sh['mrr']:.4f}")
    print(f"    Weights: {sh['weights']} | Gain vs Exact Baseline: +{sm_report['improvement_vs_baseline']['top1_gain_pp']:.2f} pp")
    print(f"    JS Model: {sm_report['js_model_path']} ({sm_report['js_model_size_kb']} KB)")

    ocr_report_path = ARTIFACTS_DIR / "ocr_correction_report.json"
    ocr_report = json.loads(ocr_report_path.read_text(encoding="utf-8")) if ocr_report_path.exists() else {}

    full_report = {
        "project": "OneEntry",
        "generated_by": "ml/train_field_classifier.py",
        "task_a_field_classification": cls_report,
        "task_b_schema_matching": sm_report,
        "task_c_ocr_post_correction": ocr_report,
    }
    eval_path = ARTIFACTS_DIR / "evaluation_report.json"
    eval_path.write_text(json.dumps(full_report, indent=2), encoding="utf-8")
    print(f"\nSaved complete evaluation report -> {eval_path}")


if __name__ == "__main__":
    main()

/**
 * Automatic Schema Matching service inspired by Rahm & Bernstein (2001)
 * (cited in Slide 4 of OneEntry_Presentation.pptx).
 *
 * Uses the trained hybrid ensemble weights & synonym prototypes exported from
 * our Python ML pipeline (src/data/schema_matcher_model.json):
 *   - TF-IDF char n-gram cosine similarity (weight: 0.35)
 *   - Normalized character bigram Dice / fuzzy similarity (weight: 0.50)
 *   - Token Jaccard overlap (weight: 0.15)
 */
import { SOURCE_FIELDS } from '../models/invoiceModels.js';
import mlModel from '../data/schema_matcher_model.json';

const FIELD_ID_MAP = {
  invoice_no: 'invoiceNumber',
  invoice_date: 'invoiceDate',
  supplier_name: 'supplier',
  product_name: 'productName',
  model_code: 'model',
  qty: 'quantity',
  unit_price: 'price',
  line_total: 'lineTotal',
  serial_no: 'serialNumber',
};

const EXTRA_SYNONYMS = {
  invoiceNumber: ['po reference', 'voucher no', 'invoice #', 'bill #'],
  invoiceDate: ['purchase date', 'voucher date', 'dated'],
  supplier: ['party ledger', 'vendor name', 'billed by'],
  productName: ['particulars', 'goods', 'item name'],
  model: ['model sku', 'part no', 'catalog', 'variant'],
  hsn: ['hsn', 'sac', 'hsn code', 'hsn sac', 'tax code', 'category code', 'tariff'],
  quantity: ['stock quantity', 'billed qty', 'count', 'nos', 'pcs'],
  price: ['unit cost', 'purchase price', 'rate', 'cost', 'mrp'],
  lineTotal: ['extended cost', 'total price', 'net amount', 'value'],
  serialNumber: ['serial id', 'batch serial no', 'serial numbers', 'service tag', 'imei'],
};

const WEIGHTS = mlModel?.weights || {
  tfidf_char_ngram: 0.35,
  fuzzy_similarity: 0.5,
  token_overlap: 0.15,
};

export const SCHEMA_MATCHER_METADATA = {
  model: mlModel?.model || 'OneEntry-SchemaMatcher-v1',
  metrics: mlModel?.cv_5fold_metrics || {},
};

const COMBINED_LEXICON = (() => {
  const lex = {};
  for (const field of SOURCE_FIELDS) {
    lex[field.key] = new Set([field.label, ...(EXTRA_SYNONYMS[field.key] || [])]);
  }
  if (mlModel?.fields) {
    for (const [mlKey, info] of Object.entries(mlModel.fields)) {
      const targetKey = FIELD_ID_MAP[mlKey];
      if (targetKey && lex[targetKey] && Array.isArray(info.synonyms)) {
        for (const syn of info.synonyms) lex[targetKey].add(syn);
      }
    }
  }
  return Object.fromEntries(Object.entries(lex).map(([k, set]) => [k, Array.from(set)]));
})();

function normalize(str) {
  return String(str ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9# ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function charNgrams(str, minN = 2, maxN = 4) {
  const s = ` ${normalize(str)} `;
  const counts = new Map();
  for (let n = minN; n <= maxN; n++) {
    for (let i = 0; i <= s.length - n; i++) {
      const g = s.slice(i, i + n);
      counts.set(g, (counts.get(g) || 0) + 1);
    }
  }
  return counts;
}

function tfidfCosine(a, b) {
  const idfMap = mlModel?.idf || {};
  const ga = charNgrams(a);
  const gb = charNgrams(b);
  if (ga.size === 0 || gb.size === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [g, cnt] of ga.entries()) {
    const w = (1 + Math.log(cnt)) * (idfMap[g] ?? 1.0);
    normA += w * w;
    if (gb.has(g)) {
      const wb = (1 + Math.log(gb.get(g))) * (idfMap[g] ?? 1.0);
      dot += w * wb;
    }
  }
  for (const [g, cnt] of gb.entries()) {
    const w = (1 + Math.log(cnt)) * (idfMap[g] ?? 1.0);
    normB += w * w;
  }
  return normA > 0 && normB > 0 ? dot / Math.sqrt(normA * normB) : 0;
}

function diceSimilarity(a, b) {
  const s1 = ` ${normalize(a)} `;
  const s2 = ` ${normalize(b)} `;
  const b1 = new Set();
  const b2 = new Set();
  for (let i = 0; i < s1.length - 1; i++) b1.add(s1.slice(i, i + 2));
  for (let i = 0; i < s2.length - 1; i++) b2.add(s2.slice(i, i + 2));
  if (b1.size === 0 || b2.size === 0) return 0;
  let overlap = 0;
  for (const g of b1) if (b2.has(g)) overlap++;
  return (2 * overlap) / (b1.size + b2.size);
}

function tokenJaccard(a, b) {
  const ta = new Set(normalize(a).split(' ').filter(Boolean));
  const tb = new Set(normalize(b).split(' ').filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let overlap = 0;
  for (const t of ta) if (tb.has(t)) overlap++;
  return overlap / new Set([...ta, ...tb]).size;
}

function hybridScore(normInput, normCandidate) {
  if (normInput === normCandidate) return 1.0;
  const tfidf = tfidfCosine(normInput, normCandidate);
  const fuzzy = diceSimilarity(normInput, normCandidate);
  const token = tokenJaccard(normInput, normCandidate);
  const ensemble =
    WEIGHTS.tfidf_char_ngram * tfidf +
    WEIGHTS.fuzzy_similarity * fuzzy +
    WEIGHTS.token_overlap * token;
  const containsBoost =
    normInput.length >= 3 && (normInput.includes(normCandidate) || normCandidate.includes(normInput))
      ? 0.78
      : 0;
  return Math.max(ensemble, containsBoost);
}

export function matchHeaderToSourceField(headerText) {
  const norm = normalize(headerText);
  if (!norm) return { sourceKey: null, score: 0 };

  let best = { sourceKey: null, score: 0 };
  for (const field of SOURCE_FIELDS) {
    const candidates = COMBINED_LEXICON[field.key] || [field.label];
    for (const cand of candidates) {
      const score = hybridScore(norm, normalize(cand));
      if (score > best.score) {
        best = { sourceKey: field.key, score: Number(score.toFixed(3)) };
      }
    }
  }
  return best;
}

export function autoMatchDestinationHeaders(destinationHeaders = []) {
  const mapping = {};
  const scores = {};

  for (const header of destinationHeaders) {
    const trimmed = String(header ?? '').trim();
    if (!trimmed) continue;
    const match = matchHeaderToSourceField(trimmed);
    if (match.sourceKey && match.score >= 0.45) {
      if (!scores[match.sourceKey] || match.score > scores[match.sourceKey]) {
        mapping[match.sourceKey] = trimmed;
        scores[match.sourceKey] = Math.round(match.score * 100);
      }
    }
  }

  return { mapping, scores };
}

export function computeMappingConfidence(sourceKey, destinationHeader) {
  const norm = normalize(destinationHeader);
  if (!norm) return 0;
  const candidates = COMBINED_LEXICON[sourceKey] || [sourceKey];
  let best = 0;
  for (const cand of candidates) {
    const score = hybridScore(norm, normalize(cand));
    if (score > best) best = score;
  }
  return Math.round(best * 100);
}

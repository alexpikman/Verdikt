// server.ts
import "dotenv/config";
import express from "express";
import fs3 from "fs";
import path3 from "path";
import { z } from "zod";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// shared/regions.ts
var WB_REGIONS = [
  { id: "msk", city: "\u041C\u043E\u0441\u043A\u0432\u0430", region: "\u0426\u0424\u041E", dest: -1257786 },
  { id: "spb", city: "\u0421\u0430\u043D\u043A\u0442-\u041F\u0435\u0442\u0435\u0440\u0431\u0443\u0440\u0433", region: "\u0421\u0417\u0424\u041E", dest: -1192004 },
  { id: "kzn", city: "\u041A\u0430\u0437\u0430\u043D\u044C", region: "\u041F\u0424\u041E", dest: -2133466 },
  { id: "ekb", city: "\u0415\u043A\u0430\u0442\u0435\u0440\u0438\u043D\u0431\u0443\u0440\u0433", region: "\u0423\u0424\u041E", dest: -1113276 },
  { id: "nsk", city: "\u041D\u043E\u0432\u043E\u0441\u0438\u0431\u0438\u0440\u0441\u043A", region: "\u0421\u0424\u041E", dest: -364763 },
  { id: "krd", city: "\u041A\u0440\u0430\u0441\u043D\u043E\u0434\u0430\u0440", region: "\u042E\u0424\u041E", dest: 12358062 },
  { id: "nng", city: "\u041D\u0438\u0436\u043D\u0438\u0439 \u041D\u043E\u0432\u0433\u043E\u0440\u043E\u0434", region: "\u041F\u0424\u041E", dest: -1216601 },
  { id: "rnd", city: "\u0420\u043E\u0441\u0442\u043E\u0432-\u043D\u0430-\u0414\u043E\u043D\u0443", region: "\u042E\u0424\u041E", dest: -1257795 },
  { id: "smr", city: "\u0421\u0430\u043C\u0430\u0440\u0430", region: "\u041F\u0424\u041E", dest: -1257788 },
  { id: "ufa", city: "\u0423\u0444\u0430", region: "\u041F\u0424\u041E", dest: -1257789 },
  { id: "vrn", city: "\u0412\u043E\u0440\u043E\u043D\u0435\u0436", region: "\u0426\u0424\u041E", dest: -1029256 },
  { id: "che", city: "\u0427\u0435\u043B\u044F\u0431\u0438\u043D\u0441\u043A", region: "\u0423\u0424\u041E", dest: -1113274 },
  { id: "prm", city: "\u041F\u0435\u0440\u043C\u044C", region: "\u041F\u0424\u041E", dest: -1257790 },
  { id: "krs", city: "\u041A\u0440\u0430\u0441\u043D\u043E\u044F\u0440\u0441\u043A", region: "\u0421\u0424\u041E", dest: -1257792 },
  { id: "vlg", city: "\u0412\u043E\u043B\u0433\u043E\u0433\u0440\u0430\u0434", region: "\u042E\u0424\u041E", dest: -1257796 },
  { id: "vvo", city: "\u0412\u043B\u0430\u0434\u0438\u0432\u043E\u0441\u0442\u043E\u043A", region: "\u0414\u0424\u041E", dest: -5818883 },
  { id: "kgd", city: "\u041A\u0430\u043B\u0438\u043D\u0438\u043D\u0433\u0440\u0430\u0434", region: "\u0421\u0417\u0424\u041E", dest: -1257798 },
  { id: "minsk", city: "\u041C\u0438\u043D\u0441\u043A", region: "\u0411\u0435\u043B\u0430\u0440\u0443\u0441\u044C", dest: -59202 }
];
function findRegionByDest(dest) {
  return WB_REGIONS.find((r) => r.dest === dest);
}

// server/db.ts
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

// shared/settings.ts
var DEFAULT_SEARCH_SETTINGS = {
  dest: -1257786,
  minSimilarity: 20,
  limit: 8,
  weights: { price: 50, rating: 30, delivery: 20 }
};

// server/matcher.ts
var STOP_WORDS = /* @__PURE__ */ new Set([
  "\u0434\u043B\u044F",
  "\u0438",
  "\u0432",
  "\u0441",
  "\u043D\u0430",
  "\u043F\u043E",
  "\u043E\u0442",
  "\u0434\u043E",
  "\u0431\u0435\u0437",
  "the",
  "and",
  "for",
  "with"
]);
function normalizeWeights(weights) {
  const p = Math.max(0, Number.isFinite(weights.price) ? weights.price : 0);
  const r = Math.max(0, Number.isFinite(weights.rating) ? weights.rating : 0);
  const d = Math.max(0, Number.isFinite(weights.delivery) ? weights.delivery : 0);
  const total = p + r + d;
  if (total <= 0) {
    return { price: 0.5, rating: 0.3, delivery: 0.2 };
  }
  return {
    price: Number((p / total).toFixed(4)),
    rating: Number((r / total).toFixed(4)),
    delivery: Number((d / total).toFixed(4))
  };
}
function tokenize(text) {
  const cleaned = text.toLowerCase().replace(/ё/g, "\u0435").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!cleaned) return [];
  const raw = cleaned.split(/\s+/);
  const filtered = raw.filter((t) => t.length > 0 && !STOP_WORDS.has(t));
  return filtered.length > 0 ? filtered : raw;
}
function levenshteinRatio(a, b) {
  if (a === b) return 100;
  if (!a.length || !b.length) return 0;
  const prev = new Uint16Array(b.length + 1);
  const curr = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) {
    prev[j] = j;
  }
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? del < sub ? del : sub : ins < sub ? ins : sub;
    }
    prev.set(curr);
  }
  const distance = prev[b.length];
  const maxLen = Math.max(a.length, b.length);
  return (maxLen - distance) / maxLen * 100;
}
function tokenSetRatio(query, candidate) {
  const tokensA = new Set(tokenize(query));
  const tokensB = new Set(tokenize(candidate));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  const intersection = [];
  const diffAB = [];
  const diffBA = [];
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection.push(t);
    else diffAB.push(t);
  }
  for (const t of tokensB) {
    if (!tokensA.has(t)) diffBA.push(t);
  }
  intersection.sort();
  diffAB.sort();
  diffBA.sort();
  const sortedInter = intersection.join(" ");
  const combinedAB = [sortedInter, ...diffAB].filter(Boolean).join(" ").trim();
  const combinedBA = [sortedInter, ...diffBA].filter(Boolean).join(" ").trim();
  let stemHits = 0;
  for (const qt of tokensA) {
    if (tokensB.has(qt)) {
      stemHits += 1;
      continue;
    }
    for (const ct of tokensB) {
      if (qt.length >= 3 && (ct.startsWith(qt) || qt.startsWith(ct) || levenshteinRatio(qt, ct) >= 82)) {
        stemHits += 0.92;
        break;
      }
    }
  }
  const coverageRatio = stemHits / tokensA.size * 100;
  if (intersection.length === 0) {
    return Number(Math.max(levenshteinRatio(combinedAB, combinedBA), coverageRatio).toFixed(1));
  }
  return Number(
    Math.min(
      100,
      Math.max(
        levenshteinRatio(sortedInter, combinedAB),
        levenshteinRatio(sortedInter, combinedBA),
        levenshteinRatio(combinedAB, combinedBA),
        coverageRatio
      )
    ).toFixed(1)
  );
}
function computeBayesianRating(rating, reviewsCount, priorMean, confidenceThreshold = 50) {
  const safeRating = Math.max(0, Math.min(5, rating));
  const safeReviews = Math.max(0, reviewsCount);
  if (safeReviews === 0) return Number((priorMean * 0.85).toFixed(3));
  return Number(
    ((confidenceThreshold * priorMean + safeReviews * safeRating) / (confidenceThreshold + safeReviews)).toFixed(3)
  );
}
function scoreOffers(rawOffers, query, weights, minSimilarity, capturedAt = (/* @__PURE__ */ new Date()).toISOString(), bypassSimilarity = false) {
  const weightsNormalized = normalizeWeights(weights);
  const matched = [];
  let filteredOutCount = 0;
  for (const offer of rawOffers) {
    const searchable = `${offer.brand} ${offer.title}`.trim();
    const similarity = bypassSimilarity ? 100 : tokenSetRatio(query, searchable);
    if (bypassSimilarity || similarity >= minSimilarity) {
      matched.push({ offer, similarity });
    } else {
      filteredOutCount += 1;
    }
  }
  if (matched.length === 0) {
    return {
      scored: [],
      filteredOutCount,
      weightsNormalized
    };
  }
  const ratedOffers = matched.filter((m) => m.offer.reviews_count > 0 && m.offer.rating > 0);
  const priorMean = ratedOffers.length > 0 ? ratedOffers.reduce((acc, m) => acc + m.offer.rating, 0) / ratedOffers.length : 4.3;
  const prices = matched.map((m) => m.offer.price).filter((p) => p > 0);
  const deliveries = matched.map((m) => m.offer.delivery_hours);
  const bayesianValues = matched.map(
    (m) => computeBayesianRating(m.offer.rating, m.offer.reviews_count, priorMean)
  );
  const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  const minDelivery = Math.min(...deliveries);
  const maxDelivery = Math.max(...deliveries);
  const minBayes = Math.min(...bayesianValues);
  const maxBayes = Math.max(...bayesianValues);
  const scored = matched.map((m, idx) => {
    const bayes = bayesianValues[idx];
    const normPrice = m.offer.price > 0 && maxPrice > minPrice ? (maxPrice - m.offer.price) / (maxPrice - minPrice) : m.offer.price > 0 ? 1 : 0;
    const normDelivery = maxDelivery > minDelivery ? (maxDelivery - m.offer.delivery_hours) / (maxDelivery - minDelivery) : 1;
    const normRating = maxBayes > minBayes ? (bayes - minBayes) / (maxBayes - minBayes) : m.offer.rating / 5;
    const integral = weightsNormalized.price * normPrice + weightsNormalized.rating * normRating + weightsNormalized.delivery * normDelivery;
    const { price_history: _ignoredHistory, ...restOffer } = m.offer;
    return {
      ...restOffer,
      similarity: m.similarity,
      bayesian_rating: bayes,
      norm_price: Number(normPrice.toFixed(4)),
      norm_rating: Number(normRating.toFixed(4)),
      norm_delivery: Number(normDelivery.toFixed(4)),
      score: Number((integral * 100).toFixed(1)),
      captured_at: capturedAt
    };
  });
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.price - b.price;
  });
  return {
    scored,
    filteredOutCount,
    weightsNormalized
  };
}
function rescoreSavedOffers(savedOffers, weights) {
  const weightsNormalized = normalizeWeights(weights);
  if (savedOffers.length === 0) {
    return { rescored: [], weightsNormalized };
  }
  const ratedOffers = savedOffers.filter((o) => o.reviews_count > 0 && o.rating > 0);
  const priorMean = ratedOffers.length > 0 ? ratedOffers.reduce((acc, o) => acc + o.rating, 0) / ratedOffers.length : 4.3;
  const prices = savedOffers.map((o) => o.price).filter((p) => p > 0);
  const deliveries = savedOffers.map((o) => o.delivery_hours);
  const bayesianValues = savedOffers.map(
    (o) => computeBayesianRating(o.rating, o.reviews_count, priorMean)
  );
  const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  const minDelivery = Math.min(...deliveries);
  const maxDelivery = Math.max(...deliveries);
  const minBayes = Math.min(...bayesianValues);
  const maxBayes = Math.max(...bayesianValues);
  const rescored = savedOffers.map((offer, idx) => {
    const bayes = bayesianValues[idx];
    const normPrice = offer.price > 0 && maxPrice > minPrice ? (maxPrice - offer.price) / (maxPrice - minPrice) : offer.price > 0 ? 1 : 0;
    const normDelivery = maxDelivery > minDelivery ? (maxDelivery - offer.delivery_hours) / (maxDelivery - minDelivery) : 1;
    const normRating = maxBayes > minBayes ? (bayes - minBayes) / (maxBayes - minBayes) : offer.rating / 5;
    const integral = weightsNormalized.price * normPrice + weightsNormalized.rating * normRating + weightsNormalized.delivery * normDelivery;
    return {
      ...offer,
      bayesian_rating: bayes,
      norm_price: Number(normPrice.toFixed(4)),
      norm_rating: Number(normRating.toFixed(4)),
      norm_delivery: Number(normDelivery.toFixed(4)),
      score: Number((integral * 100).toFixed(1))
    };
  });
  rescored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.price - b.price;
  });
  return { rescored, weightsNormalized };
}

// server/db.ts
var defaultDbPath = path.resolve(process.cwd(), "data", "pqmarket.db");
var configuredPath = process.env.PQ_DB_PATH ? path.resolve(process.cwd(), process.env.PQ_DB_PATH) : defaultDbPath;
var cwdPrefix = process.cwd() + path.sep;
var dbPath = configuredPath.startsWith(cwdPrefix) ? configuredPath : defaultDbPath;
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
var db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("foreign_keys = ON");
db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#005BFF',
    sort_order INTEGER NOT NULL DEFAULT 10,
    is_default INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sources_registry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    domain TEXT NOT NULL,
    category_id TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'marketplace',
    parser_mode TEXT NOT NULL DEFAULT 'gemini_search',
    brand_color TEXT NOT NULL DEFAULT '#005BFF',
    search_url_template TEXT NOT NULL DEFAULT '',
    priority INTEGER NOT NULL DEFAULT 5,
    enabled INTEGER NOT NULL DEFAULT 1,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS search_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    category_id TEXT NOT NULL DEFAULT 'products',
    limit_per_marketplace INTEGER NOT NULL,
    marketplaces_json TEXT NOT NULL,
    adapter_statuses_json TEXT NOT NULL DEFAULT '[]',
    verdict_json TEXT,
    reviews_json TEXT NOT NULL DEFAULT '[]',
    citations_json TEXT NOT NULL DEFAULT '[]',
    dest INTEGER NOT NULL,
    min_similarity REAL NOT NULL,
    allow_mock INTEGER NOT NULL DEFAULT 0,
    w_price REAL NOT NULL,
    w_rating REAL NOT NULL,
    w_delivery REAL NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS offers_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL,
    marketplace TEXT NOT NULL,
    platform_name TEXT,
    brand_color TEXT,
    sku TEXT NOT NULL,
    title TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL,
    old_price REAL,
    price_display TEXT,
    currency TEXT NOT NULL DEFAULT 'RUB',
    rating REAL NOT NULL,
    reviews_count INTEGER NOT NULL,
    delivery_hours INTEGER NOT NULL,
    delivery_text TEXT NOT NULL,
    similarity REAL NOT NULL,
    bayesian_rating REAL NOT NULL,
    norm_price REAL NOT NULL,
    norm_rating REAL NOT NULL,
    norm_delivery REAL NOT NULL,
    score REAL NOT NULL,
    url TEXT NOT NULL,
    reviews_url TEXT,
    image_url TEXT,
    image_big_url TEXT,
    source_note TEXT,
    pros_json TEXT,
    cons_json TEXT,
    trust_score REAL,
    trust_verdict TEXT,
    trust_reason TEXT,
    in_stock INTEGER NOT NULL DEFAULT 1,
    seller TEXT NOT NULL DEFAULT '',
    is_mock INTEGER NOT NULL DEFAULT 0,
    captured_at TEXT NOT NULL,
    FOREIGN KEY (run_id) REFERENCES search_runs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS external_price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    marketplace TEXT NOT NULL,
    sku TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    price REAL NOT NULL,
    UNIQUE (marketplace, sku, captured_at)
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS search_cache (
    cache_key TEXT PRIMARY KEY,
    category_id TEXT NOT NULL,
    query TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scheduled_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id TEXT NOT NULL,
    query TEXT NOT NULL,
    interval_minutes INTEGER NOT NULL DEFAULT 360,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    next_run_at TEXT NOT NULL,
    last_status TEXT NOT NULL DEFAULT 'idle',
    last_offers_count INTEGER NOT NULL DEFAULT 0,
    last_reviews_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    domain TEXT NOT NULL,
    category_id TEXT NOT NULL,
    parser_type TEXT NOT NULL,
    status TEXT NOT NULL,
    http_status INTEGER,
    latency_ms INTEGER NOT NULL,
    details TEXT NOT NULL,
    checked_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_offers_history_sku
    ON offers_history (marketplace, sku, captured_at);
  CREATE INDEX IF NOT EXISTS idx_offers_history_run
    ON offers_history (run_id);
  CREATE INDEX IF NOT EXISTS idx_external_price_history_sku
    ON external_price_history (marketplace, sku, captured_at);
  CREATE INDEX IF NOT EXISTS idx_sources_category
    ON sources_registry (category_id, enabled);
  CREATE INDEX IF NOT EXISTS idx_search_cache_expires
    ON search_cache (expires_at);
  CREATE INDEX IF NOT EXISTS idx_scheduled_due
    ON scheduled_tasks (enabled, next_run_at);
`);
function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (columns.some((col) => col.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}
var categoryVisibilityAdded = ensureColumn("categories", "enabled", "INTEGER NOT NULL DEFAULT 1");
if (categoryVisibilityAdded) db.prepare(`UPDATE categories SET enabled = CASE WHEN id = 'products' THEN 1 ELSE 0 END`).run();
ensureColumn("search_runs", "category_id", "TEXT NOT NULL DEFAULT 'products'");
ensureColumn("search_runs", "verdict_json", "TEXT");
ensureColumn("search_runs", "reviews_json", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("search_runs", "citations_json", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("offers_history", "image_url", "TEXT");
ensureColumn("offers_history", "image_big_url", "TEXT");
ensureColumn("offers_history", "source_note", "TEXT");
ensureColumn("offers_history", "platform_name", "TEXT");
ensureColumn("offers_history", "brand_color", "TEXT");
ensureColumn("offers_history", "price_display", "TEXT");
ensureColumn("offers_history", "reviews_url", "TEXT");
ensureColumn("offers_history", "pros_json", "TEXT");
ensureColumn("offers_history", "cons_json", "TEXT");
ensureColumn("offers_history", "trust_score", "REAL");
ensureColumn("offers_history", "trust_verdict", "TEXT");
ensureColumn("offers_history", "trust_reason", "TEXT");
function seedDefaultRegistryIfEmpty() {
  const catCount = db.prepare(`SELECT COUNT(*) AS cnt FROM categories`).get().cnt;
  if (catCount === 0) {
    const insCat = db.prepare(
      `INSERT INTO categories (id, name, description, accent_color, sort_order, is_default, enabled)
       VALUES (@id, @name, @description, @accent_color, @sort_order, @is_default, @enabled)`
    );
    const defaultCategories = [
      {
        id: "products",
        name: "\u0422\u043E\u0432\u0430\u0440\u044B",
        description: "\u041C\u0430\u0440\u043A\u0435\u0442\u043F\u043B\u0435\u0439\u0441\u044B, \u044D\u043B\u0435\u043A\u0442\u0440\u043E\u043D\u0438\u043A\u0430, \u0442\u0435\u0445\u043D\u0438\u043A\u0430, \u043E\u0434\u0435\u0436\u0434\u0430 \u0438 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043E\u0442\u0437\u044B\u0432\u043E\u0432",
        accent_color: "#005BFF",
        sort_order: 1,
        is_default: true,
        enabled: true
      },
      {
        id: "services",
        name: "\u0423\u0441\u043B\u0443\u0433\u0438",
        description: "\u041C\u0430\u0441\u0442\u0435\u0440\u0430, \u0440\u0435\u043C\u043E\u043D\u0442, \u043A\u043B\u0438\u043D\u0438\u043D\u0433, \u043C\u0435\u0434\u0438\u0446\u0438\u043D\u0430, \u0430\u0432\u0442\u043E\u0441\u0435\u0440\u0432\u0438\u0441 \u0438 \u0440\u0435\u043F\u0443\u0442\u0430\u0446\u0438\u044F",
        accent_color: "#7C3AED",
        sort_order: 2,
        is_default: false,
        enabled: false
      },
      {
        id: "real_estate",
        name: "\u041D\u0435\u0434\u0432\u0438\u0436\u0438\u043C\u043E\u0441\u0442\u044C",
        description: "\u041F\u043E\u043A\u0443\u043F\u043A\u0430 \u0438 \u0430\u0440\u0435\u043D\u0434\u0430 \u043A\u0432\u0430\u0440\u0442\u0438\u0440, \u0434\u043E\u043C\u043E\u0432 \u0438 \u043A\u043E\u043C\u043C\u0435\u0440\u0447\u0435\u0441\u043A\u0438\u0445 \u043F\u043E\u043C\u0435\u0449\u0435\u043D\u0438\u0439",
        accent_color: "#0F766E",
        sort_order: 3,
        is_default: false,
        enabled: false
      },
      {
        id: "jobs",
        name: "\u0420\u0430\u0431\u043E\u0442\u0430 \u0438 \u0444\u0440\u0438\u043B\u0430\u043D\u0441",
        description: "\u0412\u0430\u043A\u0430\u043D\u0441\u0438\u0438, \u0441\u0442\u0430\u0432\u043A\u0438, \u0440\u0430\u0431\u043E\u0442\u043E\u0434\u0430\u0442\u0435\u043B\u0438 \u0438 \u0437\u0430\u043A\u0430\u0437\u044B \u0434\u043B\u044F \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u0435\u0439",
        accent_color: "#EA580C",
        sort_order: 4,
        is_default: false,
        enabled: false
      },
      {
        id: "furniture",
        name: "\u041C\u0435\u0431\u0435\u043B\u044C",
        description: "\u0414\u0438\u0432\u0430\u043D\u044B, \u043A\u0443\u0445\u043D\u0438, \u0441\u0442\u043E\u043B\u044B, \u043C\u0430\u0442\u0440\u0430\u0441\u044B \u0438 \u043E\u0442\u0437\u044B\u0432\u044B \u043E \u0441\u0431\u043E\u0440\u043A\u0435 \u0438 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u0435",
        accent_color: "#B45309",
        sort_order: 5,
        is_default: false,
        enabled: false
      },
      {
        id: "restaurants",
        name: "\u0420\u0435\u0441\u0442\u043E\u0440\u0430\u043D\u044B \u0438 \u043A\u0430\u0444\u0435",
        description: "\u0421\u0440\u0435\u0434\u043D\u0438\u0439 \u0447\u0435\u043A, \u043E\u0446\u0435\u043D\u043A\u0438 \u043D\u0430 \u043A\u0430\u0440\u0442\u0430\u0445 \u0438 \u0436\u0438\u0432\u044B\u0435 \u043E\u0442\u0437\u044B\u0432\u044B \u043F\u043E\u0441\u0435\u0442\u0438\u0442\u0435\u043B\u0435\u0439",
        accent_color: "#E11D48",
        sort_order: 6,
        is_default: false,
        enabled: false
      }
    ];
    const tx = db.transaction(() => {
      for (const c of defaultCategories) {
        insCat.run({
          ...c,
          is_default: c.is_default ? 1 : 0,
          enabled: c.enabled ? 1 : 0
        });
      }
    });
    tx();
  }
  const srcCount = db.prepare(`SELECT COUNT(*) AS cnt FROM sources_registry`).get().cnt;
  if (srcCount === 0) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const insSrc = db.prepare(
      `INSERT INTO sources_registry (
        name, domain, category_id, source_type, parser_mode,
        brand_color, search_url_template, priority, enabled, notes, created_at
      ) VALUES (
        @name, @domain, @category_id, @source_type, @parser_mode,
        @brand_color, @search_url_template, @priority, 1, @notes, @created_at
      )`
    );
    const seedSources = [
      // Товары
      { name: "Wildberries", domain: "wildberries.ru", category_id: "products", source_type: "marketplace", parser_mode: "wb_direct", brand_color: "#CB11AB", search_url_template: "https://www.wildberries.ru/catalog/0/search.aspx?search={query}", priority: 10, notes: "\u041F\u0440\u044F\u043C\u043E\u0439 \u043F\u0430\u0440\u0441\u0435\u0440 \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A wbbasket.ru + \u0436\u0438\u0432\u043E\u0439 \u043F\u043E\u0438\u0441\u043A" },
      { name: "Ozon", domain: "ozon.ru", category_id: "products", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#005BFF", search_url_template: "https://www.ozon.ru/search/?text={query}", priority: 10, notes: "\u041F\u043E\u0438\u0441\u043A \u0447\u0435\u0440\u0435\u0437 \u0438\u043D\u0434\u0435\u043A\u0441 + Playwright \u0432 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u043E\u043C Python" },
      { name: "\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442", domain: "market.yandex.ru", category_id: "products", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#EAB308", search_url_template: "https://market.yandex.ru/search?text={query}", priority: 9, notes: "\u0421\u0440\u0430\u0432\u043D\u0435\u043D\u0438\u0435 \u0446\u0435\u043D \u0438 \u0440\u0435\u0439\u0442\u0438\u043D\u0433\u0430" },
      { name: "DNS", domain: "dns-shop.ru", category_id: "products", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#F97316", search_url_template: "https://www.dns-shop.ru/search/?q={query}", priority: 8, notes: "\u042D\u043B\u0435\u043A\u0442\u0440\u043E\u043D\u0438\u043A\u0430 \u0438 \u0431\u044B\u0442\u043E\u0432\u0430\u044F \u0442\u0435\u0445\u043D\u0438\u043A\u0430" },
      { name: "\u041C.\u0412\u0438\u0434\u0435\u043E", domain: "mvideo.ru", category_id: "products", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#DC2626", search_url_template: "https://www.mvideo.ru/product-list-page?q={query}", priority: 8, notes: "\u0411\u044B\u0442\u043E\u0432\u0430\u044F \u0442\u0435\u0445\u043D\u0438\u043A\u0430 \u0438 \u044D\u043B\u0435\u043A\u0442\u0440\u043E\u043D\u0438\u043A\u0430" },
      { name: "\u0421\u0438\u0442\u0438\u043B\u0438\u043D\u043A", domain: "citilink.ru", category_id: "products", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#F97316", search_url_template: "https://www.citilink.ru/search/?text={query}", priority: 8, notes: "\u041A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u044B, \u044D\u043B\u0435\u043A\u0442\u0440\u043E\u043D\u0438\u043A\u0430 \u0438 \u0442\u0435\u0445\u043D\u0438\u043A\u0430" },
      { name: "\u0410\u0432\u0438\u0442\u043E", domain: "avito.ru", category_id: "products", source_type: "classifier", parser_mode: "gemini_search", brand_color: "#0EA5E9", search_url_template: "https://www.avito.ru/?q={query}", priority: 7, notes: "\u041D\u043E\u0432\u044B\u0435 \u0438 \u0431/\u0443 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u044F" },
      { name: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A", domain: "otzovik.com", category_id: "products", source_type: "reviews", parser_mode: "gemini_search", brand_color: "#16A34A", search_url_template: "https://otzovik.com/?search_text={query}", priority: 9, notes: "\u041D\u0435\u0437\u0430\u0432\u0438\u0441\u0438\u043C\u044B\u0435 \u043E\u0442\u0437\u044B\u0432\u044B \u043F\u043E\u043A\u0443\u043F\u0430\u0442\u0435\u043B\u0435\u0439" },
      { name: "Irecommend", domain: "irecommend.ru", category_id: "products", source_type: "reviews", parser_mode: "gemini_search", brand_color: "#DB2777", search_url_template: "https://irecommend.ru/srch?query={query}", priority: 8, notes: "\u0420\u0430\u0437\u0432\u0451\u0440\u043D\u0443\u0442\u044B\u0435 \u043E\u0442\u0437\u044B\u0432\u044B \u0441 \u0444\u043E\u0442\u043E" },
      // Услуги
      { name: "\u041F\u0440\u043E\u0444\u0438.\u0440\u0443", domain: "profi.ru", category_id: "services", source_type: "aggregator", parser_mode: "gemini_search", brand_color: "#DC2626", search_url_template: "https://profi.ru/search/?query={query}", priority: 10, notes: "\u0421\u043F\u0435\u0446\u0438\u0430\u043B\u0438\u0441\u0442\u044B \u0438 \u043E\u0442\u0437\u044B\u0432\u044B \u043A\u043B\u0438\u0435\u043D\u0442\u043E\u0432" },
      { name: "\u0410\u0432\u0438\u0442\u043E \u0423\u0441\u043B\u0443\u0433\u0438", domain: "avito.ru", category_id: "services", source_type: "classifier", parser_mode: "gemini_search", brand_color: "#0EA5E9", search_url_template: "https://www.avito.ru/?q={query}", priority: 9, notes: "\u0427\u0430\u0441\u0442\u043D\u044B\u0435 \u043C\u0430\u0441\u0442\u0435\u0440\u0430 \u0438 \u043A\u043E\u043C\u043F\u0430\u043D\u0438\u0438" },
      { name: "\u042F\u043D\u0434\u0435\u043A\u0441 \u0423\u0441\u043B\u0443\u0433\u0438", domain: "uslugi.yandex.ru", category_id: "services", source_type: "aggregator", parser_mode: "gemini_search", brand_color: "#EAB308", search_url_template: "https://uslugi.yandex.ru/search?text={query}", priority: 9, notes: "\u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043D\u044B\u0435 \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u0438" },
      { name: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A", domain: "otzovik.com", category_id: "services", source_type: "reviews", parser_mode: "gemini_search", brand_color: "#16A34A", search_url_template: "https://otzovik.com/?search_text={query}", priority: 8, notes: "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0440\u0435\u043F\u0443\u0442\u0430\u0446\u0438\u0438 \u0441\u0435\u0440\u0432\u0438\u0441\u0430" },
      // Недвижимость
      { name: "\u0426\u0438\u0430\u043D", domain: "cian.ru", category_id: "real_estate", source_type: "aggregator", parser_mode: "gemini_search", brand_color: "#005BFF", search_url_template: "https://www.cian.ru/", priority: 10, notes: "\u041F\u043E\u043A\u0443\u043F\u043A\u0430 \u0438 \u0430\u0440\u0435\u043D\u0434\u0430 \u043D\u0435\u0434\u0432\u0438\u0436\u0438\u043C\u043E\u0441\u0442\u0438" },
      { name: "\u0410\u0432\u0438\u0442\u043E \u041D\u0435\u0434\u0432\u0438\u0436\u0438\u043C\u043E\u0441\u0442\u044C", domain: "avito.ru", category_id: "real_estate", source_type: "classifier", parser_mode: "gemini_search", brand_color: "#0EA5E9", search_url_template: "https://www.avito.ru/rossiya/nedvizhimost?q={query}", priority: 9, notes: "\u0421\u043E\u0431\u0441\u0442\u0432\u0435\u043D\u043D\u0438\u043A\u0438 \u0438 \u0430\u0433\u0435\u043D\u0442\u0441\u0442\u0432\u0430" },
      { name: "\u0414\u043E\u043C\u043A\u043B\u0438\u043A", domain: "domclick.ru", category_id: "real_estate", source_type: "aggregator", parser_mode: "gemini_search", brand_color: "#16A34A", search_url_template: "https://domclick.ru/", priority: 8, notes: "\u0412\u0442\u043E\u0440\u0438\u0447\u043D\u043E\u0435 \u0436\u0438\u043B\u044C\u0451 \u0438 \u043D\u043E\u0432\u043E\u0441\u0442\u0440\u043E\u0439\u043A\u0438" },
      { name: "\u042F\u043D\u0434\u0435\u043A\u0441 \u041D\u0435\u0434\u0432\u0438\u0436\u0438\u043C\u043E\u0441\u0442\u044C", domain: "realty.yandex.ru", category_id: "real_estate", source_type: "aggregator", parser_mode: "gemini_search", brand_color: "#EAB308", search_url_template: "https://realty.yandex.ru/", priority: 8, notes: "\u0410\u043D\u0430\u043B\u0438\u0442\u0438\u043A\u0430 \u0446\u0435\u043D \u0437\u0430 \u043C\xB2" },
      // Работа и фриланс
      { name: "HeadHunter", domain: "hh.ru", category_id: "jobs", source_type: "aggregator", parser_mode: "gemini_search", brand_color: "#E11D48", search_url_template: "https://hh.ru/search/vacancy?text={query}", priority: 10, notes: "\u0412\u0430\u043A\u0430\u043D\u0441\u0438\u0438 \u0438 \u0432\u0438\u043B\u043A\u0438 \u0437\u0430\u0440\u043F\u043B\u0430\u0442" },
      { name: "\u0425\u0430\u0431\u0440 \u0424\u0440\u0438\u043B\u0430\u043D\u0441", domain: "freelance.habr.com", category_id: "jobs", source_type: "aggregator", parser_mode: "gemini_search", brand_color: "#0284C7", search_url_template: "https://freelance.habr.com/tasks?q={query}", priority: 9, notes: "IT \u0438 digital \u0437\u0430\u043A\u0430\u0437\u044B" },
      { name: "Kwork", domain: "kwork.ru", category_id: "jobs", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#16A34A", search_url_template: "https://kwork.ru/search?query={query}", priority: 8, notes: "\u0424\u0438\u043A\u0441\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0435 \u0446\u0435\u043D\u044B \u043D\u0430 \u0444\u0440\u0438\u043B\u0430\u043D\u0441" },
      { name: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A (\u0440\u0430\u0431\u043E\u0442\u043E\u0434\u0430\u0442\u0435\u043B\u0438)", domain: "otzovik.com", category_id: "jobs", source_type: "reviews", parser_mode: "gemini_search", brand_color: "#7C3AED", search_url_template: "https://otzovik.com/?search_text={query}", priority: 7, notes: "\u041E\u0442\u0437\u044B\u0432\u044B \u0441\u043E\u0442\u0440\u0443\u0434\u043D\u0438\u043A\u043E\u0432 \u043E \u043A\u043E\u043C\u043F\u0430\u043D\u0438\u044F\u0445" },
      // Мебель
      { name: "Hoff", domain: "hoff.ru", category_id: "furniture", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#DC2626", search_url_template: "https://hoff.ru/search/?q={query}", priority: 10, notes: "\u041A\u0440\u0443\u043F\u043D\u0430\u044F \u043C\u0435\u0431\u0435\u043B\u044C\u043D\u0430\u044F \u0441\u0435\u0442\u044C" },
      { name: "\u0414\u0438\u0432\u0430\u043D.\u0440\u0443", domain: "divan.ru", category_id: "furniture", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#0F766E", search_url_template: "https://www.divan.ru/search?ProductSearch%5Bname%5D={query}", priority: 9, notes: "\u041C\u044F\u0433\u043A\u0430\u044F \u0438 \u043A\u043E\u0440\u043F\u0443\u0441\u043D\u0430\u044F \u043C\u0435\u0431\u0435\u043B\u044C" },
      { name: "Ozon \u041C\u0435\u0431\u0435\u043B\u044C", domain: "ozon.ru", category_id: "furniture", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#005BFF", search_url_template: "https://www.ozon.ru/search/?text={query}", priority: 8, notes: "\u0411\u044B\u0441\u0442\u0440\u0430\u044F \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0430 \u0438 \u043E\u0442\u0437\u044B\u0432\u044B" },
      { name: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A", domain: "otzovik.com", category_id: "furniture", source_type: "reviews", parser_mode: "gemini_search", brand_color: "#16A34A", search_url_template: "https://otzovik.com/?search_text={query}", priority: 9, notes: "\u041E\u0442\u0437\u044B\u0432\u044B \u043E \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u0435 \u0438 \u0441\u0431\u043E\u0440\u043A\u0435" },
      // Рестораны
      { name: "\u042F\u043D\u0434\u0435\u043A\u0441 \u041A\u0430\u0440\u0442\u044B", domain: "yandex.ru/maps", category_id: "restaurants", source_type: "reviews", parser_mode: "gemini_search", brand_color: "#EAB308", search_url_template: "https://yandex.ru/maps/?text={query}", priority: 10, notes: "\u0420\u0435\u0439\u0442\u0438\u043D\u0433\u0438, \u0441\u0440\u0435\u0434\u043D\u0438\u0439 \u0447\u0435\u043A \u0438 \u043E\u0442\u0437\u044B\u0432\u044B" },
      { name: "2\u0413\u0418\u0421", domain: "2gis.ru", category_id: "restaurants", source_type: "reviews", parser_mode: "gemini_search", brand_color: "#16A34A", search_url_template: "https://2gis.ru/search/{query}", priority: 10, notes: "\u041E\u0446\u0435\u043D\u043A\u0438 \u0438 \u0436\u0438\u0432\u044B\u0435 \u043E\u0442\u0437\u044B\u0432\u044B \u0433\u043E\u0441\u0442\u0435\u0439" },
      { name: "Restoclub", domain: "restoclub.ru", category_id: "restaurants", source_type: "aggregator", parser_mode: "gemini_search", brand_color: "#E11D48", search_url_template: "https://www.restoclub.ru/search?query={query}", priority: 8, notes: "\u041F\u043E\u0434\u0431\u043E\u0440\u043A\u0438 \u0438 \u043E\u0431\u0437\u043E\u0440\u044B \u0440\u0435\u0441\u0442\u043E\u0440\u0430\u043D\u043E\u0432" }
    ];
    const tx = db.transaction(() => {
      for (const s of seedSources) {
        insSrc.run({ ...s, created_at: now });
      }
    });
    tx();
  }
  const migCount = db.prepare(`SELECT COUNT(*) AS cnt FROM schema_migrations WHERE version = 2`).get().cnt;
  if (migCount === 0) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(`INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (1, 'initial_verdikt_schema', ?)`).run(now);
    db.prepare(`INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (2, 'cache_scheduler_audit_tables', ?)`).run(now);
  }
  const mig3Count = db.prepare(`SELECT COUNT(*) AS cnt FROM schema_migrations WHERE version = 3`).get().cnt;
  if (mig3Count === 0) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const extraProductSources = [
      { name: "\u041C.\u0412\u0438\u0434\u0435\u043E", domain: "mvideo.ru", category_id: "products", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#DC2626", search_url_template: "https://www.mvideo.ru/product-list-page?q={query}", priority: 8, notes: "\u0411\u044B\u0442\u043E\u0432\u0430\u044F \u0442\u0435\u0445\u043D\u0438\u043A\u0430 \u0438 \u044D\u043B\u0435\u043A\u0442\u0440\u043E\u043D\u0438\u043A\u0430" },
      { name: "\u0421\u0438\u0442\u0438\u043B\u0438\u043D\u043A", domain: "citilink.ru", category_id: "products", source_type: "marketplace", parser_mode: "gemini_search", brand_color: "#F97316", search_url_template: "https://www.citilink.ru/search/?text={query}", priority: 8, notes: "\u041A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u044B, \u044D\u043B\u0435\u043A\u0442\u0440\u043E\u043D\u0438\u043A\u0430 \u0438 \u0442\u0435\u0445\u043D\u0438\u043A\u0430" }
    ];
    const checkExists = db.prepare(
      `SELECT COUNT(*) AS cnt FROM sources_registry WHERE category_id = ? AND LOWER(domain) LIKE ?`
    );
    const insExtra = db.prepare(
      `INSERT INTO sources_registry (
        name, domain, category_id, source_type, parser_mode,
        brand_color, search_url_template, priority, enabled, notes, created_at
      ) VALUES (
        @name, @domain, @category_id, @source_type, @parser_mode,
        @brand_color, @search_url_template, @priority, 1, @notes, @created_at
      )`
    );
    const tx = db.transaction(() => {
      for (const s of extraProductSources) {
        const exists = checkExists.get(s.category_id, `%${s.domain.toLowerCase()}%`).cnt > 0;
        if (!exists) {
          insExtra.run({ ...s, created_at: now });
        }
      }
      db.prepare(`INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (3, 'add_mvideo_citilink_sources', ?)`).run(now);
    });
    tx();
  }
  const taskCount = db.prepare(`SELECT COUNT(*) AS cnt FROM scheduled_tasks`).get().cnt;
  if (taskCount === 0) {
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const soonIso = new Date(Date.now() + 2 * 60 * 1e3).toISOString();
    const laterIso = new Date(Date.now() + 180 * 60 * 1e3).toISOString();
    const insTask = db.prepare(`
      INSERT INTO scheduled_tasks (
        category_id, query, interval_minutes, enabled, next_run_at, last_status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'idle', ?)
    `);
    insTask.run("products", "\u043D\u0430\u0443\u0448\u043D\u0438\u043A\u0438", 360, 1, soonIso, nowIso);
    insTask.run("products", "211695539, 208857845", 720, 1, laterIso, nowIso);
    insTask.run("products", "\u0431\u0435\u0441\u043F\u0440\u043E\u0432\u043E\u0434\u043D\u0430\u044F \u043A\u043B\u0430\u0432\u0438\u0430\u0442\u0443\u0440\u0430", 720, 0, laterIso, nowIso);
  }
}
function purgeLegacyMockData() {
  const tx = db.transaction(() => {
    const delOffers = db.prepare(`DELETE FROM offers_history WHERE is_mock = 1`).run();
    db.prepare(
      `DELETE FROM search_runs
       WHERE allow_mock = 1
          OR (
            id NOT IN (SELECT DISTINCT run_id FROM offers_history)
            AND (reviews_json IS NULL OR reviews_json = '[]' OR reviews_json = '')
          )`
    ).run();
    return Number(delOffers.changes ?? 0);
  });
  return tx();
}
function listCategories(includeDisabled = false) {
  const rows = db.prepare(`SELECT * FROM categories ${includeDisabled ? "" : "WHERE enabled = 1"} ORDER BY sort_order ASC, name ASC`).all();
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    description: String(r.description ?? ""),
    accent_color: String(r.accent_color ?? "#005BFF"),
    sort_order: Number(r.sort_order ?? 10),
    is_default: Boolean(r.is_default),
    enabled: Boolean(r.enabled)
  }));
}
function createCategory(input) {
  const maxSort = db.prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories`).get().m;
  const sortOrder = maxSort + 1;
  db.prepare(
    `INSERT INTO categories (id, name, description, accent_color, sort_order, is_default, enabled)
     VALUES (?, ?, ?, ?, ?, 0, 0)`
  ).run(input.id, input.name, input.description ?? "", input.accent_color ?? "#005BFF", sortOrder);
  return {
    id: input.id,
    name: input.name,
    description: input.description ?? "",
    accent_color: input.accent_color ?? "#005BFF",
    sort_order: sortOrder,
    is_default: false,
    enabled: false
  };
}
function updateCategoryVisibility(id, enabled) {
  const info = db.prepare(`UPDATE categories SET enabled = ? WHERE id = ?`).run(enabled ? 1 : 0, id);
  if (info.changes === 0) return null;
  return listCategories(true).find((category) => category.id === id) ?? null;
}
function deleteCategory(id) {
  const row = db.prepare(`SELECT is_default FROM categories WHERE id = ?`).get(id);
  if (!row || row.is_default) return false;
  const info = db.prepare(`DELETE FROM categories WHERE id = ?`).run(id);
  return info.changes > 0;
}
function rowToSource(r) {
  return {
    id: Number(r.id),
    name: String(r.name),
    domain: String(r.domain),
    category_id: String(r.category_id),
    source_type: String(r.source_type),
    parser_mode: String(r.parser_mode),
    brand_color: String(r.brand_color ?? "#005BFF"),
    search_url_template: String(r.search_url_template ?? ""),
    priority: Number(r.priority ?? 5),
    enabled: Boolean(r.enabled),
    notes: String(r.notes ?? ""),
    created_at: String(r.created_at)
  };
}
function listSources(categoryId) {
  const rows = categoryId ? db.prepare(
    `SELECT * FROM sources_registry WHERE category_id = ? ORDER BY priority DESC, name ASC`
  ).all(categoryId) : db.prepare(`SELECT * FROM sources_registry ORDER BY category_id ASC, priority DESC, name ASC`).all();
  return rows.map(rowToSource);
}
function createSource(input) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const info = db.prepare(
    `INSERT INTO sources_registry (
        name, domain, category_id, source_type, parser_mode,
        brand_color, search_url_template, priority, enabled, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.name,
    input.domain,
    input.category_id,
    input.source_type,
    input.parser_mode,
    input.brand_color,
    input.search_url_template,
    input.priority,
    input.enabled ? 1 : 0,
    input.notes,
    now
  );
  return {
    id: Number(info.lastInsertRowid),
    ...input,
    created_at: now
  };
}
function updateSource(id, patch) {
  const current = db.prepare(`SELECT * FROM sources_registry WHERE id = ?`).get(id);
  if (!current) return null;
  const merged = {
    name: patch.name ?? String(current.name),
    domain: patch.domain ?? String(current.domain),
    category_id: patch.category_id ?? String(current.category_id),
    source_type: patch.source_type ?? String(current.source_type),
    parser_mode: patch.parser_mode ?? String(current.parser_mode),
    brand_color: patch.brand_color ?? String(current.brand_color),
    search_url_template: patch.search_url_template ?? String(current.search_url_template),
    priority: patch.priority ?? Number(current.priority),
    enabled: patch.enabled !== void 0 ? patch.enabled ? 1 : 0 : Number(current.enabled),
    notes: patch.notes ?? String(current.notes)
  };
  db.prepare(
    `UPDATE sources_registry
     SET name = ?, domain = ?, category_id = ?, source_type = ?, parser_mode = ?,
         brand_color = ?, search_url_template = ?, priority = ?, enabled = ?, notes = ?
     WHERE id = ?`
  ).run(
    merged.name,
    merged.domain,
    merged.category_id,
    merged.source_type,
    merged.parser_mode,
    merged.brand_color,
    merged.search_url_template,
    merged.priority,
    merged.enabled,
    merged.notes,
    id
  );
  const updated = db.prepare(`SELECT * FROM sources_registry WHERE id = ?`).get(id);
  return rowToSource(updated);
}
function deleteSource(id) {
  const info = db.prepare(`DELETE FROM sources_registry WHERE id = ?`).run(id);
  return info.changes > 0;
}
var insertRunStmt = db.prepare(`
  INSERT INTO search_runs (
    query, category_id, limit_per_marketplace, marketplaces_json, adapter_statuses_json,
    verdict_json, reviews_json, citations_json,
    dest, min_similarity, allow_mock, w_price, w_rating, w_delivery, created_at
  ) VALUES (
    @query, @category_id, @limit, @marketplaces_json, @adapter_statuses_json,
    @verdict_json, @reviews_json, @citations_json,
    @dest, @min_similarity, 0, @w_price, @w_rating, @w_delivery, @created_at
  )
`);
var insertOfferStmt = db.prepare(`
  INSERT INTO offers_history (
    run_id, marketplace, platform_name, brand_color, sku, title, brand,
    price, old_price, price_display, currency, rating, reviews_count,
    delivery_hours, delivery_text, similarity, bayesian_rating,
    norm_price, norm_rating, norm_delivery, score, url, reviews_url,
    image_url, image_big_url, source_note, pros_json, cons_json,
    trust_score, trust_verdict, trust_reason,
    in_stock, seller, is_mock, captured_at
  ) VALUES (
    @run_id, @marketplace, @platform_name, @brand_color, @sku, @title, @brand,
    @price, @old_price, @price_display, @currency, @rating, @reviews_count,
    @delivery_hours, @delivery_text, @similarity, @bayesian_rating,
    @norm_price, @norm_rating, @norm_delivery, @score, @url, @reviews_url,
    @image_url, @image_big_url, @source_note, @pros_json, @cons_json,
    @trust_score, @trust_verdict, @trust_reason,
    @in_stock, @seller, 0, @captured_at
  )
`);
var upsertExternalHistoryStmt = db.prepare(`
  INSERT OR REPLACE INTO external_price_history (marketplace, sku, captured_at, price)
  VALUES (@marketplace, @sku, @captured_at, @price)
`);
function saveSearchRun(input) {
  const createdAt = input.createdAt ?? (/* @__PURE__ */ new Date()).toISOString();
  const transaction = db.transaction((data) => {
    const info = insertRunStmt.run({
      query: data.query,
      category_id: data.categoryId,
      limit: data.limit,
      marketplaces_json: JSON.stringify(data.marketplaces),
      adapter_statuses_json: JSON.stringify(data.adapterStatuses),
      verdict_json: data.verdict ? JSON.stringify(data.verdict) : null,
      reviews_json: JSON.stringify(data.reviewInsights),
      citations_json: JSON.stringify(data.groundedSources),
      dest: data.dest,
      min_similarity: data.minSimilarity,
      w_price: data.weights.price,
      w_rating: data.weights.rating,
      w_delivery: data.weights.delivery,
      created_at: createdAt
    });
    const runId = Number(info.lastInsertRowid);
    for (const offer of data.offers) {
      insertOfferStmt.run({
        run_id: runId,
        marketplace: offer.marketplace,
        platform_name: offer.platform_name ?? null,
        brand_color: offer.brand_color ?? null,
        sku: offer.sku,
        title: offer.title,
        brand: offer.brand,
        price: offer.price,
        old_price: offer.old_price,
        price_display: offer.price_display ?? null,
        currency: offer.currency,
        rating: offer.rating,
        reviews_count: offer.reviews_count,
        delivery_hours: offer.delivery_hours,
        delivery_text: offer.delivery_text,
        similarity: offer.similarity,
        bayesian_rating: offer.bayesian_rating,
        norm_price: offer.norm_price,
        norm_rating: offer.norm_rating,
        norm_delivery: offer.norm_delivery,
        score: offer.score,
        url: offer.url,
        reviews_url: offer.reviews_url ?? null,
        image_url: offer.image_url,
        image_big_url: offer.image_big_url,
        source_note: offer.source_note ?? null,
        pros_json: offer.pros ? JSON.stringify(offer.pros) : null,
        cons_json: offer.cons ? JSON.stringify(offer.cons) : null,
        trust_score: offer.trust_score ?? null,
        trust_verdict: offer.trust_verdict ?? null,
        trust_reason: offer.trust_reason ?? null,
        in_stock: offer.in_stock ? 1 : 0,
        seller: offer.seller,
        captured_at: offer.captured_at || createdAt
      });
    }
    if (data.externalHistory) {
      for (const entry of data.externalHistory) {
        for (const pt of entry.points) {
          if (!Number.isFinite(pt.dt) || !Number.isFinite(pt.price) || pt.price <= 0) continue;
          upsertExternalHistoryStmt.run({
            marketplace: entry.marketplace,
            sku: entry.sku,
            captured_at: new Date(pt.dt * 1e3).toISOString(),
            price: Math.round(pt.price)
          });
        }
      }
    }
    return runId;
  });
  return { runId: transaction(input), createdAt };
}
function parseJsonSafe(raw, fallback) {
  if (!raw || typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function rowToOffer(row) {
  return {
    marketplace: String(row.marketplace),
    platform_name: row.platform_name ? String(row.platform_name) : void 0,
    brand_color: row.brand_color ? String(row.brand_color) : void 0,
    sku: String(row.sku),
    title: String(row.title),
    brand: String(row.brand ?? ""),
    price: Number(row.price),
    old_price: row.old_price === null || row.old_price === void 0 ? null : Number(row.old_price),
    price_display: row.price_display ? String(row.price_display) : void 0,
    currency: String(row.currency ?? "RUB"),
    rating: Number(row.rating),
    reviews_count: Number(row.reviews_count),
    delivery_hours: Number(row.delivery_hours),
    delivery_text: String(row.delivery_text),
    url: String(row.url),
    reviews_url: row.reviews_url ? String(row.reviews_url) : null,
    image_url: row.image_url ? String(row.image_url) : null,
    image_big_url: row.image_big_url ? String(row.image_big_url) : null,
    source_note: row.source_note ? String(row.source_note) : void 0,
    pros: parseJsonSafe(row.pros_json, void 0),
    cons: parseJsonSafe(row.cons_json, void 0),
    trust_score: row.trust_score === null || row.trust_score === void 0 ? void 0 : Number(row.trust_score),
    trust_verdict: row.trust_verdict ? String(row.trust_verdict) : void 0,
    trust_reason: row.trust_reason ? String(row.trust_reason) : void 0,
    in_stock: Boolean(row.in_stock),
    seller: String(row.seller ?? ""),
    similarity: Number(row.similarity),
    bayesian_rating: Number(row.bayesian_rating),
    norm_price: Number(row.norm_price),
    norm_rating: Number(row.norm_rating),
    norm_delivery: Number(row.norm_delivery),
    score: Number(row.score),
    captured_at: String(row.captured_at)
  };
}
function getRecentRuns(limit = 20) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = db.prepare(
    `
      SELECT
        r.id, r.query, r.category_id, r.limit_per_marketplace, r.marketplaces_json,
        r.dest, r.min_similarity, r.w_price, r.w_rating, r.w_delivery, r.created_at,
        COUNT(o.id) AS offers_count,
        MIN(CASE WHEN o.price > 0 THEN o.price END) AS best_price,
        MAX(o.score) AS top_score,
        (
          SELECT o2.marketplace FROM offers_history o2
          WHERE o2.run_id = r.id ORDER BY o2.score DESC, o2.price ASC LIMIT 1
        ) AS top_marketplace,
        (
          SELECT o2.title FROM offers_history o2
          WHERE o2.run_id = r.id ORDER BY o2.score DESC, o2.price ASC LIMIT 1
        ) AS top_title
      FROM search_runs r
      LEFT JOIN offers_history o ON o.run_id = r.id
      GROUP BY r.id
      ORDER BY r.id DESC
      LIMIT ?
    `
  ).all(safeLimit);
  return rows.map((row) => ({
    id: Number(row.id),
    query: String(row.query),
    category_id: String(row.category_id ?? "products"),
    limit_per_marketplace: Number(row.limit_per_marketplace),
    marketplaces: parseJsonSafe(row.marketplaces_json, []),
    dest: Number(row.dest),
    min_similarity: Number(row.min_similarity),
    weights: {
      price: Number(row.w_price),
      rating: Number(row.w_rating),
      delivery: Number(row.w_delivery)
    },
    offers_count: Number(row.offers_count ?? 0),
    best_price: row.best_price === null ? null : Number(row.best_price),
    top_score: row.top_score === null ? null : Number(row.top_score),
    top_marketplace: row.top_marketplace ? String(row.top_marketplace) : null,
    top_title: row.top_title ? String(row.top_title) : null,
    created_at: String(row.created_at)
  }));
}
function getRunDetails(runId) {
  const runRow = db.prepare(`SELECT * FROM search_runs WHERE id = ?`).get(runId);
  if (!runRow) return null;
  const offerRows = db.prepare(`SELECT * FROM offers_history WHERE run_id = ? ORDER BY score DESC, price ASC`).all(runId);
  return {
    run_id: Number(runRow.id),
    query: String(runRow.query),
    category_id: String(runRow.category_id ?? "products"),
    dest: Number(runRow.dest),
    min_similarity: Number(runRow.min_similarity),
    marketplaces: parseJsonSafe(runRow.marketplaces_json, []),
    weights_normalized: {
      price: Number(runRow.w_price),
      rating: Number(runRow.w_rating),
      delivery: Number(runRow.w_delivery)
    },
    offers: offerRows.map(rowToOffer),
    adapter_statuses: parseJsonSafe(runRow.adapter_statuses_json, []),
    verdict: parseJsonSafe(runRow.verdict_json, null),
    review_insights: parseJsonSafe(runRow.reviews_json, []),
    grounded_sources: parseJsonSafe(runRow.citations_json, []),
    created_at: String(runRow.created_at)
  };
}
function getSkuHistory(marketplace, sku) {
  const rows = db.prepare(
    `SELECT * FROM offers_history WHERE marketplace = ? AND sku = ? ORDER BY captured_at ASC, id ASC`
  ).all(marketplace, sku);
  if (rows.length === 0) return null;
  const extRows = db.prepare(
    `SELECT id, captured_at, price FROM external_price_history WHERE marketplace = ? AND sku = ? ORDER BY captured_at ASC`
  ).all(marketplace, sku);
  const latest = rows[rows.length - 1];
  const snapshotPoints = rows.map((row) => ({
    id: Number(row.id),
    run_id: Number(row.run_id),
    price: Number(row.price),
    old_price: row.old_price === null || row.old_price === void 0 ? null : Number(row.old_price),
    rating: Number(row.rating),
    reviews_count: Number(row.reviews_count),
    delivery_hours: Number(row.delivery_hours),
    delivery_text: String(row.delivery_text),
    score: Number(row.score),
    similarity: Number(row.similarity),
    source: "snapshot",
    captured_at: String(row.captured_at)
  }));
  const extPoints = extRows.map((ext) => ({
    id: -Number(ext.id),
    run_id: 0,
    price: Number(ext.price),
    old_price: null,
    rating: Number(latest.rating),
    reviews_count: Number(latest.reviews_count),
    delivery_hours: Number(latest.delivery_hours),
    delivery_text: String(latest.delivery_text),
    score: Number(latest.score),
    similarity: Number(latest.similarity),
    source: "wb_cdn",
    captured_at: String(ext.captured_at)
  }));
  const merged = [...extPoints, ...snapshotPoints].sort(
    (a, b) => a.captured_at.localeCompare(b.captured_at)
  );
  const points = [];
  for (const pt of merged) {
    const prev = points[points.length - 1];
    if (prev && prev.captured_at.slice(0, 10) === pt.captured_at.slice(0, 10) && prev.price === pt.price && pt.source === "snapshot" && prev.source === "wb_cdn") {
      points[points.length - 1] = pt;
      continue;
    }
    points.push(pt);
  }
  const prices = points.map((p) => p.price).filter((p) => p > 0);
  const deliveries = points.map((p) => p.delivery_hours);
  const minPrice = prices.length > 0 ? Math.min(...prices) : null;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : null;
  const avgPrice = prices.length > 0 ? Number((prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(0)) : null;
  const firstPrice = prices.length > 0 ? prices[0] : 0;
  const latestPrice = prices.length > 0 ? prices[prices.length - 1] : null;
  const deltaPercent = firstPrice > 0 && latestPrice !== null ? Number(((latestPrice - firstPrice) / firstPrice * 100).toFixed(1)) : null;
  return {
    marketplace,
    sku,
    title: String(latest.title),
    brand: String(latest.brand ?? ""),
    url: String(latest.url),
    image_url: latest.image_url ? String(latest.image_url) : null,
    image_big_url: latest.image_big_url ? String(latest.image_big_url) : null,
    currency: String(latest.currency ?? "RUB"),
    points,
    stats: {
      min_price: minPrice,
      max_price: maxPrice,
      avg_price: avgPrice,
      latest_price: latestPrice,
      delta_percent: deltaPercent,
      min_delivery_hours: Math.min(...deliveries),
      latest_rating: points[points.length - 1].rating
    }
  };
}
function rescoreRun(runId, weights) {
  const existing = getRunDetails(runId);
  if (!existing) return null;
  const { rescored, weightsNormalized } = rescoreSavedOffers(existing.offers, weights);
  const tx = db.transaction(() => {
    db.prepare(`UPDATE search_runs SET w_price = ?, w_rating = ?, w_delivery = ? WHERE id = ?`).run(
      weightsNormalized.price,
      weightsNormalized.rating,
      weightsNormalized.delivery,
      runId
    );
    const updateOfferStmt = db.prepare(`
      UPDATE offers_history
      SET bayesian_rating = ?, norm_price = ?, norm_rating = ?, norm_delivery = ?, score = ?
      WHERE run_id = ? AND marketplace = ? AND sku = ?
    `);
    for (const offer of rescored) {
      updateOfferStmt.run(
        offer.bayesian_rating,
        offer.norm_price,
        offer.norm_rating,
        offer.norm_delivery,
        offer.score,
        runId,
        offer.marketplace,
        offer.sku
      );
    }
  });
  tx();
  return {
    runId,
    weightsNormalized,
    offers: rescored,
    updatedCount: rescored.length
  };
}
function getSearchSettings() {
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key = ?").get("search");
  if (!row) return DEFAULT_SEARCH_SETTINGS;
  try {
    const value = JSON.parse(row.value_json);
    const weights = value.weights ?? DEFAULT_SEARCH_SETTINGS.weights;
    return {
      dest: Number.isInteger(value.dest) ? Number(value.dest) : DEFAULT_SEARCH_SETTINGS.dest,
      minSimilarity: typeof value.minSimilarity === "number" ? Math.max(0, Math.min(90, value.minSimilarity)) : DEFAULT_SEARCH_SETTINGS.minSimilarity,
      limit: typeof value.limit === "number" ? Math.max(4, Math.min(16, Math.round(value.limit))) : DEFAULT_SEARCH_SETTINGS.limit,
      weights: {
        price: typeof weights.price === "number" ? Math.max(0, Math.min(100, weights.price)) : DEFAULT_SEARCH_SETTINGS.weights.price,
        rating: typeof weights.rating === "number" ? Math.max(0, Math.min(100, weights.rating)) : DEFAULT_SEARCH_SETTINGS.weights.rating,
        delivery: typeof weights.delivery === "number" ? Math.max(0, Math.min(100, weights.delivery)) : DEFAULT_SEARCH_SETTINGS.weights.delivery
      }
    };
  } catch {
    return DEFAULT_SEARCH_SETTINGS;
  }
}
function saveSearchSettings(settings) {
  db.prepare(
    "INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"
  ).run("search", JSON.stringify(settings), (/* @__PURE__ */ new Date()).toISOString());
  return getSearchSettings();
}
function getXraySettings() {
  const row = db.prepare("SELECT value_json, updated_at FROM app_settings WHERE key = ?").get("xray_proxy");
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value_json);
    if (typeof parsed.vless_uri !== "string" || !parsed.vless_uri.startsWith("vless://")) {
      return null;
    }
    return {
      vless_uri: parsed.vless_uri,
      enabled: Boolean(parsed.enabled),
      auto_start: Boolean(parsed.auto_start),
      route_all: Boolean(parsed.route_all),
      local_socks_port: Number.isInteger(parsed.local_socks_port) && Number(parsed.local_socks_port) >= 1024 && Number(parsed.local_socks_port) <= 65535 ? Number(parsed.local_socks_port) : 10808,
      local_http_port: Number.isInteger(parsed.local_http_port) && Number(parsed.local_http_port) >= 1024 && Number(parsed.local_http_port) <= 65535 ? Number(parsed.local_http_port) : 10809,
      updated_at: String(row.updated_at)
    };
  } catch {
    return null;
  }
}
function saveXraySettings(input) {
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const payload = {
    vless_uri: input.vless_uri.trim(),
    enabled: Boolean(input.enabled),
    auto_start: Boolean(input.auto_start),
    route_all: Boolean(input.route_all),
    local_socks_port: Math.max(1024, Math.min(65535, Math.trunc(input.local_socks_port))),
    local_http_port: Math.max(1024, Math.min(65535, Math.trunc(input.local_http_port))),
    updated_at: updatedAt
  };
  db.prepare(
    "INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"
  ).run("xray_proxy", JSON.stringify(payload), updatedAt);
  return payload;
}
function deleteXraySettings() {
  db.prepare("DELETE FROM app_settings WHERE key = ?").run("xray_proxy");
}
function getDbPath() {
  return dbPath;
}
function getCachedSearch(cacheKey) {
  const row = db.prepare(`SELECT payload_json, expires_at FROM search_cache WHERE cache_key = ?`).get(cacheKey);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare(`DELETE FROM search_cache WHERE cache_key = ?`).run(cacheKey);
    return null;
  }
  try {
    return JSON.parse(row.payload_json);
  } catch {
    return null;
  }
}
function setCachedSearch(cacheKey, categoryId, query, payload, ttlMinutes = 360) {
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlMinutes * 60 * 1e3).toISOString();
  db.prepare(
    `INSERT INTO search_cache (cache_key, category_id, query, payload_json, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       payload_json = excluded.payload_json,
       expires_at = excluded.expires_at,
       created_at = excluded.created_at`
  ).run(cacheKey, categoryId, query, JSON.stringify(payload), expiresAt, createdAt);
}
function clearSearchCache() {
  const info = db.prepare(`DELETE FROM search_cache`).run();
  return Number(info.changes ?? 0);
}
function rowToScheduledTask(row) {
  return {
    id: Number(row.id),
    category_id: String(row.category_id),
    query: String(row.query),
    interval_minutes: Number(row.interval_minutes),
    enabled: Boolean(row.enabled),
    last_run_at: row.last_run_at ? String(row.last_run_at) : null,
    next_run_at: String(row.next_run_at),
    last_status: String(row.last_status ?? "idle"),
    last_offers_count: Number(row.last_offers_count ?? 0),
    last_reviews_count: Number(row.last_reviews_count ?? 0),
    last_error: row.last_error ? String(row.last_error) : null,
    created_at: String(row.created_at)
  };
}
function listScheduledTasks() {
  const rows = db.prepare(`SELECT * FROM scheduled_tasks ORDER BY enabled DESC, id ASC`).all();
  return rows.map(rowToScheduledTask);
}
function getScheduledTaskById(id) {
  const row = db.prepare(`SELECT * FROM scheduled_tasks WHERE id = ?`).get(id);
  return row ? rowToScheduledTask(row) : null;
}
function getDueScheduledTasks(nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
  const rows = db.prepare(
    `SELECT * FROM scheduled_tasks WHERE enabled = 1 AND last_status != 'running' AND next_run_at <= ? ORDER BY next_run_at ASC LIMIT 3`
  ).all(nowIso);
  return rows.map(rowToScheduledTask);
}
function createScheduledTask(input) {
  const now = /* @__PURE__ */ new Date();
  const nextRun = new Date(now.getTime() + 60 * 1e3).toISOString();
  const info = db.prepare(
    `INSERT INTO scheduled_tasks (
        category_id, query, interval_minutes, enabled, next_run_at, last_status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'idle', ?)`
  ).run(
    input.category_id,
    input.query.trim(),
    Math.max(15, Math.min(10080, Math.round(input.interval_minutes))),
    input.enabled === false ? 0 : 1,
    nextRun,
    now.toISOString()
  );
  return getScheduledTaskById(Number(info.lastInsertRowid));
}
function updateScheduledTask(id, patch) {
  const current = getScheduledTaskById(id);
  if (!current) return null;
  const interval = patch.interval_minutes !== void 0 ? Math.max(15, Math.min(10080, Math.round(patch.interval_minutes))) : current.interval_minutes;
  db.prepare(
    `UPDATE scheduled_tasks
     SET category_id = ?, query = ?, interval_minutes = ?, enabled = ?
     WHERE id = ?`
  ).run(
    patch.category_id ?? current.category_id,
    patch.query !== void 0 ? patch.query.trim() : current.query,
    interval,
    patch.enabled !== void 0 ? patch.enabled ? 1 : 0 : current.enabled ? 1 : 0,
    id
  );
  return getScheduledTaskById(id);
}
function markScheduledTaskRunning(id) {
  db.prepare(`UPDATE scheduled_tasks SET last_status = 'running', last_error = NULL WHERE id = ?`).run(id);
}
function recordScheduledTaskResult(id, result) {
  const task = getScheduledTaskById(id);
  if (!task) return;
  const now = Date.now();
  const lastRunAt = new Date(now).toISOString();
  const nextRunAt = new Date(now + task.interval_minutes * 60 * 1e3).toISOString();
  db.prepare(
    `UPDATE scheduled_tasks
     SET last_run_at = ?, next_run_at = ?, last_status = ?, last_offers_count = ?, last_reviews_count = ?, last_error = ?
     WHERE id = ?`
  ).run(
    lastRunAt,
    nextRunAt,
    result.status,
    result.offersCount,
    result.reviewsCount,
    result.error,
    id
  );
}
function deleteScheduledTask(id) {
  const info = db.prepare(`DELETE FROM scheduled_tasks WHERE id = ?`).run(id);
  return info.changes > 0;
}
function saveAuditLogs(results) {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (
      id, name, domain, category_id, parser_type, status, http_status, latency_ms, details, checked_at
    ) VALUES (
      @id, @name, @domain, @category_id, @parser_type, @status, @http_status, @latency_ms, @details, @checked_at
    )
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      http_status = excluded.http_status,
      latency_ms = excluded.latency_ms,
      details = excluded.details,
      checked_at = excluded.checked_at
  `);
  const tx = db.transaction(() => {
    for (const r of results) stmt.run(r);
  });
  tx();
}
function getLatestAuditLogs() {
  const rows = db.prepare(`SELECT * FROM audit_logs ORDER BY category_id ASC, name ASC`).all();
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    domain: String(r.domain),
    category_id: String(r.category_id),
    parser_type: String(r.parser_type),
    status: String(r.status),
    http_status: r.http_status === null || r.http_status === void 0 ? null : Number(r.http_status),
    latency_ms: Number(r.latency_ms ?? 0),
    details: String(r.details ?? ""),
    checked_at: String(r.checked_at)
  }));
}
function countTable(tableName) {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${tableName}`).get();
  return Number(row.cnt ?? 0);
}
function getDatabaseStats() {
  const fileSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const walPath = `${dbPath}-wal`;
  const walSize = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
  const journalRow = db.pragma("journal_mode", { simple: true });
  const schemaRow = db.prepare(`SELECT COALESCE(MAX(version), 1) AS v FROM schema_migrations`).get();
  const lastRunRow = db.prepare(`SELECT created_at FROM search_runs ORDER BY id DESC LIMIT 1`).get();
  return {
    engine: "SQLite 3 (better-sqlite3)",
    file_name: path.basename(dbPath),
    file_size_bytes: fileSize,
    wal_size_bytes: walSize,
    journal_mode: String(journalRow ?? "wal"),
    schema_version: Number(schemaRow.v ?? 1),
    tables: {
      categories: countTable("categories"),
      sources_registry: countTable("sources_registry"),
      search_runs: countTable("search_runs"),
      offers_history: countTable("offers_history"),
      external_price_history: countTable("external_price_history"),
      search_cache: countTable("search_cache"),
      scheduled_tasks: countTable("scheduled_tasks"),
      audit_logs: countTable("audit_logs")
    },
    last_run_at: lastRunRow?.created_at ?? null
  };
}
function checkpointDatabase() {
  db.pragma("wal_checkpoint(TRUNCATE)");
  return getDatabaseStats();
}

// server/adapters/base.ts
function formatDeliveryText(hours) {
  const safeHours = Math.max(2, Math.round(hours));
  if (safeHours <= 12) return `\u0421\u0435\u0433\u043E\u0434\u043D\u044F, ~${safeHours} \u0447`;
  if (safeHours <= 30) return `\u0417\u0430\u0432\u0442\u0440\u0430, ~${safeHours} \u0447`;
  const days = Math.max(2, Math.ceil(safeHours / 24));
  const suffix = days >= 2 && days <= 4 ? "\u0434\u043D\u044F" : "\u0434\u043D\u0435\u0439";
  return `${days} ${suffix} (${safeHours} \u0447)`;
}
function validateProxyUrl(raw) {
  if (!raw || !raw.trim()) {
    return { valid: true, sanitized: void 0 };
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { valid: false, error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442 URL \u043F\u0440\u043E\u043A\u0441\u0438" };
  }
  if (!["http:", "https:", "socks5:"].includes(parsed.protocol)) {
    return { valid: false, error: "\u0420\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u044B \u0442\u043E\u043B\u044C\u043A\u043E \u0441\u0445\u0435\u043C\u044B http, https \u0438\u043B\u0438 socks5" };
  }
  const host = parsed.hostname.toLowerCase();
  const blocked = host === "localhost" || host === "::1" || host === "0.0.0.0" || host.endsWith(".local") || /^127\./.test(host) || /^10\./.test(host) || /^169\.254\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  if (blocked) {
    return { valid: false, error: "\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0435 \u0438 \u043F\u0440\u0438\u0432\u0430\u0442\u043D\u044B\u0435 \u0430\u0434\u0440\u0435\u0441\u0430 \u043F\u0440\u043E\u043A\u0441\u0438 \u0437\u0430\u0431\u043B\u043E\u043A\u0438\u0440\u043E\u0432\u0430\u043D\u044B \u043F\u043E\u043B\u0438\u0442\u0438\u043A\u043E\u0439 \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u043E\u0441\u0442\u0438" };
  }
  return { valid: true, sanitized: parsed.toString() };
}
function sanitizeExternalMarketplaceUrl(url, allowedHosts) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      return `https://${allowedHosts[0]}`;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (allowedHosts.some((h) => hostname === h || hostname.endsWith(`.${h}`))) {
      return parsed.toString();
    }
    return `https://${allowedHosts[0]}`;
  } catch {
    return `https://${allowedHosts[0]}`;
  }
}
function detectAntibotHtml(rawHtml, finalUrl = "") {
  const head = rawHtml.slice(0, 1e4);
  if (/showcaptcha|smartcaptcha|captcha/i.test(finalUrl)) return true;
  return /вы не робот\?|smartcaptcha|showcaptcha|recaptcha|hcaptcha|qrator|ddos-guard|checking your browser|access denied|cf-browser-verification|servicepipe|var\s+__js_p|подозрительный трафик/i.test(
    head
  );
}
var TRACKING_PARAMS = /* @__PURE__ */ new Set([
  "cpc",
  "do-waremd5",
  "show-uid",
  "from-show-uid",
  "ogv",
  "cc",
  "sponsoredurl",
  "yclid",
  "gclid",
  "fbclid",
  "rs",
  "at",
  "erid",
  "clid",
  "referrer",
  "from",
  "ref",
  "lr",
  "hid",
  "nid",
  "suggest_reqid",
  "uniq_id",
  "cpa",
  "src_pof",
  "icookie",
  "baobab_event_id"
]);
function normalizeOfferUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = "";
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    u.hostname = host;
    const cleanParams = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      const kl = k.toLowerCase();
      if (kl.startsWith("utm_") || TRACKING_PARAMS.has(kl)) continue;
      cleanParams.append(k, v);
    }
    cleanParams.sort();
    const qs = cleanParams.toString();
    let pathname = u.pathname.replace(/\/+$/, "");
    if (!pathname) pathname = "/";
    return `${u.protocol}//${host}${pathname}${qs ? `?${qs}` : ""}`;
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, "");
  }
}
function offerRichnessScore(o) {
  let score = 0;
  if (o.price > 0) score += 10;
  if (o.rating > 0) score += 4;
  if (o.reviews_count > 0) score += 3;
  if (o.image_url) score += 3;
  if (o.old_price && o.old_price > o.price) score += 1;
  if (o.reviews_url) score += 1;
  if (o.trust_score !== void 0) score += 1;
  if (o.pros && o.pros.length > 0) score += 1;
  if (o.source_note && o.source_note.includes("\u041F\u0440\u044F\u043C\u043E\u0439")) score += 2;
  return score;
}
function isSyntheticSku(marketplace, sku) {
  const s = sku.trim().toLowerCase();
  if (!s) return true;
  if (s === `${marketplace.toLowerCase()}` || s.startsWith(`${marketplace.toLowerCase()}-`)) {
    return /-\d+$/.test(s);
  }
  return false;
}
function deduplicateOffers(offers) {
  const result = [];
  const indexByUrl = /* @__PURE__ */ new Map();
  const indexBySku = /* @__PURE__ */ new Map();
  for (const offer of offers) {
    const normUrl = normalizeOfferUrl(offer.url);
    const hasRealSku = !isSyntheticSku(offer.marketplace, offer.sku);
    const skuKey = hasRealSku ? `${offer.marketplace.toLowerCase()}::${offer.sku.trim().toLowerCase()}` : null;
    const existingUrlIdx = indexByUrl.get(normUrl);
    const existingSkuIdx = skuKey ? indexBySku.get(skuKey) : void 0;
    const existingIdx = existingUrlIdx ?? existingSkuIdx;
    if (existingIdx === void 0) {
      const idx = result.length;
      result.push(offer);
      indexByUrl.set(normUrl, idx);
      if (skuKey) indexBySku.set(skuKey, idx);
      continue;
    }
    const current = result[existingIdx];
    const preferNew = offerRichnessScore(offer) > offerRichnessScore(current);
    if (preferNew) {
      result[existingIdx] = {
        ...current,
        ...offer,
        image_url: offer.image_url ?? current.image_url,
        image_big_url: offer.image_big_url ?? current.image_big_url,
        reviews_url: offer.reviews_url ?? current.reviews_url,
        price_history: offer.price_history ?? current.price_history,
        trust_score: offer.trust_score ?? current.trust_score,
        trust_verdict: offer.trust_verdict ?? current.trust_verdict,
        trust_reason: offer.trust_reason ?? current.trust_reason
      };
    } else {
      result[existingIdx] = {
        ...current,
        image_url: current.image_url ?? offer.image_url,
        image_big_url: current.image_big_url ?? offer.image_big_url,
        reviews_url: current.reviews_url ?? offer.reviews_url,
        price_history: current.price_history ?? offer.price_history,
        trust_score: current.trust_score ?? offer.trust_score,
        trust_verdict: current.trust_verdict ?? offer.trust_verdict,
        trust_reason: current.trust_reason ?? offer.trust_reason
      };
    }
    indexByUrl.set(normUrl, existingIdx);
    if (skuKey) indexBySku.set(skuKey, existingIdx);
  }
  return result;
}
var ALLOWED_IMAGE_HOST_SUFFIXES = [
  ".wbbasket.ru",
  ".wb.ru",
  ".ozone.ru",
  ".ozon.ru",
  "avatars.mds.yandex.net",
  "img.mvideo.ru",
  ".mvideo.ru",
  "cdn.citilink.ru",
  ".citilink.ru",
  "c.dns-shop.ru",
  ".dns-shop.ru"
];
function isAllowedImageUrl(raw) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_IMAGE_HOST_SUFFIXES.some(
      (suffix) => suffix.startsWith(".") ? host.endsWith(suffix) : host === suffix
    );
  } catch {
    return false;
  }
}
function toProxyImageUrl(raw) {
  if (!raw || !isAllowedImageUrl(raw)) return null;
  return `/api/image-proxy?url=${encodeURIComponent(raw)}`;
}
var BaseAdapter = class {
};

// server/adapters/wildberries.ts
function resolveWbBasket(vol) {
  if (vol <= 143) return "01";
  if (vol <= 287) return "02";
  if (vol <= 431) return "03";
  if (vol <= 719) return "04";
  if (vol <= 1007) return "05";
  if (vol <= 1061) return "06";
  if (vol <= 1115) return "07";
  if (vol <= 1169) return "08";
  if (vol <= 1313) return "09";
  if (vol <= 1601) return "10";
  if (vol <= 1655) return "11";
  if (vol <= 1919) return "12";
  if (vol <= 2045) return "13";
  if (vol <= 2189) return "14";
  if (vol <= 2405) return "15";
  if (vol <= 2621) return "16";
  if (vol <= 2837) return "17";
  if (vol <= 3053) return "18";
  if (vol <= 3269) return "19";
  if (vol <= 3485) return "20";
  if (vol <= 3701) return "21";
  if (vol <= 3917) return "22";
  if (vol <= 4133) return "23";
  if (vol <= 4349) return "24";
  if (vol <= 4565) return "25";
  if (vol <= 4877) return "26";
  if (vol <= 5189) return "27";
  if (vol <= 5501) return "28";
  return "29";
}
function buildWbImageUrls(sku) {
  const num = Number(sku);
  if (!Number.isInteger(num) || num <= 0) return { thumb: null, big: null };
  const vol = Math.floor(num / 1e5);
  const part = Math.floor(num / 1e3);
  const basket = resolveWbBasket(vol);
  const base = `https://basket-${basket}.wbbasket.ru/vol${vol}/part${part}/${num}/images`;
  return {
    thumb: toProxyImageUrl(`${base}/c246x328/1.webp`),
    big: toProxyImageUrl(`${base}/big/1.webp`)
  };
}
function extractWbSkus(query) {
  const skus = /* @__PURE__ */ new Set();
  const urlMatches = query.matchAll(/wildberries\.ru\/catalog\/(\d{6,11})/gi);
  for (const m of urlMatches) {
    if (m[1]) skus.add(m[1]);
  }
  const stripped = query.replace(/https?:\/\/\S+/gi, " ");
  const tokens = stripped.split(/[\s,;]+/).filter(Boolean);
  if (tokens.length > 0 && tokens.every((t) => /^\d{6,11}$/.test(t))) {
    for (const t of tokens) skus.add(t);
  }
  return Array.from(skus).slice(0, 12);
}
async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "Accept-Language": "ru-RU,ru;q=0.9",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
      }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function checkImageExists(rawUrl, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(rawUrl, { method: "HEAD", signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
async function fetchSingleWbCard(sku, dest) {
  const num = Number(sku);
  if (!Number.isInteger(num) || num <= 0) return null;
  const vol = Math.floor(num / 1e5);
  const part = Math.floor(num / 1e3);
  const primaryBasket = resolveWbBasket(vol);
  const baseUrl = `https://basket-${primaryBasket}.wbbasket.ru/vol${vol}/part${part}/${num}`;
  const [cardJson, sellersJson, histJson, detailJson] = await Promise.all([
    fetchJsonWithTimeout(`${baseUrl}/info/ru/card.json`, 4500),
    fetchJsonWithTimeout(`${baseUrl}/info/sellers.json`, 4e3),
    fetchJsonWithTimeout(`${baseUrl}/info/price-history.json`, 4e3),
    fetchJsonWithTimeout(
      `https://card.wb.ru/cards/v2/detail?appType=1&curr=rub&dest=${Math.trunc(dest)}&spp=30&nm=${num}`,
      3500
    )
  ]);
  if (!cardJson && !detailJson?.data?.products?.length) {
    return null;
  }
  const detail = detailJson?.data?.products?.[0];
  const title = (detail?.name ?? cardJson?.imt_name ?? cardJson?.subj_name ?? "").trim();
  if (!title) return null;
  const brand = (detail?.brand ?? cardJson?.selling?.brand_name ?? "").trim();
  const seller = (detail?.supplier ?? sellersJson?.supplierName ?? sellersJson?.supplierFullName ?? "\u041F\u0440\u043E\u0434\u0430\u0432\u0435\u0446 Wildberries").trim();
  const parsedHistory = [];
  if (Array.isArray(histJson)) {
    for (const pt of histJson) {
      const rub = pt.price?.RUB ? Math.round(pt.price.RUB / 100) : 0;
      if (pt.dt && rub > 0) {
        parsedHistory.push({ dt: pt.dt, price: rub });
      }
    }
  }
  parsedHistory.sort((a, b) => a.dt - b.dt);
  const sizePrice = detail?.sizes?.[0]?.price;
  const liveSaleKop = sizePrice?.product ?? sizePrice?.total ?? detail?.salePriceU ?? 0;
  const liveOldKop = sizePrice?.basic ?? detail?.priceU ?? 0;
  const latestHistoryPrice = parsedHistory.length > 0 ? parsedHistory[parsedHistory.length - 1].price : 0;
  const price = liveSaleKop > 0 ? Math.round(liveSaleKop / 100) : latestHistoryPrice;
  const oldPrice = liveOldKop > liveSaleKop && liveSaleKop > 0 ? Math.round(liveOldKop / 100) : null;
  let rating = detail?.reviewRating ?? detail?.rating ?? 0;
  let reviewsCount = detail?.feedbacks ?? 0;
  if ((rating === 0 || reviewsCount === 0) && cardJson?.imt_id) {
    const fb = await fetchJsonWithTimeout(
      `https://feedbacks2.wb.ru/feedbacks/v2/${cardJson.imt_id}`,
      3500
    );
    if (fb) {
      const parsedVal = typeof fb.valuation === "string" ? parseFloat(fb.valuation) : Number(fb.valuation ?? 0);
      if (Number.isFinite(parsedVal) && parsedVal > 0) rating = parsedVal;
      if (typeof fb.feedbackCount === "number" && fb.feedbackCount > 0) {
        reviewsCount = fb.feedbackCount;
      }
    }
  }
  const rawThumb = `${baseUrl}/images/c246x328/1.webp`;
  const rawBig = `${baseUrl}/images/big/1.webp`;
  const hasImage = (cardJson?.media?.photo_count ?? 0) > 0 || await checkImageExists(rawThumb, 3e3);
  const deliveryHours = detail ? Math.max(12, Math.round((detail.time1 ?? 24) + (detail.time2 ?? 18))) : 48;
  const sourceNote = liveSaleKop > 0 ? "WB live card.wb.ru + wbbasket.ru" : latestHistoryPrice > 0 ? "WB wbbasket.ru (\u0446\u0435\u043D\u0430 \u0438\u0437 price-history.json, card.wb.ru \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0435\u043D 403)" : "WB wbbasket.ru (\u043A\u0430\u0440\u0442\u043E\u0447\u043A\u0430 \u0438 \u0444\u043E\u0442\u043E \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u044B, \u0446\u0435\u043D\u0430 \u0441\u043A\u0440\u044B\u0442\u0430 403)";
  return {
    marketplace: "wildberries",
    sku: String(num),
    title,
    brand,
    price,
    old_price: oldPrice,
    currency: "RUB",
    rating: Number(Math.max(0, Math.min(5, rating)).toFixed(1)),
    reviews_count: Math.max(0, Math.trunc(reviewsCount)),
    delivery_hours: deliveryHours,
    delivery_text: detail ? formatDeliveryText(deliveryHours) : "\u0423\u0442\u043E\u0447\u043D\u044F\u0435\u0442\u0441\u044F \u0432 WB",
    url: sanitizeExternalMarketplaceUrl(
      `https://www.wildberries.ru/catalog/${num}/detail.aspx`,
      ["www.wildberries.ru", "wildberries.ru"]
    ),
    image_url: hasImage ? toProxyImageUrl(rawThumb) : null,
    image_big_url: hasImage ? toProxyImageUrl(rawBig) : null,
    in_stock: detail ? (detail.totalQuantity ?? 1) > 0 : true,
    seller,
    source_note: sourceNote,
    price_history: parsedHistory
  };
}
var WildberriesAdapter = class extends BaseAdapter {
  constructor() {
    super(...arguments);
    this.marketplace = "wildberries";
    this.label = "Wildberries";
    this.endpointHint = "search.wb.ru v9 / u-search.wb.ru v18 + wbbasket.ru";
  }
  async search(ctx) {
    const started = Date.now();
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    const safeDest = Number.isFinite(ctx.dest) ? Math.trunc(ctx.dest) : -1257786;
    const proxyConfigured = Boolean(ctx.internalProxyUrl || ctx.proxyUrl);
    const directSkus = extractWbSkus(ctx.query);
    if (directSkus.length > 0) {
      const results = await Promise.all(directSkus.map((sku) => fetchSingleWbCard(sku, safeDest)));
      const validOffers = results.filter((o) => o !== null);
      const latencyMs2 = Date.now() - started;
      if (validOffers.length === 0) {
        return {
          offers: [],
          status: {
            marketplace: "wildberries",
            label: this.label,
            state: "http_error",
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs2,
            http_status: 404,
            message: `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u044C \u043A\u0430\u0440\u0442\u043E\u0447\u043A\u0438 WB \u0434\u043B\u044F \u0430\u0440\u0442\u0438\u043A\u0443\u043B\u043E\u0432: ${directSkus.join(", ")}. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u0440\u0430\u0432\u0438\u043B\u044C\u043D\u043E\u0441\u0442\u044C \u0430\u0440\u0442\u0438\u043A\u0443\u043B\u043E\u0432.`,
            checked_at: checkedAt,
            endpoint_hint: "basket-*.wbbasket.ru/info/ru/card.json",
            proxy_used: false,
            started: true,
            response_received: true,
            blocked_by_antibot: false,
            timed_out: false,
            runtime_available: true,
            error_reason: "\u041A\u0430\u0440\u0442\u043E\u0447\u043A\u0438 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u044B \u043D\u0430 CDN wbbasket.ru \u043F\u043E \u0443\u043A\u0430\u0437\u0430\u043D\u043D\u044B\u043C \u0430\u0440\u0442\u0438\u043A\u0443\u043B\u0430\u043C."
          }
        };
      }
      const pricedCount = validOffers.filter((o) => o.price > 0).length;
      return {
        offers: validOffers,
        status: {
          marketplace: "wildberries",
          label: this.label,
          state: "ok",
          offers_count: validOffers.length,
          live_offers_count: validOffers.length,
          latency_ms: latencyMs2,
          http_status: 200,
          message: `\u0417\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u043E ${validOffers.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A WB \u0441 \u0444\u043E\u0442\u043E (${pricedCount} \u0441 \u0446\u0435\u043D\u043E\u0439, dest=${safeDest}).`,
          checked_at: checkedAt,
          endpoint_hint: "basket-*.wbbasket.ru/info/ru/card.json + price-history.json",
          proxy_used: false,
          started: true,
          response_received: true,
          blocked_by_antibot: false,
          timed_out: false,
          runtime_available: true
        }
      };
    }
    const totalBudgetMs = Math.max(3500, ctx.timeoutMs ?? 6e3);
    const params = new URLSearchParams({
      ab_testing: "false",
      appType: "1",
      curr: "rub",
      dest: String(safeDest),
      hide_dtype: "10",
      lang: "ru",
      page: "1",
      query: ctx.query.trim(),
      resultset: "catalog",
      sort: "popular",
      spp: "30",
      suppressSpellcheck: "false"
    });
    const endpoints = [
      `https://search.wb.ru/exactmatch/ru/common/v9/search?${params.toString()}`,
      `https://u-search.wb.ru/exactmatch/ru/common/v18/search?${params.toString()}`,
      `https://search.wb.ru/exactmatch/ru/common/v13/search?${params.toString()}`
    ];
    let lastHttpStatus = null;
    let lastErrorReason = "";
    let anyResponse = false;
    let anyAntibot = false;
    let anyTimeout = false;
    for (const url of endpoints) {
      const remaining = totalBudgetMs - (Date.now() - started);
      if (remaining < 900) {
        anyTimeout = true;
        break;
      }
      const perAttemptMs = Math.min(3500, remaining);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), perAttemptMs);
      try {
        const response = await fetch(url, {
          method: "GET",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            Referer: "https://www.wildberries.ru/",
            Origin: "https://www.wildberries.ru"
          }
        });
        clearTimeout(timer);
        anyResponse = true;
        lastHttpStatus = response.status;
        if (response.status === 403 || response.status === 429) {
          anyAntibot = true;
          lastErrorReason = response.status === 403 ? "\u0410\u043D\u0442\u0438\u0431\u043E\u0442 WB (HTTP 403) \u0431\u043B\u043E\u043A\u0438\u0440\u0443\u0435\u0442 \u043F\u043E\u0438\u0441\u043A \u043F\u043E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044E \u0441 \u043E\u0431\u043B\u0430\u0447\u043D\u044B\u0445 IP." : "Wildberries \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0438\u043B \u0447\u0430\u0441\u0442\u043E\u0442\u0443 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 (HTTP 429).";
          if (response.status === 429) break;
          continue;
        }
        if (!response.ok) {
          lastErrorReason = `Wildberries \u0432\u0435\u0440\u043D\u0443\u043B HTTP ${response.status}.`;
          continue;
        }
        const data = await response.json();
        const products = data.data?.products ?? data.products ?? [];
        const normalized = [];
        for (const item of products.slice(0, Math.max(1, Math.min(ctx.limit, 20)))) {
          const sku = item.id ? String(item.id) : "";
          if (!sku || !item.name) continue;
          const sizePrice = item.sizes?.[0]?.price;
          const saleKopecks = sizePrice?.product ?? sizePrice?.total ?? item.salePriceU ?? item.priceU ?? 0;
          const oldKopecks = sizePrice?.basic ?? item.priceU ?? 0;
          const price = Math.round(saleKopecks / 100);
          if (price <= 0) continue;
          const oldPrice = oldKopecks > saleKopecks ? Math.round(oldKopecks / 100) : null;
          const deliveryHours = Math.max(12, Math.round((item.time1 ?? 24) + (item.time2 ?? 18)));
          const rawRating = item.reviewRating ?? item.rating ?? 0;
          const images = buildWbImageUrls(sku);
          normalized.push({
            marketplace: "wildberries",
            platform_name: "Wildberries",
            brand_color: "#CB11AB",
            sku,
            title: String(item.name).trim(),
            brand: String(item.brand ?? "").trim(),
            price,
            old_price: oldPrice,
            price_display: `${price.toLocaleString("ru-RU")} \u20BD`,
            currency: "RUB",
            rating: Number(Math.max(0, Math.min(5, rawRating)).toFixed(1)),
            reviews_count: Math.max(0, Math.trunc(item.feedbacks ?? 0)),
            delivery_hours: deliveryHours,
            delivery_text: formatDeliveryText(deliveryHours),
            url: sanitizeExternalMarketplaceUrl(
              `https://www.wildberries.ru/catalog/${sku}/detail.aspx`,
              ["www.wildberries.ru", "wildberries.ru"]
            ),
            image_url: images.thumb,
            image_big_url: images.big,
            in_stock: (item.totalQuantity ?? 1) > 0,
            seller: String(item.supplier ?? "Wildberries Seller").trim(),
            source_note: "\u041F\u0440\u044F\u043C\u043E\u0439 \u043F\u0430\u0440\u0441\u0438\u043D\u0433 WB search API"
          });
        }
        const latencyMs2 = Date.now() - started;
        return {
          offers: normalized,
          status: {
            marketplace: "wildberries",
            label: this.label,
            state: normalized.length > 0 ? "ok" : "http_error",
            offers_count: normalized.length,
            live_offers_count: normalized.length,
            latency_ms: latencyMs2,
            http_status: response.status,
            message: normalized.length > 0 ? `\u041D\u0430\u043F\u0440\u044F\u043C\u0443\u044E \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u043E ${normalized.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043E\u0444\u0444\u0435\u0440\u043E\u0432 \u0441 \u0438\u0437\u043E\u0431\u0440\u0430\u0436\u0435\u043D\u0438\u044F\u043C\u0438 (dest=${safeDest}).` : "WB search API \u043E\u0442\u0432\u0435\u0442\u0438\u043B HTTP 200, \u043D\u043E \u0442\u043E\u0432\u0430\u0440\u044B \u043F\u043E \u0437\u0430\u043F\u0440\u043E\u0441\u0443 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u044B.",
            checked_at: checkedAt,
            endpoint_hint: new URL(url).hostname,
            proxy_used: false,
            started: true,
            response_received: true,
            blocked_by_antibot: false,
            timed_out: false,
            runtime_available: true,
            error_reason: normalized.length > 0 ? void 0 : "\u041F\u0443\u0441\u0442\u0430\u044F \u0432\u044B\u0434\u0430\u0447\u0430 WB search API."
          }
        };
      } catch (err) {
        clearTimeout(timer);
        const isTimeout = err instanceof Error && err.name === "AbortError";
        if (isTimeout) anyTimeout = true;
        lastErrorReason = isTimeout ? `\u0422\u0430\u0439\u043C\u0430\u0443\u0442 WB API (${perAttemptMs} \u043C\u0441).` : `\u0421\u0435\u0442\u0435\u0432\u0430\u044F \u043E\u0448\u0438\u0431\u043A\u0430 WB API: ${err instanceof Error ? err.message : "fetch failed"}.`;
      }
    }
    const latencyMs = Date.now() - started;
    const state = anyAntibot ? "antibot_blocked" : anyTimeout ? "timeout" : lastHttpStatus ? "http_error" : "error";
    const proxyHint = proxyConfigured ? " (\u043F\u0440\u043E\u043A\u0441\u0438 \u0437\u0430\u0434\u0430\u043D, \u0434\u043B\u044F \u043F\u0440\u044F\u043C\u043E\u0433\u043E \u043E\u0431\u0445\u043E\u0434\u0430 WB \u043D\u0443\u0436\u0435\u043D \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 HTTP-\u0430\u0433\u0435\u043D\u0442 \u0438\u043B\u0438 Playwright)" : "";
    return {
      offers: [],
      status: {
        marketplace: "wildberries",
        label: this.label,
        state,
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: latencyMs,
        http_status: lastHttpStatus,
        message: anyAntibot ? `${lastErrorReason} \u041F\u043E\u0438\u0441\u043A \u043F\u043E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044E \u0432\u044B\u043F\u043E\u043B\u043D\u044F\u0435\u0442\u0441\u044F \u0447\u0435\u0440\u0435\u0437 \u0440\u0435\u0437\u0435\u0440\u0432\u043D\u044B\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A; \u043F\u0440\u044F\u043C\u044B\u0435 \u0430\u0440\u0442\u0438\u043A\u0443\u043B\u044B/\u0441\u0441\u044B\u043B\u043A\u0438 WB \u0440\u0430\u0431\u043E\u0442\u0430\u044E\u0442 \u0431\u0435\u0437 \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0435\u043D\u0438\u0439${proxyHint}.` : lastErrorReason || "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u044C \u0432\u044B\u0434\u0430\u0447\u0443 Wildberries.",
        checked_at: checkedAt,
        endpoint_hint: this.endpointHint,
        proxy_used: false,
        started: true,
        response_received: anyResponse,
        blocked_by_antibot: anyAntibot,
        timed_out: anyTimeout,
        runtime_available: true,
        error_reason: lastErrorReason || "Wildberries \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0441 \u0442\u0435\u043A\u0443\u0449\u0435\u0433\u043E IP."
      }
    };
  }
};

// server/adapters/ozon.ts
function parsePriceRub(raw) {
  const digits = raw.replace(/[^\d]/g, "");
  const n = Number(digits);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
function parseOzonWidgetOffers(payload, limit) {
  const offers = [];
  if (!payload || typeof payload !== "object") return offers;
  const widgetStates = payload.widgetStates;
  if (!widgetStates || typeof widgetStates !== "object") return offers;
  for (const [key, rawJson] of Object.entries(widgetStates)) {
    if (!key.includes("searchResults") && !key.includes("tileGrid")) continue;
    if (typeof rawJson !== "string") continue;
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      continue;
    }
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    for (const item of items) {
      if (offers.length >= limit) break;
      const action = item.action;
      const rawLink = typeof action?.link === "string" ? action.link : "";
      if (!rawLink.startsWith("/product/")) continue;
      const skuMatch = rawLink.match(/-(\d{6,14})\/?(?:\?|$)/) ?? rawLink.match(/\/product\/(\d{6,14})/);
      const sku = skuMatch?.[1] ?? "";
      const fullUrl = sanitizeExternalMarketplaceUrl(`https://www.ozon.ru${rawLink.split("?")[0]}`, [
        "www.ozon.ru",
        "ozon.ru"
      ]);
      const mainState = Array.isArray(item.mainState) ? item.mainState : [];
      let title = "";
      let price = 0;
      let oldPrice = null;
      let rating = 0;
      let reviewsCount = 0;
      for (const state of mainState) {
        const type = String(state.type ?? "");
        if (type === "textAtom" && !title) {
          const text = state.textAtom?.text?.trim();
          if (text && text.length >= 6) title = text;
        } else if (type === "priceV2") {
          const prices = state.priceV2?.price;
          if (Array.isArray(prices)) {
            for (const p of prices) {
              const val = parsePriceRub(String(p.text ?? ""));
              if (val <= 0) continue;
              if (p.textStyle === "PRICE" || price === 0) price = val;
              else if (val > price) oldPrice = val;
            }
          }
        } else if (type === "labelList") {
          const itemsList = state.labelList?.items ?? [];
          for (const lbl of itemsList) {
            const t = String(lbl.title ?? "");
            const rMatch = t.match(/([1-5][.,]\d)/);
            if (rMatch && rating === 0) rating = parseFloat(rMatch[1].replace(",", "."));
            const revMatch = t.replace(/\s+/g, "").match(/(\d+)\s*отз/i);
            if (revMatch && reviewsCount === 0) reviewsCount = Number(revMatch[1]);
          }
        }
      }
      if (!title || price <= 0) continue;
      const tileImage = item.tileImage;
      const rawImg = tileImage?.items?.[0]?.image?.link ?? null;
      const proxyImg = rawImg ? toProxyImageUrl(rawImg) : null;
      offers.push({
        marketplace: "ozon",
        platform_name: "Ozon",
        brand_color: "#005BFF",
        sku: sku || `ozon-${offers.length + 1}`,
        title,
        brand: title.split(/\s+/)[0] ?? "",
        price,
        old_price: oldPrice && oldPrice > price ? oldPrice : null,
        price_display: `${price.toLocaleString("ru-RU")} \u20BD`,
        currency: "RUB",
        rating: Number(Math.max(0, Math.min(5, rating)).toFixed(1)),
        reviews_count: Math.max(0, Math.trunc(reviewsCount)),
        delivery_hours: 48,
        delivery_text: "\u0423\u0442\u043E\u0447\u043D\u044F\u0435\u0442\u0441\u044F \u043D\u0430 Ozon",
        url: fullUrl,
        image_url: proxyImg,
        image_big_url: proxyImg,
        in_stock: true,
        seller: "Ozon",
        source_note: "\u041F\u0440\u044F\u043C\u043E\u0439 \u043F\u0430\u0440\u0441\u0438\u043D\u0433 Ozon entrypoint-api.bx"
      });
    }
  }
  return offers;
}
var OzonAdapter = class extends BaseAdapter {
  constructor() {
    super(...arguments);
    this.marketplace = "ozon";
    this.label = "Ozon";
    this.endpointHint = "ozon.ru/api/entrypoint-api.bx/page/json/v2";
  }
  async search(ctx) {
    const started = Date.now();
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    const proxyValidation = validateProxyUrl(ctx.proxyUrl);
    if (!proxyValidation.valid) {
      return {
        offers: [],
        status: {
          marketplace: "ozon",
          label: this.label,
          state: "error",
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: Date.now() - started,
          http_status: null,
          message: proxyValidation.error ?? "\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 URL \u043F\u0440\u043E\u043A\u0441\u0438.",
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: false,
          started: true,
          response_received: false,
          blocked_by_antibot: false,
          timed_out: false,
          runtime_available: false,
          error_reason: proxyValidation.error ?? "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u043F\u0440\u043E\u043A\u0441\u0438 URL."
        }
      };
    }
    const timeoutMs = Math.min(5500, ctx.timeoutMs ?? 5500);
    const limit = Math.max(1, Math.min(ctx.limit, 12));
    const searchPath = `/search/?text=${encodeURIComponent(ctx.query.trim())}`;
    let currentUrl = `https://www.ozon.ru/api/entrypoint-api.bx/page/json/v2?url=${encodeURIComponent(searchPath)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let httpStatus = null;
    let responseReceived = false;
    let blockedByAntibot = false;
    let timedOut = false;
    let detail = "";
    try {
      const cookies = /* @__PURE__ */ new Map();
      let resp = null;
      let rawText = "";
      let contentType = "";
      for (let hop = 0; hop < 4; hop += 1) {
        const cookieHeader = Array.from(cookies.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
        resp = await fetch(currentUrl, {
          method: "GET",
          signal: controller.signal,
          redirect: "manual",
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            Accept: "application/json,text/html,*/*",
            "Accept-Language": "ru-RU,ru;q=0.9",
            Referer: "https://www.ozon.ru/",
            ...cookieHeader ? { Cookie: cookieHeader } : {}
          }
        });
        responseReceived = true;
        httpStatus = resp.status;
        contentType = resp.headers.get("content-type") ?? "";
        const setCookies = typeof resp.headers.getSetCookie === "function" ? resp.headers.getSetCookie() : [];
        for (const sc of setCookies) {
          const pair = sc.split(";")[0];
          const eq = pair.indexOf("=");
          if (eq > 0) {
            cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
          }
        }
        rawText = await resp.text();
        const loc = resp.headers.get("location");
        if (resp.status >= 300 && resp.status < 400 && loc) {
          currentUrl = loc.startsWith("http") ? loc : `https://www.ozon.ru${loc.startsWith("/") ? "" : "/"}${loc}`;
          continue;
        }
        break;
      }
      clearTimeout(timer);
      const isOzonAntibotJson = /"incidentId"\s*:|"fab_chlg"|"fab_nmk_|complaint\/support/i.test(rawText.slice(0, 2e3));
      blockedByAntibot = httpStatus === 403 || httpStatus === 429 || isOzonAntibotJson || detectAntibotHtml(rawText, resp?.url ?? currentUrl);
      if (resp && resp.ok && contentType.includes("application/json") && !blockedByAntibot) {
        const json = JSON.parse(rawText);
        const offers = parseOzonWidgetOffers(json, limit);
        const latencyMs = Date.now() - started;
        return {
          offers,
          status: {
            marketplace: "ozon",
            label: this.label,
            state: offers.length > 0 ? "ok" : "http_error",
            offers_count: offers.length,
            live_offers_count: offers.length,
            latency_ms: latencyMs,
            http_status: resp.status,
            message: offers.length > 0 ? `\u041D\u0430\u043F\u0440\u044F\u043C\u0443\u044E \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u043E ${offers.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u0441 Ozon API.` : "Ozon API \u043E\u0442\u0432\u0435\u0442\u0438\u043B HTTP 200 JSON, \u043D\u043E \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0430 \u0432\u044B\u0434\u0430\u0447\u0438 \u0438\u0437\u043C\u0435\u043D\u0438\u043B\u0430\u0441\u044C \u0438\u043B\u0438 \u0442\u043E\u0432\u0430\u0440\u044B \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u044B.",
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: false,
            started: true,
            response_received: true,
            blocked_by_antibot: false,
            timed_out: false,
            runtime_available: true,
            error_reason: offers.length > 0 ? void 0 : "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0438\u0437\u0432\u043B\u0435\u0447\u044C \u043A\u0430\u0440\u0442\u043E\u0447\u043A\u0438 \u0438\u0437 \u043E\u0442\u0432\u0435\u0442\u0430 Ozon JSON."
          }
        };
      }
      const incidentMatch = rawText.match(/"incidentId"\s*:\s*"([^"]{6,64})"/);
      const incidentSuffix = incidentMatch ? ` (${incidentMatch[1]})` : "";
      detail = blockedByAntibot ? `Ozon \u0432\u0435\u0440\u043D\u0443\u043B \u0430\u043D\u0442\u0438\u0431\u043E\u0442-\u0437\u0430\u0449\u0438\u0442\u0443 (HTTP ${httpStatus ?? 403}${incidentSuffix}). \u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u0442\u0441\u044F \u0440\u0435\u0437\u0435\u0440\u0432\u043D\u044B\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A; \u0434\u043B\u044F \u043F\u0440\u044F\u043C\u043E\u0433\u043E \u0441\u0431\u043E\u0440\u0430 \u043D\u0443\u0436\u0435\u043D \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 Playwright Chromium / \u043F\u0440\u043E\u043A\u0441\u0438 \u0420\u0424.` : `Ozon \u0432\u0435\u0440\u043D\u0443\u043B HTTP ${httpStatus ?? "ERR"} (${contentType.split(";")[0] || "\u043D\u0435 JSON"}).`;
    } catch (err) {
      clearTimeout(timer);
      timedOut = err instanceof Error && err.name === "AbortError";
      detail = timedOut ? `\u0422\u0430\u0439\u043C\u0430\u0443\u0442 \u0441\u043E\u0435\u0434\u0438\u043D\u0435\u043D\u0438\u044F \u0441 ozon.ru (${timeoutMs} \u043C\u0441). \u0414\u043B\u044F \u043F\u0440\u044F\u043C\u043E\u0433\u043E \u0441\u0431\u043E\u0440\u0430 \u043D\u0443\u0436\u0435\u043D \u043F\u0440\u043E\u043A\u0441\u0438 \u0420\u0424 / Playwright Chromium.` : `\u041F\u0440\u044F\u043C\u043E\u0435 \u0441\u043E\u0435\u0434\u0438\u043D\u0435\u043D\u0438\u0435 \u0441 ozon.ru \u043F\u0440\u0435\u0440\u0432\u0430\u043D\u043E (${err instanceof Error ? err.message : "fetch failed"}). \u0414\u043B\u044F \u043F\u0440\u044F\u043C\u043E\u0433\u043E composer-api.bx \u043D\u0443\u0436\u0435\u043D Playwright Chromium.`;
    }
    return {
      offers: [],
      status: {
        marketplace: "ozon",
        label: this.label,
        state: blockedByAntibot ? "antibot_blocked" : timedOut ? "timeout" : "runtime_unavailable",
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: Date.now() - started,
        http_status: httpStatus,
        message: detail,
        checked_at: checkedAt,
        endpoint_hint: this.endpointHint,
        proxy_used: false,
        started: true,
        response_received: responseReceived,
        blocked_by_antibot: blockedByAntibot,
        timed_out: timedOut,
        runtime_available: !blockedByAntibot && responseReceived,
        error_reason: detail
      }
    };
  }
};

// server/adapters/yandexMarket.ts
function decodeHtmlEntities(input) {
  return input.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&nbsp;", " ");
}
function cleanYmPicture(raw) {
  if (!raw || typeof raw !== "string") return null;
  let normalized = raw.trim();
  if (normalized.startsWith("//")) normalized = "https:" + normalized;
  if (!normalized.startsWith("https://avatars.mds.yandex.net/")) return null;
  if (normalized.endsWith("/")) return normalized + "orig";
  return normalized;
}
var YandexMarketAdapter = class extends BaseAdapter {
  constructor() {
    super(...arguments);
    this.marketplace = "yandex_market";
    this.label = "\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442";
    this.endpointHint = "market.yandex.ru/search (SSR JSON + API fallback)";
  }
  async search(ctx) {
    const started = Date.now();
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    const timeoutMs = ctx.timeoutMs ?? 6500;
    const limit = Math.max(1, Math.min(ctx.limit, 16));
    const searchUrl = `https://market.yandex.ru/search?text=${encodeURIComponent(ctx.query.trim())}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(searchUrl, {
        method: "GET",
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "ru-RU,ru;q=0.9",
          Referer: "https://market.yandex.ru/"
        }
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const html = await response.text();
      const isCaptcha = response.url.includes("showcaptcha") || /Вы не робот\?|showcaptcha|smartcaptcha/i.test(html.slice(0, 6e3));
      if (isCaptcha) {
        return {
          offers: [],
          status: {
            marketplace: "yandex_market",
            label: this.label,
            state: "antibot_blocked",
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: response.status,
            message: "\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442 \u043F\u043E\u043A\u0430\u0437\u0430\u043B SmartCaptcha (\xAB\u0412\u044B \u043D\u0435 \u0440\u043E\u0431\u043E\u0442?\xBB) \u0434\u043B\u044F \u043E\u0431\u043B\u0430\u0447\u043D\u043E\u0433\u043E IP. \u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u0442\u0441\u044F \u043A\u044D\u0448 / \u043F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u0437\u0436\u0435 \u0438\u043B\u0438 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u0435 YANDEX_MARKET_API_KEY / \u043F\u0440\u043E\u043A\u0441\u0438.",
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: false,
            started: true,
            response_received: true,
            blocked_by_antibot: true,
            timed_out: false,
            runtime_available: true,
            error_reason: "\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442 \u0432\u0435\u0440\u043D\u0443\u043B SmartCaptcha (\xAB\u0412\u044B \u043D\u0435 \u0440\u043E\u0431\u043E\u0442?\xBB)."
          }
        };
      }
      if (!response.ok) {
        return {
          offers: [],
          status: {
            marketplace: "yandex_market",
            label: this.label,
            state: response.status === 403 || response.status === 429 ? "antibot_blocked" : "http_error",
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: response.status,
            message: `\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442 \u0432\u0435\u0440\u043D\u0443\u043B HTTP ${response.status}.`,
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: false,
            started: true,
            response_received: true,
            blocked_by_antibot: response.status === 403 || response.status === 429,
            timed_out: false,
            runtime_available: true,
            error_reason: `HTTP ${response.status} \u043E\u0442 market.yandex.ru.`
          }
        };
      }
      const cardUrlById = /* @__PURE__ */ new Map();
      const hrefMatches = html.matchAll(/href="(\/card\/[^"?]+\/(\d{6,14})(?:[?"])?)/gi);
      for (const m of hrefMatches) {
        const rawPath = decodeHtmlEntities(m[1]).split("?")[0];
        const id = m[2];
        if (id && rawPath.startsWith("/card/") && !cardUrlById.has(id)) {
          cardUrlById.set(id, `https://market.yandex.ru${rawPath}`);
        }
      }
      const patchRegex = /<noframes[^>]*data-apiary="patch"[^>]*>([\s\S]*?)<\/noframes>/gi;
      const seenSkus = /* @__PURE__ */ new Set();
      const offers = [];
      let match;
      while ((match = patchRegex.exec(html)) !== null && offers.length < limit) {
        const rawJson = match[1];
        if (!rawJson.includes("ToggleWishlist") && !rawJson.includes('"currency":"RUR"')) continue;
        let parsed;
        try {
          parsed = JSON.parse(rawJson);
        } catch {
          continue;
        }
        const widgets = parsed.widgets;
        const wishlistWidget = widgets?.["@light/ToggleWishlist"];
        if (!wishlistWidget) continue;
        for (const item of Object.values(wishlistWidget)) {
          if (offers.length >= limit) break;
          const sku = String(item.oskuId ?? item.skuId ?? item.productId ?? "").trim();
          const title = (item.title ?? item.zoneData?.title ?? "").trim();
          const rawPrice = Number(item.price?.value ?? item.zoneData?.price?.value ?? 0);
          const price = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) : 0;
          if (!sku || !title || price <= 0 || seenSkus.has(sku)) continue;
          seenSkus.add(sku);
          const rawPic = cleanYmPicture(item.zoneData?.picture ?? item.picture);
          const thumbUrl = rawPic ? toProxyImageUrl(rawPic) : null;
          const cardUrl = cardUrlById.get(String(item.oskuId ?? "")) ?? cardUrlById.get(String(item.skuId ?? "")) ?? cardUrlById.get(String(item.productId ?? "")) ?? searchUrl;
          offers.push({
            marketplace: "yandex_market",
            platform_name: "\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442",
            brand_color: "#EAB308",
            sku,
            title,
            brand: title.split(/\s+/)[0] ?? "",
            price,
            old_price: null,
            price_display: `${price.toLocaleString("ru-RU")} \u20BD`,
            currency: "RUB",
            rating: 0,
            reviews_count: 0,
            delivery_hours: 48,
            delivery_text: "\u0423\u0442\u043E\u0447\u043D\u044F\u0435\u0442\u0441\u044F \u043D\u0430 \u041C\u0430\u0440\u043A\u0435\u0442\u0435",
            url: sanitizeExternalMarketplaceUrl(cardUrl, ["market.yandex.ru"]),
            reviews_url: sanitizeExternalMarketplaceUrl(
              `https://market.yandex.ru/search?text=${encodeURIComponent(title.slice(0, 64))}`,
              ["market.yandex.ru"]
            ),
            image_url: thumbUrl,
            image_big_url: thumbUrl,
            in_stock: true,
            seller: "\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442",
            source_note: "\u041F\u0440\u044F\u043C\u043E\u0439 \u043F\u0430\u0440\u0441\u0438\u043D\u0433 SSR (market.yandex.ru)"
          });
        }
      }
      return {
        offers,
        status: {
          marketplace: "yandex_market",
          label: this.label,
          state: offers.length > 0 ? "ok" : "http_error",
          offers_count: offers.length,
          live_offers_count: offers.length,
          latency_ms: latencyMs,
          http_status: response.status,
          message: offers.length > 0 ? `\u041D\u0430\u043F\u0440\u044F\u043C\u0443\u044E \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u043E ${offers.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u0441 \u0446\u0435\u043D\u0430\u043C\u0438 \u0438 \u0444\u043E\u0442\u043E (\u0431\u0435\u0437 \u043A\u0432\u043E\u0442\u044B \u0418\u0418).` : "\u0421\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u043E\u0442\u043A\u0440\u044B\u043B\u0430\u0441\u044C, \u043D\u043E \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0430 \u0432\u044B\u0434\u0430\u0447\u0438 \u0438\u0437\u043C\u0435\u043D\u0438\u043B\u0430\u0441\u044C \u2014 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u043D\u0435 \u0438\u0437\u0432\u043B\u0435\u0447\u0435\u043D\u044B.",
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: false,
          started: true,
          response_received: true,
          blocked_by_antibot: false,
          timed_out: false,
          runtime_available: true,
          error_reason: offers.length > 0 ? void 0 : "\u0421\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0430 SSR \u0432\u044B\u0434\u0430\u0447\u0438 \u043D\u0435 \u0441\u043E\u0434\u0435\u0440\u0436\u0438\u0442 \u0442\u043E\u0432\u0430\u0440\u043E\u0432."
        }
      };
    } catch (err) {
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const isTimeout = err instanceof Error && err.name === "AbortError";
      const errMsg = isTimeout ? `\u0422\u0430\u0439\u043C\u0430\u0443\u0442 \u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442\u0430 (${timeoutMs} \u043C\u0441).` : `\u0421\u0435\u0442\u0435\u0432\u0430\u044F \u043E\u0448\u0438\u0431\u043A\u0430 \u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442\u0430: ${err instanceof Error ? err.message : "fetch failed"}.`;
      return {
        offers: [],
        status: {
          marketplace: "yandex_market",
          label: this.label,
          state: isTimeout ? "timeout" : "error",
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: latencyMs,
          http_status: null,
          message: errMsg,
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: false,
          started: true,
          response_received: false,
          blocked_by_antibot: false,
          timed_out: isTimeout,
          runtime_available: true,
          error_reason: errMsg
        }
      };
    }
  }
};

// server/adapters/retailers.ts
function parseJsonLdProducts(html, cfg, limit) {
  const offers = [];
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  const walk = (node) => {
    if (offers.length >= limit || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const el of node) walk(el);
      return;
    }
    const obj = node;
    const type = String(obj["@type"] ?? "").toLowerCase();
    if (type === "product") {
      const name = typeof obj.name === "string" ? obj.name.trim() : "";
      const offerNode = Array.isArray(obj.offers) ? obj.offers[0] : obj.offers;
      const rawPrice = Number(offerNode?.price ?? offerNode?.lowPrice ?? 0);
      const price = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) : 0;
      const rawUrl = String(offerNode?.url ?? obj.url ?? "").trim();
      if (!name || price <= 0 || !rawUrl) return;
      const absUrl = rawUrl.startsWith("http") ? rawUrl : `https://www.${cfg.domain}${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
      const aggRating = obj.aggregateRating;
      const ratingVal = Number(aggRating?.ratingValue ?? 0);
      const revCount = Number(aggRating?.reviewCount ?? aggRating?.ratingCount ?? 0);
      const rawImg = Array.isArray(obj.image) ? String(obj.image[0] ?? "") : typeof obj.image === "string" ? obj.image : "";
      const imgUrl = rawImg.startsWith("https://") ? toProxyImageUrl(rawImg) : null;
      const sku = String(obj.sku ?? obj.productID ?? "").trim() || `${cfg.marketplace}-${offers.length + 1}`;
      offers.push({
        marketplace: cfg.marketplace,
        platform_name: cfg.label,
        brand_color: cfg.brandColor,
        sku,
        title: name,
        brand: typeof obj.brand === "string" ? obj.brand : String(obj.brand?.name ?? ""),
        price,
        old_price: null,
        price_display: `${price.toLocaleString("ru-RU")} \u20BD`,
        currency: "RUB",
        rating: Number.isFinite(ratingVal) ? Number(Math.max(0, Math.min(5, ratingVal)).toFixed(1)) : 0,
        reviews_count: Number.isFinite(revCount) && revCount > 0 ? Math.trunc(revCount) : 0,
        delivery_hours: 48,
        delivery_text: `\u0423\u0442\u043E\u0447\u043D\u044F\u0435\u0442\u0441\u044F \u0432 ${cfg.label}`,
        url: sanitizeExternalMarketplaceUrl(absUrl, cfg.allowedHosts),
        image_url: imgUrl,
        image_big_url: imgUrl,
        in_stock: true,
        seller: cfg.label,
        source_note: `\u041F\u0440\u044F\u043C\u043E\u0439 \u043F\u0430\u0440\u0441\u0438\u043D\u0433 JSON-LD (${cfg.domain})`
      });
      return;
    }
    if (Array.isArray(obj.itemListElement)) {
      for (const el of obj.itemListElement) {
        const item = el?.item ?? el;
        walk(item);
      }
    }
    if (obj["@graph"]) walk(obj["@graph"]);
  };
  while ((match = scriptRegex.exec(html)) !== null && offers.length < limit) {
    try {
      const parsed = JSON.parse(match[1].trim());
      walk(parsed);
    } catch {
    }
  }
  return offers;
}
var GenericRetailerAdapter = class extends BaseAdapter {
  constructor(cfg) {
    super();
    this.cfg = cfg;
    this.marketplace = cfg.marketplace;
    this.label = cfg.label;
    this.endpointHint = cfg.endpointHint;
  }
  async search(ctx) {
    const started = Date.now();
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    const timeoutMs = Math.min(4500, ctx.timeoutMs ?? 4500);
    const limit = Math.max(1, Math.min(ctx.limit, 10));
    const url = this.cfg.buildSearchUrl(ctx.query.trim());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: "GET",
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "ru-RU,ru;q=0.9",
          Referer: `https://www.${this.cfg.domain}/`
        }
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const html = await res.text();
      const isAntibot = res.status === 401 || res.status === 403 || res.status === 429 || detectAntibotHtml(html, res.url);
      if (isAntibot) {
        const reason = res.status === 429 ? `${this.label} \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0438\u043B \u0447\u0430\u0441\u0442\u043E\u0442\u0443 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 (HTTP 429).` : res.status === 401 || res.status === 403 ? `${this.label} \u0437\u0430\u0431\u043B\u043E\u043A\u0438\u0440\u043E\u0432\u0430\u043B \u043F\u0440\u044F\u043C\u043E\u0439 \u0437\u0430\u043F\u0440\u043E\u0441 (HTTP ${res.status}, \u0430\u043D\u0442\u0438\u0431\u043E\u0442).` : `${this.label} \u0432\u0435\u0440\u043D\u0443\u043B \u0430\u043D\u0442\u0438\u0431\u043E\u0442/\u043A\u0430\u043F\u0447\u0443 \u0432\u043C\u0435\u0441\u0442\u043E \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0430.`;
        return {
          offers: [],
          status: {
            marketplace: this.marketplace,
            label: this.label,
            state: "antibot_blocked",
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: res.status,
            message: `${reason} \u041F\u043E\u0438\u0441\u043A \u0434\u043E\u043F\u043E\u043B\u043D\u044F\u0435\u0442\u0441\u044F \u0447\u0435\u0440\u0435\u0437 \u0440\u0435\u0437\u0435\u0440\u0432\u043D\u044B\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A.`,
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: false,
            started: true,
            response_received: true,
            blocked_by_antibot: true,
            timed_out: false,
            runtime_available: true,
            error_reason: reason
          }
        };
      }
      if (!res.ok) {
        const reason = `${this.label} \u0432\u0435\u0440\u043D\u0443\u043B HTTP ${res.status}.`;
        return {
          offers: [],
          status: {
            marketplace: this.marketplace,
            label: this.label,
            state: "http_error",
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: res.status,
            message: reason,
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: false,
            started: true,
            response_received: true,
            blocked_by_antibot: false,
            timed_out: false,
            runtime_available: true,
            error_reason: reason
          }
        };
      }
      const offers = parseJsonLdProducts(html, this.cfg, limit);
      const isSpaShell = offers.length === 0 && /data-beasties-container|platformversion['"]?\s*:\s*['"]spa['"]|__next_data__|<app-root|id=["']__nuxt["']/i.test(
        html.slice(0, 12e3)
      );
      return {
        offers,
        status: {
          marketplace: this.marketplace,
          label: this.label,
          state: offers.length > 0 ? "ok" : isSpaShell ? "runtime_unavailable" : "http_error",
          offers_count: offers.length,
          live_offers_count: offers.length,
          latency_ms: latencyMs,
          http_status: res.status,
          message: offers.length > 0 ? `\u041D\u0430\u043F\u0440\u044F\u043C\u0443\u044E \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u043E ${offers.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u0441 ${this.label}.` : isSpaShell ? `${this.label} \u043E\u0442\u0434\u0430\u0451\u0442 SPA-\u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443 \u0431\u0435\u0437 SSR-\u0442\u043E\u0432\u0430\u0440\u043E\u0432; \u0434\u043B\u044F \u043F\u0440\u044F\u043C\u043E\u0433\u043E \u043F\u0430\u0440\u0441\u0438\u043D\u0433\u0430 \u043D\u0443\u0436\u0435\u043D Playwright Chromium.` : `\u0421\u0442\u0440\u0430\u043D\u0438\u0446\u0430 ${this.label} \u043E\u0442\u043A\u0440\u044B\u043B\u0430\u0441\u044C (HTTP ${res.status}), \u043D\u043E \u0440\u0430\u0437\u043C\u0435\u0442\u043A\u0430 JSON-LD \u043D\u0435 \u0441\u043E\u0434\u0435\u0440\u0436\u0438\u0442 \u0442\u043E\u0432\u0430\u0440\u043E\u0432.`,
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: false,
          started: true,
          response_received: true,
          blocked_by_antibot: false,
          timed_out: false,
          runtime_available: !isSpaShell,
          error_reason: offers.length > 0 ? void 0 : isSpaShell ? "SPA \u0431\u0435\u0437 SSR-\u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A (\u043D\u0443\u0436\u0435\u043D JS-\u0440\u0435\u043D\u0434\u0435\u0440 / Playwright)." : "\u041D\u0435\u0442 \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0445 \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A \u0432 HTML-\u043E\u0442\u0432\u0435\u0442\u0435."
        }
      };
    } catch (err) {
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const isTimeout = err instanceof Error && err.name === "AbortError";
      const errMsg = isTimeout ? `\u0422\u0430\u0439\u043C\u0430\u0443\u0442 ${this.label} (${timeoutMs} \u043C\u0441).` : `\u0421\u0435\u0442\u0435\u0432\u0430\u044F \u043E\u0448\u0438\u0431\u043A\u0430 ${this.label}: ${err instanceof Error ? err.message : "fetch failed"}.`;
      return {
        offers: [],
        status: {
          marketplace: this.marketplace,
          label: this.label,
          state: isTimeout ? "timeout" : "error",
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: latencyMs,
          http_status: null,
          message: errMsg,
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: false,
          started: true,
          response_received: false,
          blocked_by_antibot: false,
          timed_out: isTimeout,
          runtime_available: true,
          error_reason: errMsg
        }
      };
    }
  }
};
var DnsAdapter = class extends GenericRetailerAdapter {
  constructor() {
    super({
      marketplace: "dns",
      label: "DNS",
      domain: "dns-shop.ru",
      allowedHosts: ["www.dns-shop.ru", "dns-shop.ru"],
      brandColor: "#F97316",
      buildSearchUrl: (q) => `https://www.dns-shop.ru/search/?q=${encodeURIComponent(q)}`,
      endpointHint: "dns-shop.ru/search/?q= (HTML / JSON-LD)"
    });
  }
};
var MvideoAdapter = class extends GenericRetailerAdapter {
  constructor() {
    super({
      marketplace: "mvideo",
      label: "\u041C.\u0412\u0438\u0434\u0435\u043E",
      domain: "mvideo.ru",
      allowedHosts: ["www.mvideo.ru", "mvideo.ru"],
      brandColor: "#DC2626",
      buildSearchUrl: (q) => `https://www.mvideo.ru/product-list-page?q=${encodeURIComponent(q)}`,
      endpointHint: "mvideo.ru/product-list-page?q= (HTML / JSON-LD)"
    });
  }
};
var CitilinkAdapter = class extends GenericRetailerAdapter {
  constructor() {
    super({
      marketplace: "citilink",
      label: "\u0421\u0438\u0442\u0438\u043B\u0438\u043D\u043A",
      domain: "citilink.ru",
      allowedHosts: ["www.citilink.ru", "citilink.ru"],
      brandColor: "#F97316",
      buildSearchUrl: (q) => `https://www.citilink.ru/search/?text=${encodeURIComponent(q)}`,
      endpointHint: "citilink.ru/search/?text= (HTML / JSON-LD)"
    });
  }
};

// server/adapters/otzovik.ts
function decodeEntities(raw) {
  return raw.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&nbsp;", " ").replace(/\s+/g, " ").trim();
}
function stripTags(html) {
  return decodeEntities(html.replace(/<[^>]+>/g, " "));
}
async function searchOtzovikReviews(query, limit = 5, timeoutMs = 5500) {
  const started = Date.now();
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const safeLimit = Math.max(1, Math.min(limit, 8));
  const searchUrl = `https://otzovik.com/?search_text=${encodeURIComponent(query.trim())}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(searchUrl, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ru-RU,ru;q=0.9",
        Referer: "https://otzovik.com/"
      }
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    const html = await response.text();
    if (/captcha|вы не робот|подозрительный трафик/i.test(html.slice(0, 4e3))) {
      return {
        insights: [],
        status: {
          marketplace: "otzovik",
          label: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A (otzovik.com)",
          state: "antibot_blocked",
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: latencyMs,
          http_status: response.status,
          message: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A \u0432\u0440\u0435\u043C\u0435\u043D\u043D\u043E \u0437\u0430\u043F\u0440\u043E\u0441\u0438\u043B \u043A\u0430\u043F\u0447\u0443. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u043F\u044B\u0442\u043A\u0443 \u043F\u043E\u0437\u0436\u0435.",
          checked_at: checkedAt,
          endpoint_hint: "otzovik.com/?search_text=",
          proxy_used: false,
          started: true,
          response_received: true,
          blocked_by_antibot: true,
          timed_out: false,
          runtime_available: true,
          error_reason: "\u041A\u0430\u043F\u0447\u0430 \u043D\u0430 otzovik.com."
        }
      };
    }
    if (!response.ok) {
      return {
        insights: [],
        status: {
          marketplace: "otzovik",
          label: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A (otzovik.com)",
          state: response.status === 403 || response.status === 429 ? "antibot_blocked" : "http_error",
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: latencyMs,
          http_status: response.status,
          message: `\u041E\u0442\u0437\u043E\u0432\u0438\u043A \u0432\u0435\u0440\u043D\u0443\u043B HTTP ${response.status}.`,
          checked_at: checkedAt,
          endpoint_hint: "otzovik.com/?search_text=",
          proxy_used: false,
          started: true,
          response_received: true,
          blocked_by_antibot: response.status === 403 || response.status === 429,
          timed_out: false,
          runtime_available: true,
          error_reason: `HTTP ${response.status} \u043E\u0442 otzovik.com.`
        }
      };
    }
    const blocks = html.split(/data-pid="/i).slice(1);
    const seenUrls = /* @__PURE__ */ new Set();
    const insights = [];
    for (const block of blocks) {
      if (insights.length >= safeLimit) break;
      const ratingMatch = block.match(/data-rating=['"](\d+)['"]/i);
      const reviewsMatch = block.match(/data-reviews=['"](\d+)['"]/i);
      const linkMatch = block.match(/href="(\/reviews\/[^"#?]+\/)"[^>]*class=['"]product-name['"][^>]*>([\s\S]*?)<\/a>/i) ?? block.match(/class=['"]product-name['"][^>]*href="(\/reviews\/[^"#?]+\/)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!linkMatch) continue;
      const relUrl = linkMatch[1];
      const fullUrl = `https://otzovik.com${relUrl}`;
      if (seenUrls.has(fullUrl)) continue;
      seenUrls.add(fullUrl);
      const title = stripTags(linkMatch[2]);
      if (!title) continue;
      const descMatch = block.match(/<div class="desc">([\s\S]*?)<\/div>/i);
      const desc = descMatch ? stripTags(descMatch[1]) : "";
      const rawRatingNum = ratingMatch ? Number(ratingMatch[1]) : 0;
      const rating = rawRatingNum > 1e3 ? rawRatingNum / 1e4 : rawRatingNum > 5 ? rawRatingNum / 10 : rawRatingNum;
      const reviewsCount = reviewsMatch ? Number(reviewsMatch[1]) : 0;
      const redFlags = [];
      const positiveSignals = [];
      let score = 68;
      if (reviewsCount >= 20) {
        score += 18;
        positiveSignals.push(`\u0411\u043E\u043B\u044C\u0448\u0430\u044F \u0432\u044B\u0431\u043E\u0440\u043A\u0430: ${reviewsCount} \u043D\u0435\u0437\u0430\u0432\u0438\u0441\u0438\u043C\u044B\u0445 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u043D\u0430 \u041E\u0442\u0437\u043E\u0432\u0438\u043A\u0435`);
      } else if (reviewsCount >= 5) {
        score += 10;
        positiveSignals.push(`\u0415\u0441\u0442\u044C ${reviewsCount} \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u043D\u0430 \u0432\u043D\u0435\u0448\u043D\u0435\u0439 \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0435`);
      } else if (reviewsCount > 0 && reviewsCount <= 2) {
        score -= 18;
        redFlags.push(`\u041C\u0430\u043B\u0430\u044F \u0432\u044B\u0431\u043E\u0440\u043A\u0430 (${reviewsCount} \u043E\u0442\u0437.) \u2014 \u043D\u0435\u0434\u043E\u0441\u0442\u0430\u0442\u043E\u0447\u043D\u043E \u0434\u043B\u044F \u0443\u0441\u0442\u043E\u0439\u0447\u0438\u0432\u043E\u0433\u043E \u0432\u044B\u0432\u043E\u0434\u0430`);
      }
      if (rating >= 4.95 && reviewsCount < 10) {
        score -= 15;
        redFlags.push("\u041F\u043E\u0434\u043E\u0437\u0440\u0438\u0442\u0435\u043B\u044C\u043D\u043E \u0438\u0434\u0435\u0430\u043B\u044C\u043D\u044B\u0439 \u0440\u0435\u0439\u0442\u0438\u043D\u0433 \u043F\u0440\u0438 \u043C\u0430\u043B\u043E\u043C \u0447\u0438\u0441\u043B\u0435 \u043E\u0442\u0437\u044B\u0432\u043E\u0432");
      } else if (rating > 0 && rating <= 4.75 && reviewsCount >= 5) {
        score += 6;
        positiveSignals.push("\u0415\u0441\u0442\u0435\u0441\u0442\u0432\u0435\u043D\u043D\u044B\u0439 \u0440\u0430\u0437\u0431\u0440\u043E\u0441 \u043E\u0446\u0435\u043D\u043E\u043A (\u043D\u0435 \u0442\u043E\u043B\u044C\u043A\u043E 5\u2605)");
      }
      if (desc.length >= 60) {
        score += 4;
        positiveSignals.push("\u0421\u043E\u0434\u0435\u0440\u0436\u0438\u0442 \u0441\u0432\u043E\u0434\u043D\u043E\u0435 \u043E\u043F\u0438\u0441\u0430\u043D\u0438\u0435 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u043E\u0433\u043E \u043E\u043F\u044B\u0442\u0430");
      }
      score = Math.max(20, Math.min(96, Math.round(score)));
      const level = score >= 74 ? "high" : score >= 48 ? "medium" : "low";
      const ratingText = rating > 0 ? `${rating.toFixed(1)} / 5 (${reviewsCount} \u043E\u0442\u0437.)` : reviewsCount > 0 ? `${reviewsCount} \u043E\u0442\u0437.` : "\u0411\u0435\u0437 \u043E\u0446\u0435\u043D\u043A\u0438";
      insights.push({
        source_name: `\u041E\u0442\u0437\u043E\u0432\u0438\u043A \xB7 ${title}`,
        domain: "otzovik.com",
        url: fullUrl,
        rating_text: ratingText,
        summary: desc || `\u0421\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u0435\u0439 \u043E \xAB${title}\xBB \u043D\u0430 otzovik.com.`,
        authenticity_level: level,
        authenticity_score: score,
        red_flags: redFlags,
        positive_signals: positiveSignals
      });
    }
    return {
      insights,
      status: {
        marketplace: "otzovik",
        label: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A (otzovik.com)",
        state: insights.length > 0 ? "ok" : "http_error",
        offers_count: 0,
        live_offers_count: insights.length,
        latency_ms: latencyMs,
        http_status: response.status,
        message: insights.length > 0 ? `\u0417\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u043E ${insights.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u0441\u0442\u0440\u0430\u043D\u0438\u0446 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u0441 otzovik.com (\u0431\u0435\u0437 \u043A\u0432\u043E\u0442\u044B \u0418\u0418).` : "\u0421\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u041E\u0442\u0437\u043E\u0432\u0438\u043A\u0430 \u043E\u0442\u043A\u0440\u044B\u043B\u0430\u0441\u044C, \u043D\u043E \u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0439 \u043F\u043E \u0437\u0430\u043F\u0440\u043E\u0441\u0443 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E.",
        checked_at: checkedAt,
        endpoint_hint: "otzovik.com/?search_text=",
        proxy_used: false,
        started: true,
        response_received: true,
        blocked_by_antibot: false,
        timed_out: false,
        runtime_available: true,
        error_reason: insights.length > 0 ? void 0 : "\u0421\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u044F \u043F\u043E \u0437\u0430\u043F\u0440\u043E\u0441\u0443 \u043D\u0430 otzovik.com \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u044B."
      }
    };
  } catch (err) {
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    const isTimeout = err instanceof Error && err.name === "AbortError";
    const errMsg = isTimeout ? `\u0422\u0430\u0439\u043C\u0430\u0443\u0442 \u041E\u0442\u0437\u043E\u0432\u0438\u043A\u0430 (${timeoutMs} \u043C\u0441).` : `\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F \u043A \u041E\u0442\u0437\u043E\u0432\u0438\u043A\u0443: ${err instanceof Error ? err.message : "fetch failed"}.`;
    return {
      insights: [],
      status: {
        marketplace: "otzovik",
        label: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A (otzovik.com)",
        state: isTimeout ? "timeout" : "error",
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: latencyMs,
        http_status: null,
        message: errMsg,
        checked_at: checkedAt,
        endpoint_hint: "otzovik.com/?search_text=",
        proxy_used: false,
        started: true,
        response_received: false,
        blocked_by_antibot: false,
        timed_out: isTimeout,
        runtime_available: true,
        error_reason: errMsg
      }
    };
  }
}

// server/searchEngine.ts
import { GoogleGenAI } from "@google/genai";
var cachedAi = null;
var geminiCooldownUntil = 0;
function getGeminiCooldownSecondsLeft() {
  const leftMs = geminiCooldownUntil - Date.now();
  return leftMs > 0 ? Math.ceil(leftMs / 1e3) : 0;
}
function buildDeterministicVerdict(params) {
  const priced = params.offers.filter((o) => o.price > 0).sort((a, b) => a.price - b.price);
  const rated = params.offers.filter((o) => o.rating > 0).sort((a, b) => b.rating - a.rating);
  const cheapest = priced[0];
  const bestRated = rated[0];
  const lowTrustReviews = params.reviewInsights.filter((r) => r.authenticity_level === "low").length;
  const takeaways = [];
  if (cheapest) {
    takeaways.push(
      `\u041C\u0438\u043D\u0438\u043C\u0443\u043C \u0446\u0435\u043D\u044B: ${cheapest.price.toLocaleString("ru-RU")} \u20BD (${cheapest.platform_name ?? cheapest.marketplace})`
    );
  }
  if (priced.length >= 2) {
    const maxP = priced[priced.length - 1].price;
    const diff = maxP - cheapest.price;
    if (diff > 0) {
      takeaways.push(`\u0420\u0430\u0437\u0431\u0440\u043E\u0441 \u0446\u0435\u043D \u0432 \u0432\u044B\u0434\u0430\u0447\u0435: ${diff.toLocaleString("ru-RU")} \u20BD`);
    }
  }
  const distinctStores = new Set(params.offers.map((o) => o.platform_name ?? o.marketplace));
  if (distinctStores.size > 1) {
    takeaways.unshift(`\u041E\u0445\u0432\u0430\u0447\u0435\u043D\u043E \u043F\u043B\u043E\u0449\u0430\u0434\u043E\u043A: ${distinctStores.size} (${Array.from(distinctStores).slice(0, 5).join(", ")})`);
  }
  if (params.reviewInsights.length > 0) {
    takeaways.push(`\u041D\u0430\u0439\u0434\u0435\u043D\u043E ${params.reviewInsights.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u0441\u0442\u0440\u0430\u043D\u0438\u0446 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u043D\u0430 \u041E\u0442\u0437\u043E\u0432\u0438\u043A\u0435`);
  }
  return {
    headline: cheapest ? `\u041D\u0430\u0439\u0434\u0435\u043D\u043E ${params.offers.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439 (${distinctStores.size} \u043F\u043B\u043E\u0449.) \u043F\u043E \xAB${params.query}\xBB: \u043C\u0438\u043D\u0438\u043C\u0443\u043C \u043E\u0442 ${cheapest.price.toLocaleString("ru-RU")} \u20BD.` : params.reviewInsights.length > 0 ? `\u041D\u0430\u0439\u0434\u0435\u043D\u043E ${params.reviewInsights.length} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u0441\u0442\u0440\u0430\u043D\u0438\u0446 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u043F\u043E \xAB${params.query}\xBB \u043D\u0430 \u041E\u0442\u0437\u043E\u0432\u0438\u043A\u0435.` : `\u041F\u043E \u0437\u0430\u043F\u0440\u043E\u0441\u0443 \xAB${params.query}\xBB \u043F\u0440\u044F\u043C\u044B\u0435 \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A\u0438 \u043D\u0435 \u0432\u0435\u0440\u043D\u0443\u043B\u0438 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439.`,
    best_overall: cheapest ? `\u041B\u0443\u0447\u0448\u0435\u0435 \u043F\u0440\u044F\u043C\u043E\u0435 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0435 \u043F\u043E \u0446\u0435\u043D\u0435: ${cheapest.title} \u2014 ${cheapest.price.toLocaleString("ru-RU")} \u20BD (${cheapest.platform_name ?? cheapest.marketplace}).` : "\u041F\u0435\u0440\u0435\u0439\u0434\u0438\u0442\u0435 \u043F\u043E \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u043C \u0441\u0441\u044B\u043B\u043A\u0430\u043C \u043D\u0430 \u041E\u0442\u0437\u043E\u0432\u0438\u043A \u043D\u0438\u0436\u0435, \u0447\u0442\u043E\u0431\u044B \u0438\u0437\u0443\u0447\u0438\u0442\u044C \u043E\u043F\u044B\u0442 \u043F\u043E\u043A\u0443\u043F\u0430\u0442\u0435\u043B\u0435\u0439 \u043F\u0435\u0440\u0435\u0434 \u043F\u043E\u043A\u0443\u043F\u043A\u043E\u0439.",
    cheapest_note: cheapest ? `\u0421\u0430\u043C\u0430\u044F \u043D\u0438\u0437\u043A\u0430\u044F \u0446\u0435\u043D\u0430: ${cheapest.price.toLocaleString("ru-RU")} \u20BD${params.note ? ` \xB7 ${params.note}` : ""}` : "\u0426\u0435\u043D\u044B \u043E\u0442 \u043F\u0440\u044F\u043C\u044B\u0445 \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u043E\u0432 \u0432\u0440\u0435\u043C\u0435\u043D\u043D\u043E \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0435\u043D\u044B \u0430\u043D\u0442\u0438\u0431\u043E\u0442\u043E\u043C.",
    quality_note: bestRated ? `\u0421\u0430\u043C\u044B\u0439 \u0432\u044B\u0441\u043E\u043A\u0438\u0439 \u0440\u0435\u0439\u0442\u0438\u043D\u0433: ${bestRated.rating.toFixed(1)} (${bestRated.reviews_count} \u043E\u0442\u0437.) \u2014 ${bestRated.title.slice(0, 60)}.` : params.reviewInsights.length > 0 ? `\u0412\u043D\u0435\u0448\u043D\u044F\u044F \u0440\u0435\u043F\u0443\u0442\u0430\u0446\u0438\u044F \u0441\u043E\u0431\u0440\u0430\u043D\u0430 \u0441 otzovik.com (${params.reviewInsights[0].rating_text}).` : "\u041E\u0446\u0435\u043D\u043A\u0438 \u043F\u043E\u044F\u0432\u044F\u0442\u0441\u044F \u043F\u043E\u0441\u043B\u0435 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A \u0438\u043B\u0438 \u043F\u043E\u0432\u0442\u043E\u0440\u043D\u043E\u0439 \u043F\u043E\u043F\u044B\u0442\u043A\u0438.",
    fake_reviews_alert: lowTrustReviews > 0 ? `\u041E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D\u043E ${lowTrustReviews} \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u0441 \u043C\u0430\u043B\u043E\u0439 \u0432\u044B\u0431\u043E\u0440\u043A\u043E\u0439 \u0438\u043B\u0438 \u043F\u043E\u0432\u044B\u0448\u0435\u043D\u043D\u044B\u043C \u0440\u0438\u0441\u043A\u043E\u043C \u0441\u0443\u0431\u044A\u0435\u043A\u0442\u0438\u0432\u043D\u043E\u0441\u0442\u0438.` : params.reviewInsights.length > 0 ? "\u0412\u043D\u0435\u0448\u043D\u0438\u0435 \u043E\u0442\u0437\u044B\u0432\u044B \u0441 \u041E\u0442\u0437\u043E\u0432\u0438\u043A\u0430 \u043D\u0435 \u043F\u043E\u043A\u0430\u0437\u044B\u0432\u0430\u044E\u0442 \u044F\u0432\u043D\u044B\u0445 \u043F\u0440\u0438\u0437\u043D\u0430\u043A\u043E\u0432 \u043C\u0430\u0441\u0441\u043E\u0432\u043E\u0439 \u043D\u0430\u043A\u0440\u0443\u0442\u043A\u0438; \u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0442\u0435\u043A\u0441\u0442 \u043A\u043E\u043D\u043A\u0440\u0435\u0442\u043D\u043E\u0433\u043E \u043E\u0442\u0437\u044B\u0432\u0430 \u043D\u0438\u0436\u0435." : "\u0414\u043B\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u043A\u043E\u043D\u043A\u0440\u0435\u0442\u043D\u043E\u0433\u043E \u0442\u0435\u043A\u0441\u0442\u0430 \u043E\u0442\u0437\u044B\u0432\u0430 \u0432\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u0435\u0433\u043E \u0432 \u0430\u043D\u0430\u043B\u0438\u0437\u0430\u0442\u043E\u0440 \u043D\u0430\u043A\u0440\u0443\u0442\u043A\u0438 \u043D\u0438\u0436\u0435.",
    key_takeaways: takeaways.slice(0, 4)
  };
}
function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("\u041D\u0435 \u0437\u0430\u0434\u0430\u043D \u043A\u043B\u044E\u0447 GEMINI_API_KEY \u0432 \u043F\u0435\u0440\u0435\u043C\u0435\u043D\u043D\u044B\u0445 \u043E\u043A\u0440\u0443\u0436\u0435\u043D\u0438\u044F \u0441\u0435\u0440\u0432\u0435\u0440\u0430.");
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
  }
  return cachedAi;
}
function mapDomainToMarketplaceId(domain, fallbackName) {
  const d = domain.toLowerCase();
  if (d.includes("wildberries")) return "wildberries";
  if (d.includes("ozon")) return "ozon";
  if (d.includes("yandex") && d.includes("market")) return "yandex_market";
  if (d.includes("dns-shop")) return "dns";
  if (d.includes("mvideo")) return "mvideo";
  if (d.includes("citilink")) return "citilink";
  if (d.includes("avito")) return "avito";
  return fallbackName.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, "_").replace(/^_|_$/g, "").slice(0, 32) || "custom";
}
function safeHttpUrl(raw) {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
    return null;
  } catch {
    return null;
  }
}
function extractJsonObject(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}
function extractCitations(interaction) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  const steps = interaction?.steps ?? [];
  for (const step of steps) {
    if (step.type !== "model_output") continue;
    const content = step.content ?? [];
    for (const block of content) {
      if (block.type !== "text") continue;
      const annotations = block.annotations ?? [];
      for (const ann of annotations) {
        if (ann.type === "url_citation" && typeof ann.url === "string") {
          const valid = safeHttpUrl(ann.url);
          if (valid && !seen.has(valid)) {
            seen.add(valid);
            out.push({
              url: valid,
              title: typeof ann.title === "string" ? ann.title : void 0
            });
          }
        }
      }
    }
  }
  return out;
}
async function runGroundedMetaSearch(params) {
  const started = Date.now();
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (!process.env.GEMINI_API_KEY) {
    return {
      offers: [],
      verdict: null,
      reviewInsights: [],
      groundedSources: [],
      coverageByMarketplace: {},
      status: {
        marketplace: "gemini_search",
        label: "\u0416\u0438\u0432\u043E\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A (Google Search)",
        state: "not_configured",
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: 0,
        http_status: null,
        message: "GEMINI_API_KEY \u043D\u0435 \u0437\u0430\u0434\u0430\u043D \u2014 \u043C\u0443\u043B\u044C\u0442\u0438\u043F\u043B\u043E\u0449\u0430\u0434\u043E\u0447\u043D\u044B\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A \u043E\u0442\u043A\u043B\u044E\u0447\u0451\u043D.",
        checked_at: checkedAt,
        endpoint_hint: "google_search grounding (server-side)",
        proxy_used: false,
        started: false,
        response_received: false,
        blocked_by_antibot: false,
        timed_out: false,
        runtime_available: false,
        error_reason: "\u041D\u0435 \u0437\u0430\u0434\u0430\u043D GEMINI_API_KEY \u0432 \u043E\u043A\u0440\u0443\u0436\u0435\u043D\u0438\u0438 \u0441\u0435\u0440\u0432\u0435\u0440\u0430."
      }
    };
  }
  const ai = getAiClient();
  const marketSources = params.sources.filter((s) => s.source_type !== "reviews");
  const reviewSources = params.sources.filter((s) => s.source_type === "reviews");
  const sourceListText = marketSources.map((s) => `- ${s.name} (${s.domain})`).join("\n");
  const reviewListText = reviewSources.map((s) => `- ${s.name} (${s.domain})`).join("\n");
  const maxOffers = Math.min(16, Math.max(8, params.limit));
  const systemInstruction = `\u0422\u044B \u2014 \u0430\u043D\u0430\u043B\u0438\u0442\u0438\u0447\u0435\u0441\u043A\u0438\u0439 \u0434\u0432\u0438\u0436\u043E\u043A \u043C\u0443\u043B\u044C\u0442\u0438\u043F\u043B\u043E\u0449\u0430\u0434\u043E\u0447\u043D\u043E\u0433\u043E \u0430\u0433\u0440\u0435\u0433\u0430\u0442\u043E\u0440\u0430 Verdikt, \u043A\u043E\u0442\u043E\u0440\u044B\u0439 \u0438\u0449\u0435\u0442 \u0422\u041E\u041B\u042C\u041A\u041E \u0420\u0415\u0410\u041B\u042C\u041D\u042B\u0415 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u044F, \u0446\u0435\u043D\u044B, \u0440\u0435\u0439\u0442\u0438\u043D\u0433\u0438 \u0438 \u043E\u0442\u0437\u044B\u0432\u044B \u0447\u0435\u0440\u0435\u0437 Google Search.
\u0421\u0422\u0420\u041E\u0413\u0418\u0415 \u041F\u0420\u0410\u0412\u0418\u041B\u0410:
1. \u041D\u0438\u043A\u043E\u0433\u0434\u0430 \u043D\u0435 \u0432\u044B\u0434\u0443\u043C\u044B\u0432\u0430\u0439 \u043D\u0435\u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0443\u044E\u0449\u0438\u0435 \u0446\u0435\u043D\u044B, \u0430\u0440\u0442\u0438\u043A\u0443\u043B\u044B, \u0441\u0441\u044B\u043B\u043A\u0438 \u0438\u043B\u0438 \u043E\u0446\u0435\u043D\u043A\u0438. \u0415\u0441\u043B\u0438 \u0442\u043E\u0447\u043D\u0430\u044F \u0446\u0435\u043D\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430, \u0441\u0442\u0430\u0432\u044C price: 0 \u0438 \u0447\u0435\u0441\u0442\u043D\u043E \u0443\u043A\u0430\u0437\u044B\u0432\u0430\u0439 \u044D\u0442\u043E \u0432 price_display.
2. \u041F\u043E\u043B\u0435 url \u041E\u0411\u042F\u0417\u0410\u0422\u0415\u041B\u042C\u041D\u041E \u0434\u043E\u043B\u0436\u043D\u043E \u0431\u044B\u0442\u044C \u0440\u0435\u0430\u043B\u044C\u043D\u043E\u0439 \u043F\u0440\u044F\u043C\u043E\u0439 \u0441\u0441\u044B\u043B\u043A\u043E\u0439 \u043D\u0430 \u043D\u0430\u0439\u0434\u0435\u043D\u043D\u0443\u044E \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443 \u043A\u043E\u043D\u043A\u0440\u0435\u0442\u043D\u043E\u0433\u043E \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u0430 (\u041D\u0415 \u043F\u043E\u0434\u043C\u0435\u043D\u044F\u0439 \u0441\u0441\u044B\u043B\u043A\u0438 \u0434\u0440\u0443\u0433\u0438\u043C\u0438 \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0430\u043C\u0438 \u0438 \u041D\u0415 \u0432\u044B\u0434\u0443\u043C\u044B\u0432\u0430\u0439 URL). \u0415\u0441\u043B\u0438 \u0440\u0435\u0430\u043B\u044C\u043D\u043E\u0439 \u0441\u0441\u044B\u043B\u043A\u0438 \u043D\u0435\u0442 \u2014 \u041D\u0415 \u0432\u043A\u043B\u044E\u0447\u0430\u0439 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0435.
3. \u041E\u0411\u042F\u0417\u0410\u0422\u0415\u041B\u042C\u041D\u0410\u042F \u041C\u0423\u041B\u042C\u0422\u0418\u041F\u041B\u041E\u0429\u0410\u0414\u041E\u0427\u041D\u041E\u0421\u0422\u042C:
   - \u041D\u0435 \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0438\u0432\u0430\u0439\u0441\u044F \u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442\u043E\u043C!
   - \u041F\u0440\u043E\u0432\u0435\u0440\u044F\u0439 \u0447\u0435\u0440\u0435\u0437 \u043F\u043E\u0438\u0441\u043A \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u043D\u0430 \u0412\u0421\u0415\u0425 \u0432\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u044B\u0445 \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0430\u0445 \u0438\u0437 \u0441\u043F\u0438\u0441\u043A\u0430 \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430 (\u043E\u0441\u043E\u0431\u0435\u043D\u043D\u043E Wildberries, Ozon, \u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442, DNS, \u041C.\u0412\u0438\u0434\u0435\u043E, \u0421\u0438\u0442\u0438\u043B\u0438\u043D\u043A), \u0430 \u0422\u0410\u041A\u0416\u0415 \u0434\u043E\u0431\u0430\u0432\u043B\u044F\u0439 \u0434\u0440\u0443\u0433\u0438\u0435 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u0438\u043D\u0442\u0435\u0440\u043D\u0435\u0442-\u043C\u0430\u0433\u0430\u0437\u0438\u043D\u044B, \u043D\u0430\u0439\u0434\u0435\u043D\u043D\u044B\u0435 \u0432 Google Search (\u043D\u0430\u043F\u0440\u0438\u043C\u0435\u0440, restore:, BigGeek, \u0425\u043E\u043B\u043E\u0434\u0438\u043B\u044C\u043D\u0438\u043A.\u0440\u0443, \u041E\u043D\u043B\u0430\u0439\u043D \u0422\u0440\u0435\u0439\u0434, \u0422\u0435\u0445\u043D\u043E\u043F\u0430\u0440\u043A \u0438 \u0434\u0440.).
   - \u0421\u0442\u0430\u0440\u0430\u0439\u0441\u044F \u0432\u0435\u0440\u043D\u0443\u0442\u044C \u043D\u0435 \u0431\u043E\u043B\u0435\u0435 2 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u043E\u0442 \u043E\u0434\u043D\u043E\u0439 \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0438, \u043F\u043E\u043A\u0430 \u043D\u0435 \u043E\u0445\u0432\u0430\u0447\u0435\u043D\u044B \u043E\u0441\u0442\u0430\u043B\u044C\u043D\u044B\u0435 \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B\u0435 \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u044B.
   - \u0426\u0435\u043B\u044C \u2014 \u043C\u0438\u043D\u0438\u043C\u0443\u043C 4\u20136 \u0420\u0410\u0417\u041D\u042B\u0425 \u043F\u043B\u043E\u0449\u0430\u0434\u043E\u043A \u0432 \u043E\u0434\u043D\u043E\u043C \u043E\u0442\u0432\u0435\u0442\u0435 (\u0435\u0441\u043B\u0438 \u043E\u043D\u0438 \u0440\u0435\u0430\u043B\u044C\u043D\u043E \u043D\u0430\u0439\u0434\u0435\u043D\u044B \u0432 \u043F\u043E\u0438\u0441\u043A\u0435).
4. \u041E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u043E \u0438\u0449\u0438 \u043D\u0435\u0437\u0430\u0432\u0438\u0441\u0438\u043C\u044B\u0435 \u043E\u0442\u0437\u044B\u0432\u044B \u043D\u0430 \u0441\u0430\u0439\u0442\u0430\u0445-\u043E\u0442\u0437\u043E\u0432\u0438\u043A\u0430\u0445 (otzovik.com, irecommend.ru, \u042F\u043D\u0434\u0435\u043A\u0441 \u041A\u0430\u0440\u0442\u044B, 2GIS \u0438 \u0443\u043A\u0430\u0437\u0430\u043D\u043D\u044B\u0445 \u043D\u0438\u0436\u0435).
5. \u041E\u0446\u0435\u043D\u0438\u0432\u0430\u0439 \u043F\u0440\u0438\u0437\u043D\u0430\u043A\u0438 \u043D\u0430\u043A\u0440\u0443\u0442\u043A\u0438/\u0444\u0435\u0439\u043A\u043E\u0432\u044B\u0445 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 (\u043F\u043E\u0434\u043E\u0437\u0440\u0438\u0442\u0435\u043B\u044C\u043D\u0430\u044F \u043E\u0434\u043D\u043E\u0440\u043E\u0434\u043D\u043E\u0441\u0442\u044C 5\u2605, \u0440\u0430\u0441\u0445\u043E\u0436\u0434\u0435\u043D\u0438\u0435 \u0441 \u043D\u0435\u0437\u0430\u0432\u0438\u0441\u0438\u043C\u044B\u043C \u043E\u0442\u0437\u043E\u0432\u0438\u043A\u043E\u043C, \u0448\u0430\u0431\u043B\u043E\u043D\u043D\u044B\u0435 \u0444\u0440\u0430\u0437\u044B \u0431\u0435\u0437 \u0434\u0435\u0442\u0430\u043B\u0435\u0439 \u044D\u043A\u0441\u043F\u043B\u0443\u0430\u0442\u0430\u0446\u0438\u0438).
6. \u0412\u0435\u0440\u043D\u0438 \u0421\u0422\u0420\u041E\u0413\u041E \u043E\u0434\u0438\u043D JSON-\u043E\u0431\u044A\u0435\u043A\u0442 (\u0431\u0435\u0437 \u043B\u0438\u0448\u043D\u0435\u0433\u043E \u0442\u0435\u043A\u0441\u0442\u0430 \u0432\u043D\u0435 JSON).`;
  const prompt = `\u041A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u044F: ${params.category.name} (${params.category.description})
\u0417\u0430\u043F\u0440\u043E\u0441 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044F: "${params.query}"
\u0420\u0435\u0433\u0438\u043E\u043D / \u0433\u043E\u0440\u043E\u0434: ${params.city}

\u0410\u043A\u0442\u0438\u0432\u043D\u044B\u0435 \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0438 \u0438\u0437 \u0440\u0435\u0435\u0441\u0442\u0440\u0430 \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430 (\u043E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u043E \u043F\u043E\u0441\u0442\u0430\u0440\u0430\u0439\u0441\u044F \u043D\u0430\u0439\u0442\u0438 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u043D\u0430 \u041A\u0410\u0416\u0414\u041E\u0419 \u0438\u0437 \u043D\u0438\u0445, \u043F\u043B\u044E\u0441 \u0434\u043E\u0431\u0430\u0432\u043B\u044F\u0439 \u0434\u0440\u0443\u0433\u0438\u0435 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u044B \u0438\u0437 Google Search):
${sourceListText || "- \u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442, Wildberries, Ozon, DNS, \u041C.\u0412\u0438\u0434\u0435\u043E, \u0421\u0438\u0442\u0438\u043B\u0438\u043D\u043A \u0438 \u0434\u0440\u0443\u0433\u0438\u0435 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u044B \u0420\u0424"}

\u0421\u0430\u0439\u0442\u044B \u0434\u043B\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u0438 \u0440\u0435\u043F\u0443\u0442\u0430\u0446\u0438\u0438:
${reviewListText || "- otzovik.com, irecommend.ru, yandex.ru/maps, 2gis.ru"}

\u0421\u043E\u0431\u0435\u0440\u0438 \u0434\u043E ${maxOffers} \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u0430\u043A\u0442\u0443\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u0441 \u041C\u0410\u041A\u0421\u0418\u041C\u0410\u041B\u042C\u041D\u041E \u0420\u0410\u0417\u041D\u042B\u0425 \u043F\u043B\u043E\u0449\u0430\u0434\u043E\u043A (\u0438\u0437\u0431\u0435\u0433\u0430\u0439 \u0434\u0443\u0431\u043B\u0435\u0439 \u043E\u0434\u043D\u043E\u0433\u043E \u0438 \u0442\u043E\u0433\u043E \u0436\u0435 \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u0430; \u043C\u0430\u043A\u0441\u0438\u043C\u0443\u043C 2 \u043A\u0430\u0440\u0442\u043E\u0447\u043A\u0438 \u0441 \u043E\u0434\u043D\u043E\u0439 \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0438), \u0441\u0440\u0430\u0432\u043D\u0438 \u0438\u0445 \u0446\u0435\u043D\u044B, \u0441\u0440\u043E\u043A\u0438, \u0440\u0435\u0439\u0442\u0438\u043D\u0433\u0438 \u0438 \u043E\u0442\u0437\u044B\u0432\u044B, \u043D\u0430\u0439\u0434\u0438 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u0438 \u0441\u0444\u043E\u0440\u043C\u0438\u0440\u0443\u0439 \u0438\u0442\u043E\u0433\u043E\u0432\u044B\u0439 \u0432\u0435\u0440\u0434\u0438\u043A\u0442 \xAB\u0433\u0434\u0435 \u043B\u0443\u0447\u0448\u0435 \u0438 \u0434\u0435\u0448\u0435\u0432\u043B\u0435\xBB.

\u0424\u043E\u0440\u043C\u0430\u0442 JSON:
{
  "offers": [
    {
      "platform_name": "\u0422\u043E\u0447\u043D\u043E\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u0430 \u0438\u0437 \u0441\u0441\u044B\u043B\u043A\u0438 (Wildberries, Ozon, \u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442, DNS, \u041C.\u0412\u0438\u0434\u0435\u043E, \u0421\u0438\u0442\u0438\u043B\u0438\u043D\u043A \u0438 \u0442.\u0434.)",
      "domain": "\u0442\u043E\u0447\u043D\u044B\u0439 \u0434\u043E\u043C\u0435\u043D \u0438\u0437 url (\u043D\u0430\u043F\u0440\u0438\u043C\u0435\u0440 wildberries.ru, ozon.ru, dns-shop.ru, mvideo.ru, citilink.ru)",
      "sku": "\u0430\u0440\u0442\u0438\u043A\u0443\u043B \u0438\u043B\u0438 slug \u0435\u0441\u043B\u0438 \u043D\u0430\u0439\u0434\u0435\u043D, \u0438\u043D\u0430\u0447\u0435 \u043F\u0443\u0441\u0442\u043E",
      "title": "\u0422\u043E\u0447\u043D\u043E\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0442\u043E\u0432\u0430\u0440\u0430 / \u0443\u0441\u043B\u0443\u0433\u0438 / \u043E\u0431\u044A\u0435\u043A\u0442\u0430",
      "brand": "\u0411\u0440\u0435\u043D\u0434 \u0438\u043B\u0438 \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C",
      "price": 12990,
      "old_price": null,
      "price_display": "12 990 \u20BD",
      "rating": 4.7,
      "reviews_count": 340,
      "delivery_hours": 48,
      "delivery_text": "2 \u0434\u043D\u044F / \u043F\u043E \u0434\u043E\u0433\u043E\u0432\u043E\u0440\u0451\u043D\u043D\u043E\u0441\u0442\u0438",
      "url": "https://\u0440\u0435\u0430\u043B\u044C\u043D\u0430\u044F-\u0441\u0441\u044B\u043B\u043A\u0430-\u043D\u0430-\u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0435",
      "reviews_url": "https://\u0440\u0435\u0430\u043B\u044C\u043D\u0430\u044F-\u0441\u0441\u044B\u043B\u043A\u0430-\u043D\u0430-\u043E\u0442\u0437\u044B\u0432\u044B-\u0435\u0441\u043B\u0438-\u043D\u0430\u0439\u0434\u0435\u043D\u0430",
      "seller": "\u041F\u0440\u043E\u0434\u0430\u0432\u0435\u0446 / \u043A\u043E\u043C\u043F\u0430\u043D\u0438\u044F",
      "pros": ["\u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0439 \u043F\u043B\u044E\u0441 1", "\u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0439 \u043F\u043B\u044E\u0441 2"],
      "cons": ["\u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0439 \u043C\u0438\u043D\u0443\u0441 1"],
      "trust_score": 78,
      "trust_verdict": "high",
      "trust_reason": "\u041A\u0440\u0430\u0442\u043A\u043E\u0435 \u043E\u0431\u043E\u0441\u043D\u043E\u0432\u0430\u043D\u0438\u0435 \u0434\u043E\u0441\u0442\u043E\u0432\u0435\u0440\u043D\u043E\u0441\u0442\u0438 \u043E\u0442\u0437\u044B\u0432\u043E\u0432"
    }
  ],
  "review_insights": [
    {
      "source_name": "\u041E\u0442\u0437\u043E\u0432\u0438\u043A / Irecommend / \u042F\u043D\u0434\u0435\u043A\u0441 \u041A\u0430\u0440\u0442\u044B / 2\u0413\u0418\u0421",
      "domain": "otzovik.com",
      "url": "https://\u0440\u0435\u0430\u043B\u044C\u043D\u0430\u044F-\u0441\u0441\u044B\u043B\u043A\u0430-\u043D\u0430-\u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443-\u043E\u0442\u0437\u044B\u0432\u043E\u0432",
      "rating_text": "4.2 / 5 (45 \u043E\u0442\u0437\u044B\u0432\u043E\u0432)",
      "summary": "\u0427\u0442\u043E \u0440\u0435\u0430\u043B\u044C\u043D\u043E \u0445\u0432\u0430\u043B\u044F\u0442 \u0438 \u043D\u0430 \u0447\u0442\u043E \u0436\u0430\u043B\u0443\u044E\u0442\u0441\u044F \u043F\u043E\u043A\u0443\u043F\u0430\u0442\u0435\u043B\u0438",
      "authenticity_level": "high",
      "authenticity_score": 82,
      "red_flags": ["\u043F\u0440\u0438\u0437\u043D\u0430\u043A \u0440\u0438\u0441\u043A\u0430 \u0435\u0441\u043B\u0438 \u0435\u0441\u0442\u044C"],
      "positive_signals": ["\u043A\u043E\u043D\u043A\u0440\u0435\u0442\u043D\u044B\u0439 \u043F\u0440\u0438\u0437\u043D\u0430\u043A \u0447\u0435\u0441\u0442\u043D\u044B\u0445 \u043E\u0442\u0437\u044B\u0432\u043E\u0432"]
    }
  ],
  "verdict": {
    "headline": "\u041A\u043E\u0440\u043E\u0442\u043A\u0438\u0439 \u0432\u044B\u0432\u043E\u0434 \u0432 1 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0435: \u0433\u0434\u0435 \u0440\u0435\u0430\u043B\u044C\u043D\u043E \u043B\u0443\u0447\u0448\u0435 \u0438 \u0434\u0435\u0448\u0435\u0432\u043B\u0435",
    "best_overall": "\u041A\u043E\u043D\u043A\u0440\u0435\u0442\u043D\u0430\u044F \u0440\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0430\u0446\u0438\u044F \u043F\u043E \u0441\u043E\u043E\u0442\u043D\u043E\u0448\u0435\u043D\u0438\u044E \u0446\u0435\u043D\u0430/\u043A\u0430\u0447\u0435\u0441\u0442\u0432\u043E/\u0434\u043E\u0432\u0435\u0440\u0438\u0435",
    "cheapest_note": "\u0413\u0434\u0435 \u043C\u0438\u043D\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u0446\u0435\u043D\u0430 \u0438 \u0435\u0441\u0442\u044C \u043B\u0438 \u043F\u043E\u0434\u0432\u043E\u0445",
    "quality_note": "\u0413\u0434\u0435 \u0432\u044B\u0448\u0435 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0439 \u0440\u0435\u0439\u0442\u0438\u043D\u0433 \u0438 \u043C\u0435\u043D\u044C\u0448\u0435 \u043D\u0435\u0433\u0430\u0442\u0438\u0432\u043D\u044B\u0445 \u043E\u0442\u0437\u044B\u0432\u043E\u0432",
    "fake_reviews_alert": "\u0412\u044B\u0432\u043E\u0434 \u043F\u043E \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0435 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u043D\u0430 \u043D\u0430\u043A\u0440\u0443\u0442\u043A\u0443 \u0438 \u0440\u0430\u0441\u0445\u043E\u0436\u0434\u0435\u043D\u0438\u044E \u0441 \u043E\u0442\u0437\u043E\u0432\u0438\u043A\u0430\u043C\u0438",
    "key_takeaways": ["\u0432\u044B\u0432\u043E\u0434 1", "\u0432\u044B\u0432\u043E\u0434 2", "\u0432\u044B\u0432\u043E\u0434 3"]
  }
}`;
  const cooldownLeft = getGeminiCooldownSecondsLeft();
  if (cooldownLeft > 0) {
    throw new Error(`429 Cooldown active: \u043F\u043E\u0434\u043E\u0436\u0434\u0438\u0442\u0435 ${cooldownLeft} \u0441\u0435\u043A \u043F\u0435\u0440\u0435\u0434 \u043F\u043E\u0432\u0442\u043E\u0440\u043D\u044B\u043C \u043E\u0431\u0440\u0430\u0449\u0435\u043D\u0438\u0435\u043C \u043A Gemini Search.`);
  }
  let interaction;
  try {
    interaction = await ai.interactions.create({
      model: "gemini-helium",
      system_instruction: systemInstruction,
      input: prompt,
      tools: [{ type: "google_search" }],
      store: false
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("429") || msg.toLowerCase().includes("quota") || msg.toLowerCase().includes("rate limit")) {
      geminiCooldownUntil = Date.now() + 60 * 1e3;
    }
    throw err;
  }
  const latencyMs = Date.now() - started;
  const rawText = interaction.output_text ?? "";
  const citations = extractCitations(interaction);
  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    return {
      offers: [],
      verdict: rawText ? {
        headline: "\u041F\u043E\u0438\u0441\u043A\u043E\u0432\u0430\u044F \u0432\u044B\u0434\u0430\u0447\u0430 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u0430",
        best_overall: rawText.slice(0, 320),
        cheapest_note: "",
        quality_note: "",
        fake_reviews_alert: "",
        key_takeaways: []
      } : null,
      reviewInsights: [],
      groundedSources: citations,
      coverageByMarketplace: {},
      status: {
        marketplace: "gemini_search",
        label: "\u0416\u0438\u0432\u043E\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A (Google Search)",
        state: "http_error",
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: latencyMs,
        http_status: 200,
        message: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u0442\u044C \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0435 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u0438\u0437 \u043E\u0442\u0432\u0435\u0442\u0430 \u043F\u043E\u0438\u0441\u043A\u0430. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u0443\u0442\u043E\u0447\u043D\u0438\u0442\u044C \u0437\u0430\u043F\u0440\u043E\u0441.",
        checked_at: checkedAt,
        endpoint_hint: "google_search grounding (server-side)",
        proxy_used: false,
        started: true,
        response_received: true,
        blocked_by_antibot: false,
        timed_out: false,
        runtime_available: true,
        error_reason: rawText ? "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 JSON \u0432 \u043E\u0442\u0432\u0435\u0442\u0435 Gemini Search." : "\u041F\u0443\u0441\u0442\u043E\u0439 \u043E\u0442\u0432\u0435\u0442 Gemini Search."
      }
    };
  }
  const sourceColorByDomain = /* @__PURE__ */ new Map();
  const sourceNameByDomain = /* @__PURE__ */ new Map();
  for (const s of params.sources) {
    const key = s.domain.toLowerCase().replace(/^www\./, "");
    sourceColorByDomain.set(key, s.brand_color);
    sourceNameByDomain.set(key, s.name);
  }
  const rawOffersList = Array.isArray(parsed.offers) ? parsed.offers : [];
  const offers = [];
  const coverageByMarketplace = {};
  for (let i = 0; i < rawOffersList.length; i += 1) {
    const item = rawOffersList[i];
    const url = safeHttpUrl(item.url);
    if (!url) continue;
    let domain = "";
    try {
      domain = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    } catch {
      continue;
    }
    let registryName;
    let brandColor = sourceColorByDomain.get(domain);
    if (!brandColor) {
      for (const [regDomain, col] of sourceColorByDomain.entries()) {
        if (domain === regDomain || domain.endsWith(`.${regDomain}`) || regDomain.endsWith(`.${domain}`)) {
          brandColor = col;
          registryName = sourceNameByDomain.get(regDomain);
          break;
        }
      }
    } else {
      registryName = sourceNameByDomain.get(domain);
    }
    const platformName = registryName ?? (typeof item.platform_name === "string" && item.platform_name.trim() ? item.platform_name.trim() : domain);
    const marketplaceId = mapDomainToMarketplaceId(domain, platformName);
    coverageByMarketplace[marketplaceId] = (coverageByMarketplace[marketplaceId] ?? 0) + 1;
    const wbSkusFromUrl = extractWbSkus(url);
    const sku = typeof item.sku === "string" && item.sku.trim() || wbSkusFromUrl[0] || `${marketplaceId}-${i + 1}`;
    const images = wbSkusFromUrl.length > 0 ? buildWbImageUrls(wbSkusFromUrl[0]) : { thumb: null, big: null };
    const rawPrice = Number(item.price ?? 0);
    const price = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) : 0;
    const rawOld = item.old_price !== null && item.old_price !== void 0 ? Number(item.old_price) : null;
    const oldPrice = rawOld !== null && Number.isFinite(rawOld) && rawOld > price ? Math.round(rawOld) : null;
    const rawRating = Number(item.rating ?? 0);
    const rating = Number.isFinite(rawRating) ? Number(Math.max(0, Math.min(5, rawRating)).toFixed(1)) : 0;
    const rawReviews = Number(item.reviews_count ?? 0);
    const reviewsCount = Number.isFinite(rawReviews) && rawReviews > 0 ? Math.trunc(rawReviews) : 0;
    const rawHours = Number(item.delivery_hours ?? 48);
    const deliveryHours = Number.isFinite(rawHours) && rawHours > 0 ? Math.round(rawHours) : 48;
    const trustScoreRaw = Number(item.trust_score ?? 70);
    const trustScore = Number.isFinite(trustScoreRaw) ? Math.max(0, Math.min(100, Math.round(trustScoreRaw))) : 70;
    const trustVerdict = item.trust_verdict === "high" || item.trust_verdict === "medium" || item.trust_verdict === "low" ? item.trust_verdict : trustScore >= 72 ? "high" : trustScore >= 45 ? "medium" : "low";
    offers.push({
      marketplace: marketplaceId,
      platform_name: platformName,
      brand_color: brandColor,
      sku,
      title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : params.query,
      brand: typeof item.brand === "string" ? item.brand.trim() : "",
      price,
      old_price: oldPrice,
      price_display: typeof item.price_display === "string" && item.price_display.trim() ? item.price_display.trim() : price > 0 ? `${price.toLocaleString("ru-RU")} \u20BD` : "\u0423\u0442\u043E\u0447\u043D\u044F\u0435\u0442\u0441\u044F",
      currency: "RUB",
      rating,
      reviews_count: reviewsCount,
      delivery_hours: deliveryHours,
      delivery_text: typeof item.delivery_text === "string" && item.delivery_text.trim() ? item.delivery_text.trim() : formatDeliveryText(deliveryHours),
      url,
      reviews_url: safeHttpUrl(item.reviews_url),
      image_url: images.thumb,
      image_big_url: images.big,
      in_stock: true,
      seller: typeof item.seller === "string" && item.seller.trim() ? item.seller.trim() : platformName,
      pros: Array.isArray(item.pros) ? item.pros.map(String).slice(0, 4) : void 0,
      cons: Array.isArray(item.cons) ? item.cons.map(String).slice(0, 3) : void 0,
      trust_score: trustScore,
      trust_verdict: trustVerdict,
      trust_reason: typeof item.trust_reason === "string" ? item.trust_reason.trim() : void 0,
      source_note: `\u0416\u0438\u0432\u043E\u0439 \u043F\u043E\u0438\u0441\u043A (${domain})`
    });
  }
  const rawReviewsList = Array.isArray(parsed.review_insights) ? parsed.review_insights : [];
  const reviewInsights = [];
  for (const r of rawReviewsList) {
    const item = r;
    const url = safeHttpUrl(item.url);
    if (!url) continue;
    let domain = typeof item.domain === "string" ? item.domain : "";
    if (!domain) {
      try {
        domain = new URL(url).hostname.replace(/^www\./, "");
      } catch {
        domain = "reviews";
      }
    }
    const authScoreRaw = Number(item.authenticity_score ?? 65);
    const authScore = Number.isFinite(authScoreRaw) ? Math.max(0, Math.min(100, Math.round(authScoreRaw))) : 65;
    const authLevel = item.authenticity_level === "high" || item.authenticity_level === "medium" || item.authenticity_level === "low" ? item.authenticity_level : authScore >= 72 ? "high" : authScore >= 45 ? "medium" : "low";
    reviewInsights.push({
      source_name: typeof item.source_name === "string" && item.source_name.trim() ? item.source_name.trim() : domain,
      domain,
      url,
      rating_text: typeof item.rating_text === "string" ? item.rating_text : "\u041E\u0446\u0435\u043D\u043A\u0430 \u043D\u0435 \u0443\u043A\u0430\u0437\u0430\u043D\u0430",
      summary: typeof item.summary === "string" ? item.summary : "",
      authenticity_level: authLevel,
      authenticity_score: authScore,
      red_flags: Array.isArray(item.red_flags) ? item.red_flags.map(String).slice(0, 4) : [],
      positive_signals: Array.isArray(item.positive_signals) ? item.positive_signals.map(String).slice(0, 4) : []
    });
  }
  const rawVerdict = parsed.verdict;
  const verdict = rawVerdict ? {
    headline: String(rawVerdict.headline ?? ""),
    best_overall: String(rawVerdict.best_overall ?? ""),
    cheapest_note: String(rawVerdict.cheapest_note ?? ""),
    quality_note: String(rawVerdict.quality_note ?? ""),
    fake_reviews_alert: String(rawVerdict.fake_reviews_alert ?? ""),
    key_takeaways: Array.isArray(rawVerdict.key_takeaways) ? rawVerdict.key_takeaways.map(String).slice(0, 5) : []
  } : null;
  const storeCount = Object.keys(coverageByMarketplace).length;
  const coverageText = storeCount > 0 ? Object.entries(coverageByMarketplace).map(([mp, count]) => `${mp}: ${count}`).join(", ") : "";
  return {
    offers,
    verdict,
    reviewInsights,
    groundedSources: citations,
    coverageByMarketplace,
    status: {
      marketplace: "gemini_search",
      label: "\u0416\u0438\u0432\u043E\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A (Google Search)",
      state: offers.length > 0 ? "ok" : "http_error",
      offers_count: offers.length,
      live_offers_count: offers.length,
      latency_ms: latencyMs,
      http_status: 200,
      message: offers.length > 0 ? `\u041D\u0430\u0439\u0434\u0435\u043D\u043E ${offers.length} \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u0441 ${storeCount} \u043F\u043B\u043E\u0449. (${coverageText}), ${reviewInsights.length} \u043E\u0431\u0437\u043E\u0440\u043E\u0432 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u0438 ${citations.length} \u0441\u0441\u044B\u043B\u043E\u043A.` : `\u041E\u0442\u0432\u0435\u0442 \u043F\u043E\u043B\u0443\u0447\u0435\u043D, \u043D\u043E \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u0439 \u0441 \u0432\u0430\u043B\u0438\u0434\u043D\u044B\u043C\u0438 URL \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E (${citations.length} \u0441\u0441\u044B\u043B\u043E\u043A).`,
      checked_at: checkedAt,
      endpoint_hint: "Google Search Grounding + \u0430\u043D\u0430\u043B\u0438\u0437 \u043E\u0442\u0437\u044B\u0432\u043E\u0432",
      proxy_used: false,
      started: true,
      response_received: true,
      blocked_by_antibot: false,
      timed_out: false,
      runtime_available: true,
      error_reason: offers.length > 0 ? void 0 : "\u041E\u0442\u0432\u0435\u0442 \u043D\u0435 \u0441\u043E\u0434\u0435\u0440\u0436\u0430\u043B \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A \u0441 \u0432\u0430\u043B\u0438\u0434\u043D\u044B\u043C\u0438 URL \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u043E\u0432."
    }
  };
}
async function analyzeReviewText(params) {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction: "\u0422\u044B \u2014 \u044D\u043A\u0441\u043F\u0435\u0440\u0442 \u043F\u043E \u0432\u044B\u044F\u0432\u043B\u0435\u043D\u0438\u044E \u0437\u0430\u043A\u0430\u0437\u043D\u044B\u0445 \u0438 \u043D\u0430\u043A\u0440\u0443\u0447\u0435\u043D\u043D\u044B\u0445 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u043D\u0430 \u043C\u0430\u0440\u043A\u0435\u0442\u043F\u043B\u0435\u0439\u0441\u0430\u0445, \u043E\u0442\u0437\u043E\u0432\u0438\u043A\u0430\u0445 \u0438 \u043A\u0430\u0440\u0442\u0430\u0445. \u0410\u043D\u0430\u043B\u0438\u0437\u0438\u0440\u0443\u0439 \u0441\u0442\u0440\u043E\u0433\u043E \u043F\u043E \u0444\u0430\u043A\u0442\u0430\u043C \u0432 \u0442\u0435\u043A\u0441\u0442\u0435: \u043A\u043E\u043D\u043A\u0440\u0435\u0442\u0438\u043A\u0430 \u044D\u043A\u0441\u043F\u043B\u0443\u0430\u0442\u0430\u0446\u0438\u0438, \u0431\u0430\u043B\u0430\u043D\u0441 \u043F\u043B\u044E\u0441\u043E\u0432 \u0438 \u043C\u0438\u043D\u0443\u0441\u043E\u0432, \u0448\u0430\u0431\u043B\u043E\u043D\u043D\u044B\u0435 \u0440\u0435\u043A\u043B\u0430\u043C\u043D\u044B\u0435 \u0444\u0440\u0430\u0437\u044B, \u044D\u043C\u043E\u0446\u0438\u043E\u043D\u0430\u043B\u044C\u043D\u0430\u044F \u043C\u0430\u043D\u0438\u043F\u0443\u043B\u044F\u0446\u0438\u044F, \u043D\u0435\u0435\u0441\u0442\u0435\u0441\u0442\u0432\u0435\u043D\u043D\u044B\u0439 \u0441\u0442\u0438\u043B\u044C. \u041E\u0442\u0432\u0435\u0447\u0430\u0439 \u043D\u0430 \u0440\u0443\u0441\u0441\u043A\u043E\u043C \u044F\u0437\u044B\u043A\u0435.",
    input: `${params.productContext ? `\u0422\u043E\u0432\u0430\u0440 / \u0443\u0441\u043B\u0443\u0433\u0430: ${params.productContext}
` : ""}\u0422\u0435\u043A\u0441\u0442 \u043E\u0442\u0437\u044B\u0432\u0430 \u0434\u043B\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438:
"""
${params.text.trim()}
"""`,
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          fake_probability: {
            type: "integer",
            description: "\u041E\u0446\u0435\u043D\u043A\u0430 \u0432\u0435\u0440\u043E\u044F\u0442\u043D\u043E\u0441\u0442\u0438 \u043D\u0430\u043A\u0440\u0443\u0442\u043A\u0438 \u043E\u0442 0 \u0434\u043E 100"
          },
          verdict: {
            type: "string",
            enum: ["authentic", "suspicious", "likely_fake"]
          },
          verdict_label: {
            type: "string",
            description: "\u041A\u043E\u0440\u043E\u0442\u043A\u0438\u0439 \u0432\u0435\u0440\u0434\u0438\u043A\u0442: \u0412\u0435\u0440\u043E\u044F\u0442\u043D\u043E \u0447\u0435\u0441\u0442\u043D\u044B\u0439 / \u0415\u0441\u0442\u044C \u0441\u043E\u043C\u043D\u0435\u043D\u0438\u044F / \u041F\u043E\u0445\u043E\u0436\u0435 \u043D\u0430 \u043D\u0430\u043A\u0440\u0443\u0442\u043A\u0443"
          },
          summary: { type: "string" },
          signals: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: { type: "string", enum: ["red_flag", "positive", "neutral"] },
                label: { type: "string" },
                explanation: { type: "string" }
              },
              required: ["type", "label", "explanation"]
            }
          },
          advice: { type: "string" }
        },
        required: [
          "fake_probability",
          "verdict",
          "verdict_label",
          "summary",
          "signals",
          "advice"
        ]
      }
    }
  });
  const jsonStr = interaction.output_text?.trim();
  if (!jsonStr) {
    throw new Error("\u041F\u0443\u0441\u0442\u043E\u0439 \u043E\u0442\u0432\u0435\u0442 \u043E\u0442 \u0430\u043D\u0430\u043B\u0438\u0437\u0430\u0442\u043E\u0440\u0430 \u043E\u0442\u0437\u044B\u0432\u043E\u0432");
  }
  return JSON.parse(jsonStr);
}

// server/audit.ts
var AUDIT_TARGETS = [
  {
    id: "wb_cdn",
    name: "Wildberries CDN (SKU / \u0444\u043E\u0442\u043E / \u0438\u0441\u0442\u043E\u0440\u0438\u044F)",
    domain: "basket-*.wbbasket.ru",
    category_id: "products",
    parser_type: "direct_json",
    url: "https://basket-14.wbbasket.ru/vol2116/part211695/211695539/info/ru/card.json",
    note: "\u041F\u0440\u044F\u043C\u043E\u0439 JSON \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A, \u0446\u0435\u043D, \u043F\u0440\u043E\u0434\u0430\u0432\u0446\u043E\u0432 \u0438 \u0444\u043E\u0442\u043E."
  },
  {
    id: "wb_feedbacks",
    name: "Wildberries \u041E\u0442\u0437\u044B\u0432\u044B (feedbacks2)",
    domain: "feedbacks2.wb.ru",
    category_id: "products",
    parser_type: "direct_json",
    url: "https://feedbacks2.wb.ru/feedbacks/v2/204453034",
    note: "\u0420\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u043E\u0446\u0435\u043D\u043A\u0438 \u0438 \u043A\u043E\u043B\u0438\u0447\u0435\u0441\u0442\u0432\u043E \u043E\u0442\u0437\u044B\u0432\u043E\u0432 WB."
  },
  {
    id: "wb_search",
    name: "Wildberries \u041F\u043E\u0438\u0441\u043A (search.wb.ru)",
    domain: "search.wb.ru",
    category_id: "products",
    parser_type: "playwright_needed",
    url: "https://search.wb.ru/exactmatch/ru/common/v9/search?appType=1&curr=rub&dest=-1257786&page=1&query=%D0%BD%D0%B0%D1%83%D1%88%D0%BD%D0%B8%D0%BA%D0%B8&resultset=catalog&sort=popular&spp=30",
    note: "\u041F\u043E\u0438\u0441\u043A \u043F\u043E \u043A\u043B\u044E\u0447\u0435\u0432\u044B\u043C \u0441\u043B\u043E\u0432\u0430\u043C \u0441 \u043E\u0431\u043B\u0430\u0447\u043D\u044B\u0445 IP \u0447\u0430\u0441\u0442\u043E \u0431\u043B\u043E\u043A\u0438\u0440\u0443\u0435\u0442\u0441\u044F (403)."
  },
  {
    id: "yandex_market",
    name: "\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0430\u0440\u043A\u0435\u0442 (SSR \u0432\u044B\u0434\u0430\u0447\u0430)",
    domain: "market.yandex.ru",
    category_id: "products",
    parser_type: "direct_html",
    url: "https://market.yandex.ru/search?text=%D0%BD%D0%B0%D1%83%D1%88%D0%BD%D0%B8%D0%BA%D0%B8",
    note: "\u041F\u0440\u044F\u043C\u043E\u0439 SSR JSON (\u043F\u0440\u0438 \u0447\u0430\u0441\u0442\u044B\u0445 \u0437\u0430\u043F\u0440\u043E\u0441\u0430\u0445 \u0432\u043A\u043B\u044E\u0447\u0430\u0435\u0442\u0441\u044F SmartCaptcha)."
  },
  {
    id: "otzovik",
    name: "\u041E\u0442\u0437\u043E\u0432\u0438\u043A (\u043D\u0435\u0437\u0430\u0432\u0438\u0441\u0438\u043C\u044B\u0435 \u043E\u0442\u0437\u044B\u0432\u044B)",
    domain: "otzovik.com",
    category_id: "products",
    parser_type: "direct_html",
    url: "https://otzovik.com/?search_text=%D0%BD%D0%B0%D1%83%D1%88%D0%BD%D0%B8%D0%BA%D0%B8",
    note: "\u041F\u0440\u044F\u043C\u043E\u0439 \u043F\u0430\u0440\u0441\u0438\u043D\u0433 \u0441\u0441\u044B\u043B\u043E\u043A, \u043E\u0446\u0435\u043D\u043E\u043A \u0438 \u0447\u0438\u0441\u043B\u0430 \u043E\u0442\u0437\u044B\u0432\u043E\u0432."
  },
  {
    id: "ozon",
    name: "Ozon",
    domain: "ozon.ru",
    category_id: "products",
    parser_type: "playwright_needed",
    url: "https://www.ozon.ru/",
    note: "\u0422\u0440\u0435\u0431\u0443\u0435\u0442 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 Python/Playwright \u0438\u043B\u0438 \u043F\u0440\u043E\u043A\u0441\u0438 \u0420\u0424."
  },
  {
    id: "dns",
    name: "DNS",
    domain: "dns-shop.ru",
    category_id: "products",
    parser_type: "playwright_needed",
    url: "https://www.dns-shop.ru/",
    note: "\u0417\u0430\u0449\u0438\u0442\u0430 \u0430\u043D\u0442\u0438\u0431\u043E\u0442 (401/403) \u0434\u043B\u044F \u043F\u0440\u044F\u043C\u044B\u0445 HTTP-\u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432."
  },
  {
    id: "mvideo",
    name: "\u041C.\u0412\u0438\u0434\u0435\u043E",
    domain: "mvideo.ru",
    category_id: "products",
    parser_type: "playwright_needed",
    url: "https://www.mvideo.ru/product-list-page?q=iPhone+16",
    note: "JS-\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 / \u0430\u043D\u0442\u0438\u0431\u043E\u0442 \u043F\u0440\u0438 \u043F\u0440\u044F\u043C\u044B\u0445 HTTP-\u0437\u0430\u043F\u0440\u043E\u0441\u0430\u0445."
  },
  {
    id: "citilink",
    name: "\u0421\u0438\u0442\u0438\u043B\u0438\u043D\u043A",
    domain: "citilink.ru",
    category_id: "products",
    parser_type: "playwright_needed",
    url: "https://www.citilink.ru/search/?text=iPhone+16",
    note: "\u041E\u0433\u0440\u0430\u043D\u0438\u0447\u0435\u043D\u0438\u0435 \u0447\u0430\u0441\u0442\u043E\u0442\u044B HTTP 429 \u043D\u0430 \u043E\u0431\u043B\u0430\u0447\u043D\u044B\u0445 IP."
  },
  {
    id: "avito",
    name: "\u0410\u0432\u0438\u0442\u043E",
    domain: "avito.ru",
    category_id: "products",
    parser_type: "playwright_needed",
    url: "https://www.avito.ru/",
    note: "\u0410\u043D\u0442\u0438\u0431\u043E\u0442 / \u043B\u0438\u043C\u0438\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 (429) \u043D\u0430 \u043E\u0431\u043B\u0430\u0447\u043D\u044B\u0445 IP."
  },
  {
    id: "irecommend",
    name: "Irecommend",
    domain: "irecommend.ru",
    category_id: "products",
    parser_type: "grounded_search",
    url: "https://irecommend.ru/",
    note: "\u0414\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0447\u0435\u0440\u0435\u0437 \u043F\u043E\u0438\u0441\u043A\u043E\u0432\u044B\u0439 \u0438\u043D\u0434\u0435\u043A\u0441 \u043F\u0440\u0438 \u0441\u0432\u043E\u0431\u043E\u0434\u043D\u043E\u0439 \u043A\u0432\u043E\u0442\u0435."
  },
  {
    id: "profi",
    name: "\u041F\u0440\u043E\u0444\u0438.\u0440\u0443",
    domain: "profi.ru",
    category_id: "services",
    parser_type: "direct_html",
    url: "https://profi.ru/remont/",
    note: "\u0414\u043E\u0441\u0442\u0443\u043F\u043D\u043E\u0441\u0442\u044C \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0430 \u0443\u0441\u043B\u0443\u0433 \u0438 \u0441\u043F\u0435\u0446\u0438\u0430\u043B\u0438\u0441\u0442\u043E\u0432."
  },
  {
    id: "cian",
    name: "\u0426\u0438\u0430\u043D",
    domain: "cian.ru",
    category_id: "real_estate",
    parser_type: "playwright_needed",
    url: "https://www.cian.ru/",
    note: "\u0417\u0430\u0449\u0438\u0442\u0430 \u043A\u0430\u043F\u0447\u0435\u0439 \u043F\u0440\u0438 \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438\u0445 \u0437\u0430\u043F\u0440\u043E\u0441\u0430\u0445."
  },
  {
    id: "twogis",
    name: "2\u0413\u0418\u0421",
    domain: "2gis.ru",
    category_id: "restaurants",
    parser_type: "playwright_needed",
    url: "https://2gis.ru/",
    note: "\u0427\u0430\u0441\u0442\u043E \u043E\u0442\u0434\u0430\u0451\u0442 \u043A\u0430\u043F\u0447\u0443 \u0434\u043B\u044F \u043E\u0431\u043B\u0430\u0447\u043D\u044B\u0445 IP."
  },
  {
    id: "hoff",
    name: "Hoff",
    domain: "hoff.ru",
    category_id: "furniture",
    parser_type: "playwright_needed",
    url: "https://hoff.ru/",
    note: "\u0422\u0440\u0435\u0431\u0443\u0435\u0442 \u043F\u0440\u043E\u043A\u0441\u0438 \u0438\u043B\u0438 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u043D\u044B\u0439 \u0440\u0435\u043D\u0434\u0435\u0440."
  },
  {
    id: "hh_api",
    name: "HeadHunter API",
    domain: "api.hh.ru",
    category_id: "jobs",
    parser_type: "api_key_needed",
    url: "https://api.hh.ru/vacancies?text=react&per_page=1",
    note: "\u041F\u0443\u0431\u043B\u0438\u0447\u043D\u043E\u0435 API \u0432\u0430\u043A\u0430\u043D\u0441\u0438\u0439 (\u043F\u0440\u0438 403 \u043D\u0443\u0436\u0435\u043D User-Agent/\u043A\u043B\u044E\u0447 \u043F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u044F)."
  }
];
async function probeTarget(target) {
  const started = Date.now();
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5e3);
  try {
    const response = await fetch(target.url, {
      method: "GET",
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": target.id === "hh_api" ? "VerdiktMetaAggregator/1.0" : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: target.parser_type === "direct_json" ? "application/json" : "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "ru-RU,ru;q=0.9"
      }
    });
    clearTimeout(timer);
    const latency = Date.now() - started;
    const text = await response.text();
    const isCaptcha = response.url.includes("showcaptcha") || /Вы не робот\?|smartcaptcha|showcaptcha|recaptcha|ddos-guard|qrator/i.test(text.slice(0, 8e3));
    let status = "ok";
    let details = target.note;
    if (isCaptcha) {
      status = "captcha";
      details = `\u041E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D\u0430 \u043A\u0430\u043F\u0447\u0430 (${response.status}, ${latency} \u043C\u0441). ${target.note}`;
    } else if (response.status === 429) {
      status = "rate_limited";
      details = `\u041B\u0438\u043C\u0438\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 HTTP 429 (${latency} \u043C\u0441). ${target.note}`;
    } else if (response.status === 401 || response.status === 403) {
      status = "blocked";
      details = `\u0414\u043E\u0441\u0442\u0443\u043F \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0435\u043D HTTP ${response.status} (${latency} \u043C\u0441). ${target.note}`;
    } else if (!response.ok) {
      status = "error";
      details = `HTTP ${response.status} (${latency} \u043C\u0441). ${target.note}`;
    } else {
      details = `\u041E\u0442\u0432\u0435\u0447\u0430\u0435\u0442 \u0448\u0442\u0430\u0442\u043D\u043E (HTTP ${response.status}, ${latency} \u043C\u0441, ${Math.round(text.length / 1024)} \u041A\u0411). ${target.note}`;
    }
    return {
      id: target.id,
      name: target.name,
      domain: target.domain,
      category_id: target.category_id,
      parser_type: target.parser_type,
      status,
      http_status: response.status,
      latency_ms: latency,
      details,
      checked_at: checkedAt
    };
  } catch (err) {
    clearTimeout(timer);
    const latency = Date.now() - started;
    const isTimeout = err instanceof Error && err.name === "AbortError";
    return {
      id: target.id,
      name: target.name,
      domain: target.domain,
      category_id: target.category_id,
      parser_type: target.parser_type,
      status: "unreachable",
      http_status: null,
      latency_ms: latency,
      details: isTimeout ? `\u0422\u0430\u0439\u043C\u0430\u0443\u0442 5 \u0441\u0435\u043A. ${target.note}` : `\u041D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0441 \u043E\u0431\u043B\u0430\u0447\u043D\u043E\u0433\u043E IP (${err instanceof Error ? err.message : "fetch failed"}). ${target.note}`,
      checked_at: checkedAt
    };
  }
}
async function runLiveStoreAudit() {
  const results = [];
  for (let i = 0; i < AUDIT_TARGETS.length; i += 4) {
    const batch = AUDIT_TARGETS.slice(i, i + 4);
    const batchResults = await Promise.all(batch.map(probeTarget));
    results.push(...batchResults);
  }
  saveAuditLogs(results);
  return results;
}

// server/scheduler.ts
var wbAdapter = new WildberriesAdapter();
var ymAdapter = new YandexMarketAdapter();
var schedulerTimer = null;
var tickInFlight = false;
async function executeScheduledTaskById(taskId) {
  const task = getScheduledTaskById(taskId);
  if (!task) {
    return { ok: false, offersCount: 0, reviewsCount: 0, runId: null, error: "\u0417\u0430\u0434\u0430\u0447\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" };
  }
  markScheduledTaskRunning(task.id);
  const settings = getSearchSettings();
  const capturedAt = (/* @__PURE__ */ new Date()).toISOString();
  const directWbSkus = extractWbSkus(task.query);
  const allOffers = [];
  const adapterStatuses = [];
  let reviewInsights = [];
  try {
    if (directWbSkus.length > 0) {
      const wbRes = await wbAdapter.search({
        query: task.query,
        limit: settings.limit,
        dest: settings.dest,
        proxyUrl: process.env.SCRAPER_PROXY_URL,
        timeoutMs: 7e3
      });
      allOffers.push(...wbRes.offers);
      adapterStatuses.push(wbRes.status);
    } else {
      const tasks = [
        (async () => {
          const otz = await searchOtzovikReviews(task.query, 5, 6500);
          reviewInsights = otz.insights;
          adapterStatuses.push(otz.status);
        })()
      ];
      if (task.category_id === "products" || task.category_id === "furniture") {
        tasks.push(
          (async () => {
            const ymRes = await ymAdapter.search({
              query: task.query,
              limit: Math.min(8, settings.limit),
              dest: settings.dest,
              timeoutMs: 7e3
            });
            allOffers.push(...ymRes.offers);
            adapterStatuses.push(ymRes.status);
          })()
        );
      }
      await Promise.all(tasks);
    }
    const bypassSimilarity = directWbSkus.length > 0 || task.category_id !== "products";
    const { scored, weightsNormalized } = scoreOffers(
      allOffers,
      task.query,
      settings.weights,
      settings.minSimilarity,
      capturedAt,
      bypassSimilarity
    );
    const externalHistory = allOffers.filter((o) => o.price_history && o.price_history.length > 0).map((o) => ({
      marketplace: o.marketplace,
      sku: o.sku,
      points: o.price_history ?? []
    }));
    let runId = null;
    if (scored.length > 0 || reviewInsights.length > 0) {
      const verdict = buildDeterministicVerdict({
        query: task.query,
        offers: allOffers,
        reviewInsights,
        note: "\u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438\u0439 \u043C\u043E\u043D\u0438\u0442\u043E\u0440\u0438\u043D\u0433 \u043F\u043E \u0440\u0430\u0441\u043F\u0438\u0441\u0430\u043D\u0438\u044E"
      });
      const saved = saveSearchRun({
        query: task.query,
        categoryId: task.category_id,
        limit: settings.limit,
        marketplaces: Array.from(new Set(scored.map((o) => o.marketplace))),
        adapterStatuses,
        verdict,
        reviewInsights,
        groundedSources: reviewInsights.map((r) => ({ url: r.url, title: r.source_name })),
        dest: settings.dest,
        minSimilarity: settings.minSimilarity,
        weights: weightsNormalized,
        offers: scored,
        externalHistory,
        createdAt: capturedAt
      });
      runId = saved.runId;
    }
    const status = scored.length > 0 && reviewInsights.length > 0 ? "ok" : scored.length > 0 || reviewInsights.length > 0 ? "partial" : "error";
    const errorNote = status === "error" ? adapterStatuses.map((s) => `${s.label}: ${s.message}`).join(" | ").slice(0, 300) : status === "partial" && scored.length === 0 ? adapterStatuses.filter((s) => s.offers_count === 0 && s.marketplace !== "otzovik").map((s) => `${s.label}: ${s.state}`).join(", ") || null : null;
    recordScheduledTaskResult(task.id, {
      status,
      offersCount: scored.length,
      reviewsCount: reviewInsights.length,
      error: errorNote
    });
    return {
      ok: status !== "error",
      offersCount: scored.length,
      reviewsCount: reviewInsights.length,
      runId,
      error: errorNote
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0444\u043E\u043D\u043E\u0432\u043E\u0433\u043E \u043F\u0430\u0440\u0441\u0438\u043D\u0433\u0430";
    recordScheduledTaskResult(task.id, {
      status: "error",
      offersCount: 0,
      reviewsCount: 0,
      error: msg
    });
    return { ok: false, offersCount: 0, reviewsCount: 0, runId: null, error: msg };
  }
}
async function schedulerTick() {
  if (tickInFlight) return;
  tickInFlight = true;
  try {
    const due = getDueScheduledTasks();
    for (const task of due) {
      await executeScheduledTaskById(task.id);
    }
  } catch (err) {
    console.error("Scheduler tick failed:", err);
  } finally {
    tickInFlight = false;
  }
}
function startCategoryScheduler() {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    void schedulerTick();
  }, 60 * 1e3);
  if (typeof schedulerTimer.unref === "function") {
    schedulerTimer.unref();
  }
  console.log("Verdikt category scheduler active (60s interval, zero-quota direct adapters).");
}
function stopCategoryScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

// server/xray.ts
import { spawn, execFileSync } from "node:child_process";
import fs2 from "node:fs";
import net from "node:net";
import http from "node:http";
import path2 from "node:path";
var UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var HOST_REGEX = /^[a-zA-Z0-9._-]+$/;
var CONFIG_PATH = path2.resolve(process.cwd(), "data", "xray-config.json");
var xrayProcess = null;
var xrayStartedAt = null;
var xrayLastError = null;
var cachedBinaryPath;
function maskSecret(value, visibleStart = 4, visibleEnd = 4) {
  if (!value) return "";
  if (value.length <= visibleStart + visibleEnd + 2) return "***";
  return `${value.slice(0, visibleStart)}\u2026${value.slice(-visibleEnd)}`;
}
function parseVlessUri(input) {
  const trimmed = input.trim();
  if (!trimmed.toLowerCase().startsWith("vless://")) {
    throw new Error("\u0421\u0441\u044B\u043B\u043A\u0430 \u0434\u043E\u043B\u0436\u043D\u0430 \u043D\u0430\u0447\u0438\u043D\u0430\u0442\u044C\u0441\u044F \u0441 vless://");
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error("\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442 \u0441\u0441\u044B\u043B\u043A\u0438 vless://");
  }
  const uuid = decodeURIComponent(parsedUrl.username || "").trim();
  if (!UUID_REGEX.test(uuid)) {
    throw new Error("\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 UUID \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044F \u0432 \u0441\u0441\u044B\u043B\u043A\u0435 vless://");
  }
  const server = (parsedUrl.hostname || "").replace(/^\[|\]$/g, "").trim();
  if (!server || !HOST_REGEX.test(server) || server.length > 253) {
    throw new Error("\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0430\u0434\u0440\u0435\u0441 \u0441\u0435\u0440\u0432\u0435\u0440\u0430 \u0432 \u0441\u0441\u044B\u043B\u043A\u0435 vless://");
  }
  const port = parsedUrl.port ? Number(parsedUrl.port) : 443;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("\u041F\u043E\u0440\u0442 \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C \u0432 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D\u0435 1\u201365535");
  }
  const params = parsedUrl.searchParams;
  const security = (params.get("security") || "none").toLowerCase();
  if (!["reality", "tls", "none"].includes(security)) {
    throw new Error("\u041F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044E\u0442\u0441\u044F \u0440\u0435\u0436\u0438\u043C\u044B security: reality, tls \u0438\u043B\u0438 none");
  }
  const network = (params.get("type") || "tcp").toLowerCase();
  if (!["tcp", "ws", "grpc", "xhttp", "httpupgrade"].includes(network)) {
    throw new Error("\u041D\u0435\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u043C\u044B\u0439 \u0442\u0440\u0430\u043D\u0441\u043F\u043E\u0440\u0442 type (\u043E\u0436\u0438\u0434\u0430\u0435\u0442\u0441\u044F tcp/ws/grpc/xhttp)");
  }
  const publicKey = (params.get("pbk") || "").trim();
  if (security === "reality" && !publicKey) {
    throw new Error("\u0414\u043B\u044F security=reality \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440 pbk (publicKey)");
  }
  const shortId = (params.get("sid") || "").trim();
  if (shortId && !/^[0-9a-fA-F]{0,16}$/.test(shortId)) {
    throw new Error("\u041F\u0430\u0440\u0430\u043C\u0435\u0442\u0440 sid (shortId) \u0434\u043E\u043B\u0436\u0435\u043D \u0441\u043E\u0434\u0435\u0440\u0436\u0430\u0442\u044C \u0442\u043E\u043B\u044C\u043A\u043E hex-\u0441\u0438\u043C\u0432\u043E\u043B\u044B (\u0434\u043E 16)");
  }
  let remark = "RUSSIA-parser";
  if (parsedUrl.hash && parsedUrl.hash.length > 1) {
    try {
      remark = decodeURIComponent(parsedUrl.hash.slice(1)).trim().slice(0, 60) || remark;
    } catch {
      remark = parsedUrl.hash.slice(1).trim().slice(0, 60) || remark;
    }
  }
  const spiderXRaw = params.get("spx") || "/";
  let spiderX = "/";
  try {
    spiderX = decodeURIComponent(spiderXRaw).trim() || "/";
  } catch {
    spiderX = spiderXRaw.trim() || "/";
  }
  const mlkemRaw = (params.get("support-x25519mlkem768") || "").toLowerCase();
  return {
    raw: trimmed,
    uuid,
    server,
    port,
    remark,
    encryption: (params.get("encryption") || "none").trim() || "none",
    security,
    network,
    fingerprint: (params.get("fp") || "chrome").trim().toLowerCase(),
    publicKey,
    shortId,
    sni: (params.get("sni") || "").trim(),
    spiderX,
    flow: (params.get("flow") || "").trim(),
    supportMlkem768: mlkemRaw === "true" || mlkemRaw === "1"
  };
}
function resolveEffectiveSettings() {
  const fromDb = getXraySettings();
  if (fromDb) return { settings: fromDb, source: "db" };
  const fromEnv = process.env.XRAY_VLESS_URI?.trim();
  if (fromEnv && fromEnv.toLowerCase().startsWith("vless://")) {
    return {
      source: "env",
      settings: {
        vless_uri: fromEnv,
        enabled: true,
        auto_start: true,
        route_all: false,
        local_socks_port: 10808,
        local_http_port: 10809,
        updated_at: (/* @__PURE__ */ new Date()).toISOString()
      }
    };
  }
  return null;
}
function detectXrayBinary() {
  if (cachedBinaryPath !== void 0) return cachedBinaryPath;
  const explicit = process.env.XRAY_BIN?.trim();
  if (explicit && fs2.existsSync(explicit)) {
    cachedBinaryPath = explicit;
    return explicit;
  }
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const out = execFileSync(cmd, ["xray"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2e3
    }).trim();
    const firstLine = out.split(/\r?\n/)[0]?.trim();
    if (firstLine && fs2.existsSync(firstLine)) {
      cachedBinaryPath = firstLine;
      return firstLine;
    }
  } catch {
  }
  for (const candidate of ["/usr/local/bin/xray", "/usr/bin/xray", "/opt/xray/xray"]) {
    if (fs2.existsSync(candidate)) {
      cachedBinaryPath = candidate;
      return candidate;
    }
  }
  cachedBinaryPath = null;
  return null;
}
function buildXrayConfigJson(profile, opts) {
  const streamSettings = {
    network: profile.network,
    security: profile.security
  };
  if (profile.security === "reality") {
    streamSettings.realitySettings = {
      show: false,
      fingerprint: profile.fingerprint || "firefox",
      serverName: profile.sni,
      publicKey: profile.publicKey,
      shortId: profile.shortId,
      spiderX: profile.spiderX || "/"
    };
  } else if (profile.security === "tls") {
    streamSettings.tlsSettings = {
      serverName: profile.sni || profile.server,
      fingerprint: profile.fingerprint || "chrome"
    };
  }
  if (profile.network === "tcp") {
    streamSettings.tcpSettings = {
      header: { type: "none" }
    };
  }
  const userObj = {
    id: profile.uuid,
    encryption: profile.encryption || "none"
  };
  if (profile.flow) {
    userObj.flow = profile.flow;
  }
  const rules = [
    {
      type: "field",
      ip: ["geoip:private", "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
      outboundTag: "direct"
    }
  ];
  if (opts.routeAll) {
    rules.push({
      type: "field",
      network: "tcp,udp",
      outboundTag: "russia-proxy"
    });
  } else {
    rules.push({
      type: "field",
      domain: [
        "domain:wildberries.ru",
        "domain:wb.ru",
        "domain:wbbasket.ru",
        "domain:ozon.ru",
        "domain:ozone.ru",
        "domain:market.yandex.ru",
        "domain:yandex.ru",
        "domain:dns-shop.ru",
        "domain:avito.ru",
        "domain:otzovik.com",
        "domain:irecommend.ru",
        "domain:cian.ru",
        "domain:2gis.ru",
        "domain:profi.ru",
        "domain:hoff.ru",
        "domain:hh.ru",
        "domain:divan.ru",
        "domain:domclick.ru",
        "domain:kwork.ru"
      ],
      outboundTag: "russia-proxy"
    });
  }
  return {
    log: {
      loglevel: "warning"
    },
    inbounds: [
      {
        tag: "socks-in",
        listen: "127.0.0.1",
        port: opts.localSocksPort,
        protocol: "socks",
        settings: {
          auth: "noauth",
          udp: true
        },
        sniffing: {
          enabled: true,
          destOverride: ["http", "tls"]
        }
      },
      {
        tag: "http-in",
        listen: "127.0.0.1",
        port: opts.localHttpPort,
        protocol: "http",
        settings: {
          timeout: 30
        }
      }
    ],
    outbounds: [
      {
        tag: "russia-proxy",
        protocol: "vless",
        settings: {
          vnext: [
            {
              address: profile.server,
              port: profile.port,
              users: [userObj]
            }
          ]
        },
        streamSettings
      },
      {
        tag: "direct",
        protocol: "freedom"
      },
      {
        tag: "block",
        protocol: "blackhole"
      }
    ],
    routing: {
      domainStrategy: "AsIs",
      rules
    }
  };
}
function getGeneratedXrayConfigText() {
  const effective = resolveEffectiveSettings();
  if (!effective) {
    throw new Error("\u041F\u0440\u043E\u043A\u0441\u0438 Xray \u0435\u0449\u0451 \u043D\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D.");
  }
  const profile = parseVlessUri(effective.settings.vless_uri);
  const config = buildXrayConfigJson(profile, {
    localSocksPort: effective.settings.local_socks_port,
    localHttpPort: effective.settings.local_http_port,
    routeAll: effective.settings.route_all
  });
  return JSON.stringify(config, null, 2);
}
function getLocalProxyUrlIfRunning() {
  if (!xrayProcess || xrayProcess.killed) return null;
  const effective = resolveEffectiveSettings();
  if (!effective || !effective.settings.enabled) return null;
  return `http://127.0.0.1:${effective.settings.local_http_port}`;
}
function getXraySummary() {
  const binaryPath = detectXrayBinary();
  const effective = resolveEffectiveSettings();
  if (!effective) {
    return {
      configured: false,
      source: "none",
      enabled: false,
      auto_start: false,
      route_all: false,
      local_socks_port: 10808,
      local_http_port: 10809,
      binary_available: Boolean(binaryPath),
      binary_path: binaryPath,
      state: "unconfigured",
      pid: null,
      uptime_sec: 0,
      last_error: null,
      profile: null,
      updated_at: null
    };
  }
  let profile = null;
  let parseError = null;
  try {
    const p = parseVlessUri(effective.settings.vless_uri);
    profile = {
      remark: p.remark,
      server: p.server,
      port: p.port,
      uuid_masked: maskSecret(p.uuid, 4, 4),
      encryption: p.encryption,
      security: p.security,
      network: p.network,
      fingerprint: p.fingerprint,
      sni: p.sni,
      public_key_masked: maskSecret(p.publicKey, 6, 4),
      short_id: p.shortId,
      spider_x: p.spiderX,
      flow: p.flow,
      support_x25519mlkem768: p.supportMlkem768
    };
  } catch (err) {
    parseError = err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0440\u0430\u0437\u0431\u043E\u0440\u0430 vless://";
  }
  const isRunning = Boolean(xrayProcess && !xrayProcess.killed && xrayProcess.exitCode === null);
  let state = "stopped";
  if (parseError || xrayLastError) state = "error";
  else if (isRunning) state = "running";
  else if (!binaryPath) state = "binary_missing";
  return {
    configured: true,
    source: effective.source,
    enabled: effective.settings.enabled,
    auto_start: effective.settings.auto_start,
    route_all: effective.settings.route_all,
    local_socks_port: effective.settings.local_socks_port,
    local_http_port: effective.settings.local_http_port,
    binary_available: Boolean(binaryPath),
    binary_path: binaryPath,
    state,
    pid: isRunning ? xrayProcess?.pid ?? null : null,
    uptime_sec: isRunning && xrayStartedAt ? Math.floor((Date.now() - xrayStartedAt) / 1e3) : 0,
    last_error: parseError ?? xrayLastError,
    profile,
    updated_at: effective.settings.updated_at
  };
}
function stopXrayProcess() {
  if (xrayProcess) {
    try {
      xrayProcess.kill("SIGTERM");
    } catch {
    }
    xrayProcess = null;
    xrayStartedAt = null;
  }
  xrayLastError = null;
  return getXraySummary();
}
function removeXrayConfigFile() {
  try {
    if (fs2.existsSync(CONFIG_PATH)) {
      fs2.unlinkSync(CONFIG_PATH);
    }
  } catch {
  }
}
async function startXrayProcess() {
  const effective = resolveEffectiveSettings();
  if (!effective) {
    throw new Error("\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u0435 \u0441\u0441\u044B\u043B\u043A\u0443 vless:// \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 Xray.");
  }
  const profile = parseVlessUri(effective.settings.vless_uri);
  const binaryPath = detectXrayBinary();
  if (!binaryPath) {
    xrayLastError = null;
    throw new Error(
      "\u0411\u0438\u043D\u0430\u0440\u043D\u044B\u0439 \u0444\u0430\u0439\u043B xray \u043D\u0435 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D \u0432 \u044D\u0442\u043E\u043C \u043E\u0431\u043B\u0430\u0447\u043D\u043E\u043C \u043A\u043E\u043D\u0442\u0435\u0439\u043D\u0435\u0440\u0435. \u041A\u043E\u043D\u0444\u0438\u0433\u0443\u0440\u0430\u0446\u0438\u044F \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0430 \u0438 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u0430: \u0441\u043A\u0430\u0447\u0430\u0439\u0442\u0435 xray-config.json \u0438 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 Xray \u043D\u0430 \u0441\u0432\u043E\u0451\u043C \u0441\u0435\u0440\u0432\u0435\u0440\u0435/\u041F\u041A."
    );
  }
  stopXrayProcess();
  fs2.mkdirSync(path2.dirname(CONFIG_PATH), { recursive: true });
  const config = buildXrayConfigJson(profile, {
    localSocksPort: effective.settings.local_socks_port,
    localHttpPort: effective.settings.local_http_port,
    routeAll: effective.settings.route_all
  });
  fs2.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), { mode: 384 });
  xrayLastError = null;
  const child = spawn(binaryPath, ["run", "-c", CONFIG_PATH], {
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderrBuf = "";
  child.stderr?.on("data", (chunk) => {
    stderrBuf = (stderrBuf + chunk.toString("utf8")).slice(-600);
  });
  child.on("exit", (code) => {
    if (xrayProcess === child) {
      xrayProcess = null;
      xrayStartedAt = null;
      if (code !== 0 && code !== null) {
        xrayLastError = stderrBuf.trim() || `\u041F\u0440\u043E\u0446\u0435\u0441\u0441 xray \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u043B\u0441\u044F \u0441 \u043A\u043E\u0434\u043E\u043C ${code}.`;
      }
    }
  });
  child.on("error", (err) => {
    if (xrayProcess === child) {
      xrayProcess = null;
      xrayStartedAt = null;
      xrayLastError = err.message;
    }
  });
  xrayProcess = child;
  xrayStartedAt = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 650));
  if (!xrayProcess || xrayProcess.exitCode !== null) {
    throw new Error(xrayLastError || "\u041F\u0440\u043E\u0446\u0435\u0441\u0441 xray \u043D\u0435 \u0441\u043C\u043E\u0433 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u044C\u0441\u044F.");
  }
  return getXraySummary();
}
function autoStartXrayIfConfigured() {
  const effective = resolveEffectiveSettings();
  if (!effective || !effective.settings.enabled || !effective.settings.auto_start) return;
  if (!detectXrayBinary()) {
    console.log("Xray config loaded (xray binary not installed in this container; ready for download/remote run).");
    return;
  }
  startXrayProcess().then((sum) => {
    console.log(`Xray Russia proxy started (PID ${sum.pid}, HTTP 127.0.0.1:${sum.local_http_port}).`);
  }).catch((err) => {
    console.error("Xray auto-start failed:", err instanceof Error ? err.message : err);
  });
}
function probeTcp(host, port, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (ok, message) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, latencyMs: Date.now() - started, message });
    };
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => finish(true, `TCP-\u043F\u043E\u0440\u0442 ${host}:${port} \u043E\u0442\u043A\u0440\u044B\u0442 \u0438 \u043F\u0440\u0438\u043D\u0438\u043C\u0430\u0435\u0442 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F.`));
    socket.on("timeout", () => finish(false, `\u0422\u0430\u0439\u043C\u0430\u0443\u0442 TCP-\u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F \u043A ${host}:${port} (${timeoutMs} \u043C\u0441).`));
    socket.on("error", (err) => finish(false, `\u041E\u0448\u0438\u0431\u043A\u0430 TCP \u043A ${host}:${port}: ${err.message}.`));
  });
}
function probeHttpThroughLocalProxy(localHttpPort, targetUrl, timeoutMs = 6e3) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const req = http.request({
      host: "127.0.0.1",
      port: localHttpPort,
      method: "GET",
      path: targetUrl,
      timeout: timeoutMs,
      headers: {
        Host: new URL(targetUrl).host,
        "User-Agent": "VerdiktXrayProbe/1.0"
      }
    });
    req.on("response", (res) => {
      let body = "";
      res.on("data", (chunk) => {
        if (body.length < 2e3) body += chunk.toString("utf8");
      });
      res.on("end", () => {
        resolve({
          status: res.statusCode ?? 0,
          latencyMs: Date.now() - started,
          body
        });
      });
    });
    req.on("timeout", () => {
      req.destroy(new Error("\u0422\u0430\u0439\u043C\u0430\u0443\u0442 \u0447\u0435\u0440\u0435\u0437 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 Xray HTTP-\u043F\u0440\u043E\u043A\u0441\u0438"));
    });
    req.on("error", reject);
    req.end();
  });
}
async function testXrayConnection() {
  const effective = resolveEffectiveSettings();
  if (!effective) {
    throw new Error("\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u0435 \u0441\u0441\u044B\u043B\u043A\u0443 vless:// \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 Xray.");
  }
  const profile = parseVlessUri(effective.settings.vless_uri);
  const tcp = await probeTcp(profile.server, profile.port, 4500);
  let proxyActive = false;
  let proxyHttpStatus = null;
  let proxyLatencyMs = null;
  let proxyExitInfo = null;
  if (xrayProcess && !xrayProcess.killed && xrayProcess.exitCode === null) {
    try {
      const check = await probeHttpThroughLocalProxy(
        effective.settings.local_http_port,
        "http://ip-api.com/json/?fields=query,country,city",
        6e3
      );
      proxyActive = check.status >= 200 && check.status < 400;
      proxyHttpStatus = check.status;
      proxyLatencyMs = check.latencyMs;
      try {
        const info = JSON.parse(check.body);
        proxyExitInfo = [info.query, info.country, info.city].filter(Boolean).join(" \xB7 ") || null;
      } catch {
        proxyExitInfo = `HTTP ${check.status}`;
      }
    } catch (err) {
      proxyExitInfo = err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0437\u0430\u043F\u0440\u043E\u0441\u0430 \u0447\u0435\u0440\u0435\u0437 \u043F\u0440\u043E\u043A\u0441\u0438";
    }
  }
  return {
    tcp_reachable: tcp.ok,
    tcp_latency_ms: tcp.latencyMs,
    tcp_message: tcp.message,
    proxy_active: proxyActive,
    proxy_http_status: proxyHttpStatus,
    proxy_latency_ms: proxyLatencyMs,
    proxy_exit_info: proxyExitInfo,
    checked_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// server.ts
var app = express();
var PORT = Number(process.env.PORT) || 3e3;
app.use(express.json({ limit: "512kb" }));
var ADMIN_COOKIE = "verdikt_admin";
var ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;
var ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
var ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
var ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || randomBytes(32).toString("hex");
var loginAttempts = /* @__PURE__ */ new Map();
function constantTimeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function getCookie(req, name) {
  const prefix = name + "=";
  return req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length);
}
function createAdminToken(username) {
  const payload = Buffer.from(JSON.stringify({
    username,
    expiresAt: Math.floor(Date.now() / 1e3) + ADMIN_SESSION_TTL_SECONDS
  })).toString("base64url");
  const signature = createHmac("sha256", ADMIN_SESSION_SECRET).update(payload).digest("base64url");
  return payload + "." + signature;
}
function isAdminRequest(req) {
  const token = getCookie(req, ADMIN_COOKIE);
  if (!token) return false;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return false;
  const expected = createHmac("sha256", ADMIN_SESSION_SECRET).update(payload).digest("base64url");
  if (!constantTimeEqual(signature, expected)) return false;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return session.username === ADMIN_USERNAME && typeof session.expiresAt === "number" && session.expiresAt > Math.floor(Date.now() / 1e3);
  } catch {
    return false;
  }
}
function requireAdmin(req, res, next) {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: "\u0422\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u0432\u0445\u043E\u0434 \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430" });
    return;
  }
  next();
}
app.post("/api/admin/auth/login", (req, res) => {
  if (!ADMIN_PASSWORD) {
    res.status(503).json({ error: "\u041F\u0430\u0440\u043E\u043B\u044C \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430 \u043D\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D \u043D\u0430 \u0441\u0435\u0440\u0432\u0435\u0440\u0435. \u0417\u0430\u0434\u0430\u0439\u0442\u0435 ADMIN_PASSWORD \u0432 \u043F\u0435\u0440\u0435\u043C\u0435\u043D\u043D\u044B\u0445 \u043E\u043A\u0440\u0443\u0436\u0435\u043D\u0438\u044F." });
    return;
  }
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const attempt = loginAttempts.get(ip);
  if (attempt && attempt.resetAt > now && attempt.count >= 8) {
    res.status(429).json({ error: "\u0421\u043B\u0438\u0448\u043A\u043E\u043C \u043C\u043D\u043E\u0433\u043E \u043F\u043E\u043F\u044B\u0442\u043E\u043A \u0432\u0445\u043E\u0434\u0430. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u0447\u0435\u0440\u0435\u0437 15 \u043C\u0438\u043D\u0443\u0442." });
    return;
  }
  if (!attempt || attempt.resetAt <= now) loginAttempts.set(ip, { count: 0, resetAt: now + 15 * 60 * 1e3 });
  const body = req.body;
  const username = typeof body.username === "string" ? body.username : "";
  const password = typeof body.password === "string" ? body.password : "";
  const salt = process.env.ADMIN_PASSWORD_SALT || "verdikt-admin-password-v1";
  const usernameOk = constantTimeEqual(username, ADMIN_USERNAME);
  const passwordOk = password.length <= 256 && constantTimeEqual(
    scryptSync(password, salt, 64).toString("hex"),
    scryptSync(ADMIN_PASSWORD, salt, 64).toString("hex")
  );
  if (!usernameOk || !passwordOk) {
    const current = loginAttempts.get(ip);
    current.count += 1;
    res.status(401).json({ error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0439 \u043B\u043E\u0433\u0438\u043D \u0438\u043B\u0438 \u043F\u0430\u0440\u043E\u043B\u044C" });
    return;
  }
  loginAttempts.delete(ip);
  const token = createAdminToken(ADMIN_USERNAME);
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${ADMIN_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ADMIN_SESSION_TTL_SECONDS}${secure}`);
  res.json({ authenticated: true, username: ADMIN_USERNAME });
});
app.post("/api/admin/auth/logout", (_req, res) => {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${ADMIN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
  res.json({ authenticated: false });
});
app.get("/api/admin/auth/me", requireAdmin, (_req, res) => {
  res.json({ authenticated: true, username: ADMIN_USERNAME });
});
app.use("/api/admin", requireAdmin);
app.get("/api/admin/settings", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ settings: getSearchSettings() });
});
app.put("/api/admin/settings", (req, res) => {
  const parsed = searchSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u0441\u0438\u0441\u0442\u0435\u043C\u043D\u044B\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438", details: parsed.error.flatten() });
    return;
  }
  const settings = saveSearchSettings(parsed.data);
  res.setHeader("Cache-Control", "no-store");
  res.json({ settings });
});
var xraySaveSchema = z.object({
  vless_uri: z.string().trim().max(2048).optional(),
  enabled: z.boolean().optional().default(true),
  auto_start: z.boolean().optional().default(true),
  route_all: z.boolean().optional().default(false),
  local_socks_port: z.number().int().min(1024).max(65535).optional().default(10808),
  local_http_port: z.number().int().min(1024).max(65535).optional().default(10809)
});
app.get("/api/admin/xray", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ xray: getXraySummary() });
});
app.put("/api/admin/xray", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const parsed = xraySaveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B Xray", details: parsed.error.flatten() });
    return;
  }
  const existing = getXraySettings();
  const rawUri = parsed.data.vless_uri?.trim() || existing?.vless_uri || process.env.XRAY_VLESS_URI?.trim() || "";
  if (!rawUri) {
    res.status(400).json({ error: "\u0412\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u0441\u0441\u044B\u043B\u043A\u0443 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F vless://..." });
    return;
  }
  if (parsed.data.local_socks_port === parsed.data.local_http_port) {
    res.status(400).json({ error: "\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0435 \u043F\u043E\u0440\u0442\u044B SOCKS5 \u0438 HTTP \u0434\u043E\u043B\u0436\u043D\u044B \u043E\u0442\u043B\u0438\u0447\u0430\u0442\u044C\u0441\u044F." });
    return;
  }
  try {
    parseVlessUri(rawUri);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F \u0441\u0441\u044B\u043B\u043A\u0430 vless://" });
    return;
  }
  saveXraySettings({
    vless_uri: rawUri,
    enabled: parsed.data.enabled,
    auto_start: parsed.data.auto_start,
    route_all: parsed.data.route_all,
    local_socks_port: parsed.data.local_socks_port,
    local_http_port: parsed.data.local_http_port
  });
  res.json({ xray: getXraySummary() });
});
app.delete("/api/admin/xray", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  stopXrayProcess();
  deleteXraySettings();
  removeXrayConfigFile();
  res.json({ xray: getXraySummary() });
});
app.post("/api/admin/xray/start", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const xray = await startXrayProcess();
    res.json({ xray });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u044C Xray",
      xray: getXraySummary()
    });
  }
});
app.post("/api/admin/xray/stop", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ xray: stopXrayProcess() });
});
app.post("/api/admin/xray/test", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const result = await testXrayConnection();
    res.json({ result, xray: getXraySummary() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0441\u043E\u0435\u0434\u0438\u043D\u0435\u043D\u0438\u044F" });
  }
});
app.get("/api/admin/xray/config", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const configText = getGeneratedXrayConfigText();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="xray-config.json"');
    res.send(configText);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\u041A\u043E\u043D\u0444\u0438\u0433\u0443\u0440\u0430\u0446\u0438\u044F Xray \u043D\u0435 \u0441\u043E\u0437\u0434\u0430\u043D\u0430" });
  }
});
var scheduleCreateSchema = z.object({
  category_id: z.string().trim().min(1).max(40),
  query: z.string().trim().min(2).max(200),
  interval_minutes: z.number().int().min(15).max(10080).default(360),
  enabled: z.boolean().optional().default(true)
});
var scheduleUpdateSchema = z.object({
  category_id: z.string().trim().min(1).max(40).optional(),
  query: z.string().trim().min(2).max(200).optional(),
  interval_minutes: z.number().int().min(15).max(10080).optional(),
  enabled: z.boolean().optional()
});
app.get("/api/admin/audit", (_req, res) => {
  res.json({
    results: getLatestAuditLogs(),
    gemini_cooldown_sec: getGeminiCooldownSecondsLeft(),
    db: getDatabaseStats()
  });
});
app.post("/api/admin/audit/run", async (_req, res) => {
  try {
    const results = await runLiveStoreAudit();
    res.json({
      results,
      gemini_cooldown_sec: getGeminiCooldownSecondsLeft(),
      db: getDatabaseStats()
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0430\u0443\u0434\u0438\u0442\u0430 \u043F\u043B\u043E\u0449\u0430\u0434\u043E\u043A" });
  }
});
app.get("/api/admin/db-stats", (_req, res) => {
  res.json({ db: getDatabaseStats(), gemini_cooldown_sec: getGeminiCooldownSecondsLeft() });
});
app.post("/api/admin/db-checkpoint", (_req, res) => {
  res.json({ db: checkpointDatabase() });
});
app.post("/api/admin/cache/clear", (_req, res) => {
  const cleared = clearSearchCache();
  res.json({ cleared, db: getDatabaseStats() });
});
app.get("/api/admin/schedules", (_req, res) => {
  res.json({ tasks: listScheduledTasks() });
});
app.post("/api/admin/schedules", (req, res) => {
  const parsed = scheduleCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0437\u0430\u0434\u0430\u0447\u0438", details: parsed.error.flatten() });
    return;
  }
  try {
    const task = createScheduledTask(parsed.data);
    res.status(201).json({ task });
  } catch {
    res.status(400).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0437\u0434\u0430\u0442\u044C \u0437\u0430\u0434\u0430\u0447\u0443 (\u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u0443\u044E \u043A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u044E)" });
  }
});
app.patch("/api/admin/schedules/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u0437\u0430\u0434\u0430\u0447\u0438" });
    return;
  }
  const parsed = scheduleUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u043E\u043B\u044F \u0437\u0430\u0434\u0430\u0447\u0438" });
    return;
  }
  const task = updateScheduledTask(id, parsed.data);
  if (!task) {
    res.status(404).json({ error: "\u0417\u0430\u0434\u0430\u0447\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
    return;
  }
  res.json({ task });
});
app.delete("/api/admin/schedules/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u0437\u0430\u0434\u0430\u0447\u0438" });
    return;
  }
  const ok = deleteScheduledTask(id);
  if (!ok) {
    res.status(404).json({ error: "\u0417\u0430\u0434\u0430\u0447\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
    return;
  }
  res.json({ deleted: true });
});
app.post("/api/admin/schedules/:id/run", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u0437\u0430\u0434\u0430\u0447\u0438" });
    return;
  }
  const outcome = await executeScheduledTaskById(id);
  res.json({ outcome, tasks: listScheduledTasks(), db: getDatabaseStats() });
});
var wbAdapter2 = new WildberriesAdapter();
var ozonAdapter = new OzonAdapter();
var ymAdapter2 = new YandexMarketAdapter();
var dnsAdapter = new DnsAdapter();
var mvideoAdapter = new MvideoAdapter();
var citilinkAdapter = new CitilinkAdapter();
var compareSchema = z.object({
  query: z.string().trim().min(2, "\u0412\u0432\u0435\u0434\u0438\u0442\u0435 \u043C\u0438\u043D\u0438\u043C\u0443\u043C 2 \u0441\u0438\u043C\u0432\u043E\u043B\u0430, \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0442\u043E\u0432\u0430\u0440\u0430 \u0438\u043B\u0438 \u0430\u0440\u0442\u0438\u043A\u0443\u043B WB").max(600),
  category_id: z.string().trim().min(1).max(40).optional().default("products"),
  limit: z.number().int().min(1).max(20).optional().default(10),
  marketplaces: z.array(z.string().min(1).max(60)).optional(),
  dest: z.number().int().min(-99999999).max(99999999).optional().default(-1257786),
  weights: z.object({
    price: z.number().min(0).max(100),
    rating: z.number().min(0).max(100),
    delivery: z.number().min(0).max(100)
  }).optional().default({ price: 50, rating: 30, delivery: 20 }),
  min_similarity: z.number().min(0).max(100).optional().default(20)
});
var rescoreSchema = z.object({
  weights: z.object({
    price: z.number().min(0).max(100),
    rating: z.number().min(0).max(100),
    delivery: z.number().min(0).max(100)
  })
});
var searchSettingsSchema = z.object({
  dest: z.number().int().min(-99999999).max(99999999),
  minSimilarity: z.number().min(0).max(90),
  limit: z.number().int().min(4).max(16),
  weights: z.object({
    price: z.number().min(0).max(100),
    rating: z.number().min(0).max(100),
    delivery: z.number().min(0).max(100)
  })
});
var reviewCheckSchema = z.object({
  text: z.string().trim().min(15, "\u0412\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u043C\u0438\u043D\u0438\u043C\u0443\u043C 15 \u0441\u0438\u043C\u0432\u043E\u043B\u043E\u0432 \u0442\u0435\u043A\u0441\u0442\u0430 \u043E\u0442\u0437\u044B\u0432\u0430").max(5e3),
  product_context: z.string().trim().max(200).optional()
});
var categoryCreateSchema = z.object({
  id: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{2,32}$/, "ID \u0434\u043E\u043B\u0436\u0435\u043D \u0441\u043E\u0441\u0442\u043E\u044F\u0442\u044C \u0438\u0437 \u043B\u0430\u0442\u0438\u043D\u0441\u043A\u0438\u0445 \u0431\u0443\u043A\u0432, \u0446\u0438\u0444\u0440 \u0438\u043B\u0438 _ (2-32 \u0441\u0438\u043C\u0432\u043E\u043B\u0430)"),
  name: z.string().trim().min(2).max(48),
  description: z.string().trim().max(200).optional().default(""),
  accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default("#005BFF")
});
var safeUrlTemplate = z.string().trim().max(300).refine((val) => {
  if (!val) return true;
  try {
    const sample = val.replaceAll("{query}", "test");
    const u = new URL(sample);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}, "\u0428\u0430\u0431\u043B\u043E\u043D \u0441\u0441\u044B\u043B\u043A\u0438 \u0434\u043E\u043B\u0436\u0435\u043D \u043D\u0430\u0447\u0438\u043D\u0430\u0442\u044C\u0441\u044F \u0441 https:// \u0438\u043B\u0438 http://");
var sourceCreateSchema = z.object({
  name: z.string().trim().min(2).max(60),
  domain: z.string().trim().min(3).max(120),
  category_id: z.string().trim().min(1).max(40),
  source_type: z.enum(["marketplace", "reviews", "classifier", "aggregator"]).default("marketplace"),
  parser_mode: z.enum(["gemini_search", "wb_direct", "playwright", "http_json", "api"]).default("gemini_search"),
  brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#005BFF"),
  search_url_template: safeUrlTemplate.optional().default(""),
  priority: z.number().int().min(1).max(10).optional().default(7),
  enabled: z.boolean().optional().default(true),
  notes: z.string().trim().max(240).optional().default("")
});
var sourceUpdateSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  domain: z.string().trim().min(3).max(120).optional(),
  category_id: z.string().trim().min(1).max(40).optional(),
  source_type: z.enum(["marketplace", "reviews", "classifier", "aggregator"]).optional(),
  parser_mode: z.enum(["gemini_search", "wb_direct", "playwright", "http_json", "api"]).optional(),
  brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  search_url_template: safeUrlTemplate.optional(),
  priority: z.number().int().min(1).max(10).optional(),
  enabled: z.boolean().optional(),
  notes: z.string().trim().max(240).optional()
});
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", db: path3.basename(getDbPath()), mode: "live_verdikt" });
});
app.get("/api/image-proxy", async (req, res) => {
  const rawUrl = typeof req.query.url === "string" ? req.query.url : "";
  if (!rawUrl || !isAllowedImageUrl(rawUrl)) {
    res.status(400).send("Disallowed image host");
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5e3);
  try {
    const upstream = await fetch(rawUrl, {
      signal: controller.signal,
      redirect: "manual",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"
      }
    });
    clearTimeout(timer);
    if (!upstream.ok) {
      res.status(upstream.status === 404 ? 404 : 502).send("Image unavailable");
      return;
    }
    const contentType = upstream.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("image/")) {
      res.status(415).send("Non-image response");
      return;
    }
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  } catch {
    clearTimeout(timer);
    res.status(504).send("Image proxy timeout");
  }
});
function normalizeDomain(value) {
  let domain = value.trim();
  if (domain.startsWith("https://")) domain = domain.slice(8);
  else if (domain.startsWith("http://")) domain = domain.slice(7);
  while (domain.endsWith("/")) domain = domain.slice(0, -1);
  return domain;
}
app.get("/api/categories", (_req, res) => {
  res.json({ categories: listCategories() });
});
app.get("/api/sources", (req, res) => {
  const cat = typeof req.query.category_id === "string" && req.query.category_id.trim() ? req.query.category_id.trim() : void 0;
  res.json({ sources: listSources(cat).filter((source) => source.enabled) });
});
app.get("/api/admin/categories", (_req, res) => {
  res.json({ categories: listCategories(true) });
});
app.patch("/api/admin/categories/:id", (req, res) => {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u0423\u043A\u0430\u0436\u0438\u0442\u0435 \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435 \u043F\u043E\u043A\u0430\u0437\u0430 \u043A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u0438" });
    return;
  }
  const updated = updateCategoryVisibility(req.params.id, parsed.data.enabled);
  if (!updated) {
    res.status(404).json({ error: "\u041A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u044F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
    return;
  }
  res.json({ category: updated });
});
app.post("/api/admin/categories", (req, res) => {
  const parsed = categoryCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u043A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u0438", details: parsed.error.flatten() });
    return;
  }
  try {
    const created = createCategory(parsed.data);
    res.status(201).json({ category: created });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error && err.message.includes("UNIQUE") ? "\u041A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u044F \u0441 \u0442\u0430\u043A\u0438\u043C ID \u0443\u0436\u0435 \u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0443\u0435\u0442" : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u044F \u043A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u0438"
    });
  }
});
app.delete("/api/admin/categories/:id", (req, res) => {
  const ok = deleteCategory(req.params.id);
  if (!ok) {
    res.status(400).json({ error: "\u0411\u0430\u0437\u043E\u0432\u0443\u044E \u043A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u044E \u043D\u0435\u043B\u044C\u0437\u044F \u0443\u0434\u0430\u043B\u0438\u0442\u044C \u0438\u043B\u0438 \u043E\u043D\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
    return;
  }
  res.json({ deleted: true });
});
app.get("/api/admin/sources", (req, res) => {
  const cat = typeof req.query.category_id === "string" && req.query.category_id.trim() ? req.query.category_id.trim() : void 0;
  res.json({ sources: listSources(cat) });
});
app.post("/api/admin/sources", (req, res) => {
  const parsed = sourceCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u043E\u043B\u044F \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0438", details: parsed.error.flatten() });
    return;
  }
  try {
    const created = createSource({
      name: parsed.data.name,
      domain: normalizeDomain(parsed.data.domain),
      category_id: parsed.data.category_id,
      source_type: parsed.data.source_type,
      parser_mode: parsed.data.parser_mode,
      brand_color: parsed.data.brand_color,
      search_url_template: parsed.data.search_url_template,
      priority: parsed.data.priority,
      enabled: parsed.data.enabled,
      notes: parsed.data.notes
    });
    res.status(201).json({ source: created });
  } catch {
    res.status(400).json({ error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0434\u043E\u0431\u0430\u0432\u0438\u0442\u044C \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0443 (\u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u0443\u044E \u043A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u044E)" });
  }
});
app.patch("/api/admin/sources/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0438" });
    return;
  }
  const parsed = sourceUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u043E\u043B\u044F \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F", details: parsed.error.flatten() });
    return;
  }
  const patch = { ...parsed.data };
  if (patch.domain) patch.domain = normalizeDomain(patch.domain);
  const updated = updateSource(id, patch);
  if (!updated) {
    res.status(404).json({ error: "\u041F\u043B\u043E\u0449\u0430\u0434\u043A\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
    return;
  }
  res.json({ source: updated });
});
app.delete("/api/admin/sources/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 ID \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0438" });
    return;
  }
  const ok = deleteSource(id);
  if (!ok) {
    res.status(404).json({ error: "\u041F\u043B\u043E\u0449\u0430\u0434\u043A\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
    return;
  }
  res.json({ deleted: true });
});
app.post("/api/review-check", async (req, res) => {
  const parsed = reviewCheckSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u0412\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u0442\u0435\u043A\u0441\u0442 \u043E\u0442\u0437\u044B\u0432\u0430 (\u043C\u0438\u043D\u0438\u043C\u0443\u043C 15 \u0441\u0438\u043C\u0432\u043E\u043B\u043E\u0432)" });
    return;
  }
  try {
    const result = await analyzeReviewText({
      text: parsed.data.text,
      productContext: parsed.data.product_context
    });
    res.json(result);
  } catch (err) {
    console.error("Review check error:", err);
    res.status(502).json({
      error: err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0430\u043D\u0430\u043B\u0438\u0437\u0430 \u043E\u0442\u0437\u044B\u0432\u0430"
    });
  }
});
app.post("/api/compare", async (req, res) => {
  const parsed = compareSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "\u041E\u0448\u0438\u0431\u043A\u0430 \u0432\u0430\u043B\u0438\u0434\u0430\u0446\u0438\u0438 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u043E\u0432 \u0437\u0430\u043F\u0440\u043E\u0441\u0430",
      details: parsed.error.flatten().fieldErrors
    });
    return;
  }
  const savedSettings = getSearchSettings();
  const input = {
    ...parsed.data,
    dest: savedSettings.dest,
    min_similarity: savedSettings.minSimilarity,
    limit: savedSettings.limit,
    weights: savedSettings.weights
  };
  const categories = listCategories();
  if (!categories.some((category2) => category2.id === input.category_id)) {
    res.status(400).json({ error: "\u042D\u0442\u0430 \u043A\u0430\u0442\u0435\u0433\u043E\u0440\u0438\u044F \u0441\u0435\u0439\u0447\u0430\u0441 \u0441\u043A\u0440\u044B\u0442\u0430 \u0438\u043B\u0438 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u0430 \u0434\u043B\u044F \u043F\u043E\u0438\u0441\u043A\u0430" });
    return;
  }
  const category = categories.find((c) => c.id === input.category_id) ?? categories[0] ?? {
    id: "products",
    name: "\u0422\u043E\u0432\u0430\u0440\u044B",
    description: "\u041C\u0430\u0440\u043A\u0435\u0442\u043F\u043B\u0435\u0439\u0441\u044B \u0438 \u043C\u0430\u0433\u0430\u0437\u0438\u043D\u044B",
    accent_color: "#005BFF",
    sort_order: 1,
    is_default: true,
    enabled: true
  };
  const enabledSources = listSources(category.id).filter((s) => s.enabled);
  const cityLabel = findRegionByDest(input.dest)?.city ?? `\u0420\u043E\u0441\u0441\u0438\u044F (dest ${input.dest})`;
  const internalProxyUrl = getLocalProxyUrlIfRunning() ?? void 0;
  const isDomainEnabled = (needle) => enabledSources.some((s) => s.domain.toLowerCase().includes(needle.toLowerCase()));
  const directWbSkus = extractWbSkus(input.query);
  let allOffers = [];
  const adapterStatuses = [];
  let verdict = null;
  let reviewInsights = [];
  let groundedSources = [];
  let cacheTtl = 0;
  const enabledDomainsFingerprint = enabledSources.map((s) => s.domain.toLowerCase().replace(/^www\./, "")).sort().join(",");
  const cacheKey = `${category.id}::${input.dest}::${enabledDomainsFingerprint}::${input.query.trim().toLowerCase()}`;
  if (directWbSkus.length > 0) {
    const wbResult = await wbAdapter2.search({
      query: input.query,
      limit: input.limit,
      dest: input.dest,
      proxyUrl: process.env.SCRAPER_PROXY_URL,
      internalProxyUrl,
      timeoutMs: 6500
    });
    allOffers = deduplicateOffers(wbResult.offers);
    adapterStatuses.push({ ...wbResult.status, enabled_in_registry: isDomainEnabled("wildberries") });
    if (allOffers.length > 0) {
      const sortedByPrice = [...allOffers].filter((o) => o.price > 0).sort((a, b) => a.price - b.price);
      verdict = {
        headline: `\u041F\u0440\u044F\u043C\u043E\u0439 \u0440\u0430\u0437\u0431\u043E\u0440 ${allOffers.length} \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A Wildberries \u0441 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u043C\u0438 \u0444\u043E\u0442\u043E \u0438 \u0438\u0441\u0442\u043E\u0440\u0438\u0435\u0439 \u0446\u0435\u043D.`,
        best_overall: sortedByPrice.length > 0 ? `\u0421\u0430\u043C\u044B\u0439 \u0432\u044B\u0433\u043E\u0434\u043D\u044B\u0439 \u0432\u0430\u0440\u0438\u0430\u043D\u0442 \u043F\u043E \u043D\u0430\u0439\u0434\u0435\u043D\u043D\u043E\u0439 \u0446\u0435\u043D\u0435: ${sortedByPrice[0].title} (${sortedByPrice[0].price.toLocaleString("ru-RU")} \u20BD, SKU ${sortedByPrice[0].sku}).` : "\u041A\u0430\u0440\u0442\u043E\u0447\u043A\u0438 \u0438 \u0444\u043E\u0442\u043E\u0433\u0440\u0430\u0444\u0438\u0438 \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u044B; \u043D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0418\u0441\u0442\u043E\u0440\u0438\u044F\xBB \u0434\u043B\u044F \u043F\u0440\u043E\u0441\u043C\u043E\u0442\u0440\u0430 \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0438 \u0446\u0435\u043D.",
        cheapest_note: sortedByPrice.length > 0 ? `\u041C\u0438\u043D\u0438\u043C\u0443\u043C: ${sortedByPrice[0].price.toLocaleString("ru-RU")} \u20BD.` : "\u0422\u043E\u0447\u043D\u0430\u044F \u0446\u0435\u043D\u0430 \u043D\u0435 \u043E\u0442\u0434\u0430\u043D\u0430 API \u0434\u043B\u044F \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u043E\u0433\u043E SKU.",
        quality_note: "\u041D\u0430\u0432\u0435\u0434\u0438\u0442\u0435 \u043D\u0430 \u043C\u0438\u043D\u0438\u0430\u0442\u044E\u0440\u0443 \u0434\u043B\u044F \u0443\u0432\u0435\u043B\u0438\u0447\u0435\u043D\u043D\u043E\u0433\u043E \u0444\u043E\u0442\u043E \u043A\u0430\u0440\u0442\u043E\u0447\u043A\u0438 \u0438\u043B\u0438 \u0432\u0432\u0435\u0434\u0438\u0442\u0435 \u0442\u0435\u043A\u0441\u0442\u043E\u0432\u044B\u0439 \u0437\u0430\u043F\u0440\u043E\u0441 \u0434\u043B\u044F \u043F\u043E\u0438\u0441\u043A\u0430 \u0441\u0440\u0430\u0437\u0443 \u043F\u043E \u0432\u0441\u0435\u043C \u043F\u043B\u043E\u0449\u0430\u0434\u043A\u0430\u043C \u0438 \u043E\u0442\u0437\u043E\u0432\u0438\u043A\u0430\u043C.",
        fake_reviews_alert: "\u0414\u043B\u044F \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u043E\u0439 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u043E\u0442\u0437\u044B\u0432\u043E\u0432 \u043D\u0430 \u043D\u0430\u043A\u0440\u0443\u0442\u043A\u0443 \u0432\u0432\u0435\u0434\u0438\u0442\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0442\u043E\u0432\u0430\u0440\u0430 \u0442\u0435\u043A\u0441\u0442\u043E\u043C \u2014 \u043F\u043E\u0434\u0442\u044F\u043D\u0443\u0442\u0441\u044F \u041E\u0442\u0437\u043E\u0432\u0438\u043A \u0438 Irecommend.",
        key_takeaways: allOffers.slice(0, 3).map((o) => `${o.title.slice(0, 56)} \u2014 ${o.price > 0 ? `${o.price.toLocaleString("ru-RU")} \u20BD` : "\u0446\u0435\u043D\u0430 \u0443\u0442\u043E\u0447\u043D\u044F\u0435\u0442\u0441\u044F"}`)
      };
    }
  } else {
    const cached = getCachedSearch(cacheKey);
    if (cached) {
      res.json({
        ...cached,
        adapter_statuses: cached.adapter_statuses.map((s) => ({
          ...s,
          message: `[\u0418\u0437 \u043A\u044D\u0448\u0430 SQLite] ${s.message}`
        }))
      });
      return;
    }
    let geminiErrorMsg = null;
    let geminiStatusCode = 502;
    let geminiSucceededWithData = false;
    let groundedCoverage = {};
    const cooldownLeft = getGeminiCooldownSecondsLeft();
    const directOffersBucket = [];
    const groundedOffersBucket = [];
    const parallelTasks = [];
    const runDirectOfferAdapter = (adapter, timeoutMs, perAdapterLimit) => {
      parallelTasks.push(
        (async () => {
          const result = await adapter.search({
            query: input.query,
            limit: perAdapterLimit,
            dest: input.dest,
            proxyUrl: process.env.SCRAPER_PROXY_URL,
            internalProxyUrl,
            timeoutMs
          });
          directOffersBucket.push(...result.offers);
          adapterStatuses.push({ ...result.status, enabled_in_registry: true });
        })()
      );
    };
    const isRetailCategory = category.id === "products" || category.id === "furniture";
    if (isDomainEnabled("wildberries") && isRetailCategory) {
      runDirectOfferAdapter(wbAdapter2, 5500, Math.min(8, input.limit));
    }
    if (isDomainEnabled("ozon") && isRetailCategory) {
      runDirectOfferAdapter(ozonAdapter, 4500, Math.min(8, input.limit));
    }
    if (isDomainEnabled("market.yandex.ru") && isRetailCategory) {
      runDirectOfferAdapter(ymAdapter2, 6500, Math.min(8, input.limit));
    }
    if (isDomainEnabled("dns-shop.ru") && category.id === "products") {
      runDirectOfferAdapter(dnsAdapter, 4500, Math.min(6, input.limit));
    }
    if (isDomainEnabled("mvideo.ru") && category.id === "products") {
      runDirectOfferAdapter(mvideoAdapter, 4500, Math.min(6, input.limit));
    }
    if (isDomainEnabled("citilink.ru") && category.id === "products") {
      runDirectOfferAdapter(citilinkAdapter, 4500, Math.min(6, input.limit));
    }
    if (isDomainEnabled("otzovik")) {
      parallelTasks.push(
        (async () => {
          const otz = await searchOtzovikReviews(input.query, 5, 5500);
          reviewInsights.push(...otz.insights);
          groundedSources.push(...otz.insights.map((r) => ({ url: r.url, title: r.source_name })));
          adapterStatuses.push({ ...otz.status, enabled_in_registry: true });
        })()
      );
    }
    if (cooldownLeft > 0) {
      geminiStatusCode = 429;
      geminiErrorMsg = `\u041B\u0438\u043C\u0438\u0442 Gemini Search \u043D\u0430 \u043F\u0430\u0443\u0437\u0435 (${cooldownLeft} \u0441\u0435\u043A). \u041F\u043E\u043A\u0430\u0437\u0430\u043D\u044B \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435 \u043F\u0440\u044F\u043C\u044B\u0445 \u043F\u0430\u0440\u0441\u0435\u0440\u043E\u0432 \u0431\u0435\u0437 \u043A\u0432\u043E\u0442\u044B.`;
      adapterStatuses.push({
        marketplace: "gemini_search",
        label: "\u0416\u0438\u0432\u043E\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A (Google Search)",
        state: "antibot_blocked",
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: 0,
        http_status: 429,
        message: geminiErrorMsg,
        checked_at: (/* @__PURE__ */ new Date()).toISOString(),
        endpoint_hint: "Google Search Grounding (cooldown)",
        proxy_used: false,
        started: false,
        response_received: false,
        blocked_by_antibot: true,
        timed_out: false,
        runtime_available: true,
        error_reason: `\u041F\u0430\u0443\u0437\u0430 \u043A\u0432\u043E\u0442\u044B 429 (${cooldownLeft} \u0441\u0435\u043A).`,
        enabled_in_registry: true
      });
    } else {
      parallelTasks.push(
        (async () => {
          const geminiStarted = Date.now();
          let timeoutId = null;
          try {
            const searchPromise = runGroundedMetaSearch({
              query: input.query,
              category,
              city: cityLabel,
              sources: enabledSources,
              limit: Math.max(10, input.limit)
            });
            searchPromise.catch(() => {
            });
            const timeoutPromise = new Promise((_, reject) => {
              timeoutId = setTimeout(() => {
                reject(new Error("\u0422\u0430\u0439\u043C\u0430\u0443\u0442 \u043E\u0436\u0438\u0434\u0430\u043D\u0438\u044F Gemini Search (14 \u0441\u0435\u043A \u2014 \u0432\u043E\u0437\u043C\u043E\u0436\u043D\u043E \u043F\u043E\u0432\u0442\u043E\u0440 429 \u043D\u0430 \u0441\u0442\u043E\u0440\u043E\u043D\u0435 API)."));
              }, 14e3);
            });
            const webResult = await Promise.race([searchPromise, timeoutPromise]);
            if (timeoutId) clearTimeout(timeoutId);
            groundedOffersBucket.push(...webResult.offers);
            groundedCoverage = webResult.coverageByMarketplace;
            reviewInsights.push(...webResult.reviewInsights);
            groundedSources.push(...webResult.groundedSources);
            if (webResult.verdict) verdict = webResult.verdict;
            adapterStatuses.push({ ...webResult.status, enabled_in_registry: true });
            geminiSucceededWithData = webResult.offers.length > 0 || webResult.reviewInsights.length > 0;
          } catch (err) {
            if (timeoutId) clearTimeout(timeoutId);
            const geminiLatency = Date.now() - geminiStarted;
            const rawMsg = err instanceof Error ? err.message : "\u041E\u0448\u0438\u0431\u043A\u0430 \u0436\u0438\u0432\u043E\u0433\u043E \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A\u0430";
            const isTimeout = rawMsg.toLowerCase().includes("\u0442\u0430\u0439\u043C\u0430\u0443\u0442") || rawMsg.toLowerCase().includes("timeout") || rawMsg.toLowerCase().includes("abort");
            const isQuota = rawMsg.includes("429") || rawMsg.toLowerCase().includes("quota") || rawMsg.toLowerCase().includes("rate limit");
            geminiStatusCode = isQuota ? 429 : isTimeout ? 504 : 502;
            geminiErrorMsg = isQuota ? "\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D \u0432\u0440\u0435\u043C\u0435\u043D\u043D\u044B\u0439 \u043B\u0438\u043C\u0438\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 \u043A Gemini Search (429). \u041F\u0440\u044F\u043C\u044B\u0435 \u043F\u0430\u0440\u0441\u0435\u0440\u044B \u0440\u0430\u0431\u043E\u0442\u0430\u044E\u0442 \u043D\u0435\u0437\u0430\u0432\u0438\u0441\u0438\u043C\u043E \u043E\u0442 \u043A\u0432\u043E\u0442\u044B \u0418\u0418." : rawMsg;
            adapterStatuses.push({
              marketplace: "gemini_search",
              label: "\u0416\u0438\u0432\u043E\u0439 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A (Google Search)",
              state: isQuota ? "antibot_blocked" : isTimeout ? "timeout" : "error",
              offers_count: 0,
              live_offers_count: 0,
              latency_ms: geminiLatency,
              http_status: isTimeout ? null : geminiStatusCode,
              message: geminiErrorMsg,
              checked_at: (/* @__PURE__ */ new Date()).toISOString(),
              endpoint_hint: "Google Search Grounding",
              proxy_used: false,
              started: true,
              response_received: false,
              blocked_by_antibot: isQuota,
              timed_out: isTimeout,
              runtime_available: true,
              error_reason: geminiErrorMsg,
              enabled_in_registry: true
            });
          }
        })()
      );
    }
    await Promise.allSettled(parallelTasks);
    for (let i = 0; i < adapterStatuses.length; i += 1) {
      const st = adapterStatuses[i];
      if (st.marketplace === "gemini_search" || st.marketplace === "otzovik") continue;
      const groundedCount = groundedCoverage[st.marketplace] ?? 0;
      if (st.offers_count === 0 && groundedCount > 0) {
        adapterStatuses[i] = {
          ...st,
          offers_count: groundedCount,
          message: `${st.message} \u0427\u0435\u0440\u0435\u0437 \u043C\u0435\u0442\u0430\u043F\u043E\u0438\u0441\u043A \u043D\u0430\u0439\u0434\u0435\u043D\u043E ${groundedCount} \u043F\u0440\u0435\u0434\u043B.`
        };
      }
    }
    adapterStatuses.sort((a, b) => {
      if (a.marketplace === "gemini_search") return 1;
      if (b.marketplace === "gemini_search") return -1;
      if (a.offers_count !== b.offers_count) return b.offers_count - a.offers_count;
      return a.label.localeCompare(b.label, "ru");
    });
    allOffers = deduplicateOffers([...directOffersBucket, ...groundedOffersBucket]);
    const seenRevUrls = /* @__PURE__ */ new Set();
    const dedupReviews = [];
    for (const r of reviewInsights) {
      const key = normalizeOfferUrl(r.url);
      if (!seenRevUrls.has(key)) {
        seenRevUrls.add(key);
        dedupReviews.push(r);
      }
    }
    reviewInsights = dedupReviews;
    const seenSrcUrls = /* @__PURE__ */ new Set();
    const dedupSources = [];
    for (const g of groundedSources) {
      const key = normalizeOfferUrl(g.url);
      if (!seenSrcUrls.has(key)) {
        seenSrcUrls.add(key);
        dedupSources.push(g);
      }
    }
    groundedSources = dedupSources;
    if (allOffers.length === 0 && reviewInsights.length === 0 && geminiErrorMsg) {
      res.status(geminiStatusCode).json({
        error: `${geminiErrorMsg} \u041F\u043E\u0434\u043E\u0436\u0434\u0438\u0442\u0435 30\u201360 \u0441\u0435\u043A\u0443\u043D\u0434 \u0438\u043B\u0438 \u0432\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u043F\u0440\u044F\u043C\u043E\u0439 \u0430\u0440\u0442\u0438\u043A\u0443\u043B/\u0441\u0441\u044B\u043B\u043A\u0443 Wildberries (\u043D\u0430\u043F\u0440\u0438\u043C\u0435\u0440: 211695539).`,
        adapter_statuses: adapterStatuses
      });
      return;
    }
    if (!verdict) {
      verdict = buildDeterministicVerdict({
        query: input.query,
        offers: allOffers,
        reviewInsights,
        note: geminiErrorMsg ? "\u043F\u0440\u044F\u043C\u044B\u0435 \u043F\u0430\u0440\u0441\u0435\u0440\u044B (\u043A\u0432\u043E\u0442\u0430 \u0418\u0418 429)" : void 0
      });
    }
    const distinctStoresCount = new Set(allOffers.map((o) => o.marketplace)).size;
    cacheTtl = geminiSucceededWithData && distinctStoresCount >= 2 ? 360 : allOffers.length > 0 ? 30 : 0;
  }
  const capturedAt = (/* @__PURE__ */ new Date()).toISOString();
  const bypassSimilarity = directWbSkus.length > 0 || category.id !== "products";
  const { scored, filteredOutCount, weightsNormalized } = scoreOffers(
    allOffers,
    input.query,
    input.weights,
    input.min_similarity,
    capturedAt,
    bypassSimilarity
  );
  const externalHistory = allOffers.filter((o) => o.price_history && o.price_history.length > 0).map((o) => ({
    marketplace: o.marketplace,
    sku: o.sku,
    points: o.price_history ?? []
  }));
  const usedPlatforms = Array.from(new Set(scored.map((o) => o.marketplace)));
  let runId = 0;
  let createdAt = capturedAt;
  if (scored.length > 0 || reviewInsights.length > 0) {
    const saved = saveSearchRun({
      query: input.query,
      categoryId: category.id,
      limit: input.limit,
      marketplaces: usedPlatforms.length > 0 ? usedPlatforms : enabledSources.map((s) => s.domain),
      adapterStatuses,
      verdict,
      reviewInsights,
      groundedSources,
      dest: input.dest,
      minSimilarity: input.min_similarity,
      weights: weightsNormalized,
      offers: scored,
      externalHistory,
      createdAt: capturedAt
    });
    runId = saved.runId;
    createdAt = saved.createdAt;
  }
  const responsePayload = {
    run_id: runId,
    query: input.query,
    category_id: category.id,
    dest: input.dest,
    min_similarity: input.min_similarity,
    marketplaces: usedPlatforms,
    weights_normalized: weightsNormalized,
    offers: scored,
    filtered_out_count: filteredOutCount,
    adapter_statuses: adapterStatuses,
    verdict,
    review_insights: reviewInsights,
    grounded_sources: groundedSources,
    created_at: createdAt
  };
  if (directWbSkus.length === 0 && cacheTtl > 0 && (scored.length > 0 || reviewInsights.length > 0)) {
    setCachedSearch(cacheKey, category.id, input.query.trim(), responsePayload, cacheTtl);
  }
  res.json(responsePayload);
});
app.get("/api/history/:marketplace/:sku", (req, res) => {
  const mp = req.params.marketplace;
  const sku = req.params.sku;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mp) || !/^[a-zA-Z0-9_.-]{1,80}$/.test(sku)) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0438\u0441\u0442\u043E\u0440\u0438\u0438" });
    return;
  }
  const history = getSkuHistory(mp, sku);
  if (!history) {
    res.status(404).json({ error: "\u0418\u0441\u0442\u043E\u0440\u0438\u044F \u0434\u043B\u044F \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u043E\u0433\u043E \u043F\u0440\u0435\u0434\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430" });
    return;
  }
  res.json(history);
});
app.get("/api/runs", (req, res) => {
  const rawLimit = Number(req.query.limit ?? 20);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, Math.floor(rawLimit))) : 20;
  res.json({ runs: getRecentRuns(limit) });
});
app.get("/api/runs/:run_id", (req, res) => {
  const runId = Number(req.params.run_id);
  if (!Number.isInteger(runId) || runId <= 0) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 run_id" });
    return;
  }
  const details = getRunDetails(runId);
  if (!details) {
    res.status(404).json({ error: "\u0417\u0430\u043F\u0443\u0441\u043A \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
    return;
  }
  res.json(details);
});
app.post("/api/admin/rescore/:run_id", (req, res) => {
  const runId = Number(req.params.run_id);
  if (!Number.isInteger(runId) || runId <= 0) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 run_id" });
    return;
  }
  const parsed = rescoreSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0435 \u0432\u0435\u0441\u0430 \u0441\u043A\u043E\u0440\u0438\u043D\u0433\u0430" });
    return;
  }
  const updated = rescoreRun(runId, parsed.data.weights);
  if (!updated) {
    res.status(404).json({ error: "\u0417\u0430\u043F\u0443\u0441\u043A \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
    return;
  }
  res.json({
    run_id: updated.runId,
    weights_normalized: updated.weightsNormalized,
    offers: updated.offers,
    updated_count: updated.updatedCount
  });
});
var BLUEPRINTS_DIR = path3.resolve(process.cwd(), "pq-market-compare");
var ALLOWED_EXT = /* @__PURE__ */ new Set([".py", ".txt", ".md", ".html", ".css", ".js"]);
function walkBlueprintFiles(dir, acc = []) {
  if (!fs3.existsSync(dir)) return acc;
  const entries = fs3.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path3.resolve(dir, entry.name);
    if (!full.startsWith(BLUEPRINTS_DIR + path3.sep)) continue;
    if (entry.isDirectory()) {
      walkBlueprintFiles(full, acc);
    } else if (entry.isFile()) {
      const ext = path3.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXT.has(ext)) continue;
      const rel = path3.relative(BLUEPRINTS_DIR, full).split(path3.sep).join("/");
      const stat = fs3.statSync(full);
      const category = rel.startsWith("backend/") ? "backend" : rel.startsWith("frontend/") ? "frontend" : "docs";
      acc.push({ path: rel, size: stat.size, category });
    }
  }
  return acc.sort((a, b) => a.path.localeCompare(b.path));
}
app.get("/api/blueprints", requireAdmin, (_req, res) => {
  res.json({ files: walkBlueprintFiles(BLUEPRINTS_DIR) });
});
app.get("/api/blueprints/file", requireAdmin, (req, res) => {
  const relPath = typeof req.query.path === "string" ? req.query.path : "";
  if (!relPath || relPath.includes("..") || path3.isAbsolute(relPath)) {
    res.status(400).json({ error: "\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u043F\u0443\u0442\u044C \u0444\u0430\u0439\u043B\u0430" });
    return;
  }
  const resolved = path3.resolve(BLUEPRINTS_DIR, relPath);
  if (!resolved.startsWith(BLUEPRINTS_DIR + path3.sep)) {
    res.status(403).json({ error: "\u0414\u043E\u0441\u0442\u0443\u043F \u0437\u0430\u043F\u0440\u0435\u0449\u0451\u043D" });
    return;
  }
  const ext = path3.extname(resolved).toLowerCase();
  if (!ALLOWED_EXT.has(ext) || !fs3.existsSync(resolved)) {
    res.status(404).json({ error: "\u0424\u0430\u0439\u043B \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" });
    return;
  }
  res.json({ path: relPath.split(path3.sep).join("/"), content: fs3.readFileSync(resolved, "utf8") });
});
async function startServer() {
  seedDefaultRegistryIfEmpty();
  const purged = purgeLegacyMockData();
  if (purged > 0) {
    console.log(`Purged ${purged} legacy mock offers.`);
  }
  const isProd = process.env.NODE_ENV === "production" || process.argv.includes("--prod");
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path3.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path3.resolve(distDir, "index.html"));
    });
  }
  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Verdikt server listening on http://0.0.0.0:${PORT} (${isProd ? "production" : "development"})`);
    startCategoryScheduler();
    const deferTimer = setTimeout(() => {
      autoStartXrayIfConfigured();
    }, 1e3);
    if (typeof deferTimer.unref === "function") deferTimer.unref();
  });
  const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down Verdikt server...`);
    stopCategoryScheduler();
    stopXrayProcess();
    httpServer.close(() => process.exit(0));
    const forceTimer = setTimeout(() => process.exit(0), 3e3);
    if (typeof forceTimer.unref === "function") forceTimer.unref();
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}
startServer().catch((err) => {
  console.error("Failed to start Verdikt server:", err);
  process.exit(1);
});

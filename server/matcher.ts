import type { ProductOffer, RawMarketplaceOffer, ScoringWeights } from '../shared/types';

export interface ScoringResult {
  scored: ProductOffer[];
  filteredOutCount: number;
  weightsNormalized: ScoringWeights;
}

const STOP_WORDS = new Set([
  'для',
  'и',
  'в',
  'с',
  'на',
  'по',
  'от',
  'до',
  'без',
  'the',
  'and',
  'for',
  'with',
]);

export function normalizeWeights(weights: ScoringWeights): ScoringWeights {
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
    delivery: Number((d / total).toFixed(4)),
  };
}

function tokenize(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (!cleaned) return [];
  const raw = cleaned.split(/\s+/);
  const filtered = raw.filter((t) => t.length > 0 && !STOP_WORDS.has(t));
  return filtered.length > 0 ? filtered : raw;
}

function levenshteinRatio(a: string, b: string): number {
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
      curr[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    prev.set(curr);
  }

  const distance = prev[b.length];
  const maxLen = Math.max(a.length, b.length);
  return ((maxLen - distance) / maxLen) * 100;
}

export function tokenSetRatio(query: string, candidate: string): number {
  const tokensA = new Set(tokenize(query));
  const tokensB = new Set(tokenize(candidate));

  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  const intersection: string[] = [];
  const diffAB: string[] = [];
  const diffBA: string[] = [];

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

  const sortedInter = intersection.join(' ');
  const combinedAB = [sortedInter, ...diffAB].filter(Boolean).join(' ').trim();
  const combinedBA = [sortedInter, ...diffBA].filter(Boolean).join(' ').trim();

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
  const coverageRatio = (stemHits / tokensA.size) * 100;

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
        coverageRatio,
      ),
    ).toFixed(1),
  );
}

function computeBayesianRating(
  rating: number,
  reviewsCount: number,
  priorMean: number,
  confidenceThreshold = 50,
): number {
  const safeRating = Math.max(0, Math.min(5, rating));
  const safeReviews = Math.max(0, reviewsCount);
  if (safeReviews === 0) return Number((priorMean * 0.85).toFixed(3));
  return Number(
    ((confidenceThreshold * priorMean + safeReviews * safeRating) / (confidenceThreshold + safeReviews)).toFixed(3),
  );
}

export function scoreOffers(
  rawOffers: RawMarketplaceOffer[],
  query: string,
  weights: ScoringWeights,
  minSimilarity: number,
  capturedAt = new Date().toISOString(),
  bypassSimilarity = false,
): ScoringResult {
  const weightsNormalized = normalizeWeights(weights);

  const matched: Array<{ offer: RawMarketplaceOffer; similarity: number }> = [];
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
      weightsNormalized,
    };
  }

  const ratedOffers = matched.filter((m) => m.offer.reviews_count > 0 && m.offer.rating > 0);
  const priorMean =
    ratedOffers.length > 0
      ? ratedOffers.reduce((acc, m) => acc + m.offer.rating, 0) / ratedOffers.length
      : 4.3;

  const prices = matched.map((m) => m.offer.price).filter((p) => p > 0);
  const deliveries = matched.map((m) => m.offer.delivery_hours);
  const bayesianValues = matched.map((m) =>
    computeBayesianRating(m.offer.rating, m.offer.reviews_count, priorMean),
  );

  const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  const minDelivery = Math.min(...deliveries);
  const maxDelivery = Math.max(...deliveries);
  const minBayes = Math.min(...bayesianValues);
  const maxBayes = Math.max(...bayesianValues);

  const scored: ProductOffer[] = matched.map((m, idx) => {
    const bayes = bayesianValues[idx];

    const normPrice =
      m.offer.price > 0 && maxPrice > minPrice
        ? (maxPrice - m.offer.price) / (maxPrice - minPrice)
        : m.offer.price > 0
          ? 1
          : 0;
    const normDelivery =
      maxDelivery > minDelivery
        ? (maxDelivery - m.offer.delivery_hours) / (maxDelivery - minDelivery)
        : 1;
    const normRating =
      maxBayes > minBayes ? (bayes - minBayes) / (maxBayes - minBayes) : m.offer.rating / 5;

    const integral =
      weightsNormalized.price * normPrice +
      weightsNormalized.rating * normRating +
      weightsNormalized.delivery * normDelivery;

    const { price_history: _ignoredHistory, ...restOffer } = m.offer;

    return {
      ...restOffer,
      similarity: m.similarity,
      bayesian_rating: bayes,
      norm_price: Number(normPrice.toFixed(4)),
      norm_rating: Number(normRating.toFixed(4)),
      norm_delivery: Number(normDelivery.toFixed(4)),
      score: Number((integral * 100).toFixed(1)),
      captured_at: capturedAt,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.price - b.price;
  });

  return {
    scored,
    filteredOutCount,
    weightsNormalized,
  };
}

export function rescoreSavedOffers(
  savedOffers: ProductOffer[],
  weights: ScoringWeights,
): { rescored: ProductOffer[]; weightsNormalized: ScoringWeights } {
  const weightsNormalized = normalizeWeights(weights);
  if (savedOffers.length === 0) {
    return { rescored: [], weightsNormalized };
  }

  const ratedOffers = savedOffers.filter((o) => o.reviews_count > 0 && o.rating > 0);
  const priorMean =
    ratedOffers.length > 0
      ? ratedOffers.reduce((acc, o) => acc + o.rating, 0) / ratedOffers.length
      : 4.3;

  const prices = savedOffers.map((o) => o.price).filter((p) => p > 0);
  const deliveries = savedOffers.map((o) => o.delivery_hours);
  const bayesianValues = savedOffers.map((o) =>
    computeBayesianRating(o.rating, o.reviews_count, priorMean),
  );

  const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  const minDelivery = Math.min(...deliveries);
  const maxDelivery = Math.max(...deliveries);
  const minBayes = Math.min(...bayesianValues);
  const maxBayes = Math.max(...bayesianValues);

  const rescored = savedOffers.map((offer, idx) => {
    const bayes = bayesianValues[idx];
    const normPrice =
      offer.price > 0 && maxPrice > minPrice
        ? (maxPrice - offer.price) / (maxPrice - minPrice)
        : offer.price > 0
          ? 1
          : 0;
    const normDelivery =
      maxDelivery > minDelivery
        ? (maxDelivery - offer.delivery_hours) / (maxDelivery - minDelivery)
        : 1;
    const normRating =
      maxBayes > minBayes ? (bayes - minBayes) / (maxBayes - minBayes) : offer.rating / 5;

    const integral =
      weightsNormalized.price * normPrice +
      weightsNormalized.rating * normRating +
      weightsNormalized.delivery * normDelivery;

    return {
      ...offer,
      bayesian_rating: bayes,
      norm_price: Number(normPrice.toFixed(4)),
      norm_rating: Number(normRating.toFixed(4)),
      norm_delivery: Number(normDelivery.toFixed(4)),
      score: Number((integral * 100).toFixed(1)),
    };
  });

  rescored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.price - b.price;
  });

  return { rescored, weightsNormalized };
}

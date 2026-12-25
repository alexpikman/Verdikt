import type { ScoringWeights } from '../../shared/types';

export interface SearchSettings {
  dest: number;
  proxyUrl: string;
  minSimilarity: number;
  limit: number;
  weights: ScoringWeights;
}

export const DEFAULT_SEARCH_SETTINGS: SearchSettings = {
  dest: -1257786,
  proxyUrl: '',
  minSimilarity: 20,
  limit: 8,
  weights: { price: 50, rating: 30, delivery: 20 },
};

const STORAGE_KEY = 'verdikt_search_settings';

export function readSearchSettings(): SearchSettings {
  if (typeof window === 'undefined') return DEFAULT_SEARCH_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SEARCH_SETTINGS;
    const value = JSON.parse(raw) as Partial<SearchSettings>;
    const weights = value.weights ?? DEFAULT_SEARCH_SETTINGS.weights;
    return {
      dest: Number.isInteger(value.dest) ? Number(value.dest) : DEFAULT_SEARCH_SETTINGS.dest,
      proxyUrl: typeof value.proxyUrl === 'string' ? value.proxyUrl : DEFAULT_SEARCH_SETTINGS.proxyUrl,
      minSimilarity: typeof value.minSimilarity === 'number' ? Math.max(0, Math.min(90, value.minSimilarity)) : DEFAULT_SEARCH_SETTINGS.minSimilarity,
      limit: typeof value.limit === 'number' ? Math.max(4, Math.min(16, Math.round(value.limit))) : DEFAULT_SEARCH_SETTINGS.limit,
      weights: {
        price: typeof weights.price === 'number' ? Math.max(0, Math.min(100, weights.price)) : DEFAULT_SEARCH_SETTINGS.weights.price,
        rating: typeof weights.rating === 'number' ? Math.max(0, Math.min(100, weights.rating)) : DEFAULT_SEARCH_SETTINGS.weights.rating,
        delivery: typeof weights.delivery === 'number' ? Math.max(0, Math.min(100, weights.delivery)) : DEFAULT_SEARCH_SETTINGS.weights.delivery,
      },
    };
  } catch {
    return DEFAULT_SEARCH_SETTINGS;
  }
}

export function writeSearchSettings(settings: SearchSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be disabled by browser privacy settings.
  }
}

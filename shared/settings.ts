import type { ScoringWeights } from './types';

export interface SearchSettings {
  dest: number;
  minSimilarity: number;
  limit: number;
  weights: ScoringWeights;
}

export const DEFAULT_SEARCH_SETTINGS: SearchSettings = {
  dest: -1257786,
  minSimilarity: 20,
  limit: 8,
  weights: { price: 50, rating: 30, delivery: 20 },
};

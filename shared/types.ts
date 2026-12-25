export type MarketplaceId = string;

export type SourceType = 'marketplace' | 'reviews' | 'classifier' | 'aggregator';

export type ParserMode = 'gemini_search' | 'wb_direct' | 'playwright' | 'http_json' | 'api';

export type AdapterState =
  | 'ok'
  | 'antibot_blocked'
  | 'http_error'
  | 'timeout'
  | 'not_configured'
  | 'runtime_unavailable'
  | 'error';

export interface CategoryRecord {
  id: string;
  name: string;
  description: string;
  accent_color: string;
  sort_order: number;
  is_default: boolean;
  enabled: boolean;
}

export interface SourceRecord {
  id: number;
  name: string;
  domain: string;
  category_id: string;
  source_type: SourceType;
  parser_mode: ParserMode;
  brand_color: string;
  search_url_template: string;
  priority: number;
  enabled: boolean;
  notes: string;
  created_at: string;
}

export interface ScoringWeights {
  price: number;
  rating: number;
  delivery: number;
}

export interface ProductOffer {
  marketplace: MarketplaceId;
  platform_name?: string;
  brand_color?: string;
  sku: string;
  title: string;
  brand: string;
  price: number;
  old_price: number | null;
  price_display?: string;
  currency: string;
  rating: number;
  reviews_count: number;
  delivery_hours: number;
  delivery_text: string;
  url: string;
  reviews_url?: string | null;
  image_url: string | null;
  image_big_url: string | null;
  in_stock: boolean;
  seller: string;
  pros?: string[];
  cons?: string[];
  trust_score?: number;
  trust_verdict?: 'high' | 'medium' | 'low';
  trust_reason?: string;
  similarity: number;
  bayesian_rating: number;
  norm_price: number;
  norm_rating: number;
  norm_delivery: number;
  score: number;
  captured_at: string;
  source_note?: string;
}

export interface RawMarketplaceOffer {
  marketplace: MarketplaceId;
  platform_name?: string;
  brand_color?: string;
  sku: string;
  title: string;
  brand: string;
  price: number;
  old_price: number | null;
  price_display?: string;
  currency: string;
  rating: number;
  reviews_count: number;
  delivery_hours: number;
  delivery_text: string;
  url: string;
  reviews_url?: string | null;
  image_url: string | null;
  image_big_url: string | null;
  in_stock: boolean;
  seller: string;
  pros?: string[];
  cons?: string[];
  trust_score?: number;
  trust_verdict?: 'high' | 'medium' | 'low';
  trust_reason?: string;
  source_note?: string;
  price_history?: Array<{ dt: number; price: number }>;
}

export interface ReviewInsight {
  source_name: string;
  domain: string;
  url: string;
  rating_text: string;
  summary: string;
  authenticity_level: 'high' | 'medium' | 'low';
  authenticity_score: number;
  red_flags: string[];
  positive_signals: string[];
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface VerdictSummary {
  headline: string;
  best_overall: string;
  cheapest_note: string;
  quality_note: string;
  fake_reviews_alert: string;
  key_takeaways: string[];
}

export interface AdapterStatus {
  marketplace: MarketplaceId;
  label: string;
  state: AdapterState;
  offers_count: number;
  live_offers_count: number;
  latency_ms: number;
  http_status: number | null;
  message: string;
  checked_at: string;
  endpoint_hint: string;
  proxy_used: boolean;
  started?: boolean;
  response_received?: boolean;
  blocked_by_antibot?: boolean;
  timed_out?: boolean;
  runtime_available?: boolean;
  error_reason?: string;
  enabled_in_registry?: boolean;
}

export interface CompareResponse {
  run_id: number;
  query: string;
  category_id: string;
  dest: number;
  min_similarity: number;
  marketplaces: MarketplaceId[];
  weights_normalized: ScoringWeights;
  offers: ProductOffer[];
  filtered_out_count: number;
  adapter_statuses: AdapterStatus[];
  verdict: VerdictSummary | null;
  review_insights: ReviewInsight[];
  grounded_sources: GroundedSource[];
  created_at: string;
}

export interface HistoryPoint {
  id: number;
  run_id: number;
  price: number;
  old_price: number | null;
  rating: number;
  reviews_count: number;
  delivery_hours: number;
  delivery_text: string;
  score: number;
  similarity: number;
  source: 'snapshot' | 'wb_cdn';
  captured_at: string;
}

export interface HistoryResponse {
  marketplace: MarketplaceId;
  sku: string;
  title: string;
  brand: string;
  url: string;
  image_url: string | null;
  image_big_url: string | null;
  currency: string;
  points: HistoryPoint[];
  stats: {
    min_price: number | null;
    max_price: number | null;
    avg_price: number | null;
    latest_price: number | null;
    delta_percent: number | null;
    min_delivery_hours: number | null;
    latest_rating: number | null;
  };
}

export interface SearchRun {
  id: number;
  query: string;
  category_id: string;
  limit_per_marketplace: number;
  marketplaces: MarketplaceId[];
  dest: number;
  min_similarity: number;
  weights: ScoringWeights;
  offers_count: number;
  best_price: number | null;
  top_score: number | null;
  top_marketplace: MarketplaceId | null;
  top_title: string | null;
  created_at: string;
}

export interface RescoreResponse {
  run_id: number;
  weights_normalized: ScoringWeights;
  offers: ProductOffer[];
  updated_count: number;
}

export interface ReviewCheckResult {
  fake_probability: number;
  verdict: 'authentic' | 'suspicious' | 'likely_fake';
  verdict_label: string;
  summary: string;
  signals: Array<{
    type: 'red_flag' | 'positive' | 'neutral';
    label: string;
    explanation: string;
  }>;
  advice: string;
}

export interface BlueprintFileEntry {
  path: string;
  size: number;
  category: 'backend' | 'frontend' | 'docs';
}

export interface AuditProbeResult {
  id: string;
  name: string;
  domain: string;
  category_id: string;
  parser_type: 'direct_json' | 'direct_html' | 'playwright_needed' | 'api_key_needed' | 'grounded_search';
  status: 'ok' | 'captcha' | 'blocked' | 'unreachable' | 'rate_limited' | 'error';
  http_status: number | null;
  latency_ms: number;
  details: string;
  checked_at: string;
}

export interface DbStats {
  engine: string;
  file_name: string;
  file_size_bytes: number;
  wal_size_bytes: number;
  journal_mode: string;
  schema_version: number;
  tables: {
    categories: number;
    sources_registry: number;
    search_runs: number;
    offers_history: number;
    external_price_history: number;
    search_cache: number;
    scheduled_tasks: number;
    audit_logs: number;
  };
  last_run_at: string | null;
}

export interface ScheduledTaskRecord {
  id: number;
  category_id: string;
  query: string;
  interval_minutes: number;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string;
  last_status: 'idle' | 'running' | 'ok' | 'partial' | 'error';
  last_offers_count: number;
  last_reviews_count: number;
  last_error: string | null;
  created_at: string;
}

export type XrayStatusState =
  | 'unconfigured'
  | 'stopped'
  | 'running'
  | 'binary_missing'
  | 'error';

export interface XraySummary {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  enabled: boolean;
  auto_start: boolean;
  route_all: boolean;
  local_socks_port: number;
  local_http_port: number;
  binary_available: boolean;
  binary_path: string | null;
  state: XrayStatusState;
  pid: number | null;
  uptime_sec: number;
  last_error: string | null;
  profile: {
    remark: string;
    server: string;
    port: number;
    uuid_masked: string;
    encryption: string;
    security: string;
    network: string;
    fingerprint: string;
    sni: string;
    public_key_masked: string;
    short_id: string;
    spider_x: string;
    flow: string;
    support_x25519mlkem768: boolean;
  } | null;
  updated_at: string | null;
}

export interface XrayTestResult {
  tcp_reachable: boolean;
  tcp_latency_ms: number | null;
  tcp_message: string;
  proxy_active: boolean;
  proxy_http_status: number | null;
  proxy_latency_ms: number | null;
  proxy_exit_info: string | null;
  checked_at: string;
}



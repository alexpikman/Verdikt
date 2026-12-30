import type {
  AdapterStatus,
  MarketplaceId,
  RawMarketplaceOffer,
} from '../../shared/types';

export interface AdapterFetchContext {
  query: string;
  limit: number;
  dest: number;
  proxyUrl?: string;
  internalProxyUrl?: string;
  resolvedProxyUrl?: string | null;
  proxySource?: 'xray' | 'env' | 'none';
  timeoutMs?: number;
}

export interface AdapterResult {
  offers: RawMarketplaceOffer[];
  status: AdapterStatus;
}

export function formatDeliveryText(hours: number): string {
  const safeHours = Math.max(2, Math.round(hours));
  if (safeHours <= 12) return `Сегодня, ~${safeHours} ч`;
  if (safeHours <= 30) return `Завтра, ~${safeHours} ч`;
  const days = Math.max(2, Math.ceil(safeHours / 24));
  const suffix = days >= 2 && days <= 4 ? 'дня' : 'дней';
  return `${days} ${suffix} (${safeHours} ч)`;
}

export function validateProxyUrl(raw?: string): { valid: boolean; sanitized?: string; error?: string } {
  if (!raw || !raw.trim()) {
    return { valid: true, sanitized: undefined };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { valid: false, error: 'Некорректный формат URL прокси' };
  }

  if (!['http:', 'https:', 'socks5:'].includes(parsed.protocol)) {
    return { valid: false, error: 'Разрешены только схемы http, https или socks5' };
  }

  const host = parsed.hostname.toLowerCase();
  const blocked =
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);

  if (blocked) {
    return { valid: false, error: 'Локальные и приватные адреса прокси заблокированы политикой безопасности' };
  }

  return { valid: true, sanitized: parsed.toString() };
}

export function sanitizeExternalMarketplaceUrl(url: string, allowedHosts: string[]): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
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

export function detectAntibotHtml(rawHtml: string, finalUrl = ''): boolean {
  const head = rawHtml.slice(0, 10000);
  if (/showcaptcha|smartcaptcha|captcha/i.test(finalUrl)) return true;
  return /вы не робот\?|smartcaptcha|showcaptcha|recaptcha|hcaptcha|qrator|ddos-guard|checking your browser|access denied|cf-browser-verification|servicepipe|var\s+__js_p|подозрительный трафик/i.test(
    head,
  );
}

const TRACKING_PARAMS = new Set([
  'cpc',
  'do-waremd5',
  'show-uid',
  'from-show-uid',
  'ogv',
  'cc',
  'sponsoredurl',
  'yclid',
  'gclid',
  'fbclid',
  'rs',
  'at',
  'erid',
  'clid',
  'referrer',
  'from',
  'ref',
  'lr',
  'hid',
  'nid',
  'suggest_reqid',
  'uniq_id',
  'cpa',
  'src_pof',
  'icookie',
  'baobab_event_id',
]);

export function normalizeOfferUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = '';
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    u.hostname = host;

    const cleanParams = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      const kl = k.toLowerCase();
      if (kl.startsWith('utm_') || TRACKING_PARAMS.has(kl)) continue;
      cleanParams.append(k, v);
    }
    cleanParams.sort();
    const qs = cleanParams.toString();
    let pathname = u.pathname.replace(/\/+$/, '');
    if (!pathname) pathname = '/';
    return `${u.protocol}//${host}${pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, '');
  }
}

function offerRichnessScore(o: RawMarketplaceOffer): number {
  let score = 0;
  if (o.price > 0) score += 10;
  if (o.rating > 0) score += 4;
  if (o.reviews_count > 0) score += 3;
  if (o.image_url) score += 3;
  if (o.old_price && o.old_price > o.price) score += 1;
  if (o.reviews_url) score += 1;
  if (o.trust_score !== undefined) score += 1;
  if (o.pros && o.pros.length > 0) score += 1;
  if (o.source_note && o.source_note.includes('Прямой')) score += 2;
  return score;
}

function isSyntheticSku(marketplace: string, sku: string): boolean {
  const s = sku.trim().toLowerCase();
  if (!s) return true;
  if (s === `${marketplace.toLowerCase()}` || s.startsWith(`${marketplace.toLowerCase()}-`)) {
    return /-\d+$/.test(s);
  }
  return false;
}

export function deduplicateOffers(offers: RawMarketplaceOffer[]): RawMarketplaceOffer[] {
  const result: RawMarketplaceOffer[] = [];
  const indexByUrl = new Map<string, number>();
  const indexBySku = new Map<string, number>();

  for (const offer of offers) {
    const normUrl = normalizeOfferUrl(offer.url);
    const hasRealSku = !isSyntheticSku(offer.marketplace, offer.sku);
    const skuKey = hasRealSku ? `${offer.marketplace.toLowerCase()}::${offer.sku.trim().toLowerCase()}` : null;

    const existingUrlIdx = indexByUrl.get(normUrl);
    const existingSkuIdx = skuKey ? indexBySku.get(skuKey) : undefined;
    const existingIdx = existingUrlIdx ?? existingSkuIdx;

    if (existingIdx === undefined) {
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
        trust_reason: offer.trust_reason ?? current.trust_reason,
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
        trust_reason: current.trust_reason ?? offer.trust_reason,
      };
    }
    indexByUrl.set(normUrl, existingIdx);
    if (skuKey) indexBySku.set(skuKey, existingIdx);
  }

  return result;
}

export const ALLOWED_IMAGE_HOST_SUFFIXES = [
  '.wbbasket.ru',
  '.wb.ru',
  '.ozone.ru',
  '.ozon.ru',
  'avatars.mds.yandex.net',
  'img.mvideo.ru',
  '.mvideo.ru',
  'cdn.citilink.ru',
  '.citilink.ru',
  'c.dns-shop.ru',
  '.dns-shop.ru',
];

export function isAllowedImageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) =>
      suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix,
    );
  } catch {
    return false;
  }
}

export function toProxyImageUrl(raw: string | null): string | null {
  if (!raw || !isAllowedImageUrl(raw)) return null;
  return `/api/image-proxy?url=${encodeURIComponent(raw)}`;
}

export abstract class BaseAdapter {
  abstract readonly marketplace: MarketplaceId;
  abstract readonly label: string;
  abstract readonly endpointHint: string;

  abstract search(ctx: AdapterFetchContext): Promise<AdapterResult>;
}

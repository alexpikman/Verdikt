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

export const ALLOWED_IMAGE_HOST_SUFFIXES = [
  '.wbbasket.ru',
  '.wb.ru',
  '.ozone.ru',
  '.ozon.ru',
  'avatars.mds.yandex.net',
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

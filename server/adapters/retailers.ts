import {
  BaseAdapter,
  detectAntibotHtml,
  sanitizeExternalMarketplaceUrl,
  toProxyImageUrl,
  type AdapterFetchContext,
  type AdapterResult,
} from './base';
import { fetchWithOptionalProxy } from '../network';
import type { RawMarketplaceOffer } from '../../shared/types';

interface RetailerConfig {
  marketplace: string;
  label: string;
  domain: string;
  allowedHosts: string[];
  brandColor: string;
  buildSearchUrl: (query: string) => string;
  endpointHint: string;
}

function parseJsonLdProducts(html: string, cfg: RetailerConfig, limit: number): RawMarketplaceOffer[] {
  const offers: RawMarketplaceOffer[] = [];
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  const walk = (node: unknown) => {
    if (offers.length >= limit || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const el of node) walk(el);
      return;
    }

    const obj = node as Record<string, unknown>;
    const type = String(obj['@type'] ?? '').toLowerCase();
    if (type === 'product') {
      const name = typeof obj.name === 'string' ? obj.name.trim() : '';
      const offerNode = Array.isArray(obj.offers)
        ? (obj.offers[0] as Record<string, unknown> | undefined)
        : (obj.offers as Record<string, unknown> | undefined);
      const rawPrice = Number(offerNode?.price ?? offerNode?.lowPrice ?? 0);
      const price = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) : 0;
      const rawUrl = String(offerNode?.url ?? obj.url ?? '').trim();
      if (!name || price <= 0 || !rawUrl) return;

      const absUrl = rawUrl.startsWith('http') ? rawUrl : `https://www.${cfg.domain}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
      const aggRating = obj.aggregateRating as Record<string, unknown> | undefined;
      const ratingVal = Number(aggRating?.ratingValue ?? 0);
      const revCount = Number(aggRating?.reviewCount ?? aggRating?.ratingCount ?? 0);
      const rawImg = Array.isArray(obj.image)
        ? String(obj.image[0] ?? '')
        : typeof obj.image === 'string'
          ? obj.image
          : '';
      const imgUrl = rawImg.startsWith('https://') ? toProxyImageUrl(rawImg) : null;
      const sku = String(obj.sku ?? obj.productID ?? '').trim() || `${cfg.marketplace}-${offers.length + 1}`;

      offers.push({
        marketplace: cfg.marketplace,
        platform_name: cfg.label,
        brand_color: cfg.brandColor,
        sku,
        title: name,
        brand: typeof obj.brand === 'string' ? obj.brand : String((obj.brand as { name?: string } | undefined)?.name ?? ''),
        price,
        old_price: null,
        price_display: `${price.toLocaleString('ru-RU')} ₽`,
        currency: 'RUB',
        rating: Number.isFinite(ratingVal) ? Number(Math.max(0, Math.min(5, ratingVal)).toFixed(1)) : 0,
        reviews_count: Number.isFinite(revCount) && revCount > 0 ? Math.trunc(revCount) : 0,
        delivery_hours: 48,
        delivery_text: `Уточняется в ${cfg.label}`,
        url: sanitizeExternalMarketplaceUrl(absUrl, cfg.allowedHosts),
        image_url: imgUrl,
        image_big_url: imgUrl,
        in_stock: true,
        seller: cfg.label,
        source_note: `Прямой парсинг JSON-LD (${cfg.domain})`,
      });
      return;
    }

    if (Array.isArray(obj.itemListElement)) {
      for (const el of obj.itemListElement) {
        const item = (el as Record<string, unknown>)?.item ?? el;
        walk(item);
      }
    }
    if (obj['@graph']) walk(obj['@graph']);
  };

  while ((match = scriptRegex.exec(html)) !== null && offers.length < limit) {
    try {
      const parsed = JSON.parse(match[1].trim()) as unknown;
      walk(parsed);
    } catch {
      // skip invalid JSON-LD block
    }
  }

  return offers;
}

class GenericRetailerAdapter extends BaseAdapter {
  readonly marketplace: string;
  readonly label: string;
  readonly endpointHint: string;
  private readonly cfg: RetailerConfig;

  constructor(cfg: RetailerConfig) {
    super();
    this.cfg = cfg;
    this.marketplace = cfg.marketplace;
    this.label = cfg.label;
    this.endpointHint = cfg.endpointHint;
  }

  async search(ctx: AdapterFetchContext): Promise<AdapterResult> {
    const started = Date.now();
    const checkedAt = new Date().toISOString();
    const timeoutMs = Math.min(4500, ctx.timeoutMs ?? 4500);
    const limit = Math.max(1, Math.min(ctx.limit, 10));
    const url = this.cfg.buildSearchUrl(ctx.query.trim());

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let usedProxy = false;

    try {
      const fetched = await fetchWithOptionalProxy(
        url,
        {
          method: 'GET',
          signal: controller.signal,
          redirect: 'follow',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'ru-RU,ru;q=0.9',
            Referer: `https://www.${this.cfg.domain}/`,
          },
        },
        ctx.resolvedProxyUrl ?? null,
      );
      const res = fetched.response;
      usedProxy = fetched.proxyUsed;
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const html = await res.text();
      const isAntibot = res.status === 401 || res.status === 403 || res.status === 429 || detectAntibotHtml(html, res.url);

      if (isAntibot) {
        const reason =
          res.status === 429
            ? `${this.label} ограничил частоту запросов (HTTP 429).`
            : res.status === 401 || res.status === 403
              ? `${this.label} заблокировал прямой запрос (HTTP ${res.status}, антибот).`
              : `${this.label} вернул антибот/капчу вместо каталога.`;
        return {
          offers: [],
          status: {
            marketplace: this.marketplace,
            label: this.label,
            state: 'antibot_blocked',
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: res.status,
            message: `${reason} Поиск дополняется через резервный метапоиск.`,
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: usedProxy,
            started: true,
            response_received: true,
            blocked_by_antibot: true,
            timed_out: false,
            runtime_available: true,
            error_reason: reason,
          },
        };
      }

      if (!res.ok) {
        const reason = `${this.label} вернул HTTP ${res.status}.`;
        return {
          offers: [],
          status: {
            marketplace: this.marketplace,
            label: this.label,
            state: 'http_error',
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: res.status,
            message: reason,
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: usedProxy,
            started: true,
            response_received: true,
            blocked_by_antibot: false,
            timed_out: false,
            runtime_available: true,
            error_reason: reason,
          },
        };
      }

      const offers = parseJsonLdProducts(html, this.cfg, limit);
      const isSpaShell =
        offers.length === 0 &&
        /data-beasties-container|platformversion['"]?\s*:\s*['"]spa['"]|__next_data__|<app-root|id=["']__nuxt["']/i.test(
          html.slice(0, 12000),
        );
      return {
        offers,
        status: {
          marketplace: this.marketplace,
          label: this.label,
          state: offers.length > 0 ? 'ok' : isSpaShell ? 'runtime_unavailable' : 'http_error',
          offers_count: offers.length,
          live_offers_count: offers.length,
          latency_ms: latencyMs,
          http_status: res.status,
          message:
            offers.length > 0
              ? `Напрямую получено ${offers.length} реальных предложений с ${this.label}.`
              : isSpaShell
                ? `${this.label} отдаёт SPA-страницу без SSR-товаров; для прямого парсинга нужен Playwright Chromium.`
                : `Страница ${this.label} открылась (HTTP ${res.status}), но разметка JSON-LD не содержит товаров.`,
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: usedProxy,
          started: true,
          response_received: true,
          blocked_by_antibot: false,
          timed_out: false,
          runtime_available: !isSpaShell,
          error_reason:
            offers.length > 0
              ? undefined
              : isSpaShell
                ? 'SPA без SSR-карточек (нужен JS-рендер / Playwright).'
                : 'Нет структурированных карточек в HTML-ответе.',
        },
      };
    } catch (err) {
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      const errMsg = isTimeout
        ? `Таймаут ${this.label} (${timeoutMs} мс).`
        : `Сетевая ошибка ${this.label}: ${err instanceof Error ? err.message : 'fetch failed'}.`;
      return {
        offers: [],
        status: {
          marketplace: this.marketplace,
          label: this.label,
          state: isTimeout ? 'timeout' : 'error',
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: latencyMs,
          http_status: null,
          message: errMsg,
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: usedProxy,
          started: true,
          response_received: false,
          blocked_by_antibot: false,
          timed_out: isTimeout,
          runtime_available: true,
          error_reason: errMsg,
        },
      };
    }
  }
}

export class DnsAdapter extends GenericRetailerAdapter {
  constructor() {
    super({
      marketplace: 'dns',
      label: 'DNS',
      domain: 'dns-shop.ru',
      allowedHosts: ['www.dns-shop.ru', 'dns-shop.ru'],
      brandColor: '#F97316',
      buildSearchUrl: (q) => `https://www.dns-shop.ru/search/?q=${encodeURIComponent(q)}`,
      endpointHint: 'dns-shop.ru/search/?q= (HTML / JSON-LD)',
    });
  }
}

export class MvideoAdapter extends GenericRetailerAdapter {
  constructor() {
    super({
      marketplace: 'mvideo',
      label: 'М.Видео',
      domain: 'mvideo.ru',
      allowedHosts: ['www.mvideo.ru', 'mvideo.ru'],
      brandColor: '#DC2626',
      buildSearchUrl: (q) => `https://www.mvideo.ru/product-list-page?q=${encodeURIComponent(q)}`,
      endpointHint: 'mvideo.ru/product-list-page?q= (HTML / JSON-LD)',
    });
  }
}

export class CitilinkAdapter extends GenericRetailerAdapter {
  constructor() {
    super({
      marketplace: 'citilink',
      label: 'Ситилинк',
      domain: 'citilink.ru',
      allowedHosts: ['www.citilink.ru', 'citilink.ru'],
      brandColor: '#F97316',
      buildSearchUrl: (q) => `https://www.citilink.ru/search/?text=${encodeURIComponent(q)}`,
      endpointHint: 'citilink.ru/search/?text= (HTML / JSON-LD)',
    });
  }
}

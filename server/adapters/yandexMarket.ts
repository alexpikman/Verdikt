import {
  BaseAdapter,
  sanitizeExternalMarketplaceUrl,
  toProxyImageUrl,
  type AdapterFetchContext,
  type AdapterResult,
} from './base';
import { fetchWithOptionalProxy } from '../network';
import type { RawMarketplaceOffer } from '../../shared/types';

interface ApiPatchWishlist {
  productId?: string | number;
  skuId?: string | number;
  oskuId?: string | number;
  title?: string;
  picture?: string;
  price?: { value?: number | string; currency?: string };
  zoneData?: {
    title?: string;
    picture?: string;
    price?: { value?: number | string; currency?: string };
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&nbsp;', ' ');
}

function cleanYmPicture(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let normalized = raw.trim();
  if (normalized.startsWith('//')) normalized = 'https:' + normalized;
  if (!normalized.startsWith('https://avatars.mds.yandex.net/')) return null;
  if (normalized.endsWith('/')) return normalized + 'orig';
  return normalized;
}

export class YandexMarketAdapter extends BaseAdapter {
  readonly marketplace = 'yandex_market' as const;
  readonly label = 'Яндекс Маркет';
  readonly endpointHint = 'market.yandex.ru/search (SSR JSON + API fallback)';

  async search(ctx: AdapterFetchContext): Promise<AdapterResult> {
    const started = Date.now();
    const checkedAt = new Date().toISOString();
    const timeoutMs = ctx.timeoutMs ?? 6500;
    const limit = Math.max(1, Math.min(ctx.limit, 16));
    const searchUrl = `https://market.yandex.ru/search?text=${encodeURIComponent(ctx.query.trim())}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let usedProxy = false;

    try {
      const fetched = await fetchWithOptionalProxy(
        searchUrl,
        {
          method: 'GET',
          signal: controller.signal,
          redirect: 'follow',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'ru-RU,ru;q=0.9',
            Referer: 'https://market.yandex.ru/',
          },
        },
        ctx.resolvedProxyUrl ?? null,
      );
      const response = fetched.response;
      usedProxy = fetched.proxyUsed;
      clearTimeout(timer);

      const latencyMs = Date.now() - started;
      const html = await response.text();

      const isCaptcha =
        response.url.includes('showcaptcha') ||
        /Вы не робот\?|showcaptcha|smartcaptcha/i.test(html.slice(0, 6000));

      if (isCaptcha) {
        return {
          offers: [],
          status: {
            marketplace: 'yandex_market',
            label: this.label,
            state: 'antibot_blocked',
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: response.status,
            message:
              'Яндекс Маркет показал SmartCaptcha («Вы не робот?») для облачного IP. Используется кэш / повторите позже или подключите YANDEX_MARKET_API_KEY / прокси.',
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: usedProxy,
            started: true,
            response_received: true,
            blocked_by_antibot: true,
            timed_out: false,
            runtime_available: true,
            error_reason: 'Яндекс Маркет вернул SmartCaptcha («Вы не робот?»).',
          },
        };
      }

      if (!response.ok) {
        return {
          offers: [],
          status: {
            marketplace: 'yandex_market',
            label: this.label,
            state: response.status === 403 || response.status === 429 ? 'antibot_blocked' : 'http_error',
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: response.status,
            message: `Яндекс Маркет вернул HTTP ${response.status}.`,
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: usedProxy,
            started: true,
            response_received: true,
            blocked_by_antibot: response.status === 403 || response.status === 429,
            timed_out: false,
            runtime_available: true,
            error_reason: `HTTP ${response.status} от market.yandex.ru.`,
          },
        };
      }

      // Extract clean card URLs indexed by oskuId / skuId / productId
      const cardUrlById = new Map<string, string>();
      const hrefMatches = html.matchAll(/href="(\/card\/[^"?]+\/(\d{6,14})(?:[?"])?)/gi);
      for (const m of hrefMatches) {
        const rawPath = decodeHtmlEntities(m[1]).split('?')[0];
        const id = m[2];
        if (id && rawPath.startsWith('/card/') && !cardUrlById.has(id)) {
          cardUrlById.set(id, `https://market.yandex.ru${rawPath}`);
        }
      }

      // Parse embedded SSR JSON patches (<noframes data-apiary="patch">)
      const patchRegex = /<noframes[^>]*data-apiary="patch"[^>]*>([\s\S]*?)<\/noframes>/gi;
      const seenSkus = new Set<string>();
      const offers: RawMarketplaceOffer[] = [];

      let match: RegExpExecArray | null;
      while ((match = patchRegex.exec(html)) !== null && offers.length < limit) {
        const rawJson = match[1];
        if (!rawJson.includes('ToggleWishlist') && !rawJson.includes('"currency":"RUR"')) continue;

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawJson) as Record<string, unknown>;
        } catch {
          continue;
        }

        const widgets = parsed.widgets as Record<string, Record<string, ApiPatchWishlist>> | undefined;
        const wishlistWidget = widgets?.['@light/ToggleWishlist'];
        if (!wishlistWidget) continue;

        for (const item of Object.values(wishlistWidget)) {
          if (offers.length >= limit) break;
          const sku = String(item.oskuId ?? item.skuId ?? item.productId ?? '').trim();
          const title = (item.title ?? item.zoneData?.title ?? '').trim();
          const rawPrice = Number(item.price?.value ?? item.zoneData?.price?.value ?? 0);
          const price = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) : 0;

          if (!sku || !title || price <= 0 || seenSkus.has(sku)) continue;
          seenSkus.add(sku);

          const rawPic = cleanYmPicture(item.zoneData?.picture ?? item.picture);
          const thumbUrl = rawPic ? toProxyImageUrl(rawPic) : null;
          const cardUrl =
            cardUrlById.get(String(item.oskuId ?? '')) ??
            cardUrlById.get(String(item.skuId ?? '')) ??
            cardUrlById.get(String(item.productId ?? '')) ??
            searchUrl;

          offers.push({
            marketplace: 'yandex_market',
            platform_name: 'Яндекс Маркет',
            brand_color: '#EAB308',
            sku,
            title,
            brand: title.split(/\s+/)[0] ?? '',
            price,
            old_price: null,
            price_display: `${price.toLocaleString('ru-RU')} ₽`,
            currency: 'RUB',
            rating: 0,
            reviews_count: 0,
            delivery_hours: 48,
            delivery_text: 'Уточняется на Маркете',
            url: sanitizeExternalMarketplaceUrl(cardUrl, ['market.yandex.ru']),
            reviews_url: sanitizeExternalMarketplaceUrl(
              `https://market.yandex.ru/search?text=${encodeURIComponent(title.slice(0, 64))}`,
              ['market.yandex.ru'],
            ),
            image_url: thumbUrl,
            image_big_url: thumbUrl,
            in_stock: true,
            seller: 'Яндекс Маркет',
            source_note: 'Прямой парсинг SSR (market.yandex.ru)',
          });
        }
      }

      return {
        offers,
        status: {
          marketplace: 'yandex_market',
          label: this.label,
          state: offers.length > 0 ? 'ok' : 'http_error',
          offers_count: offers.length,
          live_offers_count: offers.length,
          latency_ms: latencyMs,
          http_status: response.status,
          message:
            offers.length > 0
              ? `Напрямую получено ${offers.length} реальных предложений с ценами и фото (без квоты ИИ).`
              : 'Страница открылась, но структура выдачи изменилась — предложения не извлечены.',
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: usedProxy,
          started: true,
          response_received: true,
          blocked_by_antibot: false,
          timed_out: false,
          runtime_available: true,
          error_reason: offers.length > 0 ? undefined : 'Структура SSR выдачи не содержит товаров.',
        },
      };
    } catch (err) {
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      const errMsg = isTimeout
        ? `Таймаут Яндекс Маркета (${timeoutMs} мс).`
        : `Сетевая ошибка Яндекс Маркета: ${err instanceof Error ? err.message : 'fetch failed'}.`;
      return {
        offers: [],
        status: {
          marketplace: 'yandex_market',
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

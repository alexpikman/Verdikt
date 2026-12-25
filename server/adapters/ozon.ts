import {
  BaseAdapter,
  detectAntibotHtml,
  sanitizeExternalMarketplaceUrl,
  toProxyImageUrl,
  validateProxyUrl,
  type AdapterFetchContext,
  type AdapterResult,
} from './base';
import type { RawMarketplaceOffer } from '../../shared/types';

function parsePriceRub(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function parseOzonWidgetOffers(payload: unknown, limit: number): RawMarketplaceOffer[] {
  const offers: RawMarketplaceOffer[] = [];
  if (!payload || typeof payload !== 'object') return offers;
  const widgetStates = (payload as { widgetStates?: Record<string, string> }).widgetStates;
  if (!widgetStates || typeof widgetStates !== 'object') return offers;

  for (const [key, rawJson] of Object.entries(widgetStates)) {
    if (!key.includes('searchResults') && !key.includes('tileGrid')) continue;
    if (typeof rawJson !== 'string') continue;

    let parsed: { items?: Array<Record<string, unknown>> };
    try {
      parsed = JSON.parse(rawJson) as { items?: Array<Record<string, unknown>> };
    } catch {
      continue;
    }

    const items = Array.isArray(parsed.items) ? parsed.items : [];
    for (const item of items) {
      if (offers.length >= limit) break;

      const action = item.action as { link?: string } | undefined;
      const rawLink = typeof action?.link === 'string' ? action.link : '';
      if (!rawLink.startsWith('/product/')) continue;

      const skuMatch = rawLink.match(/-(\d{6,14})\/?(?:\?|$)/) ?? rawLink.match(/\/product\/(\d{6,14})/);
      const sku = skuMatch?.[1] ?? '';
      const fullUrl = sanitizeExternalMarketplaceUrl(`https://www.ozon.ru${rawLink.split('?')[0]}`, [
        'www.ozon.ru',
        'ozon.ru',
      ]);

      const mainState = Array.isArray(item.mainState) ? (item.mainState as Array<Record<string, unknown>>) : [];
      let title = '';
      let price = 0;
      let oldPrice: number | null = null;
      let rating = 0;
      let reviewsCount = 0;

      for (const state of mainState) {
        const type = String(state.type ?? '');
        if (type === 'textAtom' && !title) {
          const text = (state.textAtom as { text?: string } | undefined)?.text?.trim();
          if (text && text.length >= 6) title = text;
        } else if (type === 'priceV2') {
          const prices = (state.priceV2 as { price?: Array<{ text?: string; textStyle?: string }> } | undefined)?.price;
          if (Array.isArray(prices)) {
            for (const p of prices) {
              const val = parsePriceRub(String(p.text ?? ''));
              if (val <= 0) continue;
              if (p.textStyle === 'PRICE' || price === 0) price = val;
              else if (val > price) oldPrice = val;
            }
          }
        } else if (type === 'labelList') {
          const itemsList = (state.labelList as { items?: Array<{ title?: string }> } | undefined)?.items ?? [];
          for (const lbl of itemsList) {
            const t = String(lbl.title ?? '');
            const rMatch = t.match(/([1-5][.,]\d)/);
            if (rMatch && rating === 0) rating = parseFloat(rMatch[1].replace(',', '.'));
            const revMatch = t.replace(/\s+/g, '').match(/(\d+)\s*отз/i);
            if (revMatch && reviewsCount === 0) reviewsCount = Number(revMatch[1]);
          }
        }
      }

      if (!title || price <= 0) continue;

      const tileImage = item.tileImage as { items?: Array<{ image?: { link?: string } }> } | undefined;
      const rawImg = tileImage?.items?.[0]?.image?.link ?? null;
      const proxyImg = rawImg ? toProxyImageUrl(rawImg) : null;

      offers.push({
        marketplace: 'ozon',
        platform_name: 'Ozon',
        brand_color: '#005BFF',
        sku: sku || `ozon-${offers.length + 1}`,
        title,
        brand: title.split(/\s+/)[0] ?? '',
        price,
        old_price: oldPrice && oldPrice > price ? oldPrice : null,
        price_display: `${price.toLocaleString('ru-RU')} ₽`,
        currency: 'RUB',
        rating: Number(Math.max(0, Math.min(5, rating)).toFixed(1)),
        reviews_count: Math.max(0, Math.trunc(reviewsCount)),
        delivery_hours: 48,
        delivery_text: 'Уточняется на Ozon',
        url: fullUrl,
        image_url: proxyImg,
        image_big_url: proxyImg,
        in_stock: true,
        seller: 'Ozon',
        source_note: 'Прямой парсинг Ozon entrypoint-api.bx',
      });
    }
  }

  return offers;
}

export class OzonAdapter extends BaseAdapter {
  readonly marketplace = 'ozon' as const;
  readonly label = 'Ozon';
  readonly endpointHint = 'ozon.ru/api/entrypoint-api.bx/page/json/v2';

  async search(ctx: AdapterFetchContext): Promise<AdapterResult> {
    const started = Date.now();
    const checkedAt = new Date().toISOString();
    const proxyValidation = validateProxyUrl(ctx.proxyUrl);

    if (!proxyValidation.valid) {
      return {
        offers: [],
        status: {
          marketplace: 'ozon',
          label: this.label,
          state: 'error',
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: Date.now() - started,
          http_status: null,
          message: proxyValidation.error ?? 'Недопустимый URL прокси.',
          checked_at: checkedAt,
          endpoint_hint: this.endpointHint,
          proxy_used: false,
          started: true,
          response_received: false,
          blocked_by_antibot: false,
          timed_out: false,
          runtime_available: false,
          error_reason: proxyValidation.error ?? 'Некорректный прокси URL.',
        },
      };
    }

    const timeoutMs = Math.min(4500, ctx.timeoutMs ?? 4500);
    const limit = Math.max(1, Math.min(ctx.limit, 12));
    const searchPath = `/search/?text=${encodeURIComponent(ctx.query.trim())}`;
    const apiUrl = `https://www.ozon.ru/api/entrypoint-api.bx/page/json/v2?url=${encodeURIComponent(searchPath)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let httpStatus: number | null = null;
    let responseReceived = false;
    let blockedByAntibot = false;
    let timedOut = false;
    let detail = '';

    try {
      const resp = await fetch(apiUrl, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
          'Accept-Language': 'ru-RU,ru;q=0.9',
          Referer: 'https://www.ozon.ru/',
        },
      });
      clearTimeout(timer);
      responseReceived = true;
      httpStatus = resp.status;

      const contentType = resp.headers.get('content-type') ?? '';
      const rawText = await resp.text();
      blockedByAntibot = resp.status === 403 || resp.status === 429 || detectAntibotHtml(rawText, resp.url);

      if (resp.ok && contentType.includes('application/json') && !blockedByAntibot) {
        const json = JSON.parse(rawText) as unknown;
        const offers = parseOzonWidgetOffers(json, limit);
        const latencyMs = Date.now() - started;

        return {
          offers,
          status: {
            marketplace: 'ozon',
            label: this.label,
            state: offers.length > 0 ? 'ok' : 'http_error',
            offers_count: offers.length,
            live_offers_count: offers.length,
            latency_ms: latencyMs,
            http_status: resp.status,
            message:
              offers.length > 0
                ? `Напрямую получено ${offers.length} реальных предложений с Ozon API.`
                : 'Ozon API ответил HTTP 200 JSON, но структура выдачи изменилась или товары не найдены.',
            checked_at: checkedAt,
            endpoint_hint: this.endpointHint,
            proxy_used: false,
            started: true,
            response_received: true,
            blocked_by_antibot: false,
            timed_out: false,
            runtime_available: true,
            error_reason: offers.length > 0 ? undefined : 'Не удалось извлечь карточки из ответа Ozon JSON.',
          },
        };
      }

      detail = blockedByAntibot
        ? `Ozon вернул антибот/ограничение (HTTP ${resp.status}). Используется резервный метапоиск; для прямого сбора нужен локальный Playwright Chromium.`
        : `Ozon вернул HTTP ${resp.status} (${contentType.split(';')[0] || 'не JSON'}).`;
    } catch (err) {
      clearTimeout(timer);
      timedOut = err instanceof Error && err.name === 'AbortError';
      detail = timedOut
        ? `Таймаут соединения с ozon.ru (${timeoutMs} мс). Для прямого сбора нужен прокси РФ / Playwright Chromium.`
        : 'Прямое соединение с ozon.ru недоступно с облачного IP. Используется резервный метапоиск; для прямого composer-api.bx нужен Playwright Chromium.';
    }

    return {
      offers: [],
      status: {
        marketplace: 'ozon',
        label: this.label,
        state: blockedByAntibot ? 'antibot_blocked' : timedOut ? 'timeout' : 'runtime_unavailable',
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
        runtime_available: false,
        error_reason: detail,
      },
    };
  }
}

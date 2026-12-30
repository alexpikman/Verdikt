import {
  BaseAdapter,
  formatDeliveryText,
  sanitizeExternalMarketplaceUrl,
  toProxyImageUrl,
  type AdapterFetchContext,
  type AdapterResult,
} from './base';
import { fetchWithOptionalProxy } from '../network';
import type { RawMarketplaceOffer } from '../../shared/types';

interface WbProduct {
  id?: number;
  name?: string;
  brand?: string;
  supplier?: string;
  salePriceU?: number;
  priceU?: number;
  reviewRating?: number;
  rating?: number;
  feedbacks?: number;
  time1?: number;
  time2?: number;
  totalQuantity?: number;
  sizes?: Array<{
    price?: {
      basic?: number;
      product?: number;
      total?: number;
    };
  }>;
}

interface WbResponse {
  data?: {
    products?: WbProduct[];
  };
  products?: WbProduct[];
}

interface WbCardJson {
  nm_id?: number;
  imt_id?: number;
  imt_name?: string;
  subj_name?: string;
  selling?: {
    brand_name?: string;
    supplier_id?: number;
  };
  media?: {
    photo_count?: number;
  };
}

interface WbSellersJson {
  supplierName?: string;
  supplierFullName?: string;
}

interface WbPriceHistoryPoint {
  dt?: number;
  price?: {
    RUB?: number;
  };
}

interface WbFeedbacksJson {
  valuation?: string | number;
  feedbackCount?: number;
  feedbackCountWithText?: number;
}

/**
 * Exact Wildberries CDN basket host formula from article ID.
 */
export function resolveWbBasket(vol: number): string {
  if (vol <= 143) return '01';
  if (vol <= 287) return '02';
  if (vol <= 431) return '03';
  if (vol <= 719) return '04';
  if (vol <= 1007) return '05';
  if (vol <= 1061) return '06';
  if (vol <= 1115) return '07';
  if (vol <= 1169) return '08';
  if (vol <= 1313) return '09';
  if (vol <= 1601) return '10';
  if (vol <= 1655) return '11';
  if (vol <= 1919) return '12';
  if (vol <= 2045) return '13';
  if (vol <= 2189) return '14';
  if (vol <= 2405) return '15';
  if (vol <= 2621) return '16';
  if (vol <= 2837) return '17';
  if (vol <= 3053) return '18';
  if (vol <= 3269) return '19';
  if (vol <= 3485) return '20';
  if (vol <= 3701) return '21';
  if (vol <= 3917) return '22';
  if (vol <= 4133) return '23';
  if (vol <= 4349) return '24';
  if (vol <= 4565) return '25';
  if (vol <= 4877) return '26';
  if (vol <= 5189) return '27';
  if (vol <= 5501) return '28';
  return '29';
}

export function buildWbImageUrls(sku: number | string): {
  thumb: string | null;
  big: string | null;
} {
  const num = Number(sku);
  if (!Number.isInteger(num) || num <= 0) return { thumb: null, big: null };
  const vol = Math.floor(num / 100000);
  const part = Math.floor(num / 1000);
  const basket = resolveWbBasket(vol);
  const base = `https://basket-${basket}.wbbasket.ru/vol${vol}/part${part}/${num}/images`;
  return {
    thumb: toProxyImageUrl(`${base}/c246x328/1.webp`),
    big: toProxyImageUrl(`${base}/big/1.webp`),
  };
}

/**
 * Extracts real Wildberries article IDs from URLs or numeric lists in the search bar.
 */
export function extractWbSkus(query: string): string[] {
  const skus = new Set<string>();
  const urlMatches = query.matchAll(/wildberries\.ru\/catalog\/(\d{6,11})/gi);
  for (const m of urlMatches) {
    if (m[1]) skus.add(m[1]);
  }
  const stripped = query.replace(/https?:\/\/\S+/gi, ' ');
  const tokens = stripped.split(/[\s,;]+/).filter(Boolean);
  // Treat as SKU lookup if all meaningful tokens are 6..11-digit numbers
  if (tokens.length > 0 && tokens.every((t) => /^\d{6,11}$/.test(t))) {
    for (const t of tokens) skus.add(t);
  }
  return Array.from(skus).slice(0, 12);
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 4500,
  proxyUrl?: string | null,
): Promise<{ data: T | null; proxyUsed: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { response: res, proxyUsed } = await fetchWithOptionalProxy(
      url,
      {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'ru-RU,ru;q=0.9',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      },
      proxyUrl,
    );
    if (!res.ok) return { data: null, proxyUsed };
    return { data: (await res.json()) as T, proxyUsed };
  } catch {
    return { data: null, proxyUsed: Boolean(proxyUrl) };
  } finally {
    clearTimeout(timer);
  }
}

async function checkImageExists(rawUrl: string, timeoutMs = 3500): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(rawUrl, { method: 'HEAD', signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSingleWbCard(
  sku: string,
  dest: number,
  proxyUrl?: string | null,
): Promise<{ offer: RawMarketplaceOffer | null; proxyUsed: boolean }> {
  const num = Number(sku);
  if (!Number.isInteger(num) || num <= 0) return { offer: null, proxyUsed: false };

  const vol = Math.floor(num / 100000);
  const part = Math.floor(num / 1000);
  const primaryBasket = resolveWbBasket(vol);
  const baseUrl = `https://basket-${primaryBasket}.wbbasket.ru/vol${vol}/part${part}/${num}`;

  const [cardRes, sellersRes, histRes, detailRes] = await Promise.all([
    fetchJsonWithTimeout<WbCardJson>(`${baseUrl}/info/ru/card.json`, 4500, proxyUrl),
    fetchJsonWithTimeout<WbSellersJson>(`${baseUrl}/info/sellers.json`, 4000, proxyUrl),
    fetchJsonWithTimeout<WbPriceHistoryPoint[]>(`${baseUrl}/info/price-history.json`, 4000, proxyUrl),
    fetchJsonWithTimeout<WbResponse>(
      `https://card.wb.ru/cards/v2/detail?appType=1&curr=rub&dest=${Math.trunc(dest)}&spp=30&nm=${num}`,
      3500,
      proxyUrl,
    ),
  ]);
  const cardJson = cardRes.data;
  const sellersJson = sellersRes.data;
  const histJson = histRes.data;
  const detailJson = detailRes.data;
  const anyProxyUsed = cardRes.proxyUsed || sellersRes.proxyUsed || histRes.proxyUsed || detailRes.proxyUsed;

  if (!cardJson && !detailJson?.data?.products?.length) {
    return { offer: null, proxyUsed: anyProxyUsed };
  }

  const detail = detailJson?.data?.products?.[0];
  const title = (detail?.name ?? cardJson?.imt_name ?? cardJson?.subj_name ?? '').trim();
  if (!title) return { offer: null, proxyUsed: anyProxyUsed };

  const brand = (detail?.brand ?? cardJson?.selling?.brand_name ?? '').trim();
  const seller = (
    detail?.supplier ??
    sellersJson?.supplierName ??
    sellersJson?.supplierFullName ??
    'Продавец Wildberries'
  ).trim();

  // Real price history from WB CDN
  const parsedHistory: Array<{ dt: number; price: number }> = [];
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
  const latestHistoryPrice =
    parsedHistory.length > 0 ? parsedHistory[parsedHistory.length - 1].price : 0;

  const price = liveSaleKop > 0 ? Math.round(liveSaleKop / 100) : latestHistoryPrice;
  const oldPrice =
    liveOldKop > liveSaleKop && liveSaleKop > 0 ? Math.round(liveOldKop / 100) : null;

  // Real rating / feedbacks (card.wb.ru or feedbacks2.wb.ru)
  let rating = detail?.reviewRating ?? detail?.rating ?? 0;
  let reviewsCount = detail?.feedbacks ?? 0;
  if ((rating === 0 || reviewsCount === 0) && cardJson?.imt_id) {
    const fbRes = await fetchJsonWithTimeout<WbFeedbacksJson>(
      `https://feedbacks2.wb.ru/feedbacks/v2/${cardJson.imt_id}`,
      3500,
      proxyUrl,
    );
    const fb = fbRes.data;
    if (fb) {
      const parsedVal = typeof fb.valuation === 'string' ? parseFloat(fb.valuation) : Number(fb.valuation ?? 0);
      if (Number.isFinite(parsedVal) && parsedVal > 0) rating = parsedVal;
      if (typeof fb.feedbackCount === 'number' && fb.feedbackCount > 0) {
        reviewsCount = fb.feedbackCount;
      }
    }
  }

  const rawThumb = `${baseUrl}/images/c246x328/1.webp`;
  const rawBig = `${baseUrl}/images/big/1.webp`;
  const hasImage =
    (cardJson?.media?.photo_count ?? 0) > 0 || (await checkImageExists(rawThumb, 3000));

  const deliveryHours = detail
    ? Math.max(12, Math.round((detail.time1 ?? 24) + (detail.time2 ?? 18)))
    : 48;

  const sourceNote =
    liveSaleKop > 0
      ? 'WB live card.wb.ru + wbbasket.ru'
      : latestHistoryPrice > 0
        ? 'WB wbbasket.ru (цена из price-history.json, card.wb.ru ограничен 403)'
        : 'WB wbbasket.ru (карточка и фото получены, цена скрыта 403)';

  return {
    offer: {
      marketplace: 'wildberries',
      sku: String(num),
      title,
      brand,
      price,
      old_price: oldPrice,
      currency: 'RUB',
      rating: Number(Math.max(0, Math.min(5, rating)).toFixed(1)),
      reviews_count: Math.max(0, Math.trunc(reviewsCount)),
      delivery_hours: deliveryHours,
      delivery_text: detail ? formatDeliveryText(deliveryHours) : 'Уточняется в WB',
      url: sanitizeExternalMarketplaceUrl(
        `https://www.wildberries.ru/catalog/${num}/detail.aspx`,
        ['www.wildberries.ru', 'wildberries.ru'],
      ),
      image_url: hasImage ? toProxyImageUrl(rawThumb) : null,
      image_big_url: hasImage ? toProxyImageUrl(rawBig) : null,
      in_stock: detail ? (detail.totalQuantity ?? 1) > 0 : true,
      seller,
      source_note: sourceNote,
      price_history: parsedHistory,
    },
    proxyUsed: anyProxyUsed,
  };
}

export class WildberriesAdapter extends BaseAdapter {
  readonly marketplace = 'wildberries' as const;
  readonly label = 'Wildberries';
  readonly endpointHint = 'search.wb.ru v9 / u-search.wb.ru v18 + wbbasket.ru';

  async search(ctx: AdapterFetchContext): Promise<AdapterResult> {
    const started = Date.now();
    const checkedAt = new Date().toISOString();
    const safeDest = Number.isFinite(ctx.dest) ? Math.trunc(ctx.dest) : -1257786;
    const activeProxyUrl = ctx.resolvedProxyUrl ?? null;

    // Path A: Real SKU / WB URL lookup via wbbasket.ru CDN (works live without datacenter block!)
    const directSkus = extractWbSkus(ctx.query);
    if (directSkus.length > 0) {
      const results = await Promise.all(directSkus.map((sku) => fetchSingleWbCard(sku, safeDest, activeProxyUrl)));
      const validOffers = results.map((r) => r.offer).filter((o): o is RawMarketplaceOffer => o !== null);
      const anyProxyUsed = results.some((r) => r.proxyUsed);
      const latencyMs = Date.now() - started;

      if (validOffers.length === 0) {
        return {
          offers: [],
          status: {
            marketplace: 'wildberries',
            label: this.label,
            state: 'http_error',
            offers_count: 0,
            live_offers_count: 0,
            latency_ms: latencyMs,
            http_status: 404,
            message: `Не удалось получить карточки WB для артикулов: ${directSkus.join(', ')}. Проверьте правильность артикулов.`,
            checked_at: checkedAt,
            endpoint_hint: 'basket-*.wbbasket.ru/info/ru/card.json',
            proxy_used: anyProxyUsed,
            started: true,
            response_received: true,
            blocked_by_antibot: false,
            timed_out: false,
            runtime_available: true,
            error_reason: 'Карточки не найдены на CDN wbbasket.ru по указанным артикулам.',
          },
        };
      }

      const pricedCount = validOffers.filter((o) => o.price > 0).length;
      return {
        offers: validOffers,
        status: {
          marketplace: 'wildberries',
          label: this.label,
          state: 'ok',
          offers_count: validOffers.length,
          live_offers_count: validOffers.length,
          latency_ms: latencyMs,
          http_status: 200,
          message: `Загружено ${validOffers.length} реальных карточек WB с фото (${pricedCount} с ценой, dest=${safeDest}).`,
          checked_at: checkedAt,
          endpoint_hint: 'basket-*.wbbasket.ru/info/ru/card.json + price-history.json',
          proxy_used: anyProxyUsed,
          started: true,
          response_received: true,
          blocked_by_antibot: false,
          timed_out: false,
          runtime_available: true,
        },
      };
    }

    // Path B: Real WB public keyword search API (try multiple current public endpoints)
    const totalBudgetMs = Math.max(3500, ctx.timeoutMs ?? 6000);
    const params = new URLSearchParams({
      ab_testing: 'false',
      appType: '1',
      curr: 'rub',
      dest: String(safeDest),
      hide_dtype: '10',
      lang: 'ru',
      page: '1',
      query: ctx.query.trim(),
      resultset: 'catalog',
      sort: 'popular',
      spp: '30',
      suppressSpellcheck: 'false',
    });

    const endpoints = [
      `https://search.wb.ru/exactmatch/ru/common/v9/search?${params.toString()}`,
      `https://u-search.wb.ru/exactmatch/ru/common/v18/search?${params.toString()}`,
      `https://search.wb.ru/exactmatch/ru/common/v13/search?${params.toString()}`,
    ];

    let lastHttpStatus: number | null = null;
    let lastErrorReason = '';
    let anyResponse = false;
    let anyAntibot = false;
    let anyTimeout = false;
    let usedProxy = false;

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
        const fetched = await fetchWithOptionalProxy(
          url,
          {
            method: 'GET',
            signal: controller.signal,
            headers: {
              Accept: 'application/json',
              'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8',
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Referer: 'https://www.wildberries.ru/',
              Origin: 'https://www.wildberries.ru',
            },
          },
          activeProxyUrl,
        );
        const response = fetched.response;
        if (fetched.proxyUsed) usedProxy = true;
        clearTimeout(timer);
        anyResponse = true;
        lastHttpStatus = response.status;

        if (response.status === 403 || response.status === 429) {
          anyAntibot = true;
          lastErrorReason =
            response.status === 403
              ? 'Антибот WB (HTTP 403) блокирует поиск по названию с облачных IP.'
              : 'Wildberries ограничил частоту запросов (HTTP 429).';
          // Both search.wb.ru & u-search share IP rate-limiting; if 403 on v9 try v18 once, stop on 429
          if (response.status === 429) break;
          continue;
        }

        if (!response.ok) {
          lastErrorReason = `Wildberries вернул HTTP ${response.status}.`;
          continue;
        }

        const data = (await response.json()) as WbResponse;
        const products = data.data?.products ?? data.products ?? [];
        const normalized: RawMarketplaceOffer[] = [];

        for (const item of products.slice(0, Math.max(1, Math.min(ctx.limit, 20)))) {
          const sku = item.id ? String(item.id) : '';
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
            marketplace: 'wildberries',
            platform_name: 'Wildberries',
            brand_color: '#CB11AB',
            sku,
            title: String(item.name).trim(),
            brand: String(item.brand ?? '').trim(),
            price,
            old_price: oldPrice,
            price_display: `${price.toLocaleString('ru-RU')} ₽`,
            currency: 'RUB',
            rating: Number(Math.max(0, Math.min(5, rawRating)).toFixed(1)),
            reviews_count: Math.max(0, Math.trunc(item.feedbacks ?? 0)),
            delivery_hours: deliveryHours,
            delivery_text: formatDeliveryText(deliveryHours),
            url: sanitizeExternalMarketplaceUrl(
              `https://www.wildberries.ru/catalog/${sku}/detail.aspx`,
              ['www.wildberries.ru', 'wildberries.ru'],
            ),
            image_url: images.thumb,
            image_big_url: images.big,
            in_stock: (item.totalQuantity ?? 1) > 0,
            seller: String(item.supplier ?? 'Wildberries Seller').trim(),
            source_note: 'Прямой парсинг WB search API',
          });
        }

        const latencyMs = Date.now() - started;
        return {
          offers: normalized,
          status: {
            marketplace: 'wildberries',
            label: this.label,
            state: normalized.length > 0 ? 'ok' : 'http_error',
            offers_count: normalized.length,
            live_offers_count: normalized.length,
            latency_ms: latencyMs,
            http_status: response.status,
            message:
              normalized.length > 0
                ? `Напрямую получено ${normalized.length} реальных офферов с изображениями (dest=${safeDest}).`
                : 'WB search API ответил HTTP 200, но товары по запросу не найдены.',
            checked_at: checkedAt,
            endpoint_hint: new URL(url).hostname,
            proxy_used: usedProxy,
            started: true,
            response_received: true,
            blocked_by_antibot: false,
            timed_out: false,
            runtime_available: true,
            error_reason: normalized.length > 0 ? undefined : 'Пустая выдача WB search API.',
          },
        };
      } catch (err) {
        clearTimeout(timer);
        const isTimeout = err instanceof Error && err.name === 'AbortError';
        if (isTimeout) anyTimeout = true;
        lastErrorReason = isTimeout
          ? `Таймаут WB API (${perAttemptMs} мс).`
          : `Сетевая ошибка WB API: ${err instanceof Error ? err.message : 'fetch failed'}.`;
      }
    }

    const latencyMs = Date.now() - started;
    const state = anyAntibot ? 'antibot_blocked' : anyTimeout ? 'timeout' : lastHttpStatus ? 'http_error' : 'error';
    const proxyHint = usedProxy
      ? ' (запрос выполнен через прокси — возможно IP прокси тоже ограничен или нужен Playwright)'
      : ' (выполнен прямой запрос)';

    return {
      offers: [],
      status: {
        marketplace: 'wildberries',
        label: this.label,
        state,
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: latencyMs,
        http_status: lastHttpStatus,
        message: anyAntibot
          ? `${lastErrorReason} Поиск по названию выполняется через резервный метапоиск; прямые артикулы/ссылки WB работают без ограничений${proxyHint}.`
          : lastErrorReason || 'Не удалось получить выдачу Wildberries.',
        checked_at: checkedAt,
        endpoint_hint: this.endpointHint,
        proxy_used: usedProxy,
        started: true,
        response_received: anyResponse,
        blocked_by_antibot: anyAntibot,
        timed_out: anyTimeout,
        runtime_available: true,
        error_reason: lastErrorReason || 'Wildberries недоступен с текущего IP.',
      },
    };
  }
}

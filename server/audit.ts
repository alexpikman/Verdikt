import type { AuditProbeResult } from '../shared/types';
import { saveAuditLogs } from './db';
import { fetchWithOptionalProxy, resolveEffectiveProxy } from './network';

interface AuditTarget {
  id: string;
  name: string;
  domain: string;
  category_id: string;
  parser_type: AuditProbeResult['parser_type'];
  url: string;
  note: string;
}

const AUDIT_TARGETS: AuditTarget[] = [
  {
    id: 'wb_cdn',
    name: 'Wildberries CDN (SKU / фото / история)',
    domain: 'basket-*.wbbasket.ru',
    category_id: 'products',
    parser_type: 'direct_json',
    url: 'https://basket-14.wbbasket.ru/vol2116/part211695/211695539/info/ru/card.json',
    note: 'Прямой JSON карточек, цен, продавцов и фото.',
  },
  {
    id: 'wb_feedbacks',
    name: 'Wildberries Отзывы (feedbacks2)',
    domain: 'feedbacks2.wb.ru',
    category_id: 'products',
    parser_type: 'direct_json',
    url: 'https://feedbacks2.wb.ru/feedbacks/v2/204453034',
    note: 'Реальные оценки и количество отзывов WB.',
  },
  {
    id: 'wb_search',
    name: 'Wildberries Поиск (search.wb.ru)',
    domain: 'search.wb.ru',
    category_id: 'products',
    parser_type: 'playwright_needed',
    url: 'https://search.wb.ru/exactmatch/ru/common/v9/search?appType=1&curr=rub&dest=-1257786&page=1&query=%D0%BD%D0%B0%D1%83%D1%88%D0%BD%D0%B8%D0%BA%D0%B8&resultset=catalog&sort=popular&spp=30',
    note: 'Поиск по ключевым словам с облачных IP часто блокируется (403).',
  },
  {
    id: 'yandex_market',
    name: 'Яндекс Маркет (SSR выдача)',
    domain: 'market.yandex.ru',
    category_id: 'products',
    parser_type: 'direct_html',
    url: 'https://market.yandex.ru/search?text=%D0%BD%D0%B0%D1%83%D1%88%D0%BD%D0%B8%D0%BA%D0%B8',
    note: 'Прямой SSR JSON (при частых запросах включается SmartCaptcha).',
  },
  {
    id: 'otzovik',
    name: 'Отзовик (независимые отзывы)',
    domain: 'otzovik.com',
    category_id: 'products',
    parser_type: 'direct_html',
    url: 'https://otzovik.com/?search_text=%D0%BD%D0%B0%D1%83%D1%88%D0%BD%D0%B8%D0%BA%D0%B8',
    note: 'Прямой парсинг ссылок, оценок и числа отзывов.',
  },
  {
    id: 'ozon',
    name: 'Ozon',
    domain: 'ozon.ru',
    category_id: 'products',
    parser_type: 'playwright_needed',
    url: 'https://www.ozon.ru/',
    note: 'Требует локальный Python/Playwright или прокси РФ.',
  },
  {
    id: 'dns',
    name: 'DNS',
    domain: 'dns-shop.ru',
    category_id: 'products',
    parser_type: 'playwright_needed',
    url: 'https://www.dns-shop.ru/',
    note: 'Защита антибот (401/403) для прямых HTTP-запросов.',
  },
  {
    id: 'mvideo',
    name: 'М.Видео',
    domain: 'mvideo.ru',
    category_id: 'products',
    parser_type: 'playwright_needed',
    url: 'https://www.mvideo.ru/product-list-page?q=iPhone+16',
    note: 'JS-проверка / антибот при прямых HTTP-запросах.',
  },
  {
    id: 'citilink',
    name: 'Ситилинк',
    domain: 'citilink.ru',
    category_id: 'products',
    parser_type: 'playwright_needed',
    url: 'https://www.citilink.ru/search/?text=iPhone+16',
    note: 'Ограничение частоты HTTP 429 на облачных IP.',
  },
  {
    id: 'avito',
    name: 'Авито',
    domain: 'avito.ru',
    category_id: 'products',
    parser_type: 'playwright_needed',
    url: 'https://www.avito.ru/',
    note: 'Антибот / лимит запросов (429) на облачных IP.',
  },
  {
    id: 'irecommend',
    name: 'Irecommend',
    domain: 'irecommend.ru',
    category_id: 'products',
    parser_type: 'grounded_search',
    url: 'https://irecommend.ru/',
    note: 'Доступен через поисковый индекс при свободной квоте.',
  },
  {
    id: 'profi',
    name: 'Профи.ру',
    domain: 'profi.ru',
    category_id: 'services',
    parser_type: 'direct_html',
    url: 'https://profi.ru/remont/',
    note: 'Доступность каталога услуг и специалистов.',
  },
  {
    id: 'cian',
    name: 'Циан',
    domain: 'cian.ru',
    category_id: 'real_estate',
    parser_type: 'playwright_needed',
    url: 'https://www.cian.ru/',
    note: 'Защита капчей при автоматических запросах.',
  },
  {
    id: 'twogis',
    name: '2ГИС',
    domain: '2gis.ru',
    category_id: 'restaurants',
    parser_type: 'playwright_needed',
    url: 'https://2gis.ru/',
    note: 'Часто отдаёт капчу для облачных IP.',
  },
  {
    id: 'hoff',
    name: 'Hoff',
    domain: 'hoff.ru',
    category_id: 'furniture',
    parser_type: 'playwright_needed',
    url: 'https://hoff.ru/',
    note: 'Требует прокси или браузерный рендер.',
  },
  {
    id: 'hh_api',
    name: 'HeadHunter API',
    domain: 'api.hh.ru',
    category_id: 'jobs',
    parser_type: 'api_key_needed',
    url: 'https://api.hh.ru/vacancies?text=react&per_page=1',
    note: 'Публичное API вакансий (при 403 нужен User-Agent/ключ приложения).',
  },
];

async function probeTarget(target: AuditTarget, proxyUrl: string | null): Promise<AuditProbeResult> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const { response } = await fetchWithOptionalProxy(
      target.url,
      {
        method: 'GET',
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent':
            target.id === 'hh_api'
              ? 'VerdiktMetaAggregator/1.0'
              : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: target.parser_type === 'direct_json' ? 'application/json' : 'text/html,application/xhtml+xml,*/*;q=0.8',
          'Accept-Language': 'ru-RU,ru;q=0.9',
        },
      },
      proxyUrl,
    );
    clearTimeout(timer);
    const latency = Date.now() - started;

    const text = await response.text();
    const isCaptcha =
      response.url.includes('showcaptcha') ||
      /Вы не робот\?|smartcaptcha|showcaptcha|recaptcha|ddos-guard|qrator/i.test(text.slice(0, 8000));

    let status: AuditProbeResult['status'] = 'ok';
    let details = target.note;

    if (isCaptcha) {
      status = 'captcha';
      details = `Обнаружена капча (${response.status}, ${latency} мс). ${target.note}`;
    } else if (response.status === 429) {
      status = 'rate_limited';
      details = `Лимит запросов HTTP 429 (${latency} мс). ${target.note}`;
    } else if (response.status === 401 || response.status === 403) {
      status = 'blocked';
      details = `Доступ ограничен HTTP ${response.status} (${latency} мс). ${target.note}`;
    } else if (!response.ok) {
      status = 'error';
      details = `HTTP ${response.status} (${latency} мс). ${target.note}`;
    } else {
      details = `Отвечает штатно (HTTP ${response.status}, ${latency} мс, ${Math.round(text.length / 1024)} КБ). ${target.note}`;
    }

    return {
      id: target.id,
      name: target.name,
      domain: target.domain,
      category_id: target.category_id,
      parser_type: target.parser_type,
      status,
      http_status: response.status,
      latency_ms: latency,
      details,
      checked_at: checkedAt,
    };
  } catch (err) {
    clearTimeout(timer);
    const latency = Date.now() - started;
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      id: target.id,
      name: target.name,
      domain: target.domain,
      category_id: target.category_id,
      parser_type: target.parser_type,
      status: 'unreachable',
      http_status: null,
      latency_ms: latency,
      details: isTimeout
        ? `Таймаут 5 сек. ${target.note}`
        : `Недоступен с облачного IP (${err instanceof Error ? err.message : 'fetch failed'}). ${target.note}`,
      checked_at: checkedAt,
    };
  }
}

export async function runLiveStoreAudit(): Promise<AuditProbeResult[]> {
  const route = resolveEffectiveProxy();
  // Run in gentle batches of 4 to avoid triggering rate limits on our own IP
  const results: AuditProbeResult[] = [];
  for (let i = 0; i < AUDIT_TARGETS.length; i += 4) {
    const batch = AUDIT_TARGETS.slice(i, i + 4);
    const batchResults = await Promise.all(batch.map((t) => probeTarget(t, route.proxyUrl)));
    results.push(...batchResults);
  }
  saveAuditLogs(results);
  return results;
}

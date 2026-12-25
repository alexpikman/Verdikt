import {
  BaseAdapter,
  validateProxyUrl,
  type AdapterFetchContext,
  type AdapterResult,
} from './base';

export class OzonAdapter extends BaseAdapter {
  readonly marketplace = 'ozon' as const;
  readonly label = 'Ozon';
  readonly endpointHint = 'composer-api.bx/page/json/v2 (Playwright Chromium)';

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
        },
      };
    }

    const proxyConfigured = Boolean(proxyValidation.sanitized);

    // Attempt lightweight direct probe to report real HTTP/network status without fabricating offers
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    let httpStatus: number | null = null;
    let detail = '';
    try {
      const resp = await fetch('https://www.ozon.ru/', {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'ru-RU,ru;q=0.9',
        },
      });
      httpStatus = resp.status;
      detail = `Ozon вернул HTTP ${resp.status} (антибот). Для перехвата composer-api.bx и фото карточек запустите локальный Python-бэкенд с Playwright Chromium.`;
    } catch (err) {
      detail =
        err instanceof Error && err.name === 'AbortError'
          ? 'Таймаут соединения с ozon.ru из облачного контейнера. Запустите Python-бэкенд локально с Playwright Chromium.'
          : 'Соединение с ozon.ru недоступно из облачного контейнера. Реальный сбор Ozon composer-api.bx работает через локальный Python-бэкенд (Playwright Chromium).';
    } finally {
      clearTimeout(timer);
    }

    return {
      offers: [],
      status: {
        marketplace: 'ozon',
        label: this.label,
        state: httpStatus === 403 || httpStatus === 429 ? 'antibot_blocked' : 'runtime_unavailable',
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: Date.now() - started,
        http_status: httpStatus,
        message: detail,
        checked_at: checkedAt,
        endpoint_hint: this.endpointHint,
        proxy_used: proxyConfigured,
      },
    };
  }
}

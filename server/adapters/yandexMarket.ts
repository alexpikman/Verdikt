import { BaseAdapter, type AdapterFetchContext, type AdapterResult } from './base';

export class YandexMarketAdapter extends BaseAdapter {
  readonly marketplace = 'yandex_market' as const;
  readonly label = 'Яндекс Маркет';
  readonly endpointHint = 'api.partner.market.yandex.ru (YANDEX_MARKET_API_KEY)';

  async search(_ctx: AdapterFetchContext): Promise<AdapterResult> {
    const started = Date.now();
    const hasKey = Boolean(process.env.YANDEX_MARKET_API_KEY?.trim());

    return {
      offers: [],
      status: {
        marketplace: 'yandex_market',
        label: this.label,
        state: 'not_configured',
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: Date.now() - started,
        http_status: null,
        message: hasKey
          ? 'Ключ обнаружен, но поисковый коннектор YandexMarketAdapter остаётся скелетом для расширения.'
          : 'Адаптер не настроен: задайте YANDEX_MARKET_API_KEY в переменных окружения.',
        checked_at: new Date().toISOString(),
        endpoint_hint: this.endpointHint,
        proxy_used: false,
      },
    };
  }
}

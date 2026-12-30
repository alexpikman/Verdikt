import { ProxyAgent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from 'undici';
import type {
  NetworkEgressMode,
  NetworkProbeId,
  NetworkProbeResult,
  NetworkProbeSample,
  NetworkSummary,
} from '../shared/types';
import { getNetworkSettings } from './db';
import { getLocalProxyUrlIfRunning, getXraySummary } from './xray';

const agentCache = new Map<string, ProxyAgent>();
const MAX_CACHED_AGENTS = 4;

export function maskProxyUrl(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    const portPart = u.port ? `:${u.port}` : '';
    return `${u.protocol}//${u.hostname}${portPart}`;
  } catch {
    return null;
  }
}

/**
 * Validates a server-admin-provided SCRAPER_PROXY_URL environment variable.
 * Loopback addresses (127.0.0.1/localhost) are permitted here because server admins
 * commonly run local Xray/Privoxy/Squid forwarders; cloud metadata IPs remain blocked.
 */
export function validateServerProxyUrl(raw?: string | null): { valid: boolean; sanitized?: string; error?: string } {
  if (!raw || !raw.trim()) return { valid: true, sanitized: undefined };
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { valid: false, error: 'Некорректный формат SCRAPER_PROXY_URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Для Node fetch прокси поддерживаются схемы http:// и https://' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === '0.0.0.0' || host.startsWith('169.254.')) {
    return { valid: false, error: 'Адрес прокси заблокирован политикой безопасности' };
  }
  return { valid: true, sanitized: parsed.toString() };
}

function getProxyAgent(proxyUrl: string): ProxyAgent {
  const existing = agentCache.get(proxyUrl);
  if (existing) return existing;

  if (agentCache.size >= MAX_CACHED_AGENTS) {
    const oldestKey = agentCache.keys().next().value;
    if (oldestKey) {
      const old = agentCache.get(oldestKey);
      agentCache.delete(oldestKey);
      void old?.close().catch(() => undefined);
    }
  }

  const agent = new ProxyAgent({
    uri: proxyUrl,
    connect: { timeout: 6000 },
  });
  agentCache.set(proxyUrl, agent);
  return agent;
}

export interface ProxyFetchOutcome {
  response: Response;
  proxyUsed: boolean;
}

/**
 * Performs an HTTP(S) fetch, genuinely routing traffic through a ProxyAgent dispatcher
 * when a valid HTTP(S) proxy URL is provided.
 */
export async function fetchWithOptionalProxy(
  url: string,
  init: RequestInit,
  proxyUrl?: string | null,
): Promise<ProxyFetchOutcome> {
  const validated = validateServerProxyUrl(proxyUrl);
  if (validated.valid && validated.sanitized) {
    const agent = getProxyAgent(validated.sanitized);
    const undiciInit: UndiciRequestInit = {
      method: init.method,
      headers: init.headers as UndiciRequestInit['headers'],
      body: init.body as UndiciRequestInit['body'],
      redirect: init.redirect,
      signal: init.signal as UndiciRequestInit['signal'],
      dispatcher: agent,
    };
    const response = (await undiciFetch(url, undiciInit)) as unknown as Response;
    return { response, proxyUsed: true };
  }

  const response = await fetch(url, init);
  return { response, proxyUsed: false };
}

export interface ResolvedProxyRoute {
  mode: NetworkEgressMode;
  proxyUrl: string | null;
  source: 'xray' | 'env' | 'none';
  masked: string | null;
  warning: string | null;
}

export function resolveEffectiveProxy(modeOverride?: 'current' | NetworkEgressMode): ResolvedProxyRoute {
  const saved = getNetworkSettings();
  const mode: NetworkEgressMode =
    modeOverride === 'direct' || modeOverride === 'proxy' ? modeOverride : saved.mode;

  if (mode === 'direct') {
    return {
      mode: 'direct',
      proxyUrl: null,
      source: 'none',
      masked: null,
      warning: null,
    };
  }

  // Priority 1: running local Xray HTTP inbound
  const xrayUrl = getLocalProxyUrlIfRunning();
  if (xrayUrl) {
    return {
      mode: 'proxy',
      proxyUrl: xrayUrl,
      source: 'xray',
      masked: maskProxyUrl(xrayUrl),
      warning: null,
    };
  }

  // Priority 2: server-side SCRAPER_PROXY_URL env variable
  const envRaw = process.env.SCRAPER_PROXY_URL?.trim();
  if (envRaw) {
    const validated = validateServerProxyUrl(envRaw);
    if (validated.valid && validated.sanitized) {
      return {
        mode: 'proxy',
        proxyUrl: validated.sanitized,
        source: 'env',
        masked: maskProxyUrl(validated.sanitized),
        warning: null,
      };
    }
    return {
      mode: 'proxy',
      proxyUrl: null,
      source: 'none',
      masked: null,
      warning: validated.error ?? 'SCRAPER_PROXY_URL задан с ошибкой.',
    };
  }

  const xray = getXraySummary();
  const reason = !xray.configured
    ? 'Режим «Через прокси» выбран, но ни Xray, ни SCRAPER_PROXY_URL не настроены.'
    : !xray.binary_available
      ? 'Режим «Через прокси» выбран, но бинарник xray не установлен в этом контейнере (задайте SCRAPER_PROXY_URL или запустите Xray на VPS).'
      : xray.state !== 'running'
        ? 'Режим «Через прокси» выбран, но локальный Xray сейчас остановлен.'
        : 'Прокси недоступен.';

  return {
    mode: 'proxy',
    proxyUrl: null,
    source: 'none',
    masked: null,
    warning: reason,
  };
}

export function getNetworkSummary(): NetworkSummary {
  const saved = getNetworkSettings();
  const xray = getXraySummary();
  const resolved = resolveEffectiveProxy(saved.mode);
  const envRaw = process.env.SCRAPER_PROXY_URL?.trim() || null;
  const envValid = envRaw ? validateServerProxyUrl(envRaw).valid : false;

  let effectiveRoute: NetworkSummary['effective_route'] = 'direct';
  if (saved.mode === 'proxy') {
    if (resolved.source === 'xray') effectiveRoute = 'xray';
    else if (resolved.source === 'env') effectiveRoute = 'env_proxy';
    else effectiveRoute = 'proxy_unavailable';
  }

  return {
    mode: saved.mode,
    effective_route: effectiveRoute,
    proxy_source: resolved.source,
    proxy_target_masked: resolved.masked,
    xray_state: xray.state,
    xray_running: xray.state === 'running',
    env_proxy_configured: Boolean(envRaw && envValid),
    env_proxy_masked: envRaw && envValid ? maskProxyUrl(envRaw) : null,
    warning: resolved.warning,
    updated_at: saved.updated_at || null,
  };
}

export async function probeEgressIp(
  modeRequested: 'current' | NetworkEgressMode,
  route: ResolvedProxyRoute,
): Promise<NetworkProbeResult> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const routeUsed = route.source === 'xray' ? 'xray' : route.source === 'env' ? 'env_proxy' : 'direct';

  if (modeRequested === 'proxy' && !route.proxyUrl) {
    return {
      id: 'egress_ip',
      label: 'Внешний IP и страна',
      endpoint: 'ipwho.is / ip-api.com',
      mode_requested: modeRequested,
      route_used: 'direct',
      proxy_used: false,
      status: 'proxy_unavailable',
      http_status: null,
      latency_ms: 0,
      items_count: 0,
      blocked_by_antibot: false,
      message: route.warning ?? 'Прокси не запущен или не настроен.',
      error_reason: route.warning ?? 'Прокси недоступен.',
      samples: [],
      checked_at: checkedAt,
    };
  }

  const targets = [
    { url: 'https://ipwho.is/', parser: 'ipwho' as const },
    { url: 'http://ip-api.com/json/?fields=status,message,query,country,countryCode,city,isp', parser: 'ipapi' as const },
  ];

  let lastErr = '';
  let lastStatus: number | null = null;
  for (const target of targets) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const { response, proxyUsed } = await fetchWithOptionalProxy(
        target.url,
        {
          method: 'GET',
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'User-Agent': 'VerdiktNetworkProbe/1.0',
          },
        },
        route.proxyUrl,
      );
      clearTimeout(timer);
      lastStatus = response.status;
      if (!response.ok) {
        lastErr = `HTTP ${response.status} от ${new URL(target.url).hostname}`;
        continue;
      }

      const json = (await response.json()) as Record<string, unknown>;
      const latencyMs = Date.now() - started;

      let ip = '';
      let country = '';
      let countryCode = '';
      let city = '';
      let isp = '';

      if (target.parser === 'ipwho') {
        if (json.success === false) {
          lastErr = String(json.message ?? 'ipwho.is вернул ошибку');
          continue;
        }
        ip = String(json.ip ?? '');
        country = String(json.country ?? '');
        countryCode = String(json.country_code ?? '');
        city = String(json.city ?? '');
        const conn = json.connection as { isp?: string; org?: string } | undefined;
        isp = String(conn?.isp ?? conn?.org ?? '');
      } else {
        if (json.status === 'fail') {
          lastErr = String(json.message ?? 'ip-api.com вернул ошибку');
          continue;
        }
        ip = String(json.query ?? '');
        country = String(json.country ?? '');
        countryCode = String(json.countryCode ?? '');
        city = String(json.city ?? '');
        isp = String(json.isp ?? '');
      }

      if (!ip) {
        lastErr = 'Пустой IP в ответе сервиса';
        continue;
      }

      const isRu = countryCode.toUpperCase() === 'RU';
      const geoSummary = [country, city].filter(Boolean).join(', ');
      const msg = isRu
        ? `Выходной IP ${ip} (${geoSummary}) — российский регион, подходит для WB и Ozon.`
        : `Выходной IP ${ip} (${geoSummary || countryCode || 'регион неизвестен'}) — не RU, прямой поиск WB/Ozon может блокироваться.`;

      return {
        id: 'egress_ip',
        label: 'Внешний IP и страна',
        endpoint: new URL(target.url).hostname,
        mode_requested: modeRequested,
        route_used: routeUsed,
        proxy_used: proxyUsed,
        status: 'ok',
        http_status: response.status,
        latency_ms: latencyMs,
        items_count: 1,
        blocked_by_antibot: false,
        message: msg,
        egress_info: {
          ip,
          country: country || undefined,
          country_code: countryCode || undefined,
          city: city || undefined,
          isp: isp || undefined,
        },
        samples: [],
        checked_at: checkedAt,
      };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err instanceof Error ? err.message : 'Сетевая ошибка';
    }
  }

  return {
    id: 'egress_ip',
    label: 'Внешний IP и страна',
    endpoint: 'ipwho.is / ip-api.com',
    mode_requested: modeRequested,
    route_used: routeUsed,
    proxy_used: Boolean(route.proxyUrl),
    status: lastErr.toLowerCase().includes('abort') ? 'timeout' : 'error',
    http_status: lastStatus,
    latency_ms: Date.now() - started,
    items_count: 0,
    blocked_by_antibot: false,
    message: `Не удалось определить внешний IP: ${lastErr}`,
    error_reason: lastErr,
    samples: [],
    checked_at: checkedAt,
  };
}

export interface RunNetworkProbesInput {
  mode: 'current' | NetworkEgressMode;
  probes: NetworkProbeId[];
  query: string;
  wbSku: string;
  dest: number;
}

export async function runNetworkProbes(
  input: RunNetworkProbesInput,
  adapters: {
    wb: { search: (ctx: { query: string; limit: number; dest: number; resolvedProxyUrl?: string | null; proxySource?: 'xray' | 'env' | 'none'; timeoutMs?: number }) => Promise<{ offers: Array<{ title: string; price: number; price_display?: string; url: string }>; status: { label: string; endpoint_hint: string; state: string; http_status: number | null; latency_ms: number; offers_count: number; live_offers_count: number; proxy_used: boolean; blocked_by_antibot?: boolean; message: string; error_reason?: string; checked_at: string } }> };
    ozon: { search: (ctx: { query: string; limit: number; dest: number; resolvedProxyUrl?: string | null; proxySource?: 'xray' | 'env' | 'none'; timeoutMs?: number }) => Promise<{ offers: Array<{ title: string; price: number; price_display?: string; url: string }>; status: { label: string; endpoint_hint: string; state: string; http_status: number | null; latency_ms: number; offers_count: number; live_offers_count: number; proxy_used: boolean; blocked_by_antibot?: boolean; message: string; error_reason?: string; checked_at: string } }> };
    ym: { search: (ctx: { query: string; limit: number; dest: number; resolvedProxyUrl?: string | null; proxySource?: 'xray' | 'env' | 'none'; timeoutMs?: number }) => Promise<{ offers: Array<{ title: string; price: number; price_display?: string; url: string }>; status: { label: string; endpoint_hint: string; state: string; http_status: number | null; latency_ms: number; offers_count: number; live_offers_count: number; proxy_used: boolean; blocked_by_antibot?: boolean; message: string; error_reason?: string; checked_at: string } }> };
    dns: { search: (ctx: { query: string; limit: number; dest: number; resolvedProxyUrl?: string | null; proxySource?: 'xray' | 'env' | 'none'; timeoutMs?: number }) => Promise<{ offers: Array<{ title: string; price: number; price_display?: string; url: string }>; status: { label: string; endpoint_hint: string; state: string; http_status: number | null; latency_ms: number; offers_count: number; live_offers_count: number; proxy_used: boolean; blocked_by_antibot?: boolean; message: string; error_reason?: string; checked_at: string } }> };
    mvideo: { search: (ctx: { query: string; limit: number; dest: number; resolvedProxyUrl?: string | null; proxySource?: 'xray' | 'env' | 'none'; timeoutMs?: number }) => Promise<{ offers: Array<{ title: string; price: number; price_display?: string; url: string }>; status: { label: string; endpoint_hint: string; state: string; http_status: number | null; latency_ms: number; offers_count: number; live_offers_count: number; proxy_used: boolean; blocked_by_antibot?: boolean; message: string; error_reason?: string; checked_at: string } }> };
    citilink: { search: (ctx: { query: string; limit: number; dest: number; resolvedProxyUrl?: string | null; proxySource?: 'xray' | 'env' | 'none'; timeoutMs?: number }) => Promise<{ offers: Array<{ title: string; price: number; price_display?: string; url: string }>; status: { label: string; endpoint_hint: string; state: string; http_status: number | null; latency_ms: number; offers_count: number; live_offers_count: number; proxy_used: boolean; blocked_by_antibot?: boolean; message: string; error_reason?: string; checked_at: string } }> };
    otzovik: (query: string, limit?: number, timeoutMs?: number, proxyUrl?: string | null) => Promise<{ insights: Array<{ source_name: string; rating_text: string; url: string }>; status: { label: string; endpoint_hint: string; state: string; http_status: number | null; latency_ms: number; offers_count: number; live_offers_count: number; proxy_used: boolean; blocked_by_antibot?: boolean; message: string; error_reason?: string; checked_at: string } }>;
  },
): Promise<{ route: ResolvedProxyRoute; results: NetworkProbeResult[] }> {
  const route = resolveEffectiveProxy(input.mode);
  const routeUsed = route.source === 'xray' ? 'xray' : route.source === 'env' ? 'env_proxy' : 'direct';
  const proxyUnavailable = input.mode === 'proxy' && !route.proxyUrl;
  const safeQuery = input.query.trim() || 'наушники';
  const safeSku = /^\d{6,11}$/.test(input.wbSku.trim()) ? input.wbSku.trim() : '211695539';

  const makeUnavailable = (id: NetworkProbeId, label: string, endpoint: string): NetworkProbeResult => ({
    id,
    label,
    endpoint,
    mode_requested: input.mode,
    route_used: 'direct',
    proxy_used: false,
    status: 'proxy_unavailable',
    http_status: null,
    latency_ms: 0,
    items_count: 0,
    blocked_by_antibot: false,
    message: route.warning ?? 'Режим прокси недоступен.',
    error_reason: route.warning ?? 'Прокси не запущен.',
    samples: [],
    checked_at: new Date().toISOString(),
  });

  const mapOfferSamples = (offers: Array<{ title: string; price: number; price_display?: string; url: string }>): NetworkProbeSample[] =>
    offers.slice(0, 3).map((o) => ({
      title: o.title,
      price_text: o.price_display || (o.price > 0 ? `${o.price.toLocaleString('ru-RU')} ₽` : 'цена уточняется'),
      url: o.url,
    }));

  const mapStatus = (raw: string): NetworkProbeResult['status'] => {
    if (raw === 'ok') return 'ok';
    if (raw === 'antibot_blocked') return 'antibot_blocked';
    if (raw === 'timeout') return 'timeout';
    if (raw === 'runtime_unavailable') return 'runtime_unavailable';
    if (raw === 'http_error') return 'http_error';
    return 'error';
  };

  const uniqueProbes = Array.from(new Set(input.probes)).slice(0, 9);

  const runSingle = async (id: NetworkProbeId): Promise<NetworkProbeResult> => {
    if (id === 'egress_ip') {
      return probeEgressIp(input.mode, route);
    }

    const metaById: Record<Exclude<NetworkProbeId, 'egress_ip'>, { label: string; endpoint: string }> = {
      wb_search: { label: 'Wildberries · поиск', endpoint: 'search.wb.ru / u-search.wb.ru' },
      wb_sku: { label: `Wildberries · SKU ${safeSku}`, endpoint: 'wbbasket.ru + feedbacks2.wb.ru' },
      ozon_search: { label: 'Ozon · API каталога', endpoint: 'entrypoint-api.bx/page/json/v2' },
      yandex_market: { label: 'Яндекс Маркет · SSR', endpoint: 'market.yandex.ru/search' },
      otzovik: { label: 'Отзовик · отзывы', endpoint: 'otzovik.com/?search_text=' },
      dns: { label: 'DNS · каталог', endpoint: 'dns-shop.ru/search/' },
      mvideo: { label: 'М.Видео · каталог', endpoint: 'mvideo.ru/product-list-page' },
      citilink: { label: 'Ситилинк · каталог', endpoint: 'citilink.ru/search/' },
    };

    if (proxyUnavailable) {
      return makeUnavailable(id, metaById[id].label, metaById[id].endpoint);
    }

    const ctx = {
      query: id === 'wb_sku' ? safeSku : safeQuery,
      limit: 5,
      dest: input.dest,
      resolvedProxyUrl: route.proxyUrl,
      proxySource: route.source,
      timeoutMs: 6500,
    };

    if (id === 'otzovik') {
      const r = await adapters.otzovik(safeQuery, 4, 6500, route.proxyUrl);
      return {
        id,
        label: metaById[id].label,
        endpoint: r.status.endpoint_hint,
        mode_requested: input.mode,
        route_used: r.status.proxy_used ? routeUsed : 'direct',
        proxy_used: r.status.proxy_used,
        status: mapStatus(r.status.state),
        http_status: r.status.http_status,
        latency_ms: r.status.latency_ms,
        items_count: r.insights.length,
        blocked_by_antibot: Boolean(r.status.blocked_by_antibot),
        message: r.status.message,
        error_reason: r.status.error_reason,
        samples: r.insights.slice(0, 3).map((i) => ({
          title: i.source_name,
          price_text: i.rating_text,
          url: i.url,
        })),
        checked_at: r.status.checked_at,
      };
    }

    const adapter =
      id === 'wb_search' || id === 'wb_sku'
        ? adapters.wb
        : id === 'ozon_search'
          ? adapters.ozon
          : id === 'yandex_market'
            ? adapters.ym
            : id === 'dns'
              ? adapters.dns
              : id === 'mvideo'
                ? adapters.mvideo
                : adapters.citilink;

    const r = await adapter.search(ctx);
    return {
      id,
      label: metaById[id].label,
      endpoint: r.status.endpoint_hint,
      mode_requested: input.mode,
      route_used: r.status.proxy_used ? routeUsed : 'direct',
      proxy_used: r.status.proxy_used,
      status: mapStatus(r.status.state),
      http_status: r.status.http_status,
      latency_ms: r.status.latency_ms,
      items_count: r.offers.length,
      blocked_by_antibot: Boolean(r.status.blocked_by_antibot),
      message: r.status.message,
      error_reason: r.status.error_reason,
      samples: mapOfferSamples(r.offers),
      checked_at: r.status.checked_at,
    };
  };

  // Run gently in batches of 4 to avoid self-rate-limiting on the target IPs
  const results: NetworkProbeResult[] = [];
  for (let i = 0; i < uniqueProbes.length; i += 4) {
    const batch = uniqueProbes.slice(i, i + 4);
    const batchResults = await Promise.all(batch.map(runSingle));
    results.push(...batchResults);
  }

  return { route, results };
}

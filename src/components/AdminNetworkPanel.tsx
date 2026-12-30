import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Globe,
  Play,
  RefreshCw,
  Server,
  Shield,
  XCircle,
} from 'lucide-react';
import type {
  NetworkEgressMode,
  NetworkProbeId,
  NetworkProbeResult,
  NetworkSummary,
} from '../../shared/types';
import { formatDateTime } from '../lib/format';

interface AdminNetworkPanelProps {
  onModeChanged?: (mode: NetworkEgressMode) => void;
}

const ALL_PROBES: Array<{ id: NetworkProbeId; label: string; hint: string }> = [
  { id: 'egress_ip', label: 'Внешний IP', hint: 'Страна и провайдер выхода' },
  { id: 'wb_search', label: 'WB поиск', hint: 'search.wb.ru / u-search.wb.ru' },
  { id: 'wb_sku', label: 'WB SKU', hint: 'wbbasket.ru + отзывы' },
  { id: 'ozon_search', label: 'Ozon API', hint: 'entrypoint-api.bx' },
  { id: 'yandex_market', label: 'Яндекс Маркет', hint: 'market.yandex.ru SSR' },
  { id: 'otzovik', label: 'Отзовик', hint: 'otzovik.com' },
  { id: 'dns', label: 'DNS', hint: 'dns-shop.ru' },
  { id: 'mvideo', label: 'М.Видео', hint: 'mvideo.ru' },
  { id: 'citilink', label: 'Ситилинк', hint: 'citilink.ru' },
];

function probeBadge(status: NetworkProbeResult['status']): { label: string; className: string } {
  switch (status) {
    case 'ok':
      return {
        label: 'ОК',
        className: 'text-[#15803D] bg-[#ECFDF5] border-[#A7F3D0] dark:text-[#4ADE80] dark:bg-[#0D291C] dark:border-[#14532D]',
      };
    case 'antibot_blocked':
      return {
        label: 'Антибот / лимит',
        className: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A] dark:text-[#FBBF24] dark:bg-[#2B1E0B] dark:border-[#78350F]',
      };
    case 'proxy_unavailable':
      return {
        label: 'Прокси недоступен',
        className: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA] dark:text-[#F87171] dark:bg-[#2A1416] dark:border-[#7F1D1D]',
      };
    case 'runtime_unavailable':
      return {
        label: 'Нужен Playwright',
        className: 'text-[#4338CA] bg-[#EEF2FF] border-[#C7D2FE] dark:text-[#A5B4FC] dark:bg-[#1E1B4B] dark:border-[#3730A3]',
      };
    case 'timeout':
      return {
        label: 'Таймаут',
        className: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A] dark:text-[#FBBF24] dark:bg-[#2B1E0B] dark:border-[#78350F]',
      };
    case 'http_error':
      return {
        label: 'HTTP ошибка',
        className: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA] dark:text-[#F87171] dark:bg-[#2A1416] dark:border-[#7F1D1D]',
      };
    default:
      return {
        label: 'Ошибка',
        className: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA] dark:text-[#F87171] dark:bg-[#2A1416] dark:border-[#7F1D1D]',
      };
  }
}

function routeLabel(route: NetworkProbeResult['route_used']): string {
  if (route === 'xray') return 'Xray (127.0.0.1)';
  if (route === 'env_proxy') return 'SCRAPER_PROXY_URL';
  return 'Напрямую';
}

function safeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function AdminNetworkPanel({ onModeChanged }: AdminNetworkPanelProps) {
  const [summary, setSummary] = useState<NetworkSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingMode, setSavingMode] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [testMode, setTestMode] = useState<'current' | NetworkEgressMode>('current');
  const [testQuery, setTestQuery] = useState('наушники');
  const [testSku, setTestSku] = useState('211695539');
  const [results, setResults] = useState<NetworkProbeResult[]>([]);
  const [lastRouteNote, setLastRouteNote] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/network', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Не удалось загрузить режим подключения.');
      const data = (await res.json()) as { network: NetworkSummary };
      setSummary(data.network);
      onModeChanged?.(data.network.mode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, [onModeChanged]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleSetMode = async (mode: NetworkEgressMode) => {
    if (savingMode || summary?.mode === mode) return;
    setSavingMode(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/network', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = (await res.json().catch(() => ({}))) as { network?: NetworkSummary; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Не удалось сохранить режим подключения.');
      if (data.network) {
        setSummary(data.network);
        onModeChanged?.(data.network.mode);
        setNotice(
          mode === 'direct'
            ? 'Активирован прямой режим: все парсеры выходят напрямую с IP сервера.'
            : 'Активирован режим через прокси: парсеры направляются через Xray / SCRAPER_PROXY_URL.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сохранения режима');
    } finally {
      setSavingMode(false);
    }
  };

  const runProbes = async (probes: NetworkProbeId[]) => {
    setTesting(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/network/test', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: testMode,
          probes,
          query: testQuery.trim() || 'наушники',
          wb_sku: testSku.trim() || '211695539',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        results?: NetworkProbeResult[];
        route_source?: 'xray' | 'env' | 'none';
        proxy_target_masked?: string | null;
        warning?: string | null;
        network?: NetworkSummary;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Ошибка запуска проверок.');
      if (data.network) {
        setSummary(data.network);
        onModeChanged?.(data.network.mode);
      }
      if (data.results) {
        setResults((prev) => {
          const byId = new Map(prev.map((item) => [item.id, item]));
          for (const nextItem of data.results!) byId.set(nextItem.id, nextItem);
          return ALL_PROBES.map((p) => byId.get(p.id)).filter((x): x is NetworkProbeResult => Boolean(x));
        });
      }
      if (data.warning) {
        setLastRouteNote(data.warning);
      } else if (data.route_source === 'xray' || data.route_source === 'env') {
        setLastRouteNote(`Проверка выполнена через ${data.route_source === 'xray' ? 'Xray' : 'SCRAPER_PROXY_URL'} (${data.proxy_target_masked ?? ''}).`);
      } else {
        setLastRouteNote('Проверка выполнена напрямую с IP сервера (без прокси).');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка тестирования');
    } finally {
      setTesting(false);
    }
  };

  const activeMode = summary?.mode ?? 'direct';

  return (
    <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-lg bg-[#0F172A] text-white grid place-items-center shrink-0">
            <Server className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
              Режим подключения парсеров и живые тесты
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Выберите прямой выход с российского VPS или маршрутизацию через прокси/Xray, затем проверьте доступность WB, Ozon и остальных площадок в реальном времени.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadSummary()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#374151] dark:text-[#CBD5E1] hover:bg-slate-50 dark:hover:bg-[#1A2330]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Обновить статус</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="px-4 py-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C] dark:bg-[#2A1416] dark:border-[#7F1D1D] dark:text-[#F87171]">
          {error}
        </div>
      )}
      {notice && (
        <div className="px-4 py-2.5 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] text-xs font-medium text-[#15803D] dark:bg-[#0C291C] dark:border-[#14532D] dark:text-[#4ADE80]">
          {notice}
        </div>
      )}

      {/* 2 selectable connection modes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <button
          type="button"
          disabled={savingMode}
          onClick={() => void handleSetMode('direct')}
          className={`text-left rounded-xl border p-4 transition-all ${
            activeMode === 'direct'
              ? 'border-[#005BFF] bg-[#EFF6FF] dark:bg-[#0D1E3A] dark:border-[#3B82F6] ring-1 ring-[#005BFF]/30'
              : 'border-[#E3E7EE] dark:border-[#222C3A] hover:border-[#94A3B8] dark:hover:border-[#475569]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
              <Server className="w-4 h-4 text-[#005BFF]" />
              Напрямую с сервера
            </span>
            {activeMode === 'direct' && (
              <span className="text-[11px] font-bold text-[#005BFF] dark:text-[#60A5FA] inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Активен
              </span>
            )}
          </div>
          <p className="mt-1.5 text-xs text-[#5B6472] dark:text-[#94A3B8] leading-relaxed">
            Подходит для хостинга на российском VPS: все адаптеры обращаются к WB, Ozon, Яндекс Маркету и отзовикам напрямую с IP сервера без задержек прокси.
          </p>
        </button>

        <button
          type="button"
          disabled={savingMode}
          onClick={() => void handleSetMode('proxy')}
          className={`text-left rounded-xl border p-4 transition-all ${
            activeMode === 'proxy'
              ? 'border-[#005BFF] bg-[#EFF6FF] dark:bg-[#0D1E3A] dark:border-[#3B82F6] ring-1 ring-[#005BFF]/30'
              : 'border-[#E3E7EE] dark:border-[#222C3A] hover:border-[#94A3B8] dark:hover:border-[#475569]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
              <Shield className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF]" />
              Через прокси / Xray
            </span>
            {activeMode === 'proxy' && (
              <span className="text-[11px] font-bold text-[#005BFF] dark:text-[#60A5FA] inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Активен
              </span>
            )}
          </div>
          <p className="mt-1.5 text-xs text-[#5B6472] dark:text-[#94A3B8] leading-relaxed">
            Для зарубежного VPS или облака: трафик парсеров идёт через локальный Xray HTTP или серверную переменную <code>SCRAPER_PROXY_URL</code>.
          </p>
          {summary && (
            <div className="mt-2 text-[11px] font-mono-num text-[#64748B] dark:text-[#94A3B8]">
              {summary.proxy_source === 'xray'
                ? `Маршрут: Xray (${summary.proxy_target_masked})`
                : summary.proxy_source === 'env'
                  ? `Маршрут: SCRAPER_PROXY_URL (${summary.proxy_target_masked})`
                  : 'Активный прокси не обнаружен (настройте Xray ниже или задайте SCRAPER_PROXY_URL)'}
            </div>
          )}
        </button>
      </div>

      {summary?.warning && activeMode === 'proxy' && (
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] dark:bg-[#2B1E0B] dark:border-[#78350F] text-xs text-[#92400E] dark:text-[#FCD34D]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{summary.warning}</span>
        </div>
      )}

      {/* Test suite controls */}
      <div className="border-t border-[#E3E7EE] dark:border-[#222C3A] pt-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
            Тестовые проверки подключения
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={testing}
              onClick={() => void runProbes(['egress_ip'])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-[#1A2330] disabled:opacity-60"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Только IP</span>
            </button>
            <button
              type="button"
              disabled={testing}
              onClick={() => void runProbes(['egress_ip', 'wb_search', 'wb_sku', 'ozon_search'])}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#005BFF]/40 text-[#005BFF] dark:text-[#60A5FA] bg-[#EFF6FF]/60 dark:bg-[#0D1E3A]/60 text-xs font-bold hover:opacity-90 disabled:opacity-60"
            >
              <Play className="w-3.5 h-3.5" />
              <span>WB + Ozon</span>
            </button>
            <button
              type="button"
              disabled={testing}
              onClick={() => void runProbes(ALL_PROBES.map((p) => p.id))}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#005BFF] hover:bg-[#0049D8] text-white text-xs font-bold disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              <span>{testing ? 'Проверяем…' : 'Запустить все проверки'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[#4B5563] dark:text-[#CBD5E1] font-medium">Маршрут для теста</span>
            <select
              value={testMode}
              onChange={(e) => setTestMode(e.target.value as 'current' | NetworkEgressMode)}
              className="w-full h-9 px-3 rounded-lg border border-[#D5DCE6] dark:border-[#2B3748] bg-[#F8FAFC] dark:bg-[#0E141C] text-[#111827] dark:text-[#E8EDF3]"
            >
              <option value="current">Текущий режим ({activeMode === 'proxy' ? 'прокси' : 'напрямую'})</option>
              <option value="direct">Принудительно напрямую</option>
              <option value="proxy">Принудительно через прокси</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[#4B5563] dark:text-[#CBD5E1] font-medium">Тестовый запрос</span>
            <input
              value={testQuery}
              onChange={(e) => setTestQuery(e.target.value)}
              placeholder="наушники"
              className="w-full h-9 px-3 rounded-lg border border-[#D5DCE6] dark:border-[#2B3748] bg-[#F8FAFC] dark:bg-[#0E141C] text-[#111827] dark:text-[#E8EDF3]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#4B5563] dark:text-[#CBD5E1] font-medium">Тестовый артикул WB</span>
            <input
              value={testSku}
              onChange={(e) => setTestSku(e.target.value)}
              placeholder="211695539"
              className="w-full h-9 px-3 font-mono-num rounded-lg border border-[#D5DCE6] dark:border-[#2B3748] bg-[#F8FAFC] dark:bg-[#0E141C] text-[#111827] dark:text-[#E8EDF3]"
            />
          </label>
        </div>

        {/* Individual probe buttons */}
        <div className="flex flex-wrap gap-1.5">
          {ALL_PROBES.map((probe) => (
            <button
              key={probe.id}
              type="button"
              disabled={testing}
              title={probe.hint}
              onClick={() => void runProbes([probe.id])}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-[#E3E7EE] dark:border-[#2B3748] bg-[#F8FAFC] dark:bg-[#0E141C] text-[#374151] dark:text-[#CBD5E1] hover:border-[#005BFF] hover:text-[#005BFF] disabled:opacity-50 transition-colors"
            >
              {probe.label}
            </button>
          ))}
        </div>

        {lastRouteNote && (
          <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
            {lastRouteNote}
          </div>
        )}

        {/* Probe results table */}
        {results.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-[#E3E7EE] dark:border-[#222C3A]">
            <table className="w-full text-left border-collapse min-w-[780px] text-xs">
              <thead>
                <tr className="bg-[#F8FAFC] dark:bg-[#0E141C] border-b border-[#E3E7EE] dark:border-[#222C3A] text-[11px] font-semibold text-[#5B6472] dark:text-[#8A96A8]">
                  <th className="py-2.5 px-3.5">Проверка</th>
                  <th className="py-2.5 px-3">Статус</th>
                  <th className="py-2.5 px-3">Маршрут</th>
                  <th className="py-2.5 px-3 text-right">HTTP</th>
                  <th className="py-2.5 px-3 text-right">Время</th>
                  <th className="py-2.5 px-3 text-right">Найдено</th>
                  <th className="py-2.5 px-3.5">Результат</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E7EE] dark:divide-[#222C3A]">
                {results.map((r) => {
                  const badge = probeBadge(r.status);
                  return (
                    <tr key={r.id} className="align-top">
                      <td className="py-2.5 px-3.5">
                        <div className="font-semibold text-[#111827] dark:text-[#E8EDF3]">{r.label}</div>
                        <div className="font-mono-num text-[10px] text-[#64748B]">{r.endpoint}</div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border ${badge.className}`}>
                          {r.status === 'ok' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : r.status === 'proxy_unavailable' || r.status === 'http_error' || r.status === 'error' ? (
                            <XCircle className="w-3 h-3" />
                          ) : (
                            <AlertTriangle className="w-3 h-3" />
                          )}
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono-num text-[11px] text-[#475569] dark:text-[#CBD5E1]">
                        {routeLabel(r.route_used)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#374151] dark:text-[#CBD5E1]">
                        {r.http_status ?? '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#374151] dark:text-[#CBD5E1] whitespace-nowrap">
                        {r.latency_ms} мс
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-[#111827] dark:text-[#E8EDF3]">
                        {r.items_count}
                      </td>
                      <td className="py-2.5 px-3.5 space-y-1.5 max-w-[380px]">
                        <p className="text-[11px] leading-relaxed text-[#374151] dark:text-[#CBD5E1]">{r.message}</p>
                        {r.egress_info && (
                          <div className="font-mono-num text-[11px] text-[#0F766E] dark:text-[#2DD4BF]">
                            IP: {r.egress_info.ip}
                            {r.egress_info.country_code ? ` · ${r.egress_info.country_code}` : ''}
                            {r.egress_info.city ? ` · ${r.egress_info.city}` : ''}
                            {r.egress_info.isp ? ` · ${r.egress_info.isp}` : ''}
                          </div>
                        )}
                        {r.samples.length > 0 && (
                          <ul className="space-y-0.5 pt-0.5">
                            {r.samples.map((sample, idx) => {
                              const href = safeHttpUrl(sample.url);
                              return (
                                <li key={`${r.id}-s-${idx}`} className="text-[11px] text-[#5B6472] dark:text-[#94A3B8] flex items-center gap-1.5 truncate">
                                  {href ? (
                                    <a
                                      href={href}
                                      target="_blank"
                                      rel="noreferrer noopener"
                                      className="truncate hover:text-[#005BFF] inline-flex items-center gap-1"
                                    >
                                      <span className="truncate">{sample.title}</span>
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                    </a>
                                  ) : (
                                    <span className="truncate">{sample.title}</span>
                                  )}
                                  <span className="font-mono-num text-[#111827] dark:text-[#E8EDF3] shrink-0">
                                    · {sample.price_text}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        <div className="text-[10px] font-mono-num text-[#94A3B8]">
                          {formatDateTime(r.checked_at)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

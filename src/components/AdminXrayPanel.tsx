import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Globe,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import type { XraySummary, XrayTestResult } from '../../shared/types';
import { formatDateTime } from '../lib/format';

function statusMeta(state: XraySummary['state']): { label: string; colorClass: string } {
  switch (state) {
    case 'running':
      return { label: 'Подключён', colorClass: 'text-[#15803D] dark:text-[#4ADE80]' };
    case 'stopped':
      return { label: 'Остановлен', colorClass: 'text-[#64748B] dark:text-[#94A3B8]' };
    case 'binary_missing':
      return { label: 'Конфиг готов · нет бинарника xray', colorClass: 'text-[#B45309] dark:text-[#FBBF24]' };
    case 'error':
      return { label: 'Ошибка', colorClass: 'text-[#B91C1C] dark:text-[#F87171]' };
    default:
      return { label: 'Не настроен', colorClass: 'text-[#64748B] dark:text-[#94A3B8]' };
  }
}

export function AdminXrayPanel() {
  const [summary, setSummary] = useState<XraySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<XrayTestResult | null>(null);

  // Form fields (URI is never prefilled with secret from server!)
  const [vlessUri, setVlessUri] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [autoStart, setAutoStart] = useState(true);
  const [routeAll, setRouteAll] = useState(false);
  const [socksPort, setSocksPort] = useState(10808);
  const [httpPort, setHttpPort] = useState(10809);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/xray', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Не удалось загрузить статус Xray.');
      const data = (await res.json()) as { xray: XraySummary };
      setSummary(data.xray);
      setEnabled(data.xray.enabled);
      setAutoStart(data.xray.auto_start);
      setRouteAll(data.xray.route_all);
      setSocksPort(data.xray.local_socks_port);
      setHttpPort(data.xray.local_http_port);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка загрузки Xray');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        enabled,
        auto_start: autoStart,
        route_all: routeAll,
        local_socks_port: socksPort,
        local_http_port: httpPort,
      };
      if (vlessUri.trim()) {
        payload.vless_uri = vlessUri.trim();
      }
      const res = await fetch('/api/admin/xray', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { xray?: XraySummary; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Ошибка сохранения конфигурации Xray');
      if (data.xray) setSummary(data.xray);
      setVlessUri('');
      setNotice('Конфигурация Xray VLESS Reality сохранена на сервере (ключ замаскирован).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      setBusy(false);
    }
  };

  const handleStart = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/xray/start', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as { xray?: XraySummary; error?: string };
      if (data.xray) setSummary(data.xray);
      if (!res.ok) throw new Error(data.error ?? 'Не удалось запустить Xray');
      setNotice(`Xray запущен (локальный HTTP 127.0.0.1:${data.xray?.local_http_port ?? httpPort}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка запуска');
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/xray/stop', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as { xray?: XraySummary };
      if (data.xray) setSummary(data.xray);
      setNotice('Процесс Xray остановлен.');
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/xray/test', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as {
        result?: XrayTestResult;
        xray?: XraySummary;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Ошибка проверки соединения');
      if (data.xray) setSummary(data.xray);
      if (data.result) setTestResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка проверки');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setTestResult(null);
    try {
      const res = await fetch('/api/admin/xray', {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as { xray?: XraySummary };
      if (data.xray) setSummary(data.xray);
      setVlessUri('');
      setNotice('Сохранённая конфигурация Xray удалена с сервера.');
    } finally {
      setBusy(false);
    }
  };

  const meta = summary ? statusMeta(summary.state) : statusMeta('unconfigured');

  return (
    <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-lg bg-[#005BFF]/10 text-[#005BFF] grid place-items-center shrink-0">
            <Globe className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
              Прокси Xray (VLESS Reality · Россия)
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Маршрутизация парсеров через российский узел VLESS/Reality для обхода антибот-ограничений (WB, Ozon, Авито, DNS, Циан, 2ГИС). Ключ хранится только на сервере.
            </p>
          </div>
        </div>
        <div className={`text-xs font-bold whitespace-nowrap ${meta.colorClass}`}>
          {loading ? 'Проверка…' : meta.label}
        </div>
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

      {/* Masked active profile summary */}
      {summary?.configured && summary.profile && (
        <div className="rounded-lg border border-[#E3E7EE] dark:border-[#222C3A] bg-[#F8FAFC] dark:bg-[#0E141C] p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <div className="text-[#64748B] text-[11px]">Профиль / узел</div>
            <div className="font-semibold text-[#111827] dark:text-[#E8EDF3] truncate">{summary.profile.remark}</div>
            <div className="font-mono-num text-[11px] text-[#64748B]">
              {summary.profile.server}:{summary.profile.port}
            </div>
          </div>
          <div>
            <div className="text-[#64748B] text-[11px]">Протокол / защита</div>
            <div className="font-mono-num font-semibold text-[#111827] dark:text-[#E8EDF3]">
              VLESS · {summary.profile.security.toUpperCase()}
            </div>
            <div className="font-mono-num text-[11px] text-[#64748B]">
              {summary.profile.network} · fp={summary.profile.fingerprint}
            </div>
          </div>
          <div>
            <div className="text-[#64748B] text-[11px]">SNI / sid / ключ</div>
            <div className="font-mono-num text-[#111827] dark:text-[#E8EDF3] truncate">
              {summary.profile.sni || '—'} · sid={summary.profile.short_id || '—'}
            </div>
            <div className="font-mono-num text-[11px] text-[#64748B]">
              UUID {summary.profile.uuid_masked}
            </div>
          </div>
          <div>
            <div className="text-[#64748B] text-[11px]">Локальные порты (127.0.0.1)</div>
            <div className="font-mono-num text-[#111827] dark:text-[#E8EDF3]">
              SOCKS {summary.local_socks_port} · HTTP {summary.local_http_port}
            </div>
            <div className="text-[11px] text-[#64748B]">
              {summary.profile.support_x25519mlkem768 ? 'ML-KEM-768 включён' : 'Классический X25519'}
            </div>
          </div>
        </div>
      )}

      {/* Save / Update VLESS URI form */}
      <form onSubmit={handleSave} className="space-y-3">
        <div>
          <label htmlFor="xray-vless-uri" className="block text-xs font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1">
            Ссылка подключения VLESS Reality {summary?.configured ? '(оставьте пустым, чтобы сохранить текущий ключ)' : ''}
          </label>
          <input
            id="xray-vless-uri"
            type="password"
            autoComplete="off"
            value={vlessUri}
            onChange={(e) => setVlessUri(e.target.value)}
            placeholder="vless://UUID@host:443?encryption=none&fp=firefox&pbk=...&security=reality&sid=...&sni=...&type=tcp#RUSSIA-parser"
            className="w-full h-10 px-3 text-xs font-mono-num bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-[#4B5563] dark:text-[#CBD5E1]">Локальный SOCKS5 порт</span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={socksPort}
              onChange={(e) => setSocksPort(Number(e.target.value))}
              className="w-full h-9 px-3 font-mono-num bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#4B5563] dark:text-[#CBD5E1]">Локальный HTTP порт</span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={httpPort}
              onChange={(e) => setHttpPort(Number(e.target.value))}
              className="w-full h-9 px-3 font-mono-num bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg"
            />
          </label>
          <label className="flex items-center gap-2 pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="rounded"
            />
            <span>Включить профиль</span>
          </label>
          <label className="flex items-center gap-2 pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
              className="rounded"
            />
            <span>Автозапуск со стартом</span>
          </label>
        </div>

        <label className="flex items-center gap-2 text-xs text-[#4B5563] dark:text-[#CBD5E1] cursor-pointer">
          <input
            type="checkbox"
            checked={routeAll}
            onChange={(e) => setRouteAll(e.target.checked)}
            className="rounded"
          />
          <span>Направлять весь трафик через прокси (если выключено — только российские маркетплейсы и отзовики)</span>
        </label>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#005BFF] hover:bg-[#0049D8] disabled:opacity-60 rounded-lg"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Сохранить Xray</span>
          </button>

          {summary?.configured && (
            <>
              {summary.state === 'running' ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStop()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] dark:hover:bg-[#2A1416]"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Остановить</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStart()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white disabled:opacity-60"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Запустить Xray</span>
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTest()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] dark:border-[#334155] hover:bg-slate-50 dark:hover:bg-[#1A2330]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Проверить соединение</span>
              </button>

              <a
                href="/api/admin/xray/config"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] dark:border-[#334155] hover:bg-slate-50 dark:hover:bg-[#1A2330]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать xray-config.json</span>
              </a>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete()}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-[#5B6472] hover:text-[#DC2626]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Удалить</span>
              </button>
            </>
          )}
        </div>
      </form>

      {/* Live test result */}
      {testResult && (
        <div className="rounded-lg border border-[#E3E7EE] dark:border-[#222C3A] bg-[#F8FAFC] dark:bg-[#0E141C] p-3.5 text-xs space-y-1.5">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2
              className={`w-4 h-4 ${testResult.tcp_reachable ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}
            />
            <span>{testResult.tcp_message}</span>
            {testResult.tcp_latency_ms !== null && (
              <span className="font-mono-num text-[#64748B]">({testResult.tcp_latency_ms} мс)</span>
            )}
          </div>
          {testResult.proxy_exit_info && (
            <div className="text-[11px] text-[#4B5563] dark:text-[#CBD5E1] pl-6">
              Выход через локальный Xray HTTP: <strong>{testResult.proxy_exit_info}</strong>
              {testResult.proxy_latency_ms !== null ? ` (${testResult.proxy_latency_ms} мс)` : ''}
            </div>
          )}
          <div className="text-[10px] font-mono-num text-[#64748B] pl-6">
            Проверено: {formatDateTime(testResult.checked_at)}
          </div>
        </div>
      )}

      {/* Honest runtime note if xray binary isn't installed in cloud preview */}
      {summary && !summary.binary_available && (
        <div className="rounded-lg border border-[#FDE68A] dark:border-[#78350F] bg-[#FFFBEB] dark:bg-[#2B1E0B] p-3 text-[11px] leading-relaxed text-[#92400E] dark:text-[#FCD34D]">
          В текущем облачном контейнере бинарный файл <code>xray</code> не установлен, поэтому запустить локальный туннель здесь нельзя. Вы можете безопасно сохранить и проверить TCP-доступность ссылки <code>vless://</code>, скачать готовый <code>xray-config.json</code> и запустить Xray-core на своём VPS/ПК командой <code>xray run -c xray-config.json</code>, указав <code>SCRAPER_PROXY_URL=http://127.0.0.1:{httpPort}</code>.
        </div>
      )}
    </section>
  );
}

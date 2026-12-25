import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { AdapterStatus } from '../../shared/types';
import { adapterStateMeta } from '../lib/format';

interface SourcesDiagnosticsPanelProps {
  statuses: AdapterStatus[];
  offersCount: number;
  distinctMarketplacesCount: number;
}

function FlagCell({ value, activeWarn = false }: { value?: boolean; activeWarn?: boolean }) {
  if (value === undefined) return <span className="text-[#94A3B8]">—</span>;
  if (value) {
    return activeWarn ? (
      <span className="font-semibold text-[#B91C1C] dark:text-[#F87171]">Да</span>
    ) : (
      <span className="font-semibold text-[#15803D] dark:text-[#4ADE80]">Да</span>
    );
  }
  return <span className="text-[#64748B] dark:text-[#94A3B8]">Нет</span>;
}

export function SourcesDiagnosticsPanel({
  statuses,
  offersCount,
  distinctMarketplacesCount,
}: SourcesDiagnosticsPanelProps) {
  const hasAnyFailure = statuses.some((s) => s.state !== 'ok');
  const [expanded, setExpanded] = useState<boolean>(false);

  if (statuses.length === 0) return null;

  const directOkCount = statuses.filter((s) => s.marketplace !== 'gemini_search' && s.state === 'ok').length;
  const blockedCount = statuses.filter((s) => s.blocked_by_antibot || s.state === 'antibot_blocked').length;

  return (
    <section
      aria-label="Диагностика источников"
      className="rounded-xl border border-[#DCE2EC] dark:border-[#222C3A] bg-white dark:bg-[#121821] overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] dark:hover:bg-[#161E29] transition-colors"
      >
        <div className="flex flex-wrap items-center gap-3">
          <Activity className="w-4 h-4 text-[#005BFF] dark:text-[#60A5FA] shrink-0" />
          <span className="text-xs font-bold text-[#111827] dark:text-[#E8EDF3]">
            Диагностика источников ({statuses.length})
          </span>
          <span className="text-[11px] font-mono-num text-[#4B5563] dark:text-[#9AA6B8]">
            Площадок в выдаче: {distinctMarketplacesCount} · Офферов: {offersCount} · Прямых ОК: {directOkCount}
            {blockedCount > 0 ? ` · Антибот/лимит: ${blockedCount}` : ''}
          </span>
        </div>

        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#005BFF] dark:text-[#60A5FA]">
          <span>{expanded ? 'Скрыть детали' : hasAnyFailure ? 'Почему часть площадок не ответила' : 'Показать детали'}</span>
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-[#E3E7EE] dark:border-[#222C3A] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F8FAFC] dark:bg-[#0E141C] text-[11px] font-semibold text-[#5B6472] dark:text-[#8A96A8] border-b border-[#E3E7EE] dark:border-[#222C3A]">
                <th className="py-2 px-3">Источник</th>
                <th className="py-2 px-3">Статус</th>
                <th className="py-2 px-3 text-right">Офферов</th>
                <th className="py-2 px-3 text-right">Время</th>
                <th className="py-2 px-3 text-center">Запущен</th>
                <th className="py-2 px-3 text-center">Ответ</th>
                <th className="py-2 px-3 text-center">Антибот</th>
                <th className="py-2 px-3 text-center">Таймаут</th>
                <th className="py-2 px-3 text-center">Runtime</th>
                <th className="py-2 px-3">Причина / комментарий</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2734]">
              {statuses.map((st, idx) => {
                const meta = adapterStateMeta(st.state);
                const StateIcon =
                  st.state === 'ok'
                    ? CheckCircle2
                    : st.state === 'antibot_blocked'
                      ? ShieldAlert
                      : st.state === 'timeout'
                        ? Clock
                        : st.state === 'runtime_unavailable'
                          ? AlertTriangle
                          : XCircle;

                return (
                  <tr key={`${st.marketplace}-${idx}`} className="align-top hover:bg-[#F8FAFC]/70 dark:hover:bg-[#161E29]/70">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="font-semibold text-[#111827] dark:text-[#E8EDF3]">{st.label}</div>
                      <div className="text-[10px] font-mono-num text-[#64748B] dark:text-[#8A96A8]">
                        {st.http_status !== null ? `HTTP ${st.http_status}` : 'нет HTTP'} · {st.endpoint_hint}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}
                      >
                        <StateIcon className="w-3 h-3 shrink-0" />
                        <span>{meta.label}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#111827] dark:text-[#E8EDF3] whitespace-nowrap">
                      {st.marketplace === 'otzovik' ? `${st.live_offers_count} отз.` : st.offers_count}
                      {st.marketplace !== 'otzovik' &&
                        st.marketplace !== 'gemini_search' &&
                        st.offers_count > st.live_offers_count && (
                          <div className="text-[10px] font-normal text-[#64748B] dark:text-[#8A96A8]">
                            прямых: {st.live_offers_count}
                          </div>
                        )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-[#4B5563] dark:text-[#9AA6B8] whitespace-nowrap">
                      {st.latency_ms} мс
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <FlagCell value={st.started} />
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <FlagCell value={st.response_received} />
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <FlagCell value={st.blocked_by_antibot} activeWarn />
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <FlagCell value={st.timed_out} activeWarn />
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <FlagCell value={st.runtime_available} />
                    </td>
                    <td className="py-2.5 px-3 text-[#374151] dark:text-[#CBD5E1] min-w-[220px] leading-relaxed">
                      <div>{st.error_reason ?? st.message}</div>
                      {st.error_reason && st.message !== st.error_reason && (
                        <div className="text-[11px] text-[#64748B] dark:text-[#8A96A8] mt-0.5">{st.message}</div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

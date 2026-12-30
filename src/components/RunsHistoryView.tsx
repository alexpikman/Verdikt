import { RotateCcw } from 'lucide-react';
import type { SearchRun } from '../../shared/types';
import { formatDateTime, formatRub, marketplaceShort } from '../lib/format';

interface RunsHistoryViewProps {
  runs: SearchRun[];
  currentRunId: number | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenRun: (runId: number) => void;
}

export function RunsHistoryView({
  runs,
  currentRunId,
  loading,
  onRefresh,
  onOpenRun,
}: RunsHistoryViewProps) {
  return (
    <section className="bg-white dark:bg-[#121821] border border-[#E5E7EB] dark:border-[#222C3A] rounded-2xl overflow-hidden">
      <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E7EB] dark:border-[#222C3A]">
        <div>
          <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
            Последние 20 запусков поиска
          </h2>
          <p className="mt-1 text-xs text-[#64748B] dark:text-[#8A96A8]">
            Сохранённые результаты можно открыть и сравнить без повторного поиска.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#E8EDF3] border border-[#D1D5DB] dark:border-[#2B3748] rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#1A2330] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Обновить</span>
        </button>
      </div>

      {runs.length === 0 ? (
        <div className="py-16 text-center text-sm text-[#64748B] dark:text-[#8A96A8]">
          История запусков пока пуста. Выполните первый поиск на вкладке «Поиск».
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-[#E5E7EB] dark:border-[#222C3A] bg-[#F8F9FB] dark:bg-[#0E141C] text-[12px] font-medium text-[#64748B] dark:text-[#8A96A8]">
                <th className="py-3 px-5">Запуск</th>
                <th className="py-3 px-4">Запрос</th>
                <th className="py-3 px-4">Площадки</th>
                <th className="py-3 px-4">Веса (Ц/Р/Д)</th>
                <th className="py-3 px-4 text-right">Офферов</th>
                <th className="py-3 px-4 text-right">Мин. цена</th>
                <th className="py-3 px-4 text-right">Лидер</th>
                <th className="py-3 px-5 text-right">Действие</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#222C3A] text-sm">
              {runs.map((run) => {
                const isActive = run.id === currentRunId;
                return (
                  <tr
                    key={run.id}
                    className={`transition-colors ${
                      isActive
                        ? 'bg-[#005BFF]/5 dark:bg-[#3B82F6]/10'
                        : 'hover:bg-[#F8F9FB] dark:hover:bg-[#17202C]'
                    }`}
                  >
                    <td className="py-3 px-5 whitespace-nowrap">
                      <div className="font-mono-num text-xs font-medium text-[#111827] dark:text-[#E8EDF3]">
                        #{run.id}
                      </div>
                      <div className="font-mono-num text-[11px] text-[#64748B] dark:text-[#8A96A8]">
                        {formatDateTime(run.created_at)}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-[#111827] dark:text-[#E8EDF3]">
                        {run.query}
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#8A96A8] font-mono-num">
                        dest {run.dest} · сходство ≥ {run.min_similarity}%
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#374151] dark:text-[#CBD5E1] whitespace-nowrap">
                      {run.marketplaces.map(marketplaceShort).join(' · ')}
                    </td>
                    <td className="py-3 px-4 font-mono-num text-xs text-[#64748B] dark:text-[#8A96A8] whitespace-nowrap">
                      {Math.round(run.weights.price * 100)} / {Math.round(run.weights.rating * 100)} /{' '}
                      {Math.round(run.weights.delivery * 100)}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs text-[#111827] dark:text-[#E8EDF3]">
                      {run.offers_count}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs font-medium text-[#111827] dark:text-[#E8EDF3] whitespace-nowrap">
                      {formatRub(run.best_price)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs font-semibold text-[#005BFF] dark:text-[#60A5FA]">
                      {run.top_score !== null ? run.top_score.toFixed(1) : '—'}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenRun(run.id)}
                        className="px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#E8EDF3] border border-[#D1D5DB] dark:border-[#2B3748] rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#1A2330] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isActive ? 'Открыт' : 'Открыть'}
                      </button>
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

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Database,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  AuditProbeResult,
  CategoryRecord,
  DbStats,
  ScheduledTaskRecord,
} from '../../shared/types';
import { formatDateTime } from '../lib/format';

interface AdminOpsViewProps {
  categories: CategoryRecord[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

function auditStatusMeta(status: AuditProbeResult['status']): { label: string; color: string } {
  switch (status) {
    case 'ok':
      return { label: 'Работает', color: 'text-[#15803D] dark:text-[#4ADE80]' };
    case 'captcha':
      return { label: 'Капча', color: 'text-[#B45309] dark:text-[#FBBF24]' };
    case 'rate_limited':
      return { label: 'Лимит 429', color: 'text-[#C2410C] dark:text-[#FB923C]' };
    case 'blocked':
      return { label: 'Блок 401/403', color: 'text-[#B91C1C] dark:text-[#F87171]' };
    case 'unreachable':
      return { label: 'Недоступен', color: 'text-[#B91C1C] dark:text-[#F87171]' };
    default:
      return { label: 'Ошибка', color: 'text-[#B91C1C] dark:text-[#F87171]' };
  }
}

function parserTypeLabel(type: AuditProbeResult['parser_type']): string {
  switch (type) {
    case 'direct_json':
      return 'Прямой JSON';
    case 'direct_html':
      return 'Прямой HTML/SSR';
    case 'playwright_needed':
      return 'Нужен Playwright / прокси';
    case 'api_key_needed':
      return 'Нужен API-ключ';
    case 'grounded_search':
      return 'Поиск / индекс';
  }
}

function taskStatusMeta(status: ScheduledTaskRecord['last_status']): { label: string; color: string } {
  switch (status) {
    case 'ok':
      return { label: 'Успешно', color: 'text-[#15803D] dark:text-[#4ADE80]' };
    case 'partial':
      return { label: 'Частично', color: 'text-[#B45309] dark:text-[#FBBF24]' };
    case 'running':
      return { label: 'Выполняется', color: 'text-[#005BFF] dark:text-[#60A5FA]' };
    case 'error':
      return { label: 'Ошибка', color: 'text-[#B91C1C] dark:text-[#F87171]' };
    default:
      return { label: 'Ожидает', color: 'text-[#64748B] dark:text-[#94A3B8]' };
  }
}

export function AdminOpsView({ categories }: AdminOpsViewProps) {
  const [auditResults, setAuditResults] = useState<AuditProbeResult[]>([]);
  const [dbStats, setDbStats] = useState<DbStats | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [tasks, setTasks] = useState<ScheduledTaskRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [auditing, setAuditing] = useState(false);
  const [runningTaskId, setRunningTaskId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New schedule form state
  const [newCategoryId, setNewCategoryId] = useState(categories[0]?.id ?? 'products');
  const [newQuery, setNewQuery] = useState('');
  const [newInterval, setNewInterval] = useState(360);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [auditRes, schedRes] = await Promise.all([
        fetch('/api/admin/audit', { credentials: 'same-origin' }),
        fetch('/api/admin/schedules', { credentials: 'same-origin' }),
      ]);
      if (!auditRes.ok || !schedRes.ok) {
        throw new Error('Не удалось загрузить состояние базы и мониторинга.');
      }
      const auditData = (await auditRes.json()) as {
        results?: AuditProbeResult[];
        db?: DbStats;
        gemini_cooldown_sec?: number;
      };
      const schedData = (await schedRes.json()) as { tasks?: ScheduledTaskRecord[] };
      setAuditResults(auditData.results ?? []);
      if (auditData.db) setDbStats(auditData.db);
      setCooldownSec(auditData.gemini_cooldown_sec ?? 0);
      setTasks(schedData.tasks ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка загрузки');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRunAudit = async () => {
    setAuditing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/audit/run', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as {
        results?: AuditProbeResult[];
        db?: DbStats;
        gemini_cooldown_sec?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Ошибка аудита площадок');
      setAuditResults(data.results ?? []);
      if (data.db) setDbStats(data.db);
      setCooldownSec(data.gemini_cooldown_sec ?? 0);
      const okCount = (data.results ?? []).filter((r) => r.status === 'ok').length;
      setNotice(`Аудит завершён: ${okCount} из ${(data.results ?? []).length} площадок ответили штатно.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка аудита');
    } finally {
      setAuditing(false);
    }
  };

  const handleCheckpoint = async () => {
    setError(null);
    setNotice(null);
    const res = await fetch('/api/admin/db-checkpoint', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      setError('Не удалось выполнить WAL checkpoint.');
      return;
    }
    const data = (await res.json()) as { db: DbStats };
    setDbStats(data.db);
    setNotice('Журнал SQLite WAL успешно сброшен на диск (checkpoint).');
  };

  const handleClearCache = async () => {
    setError(null);
    setNotice(null);
    const res = await fetch('/api/admin/cache/clear', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      setError('Не удалось очистить кэш поиска.');
      return;
    }
    const data = (await res.json()) as { cleared: number; db: DbStats };
    setDbStats(data.db);
    setNotice(`Очищено записей кэша поиска: ${data.cleared}.`);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newQuery.trim().length < 2) return;
    setError(null);
    setNotice(null);
    const res = await fetch('/api/admin/schedules', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category_id: newCategoryId,
        query: newQuery.trim(),
        interval_minutes: newInterval,
        enabled: true,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? 'Ошибка создания задачи мониторинга.');
      return;
    }
    setNewQuery('');
    setNotice('Задача периодического парсинга добавлена.');
    await loadAll();
  };

  const handleToggleTask = async (task: ScheduledTaskRecord) => {
    setError(null);
    const res = await fetch(`/api/admin/schedules/${task.id}`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !task.enabled }),
    });
    if (!res.ok) {
      setError('Не удалось обновить статус задачи.');
      return;
    }
    await loadAll();
  };

  const handleRunTaskNow = async (taskId: number) => {
    setRunningTaskId(taskId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/schedules/${taskId}/run`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as {
        tasks?: ScheduledTaskRecord[];
        db?: DbStats;
        outcome?: { offersCount: number; reviewsCount: number; error: string | null };
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Ошибка запуска задачи');
      if (data.tasks) setTasks(data.tasks);
      if (data.db) setDbStats(data.db);
      if (data.outcome) {
        setNotice(
          `Парсинг выполнен: предложений — ${data.outcome.offersCount}, отзывов — ${data.outcome.reviewsCount}.`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка выполнения');
    } finally {
      setRunningTaskId(null);
    }
  };

  const handleDeleteTask = async (taskId: number) => {
    setError(null);
    const res = await fetch(`/api/admin/schedules/${taskId}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    if (!res.ok) {
      setError('Не удалось удалить задачу.');
      return;
    }
    await loadAll();
  };

  const catNames = new Map(categories.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-6">
      {error && (
        <div role="alert" className="px-4 py-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C] dark:bg-[#2A1416] dark:border-[#7F1D1D] dark:text-[#F87171]">
          {error}
        </div>
      )}
      {notice && (
        <div className="px-4 py-3 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] text-xs font-medium text-[#15803D] dark:bg-[#0C291C] dark:border-[#14532D] dark:text-[#4ADE80]">
          {notice}
        </div>
      )}

      {/* Database Deployment Status */}
      <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="w-5 h-5 text-[#005BFF]" />
            <div>
              <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
                Развёртывание и состояние базы данных
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {dbStats
                  ? `${dbStats.engine} · файл ${dbStats.file_name} · режим ${dbStats.journal_mode.toUpperCase()} · схема v${dbStats.schema_version}`
                  : 'Загрузка метрик базы данных…'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCheckpoint()}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#CBD5E1] dark:border-[#334155] hover:bg-slate-50 dark:hover:bg-[#1A2330]"
            >
              Сбросить WAL
            </button>
            <button
              type="button"
              onClick={() => void handleClearCache()}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#CBD5E1] dark:border-[#334155] hover:bg-slate-50 dark:hover:bg-[#1A2330]"
            >
              Очистить кэш поиска
            </button>
          </div>
        </div>

        {dbStats && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#E3E7EE] dark:border-[#222C3A]">
              <div className="text-[#64748B]">Размер БД / WAL</div>
              <div className="mt-1 font-mono-num text-sm font-bold">
                {formatBytes(dbStats.file_size_bytes)} / {formatBytes(dbStats.wal_size_bytes)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#E3E7EE] dark:border-[#222C3A]">
              <div className="text-[#64748B]">Снапшотов поиска</div>
              <div className="mt-1 font-mono-num text-sm font-bold">{dbStats.tables.search_runs}</div>
            </div>
            <div className="p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#E3E7EE] dark:border-[#222C3A]">
              <div className="text-[#64748B]">Записей цен (офферов)</div>
              <div className="mt-1 font-mono-num text-sm font-bold">
                {dbStats.tables.offers_history} (+{dbStats.tables.external_price_history} CDN)
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#E3E7EE] dark:border-[#222C3A]">
              <div className="text-[#64748B]">Кэш запросов (анти-429)</div>
              <div className="mt-1 font-mono-num text-sm font-bold">{dbStats.tables.search_cache}</div>
            </div>
            <div className="p-3 rounded-lg bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#E3E7EE] dark:border-[#222C3A]">
              <div className="text-[#64748B]">Пауза Gemini 429</div>
              <div className="mt-1 font-mono-num text-sm font-bold">
                {cooldownSec > 0 ? `${cooldownSec} сек` : 'Свободно'}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Periodic Category Parsing Scheduler */}
      <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E3E7EE] dark:border-[#222C3A] space-y-3">
          <div>
            <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
              Периодический парсинг категорий для анализа
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Фоновый планировщик собирает цены и отзывы напрямую (Wildberries CDN, Яндекс Маркет SSR, Отзовик) без расхода квоты Gemini 429 и накапливает историю цен в SQLite.
            </p>
          </div>

          <form onSubmit={handleCreateTask} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <select
              value={newCategoryId}
              onChange={(e) => setNewCategoryId(e.target.value)}
              className="sm:col-span-3 h-9 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
            <input
              required
              value={newQuery}
              onChange={(e) => setNewQuery(e.target.value)}
              placeholder="Запрос или артикул WB (напр. смартфон или 211695539)"
              className="sm:col-span-5 h-9 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg"
            />
            <select
              value={newInterval}
              onChange={(e) => setNewInterval(Number(e.target.value))}
              className="sm:col-span-2 h-9 px-3 text-xs font-mono-num bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg"
            >
              <option value={60}>Каждый 1 ч</option>
              <option value={180}>Каждые 3 ч</option>
              <option value={360}>Каждые 6 ч</option>
              <option value={720}>Каждые 12 ч</option>
              <option value={1440}>Раз в сутки</option>
            </select>
            <button
              type="submit"
              className="sm:col-span-2 h-9 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-bold text-white bg-[#005BFF] hover:bg-[#0049D8] rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Добавить</span>
            </button>
          </form>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-[#E3E7EE] dark:border-[#222C3A] bg-[#F8FAFC] dark:bg-[#0E141C] text-[12px] font-medium text-[#5B6472] dark:text-[#8A96A8]">
                <th className="py-2.5 px-5">Запрос / SKU</th>
                <th className="py-2.5 px-3">Категория</th>
                <th className="py-2.5 px-3">Интервал</th>
                <th className="py-2.5 px-3">Статус</th>
                <th className="py-2.5 px-3">Последний сбор</th>
                <th className="py-2.5 px-5 text-right">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3E7EE] dark:divide-[#222C3A] text-xs">
              {tasks.map((task) => {
                const st = taskStatusMeta(task.last_status);
                const isRunning = runningTaskId === task.id || task.last_status === 'running';
                return (
                  <tr key={task.id} className={task.enabled ? '' : 'opacity-60'}>
                    <td className="py-3 px-5 font-semibold text-[#111827] dark:text-[#E8EDF3]">
                      <div>{task.query}</div>
                      {task.last_error && (
                        <div className="text-[11px] font-normal text-[#B91C1C] dark:text-[#F87171] max-w-xs truncate">
                          {task.last_error}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-[#4B5563] dark:text-[#CBD5E1]">
                      {catNames.get(task.category_id) ?? task.category_id}
                    </td>
                    <td className="py-3 px-3 font-mono-num text-[#4B5563] dark:text-[#CBD5E1]">
                      {task.interval_minutes >= 60
                        ? `${Math.round(task.interval_minutes / 60)} ч`
                        : `${task.interval_minutes} мин`}
                    </td>
                    <td className="py-3 px-3">
                      <span className={`font-semibold ${st.color}`}>{st.label}</span>
                      {(task.last_offers_count > 0 || task.last_reviews_count > 0) && (
                        <div className="text-[11px] font-mono-num text-[#64748B]">
                          офферов: {task.last_offers_count} · отз.: {task.last_reviews_count}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-[11px] font-mono-num text-[#64748B]">
                      {task.last_run_at ? formatDateTime(task.last_run_at) : 'Ещё не запускалась'}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => void handleRunTaskNow(task.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-[#CBD5E1] dark:border-[#334155] hover:bg-slate-50 dark:hover:bg-[#1A2330] disabled:opacity-50"
                        >
                          <Play className="w-3 h-3" />
                          <span>{isRunning ? 'Идёт…' : 'Запустить'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleTask(task)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded border ${
                            task.enabled
                              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#15803D] dark:border-[#14532D] dark:bg-[#0D291C] dark:text-[#4ADE80]'
                              : 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569] dark:border-[#334155] dark:bg-[#17202C] dark:text-[#94A3B8]'
                          }`}
                        >
                          {task.enabled ? 'Вкл' : 'Пауза'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Удалить задачу ${task.query}`}
                          onClick={() => void handleDeleteTask(task.id)}
                          className="p-1.5 text-[#5B6472] hover:text-[#DC2626]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Marketplace Reachability Audit */}
      <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E3E7EE] dark:border-[#222C3A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-[#7C3AED]" />
            <div>
              <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
                Аудит доступности магазинов и парсеров
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Реальная HTTP-проверка с сервера на антибот, капчи и скорость ответа без фиктивных данных.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={auditing}
            onClick={() => void handleRunAudit()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#7C3AED] hover:opacity-95 disabled:opacity-60 rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${auditing ? 'animate-spin' : ''}`} />
            <span>{auditing ? 'Проверяем площадки…' : 'Запустить живой аудит'}</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-6 text-xs text-[#64748B]">Загрузка последних результатов…</div>
          ) : auditResults.length === 0 ? (
            <div className="p-6 text-xs text-[#64748B]">
              Нажмите «Запустить живой аудит», чтобы проверить реальную доступность всех магазинов и отзовиков.
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-[#E3E7EE] dark:border-[#222C3A] bg-[#F8FAFC] dark:bg-[#0E141C] text-[12px] font-medium text-[#5B6472] dark:text-[#8A96A8]">
                  <th className="py-2.5 px-5">Площадка</th>
                  <th className="py-2.5 px-3">Режим парсинга</th>
                  <th className="py-2.5 px-3">Статус</th>
                  <th className="py-2.5 px-3 text-right">Ответ</th>
                  <th className="py-2.5 px-5">Результат проверки</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E7EE] dark:divide-[#222C3A] text-xs">
                {auditResults.map((row) => {
                  const meta = auditStatusMeta(row.status);
                  return (
                    <tr key={row.id}>
                      <td className="py-2.5 px-5">
                        <div className="font-semibold text-[#111827] dark:text-[#E8EDF3]">{row.name}</div>
                        <div className="text-[11px] font-mono-num text-[#64748B]">{row.domain}</div>
                      </td>
                      <td className="py-2.5 px-3 text-[#4B5563] dark:text-[#CBD5E1]">
                        {parserTypeLabel(row.parser_type)}
                      </td>
                      <td className={`py-2.5 px-3 font-semibold ${meta.color}`}>
                        {meta.label}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#4B5563] dark:text-[#CBD5E1]">
                        {row.http_status ?? '—'} · {row.latency_ms} мс
                      </td>
                      <td className="py-2.5 px-5 text-[11px] text-[#5B6472] dark:text-[#8A96A8]">
                        {row.details}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}

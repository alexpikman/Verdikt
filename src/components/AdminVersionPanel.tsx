import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  RefreshCw,
  Save,
  XCircle,
} from 'lucide-react';
import type { VersionSyncStatus } from '../../shared/types';
import { formatDateTime } from '../lib/format';

function statusStyle(status: VersionSyncStatus['status']): { label: string; className: string } {
  switch (status) {
    case 'up_to_date':
      return {
        label: 'Актуальная версия',
        className: 'text-[#15803D] bg-[#ECFDF5] border-[#A7F3D0] dark:text-[#4ADE80] dark:bg-[#0D291C] dark:border-[#14532D]',
      };
    case 'update_available':
      return {
        label: 'Доступно обновление',
        className: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A] dark:text-[#FBBF24] dark:bg-[#2B1E0B] dark:border-[#78350F]',
      };
    case 'diverged':
      return {
        label: 'Ветки разошлись',
        className: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A] dark:text-[#FBBF24] dark:bg-[#2B1E0B] dark:border-[#78350F]',
      };
    case 'local_unknown':
      return {
        label: 'Локальный SHA не задан',
        className: 'text-[#475569] bg-[#F1F5F9] border-[#CBD5E1] dark:text-[#CBD5E1] dark:bg-[#17202C] dark:border-[#334155]',
      };
    default:
      return {
        label: 'Ошибка проверки',
        className: 'text-[#B91C1C] bg-[#FEF2F2] border-[#FECACA] dark:text-[#F87171] dark:bg-[#2A1416] dark:border-[#7F1D1D]',
      };
  }
}

function safeGithubHref(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'github.com' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function AdminVersionPanel() {
  const [info, setInfo] = useState<VersionSyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [repo, setRepo] = useState('alexpikman/Verdikt');
  const [branch, setBranch] = useState('main');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadVersion = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/version${force ? '?force=1' : ''}`, {
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as { version?: VersionSyncStatus; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Не удалось проверить версию на GitHub.');
      if (data.version) {
        setInfo(data.version);
        setRepo(data.version.repo);
        setBranch(data.version.branch);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка проверки GitHub');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVersion(false);
  }, [loadVersion]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/version', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: repo.trim(), branch: branch.trim() || 'main' }),
      });
      const data = (await res.json().catch(() => ({}))) as { version?: VersionSyncStatus; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Не удалось сохранить настройки GitHub.');
      if (data.version) {
        setInfo(data.version);
        setNotice('Репозиторий сохранён и синхронизирован.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  };

  const badge = info ? statusStyle(info.status) : null;
  const remoteUrl = safeGithubHref(info?.remote?.url);
  const compareUrl = safeGithubHref(info?.comparison?.compare_url);

  return (
    <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-lg bg-[#0F766E]/10 text-[#0F766E] dark:text-[#2DD4BF] grid place-items-center shrink-0">
            <GitBranch className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
              Актуальность версии (синхрон с GitHub)
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Сравнивает установленный коммит сервера с последним коммитом ветки на GitHub (кэш 5 минут).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {badge && (
            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs font-bold ${badge.className}`}>
              {info?.status === 'up_to_date' ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : info?.status === 'error' ? (
                <XCircle className="w-3.5 h-3.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              {badge.label}
            </span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadVersion(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-[#1A2330] disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Проверить</span>
          </button>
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

      {info && (
        <>
          <p className="text-xs text-[#374151] dark:text-[#CBD5E1]">{info.message}</p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs rounded-lg border border-[#E3E7EE] dark:border-[#222C3A] bg-[#F8FAFC] dark:bg-[#0E141C] p-3.5">
            <div className="space-y-1">
              <div className="text-[11px] text-[#64748B]">Локальный сервер</div>
              <div className="font-mono-num font-bold text-[#111827] dark:text-[#E8EDF3]">
                {info.local.short_sha ?? 'SHA не определён'} · v{info.local.package_version}
              </div>
              <div className="text-[11px] text-[#64748B]">
                Источник: {info.local.commit_source === 'git' ? 'Git checkout' : info.local.commit_source === 'env' ? 'VERDIKT_COMMIT_SHA' : info.local.commit_source === 'version_file' ? 'data/version.json' : 'нет .git'}
                {' · '}
                {info.local.runtime_mode}
                {' · '}
                {info.local.node_version}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] text-[#64748B]">Последний коммит GitHub</div>
              {info.remote ? (
                <>
                  <div className="font-mono-num font-bold text-[#111827] dark:text-[#E8EDF3] flex items-center gap-1.5">
                    {remoteUrl ? (
                      <a href={remoteUrl} target="_blank" rel="noreferrer noopener" className="text-[#005BFF] dark:text-[#60A5FA] hover:underline inline-flex items-center gap-1">
                        {info.remote.short_sha}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span>{info.remote.short_sha}</span>
                    )}
                    <span className="font-normal text-[#64748B]">· {info.remote.author}</span>
                  </div>
                  <div className="text-[11px] text-[#374151] dark:text-[#CBD5E1] truncate" title={info.remote.message}>
                    {info.remote.message}
                  </div>
                </>
              ) : (
                <div className="text-[11px] text-[#64748B]">Не получен</div>
              )}
            </div>

            <div className="space-y-1">
              <div className="text-[11px] text-[#64748B]">Статус синхронизации</div>
              <div className="font-mono-num font-semibold text-[#111827] dark:text-[#E8EDF3]">
                {info.comparison && (info.comparison.ahead_by > 0 || info.comparison.behind_by > 0)
                  ? `Отставание: ${info.comparison.ahead_by} · Впереди: ${info.comparison.behind_by}`
                  : info.status === 'up_to_date'
                    ? 'Полное совпадение'
                    : '—'}
              </div>
              <div className="text-[11px] text-[#64748B] font-mono-num flex items-center gap-2 flex-wrap">
                <span>{formatDateTime(info.checked_at)}{info.cached ? ' · кэш' : ''}</span>
                {compareUrl && (
                  <a href={compareUrl} target="_blank" rel="noreferrer noopener" className="text-[#005BFF] dark:text-[#60A5FA] hover:underline inline-flex items-center gap-0.5">
                    diff <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          </div>

          {info.comparison && info.comparison.recent_commits.length > 0 && info.status !== 'up_to_date' && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#64748B]">Последние коммиты на GitHub ({info.repo}@{info.branch}):</div>
              <ul className="divide-y divide-[#E3E7EE] dark:divide-[#222C3A] rounded-lg border border-[#E3E7EE] dark:border-[#222C3A]">
                {info.comparison.recent_commits.map((c) => {
                  const href = safeGithubHref(c.url);
                  return (
                    <li key={c.sha} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0 flex items-center gap-2">
                        {href ? (
                          <a href={href} target="_blank" rel="noreferrer noopener" className="font-mono-num text-[#005BFF] dark:text-[#60A5FA] hover:underline shrink-0">
                            {c.short_sha}
                          </a>
                        ) : (
                          <span className="font-mono-num text-[#64748B] shrink-0">{c.short_sha}</span>
                        )}
                        <span className="truncate text-[#111827] dark:text-[#E8EDF3]">{c.message}</span>
                      </div>
                      <span className="text-[11px] text-[#64748B] shrink-0 whitespace-nowrap font-mono-num">
                        {c.author}{c.date ? ` · ${formatDateTime(c.date)}` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      )}

      <form onSubmit={handleSave} className="flex flex-wrap items-end gap-2.5 pt-2 border-t border-[#E3E7EE] dark:border-[#222C3A] text-xs">
        <label className="flex-1 min-w-[210px] space-y-1">
          <span className="text-[#4B5563] dark:text-[#CBD5E1] font-medium">Репозиторий GitHub (owner/repo)</span>
          <input
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="alexpikman/Verdikt"
            className="w-full h-9 px-3 font-mono-num rounded-lg border border-[#D5DCE6] dark:border-[#2B3748] bg-[#F8FAFC] dark:bg-[#0E141C] text-[#111827] dark:text-[#E8EDF3]"
          />
        </label>
        <label className="w-36 space-y-1">
          <span className="text-[#4B5563] dark:text-[#CBD5E1] font-medium">Ветка</span>
          <input
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="main"
            className="w-full h-9 px-3 font-mono-num rounded-lg border border-[#D5DCE6] dark:border-[#2B3748] bg-[#F8FAFC] dark:bg-[#0E141C] text-[#111827] dark:text-[#E8EDF3]"
          />
        </label>
        <button
          type="submit"
          disabled={saving}
          className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] dark:bg-[#334155] dark:hover:bg-[#475569] text-white font-semibold disabled:opacity-60"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? 'Сохраняем…' : 'Сохранить'}</span>
        </button>
      </form>
      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
        Для приватного репозитория задайте серверную переменную окружения <code>GITHUB_TOKEN</code> (в браузере токен не хранится).
        {info?.token_configured ? ' Токен GITHUB_TOKEN активен на сервере.' : ''}
      </p>
    </section>
  );
}

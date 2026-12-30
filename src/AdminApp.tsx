import { useCallback, useEffect, useState } from 'react';
import { Activity, ArrowLeft, KeyRound, LockKeyhole, LogOut, Settings2, Code2 } from 'lucide-react';
import type { AdapterStatus, CategoryRecord, NetworkEgressMode, SourceRecord } from '../shared/types';
import { AdminConsoleView } from './components/AdminConsoleView';
import { AdminNetworkPanel } from './components/AdminNetworkPanel';
import { AdminOpsView } from './components/AdminOpsView';
import { AdminVersionPanel } from './components/AdminVersionPanel';
import { AdminXrayPanel } from './components/AdminXrayPanel';
import { PythonBlueprintView } from './components/PythonBlueprintView';
import { DEFAULT_SEARCH_SETTINGS, type SearchSettings } from '../shared/settings';

type AdminSection = 'settings' | 'ops' | 'categories' | 'blueprints';

export default function AdminApp() {
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<AdminSection>('settings');
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [adapterStatuses] = useState<AdapterStatus[]>(() => {
    try {
      const stored = window.localStorage.getItem('verdikt_last_adapter_statuses');
      const parsed = stored ? JSON.parse(stored) : [];
      return Array.isArray(parsed) ? parsed as AdapterStatus[] : [];
    } catch {
      return [];
    }
  });
  const [settings, setSettings] = useState<SearchSettings>(DEFAULT_SEARCH_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [networkMode, setNetworkMode] = useState<NetworkEgressMode>('direct');
  const [showXrayInDirect, setShowXrayInDirect] = useState(false);

  const updateSettings = (patch: Partial<SearchSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      return next;
    });
  };

  const refreshRegistry = useCallback(async () => {
    const [categoriesResponse, sourcesResponse, settingsResponse] = await Promise.all([
      fetch('/api/admin/categories', { credentials: 'same-origin' }),
      fetch('/api/admin/sources', { credentials: 'same-origin' }),
      fetch('/api/admin/settings', { credentials: 'same-origin' }),
    ]);
    if (categoriesResponse.status === 401 || sourcesResponse.status === 401 || settingsResponse.status === 401) {
      setAuthenticated(false);
      throw new Error('Сессия администратора завершилась. Войдите снова.');
    }
    if (!categoriesResponse.ok || !sourcesResponse.ok || !settingsResponse.ok) {
      throw new Error('Не удалось загрузить административный реестр.');
    }
    const categoryData = (await categoriesResponse.json()) as { categories?: CategoryRecord[] };
    const sourceData = (await sourcesResponse.json()) as { sources?: SourceRecord[] };
    const settingsData = (await settingsResponse.json()) as { settings?: SearchSettings };
    setCategories(categoryData.categories ?? []);
    setSources(sourceData.sources ?? []);
    if (settingsData.settings) setSettings(settingsData.settings);
  }, []);

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    setLoginError('');
    try {
      const response = await fetch('/api/admin/settings', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = (await response.json().catch(() => ({}))) as { settings?: SearchSettings; error?: string };
      if (!response.ok) throw new Error(data.error ?? 'Не удалось сохранить системные настройки.');
      if (data.settings) setSettings(data.settings);
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : 'Ошибка сохранения настроек');
    } finally {
      setSavingSettings(false);
    }
  };

  const checkSession = useCallback(async () => {
    setChecking(true);
    try {
      const response = await fetch('/api/admin/auth/me', { credentials: 'same-origin' });
      setAuthenticated(response.ok);
    } catch {
      setAuthenticated(false);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (authenticated) {
      void refreshRegistry().catch((error: unknown) => {
        setLoginError(error instanceof Error ? error.message : 'Ошибка загрузки настроек');
      });
    }
  }, [authenticated, refreshRegistry]);

  const handleLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setLoginError('');
    try {
      const response = await fetch('/api/admin/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? 'Не удалось войти.');
      setPassword('');
      setAuthenticated(true);
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : 'Ошибка входа');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/admin/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
    setAuthenticated(false);
    setSection('settings');
  };

  if (checking) {
    return <div className="min-h-screen grid place-items-center bg-[#F4F6FA] dark:bg-[#0B0F14] text-sm text-slate-500">Проверяем защищённую сессию…</div>;
  }

  if (!authenticated) {
    return (
      <main className="min-h-screen flex items-center justify-center px-4 py-10 bg-[#F4F6FA] dark:bg-[#0B0F14] text-[#111827] dark:text-[#E8EDF3]">
        <section className="w-full max-w-[420px] rounded-2xl border border-[#E3E7EE] dark:border-[#222C3A] bg-white dark:bg-[#121821] p-7 shadow-xl">
          <a href="/" className="inline-flex items-center gap-2 text-xs font-semibold text-[#64748B] hover:text-[#005BFF]">
            <ArrowLeft className="w-4 h-4" /> Вернуться к поиску
          </a>
          <div className="mt-8 flex items-center justify-center w-12 h-12 rounded-xl bg-[#005BFF]/10 text-[#005BFF]">
            <LockKeyhole className="w-6 h-6" />
          </div>
          <h1 className="mt-5 text-2xl font-extrabold">Администрирование</h1>
          <p className="mt-2 text-sm text-[#64748B] dark:text-[#94A3B8]">Закрытая зона управления Verdikt. Войдите, чтобы продолжить.</p>
          <form onSubmit={handleLogin} className="mt-6 space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold">Логин</span>
              <input autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} className="w-full h-11 px-3 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0E141C] text-sm" />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold">Пароль</span>
              <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="w-full h-11 px-3 rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0E141C] text-sm" />
            </label>
            {loginError && <p role="alert" className="text-xs text-red-600">{loginError}</p>}
            <button disabled={busy} className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-lg bg-[#005BFF] hover:bg-[#0049D8] disabled:opacity-60 text-white text-sm font-bold">
              <KeyRound className="w-4 h-4" /> {busy ? 'Проверяем…' : 'Войти'}
            </button>
          </form>
          <p className="mt-5 text-[11px] leading-relaxed text-[#94A3B8]">Доступ проверяется сервером. Скрытый адрес страницы сам по себе не является защитой.</p>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6FA] dark:bg-[#0B0F14] text-[#111827] dark:text-[#E8EDF3]">
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0E141C]/95 backdrop-blur border-b border-[#E3E7EE] dark:border-[#222C3A]">
        <div className="max-w-[1380px] mx-auto h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#0F172A] text-white grid place-items-center"><Settings2 className="w-5 h-5" /></div>
            <div><div className="font-extrabold">Verdikt</div><div className="text-[11px] text-[#64748B]">Административная зона</div></div>
          </div>
          <div className="flex items-center gap-2">
            <a href="/" className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-[#1A2330]"><ArrowLeft className="w-3.5 h-3.5" /> К поиску</a>
            <button onClick={() => void handleLogout()} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold hover:bg-slate-50 dark:hover:bg-[#1A2330]"><LogOut className="w-3.5 h-3.5" /> Выйти</button>
          </div>
        </div>
      </header>
      <main className="w-full max-w-[1380px] mx-auto px-4 sm:px-6 py-6 space-y-5 flex-1">
        <nav className="flex flex-wrap gap-2 border-b border-[#E3E7EE] dark:border-[#222C3A]">
          <button onClick={() => setSection('settings')} className={`px-4 py-3 text-sm font-semibold border-b-2 ${section === 'settings' ? 'border-[#005BFF] text-[#005BFF]' : 'border-transparent text-[#64748B]'}`}><Settings2 className="inline w-4 h-4 mr-2" />Настройки системы</button>
          <button onClick={() => setSection('ops')} className={`px-4 py-3 text-sm font-semibold border-b-2 ${section === 'ops' ? 'border-[#005BFF] text-[#005BFF]' : 'border-transparent text-[#64748B]'}`}><Activity className="inline w-4 h-4 mr-2" />Мониторинг и БД</button>
          <button onClick={() => setSection('categories')} className={`px-4 py-3 text-sm font-semibold border-b-2 ${section === 'categories' ? 'border-[#005BFF] text-[#005BFF]' : 'border-transparent text-[#64748B]'}`}>Реестр категорий</button>
          <button onClick={() => setSection('blueprints')} className={`px-4 py-3 text-sm font-semibold border-b-2 ${section === 'blueprints' ? 'border-[#005BFF] text-[#005BFF]' : 'border-transparent text-[#64748B]'}`}><Code2 className="inline w-4 h-4 mr-2" />Техническая схема</button>
        </nav>
        {loginError && <p role="alert" className="text-xs text-red-600">{loginError}</p>}
        {section === 'settings' ? (
          <div className="space-y-6">
            <AdminVersionPanel />
            <AdminNetworkPanel onModeChanged={setNetworkMode} />
            {networkMode === 'proxy' || showXrayInDirect ? (
              <AdminXrayPanel />
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E3E7EE] dark:border-[#222C3A] bg-white dark:bg-[#121821] px-5 py-3 text-xs text-[#64748B] dark:text-[#94A3B8]">
                <span>Выбран прямой режим (без прокси). Настройка профиля Xray VLESS Reality скрыта.</span>
                <button
                  type="button"
                  onClick={() => setShowXrayInDirect(true)}
                  className="font-semibold text-[#005BFF] dark:text-[#60A5FA] hover:underline shrink-0"
                >
                  Показать настройки Xray
                </button>
              </div>
            )}
            <AdminConsoleView categories={categories} sources={sources} onRefreshRegistry={refreshRegistry} dest={settings.dest} onDestChange={(value) => updateSettings({ dest: value })} minSimilarity={settings.minSimilarity} onMinSimilarityChange={(value) => updateSettings({ minSimilarity: value })} limit={settings.limit} onLimitChange={(value) => updateSettings({ limit: value })} adapterStatuses={adapterStatuses} weights={settings.weights} onWeightsChange={(value) => updateSettings({ weights: value })} onSaveSettings={handleSaveSettings} savingSettings={savingSettings} />
          </div>
        ) : section === 'ops' ? (
          <AdminOpsView categories={categories} />
        ) : section === 'categories' ? (
          <AdminConsoleView categories={categories} sources={sources} onRefreshRegistry={refreshRegistry} dest={settings.dest} onDestChange={(value) => updateSettings({ dest: value })} minSimilarity={settings.minSimilarity} onMinSimilarityChange={(value) => updateSettings({ minSimilarity: value })} limit={settings.limit} onLimitChange={(value) => updateSettings({ limit: value })} adapterStatuses={adapterStatuses} weights={settings.weights} onWeightsChange={(value) => updateSettings({ weights: value })} onSaveSettings={handleSaveSettings} savingSettings={savingSettings} categoriesOnly />
        ) : <PythonBlueprintView />}
      </main>
    </div>
  );
}

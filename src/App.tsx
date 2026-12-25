import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  Moon,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  LockKeyhole,
  Sun,
  Tag,
} from 'lucide-react';
import type {
  AdapterStatus,
  CategoryRecord,
  CompareResponse,
  GroundedSource,
  HistoryResponse,
  MarketplaceId,
  ProductOffer,
  ReviewInsight,
  SearchRun,
  SourceRecord,
  VerdictSummary,
} from '../shared/types';
import { ComparisonTable, type SortKey } from './components/ComparisonTable';
import { PriceHistoryChart } from './components/PriceHistoryChart';
import { ReviewIntelligence } from './components/ReviewIntelligence';
import { RunsHistoryView } from './components/RunsHistoryView';
import { SourcesDiagnosticsPanel } from './components/SourcesDiagnosticsPanel';
import { formatNumber, formatRub, marketplaceLabel, safeHref } from './lib/format';

type ActiveTab = 'compare' | 'history';

const CATEGORY_EXAMPLES: Record<string, string[]> = {
  products: [
    'беспроводная клавиатура с бесшумным нажатием',
    'наушники с шумоподавлением до 15000',
    '211695539, 208857845',
  ],
  services: ['ремонт стиральной машины на дому', 'генеральная уборка квартиры'],
  real_estate: ['аренда 1-к квартиры рядом с метро', 'новостройка 2 комнаты'],
  jobs: ['frontend разработчик React удалённо', 'дизайнер карточек для маркетплейсов'],
  furniture: ['угловой диван трансформер', 'эргономичное компьютерное кресло'],
  restaurants: ['итальянский ресторан с пастой', 'уютная кофейня с завтраками'],
};


export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return document.documentElement.classList.contains('dark');
    } catch {
      return false;
    }
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('compare');

  // Registry loaded dynamically from SQLite (managed in Admin Layer)
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [activeCategoryId, setActiveCategoryId] = useState<string>('products');

  // Search & scoring state
  const [query, setQuery] = useState<string>('');

  // Active live comparison state
  const [currentRunId, setCurrentRunId] = useState<number | null>(null);
  const [activeQueryLabel, setActiveQueryLabel] = useState<string>('');
  const [offers, setOffers] = useState<ProductOffer[]>([]);
  const [verdict, setVerdict] = useState<VerdictSummary | null>(null);
  const [reviewInsights, setReviewInsights] = useState<ReviewInsight[]>([]);
  const [groundedSources, setGroundedSources] = useState<GroundedSource[]>([]);
  const [filteredOutCount, setFilteredOutCount] = useState<number>(0);
  const [adapterStatuses, setAdapterStatuses] = useState<AdapterStatus[]>([]);
  const [loadingCompare, setLoadingCompare] = useState<boolean>(false);
  const [apiError, setApiError] = useState<string | null>(null);

  // Table filter & sort state
  const [sortKey, setSortKey] = useState<SortKey>('score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [tableFilterMp, setTableFilterMp] = useState<'all' | MarketplaceId>('all');
  const [tableSearch, setTableSearch] = useState<string>('');

  // History chart state
  const [selectedHistoryKey, setSelectedHistoryKey] = useState<string | null>(null);
  const [historyData, setHistoryData] = useState<HistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Recent runs state
  const [runs, setRuns] = useState<SearchRun[]>([]);
  const [runsLoading, setRunsLoading] = useState<boolean>(false);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      try {
        localStorage.setItem('pq_theme', 'dark');
      } catch {
        // ignore
      }
    } else {
      root.classList.remove('dark');
      try {
        localStorage.setItem('pq_theme', 'light');
      } catch {
        // ignore
      }
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem('verdikt_last_adapter_statuses', JSON.stringify(adapterStatuses));
    } catch {
      // Diagnostics are best-effort and must never interrupt search.
    }
  }, [adapterStatuses]);

  const refreshRegistry = useCallback(async () => {
    try {
      const [cRes, sRes] = await Promise.all([fetch('/api/categories'), fetch('/api/sources')]);
      if (cRes.ok) {
        const cData = (await cRes.json()) as { categories?: CategoryRecord[] };
        const enabledCategories = cData.categories ?? [];
        setCategories(enabledCategories);
        setActiveCategoryId((current) => enabledCategories.some((category) => category.id === current) ? current : enabledCategories[0]?.id ?? '');
      }
      if (sRes.ok) {
        const sData = (await sRes.json()) as { sources?: SourceRecord[] };
        setSources(sData.sources ?? []);
      }
    } catch {
      // ignore transient boot error
    }
  }, []);

  const fetchRuns = useCallback(async () => {
    setRunsLoading(true);
    try {
      const res = await fetch('/api/runs');
      if (!res.ok) return [];
      const data = (await res.json()) as { runs?: SearchRun[] };
      const list = data.runs ?? [];
      setRuns(list);
      return list;
    } catch {
      return [];
    } finally {
      setRunsLoading(false);
    }
  }, []);

  const openSkuHistory = useCallback(async (offer: ProductOffer) => {
    const key = `${offer.marketplace}:${offer.sku}`;
    setSelectedHistoryKey(key);
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetch(
        `/api/history/${encodeURIComponent(offer.marketplace)}/${encodeURIComponent(offer.sku)}`,
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? 'История для выбранного предложения не найдена');
      }
      setHistoryData((await res.json()) as HistoryResponse);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Ошибка загрузки истории');
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const openRunById = useCallback(
    async (runId: number, switchToCompare = true) => {
      setLoadingCompare(true);
      setApiError(null);
      try {
        const res = await fetch(`/api/runs/${runId}`);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? 'Не удалось загрузить снапшот');
        }
        const data = (await res.json()) as CompareResponse;
        setCurrentRunId(data.run_id);
        setActiveQueryLabel(data.query);
        setQuery(data.query);
        setActiveCategoryId((current) => categories.some((category) => category.id === data.category_id) ? data.category_id : current || categories[0]?.id || '');
        setOffers(data.offers);
        setVerdict(data.verdict ?? null);
        setReviewInsights(data.review_insights ?? []);
        setGroundedSources(data.grounded_sources ?? []);
        setFilteredOutCount(data.filtered_out_count ?? 0);
        setAdapterStatuses(data.adapter_statuses ?? []);
        if (switchToCompare) setActiveTab('compare');
        return data.offers;
      } catch (err) {
        setApiError(err instanceof Error ? err.message : 'Ошибка загрузки снапшота');
        return [];
      } finally {
        setLoadingCompare(false);
      }
    },
    [categories],
  );

  const runSearch = useCallback(
    async (overrideQuery?: string, overrideCat?: string) => {
      const targetQuery = (overrideQuery ?? query).trim();
      const targetCat = overrideCat ?? activeCategoryId;
      if (!categories.some((category) => category.id === targetCat)) {
        setApiError('Сейчас нет доступных категорий для поиска. Включите категорию в административном реестре.');
        return;
      }
      if (targetQuery.length < 2) {
        setApiError('Введите название товара или артикул Wildberries');
        return;
      }

      setLoadingCompare(true);
      setApiError(null);
      setTableFilterMp('all');
      try {
        const res = await fetch('/api/compare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: targetQuery,
            category_id: targetCat,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as CompareResponse & { error?: string };
        if (!res.ok) {
          if (Array.isArray(data.adapter_statuses)) {
            setAdapterStatuses(data.adapter_statuses);
          }
          throw new Error(data.error ?? 'Ошибка при выполнении поиска');
        }

        setCurrentRunId(data.run_id > 0 ? data.run_id : null);
        setActiveQueryLabel(data.query);
        setOffers(data.offers);
        setVerdict(data.verdict ?? null);
        setReviewInsights(data.review_insights ?? []);
        setGroundedSources(data.grounded_sources ?? []);
        setFilteredOutCount(data.filtered_out_count ?? 0);
        setAdapterStatuses(data.adapter_statuses ?? []);
        void fetchRuns();
        if (data.offers.length > 0) {
          void openSkuHistory(data.offers[0]);
        } else {
          setSelectedHistoryKey(null);
          setHistoryData(null);
        }
      } catch (err) {
        setApiError(err instanceof Error ? err.message : 'Сетевая ошибка');
      } finally {
        setLoadingCompare(false);
      }
    },
    [activeCategoryId, categories, fetchRuns, openSkuHistory, query],
  );

  useEffect(() => {
    void refreshRegistry();
    void (async () => {
      const loadedRuns = await fetchRuns();
      if (loadedRuns && loadedRuns.length > 0) {
        const loadedOffers = await openRunById(loadedRuns[0].id, false);
        if (loadedOffers && loadedOffers.length > 0) {
          void openSkuHistory(loadedOffers[0]);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'price' || key === 'delivery_hours' ? 'asc' : 'desc');
    }
  };

  const filteredAndSortedOffers = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const filtered = offers.filter((offer) => {
      if (tableFilterMp !== 'all' && offer.marketplace !== tableFilterMp) return false;
      if (!q) return true;
      return (
        offer.title.toLowerCase().includes(q) ||
        offer.brand.toLowerCase().includes(q) ||
        offer.seller.toLowerCase().includes(q) ||
        (offer.platform_name ?? '').toLowerCase().includes(q)
      );
    });
    return [...filtered].sort((a, b) => {
      const mult = sortDir === 'asc' ? 1 : -1;
      if (sortKey === 'price') {
        const ap = a.price > 0 ? a.price : Number.MAX_SAFE_INTEGER;
        const bp = b.price > 0 ? b.price : Number.MAX_SAFE_INTEGER;
        return (ap - bp) * mult;
      }
      return (a[sortKey] - b[sortKey]) * mult;
    });
  }, [offers, sortDir, sortKey, tableFilterMp, tableSearch]);

  const leaders = useMemo(() => {
    if (offers.length === 0) return { cheapest: null, fastest: null, bestRated: null, topScore: null };
    const priced = offers.filter((o) => o.price > 0);
    const rated = offers.filter((o) => o.rating > 0);
    return {
      cheapest: priced.length > 0 ? [...priced].sort((a, b) => a.price - b.price)[0] : null,
      fastest: [...offers].sort((a, b) => a.delivery_hours - b.delivery_hours)[0],
      bestRated: rated.length > 0 ? [...rated].sort((a, b) => b.bayesian_rating - a.bayesian_rating)[0] : null,
      topScore: [...offers].sort((a, b) => b.score - a.score)[0],
    };
  }, [offers]);

  const activeCategorySources = useMemo(
    () => sources.filter((s) => s.category_id === activeCategoryId && s.enabled),
    [sources, activeCategoryId],
  );
  const distinctMarketplacesCount = useMemo(
    () => new Set(offers.map((o) => o.marketplace)).size,
    [offers],
  );
  const examples = CATEGORY_EXAMPLES[activeCategoryId] ?? [];

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6FA] dark:bg-[#0B0F14] text-[#111827] dark:text-[#E8EDF3]">
      {/* Strict 3-zone header: Brand — Nav Tabs — Theme Switch */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0E141C]/95 backdrop-blur border-b border-[#E3E7EE] dark:border-[#222C3A]">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('compare')}
            className="inline-flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-[#111827] dark:text-[#E8EDF3] whitespace-nowrap shrink-0"
          >
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <defs>
                <linearGradient id="verdiktMark" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#CB11AB" />
                  <stop offset="50%" stopColor="#005BFF" />
                  <stop offset="100%" stopColor="#16A34A" />
                </linearGradient>
              </defs>
              <rect width="28" height="28" rx="8" fill="url(#verdiktMark)" />
              <path
                d="M7.5 9.5L14 20L20.5 8.5"
                stroke="#FFFFFF"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>Verdikt</span>
          </button>

          <nav aria-label="Основная навигация" className="hidden md:flex items-center gap-7 text-sm font-semibold">
            {(
              [
                ['compare', 'Поиск'],
                ['history', 'История'],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setActiveTab(tab);
                  if (tab === 'history') void fetchRuns();
                }}
                className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab
                    ? 'border-[#005BFF] dark:border-[#60A5FA] text-[#111827] dark:text-[#E8EDF3]'
                    : 'border-transparent text-[#5B6472] dark:text-[#8A96A8] hover:text-[#111827] dark:hover:text-[#E8EDF3]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              aria-label={darkMode ? 'Включить светлую тему' : 'Включить тёмную тему'}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-[#111827] dark:text-[#E8EDF3] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg hover:bg-[#F1F4F8] dark:hover:bg-[#1A2330] transition-colors whitespace-nowrap shrink-0"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-[#FBBF24]" /> : <Moon className="w-3.5 h-3.5 text-[#005BFF]" />}
              <span className="hidden sm:inline">{darkMode ? 'Светлая' : 'Тёмная'}</span>
            </button>
          </div>
        </div>

        <div className="md:hidden border-t border-[#E3E7EE] dark:border-[#222C3A] overflow-x-auto">
          <div className="flex items-center px-4 gap-5 text-xs font-semibold">
            {(
              [
                ['compare', 'Поиск'],
                ['history', 'История'],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setActiveTab(tab);
                  if (tab === 'history') void fetchRuns();
                }}
                className={`py-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab
                    ? 'border-[#005BFF] dark:border-[#60A5FA] text-[#111827] dark:text-[#E8EDF3]'
                    : 'border-transparent text-[#5B6472] dark:text-[#8A96A8]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {activeTab === 'compare' && (
          <>
            {/* Vibrant User Layer Hero */}
            <section className="rounded-2xl border border-[#DCE2EC] dark:border-[#222C3A] bg-gradient-to-br from-[#CB11AB]/[0.08] via-white to-[#005BFF]/[0.09] dark:from-[#CB11AB]/[0.18] dark:via-[#121821] dark:to-[#005BFF]/[0.20] p-5 sm:p-6 shadow-xs space-y-4">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#111827] dark:text-[#E8EDF3]">
                    Где лучше и дешевле — честный разбор
                  </h1>
                  <p className="mt-1 text-xs sm:text-sm text-[#4B5563] dark:text-[#9AA6B8]">
                    Ищем реальные цены, сроки, рейтинги и отзывы с отзовиков по всем подключённым площадкам, отсеивая накрутку.
                  </p>
                </div>

              </div>

              {/* Dynamic Vertical / Category Switcher from Admin Registry */}
              <div className="flex flex-wrap items-center gap-1.5">
                {categories.map((cat) => {
                  const active = cat.id === activeCategoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategoryId(cat.id)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-all whitespace-nowrap ${
                        active
                          ? 'bg-[#111827] text-white border-[#111827] dark:bg-white dark:text-[#0B0F14] dark:border-white shadow-sm'
                          : 'bg-white/80 dark:bg-[#0E141C]/80 border-[#CBD5E1] dark:border-[#2B3748] text-[#374151] dark:text-[#CBD5E1] hover:border-[#005BFF]'
                      }`}
                    >
                      {cat.name}
                    </button>
                  );
                })}
                {categories.length === 0 && <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">Категории пока скрыты. Администратор может включить их в реестре.</p>}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSearch();
                }}
                className="flex flex-col sm:flex-row gap-3"
              >
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Например: беспроводная клавиатура, наушники с шумоподавлением, артикул Wildberries"
                    className="w-full h-12 pl-10 pr-4 text-sm bg-white dark:bg-[#0E141C] border border-[#CBD5E1] dark:border-[#2B3748] rounded-xl text-[#111827] dark:text-[#E8EDF3] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#005BFF]/30 shadow-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loadingCompare || categories.length === 0}
                  className="h-12 px-7 text-sm font-bold text-white bg-gradient-to-r from-[#CB11AB] via-[#6D28D9] to-[#005BFF] hover:opacity-95 disabled:opacity-60 rounded-xl transition-opacity whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-2 shadow-sm"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingCompare ? 'animate-spin' : ''}`} />
                  <span>{loadingCompare ? 'Ищем и проверяем...' : 'Найти лучшее'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-[#4B5563] dark:text-[#9AA6B8]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {examples.length > 0 && <span>Примеры:</span>}
                  {examples.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => {
                        setQuery(ex);
                        void runSearch(ex);
                      }}
                      className="font-semibold text-[#005BFF] dark:text-[#60A5FA] hover:underline underline-offset-4"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
                <div className="font-mono-num">
                  Активных источников: {activeCategorySources.length}
                </div>
              </div>


            </section>

            {apiError && (
              <div
                role="alert"
                className="px-4 py-3 text-xs font-medium text-[#B91C1C] dark:text-[#F87171] bg-[#FEF2F2] dark:bg-[#2A1416] border border-[#FECACA] dark:border-[#7F1D1D] rounded-xl"
              >
                {apiError}
              </div>
            )}

            <SourcesDiagnosticsPanel
              statuses={adapterStatuses}
              offersCount={offers.length}
              distinctMarketplacesCount={distinctMarketplacesCount}
            />

            {/* Final Verdict Banner */}
            {verdict && (
              <section className="rounded-2xl border border-[#93C5FD] dark:border-[#1E3A8A] bg-gradient-to-r from-[#EFF6FF] via-white to-[#ECFDF5] dark:from-[#0E2244] dark:via-[#121821] dark:to-[#0C291C] p-5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#005BFF] dark:text-[#60A5FA]">
                    Итоговый вердикт Verdikt
                  </span>
                  {activeQueryLabel && (
                    <span className="text-xs font-mono-num text-[#5B6472] dark:text-[#8A96A8]">
                      {activeQueryLabel.slice(0, 64)}
                      {currentRunId ? ` · запуск #${currentRunId}` : ''}
                    </span>
                  )}
                </div>

                <h2 className="text-lg font-extrabold text-[#111827] dark:text-[#E8EDF3] leading-snug">
                  {verdict.headline}
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {verdict.best_overall && (
                    <div className="p-3 rounded-xl bg-white/80 dark:bg-[#0E141C]/80 border border-[#E3E7EE] dark:border-[#222C3A]">
                      <div className="font-bold text-[#0F766E] dark:text-[#2DD4BF] mb-1">Оптимальный выбор</div>
                      <p className="text-[#374151] dark:text-[#CBD5E1] leading-relaxed">{verdict.best_overall}</p>
                    </div>
                  )}
                  {verdict.cheapest_note && (
                    <div className="p-3 rounded-xl bg-white/80 dark:bg-[#0E141C]/80 border border-[#E3E7EE] dark:border-[#222C3A]">
                      <div className="font-bold text-[#005BFF] dark:text-[#60A5FA] mb-1">Где дешевле</div>
                      <p className="text-[#374151] dark:text-[#CBD5E1] leading-relaxed">{verdict.cheapest_note}</p>
                    </div>
                  )}
                  {verdict.fake_reviews_alert && (
                    <div className="p-3 rounded-xl bg-white/80 dark:bg-[#0E141C]/80 border border-[#FDE68A] dark:border-[#78350F]">
                      <div className="inline-flex items-center gap-1 font-bold text-[#B45309] dark:text-[#FBBF24] mb-1">
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Проверка отзывов</span>
                      </div>
                      <p className="text-[#374151] dark:text-[#CBD5E1] leading-relaxed">{verdict.fake_reviews_alert}</p>
                    </div>
                  )}
                </div>

                {verdict.key_takeaways.length > 0 && (
                  <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1 text-xs text-[#374151] dark:text-[#CBD5E1]">
                    {verdict.key_takeaways.map((point, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80] shrink-0" />
                        <span>{point}</span>
                      </span>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Colorful 4 KPI Leader Cards */}
            <section aria-label="Ключевые лидеры" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-[#A7F3D0] dark:border-[#14532D] bg-gradient-to-br from-[#ECFDF5] to-white dark:from-[#0C291C] dark:to-[#121821] p-4 flex flex-col justify-between gap-2 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#047857] dark:text-[#34D399]">Минимальная цена</span>
                  <span className="w-8 h-8 rounded-lg bg-[#10B981]/15 text-[#059669] dark:text-[#34D399] inline-flex items-center justify-center">
                    <Tag className="w-4 h-4" />
                  </span>
                </div>
                <div className="font-mono-num text-2xl font-bold text-[#111827] dark:text-[#E8EDF3]">
                  {leaders.cheapest ? formatRub(leaders.cheapest.price) : '—'}
                </div>
                <div className="text-xs text-[#4B5563] dark:text-[#9AA6B8] truncate">
                  {leaders.cheapest
                    ? marketplaceLabel(leaders.cheapest.marketplace, leaders.cheapest.platform_name)
                    : 'Ожидает поиска'}
                </div>
              </div>

              <div className="rounded-xl border border-[#FDE68A] dark:border-[#78350F] bg-gradient-to-br from-[#FFFBEB] to-white dark:from-[#2B1E0B] dark:to-[#121821] p-4 flex flex-col justify-between gap-2 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#B45309] dark:text-[#FBBF24]">Быстрее всего</span>
                  <span className="w-8 h-8 rounded-lg bg-[#F59E0B]/15 text-[#D97706] dark:text-[#FBBF24] inline-flex items-center justify-center">
                    <Clock className="w-4 h-4" />
                  </span>
                </div>
                <div className="font-mono-num text-2xl font-bold text-[#111827] dark:text-[#E8EDF3]">
                  {leaders.fastest
                    ? leaders.fastest.delivery_text === 'Уточняется в WB'
                      ? 'Уточняется'
                      : `${leaders.fastest.delivery_hours} ч`
                    : '—'}
                </div>
                <div className="text-xs text-[#4B5563] dark:text-[#9AA6B8] truncate">
                  {leaders.fastest
                    ? marketplaceLabel(leaders.fastest.marketplace, leaders.fastest.platform_name)
                    : 'Ожидает поиска'}
                </div>
              </div>

              <div className="rounded-xl border border-[#E9D5FF] dark:border-[#581C87] bg-gradient-to-br from-[#FAF5FF] to-white dark:from-[#251335] dark:to-[#121821] p-4 flex flex-col justify-between gap-2 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#7E22CE] dark:text-[#C084FC]">Лучший рейтинг</span>
                  <span className="w-8 h-8 rounded-lg bg-[#A855F7]/15 text-[#7E22CE] dark:text-[#C084FC] inline-flex items-center justify-center">
                    <Star className="w-4 h-4" />
                  </span>
                </div>
                <div className="font-mono-num text-2xl font-bold text-[#111827] dark:text-[#E8EDF3]">
                  {leaders.bestRated ? leaders.bestRated.rating.toFixed(1) : '—'}
                </div>
                <div className="text-xs text-[#4B5563] dark:text-[#9AA6B8] truncate font-mono-num">
                  {leaders.bestRated
                    ? `Bayes ${leaders.bestRated.bayesian_rating.toFixed(2)} · ${formatNumber(leaders.bestRated.reviews_count)} отз.`
                    : 'Ожидает поиска'}
                </div>
              </div>

              <div className="rounded-xl border border-[#93C5FD] dark:border-[#1E3A8A] bg-gradient-to-br from-[#EFF6FF] to-[#F0FDFA] dark:from-[#0E2244] dark:to-[#0C2626] p-4 flex flex-col justify-between gap-2 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#005BFF] dark:text-[#60A5FA]">Лидер индекса</span>
                  <span className="w-8 h-8 rounded-lg bg-[#005BFF]/15 text-[#005BFF] dark:text-[#60A5FA] inline-flex items-center justify-center">
                    <Award className="w-4 h-4" />
                  </span>
                </div>
                <div className="font-mono-num text-2xl font-bold text-[#005BFF] dark:text-[#60A5FA]">
                  {leaders.topScore ? `${leaders.topScore.score.toFixed(1)} / 100` : '—'}
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate text-[#374151] dark:text-[#CBD5E1]">
                    {leaders.topScore ? leaders.topScore.title : 'Ожидает поиска'}
                  </span>
                  {leaders.topScore && (
                    <a
                      href={safeHref(leaders.topScore.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-[#005BFF] dark:text-[#60A5FA] hover:underline shrink-0"
                    >
                      Открыть
                    </a>
                  )}
                </div>
              </div>
            </section>

            <ComparisonTable
              offers={filteredAndSortedOffers}
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={handleSort}
              tableFilterMp={tableFilterMp}
              onTableFilterMpChange={setTableFilterMp}
              tableSearch={tableSearch}
              onTableSearchChange={setTableSearch}
              selectedHistoryKey={selectedHistoryKey}
              onOpenHistory={(offer) => void openSkuHistory(offer)}
              filteredOutCount={filteredOutCount}
              loading={loadingCompare}
              emptyAction={() => {
                const sample = 'беспроводные наушники с шумоподавлением';
                setQuery(sample);
                void runSearch(sample);
              }}
            />

            {(selectedHistoryKey || historyLoading) && (
              <PriceHistoryChart
                history={historyData}
                loading={historyLoading}
                error={historyError}
                onClose={() => {
                  setSelectedHistoryKey(null);
                  setHistoryData(null);
                  setHistoryError(null);
                }}
              />
            )}

            <ReviewIntelligence
              reviewInsights={reviewInsights}
              groundedSources={groundedSources}
              productContext={activeQueryLabel || query}
            />
          </>
        )}

        {activeTab === 'history' && (
          <RunsHistoryView
            runs={runs}
            currentRunId={currentRunId}
            loading={runsLoading}
            onRefresh={() => void fetchRuns()}
            onOpenRun={(id) => void openRunById(id, true)}
          />
        )}

      </main>

      <footer className="border-t border-[#E3E7EE] dark:border-[#222C3A] bg-white dark:bg-[#0E141C] mt-8">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#5B6472] dark:text-[#8A96A8]">
          <span>Verdikt · Где лучше и дешевле — товары, услуги, недвижимость, работа, отзывы</span>
          <span className="font-mono-num">Проверка отзывов · Сравнение предложений</span>
          <a href="/admin" aria-label="Вход администратора" title="Вход администратора" className="inline-flex items-center justify-center w-7 h-7 rounded-md text-[#94A3B8] hover:text-[#475569] dark:hover:text-[#CBD5E1] opacity-40 hover:opacity-100 transition-opacity"><LockKeyhole className="w-3.5 h-3.5" /><span className="sr-only">Администрирование</span></a>
        </div>
      </footer>
    </div>
  );
}

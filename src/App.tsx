import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Loader2,
  LockKeyhole,
  Moon,
  Search,
  ShieldAlert,
  ShieldCheck,
  Store,
  Sun,
  X,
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
import { ComparisonTable, type SortKey, type ViewMode } from './components/ComparisonTable';
import { MarketplaceLogo } from './components/MarketplaceLogo';
import { PriceHistoryChart } from './components/PriceHistoryChart';
import { ReviewIntelligence } from './components/ReviewIntelligence';
import { RunsHistoryView } from './components/RunsHistoryView';
import { SourcesDiagnosticsPanel } from './components/SourcesDiagnosticsPanel';
import { formatNumber, formatRub, marketplaceLabel, safeHref } from './lib/format';

type ActiveTab = 'compare' | 'history';

const CATEGORY_EXAMPLES: Record<string, string[]> = {
  products: [
    'iPhone 16 128GB',
    'беспроводные наушники с шумоподавлением',
    'кофеварка рожковая',
    '211695539',
  ],
  services: ['ремонт стиральной машины на дому', 'генеральная уборка квартиры'],
  real_estate: ['аренда 1-к квартиры рядом с метро', 'новостройка 2 комнаты'],
  jobs: ['frontend разработчик React удалённо', 'дизайнер карточек для маркетплейсов'],
  furniture: ['угловой диван трансформер', 'эргономичное компьютерное кресло'],
  restaurants: ['итальянский ресторан с пастой', 'уютная кофейня с завтраками'],
};

const CATEGORY_PLACEHOLDERS: Record<string, string> = {
  products: 'Название товара, модель или артикул Wildberries...',
  services: 'Какую услугу или мастера вы ищете...',
  real_estate: 'Город, район, количество комнат или тип жилья...',
  jobs: 'Должность, стек или формат работы...',
  furniture: 'Тип мебели, размер или материал...',
  restaurants: 'Кухня, название места или район...',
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
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const historySectionRef = useRef<HTMLDivElement | null>(null);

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

  // Table filter, sort & view state
  const [sortKey, setSortKey] = useState<SortKey>('score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [tableFilterMp, setTableFilterMp] = useState<'all' | MarketplaceId>('all');
  const [tableSearch, setTableSearch] = useState<string>('');
  const [onlyWithPrice, setOnlyWithPrice] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<ViewMode>('table');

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

  // Quick focus search input on "/" key when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (activeTab !== 'compare') return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab]);

  const refreshRegistry = useCallback(async () => {
    try {
      const [cRes, sRes] = await Promise.all([fetch('/api/categories'), fetch('/api/sources')]);
      if (cRes.ok) {
        const cData = (await cRes.json()) as { categories?: CategoryRecord[] };
        const enabledCategories = cData.categories ?? [];
        setCategories(enabledCategories);
        setActiveCategoryId((current) =>
          enabledCategories.some((category) => category.id === current)
            ? current
            : enabledCategories[0]?.id ?? '',
        );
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

  const openSkuHistory = useCallback(async (offer: ProductOffer, shouldScroll = false) => {
    const key = `${offer.marketplace}:${offer.sku}`;
    setSelectedHistoryKey(key);
    setHistoryLoading(true);
    setHistoryError(null);
    if (shouldScroll) {
      window.setTimeout(() => {
        historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    }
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
      setTableFilterMp('all');
      setTableSearch('');
      setOnlyWithPrice(false);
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
        setActiveCategoryId((current) =>
          categories.some((category) => category.id === data.category_id)
            ? data.category_id
            : current || categories[0]?.id || '',
        );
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
        setApiError('Введите название товара, услуги или артикул Wildberries');
        searchInputRef.current?.focus();
        return;
      }

      setLoadingCompare(true);
      setApiError(null);
      setTableFilterMp('all');
      setTableSearch('');
      setOnlyWithPrice(false);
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
          void openSkuHistory(data.offers[0], false);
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
          void openSkuHistory(loadedOffers[0], false);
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

  const handleQuickSort = (key: SortKey) => {
    setSortKey(key);
    setSortDir(key === 'price' || key === 'delivery_hours' ? 'asc' : 'desc');
  };

  const handleResetFilters = () => {
    setTableFilterMp('all');
    setTableSearch('');
    setOnlyWithPrice(false);
  };

  const filteredAndSortedOffers = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const filtered = offers.filter((offer) => {
      if (tableFilterMp !== 'all' && offer.marketplace !== tableFilterMp) return false;
      if (onlyWithPrice && !(offer.price > 0)) return false;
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
  }, [offers, onlyWithPrice, sortDir, sortKey, tableFilterMp, tableSearch]);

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

  const hasResultsContext =
    loadingCompare || offers.length > 0 || Boolean(verdict) || reviewInsights.length > 0 || adapterStatuses.length > 0;

  const examples = CATEGORY_EXAMPLES[activeCategoryId] ?? [];
  const inputPlaceholder =
    CATEGORY_PLACEHOLDERS[activeCategoryId] ?? 'Введите запрос для сравнения по площадкам...';

  const handleGoHome = () => {
    setActiveTab('compare');
    setOffers([]);
    setVerdict(null);
    setReviewInsights([]);
    setGroundedSources([]);
    setAdapterStatuses([]);
    setActiveQueryLabel('');
    setCurrentRunId(null);
    setSelectedHistoryKey(null);
    setHistoryData(null);
    setApiError(null);
    handleResetFilters();
    window.setTimeout(() => searchInputRef.current?.focus(), 40);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F7F9] dark:bg-[#0B0F14] text-[#111827] dark:text-[#E8EDF3]">
      {/* Strict 3-zone header: Wordmark — Nav — Theme toggle */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0E141C]/95 backdrop-blur border-b border-[#E5E7EB] dark:border-[#222C3A]">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={handleGoHome}
            className="inline-flex items-center gap-2.5 text-[17px] font-extrabold tracking-tight text-[#111827] dark:text-[#E8EDF3] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <rect width="28" height="28" rx="7" fill="#005BFF" />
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

          <nav aria-label="Основная навигация" className="flex items-center gap-6 sm:gap-8 text-sm font-semibold h-full">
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
                className={`h-full inline-flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tab
                    ? 'border-[#005BFF] dark:border-[#3B82F6] text-[#111827] dark:text-[#E8EDF3]'
                    : 'border-transparent text-[#64748B] dark:text-[#8A96A8] hover:text-[#111827] dark:hover:text-[#E8EDF3]'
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#374151] dark:text-[#CBD5E1] border border-[#E5E7EB] dark:border-[#2B3748] rounded-lg hover:bg-[#F3F4F6] dark:hover:bg-[#1A2330] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {darkMode ? (
                <Sun className="w-3.5 h-3.5 text-[#FBBF24]" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-[#475569]" />
              )}
              <span className="hidden sm:inline">{darkMode ? 'Светлая' : 'Тёмная'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {activeTab === 'compare' && (
          <div className={hasResultsContext ? 'space-y-6' : 'py-6 sm:py-14 space-y-12'}>
            {/* Search Hero — Spacious when empty, compact when results are active */}
            <section
              aria-label="Поиск по площадкам"
              className={
                hasResultsContext
                  ? 'bg-white dark:bg-[#121821] border border-[#E5E7EB] dark:border-[#222C3A] rounded-2xl p-4 sm:p-5 space-y-3.5'
                  : 'max-w-3xl mx-auto text-center space-y-6'
              }
            >
              {!hasResultsContext && (
                <div className="space-y-3">
                  <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#111827] dark:text-[#E8EDF3] leading-[1.08]">
                    Где лучше и дешевле — за один поиск
                  </h1>
                  <p className="text-sm sm:text-base text-[#5B6472] dark:text-[#94A3B8] max-w-xl mx-auto leading-relaxed">
                    Сравниваем реальные цены, сроки доставки, рейтинги и независимые отзывы по всем подключённым площадкам.
                  </p>
                </div>
              )}

              {/* Category selector */}
              {categories.length > 0 ? (
                <div
                  className={`flex items-center gap-1 overflow-x-auto pb-0.5 ${
                    hasResultsContext ? 'justify-start' : 'justify-center'
                  }`}
                >
                  {categories.map((cat) => {
                    const active = cat.id === activeCategoryId;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setActiveCategoryId(cat.id)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-[#111827] text-white dark:bg-[#E8EDF3] dark:text-[#0B0F14]'
                            : 'text-[#5B6472] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#E8EDF3] hover:bg-[#ECEFF3] dark:hover:bg-[#1A2330]'
                        }`}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Категории пока скрыты. Администратор может включить их в реестре.
                </p>
              )}

              {/* Unified modern search bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSearch();
                }}
                className="relative flex items-center bg-white dark:bg-[#0E141C] border border-[#D1D5DB] dark:border-[#2B3748] rounded-xl focus-within:border-[#005BFF] dark:focus-within:border-[#3B82F6] focus-within:ring-4 focus-within:ring-[#005BFF]/10 transition-all shadow-xs"
              >
                <Search className="w-5 h-5 text-[#94A3B8] ml-4 shrink-0 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={inputPlaceholder}
                  aria-label="Поисковый запрос"
                  className={`flex-1 min-w-0 bg-transparent px-3 text-sm sm:text-[15px] text-[#111827] dark:text-[#E8EDF3] placeholder:text-[#94A3B8] focus:outline-none ${
                    hasResultsContext ? 'h-12' : 'h-14'
                  }`}
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Очистить запрос"
                    className="p-2 mr-1 text-[#94A3B8] hover:text-[#374151] dark:hover:text-[#E8EDF3] rounded-lg transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="submit"
                  disabled={loadingCompare || categories.length === 0}
                  className={`mr-1.5 px-5 sm:px-6 text-sm font-bold text-white bg-[#005BFF] hover:bg-[#004CE0] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-2 cursor-pointer ${
                    hasResultsContext ? 'h-9' : 'h-11'
                  }`}
                >
                  {loadingCompare ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span className="hidden sm:inline">Поиск...</span>
                    </>
                  ) : (
                    <span>Найти</span>
                  )}
                </button>
              </form>

              {/* Examples row + subtle active source count */}
              <div
                className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#64748B] dark:text-[#8A96A8] ${
                  hasResultsContext ? 'justify-between' : 'justify-center'
                }`}
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {examples.length > 0 && <span>Например:</span>}
                  {examples.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => {
                        setQuery(ex);
                        void runSearch(ex);
                      }}
                      className="font-medium text-[#374151] dark:text-[#CBD5E1] hover:text-[#005BFF] dark:hover:text-[#60A5FA] underline decoration-[#D1D5DB] dark:decoration-[#334155] hover:decoration-[#005BFF] underline-offset-4 transition-colors cursor-pointer"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
                {hasResultsContext && activeCategorySources.length > 0 && (
                  <span className="font-mono-num text-[11px]">
                    Источников в категории: {activeCategorySources.length}
                  </span>
                )}
              </div>

              {/* Connected marketplaces strip on empty landing */}
              {!hasResultsContext && activeCategorySources.length > 0 && (
                <div className="pt-4 border-t border-[#E5E7EB] dark:border-[#222C3A] space-y-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-[#64748B] dark:text-[#8A96A8]">
                    Ищем одновременно на {activeCategorySources.length} площадках
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3">
                    {activeCategorySources.slice(0, 8).map((src) => {
                      const d = `${src.domain} ${src.name}`.toLowerCase();
                      const mpKey =
                        d.includes('wildberries') ? 'wildberries'
                          : d.includes('ozon') ? 'ozon'
                            : d.includes('market.yandex') || d.includes('яндекс маркет') ? 'yandex_market'
                              : d.includes('dns-shop') || d.includes('dns') ? 'dns'
                                : d.includes('mvideo') || d.includes('м.видео') ? 'mvideo'
                                  : d.includes('citilink') || d.includes('ситилинк') ? 'citilink'
                                    : src.domain || src.name;
                      return (
                        <MarketplaceLogo
                          key={src.id}
                          marketplace={mpKey}
                          platformName={src.name}
                          brandColor={src.brand_color}
                        />
                      );
                    })}
                    {activeCategorySources.length > 8 && (
                      <span className="text-xs font-medium text-[#64748B] dark:text-[#8A96A8]">
                        и ещё {activeCategorySources.length - 8}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Empty-state clean unboxed value highlights */}
            {!hasResultsContext && (
              <section
                aria-label="Как работает Verdikt"
                className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-8 pt-4"
              >
                <div className="space-y-2">
                  <Store className="w-5 h-5 text-[#005BFF] dark:text-[#60A5FA]" />
                  <h2 className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                    Поиск по всем площадкам
                  </h2>
                  <p className="text-xs leading-relaxed text-[#5B6472] dark:text-[#94A3B8]">
                    Wildberries, Ozon, Яндекс Маркет, DNS, М.Видео, Ситилинк и другие магазины в одном окне сравнения.
                  </p>
                </div>
                <div className="space-y-2">
                  <BarChart3 className="w-5 h-5 text-[#005BFF] dark:text-[#60A5FA]" />
                  <h2 className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                    Честный индекс и история цен
                  </h2>
                  <p className="text-xs leading-relaxed text-[#5B6472] dark:text-[#94A3B8]">
                    Сортируем предложения по цене, сроку доставки и рейтингу без рекламы, сохраняя динамику цен по запускам.
                  </p>
                </div>
                <div className="space-y-2">
                  <ShieldCheck className="w-5 h-5 text-[#005BFF] dark:text-[#60A5FA]" />
                  <h2 className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                    Проверка на накрутку отзывов
                  </h2>
                  <p className="text-xs leading-relaxed text-[#5B6472] dark:text-[#94A3B8]">
                    Подтягиваем независимые площадки отзывов и оцениваем вероятность заказных комментариев.
                  </p>
                </div>
              </section>
            )}

            {apiError && (
              <div
                role="alert"
                className="px-4 py-3 text-xs font-medium text-[#B91C1C] dark:text-[#F87171] bg-[#FEF2F2] dark:bg-[#2A1416] border border-[#FECACA] dark:border-[#7F1D1D] rounded-xl"
              >
                {apiError}
              </div>
            )}

            {/* Results workspace */}
            {hasResultsContext && (
              <>
                {/* When no offers returned yet (e.g. error or blocked), show diagnostics prominently */}
                {offers.length === 0 && !loadingCompare && adapterStatuses.length > 0 && (
                  <SourcesDiagnosticsPanel
                    statuses={adapterStatuses}
                    offersCount={offers.length}
                    distinctMarketplacesCount={distinctMarketplacesCount}
                  />
                )}

                {/* Query context + Unified Summary Metrics Strip */}
                {(offers.length > 0 || loadingCompare) && (
                  <section aria-label="Сводка по результатам" className="space-y-3">
                    {activeQueryLabel && (
                      <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 min-w-0">
                          <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#111827] dark:text-[#E8EDF3] truncate max-w-full">
                            {activeQueryLabel}
                          </h1>
                          <span className="text-xs text-[#64748B] dark:text-[#8A96A8] font-mono-num whitespace-nowrap">
                            {offers.length} предл. · {distinctMarketplacesCount} площ.
                            {currentRunId ? ` · #${currentRunId}` : ''}
                          </span>
                        </div>
                        {filteredOutCount > 0 && (
                          <span className="text-xs text-[#64748B] dark:text-[#8A96A8] font-mono-num">
                            Отсеяно по релевантности: {filteredOutCount}
                          </span>
                        )}
                      </div>
                    )}

                    {offers.length > 0 && (
                      <div className="bg-white dark:bg-[#121821] border border-[#E5E7EB] dark:border-[#222C3A] rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E5E7EB] dark:divide-[#222C3A] overflow-hidden">
                        <div className="p-4 sm:p-5 border-r lg:border-r-0 border-[#E5E7EB] dark:border-[#222C3A]">
                          <div className="text-[11px] font-medium text-[#64748B] dark:text-[#8A96A8]">
                            Минимальная цена
                          </div>
                          <div className="mt-1 font-mono-num text-xl sm:text-2xl font-bold text-[#111827] dark:text-[#E8EDF3]">
                            {leaders.cheapest ? formatRub(leaders.cheapest.price) : '—'}
                          </div>
                          <div className="mt-0.5 text-xs text-[#5B6472] dark:text-[#94A3B8] truncate">
                            {leaders.cheapest
                              ? marketplaceLabel(leaders.cheapest.marketplace, leaders.cheapest.platform_name)
                              : 'Нет цен'}
                          </div>
                        </div>

                        <div className="p-4 sm:p-5">
                          <div className="text-[11px] font-medium text-[#64748B] dark:text-[#8A96A8]">
                            Быстрее всего
                          </div>
                          <div className="mt-1 font-mono-num text-xl sm:text-2xl font-bold text-[#111827] dark:text-[#E8EDF3]">
                            {leaders.fastest
                              ? leaders.fastest.delivery_text === 'Уточняется в WB'
                                ? 'Уточняется'
                                : `${leaders.fastest.delivery_hours} ч`
                              : '—'}
                          </div>
                          <div className="mt-0.5 text-xs text-[#5B6472] dark:text-[#94A3B8] truncate">
                            {leaders.fastest
                              ? marketplaceLabel(leaders.fastest.marketplace, leaders.fastest.platform_name)
                              : 'Нет данных'}
                          </div>
                        </div>

                        <div className="p-4 sm:p-5 border-r lg:border-r-0 border-[#E5E7EB] dark:border-[#222C3A]">
                          <div className="text-[11px] font-medium text-[#64748B] dark:text-[#8A96A8]">
                            Лучший рейтинг
                          </div>
                          <div className="mt-1 font-mono-num text-xl sm:text-2xl font-bold text-[#111827] dark:text-[#E8EDF3]">
                            {leaders.bestRated ? leaders.bestRated.rating.toFixed(1) : '—'}
                          </div>
                          <div className="mt-0.5 text-xs text-[#5B6472] dark:text-[#94A3B8] truncate font-mono-num">
                            {leaders.bestRated
                              ? `${formatNumber(leaders.bestRated.reviews_count)} отзывов`
                              : 'Нет оценок'}
                          </div>
                        </div>

                        <div className="p-4 sm:p-5">
                          <div className="text-[11px] font-medium text-[#64748B] dark:text-[#8A96A8]">
                            Лидер индекса
                          </div>
                          <div className="mt-1 font-mono-num text-xl sm:text-2xl font-bold text-[#005BFF] dark:text-[#60A5FA]">
                            {leaders.topScore ? `${leaders.topScore.score.toFixed(1)}` : '—'}
                            {leaders.topScore && (
                              <span className="text-xs font-medium text-[#64748B] dark:text-[#8A96A8]">
                                {' '}
                                / 100
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2 text-xs">
                            <span className="truncate text-[#5B6472] dark:text-[#94A3B8]">
                              {leaders.topScore
                                ? marketplaceLabel(leaders.topScore.marketplace, leaders.topScore.platform_name)
                                : '—'}
                            </span>
                            {leaders.topScore && (
                              <a
                                href={safeHref(leaders.topScore.url)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 font-semibold text-[#005BFF] dark:text-[#60A5FA] hover:underline shrink-0"
                              >
                                <span>Открыть</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {/* Main Offers Comparison (Table & Card Grid) */}
                <ComparisonTable
                  allOffers={offers}
                  offers={filteredAndSortedOffers}
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={handleSort}
                  onQuickSort={handleQuickSort}
                  tableFilterMp={tableFilterMp}
                  onTableFilterMpChange={setTableFilterMp}
                  tableSearch={tableSearch}
                  onTableSearchChange={setTableSearch}
                  onlyWithPrice={onlyWithPrice}
                  onOnlyWithPriceChange={setOnlyWithPrice}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                  onResetFilters={handleResetFilters}
                  selectedHistoryKey={selectedHistoryKey}
                  onOpenHistory={(offer) => void openSkuHistory(offer, true)}
                  filteredOutCount={filteredOutCount}
                  loading={loadingCompare}
                  emptyAction={() => {
                    const sample = 'беспроводные наушники с шумоподавлением';
                    setQuery(sample);
                    void runSearch(sample);
                  }}
                />

                {/* Quiet collapsible diagnostics bar below offers */}
                {offers.length > 0 && adapterStatuses.length > 0 && (
                  <SourcesDiagnosticsPanel
                    statuses={adapterStatuses}
                    offersCount={offers.length}
                    distinctMarketplacesCount={distinctMarketplacesCount}
                  />
                )}

                {/* Calm Final Verdict Card */}
                {verdict && (
                  <section
                    aria-label="Итоговый вердикт"
                    className="bg-white dark:bg-[#121821] border border-[#E5E7EB] dark:border-[#222C3A] rounded-2xl p-5 sm:p-6 space-y-4"
                  >
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#005BFF] dark:text-[#60A5FA]">
                        Итоговый вердикт
                      </div>
                      <h2 className="text-base sm:text-lg font-extrabold text-[#111827] dark:text-[#E8EDF3] leading-snug">
                        {verdict.headline}
                      </h2>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-4 border-t border-[#E5E7EB] dark:border-[#222C3A] text-xs">
                      {verdict.best_overall && (
                        <div className="space-y-1">
                          <div className="font-bold text-[#15803D] dark:text-[#4ADE80]">
                            Оптимальный выбор
                          </div>
                          <p className="text-[#374151] dark:text-[#CBD5E1] leading-relaxed">
                            {verdict.best_overall}
                          </p>
                        </div>
                      )}
                      {verdict.cheapest_note && (
                        <div className="space-y-1">
                          <div className="font-bold text-[#005BFF] dark:text-[#60A5FA]">
                            Где дешевле
                          </div>
                          <p className="text-[#374151] dark:text-[#CBD5E1] leading-relaxed">
                            {verdict.cheapest_note}
                          </p>
                        </div>
                      )}
                      {verdict.fake_reviews_alert && (
                        <div className="space-y-1">
                          <div className="inline-flex items-center gap-1 font-bold text-[#B45309] dark:text-[#FBBF24]">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>Проверка отзывов</span>
                          </div>
                          <p className="text-[#374151] dark:text-[#CBD5E1] leading-relaxed">
                            {verdict.fake_reviews_alert}
                          </p>
                        </div>
                      )}
                    </div>

                    {verdict.key_takeaways.length > 0 && (
                      <div className="flex flex-wrap gap-x-5 gap-y-2 pt-3 border-t border-[#E5E7EB] dark:border-[#222C3A] text-xs text-[#374151] dark:text-[#CBD5E1]">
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

                {/* Price History Chart */}
                {(selectedHistoryKey || historyLoading) && (
                  <div ref={historySectionRef}>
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
                  </div>
                )}

                {/* Review Intelligence & Fake Review Analyzer */}
                <ReviewIntelligence
                  reviewInsights={reviewInsights}
                  groundedSources={groundedSources}
                  productContext={activeQueryLabel || query}
                />
              </>
            )}
          </div>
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

      <footer className="border-t border-[#E5E7EB] dark:border-[#222C3A] bg-white dark:bg-[#0E141C] mt-10">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B] dark:text-[#8A96A8]">
          <span>Verdikt · Поиск и сравнение предложений по площадкам</span>
          <a
            href="/admin"
            aria-label="Вход администратора"
            title="Вход администратора"
            className="inline-flex items-center justify-center w-7 h-7 rounded-md text-[#94A3B8] hover:text-[#374151] dark:hover:text-[#CBD5E1] opacity-50 hover:opacity-100 transition-opacity"
          >
            <LockKeyhole className="w-3.5 h-3.5" />
            <span className="sr-only">Администрирование</span>
          </a>
        </div>
      </footer>
    </div>
  );
}

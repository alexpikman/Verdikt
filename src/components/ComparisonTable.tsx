import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  ImageOff,
  LayoutGrid,
  LineChart,
  List,
  MessageSquareText,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  X,
} from 'lucide-react';
import type { MarketplaceId, ProductOffer } from '../../shared/types';
import { formatNumber, formatRub, marketplaceLabel, safeHref } from '../lib/format';
import { MarketplaceLogo, marketplaceRowTint } from './MarketplaceLogo';

export type SortKey = 'score' | 'price' | 'delivery_hours' | 'rating' | 'similarity';
export type ViewMode = 'table' | 'grid';

interface ComparisonTableProps {
  allOffers: ProductOffer[];
  offers: ProductOffer[];
  sortKey: SortKey;
  sortDir: 'asc' | 'desc';
  onSort: (key: SortKey) => void;
  onQuickSort: (key: SortKey) => void;
  tableFilterMp: 'all' | MarketplaceId;
  onTableFilterMpChange: (value: 'all' | MarketplaceId) => void;
  tableSearch: string;
  onTableSearchChange: (value: string) => void;
  onlyWithPrice: boolean;
  onOnlyWithPriceChange: (value: boolean) => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onResetFilters: () => void;
  selectedHistoryKey: string | null;
  onOpenHistory: (offer: ProductOffer) => void;
  filteredOutCount: number;
  loading: boolean;
  emptyAction?: () => void;
}

interface HoverPreviewState {
  offer: ProductOffer;
  x: number;
  y: number;
}

const QUICK_SORTS: Array<{ key: SortKey; label: string }> = [
  { key: 'score', label: 'По индексу' },
  { key: 'price', label: 'Дешевле' },
  { key: 'rating', label: 'Выше рейтинг' },
  { key: 'delivery_hours', label: 'Быстрее' },
];

function ProductThumb({
  offer,
  onEnter,
  onMove,
  onLeave,
  className = 'w-12 h-[60px]',
}: {
  offer: ProductOffer;
  onEnter?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onMove?: (e: React.MouseEvent<HTMLDivElement>) => void;
  onLeave?: () => void;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!offer.image_url || failed) {
    return (
      <div
        className={`${className} rounded-lg border border-[#E5E7EB] dark:border-[#2B3748] bg-[#F3F4F6] dark:bg-[#1A2330] flex items-center justify-center text-[#94A3B8] shrink-0`}
      >
        <ImageOff className="w-4 h-4" />
      </div>
    );
  }

  return (
    <div
      onMouseEnter={onEnter}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
      className={`relative ${className} rounded-lg overflow-hidden border border-[#E5E7EB] dark:border-[#2B3748] bg-white shrink-0 ${
        onEnter ? 'cursor-zoom-in transition-transform duration-150 hover:scale-105' : ''
      }`}
    >
      <img
        src={offer.image_url}
        alt={offer.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
}

function CardImage({ offer }: { offer: ProductOffer }) {
  const [failed, setFailed] = useState(false);
  const src = offer.image_big_url || offer.image_url;

  if (!src || failed) {
    return (
      <div className="aspect-[4/3] w-full bg-[#F3F4F6] dark:bg-[#0E141C] flex items-center justify-center text-[#94A3B8]">
        <ImageOff className="w-7 h-7" />
      </div>
    );
  }

  return (
    <div className="aspect-[4/3] w-full bg-white dark:bg-[#0E141C] p-3 flex items-center justify-center overflow-hidden">
      <img
        src={src}
        alt={offer.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-105"
      />
    </div>
  );
}

function TrustMeta({ offer }: { offer: ProductOffer }) {
  const TrustIcon =
    offer.trust_verdict === 'high'
      ? ShieldCheck
      : offer.trust_verdict === 'low'
        ? ShieldAlert
        : ShieldQuestion;
  const trustColor =
    offer.trust_verdict === 'high'
      ? 'text-[#15803D] dark:text-[#4ADE80]'
      : offer.trust_verdict === 'low'
        ? 'text-[#B91C1C] dark:text-[#F87171]'
        : 'text-[#B45309] dark:text-[#FBBF24]';

  if (offer.trust_score !== undefined) {
    return (
      <span
        title={offer.trust_reason}
        className={`inline-flex items-center gap-1 font-mono-num text-[11px] font-semibold ${trustColor}`}
      >
        <TrustIcon className="w-3.5 h-3.5 shrink-0" />
        <span>Доверие {offer.trust_score}%</span>
      </span>
    );
  }

  return (
    <span className="font-mono-num text-[11px] text-[#64748B] dark:text-[#8A96A8]">
      Bayes {offer.bayesian_rating.toFixed(2)}
    </span>
  );
}

function OfferCard({
  offer,
  rank,
  isSelected,
  onOpenHistory,
}: {
  offer: ProductOffer;
  rank: number;
  isSelected: boolean;
  onOpenHistory: (offer: ProductOffer) => void;
}) {
  const discountPct =
    offer.old_price && offer.old_price > offer.price
      ? Math.round(((offer.old_price - offer.price) / offer.old_price) * 100)
      : null;

  return (
    <article
      className={`group flex flex-col rounded-xl border transition-all duration-150 overflow-hidden hover:-translate-y-0.5 hover:shadow-md ${
        isSelected
          ? 'border-[#005BFF] dark:border-[#3B82F6] ring-1 ring-[#005BFF]/20'
          : 'border-[#E5E7EB] dark:border-[#222C3A]'
      } ${marketplaceRowTint(offer.marketplace, isSelected, offer.brand_color)}`}
    >
      <div className="relative border-b border-[#E5E7EB]/70 dark:border-[#222C3A]">
        <CardImage offer={offer} />
        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
          <span className="font-mono-num text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-white/90 dark:bg-[#0E141C]/90 text-[#475569] dark:text-[#CBD5E1] border border-[#E5E7EB] dark:border-[#2B3748]">
            #{rank}
          </span>
        </div>
        <div className="absolute top-2.5 right-2.5">
          <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 rounded-md bg-white/95 dark:bg-[#0E141C]/95 text-[#005BFF] dark:text-[#60A5FA] border border-[#E5E7EB] dark:border-[#2B3748]">
            {offer.score.toFixed(1)}
          </span>
        </div>
      </div>

      <div className="flex-1 flex flex-col p-4 gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <MarketplaceLogo
            marketplace={offer.marketplace}
            platformName={offer.platform_name}
            brandColor={offer.brand_color}
          />
          <span className="font-mono-num text-[11px] text-[#64748B] dark:text-[#8A96A8] truncate">
            {offer.delivery_text === 'Уточняется в WB' ? 'Срок уточн.' : `${offer.delivery_hours} ч`}
          </span>
        </div>

        <h3 className="text-sm font-semibold text-[#111827] dark:text-[#E8EDF3] leading-snug line-clamp-2 min-h-[2.5rem]">
          {offer.title}
        </h3>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5B6472] dark:text-[#8A96A8]">
          {offer.rating > 0 ? (
            <span className="font-mono-num font-semibold text-[#111827] dark:text-[#E8EDF3]">
              {offer.rating.toFixed(1)}
              {offer.reviews_count > 0 && (
                <span className="font-normal text-[#64748B] dark:text-[#8A96A8]">
                  {' '}
                  ({formatNumber(offer.reviews_count)})
                </span>
              )}
            </span>
          ) : (
            <span>Без оценки</span>
          )}
          <span aria-hidden="true">·</span>
          <TrustMeta offer={offer} />
        </div>

        {(offer.pros?.length || offer.cons?.length) ? (
          <div className="text-[11px] leading-snug space-y-0.5">
            {offer.pros && offer.pros.length > 0 && (
              <div className="text-[#15803D] dark:text-[#4ADE80] truncate">
                + {offer.pros.slice(0, 2).join(', ')}
              </div>
            )}
            {offer.cons && offer.cons.length > 0 && (
              <div className="text-[#B91C1C] dark:text-[#FCA5A5] truncate">
                − {offer.cons[0]}
              </div>
            )}
          </div>
        ) : null}

        <div className="mt-auto pt-3 border-t border-[#E5E7EB]/80 dark:border-[#222C3A] flex items-end justify-between gap-2">
          <div className="min-w-0">
            <div className="font-mono-num text-base font-extrabold text-[#111827] dark:text-[#E8EDF3]">
              {offer.price > 0 ? formatRub(offer.price) : offer.price_display || 'Уточняется'}
            </div>
            {offer.old_price && offer.old_price > offer.price && (
              <div className="font-mono-num text-[11px] text-[#64748B] dark:text-[#8A96A8]">
                <span className="line-through">{formatRub(offer.old_price)}</span>
                {discountPct ? (
                  <span className="ml-1 font-semibold text-[#DC2626] dark:text-[#F87171]">
                    -{discountPct}%
                  </span>
                ) : null}
              </div>
            )}
          </div>

          <div className="inline-flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onOpenHistory(offer)}
              title="История цены"
              aria-label="История цены"
              className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors bg-white/90 dark:bg-[#121821]/90 cursor-pointer ${
                isSelected
                  ? 'border-[#005BFF] dark:border-[#3B82F6] text-[#005BFF] dark:text-[#60A5FA]'
                  : 'border-[#D1D5DB] dark:border-[#2B3748] text-[#475569] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#E8EDF3]'
              }`}
            >
              <LineChart className="w-3.5 h-3.5" />
            </button>
            {offer.reviews_url && (
              <a
                href={safeHref(offer.reviews_url)}
                target="_blank"
                rel="noopener noreferrer"
                title="Реальные отзывы"
                aria-label="Реальные отзывы"
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#D1D5DB] dark:border-[#2B3748] bg-white/90 dark:bg-[#121821]/90 text-[#15803D] dark:text-[#4ADE80] hover:bg-white dark:hover:bg-[#1A2330] transition-colors"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
              </a>
            )}
            <a
              href={safeHref(offer.url)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-semibold text-white bg-[#005BFF] hover:bg-[#004CE0] transition-colors whitespace-nowrap"
            >
              <span>К товару</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </article>
  );
}

export function ComparisonTable({
  allOffers,
  offers,
  sortKey,
  sortDir,
  onSort,
  onQuickSort,
  tableFilterMp,
  onTableFilterMpChange,
  tableSearch,
  onTableSearchChange,
  onlyWithPrice,
  onOnlyWithPriceChange,
  viewMode,
  onViewModeChange,
  onResetFilters,
  selectedHistoryKey,
  onOpenHistory,
  filteredOutCount,
  loading,
  emptyAction,
}: ComparisonTableProps) {
  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const platformCounts = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    for (const o of allOffers) {
      const existing = map.get(o.marketplace);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(o.marketplace, {
          label: marketplaceLabel(o.marketplace, o.platform_name),
          count: 1,
        });
      }
    }
    return Array.from(map.entries());
  }, [allOffers]);

  const unpricedCount = useMemo(
    () => allOffers.filter((o) => !(o.price > 0)).length,
    [allOffers],
  );

  const hasActiveFilters =
    tableFilterMp !== 'all' || tableSearch.trim().length > 0 || onlyWithPrice;

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 inline-block ml-1" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 inline-block ml-1" />
    );
  };

  const previewPos = (() => {
    if (!hoverPreview) return null;
    const cardW = 280;
    const cardH = 400;
    const margin = 18;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

    let left = hoverPreview.x + 22;
    if (left + cardW + margin > vw) left = Math.max(margin, hoverPreview.x - cardW - 22);
    let top = hoverPreview.y - cardH / 2;
    if (top < margin) top = margin;
    if (top + cardH + margin > vh) top = Math.max(margin, vh - cardH - margin);
    return { left, top };
  })();

  return (
    <>
      <section
        aria-label="Сравнение предложений"
        className="bg-white dark:bg-[#121821] border border-[#E5E7EB] dark:border-[#222C3A] rounded-2xl overflow-hidden"
      >
        {/* Top Toolbar: Quick Sort + View Switcher + Inline Search */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E5E7EB] dark:border-[#222C3A] space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            {/* Quick sort segmented control */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F3F4F6] dark:bg-[#0E141C] rounded-lg">
                {QUICK_SORTS.map((item) => {
                  const active = sortKey === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => onQuickSort(item.key)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#E8EDF3] shadow-xs'
                          : 'text-[#5B6472] dark:text-[#8A96A8] hover:text-[#111827] dark:hover:text-[#E8EDF3]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {unpricedCount > 0 && (
                <label className="inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium text-[#374151] dark:text-[#CBD5E1] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyWithPrice}
                    onChange={(e) => onOnlyWithPriceChange(e.target.checked)}
                    className="w-3.5 h-3.5 rounded accent-[#005BFF]"
                  />
                  <span>Только с ценой</span>
                </label>
              )}
            </div>

            {/* Inline filter + view toggle */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={tableSearch}
                  onChange={(e) => onTableSearchChange(e.target.value)}
                  placeholder="Фильтр в результатах..."
                  aria-label="Фильтр в результатах"
                  className="h-9 w-full sm:w-56 pl-8 pr-8 text-xs bg-[#F6F7F9] dark:bg-[#0E141C] border border-[#E5E7EB] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#005BFF] dark:focus:border-[#3B82F6]"
                />
                {tableSearch.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onTableSearchChange('')}
                    aria-label="Сбросить фильтр"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#374151] dark:hover:text-[#E8EDF3] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="hidden md:inline-flex items-center p-1 bg-[#F3F4F6] dark:bg-[#0E141C] rounded-lg shrink-0">
                <button
                  type="button"
                  onClick={() => onViewModeChange('table')}
                  aria-label="Вид таблицей"
                  title="Таблица"
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewMode === 'table'
                      ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#E8EDF3] shadow-xs'
                      : 'text-[#64748B] dark:text-[#8A96A8] hover:text-[#111827] dark:hover:text-[#E8EDF3]'
                  }`}
                >
                  <List className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onViewModeChange('grid')}
                  aria-label="Вид карточками"
                  title="Карточки"
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewMode === 'grid'
                      ? 'bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#E8EDF3] shadow-xs'
                      : 'text-[#64748B] dark:text-[#8A96A8] hover:text-[#111827] dark:hover:text-[#E8EDF3]'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Marketplace Filter Tabs */}
          {platformCounts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F0F2F5] dark:border-[#1E2734]">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => onTableFilterMpChange('all')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    tableFilterMp === 'all'
                      ? 'bg-[#111827] text-white dark:bg-[#E8EDF3] dark:text-[#0B0F14]'
                      : 'text-[#5B6472] dark:text-[#94A3B8] hover:bg-[#F3F4F6] dark:hover:bg-[#1A2330]'
                  }`}
                >
                  Все ({allOffers.length})
                </button>
                {platformCounts.map(([mpId, info]) => (
                  <button
                    key={mpId}
                    type="button"
                    onClick={() => onTableFilterMpChange(mpId)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      tableFilterMp === mpId
                        ? 'bg-[#005BFF] text-white'
                        : 'text-[#5B6472] dark:text-[#94A3B8] hover:bg-[#F3F4F6] dark:hover:bg-[#1A2330]'
                    }`}
                  >
                    {info.label} ({info.count})
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-xs text-[#64748B] dark:text-[#8A96A8] shrink-0">
                <span className="font-mono-num">
                  Показано: {offers.length}
                  {filteredOutCount > 0 ? ` · отсеяно: ${filteredOutCount}` : ''}
                </span>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={onResetFilters}
                    className="font-semibold text-[#005BFF] dark:text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    Сбросить
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Loading skeleton */}
        {loading && (
          <div className="p-5 space-y-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="flex items-center gap-4">
                <div className="w-12 h-[60px] rounded-lg bg-[#EEF2F6] dark:bg-[#1A2330] animate-pulse shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-[#EEF2F6] dark:bg-[#1A2330] rounded animate-pulse w-2/3" />
                  <div className="h-3 bg-[#EEF2F6] dark:bg-[#1A2330] rounded animate-pulse w-1/3" />
                </div>
                <div className="hidden sm:block h-5 w-24 bg-[#EEF2F6] dark:bg-[#1A2330] rounded animate-pulse" />
              </div>
            ))}
          </div>
        )}

        {/* Empty state */}
        {!loading && offers.length === 0 && (
          <div className="py-16 px-5 text-center">
            <div className="max-w-md mx-auto space-y-3">
              {hasActiveFilters && allOffers.length > 0 ? (
                <>
                  <div className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                    По выбранным фильтрам ничего не найдено
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-[#8A96A8]">
                    Попробуйте изменить фильтр площадки, убрать ограничение «Только с ценой» или очистить строку поиска.
                  </p>
                  <button
                    type="button"
                    onClick={onResetFilters}
                    className="mt-2 inline-flex items-center px-4 py-2 text-xs font-semibold text-white bg-[#005BFF] hover:bg-[#004CE0] rounded-lg transition-colors cursor-pointer"
                  >
                    Сбросить фильтры
                  </button>
                </>
              ) : (
                <>
                  <div className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                    Предложений по этому запросу пока нет
                  </div>
                  <p className="text-xs leading-relaxed text-[#64748B] dark:text-[#8A96A8]">
                    Попробуйте сформулировать запрос проще или проверить диагностику источников выше.
                  </p>
                  {emptyAction && (
                    <button
                      type="button"
                      onClick={emptyAction}
                      className="mt-2 inline-flex items-center px-4 py-2 text-xs font-semibold text-white bg-[#005BFF] hover:bg-[#004CE0] rounded-lg transition-colors cursor-pointer"
                    >
                      Поискать беспроводные наушники
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Card Grid View (always visible on mobile, selectable on desktop) */}
        {!loading && offers.length > 0 && (
          <div
            className={`p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 ${
              viewMode === 'table' ? 'md:hidden' : ''
            }`}
          >
            {offers.map((offer, idx) => {
              const rowKey = `${offer.marketplace}:${offer.sku}`;
              return (
                <OfferCard
                  key={rowKey}
                  offer={offer}
                  rank={idx + 1}
                  isSelected={selectedHistoryKey === rowKey}
                  onOpenHistory={onOpenHistory}
                />
              );
            })}
          </div>
        )}

        {/* Desktop Table View */}
        {!loading && offers.length > 0 && viewMode === 'table' && (
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[920px]">
              <thead>
                <tr className="border-b border-[#E5E7EB] dark:border-[#222C3A] bg-[#F8F9FB] dark:bg-[#0E141C] text-[12px] font-medium text-[#64748B] dark:text-[#8A96A8]">
                  <th className="py-3 px-5">Предложение, плюсы и минусы</th>
                  <th className="py-3 px-3 whitespace-nowrap">Площадка</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSort('price')}
                      className="hover:text-[#111827] dark:hover:text-[#E8EDF3] cursor-pointer"
                    >
                      Цена{renderSortIcon('price')}
                    </button>
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSort('delivery_hours')}
                      className="hover:text-[#111827] dark:hover:text-[#E8EDF3] cursor-pointer"
                    >
                      Срок{renderSortIcon('delivery_hours')}
                    </button>
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSort('rating')}
                      className="hover:text-[#111827] dark:hover:text-[#E8EDF3] cursor-pointer"
                    >
                      Рейтинг / Доверие{renderSortIcon('rating')}
                    </button>
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onSort('score')}
                      className="hover:text-[#111827] dark:hover:text-[#E8EDF3] cursor-pointer"
                    >
                      Индекс{renderSortIcon('score')}
                    </button>
                  </th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">Действия</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-[#E5E7EB]/80 dark:divide-[#222C3A] text-sm">
                {offers.map((offer, idx) => {
                  const rowKey = `${offer.marketplace}:${offer.sku}`;
                  const isSelected = selectedHistoryKey === rowKey;
                  const discountPct =
                    offer.old_price && offer.old_price > offer.price
                      ? Math.round(((offer.old_price - offer.price) / offer.old_price) * 100)
                      : null;

                  return (
                    <tr
                      key={rowKey}
                      className={`transition-colors duration-150 ${marketplaceRowTint(
                        offer.marketplace,
                        isSelected,
                        offer.brand_color,
                      )}`}
                    >
                      <td className="py-3.5 px-5 max-w-[430px]">
                        <div className="flex items-start gap-3">
                          <span className="font-mono-num text-[11px] text-[#94A3B8] pt-1 w-5 shrink-0 text-right">
                            {idx + 1}.
                          </span>
                          <ProductThumb
                            offer={offer}
                            onEnter={(e) => {
                              setPreviewFailed(false);
                              setHoverPreview({ offer, x: e.clientX, y: e.clientY });
                            }}
                            onMove={(e) => setHoverPreview({ offer, x: e.clientX, y: e.clientY })}
                            onLeave={() => setHoverPreview(null)}
                          />
                          <div className="min-w-0 space-y-1">
                            <a
                              href={safeHref(offer.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold text-[#111827] dark:text-[#E8EDF3] hover:text-[#005BFF] dark:hover:text-[#60A5FA] leading-snug line-clamp-2 transition-colors"
                            >
                              {offer.title}
                            </a>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5B6472] dark:text-[#8A96A8]">
                              {offer.brand && <span className="font-medium">{offer.brand}</span>}
                              {offer.brand && <span aria-hidden="true">·</span>}
                              <span className="truncate max-w-[160px]">{offer.seller}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-num">SKU {offer.sku}</span>
                            </div>
                            {(offer.pros?.length || offer.cons?.length) ? (
                              <div className="text-[11px] leading-snug space-x-2">
                                {offer.pros && offer.pros.length > 0 && (
                                  <span className="text-[#15803D] dark:text-[#4ADE80]">
                                    + {offer.pros.slice(0, 2).join(', ')}
                                  </span>
                                )}
                                {offer.cons && offer.cons.length > 0 && (
                                  <span className="text-[#B91C1C] dark:text-[#FCA5A5]">
                                    − {offer.cons[0]}
                                  </span>
                                )}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <MarketplaceLogo
                          marketplace={offer.marketplace}
                          platformName={offer.platform_name}
                          brandColor={offer.brand_color}
                        />
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className="font-mono-num text-[15px] font-bold text-[#111827] dark:text-[#E8EDF3]">
                          {offer.price > 0 ? formatRub(offer.price) : offer.price_display || 'Уточняется'}
                        </div>
                        {offer.old_price && offer.old_price > offer.price && (
                          <div className="font-mono-num text-[11px] text-[#64748B] dark:text-[#8A96A8]">
                            <span className="line-through">{formatRub(offer.old_price)}</span>
                            {discountPct ? (
                              <span className="ml-1 font-semibold text-[#DC2626] dark:text-[#F87171]">
                                -{discountPct}%
                              </span>
                            ) : null}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className="font-mono-num text-xs font-medium text-[#111827] dark:text-[#E8EDF3]">
                          {offer.delivery_text === 'Уточняется в WB' ? '—' : `${offer.delivery_hours} ч`}
                        </div>
                        <div className="text-[11px] text-[#64748B] dark:text-[#8A96A8] max-w-[140px] truncate ml-auto">
                          {offer.delivery_text}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className="font-mono-num text-xs font-semibold text-[#111827] dark:text-[#E8EDF3]">
                          {offer.rating > 0 ? offer.rating.toFixed(1) : '—'}
                          {offer.reviews_count > 0 && (
                            <span className="text-[#64748B] dark:text-[#8A96A8] font-normal">
                              {' '}
                              ({formatNumber(offer.reviews_count)})
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex justify-end">
                          <TrustMeta offer={offer} />
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className="font-mono-num text-sm font-bold text-[#005BFF] dark:text-[#60A5FA]">
                          {offer.score.toFixed(1)}
                        </div>
                        <div className="font-mono-num text-[10px] text-[#64748B] dark:text-[#8A96A8]">
                          Ц {Math.round(offer.norm_price * 100)} · Р {Math.round(offer.norm_rating * 100)} · Д{' '}
                          {Math.round(offer.norm_delivery * 100)}
                        </div>
                      </td>

                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenHistory(offer)}
                            title="График истории цен"
                            className={`inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium rounded-lg border transition-colors bg-white/90 dark:bg-[#121821]/90 cursor-pointer ${
                              isSelected
                                ? 'border-[#005BFF] dark:border-[#3B82F6] text-[#005BFF] dark:text-[#60A5FA]'
                                : 'border-[#D1D5DB] dark:border-[#2B3748] text-[#111827] dark:text-[#E8EDF3] hover:bg-white dark:hover:bg-[#1A2330]'
                            }`}
                          >
                            <LineChart className="w-3.5 h-3.5" />
                            <span>История</span>
                          </button>

                          {offer.reviews_url && (
                            <a
                              href={safeHref(offer.reviews_url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Реальные отзывы"
                              aria-label="Реальные отзывы"
                              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#D1D5DB] dark:border-[#2B3748] bg-white/90 dark:bg-[#121821]/90 text-[#15803D] dark:text-[#4ADE80] hover:bg-white dark:hover:bg-[#1A2330] transition-colors"
                            >
                              <MessageSquareText className="w-3.5 h-3.5" />
                            </a>
                          )}

                          <a
                            href={safeHref(offer.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Перейти на ${marketplaceLabel(offer.marketplace, offer.platform_name)}`}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#005BFF] hover:bg-[#004CE0] text-white transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {hoverPreview && previewPos && hoverPreview.offer.image_big_url && !previewFailed && (
        <div
          role="tooltip"
          style={{ left: previewPos.left, top: previewPos.top }}
          className="fixed z-50 w-[280px] pointer-events-none bg-white dark:bg-[#121821] border border-[#D5DCE6] dark:border-[#2B3748] rounded-xl shadow-2xl overflow-hidden"
        >
          <div className="w-full h-[300px] bg-white dark:bg-[#0E141C] flex items-center justify-center p-2 overflow-hidden">
            <img
              src={hoverPreview.offer.image_big_url}
              alt={hoverPreview.offer.title}
              referrerPolicy="no-referrer"
              onError={() => setPreviewFailed(true)}
              className="w-full h-full object-contain"
            />
          </div>
          <div className="p-3 space-y-1.5 border-t border-[#E5E7EB] dark:border-[#222C3A]">
            <div className="flex items-center justify-between gap-2">
              <MarketplaceLogo
                marketplace={hoverPreview.offer.marketplace}
                platformName={hoverPreview.offer.platform_name}
                brandColor={hoverPreview.offer.brand_color}
              />
              <span className="font-mono-num text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                {hoverPreview.offer.price > 0 ? formatRub(hoverPreview.offer.price) : 'Уточняется'}
              </span>
            </div>
            <div className="text-xs font-medium text-[#111827] dark:text-[#E8EDF3] line-clamp-2 leading-snug">
              {hoverPreview.offer.title}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

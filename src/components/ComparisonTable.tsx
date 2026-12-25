import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  ImageOff,
  LineChart,
  MessageSquareText,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react';
import type { MarketplaceId, ProductOffer } from '../../shared/types';
import { formatNumber, formatRub, marketplaceLabel, safeHref } from '../lib/format';
import { MarketplaceLogo, marketplaceRowTint } from './MarketplaceLogo';

export type SortKey = 'score' | 'price' | 'delivery_hours' | 'rating' | 'similarity';

interface ComparisonTableProps {
  offers: ProductOffer[];
  sortKey: SortKey;
  sortDir: 'asc' | 'desc';
  onSort: (key: SortKey) => void;
  tableFilterMp: 'all' | MarketplaceId;
  onTableFilterMpChange: (value: 'all' | MarketplaceId) => void;
  tableSearch: string;
  onTableSearchChange: (value: string) => void;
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

function ProductThumb({
  offer,
  onEnter,
  onMove,
  onLeave,
}: {
  offer: ProductOffer;
  onEnter: (e: React.MouseEvent<HTMLDivElement>) => void;
  onMove: (e: React.MouseEvent<HTMLDivElement>) => void;
  onLeave: () => void;
}) {
  const [failed, setFailed] = useState(false);

  if (!offer.image_url || failed) {
    return (
      <div className="w-12 h-[60px] rounded-md border border-[#E3E7EE] dark:border-[#2B3748] bg-[#F1F4F8] dark:bg-[#1A2330] flex items-center justify-center text-[#94A3B8] shrink-0">
        <ImageOff className="w-4 h-4" />
      </div>
    );
  }

  return (
    <div
      onMouseEnter={onEnter}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
      className="relative w-12 h-[60px] rounded-md overflow-hidden border border-[#D5DCE6] dark:border-[#2B3748] bg-white shrink-0 cursor-zoom-in transition-transform duration-150 hover:scale-105 shadow-xs"
    >
      <img
        src={offer.image_url}
        alt={offer.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover"
      />
    </div>
  );
}

export function ComparisonTable({
  offers,
  sortKey,
  sortDir,
  onSort,
  tableFilterMp,
  onTableFilterMpChange,
  tableSearch,
  onTableSearchChange,
  selectedHistoryKey,
  onOpenHistory,
  filteredOutCount,
  loading,
  emptyAction,
}: ComparisonTableProps) {
  const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const uniquePlatforms = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of offers) {
      if (!map.has(o.marketplace)) {
        map.set(o.marketplace, marketplaceLabel(o.marketplace, o.platform_name));
      }
    }
    return Array.from(map.entries());
  }, [offers]);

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
      <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-2xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E3E7EE] dark:border-[#222C3A] flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F1F4F8] dark:bg-[#0E141C] rounded-lg">
              <button
                type="button"
                onClick={() => onTableFilterMpChange('all')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tableFilterMp === 'all'
                    ? 'bg-white dark:bg-[#1A2330] text-[#111827] dark:text-[#E8EDF3] shadow-sm'
                    : 'text-[#5B6472] dark:text-[#8A96A8]'
                }`}
              >
                Все площадки
              </button>
              {uniquePlatforms.map(([mpId, label]) => (
                <button
                  key={mpId}
                  type="button"
                  onClick={() => onTableFilterMpChange(mpId)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tableFilterMp === mpId
                      ? 'bg-[#005BFF] text-white shadow-sm'
                      : 'text-[#5B6472] dark:text-[#8A96A8] hover:text-[#111827] dark:hover:text-[#E8EDF3]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <span className="text-xs text-[#5B6472] dark:text-[#8A96A8] font-mono-num">
              {offers.length} предложений
              {filteredOutCount > 0 ? ` · отсеяно: ${filteredOutCount}` : ''}
            </span>
          </div>

          <input
            type="search"
            value={tableSearch}
            onChange={(e) => onTableSearchChange(e.target.value)}
            placeholder="Фильтр по названию, бренду, площадке..."
            className="h-9 w-full md:w-72 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#005BFF]/30"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[1000px]">
            <thead>
              <tr className="border-b border-[#E3E7EE] dark:border-[#222C3A] bg-[#F8FAFC] dark:bg-[#0E141C] text-[12px] font-medium text-[#5B6472] dark:text-[#8A96A8]">
                <th className="py-3 px-5">Предложение, плюсы и минусы</th>
                <th className="py-3 px-3 whitespace-nowrap">Площадка</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  <button type="button" onClick={() => onSort('price')} className="hover:text-[#111827] dark:hover:text-[#E8EDF3]">
                    Цена{renderSortIcon('price')}
                  </button>
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  <button type="button" onClick={() => onSort('delivery_hours')} className="hover:text-[#111827] dark:hover:text-[#E8EDF3]">
                    Срок{renderSortIcon('delivery_hours')}
                  </button>
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  <button type="button" onClick={() => onSort('rating')} className="hover:text-[#111827] dark:hover:text-[#E8EDF3]">
                    Рейтинг / Доверие{renderSortIcon('rating')}
                  </button>
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  <button type="button" onClick={() => onSort('score')} className="hover:text-[#111827] dark:hover:text-[#E8EDF3]">
                    Индекс{renderSortIcon('score')}
                  </button>
                </th>
                <th className="py-3 px-5 text-right whitespace-nowrap">Ссылки</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[#E3E7EE]/80 dark:divide-[#222C3A] text-sm">
              {loading &&
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx} className="h-[84px]">
                    <td colSpan={7} className="px-5">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-[60px] rounded-md bg-[#EEF2F6] dark:bg-[#1A2330] animate-pulse shrink-0" />
                        <div className="flex-1 space-y-2">
                          <div className="h-4 bg-[#EEF2F6] dark:bg-[#1A2330] rounded animate-pulse w-2/3" />
                          <div className="h-3 bg-[#EEF2F6] dark:bg-[#1A2330] rounded animate-pulse w-1/3" />
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}

              {!loading && offers.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-16 px-5 text-center">
                    <div className="max-w-lg mx-auto space-y-3">
                      <div className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                        Введите любой запрос — Verdikt найдёт реальные предложения и отзывы
                      </div>
                      <p className="text-xs leading-relaxed text-[#5B6472] dark:text-[#8A96A8]">
                        Например: «беспроводная клавиатура с бесшумным нажатием», «наушники с шумоподавлением», «ремонт стиральной машины» или конкретные артикулы Wildberries.
                      </p>
                      {emptyAction && (
                        <button
                          type="button"
                          onClick={emptyAction}
                          className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-gradient-to-r from-[#CB11AB] to-[#005BFF] hover:opacity-95 rounded-lg"
                        >
                          Найти реальные беспроводные наушники
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}

              {!loading &&
                offers.map((offer, idx) => {
                  const rowKey = `${offer.marketplace}:${offer.sku}`;
                  const isSelected = selectedHistoryKey === rowKey;
                  const discountPct =
                    offer.old_price && offer.old_price > offer.price
                      ? Math.round(((offer.old_price - offer.price) / offer.old_price) * 100)
                      : null;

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

                  return (
                    <tr
                      key={rowKey}
                      className={`transition-colors duration-150 ${marketplaceRowTint(offer.marketplace, isSelected, offer.brand_color)}`}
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
                            <div className="font-semibold text-[#111827] dark:text-[#E8EDF3] leading-snug line-clamp-2">
                              {offer.title}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5B6472] dark:text-[#8A96A8]">
                              {offer.brand && <span className="font-medium">{offer.brand}</span>}
                              {offer.brand && <span aria-hidden="true">·</span>}
                              <span>{offer.seller}</span>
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
                        <div className="font-mono-num text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                          {offer.price > 0 ? formatRub(offer.price) : offer.price_display || 'Уточняется'}
                        </div>
                        {offer.old_price && offer.old_price > offer.price && (
                          <div className="font-mono-num text-[11px] text-[#5B6472] dark:text-[#8A96A8]">
                            <span className="line-through">{formatRub(offer.old_price)}</span>
                            {discountPct ? (
                              <span className="ml-1 font-semibold text-[#E11D48] dark:text-[#FB7185]">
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
                        <div className="text-[11px] text-[#5B6472] dark:text-[#8A96A8] max-w-[140px] truncate ml-auto">
                          {offer.delivery_text}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className="font-mono-num text-xs font-semibold text-[#111827] dark:text-[#E8EDF3]">
                          {offer.rating > 0 ? offer.rating.toFixed(1) : '—'}
                          {offer.reviews_count > 0 && (
                            <span className="text-[#5B6472] dark:text-[#8A96A8] font-normal">
                              {' '}
                              ({formatNumber(offer.reviews_count)})
                            </span>
                          )}
                        </div>
                        {offer.trust_score !== undefined ? (
                          <div
                            title={offer.trust_reason}
                            className={`mt-0.5 inline-flex items-center justify-end gap-1 font-mono-num text-[11px] font-semibold ${trustColor}`}
                          >
                            <TrustIcon className="w-3.5 h-3.5" />
                            <span>Доверие {offer.trust_score}%</span>
                          </div>
                        ) : (
                          <div className="font-mono-num text-[11px] text-[#5B6472] dark:text-[#8A96A8]">
                            Bayes {offer.bayesian_rating.toFixed(2)}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <div className="font-mono-num text-sm font-bold text-[#0F766E] dark:text-[#2DD4BF]">
                          {offer.score.toFixed(1)}
                        </div>
                        <div className="font-mono-num text-[10px] text-[#5B6472] dark:text-[#8A96A8]">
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
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors bg-white/85 dark:bg-[#121821]/85 ${
                              isSelected
                                ? 'border-[#0F766E] dark:border-[#2DD4BF] text-[#0F766E] dark:text-[#2DD4BF]'
                                : 'border-[#D5DCE6] dark:border-[#2B3748] text-[#111827] dark:text-[#E8EDF3] hover:bg-white dark:hover:bg-[#1A2330]'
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
                              className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-[#D5DCE6] dark:border-[#2B3748] bg-white/85 dark:bg-[#121821]/85 text-[#15803D] dark:text-[#4ADE80] hover:bg-white dark:hover:bg-[#1A2330] transition-colors"
                            >
                              <MessageSquareText className="w-3.5 h-3.5" />
                            </a>
                          )}

                          <a
                            href={safeHref(offer.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Перейти на ${marketplaceLabel(offer.marketplace, offer.platform_name)}`}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-[#D5DCE6] dark:border-[#2B3748] bg-white/85 dark:bg-[#121821]/85 text-[#5B6472] dark:text-[#8A96A8] hover:text-[#111827] dark:hover:text-[#E8EDF3] hover:bg-white dark:hover:bg-[#1A2330] transition-colors"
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
      </section>

      {hoverPreview && previewPos && hoverPreview.offer.image_big_url && !previewFailed && (
        <div
          role="tooltip"
          style={{ left: previewPos.left, top: previewPos.top }}
          className="fixed z-50 w-[280px] pointer-events-none bg-white dark:bg-[#121821] border border-[#D5DCE6] dark:border-[#2B3748] rounded-xl shadow-2xl overflow-hidden"
        >
          <div className="w-full h-[300px] bg-[#F8FAFC] dark:bg-[#0E141C] flex items-center justify-center overflow-hidden">
            <img
              src={hoverPreview.offer.image_big_url}
              alt={hoverPreview.offer.title}
              referrerPolicy="no-referrer"
              onError={() => setPreviewFailed(true)}
              className="w-full h-full object-contain"
            />
          </div>
          <div className="p-3 space-y-1.5 border-t border-[#E3E7EE] dark:border-[#222C3A]">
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

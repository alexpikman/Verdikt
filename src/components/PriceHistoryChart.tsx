import { useMemo, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type { HistoryResponse } from '../../shared/types';
import { formatDateTime, formatRub, formatShortDate, safeHref } from '../lib/format';
import { MarketplaceLogo } from './MarketplaceLogo';

type MetricMode = 'price' | 'score' | 'delivery_hours' | 'rating';

interface PriceHistoryChartProps {
  history: HistoryResponse | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}

const METRIC_META: Record<MetricMode, { label: string; format: (v: number) => string }> = {
  price: { label: 'Цена', format: (v) => formatRub(v) },
  score: { label: 'Индекс', format: (v) => `${v.toFixed(1)}` },
  delivery_hours: { label: 'Доставка', format: (v) => `${Math.round(v)} ч` },
  rating: { label: 'Рейтинг', format: (v) => v.toFixed(2) },
};

export function PriceHistoryChart({ history, loading, error, onClose }: PriceHistoryChartProps) {
  const [metric, setMetric] = useState<MetricMode>('price');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 760;
  const height = 270;
  const pad = { top: 24, right: 24, bottom: 40, left: 72 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const geometry = useMemo(() => {
    if (!history || history.points.length === 0) return null;
    const values = history.points.map((p) => p[metric]);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const spread = rawMax - rawMin;
    const margin = spread > 0 ? spread * 0.16 : metric === 'rating' ? 0.2 : Math.max(1, rawMax * 0.08);
    const minY = Math.max(0, rawMin - margin);
    const maxY = metric === 'rating' ? Math.min(5, rawMax + margin) : rawMax + margin;
    const spanY = Math.max(0.001, maxY - minY);

    const coords = history.points.map((p, idx) => {
      const x =
        history.points.length === 1
          ? pad.left + plotW / 2
          : pad.left + (idx / (history.points.length - 1)) * plotW;
      const y = pad.top + plotH - ((p[metric] - minY) / spanY) * plotH;
      return { x, y, value: p[metric], point: p };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');

    const areaPath =
      coords.length > 1
        ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`
        : '';

    const yTicks = Array.from({ length: 4 }, (_, idx) => {
      const ratio = idx / 3;
      const val = maxY - ratio * spanY;
      return { val, y: pad.top + ratio * plotH };
    });

    return { coords, linePath, areaPath, yTicks };
  }, [history, metric, plotH, plotW]);

  const activePoint =
    geometry && hoveredIdx !== null && geometry.coords[hoveredIdx]
      ? geometry.coords[hoveredIdx]
      : geometry
        ? geometry.coords[geometry.coords.length - 1]
        : null;

  return (
    <section
      aria-label="График истории цен"
      className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 shadow-xs"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-[#E3E7EE] dark:border-[#222C3A]">
        <div className="flex items-center gap-3 min-w-0">
          {history?.image_url && (
            <img
              src={history.image_url}
              alt={history.title}
              referrerPolicy="no-referrer"
              className="w-11 h-14 object-cover rounded-md border border-[#D5DCE6] dark:border-[#2B3748] shrink-0"
            />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#5B6472] dark:text-[#8A96A8]">
              {history && <MarketplaceLogo marketplace={history.marketplace} compact />}
              {history && (
                <>
                  <span className="font-mono-num">SKU {history.sku}</span>
                  <span aria-hidden="true">·</span>
                  <span>{history.points.length} точек истории</span>
                </>
              )}
            </div>
            <h2 className="mt-0.5 text-base font-semibold text-[#111827] dark:text-[#E8EDF3] truncate">
              {history ? history.title : 'История изменения цены и метрик'}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {history && (
            <a
              href={safeHref(history.url)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#E8EDF3] border border-[#D5DCE6] dark:border-[#2B3748] rounded-md hover:bg-[#F1F4F8] dark:hover:bg-[#1A2330] transition-colors whitespace-nowrap shrink-0"
            >
              <span>Карточка</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть график"
            className="inline-flex items-center justify-center w-8 h-8 text-[#5B6472] dark:text-[#8A96A8] border border-[#D5DCE6] dark:border-[#2B3748] rounded-md hover:text-[#111827] dark:hover:text-[#E8EDF3] hover:bg-[#F1F4F8] dark:hover:bg-[#1A2330] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {loading && (
        <div className="py-16 text-center text-sm text-[#5B6472] dark:text-[#8A96A8]">
          Загрузка реального временного ряда...
        </div>
      )}

      {!loading && error && (
        <div className="py-12 text-center text-sm text-[#B91C1C] dark:text-[#F87171]">{error}</div>
      )}

      {!loading && !error && history && geometry && (
        <>
          <div className="mt-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="inline-flex items-center gap-1 p-1 bg-[#F1F4F8] dark:bg-[#0E141C] rounded-lg self-start">
              {(Object.keys(METRIC_META) as MetricMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setMetric(mode)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    metric === mode
                      ? 'bg-white dark:bg-[#1A2330] text-[#111827] dark:text-[#E8EDF3] shadow-sm'
                      : 'text-[#5B6472] dark:text-[#8A96A8] hover:text-[#111827] dark:hover:text-[#E8EDF3]'
                  }`}
                >
                  {METRIC_META[mode].label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
              <div>
                <span className="text-[#5B6472] dark:text-[#8A96A8]">Мин. цена </span>
                <span className="font-mono-num font-semibold text-[#111827] dark:text-[#E8EDF3]">
                  {formatRub(history.stats.min_price)}
                </span>
              </div>
              <div>
                <span className="text-[#5B6472] dark:text-[#8A96A8]">Макс. цена </span>
                <span className="font-mono-num font-semibold text-[#111827] dark:text-[#E8EDF3]">
                  {formatRub(history.stats.max_price)}
                </span>
              </div>
              <div>
                <span className="text-[#5B6472] dark:text-[#8A96A8]">Средняя </span>
                <span className="font-mono-num font-semibold text-[#111827] dark:text-[#E8EDF3]">
                  {formatRub(history.stats.avg_price)}
                </span>
              </div>
              <div>
                <span className="text-[#5B6472] dark:text-[#8A96A8]">Динамика </span>
                <span
                  className={`font-mono-num font-semibold ${
                    (history.stats.delta_percent ?? 0) < 0
                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                      : (history.stats.delta_percent ?? 0) > 0
                        ? 'text-[#B91C1C] dark:text-[#F87171]'
                        : 'text-[#111827] dark:text-[#E8EDF3]'
                  }`}
                >
                  {(history.stats.delta_percent ?? 0) > 0 ? '+' : ''}
                  {history.stats.delta_percent ?? 0}%
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={`График ${METRIC_META[metric].label} для ${history.title}`}
              className="w-full h-auto min-w-[520px] select-none"
              onMouseLeave={() => setHoveredIdx(null)}
            >
              <defs>
                <linearGradient id="pqAreaBrandGrad" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={history.marketplace === 'wildberries' ? '#CB11AB' : '#005BFF'} stopOpacity="0.22" />
                  <stop offset="100%" stopColor={history.marketplace === 'wildberries' ? '#CB11AB' : '#005BFF'} stopOpacity="0" />
                </linearGradient>
              </defs>

              {geometry.yTicks.map((t, i) => (
                <g key={i}>
                  <line
                    x1={pad.left}
                    x2={width - pad.right}
                    y1={t.y}
                    y2={t.y}
                    className="stroke-[#E3E7EE] dark:stroke-[#222C3A]"
                    strokeWidth="1"
                    strokeDasharray={i === geometry.yTicks.length - 1 ? undefined : '3 3'}
                  />
                  <text
                    x={pad.left - 10}
                    y={t.y + 4}
                    textAnchor="end"
                    className="fill-[#5B6472] dark:fill-[#8A96A8] text-[11px] font-mono-num"
                  >
                    {METRIC_META[metric].format(t.val)}
                  </text>
                </g>
              ))}

              <g
                className={
                  history.marketplace === 'wildberries'
                    ? 'text-[#CB11AB] dark:text-[#E879F9]'
                    : 'text-[#005BFF] dark:text-[#60A5FA]'
                }
              >
                {geometry.areaPath && <path d={geometry.areaPath} fill="url(#pqAreaBrandGrad)" />}
                <path
                  d={geometry.linePath}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </g>

              {activePoint && (
                <line
                  x1={activePoint.x}
                  x2={activePoint.x}
                  y1={pad.top}
                  y2={pad.top + plotH}
                  className="stroke-[#94A3B8] dark:stroke-[#475569]"
                  strokeWidth="1"
                  strokeDasharray="2 3"
                />
              )}

              {geometry.coords.map((c, idx) => {
                const isActive = activePoint?.point.id === c.point.id;
                const showLabel =
                  geometry.coords.length <= 8 ||
                  idx === 0 ||
                  idx === geometry.coords.length - 1 ||
                  idx % Math.ceil(geometry.coords.length / 6) === 0;
                const strokeColor =
                  history.marketplace === 'wildberries'
                    ? 'stroke-[#CB11AB] dark:stroke-[#E879F9]'
                    : 'stroke-[#005BFF] dark:stroke-[#60A5FA]';
                const fillColor =
                  history.marketplace === 'wildberries'
                    ? 'fill-[#CB11AB] dark:fill-[#E879F9]'
                    : 'fill-[#005BFF] dark:fill-[#60A5FA]';

                return (
                  <g key={`${c.point.source}-${c.point.id}-${idx}`}>
                    {showLabel && (
                      <text
                        x={c.x}
                        y={height - 12}
                        textAnchor="middle"
                        className="fill-[#5B6472] dark:fill-[#8A96A8] text-[11px] font-mono-num"
                      >
                        {formatShortDate(c.point.captured_at)}
                      </text>
                    )}
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={isActive ? 5.5 : 3.5}
                      className={
                        isActive
                          ? `${fillColor} stroke-white dark:stroke-[#121821]`
                          : `fill-white dark:fill-[#121821] ${strokeColor}`
                      }
                      strokeWidth="2"
                    />
                    <rect
                      x={c.x - Math.max(18, plotW / Math.max(2, geometry.coords.length * 2))}
                      y={pad.top}
                      width={Math.max(36, plotW / Math.max(1, geometry.coords.length))}
                      height={plotH}
                      fill="transparent"
                      className="cursor-crosshair"
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onFocus={() => setHoveredIdx(idx)}
                    />
                  </g>
                );
              })}
            </svg>
          </div>

          {activePoint && (
            <div className="mt-3 pt-3 border-t border-[#E3E7EE] dark:border-[#222C3A] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#5B6472] dark:text-[#8A96A8]">
                <span className="font-mono-num text-[#111827] dark:text-[#E8EDF3] font-medium">
                  {formatDateTime(activePoint.point.captured_at)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {activePoint.point.source === 'wb_cdn'
                    ? 'Реальная история WB CDN (price-history.json)'
                    : `Снапшот SQLite #${activePoint.point.run_id}`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-num text-[#111827] dark:text-[#E8EDF3]">
                <span>{formatRub(activePoint.point.price)}</span>
                {activePoint.point.rating > 0 && (
                  <span>Рейтинг {activePoint.point.rating.toFixed(1)}</span>
                )}
                <span>Индекс {activePoint.point.score.toFixed(1)}</span>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

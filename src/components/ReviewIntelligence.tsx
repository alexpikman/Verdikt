import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import type { GroundedSource, ReviewCheckResult, ReviewInsight } from '../../shared/types';
import { safeHref } from '../lib/format';

interface ReviewIntelligenceProps {
  reviewInsights: ReviewInsight[];
  groundedSources: GroundedSource[];
  productContext: string;
}

export function ReviewIntelligence({
  reviewInsights,
  groundedSources,
  productContext,
}: ReviewIntelligenceProps) {
  const [reviewText, setReviewText] = useState('');
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<ReviewCheckResult | null>(null);

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reviewText.trim().length < 15) {
      setCheckError('Вставьте минимум 15 символов текста отзыва.');
      return;
    }
    setChecking(true);
    setCheckError(null);
    setCheckResult(null);
    try {
      const res = await fetch('/api/review-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: reviewText.trim(),
          product_context: productContext || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ReviewCheckResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? 'Не удалось проанализировать отзыв');
      }
      setCheckResult(data);
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : 'Ошибка анализа');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Real review sites & anti-fake breakdown */}
      <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[#E3E7EE] dark:border-[#222C3A]">
          <div>
            <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
              Реальные отзывы и проверка на накрутку
            </h2>
            <p className="mt-0.5 text-xs text-[#5B6472] dark:text-[#8A96A8]">
              Независимые площадки (Отзовик, Irecommend, Яндекс Карты, 2ГИС) и сигналы достоверности оценок.
            </p>
          </div>
          <span className="text-xs font-mono-num text-[#5B6472] dark:text-[#8A96A8]">
            {reviewInsights.length} источников отзывов
          </span>
        </div>

        {reviewInsights.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#5B6472] dark:text-[#8A96A8]">
            Выполните текстовый поиск по названию товара или услуги — сюда подтянутся прямые ссылки на Отзовик, Irecommend, карты и анализ накрутки.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {reviewInsights.map((insight, idx) => {
              const Icon =
                insight.authenticity_level === 'high'
                  ? ShieldCheck
                  : insight.authenticity_level === 'medium'
                    ? ShieldQuestion
                    : ShieldAlert;
              const tone =
                insight.authenticity_level === 'high'
                  ? 'border-[#A7F3D0] dark:border-[#14532D] bg-[#ECFDF5]/60 dark:bg-[#0D291C]/50'
                  : insight.authenticity_level === 'medium'
                    ? 'border-[#FDE68A] dark:border-[#78350F] bg-[#FFFBEB]/60 dark:bg-[#2B200D]/50'
                    : 'border-[#FECACA] dark:border-[#7F1D1D] bg-[#FEF2F2]/60 dark:bg-[#2A1416]/50';
              const scoreText =
                insight.authenticity_level === 'high'
                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                  : insight.authenticity_level === 'medium'
                    ? 'text-[#B45309] dark:text-[#FBBF24]'
                    : 'text-[#B91C1C] dark:text-[#F87171]';

              return (
                <article key={`${insight.url}-${idx}`} className={`rounded-xl border p-4 space-y-3 ${tone}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                          {insight.source_name}
                        </span>
                        <span className="text-[11px] font-mono-num text-[#5B6472] dark:text-[#8A96A8]">
                          {insight.domain}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs font-mono-num text-[#374151] dark:text-[#CBD5E1]">
                        {insight.rating_text}
                      </div>
                    </div>

                    <div className={`inline-flex items-center gap-1.5 text-xs font-bold font-mono-num shrink-0 ${scoreText}`}>
                      <Icon className="w-4 h-4" />
                      <span>{insight.authenticity_score}/100</span>
                    </div>
                  </div>

                  {insight.summary && (
                    <p className="text-xs leading-relaxed text-[#374151] dark:text-[#CBD5E1]">
                      {insight.summary}
                    </p>
                  )}

                  {insight.red_flags.length > 0 && (
                    <div className="space-y-1">
                      {insight.red_flags.map((flag, fIdx) => (
                        <div key={fIdx} className="flex items-start gap-1.5 text-[11px] text-[#B91C1C] dark:text-[#FCA5A5]">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{flag}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {insight.positive_signals.length > 0 && (
                    <div className="space-y-1">
                      {insight.positive_signals.map((sig, sIdx) => (
                        <div key={sIdx} className="flex items-start gap-1.5 text-[11px] text-[#15803D] dark:text-[#86EFAC]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{sig}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="pt-1">
                    <a
                      href={safeHref(insight.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#005BFF] dark:text-[#60A5FA] hover:underline underline-offset-4"
                    >
                      <span>Читать реальные отзывы</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {groundedSources.length > 0 && (
          <div className="pt-4 border-t border-[#E3E7EE] dark:border-[#222C3A] space-y-2">
            <div className="text-xs font-semibold text-[#374151] dark:text-[#CBD5E1]">
              Проверенные веб-источники ({groundedSources.length})
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
              {groundedSources.slice(0, 12).map((src, idx) => (
                <a
                  key={`${src.url}-${idx}`}
                  href={safeHref(src.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#005BFF] dark:text-[#60A5FA] hover:underline underline-offset-4 truncate max-w-[260px]"
                >
                  {src.title || src.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 42)}
                </a>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Interactive Fake Review Text Analyzer */}
      <section className="bg-gradient-to-br from-[#7C3AED]/[0.05] via-white to-[#16A34A]/[0.05] dark:from-[#7C3AED]/[0.12] dark:via-[#121821] dark:to-[#16A34A]/[0.10] border border-[#DCE2EC] dark:border-[#222C3A] rounded-2xl p-5 shadow-xs space-y-4">
        <div>
          <h3 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
            Детектор фейковых отзывов
          </h3>
          <p className="mt-0.5 text-xs text-[#5B6472] dark:text-[#8A96A8]">
            Вставьте любой подозрительный отзыв с маркетплейса, отзовика или карт — алгоритм оценит вероятность накрутки и укажет конкретные маркеры.
          </p>
        </div>

        <form onSubmit={handleCheck} className="space-y-3">
          <textarea
            value={reviewText}
            onChange={(e) => setReviewText(e.target.value)}
            rows={3}
            placeholder="Вставьте текст отзыва для проверки на шаблонность, рекламную воду и признаки заказной публикации..."
            className="w-full p-3 text-sm bg-white dark:bg-[#0E141C] border border-[#CBD5E1] dark:border-[#2B3748] rounded-xl text-[#111827] dark:text-[#E8EDF3] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]/30 resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] text-[#5B6472] dark:text-[#8A96A8]">
              Контекст: {productContext || 'не указан'}
            </span>
            <button
              type="submit"
              disabled={checking}
              className="px-4 py-2 text-xs font-bold text-white bg-gradient-to-r from-[#7C3AED] to-[#0F766E] hover:opacity-95 disabled:opacity-60 rounded-lg transition-opacity whitespace-nowrap"
            >
              {checking ? 'Анализируем...' : 'Проверить отзыв'}
            </button>
          </div>
        </form>

        {checkError && (
          <div className="text-xs font-medium text-[#B91C1C] dark:text-[#F87171]">{checkError}</div>
        )}

        {checkResult && (
          <div className="pt-4 border-t border-[#DCE2EC] dark:border-[#222C3A] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
                  {checkResult.verdict_label}
                </div>
                <p className="text-xs text-[#374151] dark:text-[#CBD5E1] mt-0.5">
                  {checkResult.summary}
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[11px] text-[#5B6472] dark:text-[#8A96A8]">Риск накрутки</div>
                <div
                  className={`font-mono-num text-xl font-extrabold ${
                    checkResult.fake_probability >= 65
                      ? 'text-[#B91C1C] dark:text-[#F87171]'
                      : checkResult.fake_probability >= 35
                        ? 'text-[#B45309] dark:text-[#FBBF24]'
                        : 'text-[#15803D] dark:text-[#4ADE80]'
                  }`}
                >
                  {checkResult.fake_probability}%
                </div>
              </div>
            </div>

            <div className="w-full h-2 rounded-full bg-[#E3E7EE] dark:bg-[#222C3A] overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  checkResult.fake_probability >= 65
                    ? 'bg-[#DC2626]'
                    : checkResult.fake_probability >= 35
                      ? 'bg-[#F59E0B]'
                      : 'bg-[#16A34A]'
                }`}
                style={{ width: `${Math.min(100, Math.max(4, checkResult.fake_probability))}%` }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {checkResult.signals.map((sig, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-lg border border-[#E3E7EE] dark:border-[#222C3A] bg-white/80 dark:bg-[#0E141C] text-xs"
                >
                  <div
                    className={`font-semibold ${
                      sig.type === 'red_flag'
                        ? 'text-[#B91C1C] dark:text-[#F87171]'
                        : sig.type === 'positive'
                          ? 'text-[#15803D] dark:text-[#4ADE80]'
                          : 'text-[#374151] dark:text-[#CBD5E1]'
                    }`}
                  >
                    {sig.label}
                  </div>
                  <div className="text-[11px] text-[#5B6472] dark:text-[#8A96A8] mt-0.5">
                    {sig.explanation}
                  </div>
                </div>
              ))}
            </div>

            <div className="text-xs text-[#374151] dark:text-[#CBD5E1]">
              <strong className="font-semibold">Рекомендация:</strong> {checkResult.advice}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

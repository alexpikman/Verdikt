import { extractWbSkus, WildberriesAdapter } from './adapters/wildberries';
import { YandexMarketAdapter } from './adapters/yandexMarket';
import { searchOtzovikReviews } from './adapters/otzovik';
import {
  getDueScheduledTasks,
  getScheduledTaskById,
  getSearchSettings,
  markScheduledTaskRunning,
  recordScheduledTaskResult,
  saveSearchRun,
} from './db';
import { scoreOffers } from './matcher';
import { buildDeterministicVerdict } from './searchEngine';
import { resolveEffectiveProxy } from './network';
import type { AdapterStatus, RawMarketplaceOffer, ReviewInsight } from '../shared/types';

const wbAdapter = new WildberriesAdapter();
const ymAdapter = new YandexMarketAdapter();

let schedulerTimer: NodeJS.Timeout | null = null;
let tickInFlight = false;

/**
 * Executes a single monitoring task using zero-quota direct live parsers
 * (WB CDN / Yandex Market SSR / Otzovik HTML) so background snapshots never burn Gemini 429 quota.
 */
export async function executeScheduledTaskById(taskId: number): Promise<{
  ok: boolean;
  offersCount: number;
  reviewsCount: number;
  runId: number | null;
  error: string | null;
}> {
  const task = getScheduledTaskById(taskId);
  if (!task) {
    return { ok: false, offersCount: 0, reviewsCount: 0, runId: null, error: 'Задача не найдена' };
  }

  markScheduledTaskRunning(task.id);
  const settings = getSearchSettings();
  const route = resolveEffectiveProxy();
  const capturedAt = new Date().toISOString();
  const directWbSkus = extractWbSkus(task.query);

  const allOffers: RawMarketplaceOffer[] = [];
  const adapterStatuses: AdapterStatus[] = [];
  let reviewInsights: ReviewInsight[] = [];

  try {
    if (directWbSkus.length > 0) {
      const wbRes = await wbAdapter.search({
        query: task.query,
        limit: settings.limit,
        dest: settings.dest,
        resolvedProxyUrl: route.proxyUrl,
        proxySource: route.source,
        timeoutMs: 7000,
      });
      allOffers.push(...wbRes.offers);
      adapterStatuses.push(wbRes.status);
    } else {
      const tasks: Array<Promise<void>> = [
        (async () => {
          const otz = await searchOtzovikReviews(task.query, 5, 6500, route.proxyUrl);
          reviewInsights = otz.insights;
          adapterStatuses.push(otz.status);
        })(),
      ];

      if (task.category_id === 'products' || task.category_id === 'furniture') {
        tasks.push(
          (async () => {
            const ymRes = await ymAdapter.search({
              query: task.query,
              limit: Math.min(8, settings.limit),
              dest: settings.dest,
              resolvedProxyUrl: route.proxyUrl,
              proxySource: route.source,
              timeoutMs: 7000,
            });
            allOffers.push(...ymRes.offers);
            adapterStatuses.push(ymRes.status);
          })(),
        );
      }

      await Promise.all(tasks);
    }

    const bypassSimilarity = directWbSkus.length > 0 || task.category_id !== 'products';
    const { scored, weightsNormalized } = scoreOffers(
      allOffers,
      task.query,
      settings.weights,
      settings.minSimilarity,
      capturedAt,
      bypassSimilarity,
    );

    const externalHistory = allOffers
      .filter((o) => o.price_history && o.price_history.length > 0)
      .map((o) => ({
        marketplace: o.marketplace,
        sku: o.sku,
        points: o.price_history ?? [],
      }));

    let runId: number | null = null;
    if (scored.length > 0 || reviewInsights.length > 0) {
      const verdict = buildDeterministicVerdict({
        query: task.query,
        offers: allOffers,
        reviewInsights,
        note: 'автоматический мониторинг по расписанию',
      });
      const saved = saveSearchRun({
        query: task.query,
        categoryId: task.category_id,
        limit: settings.limit,
        marketplaces: Array.from(new Set(scored.map((o) => o.marketplace))),
        adapterStatuses,
        verdict,
        reviewInsights,
        groundedSources: reviewInsights.map((r) => ({ url: r.url, title: r.source_name })),
        dest: settings.dest,
        minSimilarity: settings.minSimilarity,
        weights: weightsNormalized,
        offers: scored,
        externalHistory,
        createdAt: capturedAt,
      });
      runId = saved.runId;
    }

    const status: 'ok' | 'partial' | 'error' =
      scored.length > 0 && reviewInsights.length > 0
        ? 'ok'
        : scored.length > 0 || reviewInsights.length > 0
          ? 'partial'
          : 'error';

    const errorNote =
      status === 'error'
        ? adapterStatuses.map((s) => `${s.label}: ${s.message}`).join(' | ').slice(0, 300)
        : status === 'partial' && scored.length === 0
          ? adapterStatuses
              .filter((s) => s.offers_count === 0 && s.marketplace !== 'otzovik')
              .map((s) => `${s.label}: ${s.state}`)
              .join(', ') || null
          : null;

    recordScheduledTaskResult(task.id, {
      status,
      offersCount: scored.length,
      reviewsCount: reviewInsights.length,
      error: errorNote,
    });

    return {
      ok: status !== 'error',
      offersCount: scored.length,
      reviewsCount: reviewInsights.length,
      runId,
      error: errorNote,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ошибка фонового парсинга';
    recordScheduledTaskResult(task.id, {
      status: 'error',
      offersCount: 0,
      reviewsCount: 0,
      error: msg,
    });
    return { ok: false, offersCount: 0, reviewsCount: 0, runId: null, error: msg };
  }
}

async function schedulerTick() {
  if (tickInFlight) return;
  tickInFlight = true;
  try {
    const due = getDueScheduledTasks();
    for (const task of due) {
      await executeScheduledTaskById(task.id);
    }
  } catch (err) {
    console.error('Scheduler tick failed:', err);
  } finally {
    tickInFlight = false;
  }
}

export function startCategoryScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    void schedulerTick();
  }, 60 * 1000);
  // Allow Node to exit cleanly if signaled
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
  console.log('Verdikt category scheduler active (60s interval, zero-quota direct adapters).');
}

export function stopCategoryScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

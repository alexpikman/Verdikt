import type { AdapterStatus, ReviewInsight } from '../../shared/types';
import { fetchWithOptionalProxy } from '../network';

function decodeEntities(raw: string): string {
  return raw
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&nbsp;', ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '));
}

export interface OtzovikSearchResult {
  insights: ReviewInsight[];
  status: AdapterStatus;
}

/**
 * Direct zero-quota HTML parser for Otzovik.com real independent reviews.
 */
export async function searchOtzovikReviews(
  query: string,
  limit = 5,
  timeoutMs = 5500,
  proxyUrl?: string | null,
): Promise<OtzovikSearchResult> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const safeLimit = Math.max(1, Math.min(limit, 8));
  const searchUrl = `https://otzovik.com/?search_text=${encodeURIComponent(query.trim())}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let usedProxy = false;

  try {
    const fetched = await fetchWithOptionalProxy(
      searchUrl,
      {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ru-RU,ru;q=0.9',
          Referer: 'https://otzovik.com/',
        },
      },
      proxyUrl ?? null,
    );
    const response = fetched.response;
    usedProxy = fetched.proxyUsed;
    clearTimeout(timer);

    const latencyMs = Date.now() - started;
    const html = await response.text();

    if (/captcha|вы не робот|подозрительный трафик/i.test(html.slice(0, 4000))) {
      return {
        insights: [],
        status: {
          marketplace: 'otzovik',
          label: 'Отзовик (otzovik.com)',
          state: 'antibot_blocked',
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: latencyMs,
          http_status: response.status,
          message: 'Отзовик временно запросил капчу. Повторите попытку позже.',
          checked_at: checkedAt,
          endpoint_hint: 'otzovik.com/?search_text=',
          proxy_used: usedProxy,
          started: true,
          response_received: true,
          blocked_by_antibot: true,
          timed_out: false,
          runtime_available: true,
          error_reason: 'Капча на otzovik.com.',
        },
      };
    }

    if (!response.ok) {
      return {
        insights: [],
        status: {
          marketplace: 'otzovik',
          label: 'Отзовик (otzovik.com)',
          state: response.status === 403 || response.status === 429 ? 'antibot_blocked' : 'http_error',
          offers_count: 0,
          live_offers_count: 0,
          latency_ms: latencyMs,
          http_status: response.status,
          message: `Отзовик вернул HTTP ${response.status}.`,
          checked_at: checkedAt,
          endpoint_hint: 'otzovik.com/?search_text=',
          proxy_used: usedProxy,
          started: true,
          response_received: true,
          blocked_by_antibot: response.status === 403 || response.status === 429,
          timed_out: false,
          runtime_available: true,
          error_reason: `HTTP ${response.status} от otzovik.com.`,
        },
      };
    }

    // Parse real review blocks carrying data-rating & data-reviews attributes
    const blocks = html.split(/data-pid="/i).slice(1);
    const seenUrls = new Set<string>();
    const insights: ReviewInsight[] = [];

    for (const block of blocks) {
      if (insights.length >= safeLimit) break;

      const ratingMatch = block.match(/data-rating=['"](\d+)['"]/i);
      const reviewsMatch = block.match(/data-reviews=['"](\d+)['"]/i);
      const linkMatch = block.match(/href="(\/reviews\/[^"#?]+\/)"[^>]*class=['"]product-name['"][^>]*>([\s\S]*?)<\/a>/i)
        ?? block.match(/class=['"]product-name['"][^>]*href="(\/reviews\/[^"#?]+\/)"[^>]*>([\s\S]*?)<\/a>/i);

      if (!linkMatch) continue;
      const relUrl = linkMatch[1];
      const fullUrl = `https://otzovik.com${relUrl}`;
      if (seenUrls.has(fullUrl)) continue;
      seenUrls.add(fullUrl);

      const title = stripTags(linkMatch[2]);
      if (!title) continue;

      const descMatch = block.match(/<div class="desc">([\s\S]*?)<\/div>/i);
      const desc = descMatch ? stripTags(descMatch[1]) : '';

      const rawRatingNum = ratingMatch ? Number(ratingMatch[1]) : 0;
      const rating = rawRatingNum > 1000 ? rawRatingNum / 10000 : rawRatingNum > 5 ? rawRatingNum / 10 : rawRatingNum;
      const reviewsCount = reviewsMatch ? Number(reviewsMatch[1]) : 0;

      // Honest heuristic trust assessment (no fabricated text)
      const redFlags: string[] = [];
      const positiveSignals: string[] = [];
      let score = 68;

      if (reviewsCount >= 20) {
        score += 18;
        positiveSignals.push(`Большая выборка: ${reviewsCount} независимых отзывов на Отзовике`);
      } else if (reviewsCount >= 5) {
        score += 10;
        positiveSignals.push(`Есть ${reviewsCount} отзывов на внешней площадке`);
      } else if (reviewsCount > 0 && reviewsCount <= 2) {
        score -= 18;
        redFlags.push(`Малая выборка (${reviewsCount} отз.) — недостаточно для устойчивого вывода`);
      }

      if (rating >= 4.95 && reviewsCount < 10) {
        score -= 15;
        redFlags.push('Подозрительно идеальный рейтинг при малом числе отзывов');
      } else if (rating > 0 && rating <= 4.75 && reviewsCount >= 5) {
        score += 6;
        positiveSignals.push('Естественный разброс оценок (не только 5★)');
      }

      if (desc.length >= 60) {
        score += 4;
        positiveSignals.push('Содержит сводное описание пользовательского опыта');
      }

      score = Math.max(20, Math.min(96, Math.round(score)));
      const level: 'high' | 'medium' | 'low' = score >= 74 ? 'high' : score >= 48 ? 'medium' : 'low';

      const ratingText =
        rating > 0
          ? `${rating.toFixed(1)} / 5 (${reviewsCount} отз.)`
          : reviewsCount > 0
            ? `${reviewsCount} отз.`
            : 'Без оценки';

      insights.push({
        source_name: `Отзовик · ${title}`,
        domain: 'otzovik.com',
        url: fullUrl,
        rating_text: ratingText,
        summary: desc || `Страница реальных отзывов пользователей о «${title}» на otzovik.com.`,
        authenticity_level: level,
        authenticity_score: score,
        red_flags: redFlags,
        positive_signals: positiveSignals,
      });
    }

    return {
      insights,
      status: {
        marketplace: 'otzovik',
        label: 'Отзовик (otzovik.com)',
        state: insights.length > 0 ? 'ok' : 'http_error',
        offers_count: 0,
        live_offers_count: insights.length,
        latency_ms: latencyMs,
        http_status: response.status,
        message:
          insights.length > 0
            ? `Загружено ${insights.length} реальных страниц отзывов с otzovik.com (без квоты ИИ).`
            : 'Страница Отзовика открылась, но совпадений по запросу не найдено.',
        checked_at: checkedAt,
        endpoint_hint: 'otzovik.com/?search_text=',
        proxy_used: usedProxy,
        started: true,
        response_received: true,
        blocked_by_antibot: false,
        timed_out: false,
        runtime_available: true,
        error_reason: insights.length > 0 ? undefined : 'Совпадения по запросу на otzovik.com не найдены.',
      },
    };
  } catch (err) {
    clearTimeout(timer);
    const latencyMs = Date.now() - started;
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const errMsg = isTimeout
      ? `Таймаут Отзовика (${timeoutMs} мс).`
      : `Ошибка подключения к Отзовику: ${err instanceof Error ? err.message : 'fetch failed'}.`;
    return {
      insights: [],
      status: {
        marketplace: 'otzovik',
        label: 'Отзовик (otzovik.com)',
        state: isTimeout ? 'timeout' : 'error',
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: latencyMs,
        http_status: null,
        message: errMsg,
        checked_at: checkedAt,
        endpoint_hint: 'otzovik.com/?search_text=',
        proxy_used: usedProxy,
        started: true,
        response_received: false,
        blocked_by_antibot: false,
        timed_out: isTimeout,
        runtime_available: true,
        error_reason: errMsg,
      },
    };
  }
}

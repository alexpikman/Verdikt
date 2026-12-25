import { GoogleGenAI } from '@google/genai';
import type {
  AdapterStatus,
  CategoryRecord,
  GroundedSource,
  RawMarketplaceOffer,
  ReviewCheckResult,
  ReviewInsight,
  SourceRecord,
  VerdictSummary,
} from '../shared/types';
import { buildWbImageUrls, extractWbSkus } from './adapters/wildberries';
import { formatDeliveryText } from './adapters/base';

let cachedAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Не задан ключ GEMINI_API_KEY в переменных окружения сервера.');
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAi;
}

function mapDomainToMarketplaceId(domain: string, fallbackName: string): string {
  const d = domain.toLowerCase();
  if (d.includes('wildberries')) return 'wildberries';
  if (d.includes('ozon')) return 'ozon';
  if (d.includes('yandex') && d.includes('market')) return 'yandex_market';
  return fallbackName
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32) || 'custom';
}

function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function extractCitations(interaction: unknown): GroundedSource[] {
  const seen = new Set<string>();
  const out: GroundedSource[] = [];
  const steps = (interaction as { steps?: Array<Record<string, unknown>> })?.steps ?? [];

  for (const step of steps) {
    if (step.type !== 'model_output') continue;
    const content = (step.content as Array<Record<string, unknown>>) ?? [];
    for (const block of content) {
      if (block.type !== 'text') continue;
      const annotations = (block.annotations as Array<Record<string, unknown>>) ?? [];
      for (const ann of annotations) {
        if (ann.type === 'url_citation' && typeof ann.url === 'string') {
          const valid = safeHttpUrl(ann.url);
          if (valid && !seen.has(valid)) {
            seen.add(valid);
            out.push({
              url: valid,
              title: typeof ann.title === 'string' ? ann.title : undefined,
            });
          }
        }
      }
    }
  }
  return out;
}

export interface WebSearchResult {
  offers: RawMarketplaceOffer[];
  verdict: VerdictSummary | null;
  reviewInsights: ReviewInsight[];
  groundedSources: GroundedSource[];
  status: AdapterStatus;
}

export async function runGroundedMetaSearch(params: {
  query: string;
  category: CategoryRecord;
  city: string;
  sources: SourceRecord[];
  limit: number;
}): Promise<WebSearchResult> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const ai = getAiClient();

  const marketSources = params.sources.filter((s) => s.source_type !== 'reviews');
  const reviewSources = params.sources.filter((s) => s.source_type === 'reviews');

  const sourceListText = marketSources
    .map((s) => `- ${s.name} (${s.domain})`)
    .join('\n');
  const reviewListText = reviewSources
    .map((s) => `- ${s.name} (${s.domain})`)
    .join('\n');

  const systemInstruction = `Ты — аналитический движок платформы Verdikt, который ищет ТОЛЬКО РЕАЛЬНЫЕ предложения, цены, рейтинги и отзывы через Google Search.
СТРОГИЕ ПРАВИЛА:
1. Никогда не выдумывай несуществующие цены, артикулы, ссылки или оценки. Если точная цена не найдена, ставь price: 0 и честно указывай это в price_display.
2. Все ссылки (url, reviews_url) должны быть реальными страницами, найденными в поиске.
3. Обязательно ищи независимые отзывы на сайтах-отзовиках (otzovik.com, irecommend.ru, Яндекс Карты, 2GIS и указанных ниже).
4. Оценивай признаки накрутки/фейковых отзывов (подозрительная однородность 5★, расхождение между рейтингом на площадке и на независимом отзовике, общие шаблонные фразы без деталей эксплуатации, всплеск свежих отзывов).
5. Верни СТРОГО один JSON-объект (без лишнего текста вне JSON) в указанном формате.`;

  const prompt = `Категория: ${params.category.name} (${params.category.description})
Запрос пользователя: "${params.query}"
Регион / город: ${params.city}

Целевые площадки из реестра администратора:
${sourceListText || '- любые крупные площадки РФ'}

Сайты для проверки реальных отзывов и репутации:
${reviewListText || '- otzovik.com, irecommend.ru, yandex.ru/maps, 2gis.ru'}

Найди до ${Math.min(10, Math.max(4, params.limit))} реальных актуальных предложений по этому запросу с разных площадок, сравни их цены, сроки доставки/оказания, рейтинги и отзывы, найди реальные страницы отзывов (особенно на отзовиках) и сформируй итоговый вердикт «где лучше и дешевле».

Формат JSON:
{
  "offers": [
    {
      "platform_name": "Название площадки (например Wildberries, Ozon, Яндекс Маркет, DNS, Авито, Профи.ру)",
      "domain": "wildberries.ru",
      "sku": "артикул или slug если найден, иначе пусто",
      "title": "Точное название товара / услуги / объекта",
      "brand": "Бренд или исполнитель",
      "price": 12990,
      "old_price": null,
      "price_display": "12 990 ₽",
      "rating": 4.7,
      "reviews_count": 340,
      "delivery_hours": 48,
      "delivery_text": "2 дня / по договорённости",
      "url": "https://реальная-ссылка-на-предложение",
      "reviews_url": "https://реальная-ссылка-на-отзывы-если-найдена",
      "seller": "Продавец / компания / застройщик",
      "pros": ["короткий плюс 1", "короткий плюс 2"],
      "cons": ["короткий минус 1"],
      "trust_score": 78,
      "trust_verdict": "high",
      "trust_reason": "Краткое обоснование достоверности отзывов"
    }
  ],
  "review_insights": [
    {
      "source_name": "Отзовик / Irecommend / Яндекс Карты / 2ГИС / Wildberries",
      "domain": "otzovik.com",
      "url": "https://реальная-ссылка-на-страницу-отзывов",
      "rating_text": "4.2 / 5 (45 отзывов)",
      "summary": "Что реально хвалят и на что жалуются покупатели",
      "authenticity_level": "high",
      "authenticity_score": 82,
      "red_flags": ["признак риска если есть"],
      "positive_signals": ["конкретный признак честных отзывов"]
    }
  ],
  "verdict": {
    "headline": "Короткий вывод в 1 предложение: где реально лучше и дешевле",
    "best_overall": "Конкретная рекомендация по соотношению цена/качество/доверие",
    "cheapest_note": "Где минимальная цена и есть ли подвох",
    "quality_note": "Где выше реальный рейтинг и меньше негативных отзывов",
    "fake_reviews_alert": "Вывод по проверке отзывов на накрутку и расхождению с отзовиками",
    "key_takeaways": ["вывод 1", "вывод 2", "вывод 3"]
  }
}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: systemInstruction,
    input: prompt,
    tools: [{ type: 'google_search' }],
    store: false,
  });

  const latencyMs = Date.now() - started;
  const rawText = interaction.output_text ?? '';
  const citations = extractCitations(interaction);
  const parsed = extractJsonObject(rawText);

  if (!parsed) {
    return {
      offers: [],
      verdict: rawText
        ? {
            headline: 'Поисковая выдача получена',
            best_overall: rawText.slice(0, 320),
            cheapest_note: '',
            quality_note: '',
            fake_reviews_alert: '',
            key_takeaways: [],
          }
        : null,
      reviewInsights: [],
      groundedSources: citations,
      status: {
        marketplace: 'gemini_search',
        label: 'Живой метапоиск Verdikt',
        state: 'http_error',
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: latencyMs,
        http_status: null,
        message: 'Не удалось разобрать структурированные предложения из ответа поиска. Попробуйте уточнить запрос.',
        checked_at: checkedAt,
        endpoint_hint: 'google_search grounding (server-side)',
        proxy_used: false,
      },
    };
  }

  const sourceColorByDomain = new Map<string, string>();
  for (const s of params.sources) {
    sourceColorByDomain.set(s.domain.toLowerCase(), s.brand_color);
  }

  const rawOffersList = Array.isArray(parsed.offers) ? parsed.offers : [];
  const offers: RawMarketplaceOffer[] = [];

  for (let i = 0; i < rawOffersList.length; i += 1) {
    const item = rawOffersList[i] as Record<string, unknown>;
    const url = safeHttpUrl(item.url) ?? citations[i]?.url ?? null;
    if (!url) continue;

    let domain = typeof item.domain === 'string' ? item.domain.toLowerCase() : '';
    if (!domain) {
      try {
        domain = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
      } catch {
        domain = 'web';
      }
    }

    const platformName =
      typeof item.platform_name === 'string' && item.platform_name.trim()
        ? item.platform_name.trim()
        : domain;
    const marketplaceId = mapDomainToMarketplaceId(domain, platformName);

    // Resolve real color from Admin registry
    let brandColor = sourceColorByDomain.get(domain);
    if (!brandColor) {
      for (const [regDomain, col] of sourceColorByDomain.entries()) {
        if (domain.includes(regDomain) || regDomain.includes(domain)) {
          brandColor = col;
          break;
        }
      }
    }

    // Extract real WB image thumbnails if link is a Wildberries product page
    const wbSkusFromUrl = extractWbSkus(url);
    const sku =
      (typeof item.sku === 'string' && item.sku.trim()) ||
      wbSkusFromUrl[0] ||
      `${marketplaceId}-${i + 1}`;
    const images = wbSkusFromUrl.length > 0 ? buildWbImageUrls(wbSkusFromUrl[0]) : { thumb: null, big: null };

    const rawPrice = Number(item.price ?? 0);
    const price = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) : 0;
    const rawOld = item.old_price !== null && item.old_price !== undefined ? Number(item.old_price) : null;
    const oldPrice = rawOld !== null && Number.isFinite(rawOld) && rawOld > price ? Math.round(rawOld) : null;
    const rawRating = Number(item.rating ?? 0);
    const rating = Number.isFinite(rawRating) ? Number(Math.max(0, Math.min(5, rawRating)).toFixed(1)) : 0;
    const rawReviews = Number(item.reviews_count ?? 0);
    const reviewsCount = Number.isFinite(rawReviews) && rawReviews > 0 ? Math.trunc(rawReviews) : 0;
    const rawHours = Number(item.delivery_hours ?? 48);
    const deliveryHours = Number.isFinite(rawHours) && rawHours > 0 ? Math.round(rawHours) : 48;
    const trustScoreRaw = Number(item.trust_score ?? 70);
    const trustScore = Number.isFinite(trustScoreRaw) ? Math.max(0, Math.min(100, Math.round(trustScoreRaw))) : 70;
    const trustVerdict =
      item.trust_verdict === 'high' || item.trust_verdict === 'medium' || item.trust_verdict === 'low'
        ? item.trust_verdict
        : trustScore >= 72
          ? 'high'
          : trustScore >= 45
            ? 'medium'
            : 'low';

    offers.push({
      marketplace: marketplaceId,
      platform_name: platformName,
      brand_color: brandColor,
      sku,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : params.query,
      brand: typeof item.brand === 'string' ? item.brand.trim() : '',
      price,
      old_price: oldPrice,
      price_display:
        typeof item.price_display === 'string' && item.price_display.trim()
          ? item.price_display.trim()
          : price > 0
            ? `${price.toLocaleString('ru-RU')} ₽`
            : 'Уточняется',
      currency: 'RUB',
      rating,
      reviews_count: reviewsCount,
      delivery_hours: deliveryHours,
      delivery_text:
        typeof item.delivery_text === 'string' && item.delivery_text.trim()
          ? item.delivery_text.trim()
          : formatDeliveryText(deliveryHours),
      url,
      reviews_url: safeHttpUrl(item.reviews_url),
      image_url: images.thumb,
      image_big_url: images.big,
      in_stock: true,
      seller: typeof item.seller === 'string' && item.seller.trim() ? item.seller.trim() : platformName,
      pros: Array.isArray(item.pros) ? item.pros.map(String).slice(0, 4) : undefined,
      cons: Array.isArray(item.cons) ? item.cons.map(String).slice(0, 3) : undefined,
      trust_score: trustScore,
      trust_verdict: trustVerdict,
      trust_reason: typeof item.trust_reason === 'string' ? item.trust_reason.trim() : undefined,
      source_note: `Живой поиск (${domain})`,
    });
  }

  const rawReviewsList = Array.isArray(parsed.review_insights) ? parsed.review_insights : [];
  const reviewInsights: ReviewInsight[] = [];
  for (const r of rawReviewsList) {
    const item = r as Record<string, unknown>;
    const url = safeHttpUrl(item.url);
    if (!url) continue;
    let domain = typeof item.domain === 'string' ? item.domain : '';
    if (!domain) {
      try {
        domain = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        domain = 'reviews';
      }
    }
    const authScoreRaw = Number(item.authenticity_score ?? 65);
    const authScore = Number.isFinite(authScoreRaw) ? Math.max(0, Math.min(100, Math.round(authScoreRaw))) : 65;
    const authLevel =
      item.authenticity_level === 'high' ||
      item.authenticity_level === 'medium' ||
      item.authenticity_level === 'low'
        ? item.authenticity_level
        : authScore >= 72
          ? 'high'
          : authScore >= 45
            ? 'medium'
            : 'low';

    reviewInsights.push({
      source_name:
        typeof item.source_name === 'string' && item.source_name.trim()
          ? item.source_name.trim()
          : domain,
      domain,
      url,
      rating_text: typeof item.rating_text === 'string' ? item.rating_text : 'Оценка не указана',
      summary: typeof item.summary === 'string' ? item.summary : '',
      authenticity_level: authLevel,
      authenticity_score: authScore,
      red_flags: Array.isArray(item.red_flags) ? item.red_flags.map(String).slice(0, 4) : [],
      positive_signals: Array.isArray(item.positive_signals)
        ? item.positive_signals.map(String).slice(0, 4)
        : [],
    });
  }

  const rawVerdict = parsed.verdict as Record<string, unknown> | undefined;
  const verdict: VerdictSummary | null = rawVerdict
    ? {
        headline: String(rawVerdict.headline ?? ''),
        best_overall: String(rawVerdict.best_overall ?? ''),
        cheapest_note: String(rawVerdict.cheapest_note ?? ''),
        quality_note: String(rawVerdict.quality_note ?? ''),
        fake_reviews_alert: String(rawVerdict.fake_reviews_alert ?? ''),
        key_takeaways: Array.isArray(rawVerdict.key_takeaways)
          ? rawVerdict.key_takeaways.map(String).slice(0, 5)
          : [],
      }
    : null;

  return {
    offers,
    verdict,
    reviewInsights,
    groundedSources: citations,
    status: {
      marketplace: 'gemini_search',
      label: 'Живой метапоиск Verdikt',
      state: offers.length > 0 ? 'ok' : 'http_error',
      offers_count: offers.length,
      live_offers_count: offers.length,
      latency_ms: latencyMs,
      http_status: 200,
      message: `Найдено ${offers.length} реальных предложений, ${reviewInsights.length} источников отзывов и ${citations.length} проверенных ссылок.`,
      checked_at: checkedAt,
      endpoint_hint: 'Google Search Grounding + анализ отзывов',
      proxy_used: false,
    },
  };
}

export async function analyzeReviewText(params: {
  text: string;
  productContext?: string;
}): Promise<ReviewCheckResult> {
  const ai = getAiClient();

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Ты — эксперт по выявлению заказных и накрученных отзывов на маркетплейсах, отзовиках и картах. Анализируй строго по фактам в тексте: конкретика эксплуатации, баланс плюсов и минусов, шаблонные рекламные фразы, эмоциональная манипуляция, неестественный стиль. Отвечай на русском языке.',
    input: `${params.productContext ? `Товар / услуга: ${params.productContext}\n` : ''}Текст отзыва для проверки:\n"""\n${params.text.trim()}\n"""`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          fake_probability: {
            type: 'integer',
            description: 'Оценка вероятности накрутки от 0 до 100',
          },
          verdict: {
            type: 'string',
            enum: ['authentic', 'suspicious', 'likely_fake'],
          },
          verdict_label: {
            type: 'string',
            description: 'Короткий вердикт: Вероятно честный / Есть сомнения / Похоже на накрутку',
          },
          summary: { type: 'string' },
          signals: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['red_flag', 'positive', 'neutral'] },
                label: { type: 'string' },
                explanation: { type: 'string' },
              },
              required: ['type', 'label', 'explanation'],
            },
          },
          advice: { type: 'string' },
        },
        required: [
          'fake_probability',
          'verdict',
          'verdict_label',
          'summary',
          'signals',
          'advice',
        ],
      },
    },
  });

  const jsonStr = interaction.output_text?.trim();
  if (!jsonStr) {
    throw new Error('Пустой ответ от анализатора отзывов');
  }
  return JSON.parse(jsonStr) as ReviewCheckResult;
}

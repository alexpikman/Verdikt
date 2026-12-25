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
let geminiCooldownUntil = 0;

export function getGeminiCooldownSecondsLeft(): number {
  const leftMs = geminiCooldownUntil - Date.now();
  return leftMs > 0 ? Math.ceil(leftMs / 1000) : 0;
}

export function buildDeterministicVerdict(params: {
  query: string;
  offers: RawMarketplaceOffer[];
  reviewInsights: ReviewInsight[];
  note?: string;
}): VerdictSummary {
  const priced = params.offers.filter((o) => o.price > 0).sort((a, b) => a.price - b.price);
  const rated = params.offers.filter((o) => o.rating > 0).sort((a, b) => b.rating - a.rating);
  const cheapest = priced[0];
  const bestRated = rated[0];
  const lowTrustReviews = params.reviewInsights.filter((r) => r.authenticity_level === 'low').length;

  const takeaways: string[] = [];
  if (cheapest) {
    takeaways.push(
      `Минимум цены: ${cheapest.price.toLocaleString('ru-RU')} ₽ (${cheapest.platform_name ?? cheapest.marketplace})`,
    );
  }
  if (priced.length >= 2) {
    const maxP = priced[priced.length - 1].price;
    const diff = maxP - cheapest.price;
    if (diff > 0) {
      takeaways.push(`Разброс цен в выдаче: ${diff.toLocaleString('ru-RU')} ₽`);
    }
  }
  const distinctStores = new Set(params.offers.map((o) => o.platform_name ?? o.marketplace));
  if (distinctStores.size > 1) {
    takeaways.unshift(`Охвачено площадок: ${distinctStores.size} (${Array.from(distinctStores).slice(0, 5).join(', ')})`);
  }
  if (params.reviewInsights.length > 0) {
    takeaways.push(`Найдено ${params.reviewInsights.length} реальных страниц отзывов на Отзовике`);
  }

  return {
    headline: cheapest
      ? `Найдено ${params.offers.length} реальных предложений (${distinctStores.size} площ.) по «${params.query}»: минимум от ${cheapest.price.toLocaleString('ru-RU')} ₽.`
      : params.reviewInsights.length > 0
        ? `Найдено ${params.reviewInsights.length} реальных страниц отзывов по «${params.query}» на Отзовике.`
        : `По запросу «${params.query}» прямые источники не вернули предложений.`,
    best_overall: cheapest
      ? `Лучшее прямое предложение по цене: ${cheapest.title} — ${cheapest.price.toLocaleString('ru-RU')} ₽ (${cheapest.platform_name ?? cheapest.marketplace}).`
      : 'Перейдите по реальным ссылкам на Отзовик ниже, чтобы изучить опыт покупателей перед покупкой.',
    cheapest_note: cheapest
      ? `Самая низкая цена: ${cheapest.price.toLocaleString('ru-RU')} ₽${params.note ? ` · ${params.note}` : ''}`
      : 'Цены от прямых магазинов временно ограничены антиботом.',
    quality_note: bestRated
      ? `Самый высокий рейтинг: ${bestRated.rating.toFixed(1)} (${bestRated.reviews_count} отз.) — ${bestRated.title.slice(0, 60)}.`
      : params.reviewInsights.length > 0
        ? `Внешняя репутация собрана с otzovik.com (${params.reviewInsights[0].rating_text}).`
        : 'Оценки появятся после загрузки карточек или повторной попытки.',
    fake_reviews_alert:
      lowTrustReviews > 0
        ? `Обнаружено ${lowTrustReviews} карточек отзывов с малой выборкой или повышенным риском субъективности.`
        : params.reviewInsights.length > 0
          ? 'Внешние отзывы с Отзовика не показывают явных признаков массовой накрутки; проверьте текст конкретного отзыва ниже.'
          : 'Для проверки конкретного текста отзыва вставьте его в анализатор накрутки ниже.',
    key_takeaways: takeaways.slice(0, 4),
  };
}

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
  if (d.includes('dns-shop')) return 'dns';
  if (d.includes('mvideo')) return 'mvideo';
  if (d.includes('citilink')) return 'citilink';
  if (d.includes('avito')) return 'avito';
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
  coverageByMarketplace: Record<string, number>;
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

  if (!process.env.GEMINI_API_KEY) {
    return {
      offers: [],
      verdict: null,
      reviewInsights: [],
      groundedSources: [],
      coverageByMarketplace: {},
      status: {
        marketplace: 'gemini_search',
        label: 'Живой метапоиск (Google Search)',
        state: 'not_configured',
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: 0,
        http_status: null,
        message: 'GEMINI_API_KEY не задан — мультиплощадочный метапоиск отключён.',
        checked_at: checkedAt,
        endpoint_hint: 'google_search grounding (server-side)',
        proxy_used: false,
        started: false,
        response_received: false,
        blocked_by_antibot: false,
        timed_out: false,
        runtime_available: false,
        error_reason: 'Не задан GEMINI_API_KEY в окружении сервера.',
      },
    };
  }

  const ai = getAiClient();

  const marketSources = params.sources.filter((s) => s.source_type !== 'reviews');
  const reviewSources = params.sources.filter((s) => s.source_type === 'reviews');

  const sourceListText = marketSources
    .map((s) => `- ${s.name} (${s.domain})`)
    .join('\n');
  const reviewListText = reviewSources
    .map((s) => `- ${s.name} (${s.domain})`)
    .join('\n');
  const maxOffers = Math.min(16, Math.max(8, params.limit));

  const systemInstruction = `Ты — аналитический движок мультиплощадочного агрегатора Verdikt, который ищет ТОЛЬКО РЕАЛЬНЫЕ предложения, цены, рейтинги и отзывы через Google Search.
СТРОГИЕ ПРАВИЛА:
1. Никогда не выдумывай несуществующие цены, артикулы, ссылки или оценки. Если точная цена не найдена, ставь price: 0 и честно указывай это в price_display.
2. Поле url ОБЯЗАТЕЛЬНО должно быть реальной прямой ссылкой на найденную страницу конкретного магазина (НЕ подменяй ссылки другими площадками и НЕ выдумывай URL). Если реальной ссылки нет — НЕ включай предложение.
3. ОБЯЗАТЕЛЬНАЯ МУЛЬТИПЛОЩАДОЧНОСТЬ:
   - Не ограничивайся Яндекс Маркетом!
   - Проверяй через поиск предложения на ВСЕХ включённых площадках из списка администратора (особенно Wildberries, Ozon, Яндекс Маркет, DNS, М.Видео, Ситилинк), а ТАКЖЕ добавляй другие реальные интернет-магазины, найденные в Google Search (например, restore:, BigGeek, Холодильник.ру, Онлайн Трейд, Технопарк и др.).
   - Старайся вернуть не более 2 предложений от одной площадки, пока не охвачены остальные доступные магазины.
   - Цель — минимум 4–6 РАЗНЫХ площадок в одном ответе (если они реально найдены в поиске).
4. Обязательно ищи независимые отзывы на сайтах-отзовиках (otzovik.com, irecommend.ru, Яндекс Карты, 2GIS и указанных ниже).
5. Оценивай признаки накрутки/фейковых отзывов (подозрительная однородность 5★, расхождение с независимым отзовиком, шаблонные фразы без деталей эксплуатации).
6. Верни СТРОГО один JSON-объект (без лишнего текста вне JSON).`;

  const prompt = `Категория: ${params.category.name} (${params.category.description})
Запрос пользователя: "${params.query}"
Регион / город: ${params.city}

Активные площадки из реестра администратора (обязательно постарайся найти реальные предложения на КАЖДОЙ из них, плюс добавляй другие реальные магазины из Google Search):
${sourceListText || '- Яндекс Маркет, Wildberries, Ozon, DNS, М.Видео, Ситилинк и другие реальные магазины РФ'}

Сайты для проверки реальных отзывов и репутации:
${reviewListText || '- otzovik.com, irecommend.ru, yandex.ru/maps, 2gis.ru'}

Собери до ${maxOffers} реальных актуальных предложений с МАКСИМАЛЬНО РАЗНЫХ площадок (избегай дублей одного и того же магазина; максимум 2 карточки с одной площадки), сравни их цены, сроки, рейтинги и отзывы, найди реальные страницы отзывов и сформируй итоговый вердикт «где лучше и дешевле».

Формат JSON:
{
  "offers": [
    {
      "platform_name": "Точное название магазина из ссылки (Wildberries, Ozon, Яндекс Маркет, DNS, М.Видео, Ситилинк и т.д.)",
      "domain": "точный домен из url (например wildberries.ru, ozon.ru, dns-shop.ru, mvideo.ru, citilink.ru)",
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
      "seller": "Продавец / компания",
      "pros": ["короткий плюс 1", "короткий плюс 2"],
      "cons": ["короткий минус 1"],
      "trust_score": 78,
      "trust_verdict": "high",
      "trust_reason": "Краткое обоснование достоверности отзывов"
    }
  ],
  "review_insights": [
    {
      "source_name": "Отзовик / Irecommend / Яндекс Карты / 2ГИС",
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

  const cooldownLeft = getGeminiCooldownSecondsLeft();
  if (cooldownLeft > 0) {
    throw new Error(`429 Cooldown active: подождите ${cooldownLeft} сек перед повторным обращением к Gemini Search.`);
  }

  let interaction;
  try {
    interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: prompt,
      tools: [{ type: 'google_search' }],
      store: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('rate limit')) {
      geminiCooldownUntil = Date.now() + 60 * 1000;
    }
    throw err;
  }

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
      coverageByMarketplace: {},
      status: {
        marketplace: 'gemini_search',
        label: 'Живой метапоиск (Google Search)',
        state: 'http_error',
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: latencyMs,
        http_status: 200,
        message: 'Не удалось разобрать структурированные предложения из ответа поиска. Попробуйте уточнить запрос.',
        checked_at: checkedAt,
        endpoint_hint: 'google_search grounding (server-side)',
        proxy_used: false,
        started: true,
        response_received: true,
        blocked_by_antibot: false,
        timed_out: false,
        runtime_available: true,
        error_reason: rawText ? 'Некорректный JSON в ответе Gemini Search.' : 'Пустой ответ Gemini Search.',
      },
    };
  }

  const sourceColorByDomain = new Map<string, string>();
  const sourceNameByDomain = new Map<string, string>();
  for (const s of params.sources) {
    const key = s.domain.toLowerCase().replace(/^www\./, '');
    sourceColorByDomain.set(key, s.brand_color);
    sourceNameByDomain.set(key, s.name);
  }

  const rawOffersList = Array.isArray(parsed.offers) ? parsed.offers : [];
  const offers: RawMarketplaceOffer[] = [];
  const coverageByMarketplace: Record<string, number> = {};

  for (let i = 0; i < rawOffersList.length; i += 1) {
    const item = rawOffersList[i] as Record<string, unknown>;
    // NEVER substitute an unrelated citation URL by array index!
    const url = safeHttpUrl(item.url);
    if (!url) continue;

    let domain = '';
    try {
      domain = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      continue;
    }

    // Prefer registry display name when domain matches an admin-configured store
    let registryName: string | undefined;
    let brandColor = sourceColorByDomain.get(domain);
    if (!brandColor) {
      for (const [regDomain, col] of sourceColorByDomain.entries()) {
        if (domain === regDomain || domain.endsWith(`.${regDomain}`) || regDomain.endsWith(`.${domain}`)) {
          brandColor = col;
          registryName = sourceNameByDomain.get(regDomain);
          break;
        }
      }
    } else {
      registryName = sourceNameByDomain.get(domain);
    }

    const platformName =
      registryName ??
      (typeof item.platform_name === 'string' && item.platform_name.trim()
        ? item.platform_name.trim()
        : domain);
    const marketplaceId = mapDomainToMarketplaceId(domain, platformName);
    coverageByMarketplace[marketplaceId] = (coverageByMarketplace[marketplaceId] ?? 0) + 1;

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

  const storeCount = Object.keys(coverageByMarketplace).length;
  const coverageText =
    storeCount > 0
      ? Object.entries(coverageByMarketplace)
          .map(([mp, count]) => `${mp}: ${count}`)
          .join(', ')
      : '';

  return {
    offers,
    verdict,
    reviewInsights,
    groundedSources: citations,
    coverageByMarketplace,
    status: {
      marketplace: 'gemini_search',
      label: 'Живой метапоиск (Google Search)',
      state: offers.length > 0 ? 'ok' : 'http_error',
      offers_count: offers.length,
      live_offers_count: offers.length,
      latency_ms: latencyMs,
      http_status: 200,
      message:
        offers.length > 0
          ? `Найдено ${offers.length} предложений с ${storeCount} площ. (${coverageText}), ${reviewInsights.length} обзоров отзывов и ${citations.length} ссылок.`
          : `Ответ получен, но реальных предложений с валидными URL не найдено (${citations.length} ссылок).`,
      checked_at: checkedAt,
      endpoint_hint: 'Google Search Grounding + анализ отзывов',
      proxy_used: false,
      started: true,
      response_received: true,
      blocked_by_antibot: false,
      timed_out: false,
      runtime_available: true,
      error_reason: offers.length > 0 ? undefined : 'Ответ не содержал карточек с валидными URL магазинов.',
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

import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type {
  AdapterStatus,
  AuditProbeResult,
  CategoryRecord,
  CompareResponse,
  DbStats,
  GroundedSource,
  HistoryPoint,
  HistoryResponse,
  MarketplaceId,
  ParserMode,
  ProductOffer,
  ReviewInsight,
  ScheduledTaskRecord,
  ScoringWeights,
  SearchRun,
  SourceRecord,
  SourceType,
  VerdictSummary,
} from '../shared/types';
import { DEFAULT_SEARCH_SETTINGS, type SearchSettings } from '../shared/settings';
import { rescoreSavedOffers } from './matcher';

const defaultDbPath = path.resolve(process.cwd(), 'data', 'pqmarket.db');
const configuredPath = process.env.PQ_DB_PATH
  ? path.resolve(process.cwd(), process.env.PQ_DB_PATH)
  : defaultDbPath;

const cwdPrefix = process.cwd() + path.sep;
const dbPath = configuredPath.startsWith(cwdPrefix) ? configuredPath : defaultDbPath;

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#005BFF',
    sort_order INTEGER NOT NULL DEFAULT 10,
    is_default INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sources_registry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    domain TEXT NOT NULL,
    category_id TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'marketplace',
    parser_mode TEXT NOT NULL DEFAULT 'gemini_search',
    brand_color TEXT NOT NULL DEFAULT '#005BFF',
    search_url_template TEXT NOT NULL DEFAULT '',
    priority INTEGER NOT NULL DEFAULT 5,
    enabled INTEGER NOT NULL DEFAULT 1,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS search_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    category_id TEXT NOT NULL DEFAULT 'products',
    limit_per_marketplace INTEGER NOT NULL,
    marketplaces_json TEXT NOT NULL,
    adapter_statuses_json TEXT NOT NULL DEFAULT '[]',
    verdict_json TEXT,
    reviews_json TEXT NOT NULL DEFAULT '[]',
    citations_json TEXT NOT NULL DEFAULT '[]',
    dest INTEGER NOT NULL,
    min_similarity REAL NOT NULL,
    allow_mock INTEGER NOT NULL DEFAULT 0,
    w_price REAL NOT NULL,
    w_rating REAL NOT NULL,
    w_delivery REAL NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS offers_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL,
    marketplace TEXT NOT NULL,
    platform_name TEXT,
    brand_color TEXT,
    sku TEXT NOT NULL,
    title TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL,
    old_price REAL,
    price_display TEXT,
    currency TEXT NOT NULL DEFAULT 'RUB',
    rating REAL NOT NULL,
    reviews_count INTEGER NOT NULL,
    delivery_hours INTEGER NOT NULL,
    delivery_text TEXT NOT NULL,
    similarity REAL NOT NULL,
    bayesian_rating REAL NOT NULL,
    norm_price REAL NOT NULL,
    norm_rating REAL NOT NULL,
    norm_delivery REAL NOT NULL,
    score REAL NOT NULL,
    url TEXT NOT NULL,
    reviews_url TEXT,
    image_url TEXT,
    image_big_url TEXT,
    source_note TEXT,
    pros_json TEXT,
    cons_json TEXT,
    trust_score REAL,
    trust_verdict TEXT,
    trust_reason TEXT,
    in_stock INTEGER NOT NULL DEFAULT 1,
    seller TEXT NOT NULL DEFAULT '',
    is_mock INTEGER NOT NULL DEFAULT 0,
    captured_at TEXT NOT NULL,
    FOREIGN KEY (run_id) REFERENCES search_runs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS external_price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    marketplace TEXT NOT NULL,
    sku TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    price REAL NOT NULL,
    UNIQUE (marketplace, sku, captured_at)
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS search_cache (
    cache_key TEXT PRIMARY KEY,
    category_id TEXT NOT NULL,
    query TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scheduled_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id TEXT NOT NULL,
    query TEXT NOT NULL,
    interval_minutes INTEGER NOT NULL DEFAULT 360,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    next_run_at TEXT NOT NULL,
    last_status TEXT NOT NULL DEFAULT 'idle',
    last_offers_count INTEGER NOT NULL DEFAULT 0,
    last_reviews_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    domain TEXT NOT NULL,
    category_id TEXT NOT NULL,
    parser_type TEXT NOT NULL,
    status TEXT NOT NULL,
    http_status INTEGER,
    latency_ms INTEGER NOT NULL,
    details TEXT NOT NULL,
    checked_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_offers_history_sku
    ON offers_history (marketplace, sku, captured_at);
  CREATE INDEX IF NOT EXISTS idx_offers_history_run
    ON offers_history (run_id);
  CREATE INDEX IF NOT EXISTS idx_external_price_history_sku
    ON external_price_history (marketplace, sku, captured_at);
  CREATE INDEX IF NOT EXISTS idx_sources_category
    ON sources_registry (category_id, enabled);
  CREATE INDEX IF NOT EXISTS idx_search_cache_expires
    ON search_cache (expires_at);
  CREATE INDEX IF NOT EXISTS idx_scheduled_due
    ON scheduled_tasks (enabled, next_run_at);
`);

function ensureColumn(table: string, column: string, definition: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (columns.some((col) => col.name === column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return true;
}

// Migrations for existing DBs
const categoryVisibilityAdded = ensureColumn('categories', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
if (categoryVisibilityAdded) db.prepare(`UPDATE categories SET enabled = CASE WHEN id = 'products' THEN 1 ELSE 0 END`).run();
ensureColumn('search_runs', 'category_id', "TEXT NOT NULL DEFAULT 'products'");
ensureColumn('search_runs', 'verdict_json', 'TEXT');
ensureColumn('search_runs', 'reviews_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('search_runs', 'citations_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('offers_history', 'image_url', 'TEXT');
ensureColumn('offers_history', 'image_big_url', 'TEXT');
ensureColumn('offers_history', 'source_note', 'TEXT');
ensureColumn('offers_history', 'platform_name', 'TEXT');
ensureColumn('offers_history', 'brand_color', 'TEXT');
ensureColumn('offers_history', 'price_display', 'TEXT');
ensureColumn('offers_history', 'reviews_url', 'TEXT');
ensureColumn('offers_history', 'pros_json', 'TEXT');
ensureColumn('offers_history', 'cons_json', 'TEXT');
ensureColumn('offers_history', 'trust_score', 'REAL');
ensureColumn('offers_history', 'trust_verdict', 'TEXT');
ensureColumn('offers_history', 'trust_reason', 'TEXT');

export function seedDefaultRegistryIfEmpty() {
  const catCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM categories`).get() as { cnt: number }).cnt;
  if (catCount === 0) {
    const insCat = db.prepare(
      `INSERT INTO categories (id, name, description, accent_color, sort_order, is_default, enabled)
       VALUES (@id, @name, @description, @accent_color, @sort_order, @is_default, @enabled)`,
    );
    const defaultCategories: CategoryRecord[] = [
      {
        id: 'products',
        name: 'Товары',
        description: 'Маркетплейсы, электроника, техника, одежда и проверка отзывов',
        accent_color: '#005BFF',
        sort_order: 1,
        is_default: true,
        enabled: true,
      },
      {
        id: 'services',
        name: 'Услуги',
        description: 'Мастера, ремонт, клининг, медицина, автосервис и репутация',
        accent_color: '#7C3AED',
        sort_order: 2,
        is_default: false,
        enabled: false,
      },
      {
        id: 'real_estate',
        name: 'Недвижимость',
        description: 'Покупка и аренда квартир, домов и коммерческих помещений',
        accent_color: '#0F766E',
        sort_order: 3,
        is_default: false,
        enabled: false,
      },
      {
        id: 'jobs',
        name: 'Работа и фриланс',
        description: 'Вакансии, ставки, работодатели и заказы для исполнителей',
        accent_color: '#EA580C',
        sort_order: 4,
        is_default: false,
        enabled: false,
      },
      {
        id: 'furniture',
        name: 'Мебель',
        description: 'Диваны, кухни, столы, матрасы и отзывы о сборке и качестве',
        accent_color: '#B45309',
        sort_order: 5,
        is_default: false,
        enabled: false,
      },
      {
        id: 'restaurants',
        name: 'Рестораны и кафе',
        description: 'Средний чек, оценки на картах и живые отзывы посетителей',
        accent_color: '#E11D48',
        sort_order: 6,
        is_default: false,
        enabled: false,
      },
    ];
    const tx = db.transaction(() => {
      for (const c of defaultCategories) {
        insCat.run({
          ...c,
          is_default: c.is_default ? 1 : 0,
          enabled: c.enabled ? 1 : 0,
        });
      }
    });
    tx();
  }

  const srcCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM sources_registry`).get() as { cnt: number }).cnt;
  if (srcCount === 0) {
    const now = new Date().toISOString();
    const insSrc = db.prepare(
      `INSERT INTO sources_registry (
        name, domain, category_id, source_type, parser_mode,
        brand_color, search_url_template, priority, enabled, notes, created_at
      ) VALUES (
        @name, @domain, @category_id, @source_type, @parser_mode,
        @brand_color, @search_url_template, @priority, 1, @notes, @created_at
      )`,
    );
    const seedSources = [
      // Товары
      { name: 'Wildberries', domain: 'wildberries.ru', category_id: 'products', source_type: 'marketplace', parser_mode: 'wb_direct', brand_color: '#CB11AB', search_url_template: 'https://www.wildberries.ru/catalog/0/search.aspx?search={query}', priority: 10, notes: 'Прямой парсер карточек wbbasket.ru + живой поиск' },
      { name: 'Ozon', domain: 'ozon.ru', category_id: 'products', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#005BFF', search_url_template: 'https://www.ozon.ru/search/?text={query}', priority: 10, notes: 'Поиск через индекс + Playwright в локальном Python' },
      { name: 'Яндекс Маркет', domain: 'market.yandex.ru', category_id: 'products', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#EAB308', search_url_template: 'https://market.yandex.ru/search?text={query}', priority: 9, notes: 'Сравнение цен и рейтинга' },
      { name: 'DNS', domain: 'dns-shop.ru', category_id: 'products', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#F97316', search_url_template: 'https://www.dns-shop.ru/search/?q={query}', priority: 8, notes: 'Электроника и бытовая техника' },
      { name: 'М.Видео', domain: 'mvideo.ru', category_id: 'products', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#DC2626', search_url_template: 'https://www.mvideo.ru/product-list-page?q={query}', priority: 8, notes: 'Бытовая техника и электроника' },
      { name: 'Ситилинк', domain: 'citilink.ru', category_id: 'products', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#F97316', search_url_template: 'https://www.citilink.ru/search/?text={query}', priority: 8, notes: 'Компьютеры, электроника и техника' },
      { name: 'Авито', domain: 'avito.ru', category_id: 'products', source_type: 'classifier', parser_mode: 'gemini_search', brand_color: '#0EA5E9', search_url_template: 'https://www.avito.ru/?q={query}', priority: 7, notes: 'Новые и б/у предложения' },
      { name: 'Отзовик', domain: 'otzovik.com', category_id: 'products', source_type: 'reviews', parser_mode: 'gemini_search', brand_color: '#16A34A', search_url_template: 'https://otzovik.com/?search_text={query}', priority: 9, notes: 'Независимые отзывы покупателей' },
      { name: 'Irecommend', domain: 'irecommend.ru', category_id: 'products', source_type: 'reviews', parser_mode: 'gemini_search', brand_color: '#DB2777', search_url_template: 'https://irecommend.ru/srch?query={query}', priority: 8, notes: 'Развёрнутые отзывы с фото' },

      // Услуги
      { name: 'Профи.ру', domain: 'profi.ru', category_id: 'services', source_type: 'aggregator', parser_mode: 'gemini_search', brand_color: '#DC2626', search_url_template: 'https://profi.ru/search/?query={query}', priority: 10, notes: 'Специалисты и отзывы клиентов' },
      { name: 'Авито Услуги', domain: 'avito.ru', category_id: 'services', source_type: 'classifier', parser_mode: 'gemini_search', brand_color: '#0EA5E9', search_url_template: 'https://www.avito.ru/?q={query}', priority: 9, notes: 'Частные мастера и компании' },
      { name: 'Яндекс Услуги', domain: 'uslugi.yandex.ru', category_id: 'services', source_type: 'aggregator', parser_mode: 'gemini_search', brand_color: '#EAB308', search_url_template: 'https://uslugi.yandex.ru/search?text={query}', priority: 9, notes: 'Проверенные исполнители' },
      { name: 'Отзовик', domain: 'otzovik.com', category_id: 'services', source_type: 'reviews', parser_mode: 'gemini_search', brand_color: '#16A34A', search_url_template: 'https://otzovik.com/?search_text={query}', priority: 8, notes: 'Проверка репутации сервиса' },

      // Недвижимость
      { name: 'Циан', domain: 'cian.ru', category_id: 'real_estate', source_type: 'aggregator', parser_mode: 'gemini_search', brand_color: '#005BFF', search_url_template: 'https://www.cian.ru/', priority: 10, notes: 'Покупка и аренда недвижимости' },
      { name: 'Авито Недвижимость', domain: 'avito.ru', category_id: 'real_estate', source_type: 'classifier', parser_mode: 'gemini_search', brand_color: '#0EA5E9', search_url_template: 'https://www.avito.ru/rossiya/nedvizhimost?q={query}', priority: 9, notes: 'Собственники и агентства' },
      { name: 'Домклик', domain: 'domclick.ru', category_id: 'real_estate', source_type: 'aggregator', parser_mode: 'gemini_search', brand_color: '#16A34A', search_url_template: 'https://domclick.ru/', priority: 8, notes: 'Вторичное жильё и новостройки' },
      { name: 'Яндекс Недвижимость', domain: 'realty.yandex.ru', category_id: 'real_estate', source_type: 'aggregator', parser_mode: 'gemini_search', brand_color: '#EAB308', search_url_template: 'https://realty.yandex.ru/', priority: 8, notes: 'Аналитика цен за м²' },

      // Работа и фриланс
      { name: 'HeadHunter', domain: 'hh.ru', category_id: 'jobs', source_type: 'aggregator', parser_mode: 'gemini_search', brand_color: '#E11D48', search_url_template: 'https://hh.ru/search/vacancy?text={query}', priority: 10, notes: 'Вакансии и вилки зарплат' },
      { name: 'Хабр Фриланс', domain: 'freelance.habr.com', category_id: 'jobs', source_type: 'aggregator', parser_mode: 'gemini_search', brand_color: '#0284C7', search_url_template: 'https://freelance.habr.com/tasks?q={query}', priority: 9, notes: 'IT и digital заказы' },
      { name: 'Kwork', domain: 'kwork.ru', category_id: 'jobs', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#16A34A', search_url_template: 'https://kwork.ru/search?query={query}', priority: 8, notes: 'Фиксированные цены на фриланс' },
      { name: 'Отзовик (работодатели)', domain: 'otzovik.com', category_id: 'jobs', source_type: 'reviews', parser_mode: 'gemini_search', brand_color: '#7C3AED', search_url_template: 'https://otzovik.com/?search_text={query}', priority: 7, notes: 'Отзывы сотрудников о компаниях' },

      // Мебель
      { name: 'Hoff', domain: 'hoff.ru', category_id: 'furniture', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#DC2626', search_url_template: 'https://hoff.ru/search/?q={query}', priority: 10, notes: 'Крупная мебельная сеть' },
      { name: 'Диван.ру', domain: 'divan.ru', category_id: 'furniture', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#0F766E', search_url_template: 'https://www.divan.ru/search?ProductSearch%5Bname%5D={query}', priority: 9, notes: 'Мягкая и корпусная мебель' },
      { name: 'Ozon Мебель', domain: 'ozon.ru', category_id: 'furniture', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#005BFF', search_url_template: 'https://www.ozon.ru/search/?text={query}', priority: 8, notes: 'Быстрая доставка и отзывы' },
      { name: 'Отзовик', domain: 'otzovik.com', category_id: 'furniture', source_type: 'reviews', parser_mode: 'gemini_search', brand_color: '#16A34A', search_url_template: 'https://otzovik.com/?search_text={query}', priority: 9, notes: 'Отзывы о качестве и сборке' },

      // Рестораны
      { name: 'Яндекс Карты', domain: 'yandex.ru/maps', category_id: 'restaurants', source_type: 'reviews', parser_mode: 'gemini_search', brand_color: '#EAB308', search_url_template: 'https://yandex.ru/maps/?text={query}', priority: 10, notes: 'Рейтинги, средний чек и отзывы' },
      { name: '2ГИС', domain: '2gis.ru', category_id: 'restaurants', source_type: 'reviews', parser_mode: 'gemini_search', brand_color: '#16A34A', search_url_template: 'https://2gis.ru/search/{query}', priority: 10, notes: 'Оценки и живые отзывы гостей' },
      { name: 'Restoclub', domain: 'restoclub.ru', category_id: 'restaurants', source_type: 'aggregator', parser_mode: 'gemini_search', brand_color: '#E11D48', search_url_template: 'https://www.restoclub.ru/search?query={query}', priority: 8, notes: 'Подборки и обзоры ресторанов' },
    ];
    const tx = db.transaction(() => {
      for (const s of seedSources) {
        insSrc.run({ ...s, created_at: now });
      }
    });
    tx();
  }

  // Track schema migrations cleanly
  const migCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM schema_migrations WHERE version = 2`).get() as { cnt: number }).cnt;
  if (migCount === 0) {
    const now = new Date().toISOString();
    db.prepare(`INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (1, 'initial_verdikt_schema', ?)`).run(now);
    db.prepare(`INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (2, 'cache_scheduler_audit_tables', ?)`).run(now);
  }

  // Idempotent migration v3: add M.Video and Citilink to existing products registries without duplicating
  const mig3Count = (db.prepare(`SELECT COUNT(*) AS cnt FROM schema_migrations WHERE version = 3`).get() as { cnt: number }).cnt;
  if (mig3Count === 0) {
    const now = new Date().toISOString();
    const extraProductSources = [
      { name: 'М.Видео', domain: 'mvideo.ru', category_id: 'products', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#DC2626', search_url_template: 'https://www.mvideo.ru/product-list-page?q={query}', priority: 8, notes: 'Бытовая техника и электроника' },
      { name: 'Ситилинк', domain: 'citilink.ru', category_id: 'products', source_type: 'marketplace', parser_mode: 'gemini_search', brand_color: '#F97316', search_url_template: 'https://www.citilink.ru/search/?text={query}', priority: 8, notes: 'Компьютеры, электроника и техника' },
    ];
    const checkExists = db.prepare(
      `SELECT COUNT(*) AS cnt FROM sources_registry WHERE category_id = ? AND LOWER(domain) LIKE ?`,
    );
    const insExtra = db.prepare(
      `INSERT INTO sources_registry (
        name, domain, category_id, source_type, parser_mode,
        brand_color, search_url_template, priority, enabled, notes, created_at
      ) VALUES (
        @name, @domain, @category_id, @source_type, @parser_mode,
        @brand_color, @search_url_template, @priority, 1, @notes, @created_at
      )`,
    );
    const tx = db.transaction(() => {
      for (const s of extraProductSources) {
        const exists = (checkExists.get(s.category_id, `%${s.domain.toLowerCase()}%`) as { cnt: number }).cnt > 0;
        if (!exists) {
          insExtra.run({ ...s, created_at: now });
        }
      }
      db.prepare(`INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (3, 'add_mvideo_citilink_sources', ?)`).run(now);
    });
    tx();
  }

  // Seed default gentle periodic monitoring tasks (zero Gemini quota: direct WB/YM/Otzovik)
  const taskCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM scheduled_tasks`).get() as { cnt: number }).cnt;
  if (taskCount === 0) {
    const nowIso = new Date().toISOString();
    const soonIso = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    const laterIso = new Date(Date.now() + 180 * 60 * 1000).toISOString();
    const insTask = db.prepare(`
      INSERT INTO scheduled_tasks (
        category_id, query, interval_minutes, enabled, next_run_at, last_status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'idle', ?)
    `);
    insTask.run('products', 'наушники', 360, 1, soonIso, nowIso);
    insTask.run('products', '211695539, 208857845', 720, 1, laterIso, nowIso);
    insTask.run('products', 'беспроводная клавиатура', 720, 0, laterIso, nowIso);
  }
}

export function purgeLegacyMockData(): number {
  const tx = db.transaction(() => {
    const delOffers = db.prepare(`DELETE FROM offers_history WHERE is_mock = 1`).run();
    db.prepare(
      `DELETE FROM search_runs
       WHERE allow_mock = 1
          OR (
            id NOT IN (SELECT DISTINCT run_id FROM offers_history)
            AND (reviews_json IS NULL OR reviews_json = '[]' OR reviews_json = '')
          )`,
    ).run();
    return Number(delOffers.changes ?? 0);
  });
  return tx();
}

// --- Categories CRUD ---
export function listCategories(includeDisabled = false): CategoryRecord[] {
  const rows = db
    .prepare(`SELECT * FROM categories ${includeDisabled ? '' : 'WHERE enabled = 1'} ORDER BY sort_order ASC, name ASC`)
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    description: String(r.description ?? ''),
    accent_color: String(r.accent_color ?? '#005BFF'),
    sort_order: Number(r.sort_order ?? 10),
    is_default: Boolean(r.is_default),
    enabled: Boolean(r.enabled),
  }));
}

export function createCategory(input: {
  id: string;
  name: string;
  description?: string;
  accent_color?: string;
}): CategoryRecord {
  const maxSort = (db.prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories`).get() as { m: number }).m;
  const sortOrder = maxSort + 1;
  db.prepare(
    `INSERT INTO categories (id, name, description, accent_color, sort_order, is_default, enabled)
     VALUES (?, ?, ?, ?, ?, 0, 0)`,
  ).run(input.id, input.name, input.description ?? '', input.accent_color ?? '#005BFF', sortOrder);
  return {
    id: input.id,
    name: input.name,
    description: input.description ?? '',
    accent_color: input.accent_color ?? '#005BFF',
    sort_order: sortOrder,
    is_default: false,
    enabled: false,
  };
}

export function updateCategoryVisibility(id: string, enabled: boolean): CategoryRecord | null {
  const info = db.prepare(`UPDATE categories SET enabled = ? WHERE id = ?`).run(enabled ? 1 : 0, id);
  if (info.changes === 0) return null;
  return listCategories(true).find((category) => category.id === id) ?? null;
}

export function deleteCategory(id: string): boolean {
  const row = db.prepare(`SELECT is_default FROM categories WHERE id = ?`).get(id) as
    | { is_default: number }
    | undefined;
  if (!row || row.is_default) return false;
  const info = db.prepare(`DELETE FROM categories WHERE id = ?`).run(id);
  return info.changes > 0;
}

// --- Sources Registry CRUD ---
function rowToSource(r: Record<string, unknown>): SourceRecord {
  return {
    id: Number(r.id),
    name: String(r.name),
    domain: String(r.domain),
    category_id: String(r.category_id),
    source_type: String(r.source_type) as SourceType,
    parser_mode: String(r.parser_mode) as ParserMode,
    brand_color: String(r.brand_color ?? '#005BFF'),
    search_url_template: String(r.search_url_template ?? ''),
    priority: Number(r.priority ?? 5),
    enabled: Boolean(r.enabled),
    notes: String(r.notes ?? ''),
    created_at: String(r.created_at),
  };
}

export function listSources(categoryId?: string): SourceRecord[] {
  const rows = categoryId
    ? (db
        .prepare(
          `SELECT * FROM sources_registry WHERE category_id = ? ORDER BY priority DESC, name ASC`,
        )
        .all(categoryId) as Array<Record<string, unknown>>)
    : (db
        .prepare(`SELECT * FROM sources_registry ORDER BY category_id ASC, priority DESC, name ASC`)
        .all() as Array<Record<string, unknown>>);
  return rows.map(rowToSource);
}

export function createSource(input: {
  name: string;
  domain: string;
  category_id: string;
  source_type: SourceType;
  parser_mode: ParserMode;
  brand_color: string;
  search_url_template: string;
  priority: number;
  enabled: boolean;
  notes: string;
}): SourceRecord {
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO sources_registry (
        name, domain, category_id, source_type, parser_mode,
        brand_color, search_url_template, priority, enabled, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.name,
      input.domain,
      input.category_id,
      input.source_type,
      input.parser_mode,
      input.brand_color,
      input.search_url_template,
      input.priority,
      input.enabled ? 1 : 0,
      input.notes,
      now,
    );
  return {
    id: Number(info.lastInsertRowid),
    ...input,
    created_at: now,
  };
}

export function updateSource(
  id: number,
  patch: Partial<{
    name: string;
    domain: string;
    category_id: string;
    source_type: SourceType;
    parser_mode: ParserMode;
    brand_color: string;
    search_url_template: string;
    priority: number;
    enabled: boolean;
    notes: string;
  }>,
): SourceRecord | null {
  const current = db.prepare(`SELECT * FROM sources_registry WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!current) return null;
  const merged = {
    name: patch.name ?? String(current.name),
    domain: patch.domain ?? String(current.domain),
    category_id: patch.category_id ?? String(current.category_id),
    source_type: patch.source_type ?? String(current.source_type),
    parser_mode: patch.parser_mode ?? String(current.parser_mode),
    brand_color: patch.brand_color ?? String(current.brand_color),
    search_url_template: patch.search_url_template ?? String(current.search_url_template),
    priority: patch.priority ?? Number(current.priority),
    enabled: patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : Number(current.enabled),
    notes: patch.notes ?? String(current.notes),
  };
  db.prepare(
    `UPDATE sources_registry
     SET name = ?, domain = ?, category_id = ?, source_type = ?, parser_mode = ?,
         brand_color = ?, search_url_template = ?, priority = ?, enabled = ?, notes = ?
     WHERE id = ?`,
  ).run(
    merged.name,
    merged.domain,
    merged.category_id,
    merged.source_type,
    merged.parser_mode,
    merged.brand_color,
    merged.search_url_template,
    merged.priority,
    merged.enabled,
    merged.notes,
    id,
  );
  const updated = db.prepare(`SELECT * FROM sources_registry WHERE id = ?`).get(id) as Record<
    string,
    unknown
  >;
  return rowToSource(updated);
}

export function deleteSource(id: number): boolean {
  const info = db.prepare(`DELETE FROM sources_registry WHERE id = ?`).run(id);
  return info.changes > 0;
}

// --- Search Runs & History ---
export interface SaveRunInput {
  query: string;
  categoryId: string;
  limit: number;
  marketplaces: MarketplaceId[];
  adapterStatuses: AdapterStatus[];
  verdict: VerdictSummary | null;
  reviewInsights: ReviewInsight[];
  groundedSources: GroundedSource[];
  dest: number;
  minSimilarity: number;
  weights: ScoringWeights;
  offers: ProductOffer[];
  externalHistory?: Array<{
    marketplace: MarketplaceId;
    sku: string;
    points: Array<{ dt: number; price: number }>;
  }>;
  createdAt?: string;
}

const insertRunStmt = db.prepare(`
  INSERT INTO search_runs (
    query, category_id, limit_per_marketplace, marketplaces_json, adapter_statuses_json,
    verdict_json, reviews_json, citations_json,
    dest, min_similarity, allow_mock, w_price, w_rating, w_delivery, created_at
  ) VALUES (
    @query, @category_id, @limit, @marketplaces_json, @adapter_statuses_json,
    @verdict_json, @reviews_json, @citations_json,
    @dest, @min_similarity, 0, @w_price, @w_rating, @w_delivery, @created_at
  )
`);

const insertOfferStmt = db.prepare(`
  INSERT INTO offers_history (
    run_id, marketplace, platform_name, brand_color, sku, title, brand,
    price, old_price, price_display, currency, rating, reviews_count,
    delivery_hours, delivery_text, similarity, bayesian_rating,
    norm_price, norm_rating, norm_delivery, score, url, reviews_url,
    image_url, image_big_url, source_note, pros_json, cons_json,
    trust_score, trust_verdict, trust_reason,
    in_stock, seller, is_mock, captured_at
  ) VALUES (
    @run_id, @marketplace, @platform_name, @brand_color, @sku, @title, @brand,
    @price, @old_price, @price_display, @currency, @rating, @reviews_count,
    @delivery_hours, @delivery_text, @similarity, @bayesian_rating,
    @norm_price, @norm_rating, @norm_delivery, @score, @url, @reviews_url,
    @image_url, @image_big_url, @source_note, @pros_json, @cons_json,
    @trust_score, @trust_verdict, @trust_reason,
    @in_stock, @seller, 0, @captured_at
  )
`);

const upsertExternalHistoryStmt = db.prepare(`
  INSERT OR REPLACE INTO external_price_history (marketplace, sku, captured_at, price)
  VALUES (@marketplace, @sku, @captured_at, @price)
`);

export function saveSearchRun(input: SaveRunInput): { runId: number; createdAt: string } {
  const createdAt = input.createdAt ?? new Date().toISOString();

  const transaction = db.transaction((data: SaveRunInput) => {
    const info = insertRunStmt.run({
      query: data.query,
      category_id: data.categoryId,
      limit: data.limit,
      marketplaces_json: JSON.stringify(data.marketplaces),
      adapter_statuses_json: JSON.stringify(data.adapterStatuses),
      verdict_json: data.verdict ? JSON.stringify(data.verdict) : null,
      reviews_json: JSON.stringify(data.reviewInsights),
      citations_json: JSON.stringify(data.groundedSources),
      dest: data.dest,
      min_similarity: data.minSimilarity,
      w_price: data.weights.price,
      w_rating: data.weights.rating,
      w_delivery: data.weights.delivery,
      created_at: createdAt,
    });

    const runId = Number(info.lastInsertRowid);

    for (const offer of data.offers) {
      insertOfferStmt.run({
        run_id: runId,
        marketplace: offer.marketplace,
        platform_name: offer.platform_name ?? null,
        brand_color: offer.brand_color ?? null,
        sku: offer.sku,
        title: offer.title,
        brand: offer.brand,
        price: offer.price,
        old_price: offer.old_price,
        price_display: offer.price_display ?? null,
        currency: offer.currency,
        rating: offer.rating,
        reviews_count: offer.reviews_count,
        delivery_hours: offer.delivery_hours,
        delivery_text: offer.delivery_text,
        similarity: offer.similarity,
        bayesian_rating: offer.bayesian_rating,
        norm_price: offer.norm_price,
        norm_rating: offer.norm_rating,
        norm_delivery: offer.norm_delivery,
        score: offer.score,
        url: offer.url,
        reviews_url: offer.reviews_url ?? null,
        image_url: offer.image_url,
        image_big_url: offer.image_big_url,
        source_note: offer.source_note ?? null,
        pros_json: offer.pros ? JSON.stringify(offer.pros) : null,
        cons_json: offer.cons ? JSON.stringify(offer.cons) : null,
        trust_score: offer.trust_score ?? null,
        trust_verdict: offer.trust_verdict ?? null,
        trust_reason: offer.trust_reason ?? null,
        in_stock: offer.in_stock ? 1 : 0,
        seller: offer.seller,
        captured_at: offer.captured_at || createdAt,
      });
    }

    if (data.externalHistory) {
      for (const entry of data.externalHistory) {
        for (const pt of entry.points) {
          if (!Number.isFinite(pt.dt) || !Number.isFinite(pt.price) || pt.price <= 0) continue;
          upsertExternalHistoryStmt.run({
            marketplace: entry.marketplace,
            sku: entry.sku,
            captured_at: new Date(pt.dt * 1000).toISOString(),
            price: Math.round(pt.price),
          });
        }
      }
    }

    return runId;
  });

  return { runId: transaction(input), createdAt };
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToOffer(row: Record<string, unknown>): ProductOffer {
  return {
    marketplace: String(row.marketplace),
    platform_name: row.platform_name ? String(row.platform_name) : undefined,
    brand_color: row.brand_color ? String(row.brand_color) : undefined,
    sku: String(row.sku),
    title: String(row.title),
    brand: String(row.brand ?? ''),
    price: Number(row.price),
    old_price: row.old_price === null || row.old_price === undefined ? null : Number(row.old_price),
    price_display: row.price_display ? String(row.price_display) : undefined,
    currency: String(row.currency ?? 'RUB'),
    rating: Number(row.rating),
    reviews_count: Number(row.reviews_count),
    delivery_hours: Number(row.delivery_hours),
    delivery_text: String(row.delivery_text),
    url: String(row.url),
    reviews_url: row.reviews_url ? String(row.reviews_url) : null,
    image_url: row.image_url ? String(row.image_url) : null,
    image_big_url: row.image_big_url ? String(row.image_big_url) : null,
    source_note: row.source_note ? String(row.source_note) : undefined,
    pros: parseJsonSafe<string[] | undefined>(row.pros_json, undefined),
    cons: parseJsonSafe<string[] | undefined>(row.cons_json, undefined),
    trust_score: row.trust_score === null || row.trust_score === undefined ? undefined : Number(row.trust_score),
    trust_verdict: row.trust_verdict ? (String(row.trust_verdict) as 'high' | 'medium' | 'low') : undefined,
    trust_reason: row.trust_reason ? String(row.trust_reason) : undefined,
    in_stock: Boolean(row.in_stock),
    seller: String(row.seller ?? ''),
    similarity: Number(row.similarity),
    bayesian_rating: Number(row.bayesian_rating),
    norm_price: Number(row.norm_price),
    norm_rating: Number(row.norm_rating),
    norm_delivery: Number(row.norm_delivery),
    score: Number(row.score),
    captured_at: String(row.captured_at),
  };
}

export function getRecentRuns(limit = 20): SearchRun[] {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = db
    .prepare(
      `
      SELECT
        r.id, r.query, r.category_id, r.limit_per_marketplace, r.marketplaces_json,
        r.dest, r.min_similarity, r.w_price, r.w_rating, r.w_delivery, r.created_at,
        COUNT(o.id) AS offers_count,
        MIN(CASE WHEN o.price > 0 THEN o.price END) AS best_price,
        MAX(o.score) AS top_score,
        (
          SELECT o2.marketplace FROM offers_history o2
          WHERE o2.run_id = r.id ORDER BY o2.score DESC, o2.price ASC LIMIT 1
        ) AS top_marketplace,
        (
          SELECT o2.title FROM offers_history o2
          WHERE o2.run_id = r.id ORDER BY o2.score DESC, o2.price ASC LIMIT 1
        ) AS top_title
      FROM search_runs r
      LEFT JOIN offers_history o ON o.run_id = r.id
      GROUP BY r.id
      ORDER BY r.id DESC
      LIMIT ?
    `,
    )
    .all(safeLimit) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: Number(row.id),
    query: String(row.query),
    category_id: String(row.category_id ?? 'products'),
    limit_per_marketplace: Number(row.limit_per_marketplace),
    marketplaces: parseJsonSafe<MarketplaceId[]>(row.marketplaces_json, []),
    dest: Number(row.dest),
    min_similarity: Number(row.min_similarity),
    weights: {
      price: Number(row.w_price),
      rating: Number(row.w_rating),
      delivery: Number(row.w_delivery),
    },
    offers_count: Number(row.offers_count ?? 0),
    best_price: row.best_price === null ? null : Number(row.best_price),
    top_score: row.top_score === null ? null : Number(row.top_score),
    top_marketplace: row.top_marketplace ? String(row.top_marketplace) : null,
    top_title: row.top_title ? String(row.top_title) : null,
    created_at: String(row.created_at),
  }));
}

export function getRunDetails(runId: number) {
  const runRow = db.prepare(`SELECT * FROM search_runs WHERE id = ?`).get(runId) as
    | Record<string, unknown>
    | undefined;
  if (!runRow) return null;

  const offerRows = db
    .prepare(`SELECT * FROM offers_history WHERE run_id = ? ORDER BY score DESC, price ASC`)
    .all(runId) as Array<Record<string, unknown>>;

  return {
    run_id: Number(runRow.id),
    query: String(runRow.query),
    category_id: String(runRow.category_id ?? 'products'),
    dest: Number(runRow.dest),
    min_similarity: Number(runRow.min_similarity),
    marketplaces: parseJsonSafe<MarketplaceId[]>(runRow.marketplaces_json, []),
    weights_normalized: {
      price: Number(runRow.w_price),
      rating: Number(runRow.w_rating),
      delivery: Number(runRow.w_delivery),
    },
    offers: offerRows.map(rowToOffer),
    adapter_statuses: parseJsonSafe<AdapterStatus[]>(runRow.adapter_statuses_json, []),
    verdict: parseJsonSafe<VerdictSummary | null>(runRow.verdict_json, null),
    review_insights: parseJsonSafe<ReviewInsight[]>(runRow.reviews_json, []),
    grounded_sources: parseJsonSafe<GroundedSource[]>(runRow.citations_json, []),
    created_at: String(runRow.created_at),
  };
}

export function getSkuHistory(marketplace: MarketplaceId, sku: string): HistoryResponse | null {
  const rows = db
    .prepare(
      `SELECT * FROM offers_history WHERE marketplace = ? AND sku = ? ORDER BY captured_at ASC, id ASC`,
    )
    .all(marketplace, sku) as Array<Record<string, unknown>>;

  if (rows.length === 0) return null;

  const extRows = db
    .prepare(
      `SELECT id, captured_at, price FROM external_price_history WHERE marketplace = ? AND sku = ? ORDER BY captured_at ASC`,
    )
    .all(marketplace, sku) as Array<{ id: number; captured_at: string; price: number }>;

  const latest = rows[rows.length - 1];

  const snapshotPoints: HistoryPoint[] = rows.map((row) => ({
    id: Number(row.id),
    run_id: Number(row.run_id),
    price: Number(row.price),
    old_price: row.old_price === null || row.old_price === undefined ? null : Number(row.old_price),
    rating: Number(row.rating),
    reviews_count: Number(row.reviews_count),
    delivery_hours: Number(row.delivery_hours),
    delivery_text: String(row.delivery_text),
    score: Number(row.score),
    similarity: Number(row.similarity),
    source: 'snapshot',
    captured_at: String(row.captured_at),
  }));

  const extPoints: HistoryPoint[] = extRows.map((ext) => ({
    id: -Number(ext.id),
    run_id: 0,
    price: Number(ext.price),
    old_price: null,
    rating: Number(latest.rating),
    reviews_count: Number(latest.reviews_count),
    delivery_hours: Number(latest.delivery_hours),
    delivery_text: String(latest.delivery_text),
    score: Number(latest.score),
    similarity: Number(latest.similarity),
    source: 'wb_cdn',
    captured_at: String(ext.captured_at),
  }));

  const merged = [...extPoints, ...snapshotPoints].sort((a, b) =>
    a.captured_at.localeCompare(b.captured_at),
  );

  const points: HistoryPoint[] = [];
  for (const pt of merged) {
    const prev = points[points.length - 1];
    if (
      prev &&
      prev.captured_at.slice(0, 10) === pt.captured_at.slice(0, 10) &&
      prev.price === pt.price &&
      pt.source === 'snapshot' &&
      prev.source === 'wb_cdn'
    ) {
      points[points.length - 1] = pt;
      continue;
    }
    points.push(pt);
  }

  const prices = points.map((p) => p.price).filter((p) => p > 0);
  const deliveries = points.map((p) => p.delivery_hours);
  const minPrice = prices.length > 0 ? Math.min(...prices) : null;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : null;
  const avgPrice =
    prices.length > 0 ? Number((prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(0)) : null;
  const firstPrice = prices.length > 0 ? prices[0] : 0;
  const latestPrice = prices.length > 0 ? prices[prices.length - 1] : null;
  const deltaPercent =
    firstPrice > 0 && latestPrice !== null
      ? Number((((latestPrice - firstPrice) / firstPrice) * 100).toFixed(1))
      : null;

  return {
    marketplace,
    sku,
    title: String(latest.title),
    brand: String(latest.brand ?? ''),
    url: String(latest.url),
    image_url: latest.image_url ? String(latest.image_url) : null,
    image_big_url: latest.image_big_url ? String(latest.image_big_url) : null,
    currency: String(latest.currency ?? 'RUB'),
    points,
    stats: {
      min_price: minPrice,
      max_price: maxPrice,
      avg_price: avgPrice,
      latest_price: latestPrice,
      delta_percent: deltaPercent,
      min_delivery_hours: Math.min(...deliveries),
      latest_rating: points[points.length - 1].rating,
    },
  };
}

export function rescoreRun(
  runId: number,
  weights: ScoringWeights,
): { runId: number; weightsNormalized: ScoringWeights; offers: ProductOffer[]; updatedCount: number } | null {
  const existing = getRunDetails(runId);
  if (!existing) return null;

  const { rescored, weightsNormalized } = rescoreSavedOffers(existing.offers, weights);

  const tx = db.transaction(() => {
    db.prepare(`UPDATE search_runs SET w_price = ?, w_rating = ?, w_delivery = ? WHERE id = ?`).run(
      weightsNormalized.price,
      weightsNormalized.rating,
      weightsNormalized.delivery,
      runId,
    );
    const updateOfferStmt = db.prepare(`
      UPDATE offers_history
      SET bayesian_rating = ?, norm_price = ?, norm_rating = ?, norm_delivery = ?, score = ?
      WHERE run_id = ? AND marketplace = ? AND sku = ?
    `);
    for (const offer of rescored) {
      updateOfferStmt.run(
        offer.bayesian_rating,
        offer.norm_price,
        offer.norm_rating,
        offer.norm_delivery,
        offer.score,
        runId,
        offer.marketplace,
        offer.sku,
      );
    }
  });
  tx();

  return {
    runId,
    weightsNormalized,
    offers: rescored,
    updatedCount: rescored.length,
  };
}

export function getSearchSettings(): SearchSettings {
  const row = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get('search') as
    | { value_json: string }
    | undefined;
  if (!row) return DEFAULT_SEARCH_SETTINGS;
  try {
    const value = JSON.parse(row.value_json) as Partial<SearchSettings>;
    const weights = value.weights ?? DEFAULT_SEARCH_SETTINGS.weights;
    return {
      dest: Number.isInteger(value.dest) ? Number(value.dest) : DEFAULT_SEARCH_SETTINGS.dest,
      minSimilarity: typeof value.minSimilarity === 'number' ? Math.max(0, Math.min(90, value.minSimilarity)) : DEFAULT_SEARCH_SETTINGS.minSimilarity,
      limit: typeof value.limit === 'number' ? Math.max(4, Math.min(16, Math.round(value.limit))) : DEFAULT_SEARCH_SETTINGS.limit,
      weights: {
        price: typeof weights.price === 'number' ? Math.max(0, Math.min(100, weights.price)) : DEFAULT_SEARCH_SETTINGS.weights.price,
        rating: typeof weights.rating === 'number' ? Math.max(0, Math.min(100, weights.rating)) : DEFAULT_SEARCH_SETTINGS.weights.rating,
        delivery: typeof weights.delivery === 'number' ? Math.max(0, Math.min(100, weights.delivery)) : DEFAULT_SEARCH_SETTINGS.weights.delivery,
      },
    };
  } catch {
    return DEFAULT_SEARCH_SETTINGS;
  }
}

export function saveSearchSettings(settings: SearchSettings): SearchSettings {
  db.prepare(
    'INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  ).run('search', JSON.stringify(settings), new Date().toISOString());
  return getSearchSettings();
}

export interface StoredXraySettings {
  vless_uri: string;
  enabled: boolean;
  auto_start: boolean;
  route_all: boolean;
  local_socks_port: number;
  local_http_port: number;
  updated_at: string;
}

export function getXraySettings(): StoredXraySettings | null {
  const row = db
    .prepare('SELECT value_json, updated_at FROM app_settings WHERE key = ?')
    .get('xray_proxy') as { value_json: string; updated_at: string } | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value_json) as Partial<StoredXraySettings>;
    if (typeof parsed.vless_uri !== 'string' || !parsed.vless_uri.startsWith('vless://')) {
      return null;
    }
    return {
      vless_uri: parsed.vless_uri,
      enabled: Boolean(parsed.enabled),
      auto_start: Boolean(parsed.auto_start),
      route_all: Boolean(parsed.route_all),
      local_socks_port:
        Number.isInteger(parsed.local_socks_port) && Number(parsed.local_socks_port) >= 1024 && Number(parsed.local_socks_port) <= 65535
          ? Number(parsed.local_socks_port)
          : 10808,
      local_http_port:
        Number.isInteger(parsed.local_http_port) && Number(parsed.local_http_port) >= 1024 && Number(parsed.local_http_port) <= 65535
          ? Number(parsed.local_http_port)
          : 10809,
      updated_at: String(row.updated_at),
    };
  } catch {
    return null;
  }
}

export function saveXraySettings(input: Omit<StoredXraySettings, 'updated_at'>): StoredXraySettings {
  const updatedAt = new Date().toISOString();
  const payload: StoredXraySettings = {
    vless_uri: input.vless_uri.trim(),
    enabled: Boolean(input.enabled),
    auto_start: Boolean(input.auto_start),
    route_all: Boolean(input.route_all),
    local_socks_port: Math.max(1024, Math.min(65535, Math.trunc(input.local_socks_port))),
    local_http_port: Math.max(1024, Math.min(65535, Math.trunc(input.local_http_port))),
    updated_at: updatedAt,
  };
  db.prepare(
    'INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  ).run('xray_proxy', JSON.stringify(payload), updatedAt);
  return payload;
}

export function deleteXraySettings(): void {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run('xray_proxy');
}

export function getDbPath(): string {
  return dbPath;
}

// --- Search Cache (prevents burning Gemini 429 quota on repeated queries) ---
export function getCachedSearch(cacheKey: string): CompareResponse | null {
  const row = db
    .prepare(`SELECT payload_json, expires_at FROM search_cache WHERE cache_key = ?`)
    .get(cacheKey) as { payload_json: string; expires_at: string } | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare(`DELETE FROM search_cache WHERE cache_key = ?`).run(cacheKey);
    return null;
  }
  try {
    return JSON.parse(row.payload_json) as CompareResponse;
  } catch {
    return null;
  }
}

export function setCachedSearch(
  cacheKey: string,
  categoryId: string,
  query: string,
  payload: CompareResponse,
  ttlMinutes = 360,
): void {
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlMinutes * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO search_cache (cache_key, category_id, query, payload_json, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       payload_json = excluded.payload_json,
       expires_at = excluded.expires_at,
       created_at = excluded.created_at`,
  ).run(cacheKey, categoryId, query, JSON.stringify(payload), expiresAt, createdAt);
}

export function clearSearchCache(): number {
  const info = db.prepare(`DELETE FROM search_cache`).run();
  return Number(info.changes ?? 0);
}

// --- Scheduled Category Parsing CRUD ---
function rowToScheduledTask(row: Record<string, unknown>): ScheduledTaskRecord {
  return {
    id: Number(row.id),
    category_id: String(row.category_id),
    query: String(row.query),
    interval_minutes: Number(row.interval_minutes),
    enabled: Boolean(row.enabled),
    last_run_at: row.last_run_at ? String(row.last_run_at) : null,
    next_run_at: String(row.next_run_at),
    last_status: String(row.last_status ?? 'idle') as ScheduledTaskRecord['last_status'],
    last_offers_count: Number(row.last_offers_count ?? 0),
    last_reviews_count: Number(row.last_reviews_count ?? 0),
    last_error: row.last_error ? String(row.last_error) : null,
    created_at: String(row.created_at),
  };
}

export function listScheduledTasks(): ScheduledTaskRecord[] {
  const rows = db
    .prepare(`SELECT * FROM scheduled_tasks ORDER BY enabled DESC, id ASC`)
    .all() as Array<Record<string, unknown>>;
  return rows.map(rowToScheduledTask);
}

export function getScheduledTaskById(id: number): ScheduledTaskRecord | null {
  const row = db.prepare(`SELECT * FROM scheduled_tasks WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToScheduledTask(row) : null;
}

export function getDueScheduledTasks(nowIso = new Date().toISOString()): ScheduledTaskRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM scheduled_tasks WHERE enabled = 1 AND last_status != 'running' AND next_run_at <= ? ORDER BY next_run_at ASC LIMIT 3`,
    )
    .all(nowIso) as Array<Record<string, unknown>>;
  return rows.map(rowToScheduledTask);
}

export function createScheduledTask(input: {
  category_id: string;
  query: string;
  interval_minutes: number;
  enabled?: boolean;
}): ScheduledTaskRecord {
  const now = new Date();
  const nextRun = new Date(now.getTime() + 60 * 1000).toISOString();
  const info = db
    .prepare(
      `INSERT INTO scheduled_tasks (
        category_id, query, interval_minutes, enabled, next_run_at, last_status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'idle', ?)`,
    )
    .run(
      input.category_id,
      input.query.trim(),
      Math.max(15, Math.min(10080, Math.round(input.interval_minutes))),
      input.enabled === false ? 0 : 1,
      nextRun,
      now.toISOString(),
    );
  return getScheduledTaskById(Number(info.lastInsertRowid))!;
}

export function updateScheduledTask(
  id: number,
  patch: Partial<{
    query: string;
    interval_minutes: number;
    enabled: boolean;
    category_id: string;
  }>,
): ScheduledTaskRecord | null {
  const current = getScheduledTaskById(id);
  if (!current) return null;
  const interval =
    patch.interval_minutes !== undefined
      ? Math.max(15, Math.min(10080, Math.round(patch.interval_minutes)))
      : current.interval_minutes;
  db.prepare(
    `UPDATE scheduled_tasks
     SET category_id = ?, query = ?, interval_minutes = ?, enabled = ?
     WHERE id = ?`,
  ).run(
    patch.category_id ?? current.category_id,
    patch.query !== undefined ? patch.query.trim() : current.query,
    interval,
    patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : current.enabled ? 1 : 0,
    id,
  );
  return getScheduledTaskById(id);
}

export function markScheduledTaskRunning(id: number): void {
  db.prepare(`UPDATE scheduled_tasks SET last_status = 'running', last_error = NULL WHERE id = ?`).run(id);
}

export function recordScheduledTaskResult(
  id: number,
  result: {
    status: 'ok' | 'partial' | 'error';
    offersCount: number;
    reviewsCount: number;
    error: string | null;
  },
): void {
  const task = getScheduledTaskById(id);
  if (!task) return;
  const now = Date.now();
  const lastRunAt = new Date(now).toISOString();
  const nextRunAt = new Date(now + task.interval_minutes * 60 * 1000).toISOString();
  db.prepare(
    `UPDATE scheduled_tasks
     SET last_run_at = ?, next_run_at = ?, last_status = ?, last_offers_count = ?, last_reviews_count = ?, last_error = ?
     WHERE id = ?`,
  ).run(
    lastRunAt,
    nextRunAt,
    result.status,
    result.offersCount,
    result.reviewsCount,
    result.error,
    id,
  );
}

export function deleteScheduledTask(id: number): boolean {
  const info = db.prepare(`DELETE FROM scheduled_tasks WHERE id = ?`).run(id);
  return info.changes > 0;
}

// --- Audit Logs ---
export function saveAuditLogs(results: AuditProbeResult[]): void {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (
      id, name, domain, category_id, parser_type, status, http_status, latency_ms, details, checked_at
    ) VALUES (
      @id, @name, @domain, @category_id, @parser_type, @status, @http_status, @latency_ms, @details, @checked_at
    )
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      http_status = excluded.http_status,
      latency_ms = excluded.latency_ms,
      details = excluded.details,
      checked_at = excluded.checked_at
  `);
  const tx = db.transaction(() => {
    for (const r of results) stmt.run(r);
  });
  tx();
}

export function getLatestAuditLogs(): AuditProbeResult[] {
  const rows = db
    .prepare(`SELECT * FROM audit_logs ORDER BY category_id ASC, name ASC`)
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    domain: String(r.domain),
    category_id: String(r.category_id),
    parser_type: String(r.parser_type) as AuditProbeResult['parser_type'],
    status: String(r.status) as AuditProbeResult['status'],
    http_status: r.http_status === null || r.http_status === undefined ? null : Number(r.http_status),
    latency_ms: Number(r.latency_ms ?? 0),
    details: String(r.details ?? ''),
    checked_at: String(r.checked_at),
  }));
}

// --- Database Health & WAL Checkpoint ---
function countTable(tableName: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${tableName}`).get() as { cnt: number };
  return Number(row.cnt ?? 0);
}

export function getDatabaseStats(): DbStats {
  const fileSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const walPath = `${dbPath}-wal`;
  const walSize = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
  const journalRow = db.pragma('journal_mode', { simple: true });
  const schemaRow = db
    .prepare(`SELECT COALESCE(MAX(version), 1) AS v FROM schema_migrations`)
    .get() as { v: number };
  const lastRunRow = db
    .prepare(`SELECT created_at FROM search_runs ORDER BY id DESC LIMIT 1`)
    .get() as { created_at: string } | undefined;

  return {
    engine: 'SQLite 3 (better-sqlite3)',
    file_name: path.basename(dbPath),
    file_size_bytes: fileSize,
    wal_size_bytes: walSize,
    journal_mode: String(journalRow ?? 'wal'),
    schema_version: Number(schemaRow.v ?? 1),
    tables: {
      categories: countTable('categories'),
      sources_registry: countTable('sources_registry'),
      search_runs: countTable('search_runs'),
      offers_history: countTable('offers_history'),
      external_price_history: countTable('external_price_history'),
      search_cache: countTable('search_cache'),
      scheduled_tasks: countTable('scheduled_tasks'),
      audit_logs: countTable('audit_logs'),
    },
    last_run_at: lastRunRow?.created_at ?? null,
  };
}

export function checkpointDatabase(): DbStats {
  db.pragma('wal_checkpoint(TRUNCATE)');
  return getDatabaseStats();
}

export interface StoredNetworkSettings {
  mode: 'direct' | 'proxy';
  updated_at: string;
}

export function getNetworkSettings(): StoredNetworkSettings {
  const row = db
    .prepare('SELECT value_json, updated_at FROM app_settings WHERE key = ?')
    .get('network_mode') as { value_json: string; updated_at: string } | undefined;
  if (!row) {
    // Default to proxy only if Xray or SCRAPER_PROXY_URL is explicitly configured; otherwise direct
    const envProxy = Boolean(process.env.SCRAPER_PROXY_URL?.trim());
    const xrayRow = getXraySettings();
    const defaultMode: 'direct' | 'proxy' = envProxy || (xrayRow && xrayRow.enabled) ? 'proxy' : 'direct';
    return { mode: defaultMode, updated_at: '' };
  }
  try {
    const parsed = JSON.parse(row.value_json) as { mode?: unknown };
    return {
      mode: parsed.mode === 'proxy' ? 'proxy' : 'direct',
      updated_at: String(row.updated_at),
    };
  } catch {
    return { mode: 'direct', updated_at: '' };
  }
}

export function saveNetworkSettings(mode: 'direct' | 'proxy'): StoredNetworkSettings {
  const updatedAt = new Date().toISOString();
  const payload: StoredNetworkSettings = { mode: mode === 'proxy' ? 'proxy' : 'direct', updated_at: updatedAt };
  db.prepare(
    'INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  ).run('network_mode', JSON.stringify(payload), updatedAt);
  return payload;
}

export interface StoredGithubSyncSettings {
  repo: string;
  branch: string;
  updated_at: string;
}

const DEFAULT_GITHUB_REPO = process.env.GITHUB_REPO?.trim() || 'alexpikman/Verdikt';
const DEFAULT_GITHUB_BRANCH = process.env.GITHUB_BRANCH?.trim() || 'main';

export function getGithubSyncSettings(): StoredGithubSyncSettings {
  const row = db
    .prepare('SELECT value_json, updated_at FROM app_settings WHERE key = ?')
    .get('github_sync') as { value_json: string; updated_at: string } | undefined;
  if (!row) {
    return { repo: DEFAULT_GITHUB_REPO, branch: DEFAULT_GITHUB_BRANCH, updated_at: '' };
  }
  try {
    const parsed = JSON.parse(row.value_json) as { repo?: unknown; branch?: unknown };
    return {
      repo: typeof parsed.repo === 'string' && parsed.repo.trim() ? parsed.repo.trim() : DEFAULT_GITHUB_REPO,
      branch: typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch.trim() : DEFAULT_GITHUB_BRANCH,
      updated_at: String(row.updated_at),
    };
  } catch {
    return { repo: DEFAULT_GITHUB_REPO, branch: DEFAULT_GITHUB_BRANCH, updated_at: '' };
  }
}

export function saveGithubSyncSettings(input: { repo: string; branch: string }): StoredGithubSyncSettings {
  const updatedAt = new Date().toISOString();
  const payload: StoredGithubSyncSettings = {
    repo: input.repo.trim(),
    branch: input.branch.trim(),
    updated_at: updatedAt,
  };
  db.prepare(
    'INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  ).run('github_sync', JSON.stringify(payload), updatedAt);
  return payload;
}

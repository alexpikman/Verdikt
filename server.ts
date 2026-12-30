import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type {
  AdapterStatus,
  BlueprintFileEntry,
  CompareResponse,
  GroundedSource,
  MarketplaceId,
  RawMarketplaceOffer,
  ReviewInsight,
  VerdictSummary,
} from './shared/types';
import { findRegionByDest } from './shared/regions';
import {
  checkpointDatabase,
  clearSearchCache,
  createCategory,
  createScheduledTask,
  createSource,
  deleteCategory,
  deleteScheduledTask,
  deleteSource,
  deleteXraySettings,
  getCachedSearch,
  getDatabaseStats,
  getDbPath,
  getLatestAuditLogs,
  getNetworkSettings,
  getRecentRuns,
  getRunDetails,
  getSearchSettings,
  getSkuHistory,
  getXraySettings,
  listCategories,
  listScheduledTasks,
  listSources,
  purgeLegacyMockData,
  rescoreRun,
  saveGithubSyncSettings,
  saveNetworkSettings,
  saveSearchRun,
  saveSearchSettings,
  saveXraySettings,
  seedDefaultRegistryIfEmpty,
  setCachedSearch,
  updateCategoryVisibility,
  updateScheduledTask,
  updateSource,
} from './server/db';
import { scoreOffers } from './server/matcher';
import { extractWbSkus, WildberriesAdapter } from './server/adapters/wildberries';
import { OzonAdapter } from './server/adapters/ozon';
import { YandexMarketAdapter } from './server/adapters/yandexMarket';
import { CitilinkAdapter, DnsAdapter, MvideoAdapter } from './server/adapters/retailers';
import { searchOtzovikReviews } from './server/adapters/otzovik';
import { deduplicateOffers, isAllowedImageUrl, normalizeOfferUrl } from './server/adapters/base';
import {
  analyzeReviewText,
  buildDeterministicVerdict,
  getGeminiCooldownSecondsLeft,
  runGroundedMetaSearch,
} from './server/searchEngine';
import { runLiveStoreAudit } from './server/audit';
import { executeScheduledTaskById, startCategoryScheduler, stopCategoryScheduler } from './server/scheduler';
import {
  autoStartXrayIfConfigured,
  getGeneratedXrayConfigText,
  getXraySummary,
  parseVlessUri,
  removeXrayConfigFile,
  startXrayProcess,
  stopXrayProcess,
  testXrayConnection,
} from './server/xray';
import {
  getNetworkSummary,
  resolveEffectiveProxy,
  runNetworkProbes,
} from './server/network';
import {
  checkGithubVersionSync,
  validateGithubBranch,
  validateGithubRepo,
} from './server/version';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '512kb' }));

// Admin authentication: credentials stay in server environment, never in the client bundle or repository.
const ADMIN_COOKIE = 'verdikt_admin';
const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || randomBytes(32).toString('hex');
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function getCookie(req: express.Request, name: string): string | undefined {
  const prefix = name + '=';
  return req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length);
}

function createAdminToken(username: string): string {
  const payload = Buffer.from(JSON.stringify({
    username,
    expiresAt: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS,
  })).toString('base64url');
  const signature = createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
  return payload + '.' + signature;
}

function isAdminRequest(req: express.Request): boolean {
  const token = getCookie(req, ADMIN_COOKIE);
  if (!token) return false;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return false;
  const expected = createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
  if (!constantTimeEqual(signature, expected)) return false;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { username?: string; expiresAt?: number };
    return session.username === ADMIN_USERNAME && typeof session.expiresAt === 'number' && session.expiresAt > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!isAdminRequest(req)) {
    res.status(401).json({ error: 'Требуется вход администратора' });
    return;
  }
  next();
}

app.post('/api/admin/auth/login', (req, res) => {
  if (!ADMIN_PASSWORD) {
    res.status(503).json({ error: 'Пароль администратора не настроен на сервере. Задайте ADMIN_PASSWORD в переменных окружения.' });
    return;
  }
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const attempt = loginAttempts.get(ip);
  if (attempt && attempt.resetAt > now && attempt.count >= 8) {
    res.status(429).json({ error: 'Слишком много попыток входа. Попробуйте через 15 минут.' });
    return;
  }
  if (!attempt || attempt.resetAt <= now) loginAttempts.set(ip, { count: 0, resetAt: now + 15 * 60 * 1000 });
  const body = req.body as { username?: unknown; password?: unknown };
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const salt = process.env.ADMIN_PASSWORD_SALT || 'verdikt-admin-password-v1';
  const usernameOk = constantTimeEqual(username, ADMIN_USERNAME);
  const passwordOk = password.length <= 256 && constantTimeEqual(
    scryptSync(password, salt, 64).toString('hex'),
    scryptSync(ADMIN_PASSWORD, salt, 64).toString('hex'),
  );
  if (!usernameOk || !passwordOk) {
    const current = loginAttempts.get(ip)!;
    current.count += 1;
    res.status(401).json({ error: 'Неверный логин или пароль' });
    return;
  }
  loginAttempts.delete(ip);
  const token = createAdminToken(ADMIN_USERNAME);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ADMIN_SESSION_TTL_SECONDS}${secure}`);
  res.json({ authenticated: true, username: ADMIN_USERNAME });
});

app.post('/api/admin/auth/logout', (_req, res) => {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
  res.json({ authenticated: false });
});

app.get('/api/admin/auth/me', requireAdmin, (_req, res) => {
  res.json({ authenticated: true, username: ADMIN_USERNAME });
});

// All administrative APIs below this point require a valid signed, HttpOnly session cookie.
app.use('/api/admin', requireAdmin);
app.get('/api/admin/settings', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ settings: getSearchSettings() });
});

app.put('/api/admin/settings', (req, res) => {
  const parsed = searchSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные системные настройки', details: parsed.error.flatten() });
    return;
  }
  const settings = saveSearchSettings(parsed.data);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ settings });
});

// --- Admin Xray VLESS Reality (Russia Proxy) ---
const xraySaveSchema = z.object({
  vless_uri: z.string().trim().max(2048).optional(),
  enabled: z.boolean().optional().default(true),
  auto_start: z.boolean().optional().default(true),
  route_all: z.boolean().optional().default(false),
  local_socks_port: z.number().int().min(1024).max(65535).optional().default(10808),
  local_http_port: z.number().int().min(1024).max(65535).optional().default(10809),
});

app.get('/api/admin/xray', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ xray: getXraySummary() });
});

app.put('/api/admin/xray', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const parsed = xraySaveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные параметры Xray', details: parsed.error.flatten() });
    return;
  }

  const existing = getXraySettings();
  const rawUri = parsed.data.vless_uri?.trim() || existing?.vless_uri || process.env.XRAY_VLESS_URI?.trim() || '';
  if (!rawUri) {
    res.status(400).json({ error: 'Вставьте ссылку подключения vless://...' });
    return;
  }
  if (parsed.data.local_socks_port === parsed.data.local_http_port) {
    res.status(400).json({ error: 'Локальные порты SOCKS5 и HTTP должны отличаться.' });
    return;
  }

  try {
    parseVlessUri(rawUri);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Некорректная ссылка vless://' });
    return;
  }

  saveXraySettings({
    vless_uri: rawUri,
    enabled: parsed.data.enabled,
    auto_start: parsed.data.auto_start,
    route_all: parsed.data.route_all,
    local_socks_port: parsed.data.local_socks_port,
    local_http_port: parsed.data.local_http_port,
  });

  res.json({ xray: getXraySummary() });
});

app.delete('/api/admin/xray', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  stopXrayProcess();
  deleteXraySettings();
  removeXrayConfigFile();
  res.json({ xray: getXraySummary() });
});

app.post('/api/admin/xray/start', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const xray = await startXrayProcess();
    res.json({ xray });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'Не удалось запустить Xray',
      xray: getXraySummary(),
    });
  }
});

app.post('/api/admin/xray/stop', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ xray: stopXrayProcess() });
});

app.post('/api/admin/xray/test', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await testXrayConnection();
    res.json({ result, xray: getXraySummary() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Ошибка проверки соединения' });
  }
});

app.get('/api/admin/xray/config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const configText = getGeneratedXrayConfigText();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="xray-config.json"');
    res.send(configText);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Конфигурация Xray не создана' });
  }
});

// --- Admin Network Mode (Direct vs Proxy) & Live Diagnostic Test Probes ---
const networkModeSchema = z.object({
  mode: z.enum(['direct', 'proxy']),
});

const networkTestSchema = z.object({
  mode: z.enum(['current', 'direct', 'proxy']).optional().default('current'),
  probes: z
    .array(
      z.enum([
        'egress_ip',
        'wb_search',
        'wb_sku',
        'ozon_search',
        'yandex_market',
        'otzovik',
        'dns',
        'mvideo',
        'citilink',
      ]),
    )
    .min(1)
    .max(9),
  query: z.string().trim().min(2).max(120).optional().default('наушники'),
  wb_sku: z.string().trim().max(20).optional().default('211695539'),
});

app.get('/api/admin/network', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ network: getNetworkSummary() });
});

app.put('/api/admin/network', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const parsed = networkModeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Выберите режим: direct или proxy' });
    return;
  }
  saveNetworkSettings(parsed.data.mode);
  res.json({ network: getNetworkSummary() });
});

app.post('/api/admin/network/test', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const parsed = networkTestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные параметры тестирования', details: parsed.error.flatten() });
    return;
  }
  const savedSettings = getSearchSettings();
  try {
    const outcome = await runNetworkProbes(
      {
        mode: parsed.data.mode,
        probes: parsed.data.probes,
        query: parsed.data.query,
        wbSku: parsed.data.wb_sku,
        dest: savedSettings.dest,
      },
      {
        wb: wbAdapter,
        ozon: ozonAdapter,
        ym: ymAdapter,
        dns: dnsAdapter,
        mvideo: mvideoAdapter,
        citilink: citilinkAdapter,
        otzovik: searchOtzovikReviews,
      },
    );
    res.json({
      mode_requested: parsed.data.mode,
      route_source: outcome.route.source,
      proxy_target_masked: outcome.route.masked,
      warning: outcome.route.warning,
      results: outcome.results,
      network: getNetworkSummary(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка выполнения тестовых проверок' });
  }
});

// --- Admin GitHub Version Currency & Sync Status ---
const versionConfigSchema = z.object({
  repo: z.string().trim().min(3).max(200),
  branch: z.string().trim().min(1).max(120).optional().default('main'),
});

app.get('/api/admin/version', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const force = req.query.force === '1' || req.query.force === 'true';
  try {
    const status = await checkGithubVersionSync({ force });
    res.json({ version: status });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка проверки версии на GitHub' });
  }
});

app.put('/api/admin/version', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const parsed = versionConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Укажите репозиторий в формате owner/repo' });
    return;
  }
  const cleanRepo = validateGithubRepo(parsed.data.repo);
  const cleanBranch = validateGithubBranch(parsed.data.branch);
  if (!cleanRepo) {
    res.status(400).json({ error: 'Некорректное имя репозитория (ожидается owner/repo)' });
    return;
  }
  if (!cleanBranch) {
    res.status(400).json({ error: 'Некорректное имя ветки GitHub' });
    return;
  }
  saveGithubSyncSettings({ repo: cleanRepo, branch: cleanBranch });
  const status = await checkGithubVersionSync({ force: true, repo: cleanRepo, branch: cleanBranch });
  res.json({ version: status });
});

// --- Admin Live Store Audit, DB Deployment Stats & Periodic Parsing Scheduler ---
const scheduleCreateSchema = z.object({
  category_id: z.string().trim().min(1).max(40),
  query: z.string().trim().min(2).max(200),
  interval_minutes: z.number().int().min(15).max(10080).default(360),
  enabled: z.boolean().optional().default(true),
});

const scheduleUpdateSchema = z.object({
  category_id: z.string().trim().min(1).max(40).optional(),
  query: z.string().trim().min(2).max(200).optional(),
  interval_minutes: z.number().int().min(15).max(10080).optional(),
  enabled: z.boolean().optional(),
});

app.get('/api/admin/audit', (_req, res) => {
  res.json({
    results: getLatestAuditLogs(),
    gemini_cooldown_sec: getGeminiCooldownSecondsLeft(),
    db: getDatabaseStats(),
  });
});

app.post('/api/admin/audit/run', async (_req, res) => {
  try {
    const results = await runLiveStoreAudit();
    res.json({
      results,
      gemini_cooldown_sec: getGeminiCooldownSecondsLeft(),
      db: getDatabaseStats(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка аудита площадок' });
  }
});

app.get('/api/admin/db-stats', (_req, res) => {
  res.json({ db: getDatabaseStats(), gemini_cooldown_sec: getGeminiCooldownSecondsLeft() });
});

app.post('/api/admin/db-checkpoint', (_req, res) => {
  res.json({ db: checkpointDatabase() });
});

app.post('/api/admin/cache/clear', (_req, res) => {
  const cleared = clearSearchCache();
  res.json({ cleared, db: getDatabaseStats() });
});

app.get('/api/admin/schedules', (_req, res) => {
  res.json({ tasks: listScheduledTasks() });
});

app.post('/api/admin/schedules', (req, res) => {
  const parsed = scheduleCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Проверьте параметры задачи', details: parsed.error.flatten() });
    return;
  }
  try {
    const task = createScheduledTask(parsed.data);
    res.status(201).json({ task });
  } catch {
    res.status(400).json({ error: 'Не удалось создать задачу (проверьте выбранную категорию)' });
  }
});

app.patch('/api/admin/schedules/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Некорректный ID задачи' });
    return;
  }
  const parsed = scheduleUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные поля задачи' });
    return;
  }
  const task = updateScheduledTask(id, parsed.data);
  if (!task) {
    res.status(404).json({ error: 'Задача не найдена' });
    return;
  }
  res.json({ task });
});

app.delete('/api/admin/schedules/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Некорректный ID задачи' });
    return;
  }
  const ok = deleteScheduledTask(id);
  if (!ok) {
    res.status(404).json({ error: 'Задача не найдена' });
    return;
  }
  res.json({ deleted: true });
});

app.post('/api/admin/schedules/:id/run', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Некорректный ID задачи' });
    return;
  }
  const outcome = await executeScheduledTaskById(id);
  res.json({ outcome, tasks: listScheduledTasks(), db: getDatabaseStats() });
});

const wbAdapter = new WildberriesAdapter();
const ozonAdapter = new OzonAdapter();
const ymAdapter = new YandexMarketAdapter();
const dnsAdapter = new DnsAdapter();
const mvideoAdapter = new MvideoAdapter();
const citilinkAdapter = new CitilinkAdapter();

const compareSchema = z.object({
  query: z.string().trim().min(2, 'Введите минимум 2 символа, название товара или артикул WB').max(600),
  category_id: z.string().trim().min(1).max(40).optional().default('products'),
  limit: z.number().int().min(1).max(20).optional().default(10),
  marketplaces: z.array(z.string().min(1).max(60)).optional(),
  dest: z.number().int().min(-99999999).max(99999999).optional().default(-1257786),
  weights: z
    .object({
      price: z.number().min(0).max(100),
      rating: z.number().min(0).max(100),
      delivery: z.number().min(0).max(100),
    })
    .optional()
    .default({ price: 50, rating: 30, delivery: 20 }),
  min_similarity: z.number().min(0).max(100).optional().default(20),
});

const rescoreSchema = z.object({
  weights: z.object({
    price: z.number().min(0).max(100),
    rating: z.number().min(0).max(100),
    delivery: z.number().min(0).max(100),
  }),
});

const searchSettingsSchema = z.object({
  dest: z.number().int().min(-99999999).max(99999999),
  minSimilarity: z.number().min(0).max(90),
  limit: z.number().int().min(4).max(16),
  weights: z.object({
    price: z.number().min(0).max(100),
    rating: z.number().min(0).max(100),
    delivery: z.number().min(0).max(100),
  }),
});

const reviewCheckSchema = z.object({
  text: z.string().trim().min(15, 'Вставьте минимум 15 символов текста отзыва').max(5000),
  product_context: z.string().trim().max(200).optional(),
});

const categoryCreateSchema = z.object({
  id: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{2,32}$/, 'ID должен состоять из латинских букв, цифр или _ (2-32 символа)'),
  name: z.string().trim().min(2).max(48),
  description: z.string().trim().max(200).optional().default(''),
  accent_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .default('#005BFF'),
});

const safeUrlTemplate = z
  .string()
  .trim()
  .max(300)
  .refine((val) => {
    if (!val) return true;
    try {
      const sample = val.replaceAll('{query}', 'test');
      const u = new URL(sample);
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Шаблон ссылки должен начинаться с https:// или http://');

const sourceCreateSchema = z.object({
  name: z.string().trim().min(2).max(60),
  domain: z.string().trim().min(3).max(120),
  category_id: z.string().trim().min(1).max(40),
  source_type: z.enum(['marketplace', 'reviews', 'classifier', 'aggregator']).default('marketplace'),
  parser_mode: z.enum(['gemini_search', 'wb_direct', 'playwright', 'http_json', 'api']).default('gemini_search'),
  brand_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#005BFF'),
  search_url_template: safeUrlTemplate.optional().default(''),
  priority: z.number().int().min(1).max(10).optional().default(7),
  enabled: z.boolean().optional().default(true),
  notes: z.string().trim().max(240).optional().default(''),
});

const sourceUpdateSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  domain: z.string().trim().min(3).max(120).optional(),
  category_id: z.string().trim().min(1).max(40).optional(),
  source_type: z.enum(['marketplace', 'reviews', 'classifier', 'aggregator']).optional(),
  parser_mode: z.enum(['gemini_search', 'wb_direct', 'playwright', 'http_json', 'api']).optional(),
  brand_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  search_url_template: safeUrlTemplate.optional(),
  priority: z.number().int().min(1).max(10).optional(),
  enabled: z.boolean().optional(),
  notes: z.string().trim().max(240).optional(),
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', db: path.basename(getDbPath()), mode: 'live_verdikt' });
});

// Safe image proxy strictly allowlisted to official marketplace CDN domains
app.get('/api/image-proxy', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
  if (!rawUrl || !isAllowedImageUrl(rawUrl)) {
    res.status(400).send('Disallowed image host');
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const upstream = await fetch(rawUrl, {
      signal: controller.signal,
      redirect: 'manual',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      res.status(upstream.status === 404 ? 404 : 502).send('Image unavailable');
      return;
    }

    const contentType = upstream.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('image/')) {
      res.status(415).send('Non-image response');
      return;
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  } catch {
    clearTimeout(timer);
    res.status(504).send('Image proxy timeout');
  }
});


function normalizeDomain(value: string): string {
  let domain = value.trim();
  if (domain.startsWith('https://')) domain = domain.slice(8);
  else if (domain.startsWith('http://')) domain = domain.slice(7);
  while (domain.endsWith('/')) domain = domain.slice(0, -1);
  return domain;
}

/* Public read-only registry: expose only enabled sources needed by the search UI. */
app.get('/api/categories', (_req, res) => {
  res.json({ categories: listCategories() });
});

app.get('/api/sources', (req, res) => {
  const cat = typeof req.query.category_id === 'string' && req.query.category_id.trim()
    ? req.query.category_id.trim()
    : undefined;
  res.json({ sources: listSources(cat).filter((source) => source.enabled) });
});

/* Protected administrative registry. */
app.get('/api/admin/categories', (_req, res) => {
  res.json({ categories: listCategories(true) });
});

app.patch('/api/admin/categories/:id', (req, res) => {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Укажите состояние показа категории' }); return; }
  const updated = updateCategoryVisibility(req.params.id, parsed.data.enabled);
  if (!updated) { res.status(404).json({ error: 'Категория не найдена' }); return; }
  res.json({ category: updated });
});

app.post('/api/admin/categories', (req, res) => {
  const parsed = categoryCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные данные категории', details: parsed.error.flatten() });
    return;
  }
  try {
    const created = createCategory(parsed.data);
    res.status(201).json({ category: created });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error && err.message.includes('UNIQUE') ? 'Категория с таким ID уже существует' : 'Ошибка сохранения категории',
    });
  }
});

app.delete('/api/admin/categories/:id', (req, res) => {
  const ok = deleteCategory(req.params.id);
  if (!ok) {
    res.status(400).json({ error: 'Базовую категорию нельзя удалить или она не найдена' });
    return;
  }
  res.json({ deleted: true });
});

app.get('/api/admin/sources', (req, res) => {
  const cat = typeof req.query.category_id === 'string' && req.query.category_id.trim()
    ? req.query.category_id.trim()
    : undefined;
  res.json({ sources: listSources(cat) });
});

app.post('/api/admin/sources', (req, res) => {
  const parsed = sourceCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Проверьте поля площадки', details: parsed.error.flatten() });
    return;
  }
  try {
    const created = createSource({
      name: parsed.data.name,
      domain: normalizeDomain(parsed.data.domain),
      category_id: parsed.data.category_id,
      source_type: parsed.data.source_type,
      parser_mode: parsed.data.parser_mode,
      brand_color: parsed.data.brand_color,
      search_url_template: parsed.data.search_url_template,
      priority: parsed.data.priority,
      enabled: parsed.data.enabled,
      notes: parsed.data.notes,
    });
    res.status(201).json({ source: created });
  } catch {
    res.status(400).json({ error: 'Не удалось добавить площадку (проверьте выбранную категорию)' });
  }
});

app.patch('/api/admin/sources/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Некорректный ID площадки' });
    return;
  }
  const parsed = sourceUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные поля обновления', details: parsed.error.flatten() });
    return;
  }
  const patch = { ...parsed.data };
  if (patch.domain) patch.domain = normalizeDomain(patch.domain);
  const updated = updateSource(id, patch);
  if (!updated) {
    res.status(404).json({ error: 'Площадка не найдена' });
    return;
  }
  res.json({ source: updated });
});

app.delete('/api/admin/sources/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Некорректный ID площадки' });
    return;
  }
  const ok = deleteSource(id);
  if (!ok) {
    res.status(404).json({ error: 'Площадка не найдена' });
    return;
  }
  res.json({ deleted: true });
});

// --- Fake Review Text Analyzer ---
app.post('/api/review-check', async (req, res) => {
  const parsed = reviewCheckSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Вставьте текст отзыва (минимум 15 символов)' });
    return;
  }
  try {
    const result = await analyzeReviewText({
      text: parsed.data.text,
      productContext: parsed.data.product_context,
    });
    res.json(result);
  } catch (err) {
    console.error('Review check error:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Ошибка анализа отзыва',
    });
  }
});

// --- Primary Unified Search & Compare Endpoint ---
app.post('/api/compare', async (req, res) => {
  const parsed = compareSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Ошибка валидации параметров запроса',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const savedSettings = getSearchSettings();
  const input = {
    ...parsed.data,
    dest: savedSettings.dest,
    min_similarity: savedSettings.minSimilarity,
    limit: savedSettings.limit,
    weights: savedSettings.weights,
  };
  const categories = listCategories();
  if (!categories.some((category) => category.id === input.category_id)) {
    res.status(400).json({ error: 'Эта категория сейчас скрыта или недоступна для поиска' });
    return;
  }
  const category =
    categories.find((c) => c.id === input.category_id) ??
    categories[0] ?? {
      id: 'products',
      name: 'Товары',
      description: 'Маркетплейсы и магазины',
      accent_color: '#005BFF',
      sort_order: 1,
      is_default: true,
      enabled: true,
    };

  const enabledSources = listSources(category.id).filter((s) => s.enabled);
  const cityLabel = findRegionByDest(input.dest)?.city ?? `Россия (dest ${input.dest})`;
  const effectiveRoute = resolveEffectiveProxy();
  const networkMode = getNetworkSettings().mode;
  const internalProxyUrl = effectiveRoute.source === 'xray' ? (effectiveRoute.proxyUrl ?? undefined) : undefined;

  const isDomainEnabled = (needle: string) =>
    enabledSources.some((s) => s.domain.toLowerCase().includes(needle.toLowerCase()));

  const directWbSkus = extractWbSkus(input.query);
  let allOffers: RawMarketplaceOffer[] = [];
  const adapterStatuses: AdapterStatus[] = [];
  let verdict: VerdictSummary | null = null;
  let reviewInsights: ReviewInsight[] = [];
  let groundedSources: GroundedSource[] = [];

  let cacheTtl = 0;
  const enabledDomainsFingerprint = enabledSources
    .map((s) => s.domain.toLowerCase().replace(/^www\./, ''))
    .sort()
    .join(',');
  const cacheKey = `${category.id}::${input.dest}::${enabledDomainsFingerprint}::${input.query.trim().toLowerCase()}`;

  if (directWbSkus.length > 0) {
    // Direct WB SKU / URL mode (100% live from wbbasket.ru CDN with real photos & price-history.json)
    const wbResult = await wbAdapter.search({
      query: input.query,
      limit: input.limit,
      dest: input.dest,
      proxyUrl: networkMode === 'proxy' ? process.env.SCRAPER_PROXY_URL : undefined,
      internalProxyUrl,
      resolvedProxyUrl: effectiveRoute.proxyUrl,
      proxySource: effectiveRoute.source,
      timeoutMs: 6500,
    });
    allOffers = deduplicateOffers(wbResult.offers);
    adapterStatuses.push({ ...wbResult.status, enabled_in_registry: isDomainEnabled('wildberries') });
    if (allOffers.length > 0) {
      const sortedByPrice = [...allOffers]
        .filter((o) => o.price > 0)
        .sort((a, b) => a.price - b.price);
      verdict = {
        headline: `Прямой разбор ${allOffers.length} карточек Wildberries с реальными фото и историей цен.`,
        best_overall:
          sortedByPrice.length > 0
            ? `Самый выгодный вариант по найденной цене: ${sortedByPrice[0].title} (${sortedByPrice[0].price.toLocaleString('ru-RU')} ₽, SKU ${sortedByPrice[0].sku}).`
            : 'Карточки и фотографии загружены; нажмите «История» для просмотра динамики цен.',
        cheapest_note:
          sortedByPrice.length > 0
            ? `Минимум: ${sortedByPrice[0].price.toLocaleString('ru-RU')} ₽.`
            : 'Точная цена не отдана API для выбранного SKU.',
        quality_note: 'Наведите на миниатюру для увеличенного фото карточки или введите текстовый запрос для поиска сразу по всем площадкам и отзовикам.',
        fake_reviews_alert: 'Для автоматической проверки отзывов на накрутку введите название товара текстом — подтянутся Отзовик и Irecommend.',
        key_takeaways: allOffers
          .slice(0, 3)
          .map((o) => `${o.title.slice(0, 56)} — ${o.price > 0 ? `${o.price.toLocaleString('ru-RU')} ₽` : 'цена уточняется'}`),
      };
    }
  } else {
    // 1. Check region- & source-aware SQLite cache first (prevents burning Gemini 429 quota on repeated queries)
    const cached = getCachedSearch(cacheKey);
    if (cached) {
      res.json({
        ...cached,
        adapter_statuses: cached.adapter_statuses.map((s) => ({
          ...s,
          message: `[Из кэша SQLite] ${s.message}`,
        })),
      });
      return;
    }

    // 2. Run ALL enabled direct adapters AND Gemini Google Search Grounding simultaneously in parallel
    let geminiErrorMsg: string | null = null;
    let geminiStatusCode = 502;
    let geminiSucceededWithData = false;
    let groundedCoverage: Record<string, number> = {};
    const cooldownLeft = getGeminiCooldownSecondsLeft();

    const directOffersBucket: RawMarketplaceOffer[] = [];
    const groundedOffersBucket: RawMarketplaceOffer[] = [];
    const parallelTasks: Array<Promise<void>> = [];

    const runDirectOfferAdapter = (
      adapter: { search: (ctx: { query: string; limit: number; dest: number; proxyUrl?: string; internalProxyUrl?: string; resolvedProxyUrl?: string | null; proxySource?: 'xray' | 'env' | 'none'; timeoutMs?: number }) => Promise<{ offers: RawMarketplaceOffer[]; status: AdapterStatus }> },
      timeoutMs: number,
      perAdapterLimit: number,
    ) => {
      parallelTasks.push(
        (async () => {
          const result = await adapter.search({
            query: input.query,
            limit: perAdapterLimit,
            dest: input.dest,
            proxyUrl: networkMode === 'proxy' ? process.env.SCRAPER_PROXY_URL : undefined,
            internalProxyUrl,
            resolvedProxyUrl: effectiveRoute.proxyUrl,
            proxySource: effectiveRoute.source,
            timeoutMs,
          });
          directOffersBucket.push(...result.offers);
          adapterStatuses.push({ ...result.status, enabled_in_registry: true });
        })(),
      );
    };

    const isRetailCategory = category.id === 'products' || category.id === 'furniture';

    if (isDomainEnabled('wildberries') && isRetailCategory) {
      runDirectOfferAdapter(wbAdapter, 5500, Math.min(8, input.limit));
    }
    if (isDomainEnabled('ozon') && isRetailCategory) {
      runDirectOfferAdapter(ozonAdapter, 4500, Math.min(8, input.limit));
    }
    if (isDomainEnabled('market.yandex.ru') && isRetailCategory) {
      runDirectOfferAdapter(ymAdapter, 6500, Math.min(8, input.limit));
    }
    if (isDomainEnabled('dns-shop.ru') && category.id === 'products') {
      runDirectOfferAdapter(dnsAdapter, 4500, Math.min(6, input.limit));
    }
    if (isDomainEnabled('mvideo.ru') && category.id === 'products') {
      runDirectOfferAdapter(mvideoAdapter, 4500, Math.min(6, input.limit));
    }
    if (isDomainEnabled('citilink.ru') && category.id === 'products') {
      runDirectOfferAdapter(citilinkAdapter, 4500, Math.min(6, input.limit));
    }
    if (isDomainEnabled('otzovik')) {
      parallelTasks.push(
        (async () => {
          const otz = await searchOtzovikReviews(input.query, 5, 5500, effectiveRoute.proxyUrl);
          reviewInsights.push(...otz.insights);
          groundedSources.push(...otz.insights.map((r) => ({ url: r.url, title: r.source_name })));
          adapterStatuses.push({ ...otz.status, enabled_in_registry: true });
        })(),
      );
    }

    if (cooldownLeft > 0) {
      geminiStatusCode = 429;
      geminiErrorMsg = `Лимит Gemini Search на паузе (${cooldownLeft} сек). Показаны реальные данные прямых парсеров без квоты.`;
      adapterStatuses.push({
        marketplace: 'gemini_search',
        label: 'Живой метапоиск (Google Search)',
        state: 'antibot_blocked',
        offers_count: 0,
        live_offers_count: 0,
        latency_ms: 0,
        http_status: 429,
        message: geminiErrorMsg,
        checked_at: new Date().toISOString(),
        endpoint_hint: 'Google Search Grounding (cooldown)',
        proxy_used: false,
        started: false,
        response_received: false,
        blocked_by_antibot: true,
        timed_out: false,
        runtime_available: true,
        error_reason: `Пауза квоты 429 (${cooldownLeft} сек).`,
        enabled_in_registry: true,
      });
    } else {
      parallelTasks.push(
        (async () => {
          const geminiStarted = Date.now();
          let timeoutId: NodeJS.Timeout | null = null;
          try {
            const searchPromise = runGroundedMetaSearch({
              query: input.query,
              category,
              city: cityLabel,
              sources: enabledSources,
              limit: Math.max(10, input.limit),
            });
            searchPromise.catch(() => {
              // Swallow late rejection if deadline wins
            });
            const timeoutPromise = new Promise<never>((_, reject) => {
              timeoutId = setTimeout(() => {
                reject(new Error('Таймаут ожидания Gemini Search (14 сек — возможно повтор 429 на стороне API).'));
              }, 14000);
            });
            const webResult = await Promise.race([searchPromise, timeoutPromise]);
            if (timeoutId) clearTimeout(timeoutId);
            groundedOffersBucket.push(...webResult.offers);
            groundedCoverage = webResult.coverageByMarketplace;
            reviewInsights.push(...webResult.reviewInsights);
            groundedSources.push(...webResult.groundedSources);
            if (webResult.verdict) verdict = webResult.verdict;
            adapterStatuses.push({ ...webResult.status, enabled_in_registry: true });
            geminiSucceededWithData = webResult.offers.length > 0 || webResult.reviewInsights.length > 0;
          } catch (err) {
            if (timeoutId) clearTimeout(timeoutId);
            const geminiLatency = Date.now() - geminiStarted;
            const rawMsg = err instanceof Error ? err.message : 'Ошибка живого метапоиска';
            const isTimeout = rawMsg.toLowerCase().includes('таймаут') || rawMsg.toLowerCase().includes('timeout') || rawMsg.toLowerCase().includes('abort');
            const isQuota =
              rawMsg.includes('429') ||
              rawMsg.toLowerCase().includes('quota') ||
              rawMsg.toLowerCase().includes('rate limit');
            geminiStatusCode = isQuota ? 429 : isTimeout ? 504 : 502;
            geminiErrorMsg = isQuota
              ? 'Превышен временный лимит запросов к Gemini Search (429). Прямые парсеры работают независимо от квоты ИИ.'
              : rawMsg;
            adapterStatuses.push({
              marketplace: 'gemini_search',
              label: 'Живой метапоиск (Google Search)',
              state: isQuota ? 'antibot_blocked' : isTimeout ? 'timeout' : 'error',
              offers_count: 0,
              live_offers_count: 0,
              latency_ms: geminiLatency,
              http_status: isTimeout ? null : geminiStatusCode,
              message: geminiErrorMsg,
              checked_at: new Date().toISOString(),
              endpoint_hint: 'Google Search Grounding',
              proxy_used: false,
              started: true,
              response_received: false,
              blocked_by_antibot: isQuota,
              timed_out: isTimeout,
              runtime_available: true,
              error_reason: geminiErrorMsg,
              enabled_in_registry: true,
            });
          }
        })(),
      );
    }

    // Partial failure resilience: one failing source never aborts others
    await Promise.allSettled(parallelTasks);

    // Annotate direct adapters that were blocked/empty if grounded search found real offers for the same marketplace
    for (let i = 0; i < adapterStatuses.length; i += 1) {
      const st = adapterStatuses[i];
      if (st.marketplace === 'gemini_search' || st.marketplace === 'otzovik') continue;
      const groundedCount = groundedCoverage[st.marketplace] ?? 0;
      if (st.offers_count === 0 && groundedCount > 0) {
        adapterStatuses[i] = {
          ...st,
          offers_count: groundedCount,
          message: `${st.message} Через метапоиск найдено ${groundedCount} предл.`,
        };
      }
    }

    // Deterministic order: gemini_search last, ok sources first
    adapterStatuses.sort((a, b) => {
      if (a.marketplace === 'gemini_search') return 1;
      if (b.marketplace === 'gemini_search') return -1;
      if (a.offers_count !== b.offers_count) return b.offers_count - a.offers_count;
      return a.label.localeCompare(b.label, 'ru');
    });

    // Merge & deduplicate offers (direct live offers first, then grounded offers)
    allOffers = deduplicateOffers([...directOffersBucket, ...groundedOffersBucket]);

    // Deduplicate review insights by normalized URL
    const seenRevUrls = new Set<string>();
    const dedupReviews: ReviewInsight[] = [];
    for (const r of reviewInsights) {
      const key = normalizeOfferUrl(r.url);
      if (!seenRevUrls.has(key)) {
        seenRevUrls.add(key);
        dedupReviews.push(r);
      }
    }
    reviewInsights = dedupReviews;

    // Deduplicate grounded sources by normalized URL
    const seenSrcUrls = new Set<string>();
    const dedupSources: GroundedSource[] = [];
    for (const g of groundedSources) {
      const key = normalizeOfferUrl(g.url);
      if (!seenSrcUrls.has(key)) {
        seenSrcUrls.add(key);
        dedupSources.push(g);
      }
    }
    groundedSources = dedupSources;

    // If neither direct parsers nor Gemini returned any real data, return the honest upstream error
    if (allOffers.length === 0 && reviewInsights.length === 0 && geminiErrorMsg) {
      res.status(geminiStatusCode).json({
        error: `${geminiErrorMsg} Подождите 30–60 секунд или вставьте прямой артикул/ссылку Wildberries (например: 211695539).`,
        adapter_statuses: adapterStatuses,
      });
      return;
    }

    if (!verdict) {
      verdict = buildDeterministicVerdict({
        query: input.query,
        offers: allOffers,
        reviewInsights,
        note: geminiErrorMsg ? 'прямые парсеры (квота ИИ 429)' : undefined,
      });
    }

    // Cache full multi-source grounded results for 6 hours, partial results for 30 minutes; never cache empty
    const distinctStoresCount = new Set(allOffers.map((o) => o.marketplace)).size;
    cacheTtl =
      geminiSucceededWithData && distinctStoresCount >= 2
        ? 360
        : allOffers.length > 0
          ? 30
          : 0;
  }

  const capturedAt = new Date().toISOString();
  const bypassSimilarity = directWbSkus.length > 0 || category.id !== 'products';
  const { scored, filteredOutCount, weightsNormalized } = scoreOffers(
    allOffers,
    input.query,
    input.weights,
    input.min_similarity,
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

  const usedPlatforms = Array.from(new Set(scored.map((o) => o.marketplace)));

  let runId = 0;
  let createdAt = capturedAt;
  if (scored.length > 0 || reviewInsights.length > 0) {
    const saved = saveSearchRun({
      query: input.query,
      categoryId: category.id,
      limit: input.limit,
      marketplaces: usedPlatforms.length > 0 ? usedPlatforms : enabledSources.map((s) => s.domain),
      adapterStatuses,
      verdict,
      reviewInsights,
      groundedSources,
      dest: input.dest,
      minSimilarity: input.min_similarity,
      weights: weightsNormalized,
      offers: scored,
      externalHistory,
      createdAt: capturedAt,
    });
    runId = saved.runId;
    createdAt = saved.createdAt;
  }

  const responsePayload: CompareResponse = {
    run_id: runId,
    query: input.query,
    category_id: category.id,
    dest: input.dest,
    min_similarity: input.min_similarity,
    marketplaces: usedPlatforms,
    weights_normalized: weightsNormalized,
    offers: scored,
    filtered_out_count: filteredOutCount,
    adapter_statuses: adapterStatuses,
    verdict,
    review_insights: reviewInsights,
    grounded_sources: groundedSources,
    created_at: createdAt,
  };

  if (directWbSkus.length === 0 && cacheTtl > 0 && (scored.length > 0 || reviewInsights.length > 0)) {
    setCachedSearch(cacheKey, category.id, input.query.trim(), responsePayload, cacheTtl);
  }

  res.json(responsePayload);
});

app.get('/api/history/:marketplace/:sku', (req, res) => {
  const mp = req.params.marketplace;
  const sku = req.params.sku;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(mp) || !/^[a-zA-Z0-9_.-]{1,80}$/.test(sku)) {
    res.status(400).json({ error: 'Некорректные параметры истории' });
    return;
  }
  const history = getSkuHistory(mp as MarketplaceId, sku);
  if (!history) {
    res.status(404).json({ error: 'История для выбранного предложения не найдена' });
    return;
  }
  res.json(history);
});

app.get('/api/runs', (req, res) => {
  const rawLimit = Number(req.query.limit ?? 20);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(20, Math.floor(rawLimit))) : 20;
  res.json({ runs: getRecentRuns(limit) });
});

app.get('/api/runs/:run_id', (req, res) => {
  const runId = Number(req.params.run_id);
  if (!Number.isInteger(runId) || runId <= 0) {
    res.status(400).json({ error: 'Некорректный run_id' });
    return;
  }
  const details = getRunDetails(runId);
  if (!details) {
    res.status(404).json({ error: 'Запуск не найден' });
    return;
  }
  res.json(details);
});

app.post('/api/admin/rescore/:run_id', (req, res) => {
  const runId = Number(req.params.run_id);
  if (!Number.isInteger(runId) || runId <= 0) {
    res.status(400).json({ error: 'Некорректный run_id' });
    return;
  }
  const parsed = rescoreSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Некорректные веса скоринга' });
    return;
  }
  const updated = rescoreRun(runId, parsed.data.weights);
  if (!updated) {
    res.status(404).json({ error: 'Запуск не найден' });
    return;
  }
  res.json({
    run_id: updated.runId,
    weights_normalized: updated.weightsNormalized,
    offers: updated.offers,
    updated_count: updated.updatedCount,
  });
});

// Serves the standalone Python FastAPI blueprint safely
const BLUEPRINTS_DIR = path.resolve(process.cwd(), 'pq-market-compare');
const ALLOWED_EXT = new Set(['.py', '.txt', '.md', '.html', '.css', '.js']);

function walkBlueprintFiles(dir: string, acc: BlueprintFileEntry[] = []): BlueprintFileEntry[] {
  if (!fs.existsSync(dir)) return acc;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.resolve(dir, entry.name);
    if (!full.startsWith(BLUEPRINTS_DIR + path.sep)) continue;
    if (entry.isDirectory()) {
      walkBlueprintFiles(full, acc);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXT.has(ext)) continue;
      const rel = path.relative(BLUEPRINTS_DIR, full).split(path.sep).join('/');
      const stat = fs.statSync(full);
      const category = rel.startsWith('backend/')
        ? 'backend'
        : rel.startsWith('frontend/')
          ? 'frontend'
          : 'docs';
      acc.push({ path: rel, size: stat.size, category });
    }
  }
  return acc.sort((a, b) => a.path.localeCompare(b.path));
}

app.get('/api/blueprints', requireAdmin, (_req, res) => {
  res.json({ files: walkBlueprintFiles(BLUEPRINTS_DIR) });
});

app.get('/api/blueprints/file', requireAdmin, (req, res) => {
  const relPath = typeof req.query.path === 'string' ? req.query.path : '';
  if (!relPath || relPath.includes('..') || path.isAbsolute(relPath)) {
    res.status(400).json({ error: 'Недопустимый путь файла' });
    return;
  }
  const resolved = path.resolve(BLUEPRINTS_DIR, relPath);
  if (!resolved.startsWith(BLUEPRINTS_DIR + path.sep)) {
    res.status(403).json({ error: 'Доступ запрещён' });
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  if (!ALLOWED_EXT.has(ext) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Файл не найден' });
    return;
  }
  res.json({ path: relPath.split(path.sep).join('/'), content: fs.readFileSync(resolved, 'utf8') });
});

async function startServer() {
  seedDefaultRegistryIfEmpty();
  const purged = purgeLegacyMockData();
  if (purged > 0) {
    console.log(`Purged ${purged} legacy mock offers.`);
  }

  const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Verdikt server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
    startCategoryScheduler();
    const deferTimer = setTimeout(() => {
      autoStartXrayIfConfigured();
    }, 1000);
    if (typeof deferTimer.unref === 'function') deferTimer.unref();
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down Verdikt server...`);
    stopCategoryScheduler();
    stopXrayProcess();
    httpServer.close(() => process.exit(0));
    const forceTimer = setTimeout(() => process.exit(0), 3000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start Verdikt server:', err);
  process.exit(1);
});

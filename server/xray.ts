import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import type { XrayStatusState, XraySummary, XrayTestResult } from '../shared/types';
import { getXraySettings, type StoredXraySettings } from './db';

export interface ParsedVlessUri {
  raw: string;
  uuid: string;
  server: string;
  port: number;
  remark: string;
  encryption: string;
  security: string;
  network: string;
  fingerprint: string;
  publicKey: string;
  shortId: string;
  sni: string;
  spiderX: string;
  flow: string;
  supportMlkem768: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOST_REGEX = /^[a-zA-Z0-9._-]+$/;
const CONFIG_PATH = path.resolve(process.cwd(), 'data', 'xray-config.json');

let xrayProcess: ChildProcess | null = null;
let xrayStartedAt: number | null = null;
let xrayLastError: string | null = null;
let cachedBinaryPath: string | null | undefined;

function maskSecret(value: string, visibleStart = 4, visibleEnd = 4): string {
  if (!value) return '';
  if (value.length <= visibleStart + visibleEnd + 2) return '***';
  return `${value.slice(0, visibleStart)}…${value.slice(-visibleEnd)}`;
}

/**
 * Strictly validates and parses a vless:// Reality/TLS/plain proxy URI without shell evaluation.
 */
export function parseVlessUri(input: string): ParsedVlessUri {
  const trimmed = input.trim();
  if (!trimmed.toLowerCase().startsWith('vless://')) {
    throw new Error('Ссылка должна начинаться с vless://');
  }

  let parsedUrl: URL;
  try {
    // URL parser supports custom schemes cleanly in Node 22+
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error('Некорректный формат ссылки vless://');
  }

  const uuid = decodeURIComponent(parsedUrl.username || '').trim();
  if (!UUID_REGEX.test(uuid)) {
    throw new Error('Некорректный UUID пользователя в ссылке vless://');
  }

  const server = (parsedUrl.hostname || '').replace(/^\[|\]$/g, '').trim();
  if (!server || !HOST_REGEX.test(server) || server.length > 253) {
    throw new Error('Некорректный адрес сервера в ссылке vless://');
  }

  const port = parsedUrl.port ? Number(parsedUrl.port) : 443;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Порт должен быть в диапазоне 1–65535');
  }

  const params = parsedUrl.searchParams;
  const security = (params.get('security') || 'none').toLowerCase();
  if (!['reality', 'tls', 'none'].includes(security)) {
    throw new Error('Поддерживаются режимы security: reality, tls или none');
  }

  const network = (params.get('type') || 'tcp').toLowerCase();
  if (!['tcp', 'ws', 'grpc', 'xhttp', 'httpupgrade'].includes(network)) {
    throw new Error('Неподдерживаемый транспорт type (ожидается tcp/ws/grpc/xhttp)');
  }

  const publicKey = (params.get('pbk') || '').trim();
  if (security === 'reality' && !publicKey) {
    throw new Error('Для security=reality требуется параметр pbk (publicKey)');
  }

  const shortId = (params.get('sid') || '').trim();
  if (shortId && !/^[0-9a-fA-F]{0,16}$/.test(shortId)) {
    throw new Error('Параметр sid (shortId) должен содержать только hex-символы (до 16)');
  }

  let remark = 'RUSSIA-parser';
  if (parsedUrl.hash && parsedUrl.hash.length > 1) {
    try {
      remark = decodeURIComponent(parsedUrl.hash.slice(1)).trim().slice(0, 60) || remark;
    } catch {
      remark = parsedUrl.hash.slice(1).trim().slice(0, 60) || remark;
    }
  }

  const spiderXRaw = params.get('spx') || '/';
  let spiderX = '/';
  try {
    spiderX = decodeURIComponent(spiderXRaw).trim() || '/';
  } catch {
    spiderX = spiderXRaw.trim() || '/';
  }

  const mlkemRaw = (params.get('support-x25519mlkem768') || '').toLowerCase();

  return {
    raw: trimmed,
    uuid,
    server,
    port,
    remark,
    encryption: (params.get('encryption') || 'none').trim() || 'none',
    security,
    network,
    fingerprint: (params.get('fp') || 'chrome').trim().toLowerCase(),
    publicKey,
    shortId,
    sni: (params.get('sni') || '').trim(),
    spiderX,
    flow: (params.get('flow') || '').trim(),
    supportMlkem768: mlkemRaw === 'true' || mlkemRaw === '1',
  };
}

function resolveEffectiveSettings(): { settings: StoredXraySettings; source: 'db' | 'env' } | null {
  const fromDb = getXraySettings();
  if (fromDb) return { settings: fromDb, source: 'db' };

  const fromEnv = process.env.XRAY_VLESS_URI?.trim();
  if (fromEnv && fromEnv.toLowerCase().startsWith('vless://')) {
    return {
      source: 'env',
      settings: {
        vless_uri: fromEnv,
        enabled: true,
        auto_start: true,
        route_all: false,
        local_socks_port: 10808,
        local_http_port: 10809,
        updated_at: new Date().toISOString(),
      },
    };
  }

  return null;
}

export function detectXrayBinary(): string | null {
  if (cachedBinaryPath !== undefined) return cachedBinaryPath;

  const explicit = process.env.XRAY_BIN?.trim();
  if (explicit && fs.existsSync(explicit)) {
    cachedBinaryPath = explicit;
    return explicit;
  }

  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, ['xray'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    const firstLine = out.split(/\r?\n/)[0]?.trim();
    if (firstLine && fs.existsSync(firstLine)) {
      cachedBinaryPath = firstLine;
      return firstLine;
    }
  } catch {
    // binary not in PATH
  }

  for (const candidate of ['/usr/local/bin/xray', '/usr/bin/xray', '/opt/xray/xray']) {
    if (fs.existsSync(candidate)) {
      cachedBinaryPath = candidate;
      return candidate;
    }
  }

  cachedBinaryPath = null;
  return null;
}

/**
 * Generates an official Xray-core JSON configuration with loopback-only inbounds (127.0.0.1).
 */
export function buildXrayConfigJson(
  profile: ParsedVlessUri,
  opts: {
    localSocksPort: number;
    localHttpPort: number;
    routeAll: boolean;
  },
): Record<string, unknown> {
  const streamSettings: Record<string, unknown> = {
    network: profile.network,
    security: profile.security,
  };

  if (profile.security === 'reality') {
    streamSettings.realitySettings = {
      show: false,
      fingerprint: profile.fingerprint || 'firefox',
      serverName: profile.sni,
      publicKey: profile.publicKey,
      shortId: profile.shortId,
      spiderX: profile.spiderX || '/',
    };
  } else if (profile.security === 'tls') {
    streamSettings.tlsSettings = {
      serverName: profile.sni || profile.server,
      fingerprint: profile.fingerprint || 'chrome',
    };
  }

  if (profile.network === 'tcp') {
    streamSettings.tcpSettings = {
      header: { type: 'none' },
    };
  }

  const userObj: Record<string, unknown> = {
    id: profile.uuid,
    encryption: profile.encryption || 'none',
  };
  if (profile.flow) {
    userObj.flow = profile.flow;
  }

  const rules: Array<Record<string, unknown>> = [
    {
      type: 'field',
      ip: ['geoip:private', '127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'],
      outboundTag: 'direct',
    },
  ];

  if (opts.routeAll) {
    rules.push({
      type: 'field',
      network: 'tcp,udp',
      outboundTag: 'russia-proxy',
    });
  } else {
    rules.push({
      type: 'field',
      domain: [
        'domain:wildberries.ru',
        'domain:wb.ru',
        'domain:wbbasket.ru',
        'domain:ozon.ru',
        'domain:ozone.ru',
        'domain:market.yandex.ru',
        'domain:yandex.ru',
        'domain:dns-shop.ru',
        'domain:avito.ru',
        'domain:otzovik.com',
        'domain:irecommend.ru',
        'domain:cian.ru',
        'domain:2gis.ru',
        'domain:profi.ru',
        'domain:hoff.ru',
        'domain:hh.ru',
        'domain:divan.ru',
        'domain:domclick.ru',
        'domain:kwork.ru',
      ],
      outboundTag: 'russia-proxy',
    });
  }

  return {
    log: {
      loglevel: 'warning',
    },
    inbounds: [
      {
        tag: 'socks-in',
        listen: '127.0.0.1',
        port: opts.localSocksPort,
        protocol: 'socks',
        settings: {
          auth: 'noauth',
          udp: true,
        },
        sniffing: {
          enabled: true,
          destOverride: ['http', 'tls'],
        },
      },
      {
        tag: 'http-in',
        listen: '127.0.0.1',
        port: opts.localHttpPort,
        protocol: 'http',
        settings: {
          timeout: 30,
        },
      },
    ],
    outbounds: [
      {
        tag: 'russia-proxy',
        protocol: 'vless',
        settings: {
          vnext: [
            {
              address: profile.server,
              port: profile.port,
              users: [userObj],
            },
          ],
        },
        streamSettings,
      },
      {
        tag: 'direct',
        protocol: 'freedom',
      },
      {
        tag: 'block',
        protocol: 'blackhole',
      },
    ],
    routing: {
      domainStrategy: 'AsIs',
      rules,
    },
  };
}

export function getGeneratedXrayConfigText(): string {
  const effective = resolveEffectiveSettings();
  if (!effective) {
    throw new Error('Прокси Xray ещё не настроен.');
  }
  const profile = parseVlessUri(effective.settings.vless_uri);
  const config = buildXrayConfigJson(profile, {
    localSocksPort: effective.settings.local_socks_port,
    localHttpPort: effective.settings.local_http_port,
    routeAll: effective.settings.route_all,
  });
  return JSON.stringify(config, null, 2);
}

export function getLocalProxyUrlIfRunning(): string | null {
  if (!xrayProcess || xrayProcess.killed) return null;
  const effective = resolveEffectiveSettings();
  if (!effective || !effective.settings.enabled) return null;
  return `http://127.0.0.1:${effective.settings.local_http_port}`;
}

export function getXraySummary(): XraySummary {
  const binaryPath = detectXrayBinary();
  const effective = resolveEffectiveSettings();

  if (!effective) {
    return {
      configured: false,
      source: 'none',
      enabled: false,
      auto_start: false,
      route_all: false,
      local_socks_port: 10808,
      local_http_port: 10809,
      binary_available: Boolean(binaryPath),
      binary_path: binaryPath,
      state: 'unconfigured',
      pid: null,
      uptime_sec: 0,
      last_error: null,
      profile: null,
      updated_at: null,
    };
  }

  let profile: XraySummary['profile'] = null;
  let parseError: string | null = null;
  try {
    const p = parseVlessUri(effective.settings.vless_uri);
    profile = {
      remark: p.remark,
      server: p.server,
      port: p.port,
      uuid_masked: maskSecret(p.uuid, 4, 4),
      encryption: p.encryption,
      security: p.security,
      network: p.network,
      fingerprint: p.fingerprint,
      sni: p.sni,
      public_key_masked: maskSecret(p.publicKey, 6, 4),
      short_id: p.shortId,
      spider_x: p.spiderX,
      flow: p.flow,
      support_x25519mlkem768: p.supportMlkem768,
    };
  } catch (err) {
    parseError = err instanceof Error ? err.message : 'Ошибка разбора vless://';
  }

  const isRunning = Boolean(xrayProcess && !xrayProcess.killed && xrayProcess.exitCode === null);
  let state: XrayStatusState = 'stopped';
  if (parseError || xrayLastError) state = 'error';
  else if (isRunning) state = 'running';
  else if (!binaryPath) state = 'binary_missing';

  return {
    configured: true,
    source: effective.source,
    enabled: effective.settings.enabled,
    auto_start: effective.settings.auto_start,
    route_all: effective.settings.route_all,
    local_socks_port: effective.settings.local_socks_port,
    local_http_port: effective.settings.local_http_port,
    binary_available: Boolean(binaryPath),
    binary_path: binaryPath,
    state,
    pid: isRunning ? (xrayProcess?.pid ?? null) : null,
    uptime_sec: isRunning && xrayStartedAt ? Math.floor((Date.now() - xrayStartedAt) / 1000) : 0,
    last_error: parseError ?? xrayLastError,
    profile,
    updated_at: effective.settings.updated_at,
  };
}

export function stopXrayProcess(): XraySummary {
  if (xrayProcess) {
    try {
      xrayProcess.kill('SIGTERM');
    } catch {
      // ignore already exited
    }
    xrayProcess = null;
    xrayStartedAt = null;
  }
  xrayLastError = null;
  return getXraySummary();
}

export function removeXrayConfigFile(): void {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      fs.unlinkSync(CONFIG_PATH);
    }
  } catch {
    // ignore cleanup failure
  }
}

export async function startXrayProcess(): Promise<XraySummary> {
  const effective = resolveEffectiveSettings();
  if (!effective) {
    throw new Error('Сначала сохраните ссылку vless:// в настройках Xray.');
  }

  const profile = parseVlessUri(effective.settings.vless_uri);
  const binaryPath = detectXrayBinary();
  if (!binaryPath) {
    xrayLastError = null;
    throw new Error(
      'Бинарный файл xray не установлен в этом облачном контейнере. Конфигурация сохранена и проверена: скачайте xray-config.json и запустите Xray на своём сервере/ПК.',
    );
  }

  stopXrayProcess();

  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  const config = buildXrayConfigJson(profile, {
    localSocksPort: effective.settings.local_socks_port,
    localHttpPort: effective.settings.local_http_port,
    routeAll: effective.settings.route_all,
  });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), { mode: 0o600 });

  xrayLastError = null;
  const child = spawn(binaryPath, ['run', '-c', CONFIG_PATH], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  let stderrBuf = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-600);
  });

  child.on('exit', (code) => {
    if (xrayProcess === child) {
      xrayProcess = null;
      xrayStartedAt = null;
      if (code !== 0 && code !== null) {
        xrayLastError = stderrBuf.trim() || `Процесс xray завершился с кодом ${code}.`;
      }
    }
  });

  child.on('error', (err) => {
    if (xrayProcess === child) {
      xrayProcess = null;
      xrayStartedAt = null;
      xrayLastError = err.message;
    }
  });

  xrayProcess = child;
  xrayStartedAt = Date.now();

  // Wait briefly to verify process stayed alive and opened local HTTP port
  await new Promise((resolve) => setTimeout(resolve, 650));
  if (!xrayProcess || xrayProcess.exitCode !== null) {
    throw new Error(xrayLastError || 'Процесс xray не смог запуститься.');
  }

  return getXraySummary();
}

export function autoStartXrayIfConfigured(): void {
  const effective = resolveEffectiveSettings();
  if (!effective || !effective.settings.enabled || !effective.settings.auto_start) return;
  if (!detectXrayBinary()) {
    console.log('Xray config loaded (xray binary not installed in this container; ready for download/remote run).');
    return;
  }
  startXrayProcess()
    .then((sum) => {
      console.log(`Xray Russia proxy started (PID ${sum.pid}, HTTP 127.0.0.1:${sum.local_http_port}).`);
    })
    .catch((err) => {
      console.error('Xray auto-start failed:', err instanceof Error ? err.message : err);
    });
}

function probeTcp(host: string, port: number, timeoutMs = 4500): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, latencyMs: Date.now() - started, message });
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true, `TCP-порт ${host}:${port} открыт и принимает подключения.`));
    socket.on('timeout', () => finish(false, `Таймаут TCP-подключения к ${host}:${port} (${timeoutMs} мс).`));
    socket.on('error', (err) => finish(false, `Ошибка TCP к ${host}:${port}: ${err.message}.`));
  });
}

function probeHttpThroughLocalProxy(
  localHttpPort: number,
  targetUrl: string,
  timeoutMs = 6000,
): Promise<{ status: number; latencyMs: number; body: string }> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const req = http.request({
      host: '127.0.0.1',
      port: localHttpPort,
      method: 'GET',
      path: targetUrl,
      timeout: timeoutMs,
      headers: {
        Host: new URL(targetUrl).host,
        'User-Agent': 'VerdiktXrayProbe/1.0',
      },
    });
    req.on('response', (res) => {
      let body = '';
      res.on('data', (chunk: Buffer) => {
        if (body.length < 2000) body += chunk.toString('utf8');
      });
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          latencyMs: Date.now() - started,
          body,
        });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('Таймаут через локальный Xray HTTP-прокси'));
    });
    req.on('error', reject);
    req.end();
  });
}

export async function testXrayConnection(): Promise<XrayTestResult> {
  const effective = resolveEffectiveSettings();
  if (!effective) {
    throw new Error('Сначала сохраните ссылку vless:// в настройках Xray.');
  }
  const profile = parseVlessUri(effective.settings.vless_uri);
  const tcp = await probeTcp(profile.server, profile.port, 4500);

  let proxyActive = false;
  let proxyHttpStatus: number | null = null;
  let proxyLatencyMs: number | null = null;
  let proxyExitInfo: string | null = null;

  if (xrayProcess && !xrayProcess.killed && xrayProcess.exitCode === null) {
    try {
      const check = await probeHttpThroughLocalProxy(
        effective.settings.local_http_port,
        'http://ip-api.com/json/?fields=query,country,city',
        6000,
      );
      proxyActive = check.status >= 200 && check.status < 400;
      proxyHttpStatus = check.status;
      proxyLatencyMs = check.latencyMs;
      try {
        const info = JSON.parse(check.body) as { query?: string; country?: string; city?: string };
        proxyExitInfo = [info.query, info.country, info.city].filter(Boolean).join(' · ') || null;
      } catch {
        proxyExitInfo = `HTTP ${check.status}`;
      }
    } catch (err) {
      proxyExitInfo = err instanceof Error ? err.message : 'Ошибка запроса через прокси';
    }
  }

  return {
    tcp_reachable: tcp.ok,
    tcp_latency_ms: tcp.latencyMs,
    tcp_message: tcp.message,
    proxy_active: proxyActive,
    proxy_http_status: proxyHttpStatus,
    proxy_latency_ms: proxyLatencyMs,
    proxy_exit_info: proxyExitInfo,
    checked_at: new Date().toISOString(),
  };
}

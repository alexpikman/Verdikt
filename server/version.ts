import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { VersionCommitSummary, VersionSyncStatus } from '../shared/types';
import { getGithubSyncSettings } from './db';

const REPO_RE = /^[a-zA-Z0-9._-]{1,64}\/[a-zA-Z0-9._-]{1,100}$/;
const BRANCH_RE = /^[a-zA-Z0-9._/-]{1,120}$/;
const SHA_RE = /^[0-9a-f]{7,40}$/i;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MIN_FORCE_INTERVAL_MS = 3000;

let cachedResult: { key: string; expiresAt: number; payload: VersionSyncStatus } | null = null;
let lastFetchAt = 0;

export function validateGithubRepo(raw: string): string | null {
  const trimmed = raw.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!REPO_RE.test(trimmed)) return null;
  if (trimmed.includes('..')) return null;
  return trimmed;
}

export function validateGithubBranch(raw: string): string | null {
  const trimmed = raw.trim();
  if (!BRANCH_RE.test(trimmed)) return null;
  if (trimmed.includes('..') || trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.includes('//')) {
    return null;
  }
  return trimmed;
}

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version.trim() : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function readLocalVersionInfo(): VersionSyncStatus['local'] {
  const packageVersion = readPackageVersion();
  const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
  const runtimeMode: 'production' | 'development' = isProd ? 'production' : 'development';

  // 1. Explicit env commit SHA (e.g. from CI/Docker/systemd)
  const envSha = (process.env.VERDIKT_COMMIT_SHA || process.env.APP_COMMIT_SHA || process.env.GIT_COMMIT_SHA || '').trim();
  if (SHA_RE.test(envSha)) {
    return {
      package_version: packageVersion,
      commit_sha: envSha.toLowerCase(),
      short_sha: envSha.slice(0, 7).toLowerCase(),
      commit_date: process.env.VERDIKT_COMMIT_DATE?.trim() || null,
      commit_source: 'env',
      runtime_mode: runtimeMode,
      node_version: process.version,
    };
  }

  // 2. Optional data/version.json file written at deploy time
  try {
    const verFile = path.resolve(process.cwd(), 'data', 'version.json');
    if (fs.existsSync(verFile)) {
      const parsed = JSON.parse(fs.readFileSync(verFile, 'utf8')) as {
        commit_sha?: unknown;
        commit_date?: unknown;
      };
      if (typeof parsed.commit_sha === 'string' && SHA_RE.test(parsed.commit_sha.trim())) {
        const sha = parsed.commit_sha.trim().toLowerCase();
        return {
          package_version: packageVersion,
          commit_sha: sha,
          short_sha: sha.slice(0, 7),
          commit_date: typeof parsed.commit_date === 'string' ? parsed.commit_date.trim() : null,
          commit_source: 'version_file',
          runtime_mode: runtimeMode,
          node_version: process.version,
        };
      }
    }
  } catch {
    // ignore malformed optional version file
  }

  // 3. Local Git checkout (works natively on VPS deployed from GitHub)
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    if (SHA_RE.test(sha)) {
      let commitDate: string | null = null;
      try {
        commitDate = execFileSync('git', ['log', '-1', '--format=%cI'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 2000,
        }).trim() || null;
      } catch {
        commitDate = null;
      }
      return {
        package_version: packageVersion,
        commit_sha: sha.toLowerCase(),
        short_sha: sha.slice(0, 7).toLowerCase(),
        commit_date: commitDate,
        commit_source: 'git',
        runtime_mode: runtimeMode,
        node_version: process.version,
      };
    }
  } catch {
    // Not a git checkout (e.g. cloud preview container)
  }

  return {
    package_version: packageVersion,
    commit_sha: null,
    short_sha: null,
    commit_date: null,
    commit_source: 'unknown',
    runtime_mode: runtimeMode,
    node_version: process.version,
  };
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'VerdiktVersionSync/1.0',
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function safeGithubUrl(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'github.com' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export async function checkGithubVersionSync(opts?: {
  force?: boolean;
  repo?: string;
  branch?: string;
}): Promise<VersionSyncStatus> {
  const saved = getGithubSyncSettings();
  const repo = validateGithubRepo(opts?.repo ?? saved.repo) ?? validateGithubRepo('alexpikman/Verdikt')!;
  const branch = validateGithubBranch(opts?.branch ?? saved.branch) ?? 'main';
  const local = readLocalVersionInfo();
  const tokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());
  const cacheKey = `${repo}::${branch}::${local.commit_sha ?? 'none'}`;
  const now = Date.now();

  if (cachedResult && cachedResult.key === cacheKey && cachedResult.expiresAt > now) {
    if (!opts?.force || now - lastFetchAt < MIN_FORCE_INTERVAL_MS) {
      return { ...cachedResult.payload, cached: true };
    }
  }

  const checkedAt = new Date().toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  lastFetchAt = now;

  try {
    const commitUrl = `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`;
    const commitRes = await fetch(commitUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: githubHeaders(),
    });

    if (!commitRes.ok) {
      clearTimeout(timer);
      const msg =
        commitRes.status === 404
          ? `Репозиторий ${repo} (ветка ${branch}) не найден или приватный. Для приватного репозитория задайте GITHUB_TOKEN на сервере.`
          : commitRes.status === 403 || commitRes.status === 429
            ? `Превышен лимит запросов GitHub API (HTTP ${commitRes.status}). Добавьте GITHUB_TOKEN в окружение сервера или повторите позже.`
            : `GitHub API вернул HTTP ${commitRes.status}.`;
      const errorPayload: VersionSyncStatus = {
        status: 'error',
        repo,
        branch,
        token_configured: tokenConfigured,
        local,
        remote: null,
        comparison: null,
        message: msg,
        checked_at: checkedAt,
        cached: false,
      };
      cachedResult = { key: cacheKey, expiresAt: now + 60 * 1000, payload: errorPayload };
      return errorPayload;
    }

    const commitJson = (await commitRes.json()) as {
      sha?: string;
      html_url?: string;
      commit?: {
        message?: string;
        author?: { name?: string; date?: string };
        committer?: { name?: string; date?: string };
      };
      author?: { login?: string };
    };

    const remoteSha = typeof commitJson.sha === 'string' && SHA_RE.test(commitJson.sha) ? commitJson.sha.toLowerCase() : '';
    if (!remoteSha) {
      clearTimeout(timer);
      return {
        status: 'error',
        repo,
        branch,
        token_configured: tokenConfigured,
        local,
        remote: null,
        comparison: null,
        message: 'GitHub API вернул неожиданный формат коммита.',
        checked_at: checkedAt,
        cached: false,
      };
    }

    const remote: VersionCommitSummary = {
      sha: remoteSha,
      short_sha: remoteSha.slice(0, 7),
      message: String(commitJson.commit?.message ?? '').split(/\r?\n/)[0].slice(0, 140),
      author: String(commitJson.author?.login ?? commitJson.commit?.author?.name ?? 'unknown'),
      date: String(commitJson.commit?.committer?.date ?? commitJson.commit?.author?.date ?? ''),
      url: safeGithubUrl(commitJson.html_url),
    };

    let status: VersionSyncStatus['status'] = 'local_unknown';
    let message = `На GitHub (${repo}@${branch}) последний коммит ${remote.short_sha}. Локальный SHA не найден (загрузите через Git или задайте VERDIKT_COMMIT_SHA).`;
    let comparison: VersionSyncStatus['comparison'] = null;

    if (local.commit_sha) {
      const sameCommit =
        local.commit_sha === remote.sha ||
        remote.sha.startsWith(local.commit_sha) ||
        local.commit_sha.startsWith(remote.sha);

      if (sameCommit) {
        status = 'up_to_date';
        message = `Версия актуальна — совпадает с последним коммитом ${remote.short_sha} в ${repo}@${branch}.`;
        comparison = {
          ahead_by: 0,
          behind_by: 0,
          compare_url: remote.url ?? null,
          recent_commits: [remote],
        };
      } else {
        try {
          const cmpUrl = `https://api.github.com/repos/${repo}/compare/${encodeURIComponent(local.commit_sha)}...${encodeURIComponent(remote.sha)}`;
          const cmpRes = await fetch(cmpUrl, {
            method: 'GET',
            signal: controller.signal,
            headers: githubHeaders(),
          });
          if (cmpRes.ok) {
            const cmp = (await cmpRes.json()) as {
              status?: string;
              ahead_by?: number;
              behind_by?: number;
              html_url?: string;
              commits?: Array<{
                sha?: string;
                html_url?: string;
                commit?: { message?: string; author?: { name?: string; date?: string } };
                author?: { login?: string };
              }>;
            };
            const aheadBy = Number(cmp.ahead_by ?? 0);
            const behindBy = Number(cmp.behind_by ?? 0);
            const recentCommits: VersionCommitSummary[] = Array.isArray(cmp.commits)
              ? cmp.commits
                  .slice(-5)
                  .reverse()
                  .filter((c) => typeof c.sha === 'string' && SHA_RE.test(c.sha))
                  .map((c) => ({
                    sha: c.sha!.toLowerCase(),
                    short_sha: c.sha!.slice(0, 7).toLowerCase(),
                    message: String(c.commit?.message ?? '').split(/\r?\n/)[0].slice(0, 140),
                    author: String(c.author?.login ?? c.commit?.author?.name ?? 'unknown'),
                    date: String(c.commit?.author?.date ?? ''),
                    url: safeGithubUrl(c.html_url),
                  }))
              : [remote];

            comparison = {
              ahead_by: aheadBy,
              behind_by: behindBy,
              compare_url: safeGithubUrl(cmp.html_url) ?? null,
              recent_commits: recentCommits,
            };

            if (aheadBy > 0 && behindBy === 0) {
              status = 'update_available';
              message = `Доступно обновление: сервер отстаёт от ${repo}@${branch} на ${aheadBy} коммит(ов).`;
            } else if (aheadBy > 0 && behindBy > 0) {
              status = 'diverged';
              message = `Ветка разошлась с ${repo}@${branch}: отстаёт на ${aheadBy}, впереди на ${behindBy}.`;
            } else if (aheadBy === 0 && behindBy > 0) {
              status = 'up_to_date';
              message = `Локальная сборка опережает ${repo}@${branch} на ${behindBy} коммит(ов).`;
            } else {
              status = 'up_to_date';
              message = `Версия синхронизирована с ${repo}@${branch}.`;
            }
          } else {
            status = 'update_available';
            message = `Локальный коммит ${local.short_sha} отличается от ${remote.short_sha} на GitHub (compare HTTP ${cmpRes.status}).`;
            comparison = { ahead_by: 0, behind_by: 0, compare_url: null, recent_commits: [remote] };
          }
        } catch {
          status = 'update_available';
          message = `Локальный коммит ${local.short_sha} отличается от ${remote.short_sha} на GitHub.`;
          comparison = { ahead_by: 0, behind_by: 0, compare_url: null, recent_commits: [remote] };
        }
      }
    } else {
      comparison = {
        ahead_by: 0,
        behind_by: 0,
        compare_url: null,
        recent_commits: [remote],
      };
    }

    clearTimeout(timer);
    const payload: VersionSyncStatus = {
      status,
      repo,
      branch,
      token_configured: tokenConfigured,
      local,
      remote,
      comparison,
      message,
      checked_at: checkedAt,
      cached: false,
    };
    cachedResult = { key: cacheKey, expiresAt: now + CACHE_TTL_MS, payload };
    return payload;
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const payload: VersionSyncStatus = {
      status: 'error',
      repo,
      branch,
      token_configured: tokenConfigured,
      local,
      remote: null,
      comparison: null,
      message: isTimeout
        ? 'Таймаут запроса к api.github.com (7 сек).'
        : `Не удалось связаться с GitHub API: ${err instanceof Error ? err.message : 'fetch failed'}.`,
      checked_at: checkedAt,
      cached: false,
    };
    cachedResult = { key: cacheKey, expiresAt: now + 30 * 1000, payload };
    return payload;
  }
}

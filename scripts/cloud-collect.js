#!/usr/bin/env node
/**
 * GitHub Actions 采集脚本（无第三方依赖，Node 20）。
 *
 * 1. 从 data 分支读取上一轮快照（失败则回退到线上 data.json / 仓库种子）
 * 2. 使用 Actions 内置 GITHUB_TOKEN 刷新星标并写入当日快照
 * 3. 写入 web/data.json，供 GitHub Pages 静态站点直接读取
 * 4. 将最新快照以单提交方式写回 data 分支（避免仓库历史膨胀）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify } from '../web/categories.js';

const TOKEN = process.env.GITHUB_TOKEN;
const REPO_ENV = process.env.GITHUB_REPOSITORY || '';
const DATA_BRANCH = process.env.DATA_BRANCH || 'data';
const MAX_TRACKED = 120;
const HISTORY_DAYS = 100;
const UA = 'star-radar-actions/1.0';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(__dirname, '..', 'web', 'data.json');

if (!TOKEN || !REPO_ENV.includes('/')) {
  console.error('[collect] 缺少 GITHUB_TOKEN 或 GITHUB_REPOSITORY');
  process.exit(1);
}

const [owner, repo] = REPO_ENV.split('/');

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function dayOffset(baseIso, days) {
  return new Date(Date.parse(`${baseIso}T00:00:00Z`) - days * 86400000)
    .toISOString()
    .slice(0, 10);
}

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

function mergeHistory(history, today, stars) {
  const map = new Map();
  for (const p of history || []) {
    if (p && p.d && typeof p.s === 'number') map.set(p.d, p);
  }
  map.set(today, { d: today, s: stars, ts: Date.now() });
  const cutoff = dayOffset(today, HISTORY_DAYS);
  return [...map.values()]
    .filter((p) => p.d >= cutoff)
    .sort((a, b) => (a.d < b.d ? -1 : 1));
}

async function ghApi(endpoint, options = {}) {
  const res = await fetch(`https://api.github.com${endpoint}`, {
    ...options,
    headers: {
      'User-Agent': UA,
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${TOKEN}`,
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(options.timeout || 20000)
  });
  if (res.status === 204) return { status: res.status, data: null };
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(`GitHub API ${res.status} ${endpoint}`);
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return { status: res.status, data, headers: res.headers };
}

async function readPrevious() {
  try {
    const { data } = await ghApi(`/repos/${owner}/${repo}/contents/db.json?ref=${DATA_BRANCH}`);
    if (data?.content) {
      const parsed = JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'));
      if (parsed?.repos) {
        console.log(`[collect] 已从 data 分支载入 ${Object.keys(parsed.repos).length} 个项目`);
        return parsed;
      }
    }
  } catch (err) {
    if (err.status !== 404) console.warn('[collect] 读取 data 分支失败:', err.message);
  }

  const pagesBase = repo.toLowerCase() === `${owner.toLowerCase()}.github.io`
    ? `https://${owner.toLowerCase()}.github.io/`
    : `https://${owner.toLowerCase()}.github.io/${repo}/`;
  try {
    const res = await fetch(`${pagesBase}data.json?t=${Date.now()}`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(12000)
    });
    if (res.ok) {
      const parsed = await res.json();
      if (parsed?.repos) {
        console.log(`[collect] 已从线上页面载入 ${Object.keys(parsed.repos).length} 个项目`);
        return parsed;
      }
    }
  } catch {
    /* 首次运行没有线上数据是正常的 */
  }

  if (fs.existsSync(DATA_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (parsed?.repos) {
      console.log(`[collect] 已从仓库种子载入 ${Object.keys(parsed.repos).length} 个项目`);
      return parsed;
    }
  }
  return { meta: { version: 1, source: 'seed', createdAt: new Date().toISOString(), cursor: 0 }, repos: {} };
}

function normalizeRepo(item) {
  const fullName = item.full_name;
  return {
    fullName,
    owner: item.owner?.login || fullName.split('/')[0],
    name: item.name,
    description: item.description || '',
    language: item.language || null,
    topics: item.topics || [],
    stars: item.stargazers_count || 0,
    forks: item.forks_count || 0,
    openIssues: item.open_issues_count || 0,
    createdAt: item.created_at || null,
    pushedAt: item.pushed_at || null,
    license: item.license?.spdx_id || null,
    homepage: item.homepage || null,
    archived: Boolean(item.archived),
    avatar: item.owner?.avatar_url || null,
    url: item.html_url || `https://github.com/${fullName}`
  };
}

async function discover(db) {
  if (Object.keys(db.repos).length >= MAX_TRACKED) return 0;
  const q = `created:>${isoDaysAgo(180)} stars:>300`;
  try {
    const { data } = await ghApi(
      `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=20`
    );
    let added = 0;
    for (const item of data.items || []) {
      if (item.fork || item.archived) continue;
      if (db.repos[item.full_name]) continue;
      if (Object.keys(db.repos).length >= MAX_TRACKED) break;
      const norm = normalizeRepo(item);
      norm.category = classify(norm);
      norm.history = [{ d: dayKey(), s: norm.stars, ts: Date.now() }];
      db.repos[item.full_name] = norm;
      added += 1;
    }
    db.meta.lastDiscoverAt = new Date().toISOString();
    if (added) console.log(`[collect] 发现 ${added} 个新项目`);
    return added;
  } catch (err) {
    console.warn('[collect] 发现失败:', err.message);
    return 0;
  }
}

async function mapLimit(items, limit, fn) {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      await fn(items[current], current);
    }
  });
  await Promise.all(workers);
}

async function main() {
  const db = await readPrevious();
  db.meta = db.meta || {};
  db.repos = db.repos || {};

  if (!db.meta.lastDiscoverAt || Date.now() - Date.parse(db.meta.lastDiscoverAt) > 6 * 3600 * 1000) {
    await discover(db);
  }

  const today = dayKey();
  const repos = Object.values(db.repos);
  let updated = 0;
  let unchanged = 0;
  let failed = 0;
  let limited = false;

  await mapLimit(repos, 5, async (repoItem) => {
    if (limited) return;
    try {
      const headers = {};
      if (repoItem.etag) headers['If-None-Match'] = repoItem.etag;
      const res = await fetch(`https://api.github.com/repos/${repoItem.fullName}`, {
        headers: {
          'User-Agent': UA,
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${TOKEN}`,
          ...headers
        },
        signal: AbortSignal.timeout(15000)
      });
      if (res.status === 304) {
        repoItem.history = mergeHistory(repoItem.history, today, repoItem.stars);
        unchanged += 1;
        return;
      }
      if (res.status === 403 || res.status === 429) {
        limited = true;
        return;
      }
      if (!res.ok) {
        failed += 1;
        return;
      }
      const item = await res.json();
      const norm = normalizeRepo(item);
      repoItem.stars = norm.stars;
      repoItem.forks = norm.forks;
      repoItem.openIssues = norm.openIssues;
      repoItem.description = norm.description || repoItem.description;
      repoItem.topics = norm.topics.length ? norm.topics : repoItem.topics;
      repoItem.language = norm.language || repoItem.language;
      repoItem.pushedAt = norm.pushedAt;
      repoItem.homepage = norm.homepage || repoItem.homepage;
      repoItem.license = norm.license || repoItem.license;
      repoItem.avatar = norm.avatar || repoItem.avatar;
      repoItem.etag = res.headers.get('etag') || repoItem.etag;
      repoItem.history = mergeHistory(repoItem.history, today, norm.stars);
      updated += 1;
    } catch {
      failed += 1;
    }
  });

  const nowIso = new Date().toISOString();
  db.meta.lastCollectAt = nowIso;
  db.meta.updatedAt = nowIso;
  db.meta.source = 'live';
  db.meta.tracked = Object.keys(db.repos).length;
  db.meta.notes = limited
    ? `GitHub API 限额：本轮更新 ${updated} 个，其余将在下轮继续`
    : `本轮更新 ${updated} 个，未变化 ${unchanged} 个${failed ? `，失败 ${failed}` : ''}`;

  fs.writeFileSync(DATA_FILE, JSON.stringify(db));
  console.log(`[collect] 已写入 web/data.json（${Object.keys(db.repos).length} 个项目）`);
  console.log(`[collect] updated=${updated} unchanged=${unchanged} failed=${failed} limited=${limited}`);

  await pushDataBranch(db);
}

async function pushDataBranch(db) {
  try {
    const content = Buffer.from(JSON.stringify(db)).toString('base64');
    const blob = await ghApi(`/repos/${owner}/${repo}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content, encoding: 'base64' })
    });
    const tree = await ghApi(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({
        tree: [{ path: 'db.json', mode: '100644', type: 'blob', sha: blob.data.sha }]
      })
    });
    const commit = await ghApi(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message: `data: ${new Date().toISOString()}`,
        tree: tree.data.sha,
        parents: []
      })
    });
    try {
      await ghApi(`/repos/${owner}/${repo}/git/refs/heads/${DATA_BRANCH}`, {
        method: 'PATCH',
        body: JSON.stringify({ sha: commit.data.sha, force: true })
      });
    } catch (err) {
      if (err.status === 404 || err.status === 422) {
        await ghApi(`/repos/${owner}/${repo}/git/refs`, {
          method: 'POST',
          body: JSON.stringify({ ref: `refs/heads/${DATA_BRANCH}`, sha: commit.data.sha })
        });
      } else {
        throw err;
      }
    }
    console.log(`[collect] 快照已写入 ${DATA_BRANCH} 分支`);
  } catch (err) {
    console.warn('[collect] 快照持久化失败（不影响本次部署）:', err.message);
  }
}

main().catch((err) => {
  console.error('[collect] 失败:', err);
  process.exitCode = 1;
});

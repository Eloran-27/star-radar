import {
  GITHUB_TOKEN, MAX_TRACKED, COLLECT_INTERVAL_MIN, DISCOVER_INTERVAL_MIN
} from './config.js';
import { loadDb, saveDb, upsertRepo, setMeta, dayKey, persist } from './store.js';
import { classify } from './categories.js';

const API = 'https://api.github.com';
const UA = 'star-radar/1.0 (PWA star growth tracker)';

let tokenWarned = false;

function headers(extra = {}) {
  const h = {
    'User-Agent': UA,
    Accept: 'application/vnd.github+json',
    ...extra
  };
  if (GITHUB_TOKEN) h.Authorization = `Bearer ${GITHUB_TOKEN}`;
  return h;
}

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

async function ghGet(url, extraHeaders = {}) {
  const res = await fetch(url.startsWith('http') ? url : `${API}${url}`, {
    headers: headers(extraHeaders)
  });
  if (res.status === 304) return { notModified: true, res };
  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    if (remaining === '0' || res.status === 429) {
      const reset = Number(res.headers.get('x-ratelimit-reset') || 0) * 1000;
      const waitMin = Math.max(1, Math.round((reset - Date.now()) / 60000));
      throw new Error(`GitHub API 限额已用尽，约 ${waitMin} 分钟后恢复。配置 GITHUB_TOKEN 可将限额提升至 5000 次/小时。`);
    }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`GitHub ${res.status} ${res.statusText} ${text.slice(0, 160)}`);
    err.status = res.status;
    throw err;
  }
  return { data: await res.json(), res };
}

function normalizeRepo(item) {
  const fullName = item.full_name;
  const category = classify(item);
  return {
    fullName,
    owner: item.owner?.login || fullName.split('/')[0],
    name: item.name,
    description: item.description || '',
    language: item.language || null,
    topics: item.topics || [],
    category,
    stars: item.stargazers_count || 0,
    forks: item.forks_count || 0,
    openIssues: item.open_issues_count || 0,
    watchers: item.subscribers_count || 0,
    createdAt: item.created_at || null,
    pushedAt: item.pushed_at || null,
    license: item.license?.spdx_id || null,
    homepage: item.homepage || null,
    archived: Boolean(item.archived),
    avatar: item.owner?.avatar_url || null,
    url: item.html_url || `https://github.com/${fullName}`
  };
}

/** 发现：搜索近期创建 / 近期活跃的高星项目 */
export async function discover({ perQuery = 40 } = {}) {
  const db = loadDb();
  const queries = [
    `created:>${isoDaysAgo(150)} stars:>300`,
    `created:>${isoDaysAgo(400)} stars:>2500 pushed:>${isoDaysAgo(10)}`,
    `topic:ai created:>${isoDaysAgo(240)} stars:>800`,
    `created:>${isoDaysAgo(150)} stars:>600 language:go`,
    `created:>${isoDaysAgo(150)} stars:>600 language:rust`
  ];

  const found = new Map();
  for (const q of queries) {
    const url = `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perQuery}`;
    try {
      const { data } = await ghGet(url);
      for (const item of data.items || []) {
        if (item.fork || item.archived) continue;
        if (!found.has(item.full_name)) found.set(item.full_name, item);
      }
      console.log(`[collector] 搜索 "${q}" -> ${data.items?.length || 0} 条`);
    } catch (err) {
      console.warn('[collector] 搜索失败:', err.message);
      break;
    }
    await sleep(1200);
  }

  let added = 0;
  for (const item of found.values()) {
    const existing = db.repos[item.full_name];
    if (!existing) {
      if (Object.keys(db.repos).length >= MAX_TRACKED) break;
      upsertRepo({ ...normalizeRepo(item), history: [], source: 'discovered' }, db);
      added += 1;
    } else {
      upsertRepo({ ...normalizeRepo(item) }, db);
    }
  }
  setMeta({ lastDiscoverAt: new Date().toISOString(), tracked: Object.keys(db.repos).length }, db);
  persist();
  console.log(`[collector] 发现完成，新增 ${added} 个项目，当前追踪 ${Object.keys(db.repos).length} 个`);
  return added;
}

/** 快照：刷新已追踪项目的实时星标数（支持 ETag 条件请求，节省限额） */
export async function collect() {
  const db = loadDb();
  const allRepos = Object.values(db.repos);
  if (!allRepos.length) {
    console.log('[collector] 暂无追踪项目，先执行发现');
    await discover();
    return collect();
  }
  // 匿名限额 60 次/小时：每轮轮换采集 25 个，约 3 轮（1.5 小时）覆盖全部项目
  let repos = allRepos;
  if (!GITHUB_TOKEN && allRepos.length > 25) {
    const cursor = Number(db.meta.collectCursor || 0) % allRepos.length;
    repos = [...allRepos.slice(cursor), ...allRepos.slice(0, cursor)].slice(0, 25);
    db.meta.collectCursor = (cursor + repos.length) % allRepos.length;
  }
  const today = dayKey();
  let updated = 0;
  let failed = 0;

  if (!GITHUB_TOKEN && !tokenWarned) {
    tokenWarned = true;
    console.warn('[collector] 未配置 GITHUB_TOKEN，使用匿名限额（60 次/小时），将轮换采集 25 个项目/轮。');
  }

  for (const repo of repos) {
    try {
      const { data, res, notModified } = await ghGet(
        `/repos/${repo.fullName}`,
        repo.etag ? { 'If-None-Match': repo.etag } : {}
      );
      if (notModified) {
        updated += 1;
        continue;
      }
      const norm = normalizeRepo(data);
      upsertRepo(
        {
          ...norm,
          etag: res.headers.get('etag') || undefined,
          history: [{ d: today, s: norm.stars, ts: Date.now() }],
          source: repo.source || 'tracked'
        },
        db
      );
      updated += 1;
    } catch (err) {
      failed += 1;
      console.warn(`[collector] ${repo.fullName} 采集失败: ${err.message}`);
      if (err.message.includes('限额')) break;
      if (err.status === 404) {
        repo.archived = true;
        db.repos[repo.fullName] = repo;
      }
    }
    await sleep(GITHUB_TOKEN ? 120 : 900);
  }

  setMeta(
    {
      lastCollectAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      source: 'live',
      tracked: Object.keys(db.repos).length
    },
    db
  );
  saveDb(db);
  console.log(`[collector] 快照完成：成功 ${updated}，失败 ${failed}，数据时间 ${new Date().toLocaleString('zh-CN')}`);
  return { updated, failed };
}

/**
 * 回填：利用 stargazers API 的 starred_at 时间戳还原最近的真实日增星曲线。
 * 需要 GITHUB_TOKEN 才能覆盖足够多的项目。
 */
export async function backfillHistory({ top = 20 } = {}) {
  if (!GITHUB_TOKEN) {
    throw new Error('回填星标历史需要配置 GITHUB_TOKEN（匿名限额不足以拉取 stargazers 列表）');
  }
  const db = loadDb();
  const repos = Object.values(db.repos)
    .sort((a, b) => (b.stars || 0) - (a.stars || 0))
    .slice(0, top);

  let ok = 0;
  for (const repo of repos) {
    try {
      const sample = await sampleStargazers(repo.fullName, repo.stars || 0);
      if (!sample || !sample.points.length) continue;
      const history = rebuildHistory(repo.stars || 0, sample.points);
      upsertRepo(
        {
          history,
          starSample: {
            from: sample.from,
            to: sample.to,
            count: sample.points.length,
            ratePerDay: sample.ratePerDay,
            sampledAt: new Date().toISOString()
          },
          metricsSource: 'sampled'
        },
        db
      );
      ok += 1;
      console.log(`[backfill] ${repo.fullName} 最近 ${sample.points.length} 个 star，约 ${sample.ratePerDay.toFixed(1)} star/天`);
    } catch (err) {
      console.warn(`[backfill] ${repo.fullName} 失败: ${err.message}`);
    }
    await sleep(300);
  }
  setMeta({ lastBackfillAt: new Date().toISOString() }, db);
  saveDb(db);
  console.log(`[backfill] 完成 ${ok}/${repos.length}`);
  return ok;
}

async function sampleStargazers(fullName, stars) {
  const lastPage = Math.max(1, Math.ceil(stars / 100));
  const pages = [lastPage, Math.max(1, lastPage - 1), Math.max(1, lastPage - 2)];
  const unique = [...new Set(pages)].filter((p) => p > 0);
  const points = [];
  for (const page of unique) {
    const { data } = await ghGet(
      `/repos/${fullName}/stargazers?per_page=100&page=${page}`,
      { Accept: 'application/vnd.github.star+json' }
    );
    if (!Array.isArray(data)) break;
    for (const star of data) {
      if (star.starred_at) points.push(Date.parse(star.starred_at));
    }
    await sleep(150);
  }
  if (!points.length) return null;
  points.sort((a, b) => a - b);
  const spanDays = Math.max(1 / 24, (points.at(-1) - points[0]) / 86400000);
  return {
    points,
    from: new Date(points[0]).toISOString(),
    to: new Date(points.at(-1)).toISOString(),
    ratePerDay: points.length / spanDays
  };
}

function rebuildHistory(starsNow, timestamps) {
  const byDay = new Map();
  for (const ts of timestamps) {
    const d = new Date(ts).toISOString().slice(0, 10);
    byDay.set(d, (byDay.get(d) || 0) + 1);
  }
  const knownValues = [...byDay.values()];
  const avg = knownValues.length
    ? knownValues.reduce((a, b) => a + b, 0) / knownValues.length
    : 0;

  const today = dayKey();
  const history = [];
  let stars = starsNow;
  for (let i = 0; i < 30; i += 1) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    history.unshift({ d, s: Math.max(0, Math.round(stars)), ts: Date.now() });
    const gained = byDay.has(d) ? byDay.get(d) : avg * 0.8;
    stars -= gained;
  }
  history[history.length - 1].d = today;
  return history;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function startScheduler() {
  const db = loadDb();
  const stale = !db.meta.lastCollectAt ||
    Date.now() - Date.parse(db.meta.lastCollectAt) > COLLECT_INTERVAL_MIN * 60000;

  const runCycle = async () => {
    try {
      const fresh = loadDb();
      const discoverDue =
        !fresh.meta.lastDiscoverAt ||
        Date.now() - Date.parse(fresh.meta.lastDiscoverAt) > DISCOVER_INTERVAL_MIN * 60000;
      if (discoverDue || Object.keys(fresh.repos).length === 0) await discover();
      await collect();
    } catch (err) {
      console.warn('[scheduler] 采集周期异常:', err.message);
    }
  };

  if (stale) setTimeout(runCycle, 1500).unref?.();
  const timer = setInterval(runCycle, COLLECT_INTERVAL_MIN * 60000);
  timer.unref?.();
  console.log(`[scheduler] 已启动，每 ${COLLECT_INTERVAL_MIN} 分钟刷新一次星标快照`);
  return timer;
}

const isMain = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('/server/collector.js');
if (isMain) {
  const args = new Set(process.argv.slice(2));
  try {
    if (args.has('--discover')) {
      await discover();
    } else if (args.has('--backfill')) {
      await backfillHistory();
    } else if (args.has('--loop')) {
      await discover().catch(() => {});
      await collect().catch(() => {});
      startScheduler();
    } else {
      await collect();
    }
  } catch (err) {
    console.error('[collector]', err.message);
    process.exitCode = 1;
  }
}

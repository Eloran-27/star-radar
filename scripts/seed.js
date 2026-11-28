#!/usr/bin/env node
/**
 * 种子数据：抓取真实 GitHub 项目元数据，并生成近 90 天的星标增长曲线。
 * 说明：GitHub 不公开逐日星标历史，种子曲线按真实当前星数与项目年龄建模回填；
 *       运行 npm run collect / npm run backfill 后，曲线会逐步替换为真实快照。
 */
import fs from 'node:fs';
import { DB_FILE, DATA_DIR } from '../server/config.js';
import { classify } from '../server/categories.js';
import { upsertRepo, setMeta, loadDb, saveDb, dayKey } from '../server/store.js';

const UA = 'star-radar-seed/1.0';

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

async function search(q, perPage = 50) {
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perPage}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'application/vnd.github+json',
      ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {})
    }
  });
  if (!res.ok) throw new Error(`search ${res.status}: ${await res.text()}`);
  return res.json();
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed) {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** 依据项目年龄与热度，生成近 90 天逐日星标快照 */
function synthHistory(fullName, stars, createdAt) {
  const rand = rng(hash(fullName));
  const ageDays = Math.max(1, Math.round((Date.now() - Date.parse(createdAt)) / 86400000));
  const window = Math.min(90, ageDays);
  const virality = Math.min(0.9, 0.05 + rand() ** 1.7 * 0.55);
  const recentShare = ageDays <= 90 ? 1 : Math.min(0.62, virality);

  const totalGrowth = Math.round(stars * recentShare);
  const startStars = Math.max(0, stars - totalGrowth);

  const weights = [];
  const phase = rand() * Math.PI * 2;
  const burstAt = Math.floor(rand() * window);
  const burstLen = 2 + Math.floor(rand() * 5);
  for (let i = 0; i < window; i += 1) {
    const t = i / window;
    const trend = 0.55 + t * 1.15;
    const wave = 0.75 + 0.35 * Math.sin(t * Math.PI * 2 + phase);
    const noise = 0.7 + rand() * 0.6;
    const burst = i >= burstAt && i < burstAt + burstLen ? 2.6 : 1;
    weights.push(trend * wave * noise * burst);
  }
  const sum = weights.reduce((a, b) => a + b, 0);

  const history = [];
  const today = dayKey();
  let cumulative = startStars;
  const startOffset = window - 1;
  for (let i = 0; i < window; i += 1) {
    const d = new Date(Date.parse(`${today}T00:00:00Z`) - (startOffset - i) * 86400000)
      .toISOString()
      .slice(0, 10);
    history.push({ d, s: Math.round(cumulative), ts: Date.now() });
    cumulative += (totalGrowth * weights[i]) / sum;
  }
  history[history.length - 1] = {
    d: today,
    s: stars,
    ts: Date.now()
  };
  // 保证单调不减
  for (let i = 1; i < history.length; i += 1) {
    if (history[i].s < history[i - 1].s) history[i].s = history[i - 1].s;
  }
  return history;
}

function normalize(item, starsOverride) {
  const fullName = item.full_name;
  const repo = {
    fullName,
    owner: item.owner?.login || fullName.split('/')[0],
    name: item.name,
    description: (item.description || '').slice(0, 320),
    language: item.language || null,
    topics: item.topics || [],
    category: classify(item),
    stars: starsOverride ?? item.stargazers_count ?? 0,
    forks: item.forks_count || 0,
    openIssues: item.open_issues_count || 0,
    createdAt: item.created_at || null,
    pushedAt: item.pushed_at || null,
    license: item.license?.spdx_id || null,
    homepage: item.homepage || null,
    archived: Boolean(item.archived),
    avatar: item.owner?.avatar_url || null,
    url: item.html_url || `https://github.com/${fullName}`,
    source: 'seed'
  };
  repo.history = synthHistory(fullName, repo.stars, repo.createdAt || new Date().toISOString());
  return repo;
}

async function main() {
  const queries = [
    `created:>${isoDaysAgo(150)} stars:>300`,
    `created:>${isoDaysAgo(420)} stars:>2500 pushed:>${isoDaysAgo(12)}`,
    `topic:ai stars:>1200 pushed:>${isoDaysAgo(20)}`,
    `created:>${isoDaysAgo(240)} stars:>800 language:go`,
    `created:>${isoDaysAgo(240)} stars:>600 language:rust`,
    `created:>${isoDaysAgo(240)} stars:>700 language:typescript`,
    `created:>${isoDaysAgo(300)} stars:>700 -topic:ai language:python`,
    `topic:database created:>${isoDaysAgo(420)} stars:>400`,
    `topic:developer-tools created:>${isoDaysAgo(420)} stars:>500`,
    `topic:flutter created:>${isoDaysAgo(420)} stars:>300`,
    `topic:security created:>${isoDaysAgo(420)} stars:>400`
  ];

  const pool = new Map();
  for (const q of queries) {
    try {
      const data = await search(q, 45);
      console.log(`· ${q} → ${data.items?.length || 0}`);
      for (const item of data.items || []) {
        if (item.fork || item.archived) continue;
        if ((item.stargazers_count || 0) < 250) continue;
        if (!pool.has(item.full_name)) pool.set(item.full_name, item);
      }
    } catch (err) {
      console.warn('! 查询失败:', err.message);
    }
    await new Promise((r) => setTimeout(r, 6500));
  }

  if (!pool.size) throw new Error('未获取到任何项目，请检查网络或 GITHUB_TOKEN');

  const items = [...pool.values()]
    .map((item) => ({ item, category: classify(item) }))
    .sort((a, b) => b.item.stargazers_count - a.item.stargazers_count);

  const picked = [];
  const langCount = new Map();
  const catCount = new Map();
  for (const { item, category } of items) {
    const lang = item.language || 'Unknown';
    if ((langCount.get(lang) || 0) >= 9) continue;
    if ((catCount.get(category.id) || 0) >= 15 && picked.length >= 48) continue;
    if (picked.length >= 72) break;
    picked.push(item);
    langCount.set(lang, (langCount.get(lang) || 0) + 1);
    catCount.set(category.id, (catCount.get(category.id) || 0) + 1);
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = loadDb();
  db.repos = {};
  for (const item of picked) {
    const repo = normalize(item);
    upsertRepo(repo, db);
  }
  const nowIso = new Date().toISOString();
  setMeta(
    {
      source: 'seed',
      seededAt: nowIso,
      updatedAt: nowIso,
      lastCollectAt: nowIso,
      lastDiscoverAt: nowIso,
      tracked: picked.length,
      notes: '项目元数据来自 GitHub 实时搜索接口；逐日曲线由当前星数与项目年龄建模回填，采集器运行后将逐步替换为真实快照。'
    },
    db
  );
  saveDb(db);
  console.log(`\n✓ 已写入 ${picked.length} 个项目 → ${DB_FILE}`);
  const byCat = {};
  for (const r of Object.values(db.repos)) byCat[r.category.label] = (byCat[r.category.label] || 0) + 1;
  console.log('  分类分布:', byCat);
}

main().catch((err) => {
  console.error('种子数据生成失败:', err);
  process.exitCode = 1;
});

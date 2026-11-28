/**
 * 增长指标与榜单排序（纯函数，无运行时依赖）。
 * 同时被本地 Node 服务、种子脚本与 Cloudflare Worker 复用。
 */

export function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export const PERIODS = {
  '1d': { days: 1, label: '24小时' },
  '7d': { days: 7, label: '7天' },
  '30d': { days: 30, label: '30天' }
};

export const SORTS = {
  heat: '综合热度',
  growth: '周期增量',
  velocity: '增长速率',
  rate: '增长率',
  stars: '总星数'
};

export function dayOffset(baseIso, days) {
  return new Date(Date.parse(`${baseIso}T00:00:00Z`) - days * 86400000)
    .toISOString()
    .slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}

/** 取 history 中 <= 目标日的最后一个快照 */
function valueAt(history, targetIso) {
  let found = null;
  for (const p of history) {
    if (p.d <= targetIso) found = p;
    else break;
  }
  return found;
}

function growthFor(history, stars, days, today) {
  if (!history.length) return { value: 0, base: Math.max(0, stars), estimated: true };
  const target = dayOffset(today, days);
  const anchor = valueAt(history, target);
  if (anchor) {
    return { value: Math.max(0, Math.round(stars - anchor.s)), base: anchor.s, estimated: false };
  }
  const first = history[0];
  const span = Math.max(0, daysBetween(first.d, today));
  if (span < 1) {
    return { value: 0, base: Math.max(0, stars), estimated: true };
  }
  // 历史覆盖不足：按已有区间的日均速率外推，标记为估算
  const perDay = (stars - first.s) / span;
  return {
    value: Math.max(0, Math.round(perDay * days)),
    base: Math.max(0, Math.round(stars - perDay * days)),
    estimated: true
  };
}

export function computeMetrics(repo, now = new Date()) {
  const today = dayKey(now);
  const history = (repo.history || []).filter((p) => typeof p.s === 'number');
  const stars = typeof repo.stars === 'number' ? repo.stars : history.at(-1)?.s || 0;

  const g1 = growthFor(history, stars, 1, today);
  const g7 = growthFor(history, stars, 7, today);
  const g30 = growthFor(history, stars, 30, today);

  const dayRate = g1.value / 1;
  const weekRate = g7.value / 7;
  const monthRate = g30.value / 30;

  const rate7 = g7.base > 0 ? (g7.value / g7.base) * 100 : 0;
  const rate30 = g30.base > 0 ? (g30.value / g30.base) * 100 : 0;
  const momentum = weekRate > 0 ? dayRate / weekRate : dayRate > 0 ? 3 : 1;

  let trend = '平稳';
  if (g1.value < 3 && dayRate < 3) trend = '平稳';
  else if (momentum >= 1.5) trend = '飙升';
  else if (momentum >= 1.15) trend = '升温';
  else if (momentum < 0.7) trend = '降温';

  const ageDays = repo.createdAt
    ? Math.max(0, Math.round((now - new Date(repo.createdAt)) / 86400000))
    : null;

  // 热度原始分：偏重近期动能（对数压缩，避免超大项目垄断）
  const raw =
    0.5 * Math.log10(1 + Math.max(0, dayRate) * 4) +
    0.3 * Math.log10(1 + Math.max(0, weekRate) * 2) +
    0.1 * Math.log10(1 + Math.max(0, monthRate)) +
    0.1 * Math.log10(1 + Math.min(6, Math.max(0, momentum)) * 10);

  return {
    stars,
    growth: { d1: g1.value, d7: g7.value, d30: g30.value },
    baseStars: { d1: g1.base, d7: g7.base, d30: g30.base },
    estimated: g1.estimated || g7.estimated || g30.estimated,
    velocity: Math.round((dayRate / 24) * 10) / 10,
    velocity7: Math.round((weekRate / 24) * 100) / 100,
    rate7: Math.round(rate7 * 10) / 10,
    rate30: Math.round(rate30 * 10) / 10,
    momentum: Math.round(momentum * 100) / 100,
    heatRaw: raw,
    trend,
    ageDays,
    isNew: ageDays !== null && ageDays <= 60
  };
}

/** 生成最近 N 天的逐日新增数组（缺失日向前填充） */
export function dailyIncrements(history, stars, days, now = new Date()) {
  const today = dayKey(now);
  const start = dayOffset(today, days - 1);
  const points = (history || []).filter((p) => p.d >= start && p.d <= today);
  const map = new Map(points.map((p) => [p.d, p.s]));
  const firstBefore = valueAt(history || [], dayOffset(start, 1));

  const series = [];
  let prev = firstBefore ? firstBefore.s : points[0]?.s ?? stars;
  for (let i = 0; i < days; i += 1) {
    const d = dayOffset(today, days - 1 - i);
    const value = map.has(d) ? map.get(d) : prev;
    series.push({ d, delta: Math.max(0, value - prev), stars: value });
    prev = value;
  }
  if (map.has(today)) {
    series[series.length - 1].stars = stars;
    series[series.length - 1].delta = Math.max(0, stars - (series[series.length - 2]?.stars ?? stars));
  }
  return series;
}

function sparkSeries(repo, now) {
  const series = dailyIncrements(repo.history, repo.stars, 30, now);
  return series.map((p) => p.delta);
}

function matchQuery(repo, q) {
  if (!q) return true;
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return (
    repo.fullName.toLowerCase().includes(needle) ||
    (repo.description || '').toLowerCase().includes(needle) ||
    (repo.topics || []).some((t) => t.toLowerCase().includes(needle)) ||
    (repo.language || '').toLowerCase().includes(needle)
  );
}

export function buildRanking(db, query = {}) {
  const now = new Date();
  const period = PERIODS[query.period] ? query.period : '7d';
  const days = PERIODS[period].days;
  const sortKey = SORTS[query.sort] ? query.sort : 'heat';
  const minGrowth = Math.max(0, Number(query.minGrowth || 0));

  const all = Object.values(db.repos).map((repo) => ({
    repo,
    metrics: computeMetrics(repo, now)
  }));

  const maxRaw = all.reduce((m, x) => Math.max(m, x.metrics.heatRaw), 0) || 1;

  const languages = new Map();
  const categories = new Map();
  for (const { repo } of all) {
    if (repo.language) languages.set(repo.language, (languages.get(repo.language) || 0) + 1);
    const cid = repo.category?.id || 'other';
    categories.set(cid, (categories.get(cid) || 0) + 1);
  }

  const filtered = all.filter(({ repo, metrics }) => {
    if (query.language && query.language !== 'all' && repo.language !== query.language) return false;
    if (query.category && query.category !== 'all' && (repo.category?.id || 'other') !== query.category) return false;
    if (metrics.growth[`d${days}`] < minGrowth) return false;
    return matchQuery(repo, query.q);
  });

  const sortValue = (x) => {
    switch (sortKey) {
      case 'growth':
        return x.metrics.growth[`d${days}`];
      case 'velocity':
        return x.metrics.growth[`d${days}`] / days / 24;
      case 'rate':
        return (x.metrics.growth[`d${days}`] / Math.max(1, x.metrics.baseStars[`d${days}`])) * 100;
      case 'stars':
        return x.metrics.stars;
      default:
        return x.metrics.heatRaw * 1000 + x.metrics.growth[`d${days}`] * 0.01;
    }
  };

  filtered.sort((a, b) => {
    const diff = sortValue(b) - sortValue(a);
    if (Math.abs(diff) > 1e-9) return diff;
    return b.metrics.stars - a.metrics.stars;
  });

  const items = filtered.map(({ repo, metrics }, index) => ({
    rank: index + 1,
    id: repo.fullName.replace('/', '__'),
    fullName: repo.fullName,
    owner: repo.owner,
    name: repo.name,
    description: repo.description || '',
    language: repo.language || null,
    category: repo.category || { id: 'other', label: '其他' },
    topics: (repo.topics || []).slice(0, 4),
    url: repo.url || `https://github.com/${repo.fullName}`,
    homepage: repo.homepage || null,
    avatar: repo.avatar || null,
    license: repo.license || null,
    stars: metrics.stars,
    forks: repo.forks || 0,
    createdAt: repo.createdAt || null,
    pushedAt: repo.pushedAt || null,
    growth: metrics.growth,
    baseStars: metrics.baseStars,
    velocity: metrics.velocity,
    velocity7: metrics.velocity7,
    rate7: metrics.rate7,
    rate30: metrics.rate30,
    momentum: metrics.momentum,
    trend: metrics.trend,
    isNew: metrics.isNew,
    ageDays: metrics.ageDays,
    heat: Math.round((metrics.heatRaw / maxRaw) * 100),
    estimated: metrics.estimated,
    spark: sparkSeries(repo, now)
  }));

  return {
    period,
    periodDays: days,
    periodLabel: PERIODS[period].label,
    sort: sortKey,
    total: items.length,
    totalTracked: all.length,
    items,
    facets: {
      languages: [...languages.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => ({ name, count })),
      categories: [...categories.entries()].map(([id, count]) => ({ id, count }))
    }
  };
}

export function buildDetail(db, fullName) {
  const repo = db.repos[fullName];
  if (!repo) return null;
  const now = new Date();
  const metrics = computeMetrics(repo, now);
  const maxRaw = Object.values(db.repos).reduce(
    (m, r) => Math.max(m, computeMetrics(r, now).heatRaw),
    0
  ) || 1;
  return {
    ...repo,
    metrics,
    heat: Math.round((metrics.heatRaw / maxRaw) * 100),
    daily: dailyIncrements(repo.history, repo.stars, 30, now)
  };
}

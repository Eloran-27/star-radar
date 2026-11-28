import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, DB_FILE, HISTORY_DAYS, WEB_DIR } from './config.js';

const EMPTY_DB = () => ({
  meta: {
    version: 1,
    source: 'seed',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastDiscoverAt: null,
    lastCollectAt: null,
    notes: ''
  },
  repos: {}
});

let cache = null;
let cacheMtime = 0;
let writing = false;

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function dayKey(date = new Date()) {
  // 统一使用 UTC 日期作为快照桶，避免时区漂移
  return date.toISOString().slice(0, 10);
}

function fileMtime() {
  try {
    return fs.statSync(DB_FILE).mtimeMs;
  } catch {
    return 0;
  }
}

export function loadDb() {
  // 外部采集进程（npm run collect）写入后，自动感知文件变化
  if (cache && fileMtime() === cacheMtime) return cache;
  ensureDir();
  if (!fs.existsSync(DB_FILE)) {
    cache = EMPTY_DB();
    persist();
    return cache;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    parsed.meta = { ...EMPTY_DB().meta, ...(parsed.meta || {}) };
    parsed.repos = parsed.repos || {};
    cache = parsed;
    cacheMtime = fileMtime();
  } catch (err) {
    console.error('[store] 数据文件损坏，已重建:', err.message);
    cache = EMPTY_DB();
  }
  return cache;
}

/** 原子写入，避免采集进程与 web 进程同时写导致文件损坏 */
export function saveDb(db = loadDb()) {
  if (writing) return;
  writing = true;
  try {
    ensureDir();
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
    cacheMtime = fileMtime();
    // 同步导出静态快照，供 GitHub Pages / 纯静态部署直接读取
    try {
      fs.mkdirSync(WEB_DIR, { recursive: true });
      fs.writeFileSync(path.join(WEB_DIR, 'data.json'), JSON.stringify(db));
    } catch (err) {
      console.warn('[store] 导出 web/data.json 失败:', err.message);
    }
  } finally {
    writing = false;
  }
}

export function persist() {
  saveDb(loadDb());
}

export function listRepos(db = loadDb()) {
  return Object.values(db.repos);
}

export function getRepo(fullName, db = loadDb()) {
  return db.repos[fullName] || null;
}

/** 写入 / 合并一个项目 */
export function upsertRepo(patch, db = loadDb()) {
  const key = patch.fullName;
  if (!key) throw new Error('fullName 必填');
  const prev = db.repos[key] || {
    fullName: key,
    history: [],
    firstSeenAt: new Date().toISOString()
  };
  const next = { ...prev, ...patch, lastSeenAt: new Date().toISOString() };
  next.history = mergeHistory(prev.history || [], patch.history || [], patch.stars);
  db.repos[key] = next;
  return next;
}

/** 同日快照取最新值，并按窗口裁剪 */
export function mergeHistory(prev, extra, latestStars) {
  const map = new Map();
  for (const point of [...prev, ...extra]) {
    if (!point || !point.d || typeof point.s !== 'number') continue;
    const existed = map.get(point.d);
    if (!existed || point.s > existed.s || point.ts > existed.ts) map.set(point.d, point);
  }
  if (typeof latestStars === 'number') {
    const today = dayKey();
    const existing = map.get(today);
    map.set(today, { d: today, s: latestStars, ts: Date.now(), ...(existing ? {} : {}) });
  }
  const sorted = [...map.values()].sort((a, b) => (a.d < b.d ? -1 : 1));
  const cutoff = new Date(Date.now() - (HISTORY_DAYS + 10) * 86400000)
    .toISOString()
    .slice(0, 10);
  return sorted.filter((p) => p.d >= cutoff);
}

export function setMeta(patch, db = loadDb()) {
  db.meta = { ...db.meta, ...patch, updatedAt: new Date().toISOString() };
  return db.meta;
}

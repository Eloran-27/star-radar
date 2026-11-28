import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { PORT, HOST, WEB_DIR, APP_VERSION, GITHUB_TOKEN } from './config.js';
import { loadDb } from './store.js';
import { buildRanking, buildDetail, PERIODS, SORTS } from './scoring.js';
import { CATEGORIES } from './categories.js';
import { startScheduler, collect } from './collector.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
};

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(payload);
}

let lastManualRefresh = 0;

function handleApi(req, res, url) {
  const q = url.searchParams;

  if (url.pathname === '/api/trending') {
    const db = loadDb();
    const result = buildRanking(db, {
      period: q.get('period') || '7d',
      sort: q.get('sort') || 'heat',
      language: q.get('language') || 'all',
      category: q.get('category') || 'all',
      minGrowth: q.get('minGrowth') || 0,
      q: q.get('q') || '',
      limit: q.get('limit') || 0
    });
    return json(res, 200, {
      ...result,
      meta: {
        updatedAt: db.meta.updatedAt,
        lastCollectAt: db.meta.lastCollectAt,
        lastDiscoverAt: db.meta.lastDiscoverAt,
        source: db.meta.source,
        tracked: Object.keys(db.repos).length,
        hasToken: Boolean(GITHUB_TOKEN),
        serverTime: new Date().toISOString()
      },
      filters: { periods: PERIODS, sorts: SORTS, categories: CATEGORIES }
    });
  }

  if (url.pathname === '/api/repo') {
    const name = q.get('name') || '';
    const db = loadDb();
    const detail = buildDetail(db, name);
    if (!detail) return json(res, 404, { error: '未找到该项目' });
    const { etag, ...safe } = detail;
    return json(res, 200, {
      ...safe,
      meta: { updatedAt: db.meta.updatedAt, source: db.meta.source }
    });
  }

  if (url.pathname === '/api/meta') {
    const db = loadDb();
    return json(res, 200, {
      version: APP_VERSION,
      tracked: Object.keys(db.repos).length,
      updatedAt: db.meta.updatedAt,
      lastCollectAt: db.meta.lastCollectAt,
      source: db.meta.source,
      hasToken: Boolean(GITHUB_TOKEN),
      periods: PERIODS,
      sorts: SORTS,
      categories: CATEGORIES
    });
  }

  if (url.pathname === '/api/health') {
    return json(res, 200, { ok: true, time: new Date().toISOString() });
  }

  if (url.pathname === '/api/refresh' && req.method === 'POST') {
    const wait = 120000 - (Date.now() - lastManualRefresh);
    if (wait > 0) {
      return json(res, 429, { error: `刷新过于频繁，请 ${Math.ceil(wait / 1000)} 秒后再试` });
    }
    lastManualRefresh = Date.now();
    collect().catch((err) => console.warn('[server] 手动刷新失败:', err.message));
    return json(res, 202, { queued: true });
  }

  return json(res, 404, { error: 'API 不存在' });
}

function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.join(WEB_DIR, pathname);
  if (!filePath.startsWith(WEB_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // SPA 回退
      const fallback = path.join(WEB_DIR, 'index.html');
      res.writeHead(200, {
        'Content-Type': MIME['.html'],
        'Cache-Control': 'no-cache'
      });
      return fs.createReadStream(fallback).pipe(res);
    }
    const ext = path.extname(filePath).toLowerCase();
    const noCache = ['.html', '.js', '.css', '.webmanifest'].includes(ext) ||
      path.basename(filePath) === 'sw.js';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': noCache ? 'no-cache' : 'public, max-age=604800',
      'Service-Worker-Allowed': '/'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  try {
    if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (err) {
    console.error('[server]', err);
    return json(res, 500, { error: '服务器内部错误' });
  }
});

server.listen(PORT, HOST, () => {
  const db = loadDb();
  console.log(`\n  ⦿ GitHub 新晋高星雷达`);
  console.log(`  本机访问: http://localhost:${PORT}`);
  console.log(`  局域网:   http://<你的内网IP>:${PORT}`);
  console.log(`  数据: ${Object.keys(db.repos).length} 个项目 | 来源 ${db.meta.source} | Token ${GITHUB_TOKEN ? '已配置' : '未配置'}\n`);
  if (process.env.COLLECT_DISABLED !== '1') startScheduler();
});

export { server };

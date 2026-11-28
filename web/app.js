/* =========================================================
   高星雷达 · 前端应用逻辑（静态数据版，无框架）
   ========================================================= */
import { buildRanking, buildDetail, PERIODS, SORTS } from './metrics.js';
import { CATEGORIES } from './categories.js';

(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const STORE_KEY = 'sr:state:v1';
  const WATCH_KEY = 'sr:watches:v1';
  const CACHE_KEY = 'sr:cache:v2';
  const PREF_KEY = 'sr:prefs:v1';

  const state = {
    period: '7d',
    sort: 'heat',
    language: 'all',
    category: 'all',
    minGrowth: 0,
    view: 'radar',
    db: null,
    data: null,
    loading: false,
    visible: 19,
    deferredPrompt: null,
    notifyThreshold: 50,
    watches: {},
    watchCache: {},
    detail: null,
    draft: null
  };

  const LANG_COLORS = {
    TypeScript: '#3178c6', JavaScript: '#f1e05a', Python: '#3572A5', Go: '#00ADD8',
    Rust: '#dea584', Java: '#b07219', 'C++': '#f34b7d', C: '#555555', 'C#': '#178600',
    Swift: '#F05138', Kotlin: '#A97BFF', Dart: '#00B4AB', Ruby: '#701516', PHP: '#4F5D95',
    Shell: '#89e051', HTML: '#e34c26', CSS: '#563d7c', Vue: '#41b883', Svelte: '#ff3e00',
    Zig: '#ec915c', Lua: '#000080', Elixir: '#6e4a7e', 'Jupyter Notebook': '#DA5B0B',
    MDX: '#fcb32c', Lean: '#556677', Haskell: '#5e5086', 'Objective-C': '#438eff'
  };

  const TREND_META = {
    '飙升': { cls: 'hot', icon: '▲' },
    '升温': { cls: 'warm', icon: '↗' },
    '平稳': { cls: '', icon: '→' },
    '降温': { cls: 'cool', icon: '↘' }
  };

  /* ---------------- 工具 ---------------- */
  const esc = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  function fmt(n) {
    const v = Math.round(Number(n) || 0);
    if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(v >= 1e4 ? 0 : 1).replace(/\.0$/, '')}k`;
    return String(v);
  }

  function fmtExact(n) {
    return (Number(n) || 0).toLocaleString('en-US');
  }

  function fmtSigned(n) {
    const v = Math.round(Number(n) || 0);
    return v > 0 ? `+${fmt(v)}` : '0';
  }

  function relTime(iso) {
    if (!iso) return '—';
    const diff = Date.now() - Date.parse(iso);
    if (!Number.isFinite(diff)) return '—';
    const min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return `${min} 分钟前`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} 小时前`;
    return `${Math.floor(h / 24)} 天前`;
  }

  function dateLabel(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function toast(msg, ms = 2200) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), ms);
  }

  function icon(name, cls = '') {
    return `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  }

  function uid() {
    return Math.random().toString(36).slice(2, 8);
  }

  /* ---------------- 曲线渲染 ---------------- */
  function smoothPath(points) {
    if (points.length < 2) return '';
    let d = `M${points[0][0].toFixed(2)},${points[0][1].toFixed(2)}`;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i - 1] || points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
    }
    return d;
  }

  function sparkline(values, { h = 30, color = '#2ee6a8', fill = true, dot = true } = {}) {
    const w = 300;
    const vals = (values && values.length ? values : [0, 0]).map((v) => Math.max(0, Number(v) || 0));
    const max = Math.max(...vals, 1);
    const min = Math.min(...vals, 0);
    const pad = 3;
    const step = w / Math.max(1, vals.length - 1);
    const points = vals.map((v, i) => [
      i * step,
      h - pad - ((v - min) / Math.max(1, max - min)) * (h - pad * 2)
    ]);
    const line = smoothPath(points);
    const area = `${line} L${w},${h} L0,${h} Z`;
    const last = points[points.length - 1];
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      ${fill ? `<path d="${area}" fill="${color}" opacity=".1"/>` : ''}
      <path d="${line}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity=".95"/>
      ${dot ? `<circle cx="${last[0]}" cy="${last[1]}" r="2.4" fill="${color}"/>` : ''}
    </svg>`;
  }

  function largeChart(history, opts = {}) {
    const w = 340;
    const h = 150;
    const padX = 8;
    const padY = 14;
    const points = history.map((p, i) => {
      const x = padX + (i / Math.max(1, history.length - 1)) * (w - padX * 2);
      const starVals = history.map((x2) => x2.s);
      const min = Math.min(...starVals);
      const max = Math.max(...starVals);
      const y = h - padY - ((p.s - min) / Math.max(1, max - min)) * (h - padY * 2);
      return [x, y];
    });
    const line = smoothPath(points);
    const area = `${line} L${w - padX},${h} L${padX},${h} Z`;
    const gid = `g${uid()}`;
    return `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true" data-chart="detail">
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2ee6a8" stop-opacity=".34"/>
          <stop offset="100%" stop-color="#2ee6a8" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${[0.25, 0.5, 0.75].map((r) => `<line x1="${padX}" y1="${(h * r).toFixed(1)}" x2="${w - padX}" y2="${(h * r).toFixed(1)}" stroke="rgba(148,185,255,.07)" stroke-dasharray="3 5"/>`).join('')}
      <path d="${area}" fill="url(#${gid})"/>
      <path d="${line}" fill="none" stroke="#2ee6a8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="${points.at(-1)[0]}" cy="${points.at(-1)[1]}" r="3.2" fill="#2ee6a8"/>
      <circle cx="${points.at(-1)[0]}" cy="${points.at(-1)[1]}" r="7" fill="#2ee6a8" opacity=".18"/>
    </svg>`;
  }

  /* ---------------- 卡片渲染 ---------------- */
  function avatarBlock(item, size = '') {
    const initial = esc((item.owner || item.name || '?').slice(0, 1).toUpperCase());
    const img = item.avatar
      ? `<img class="avatar ${size}" src="${esc(item.avatar)}" alt="" loading="lazy" decoding="async"
           referrerpolicy="no-referrer" onerror="this.style.display='none'">`
      : '';
    return `<span class="avatar-wrap ${size}"><span class="avatar-fallback ${size}">${initial}</span>${img}</span>`;
  }

  function langDot(language) {
    if (!language) return '';
    const color = LANG_COLORS[language] || '#7d8ea3';
    return `<span class="meta-item"><i class="dot" style="--lang-color:${color}"></i>${esc(language)}</span>`;
  }

  function trendClass(trend) {
    return (TREND_META[trend] || {}).cls || '';
  }

  function cardHtml(item, index) {
    const watched = Boolean(state.watches[item.fullName]);
    const growth = item.growth[`d${state.periodDays || 7}`];
    const tMeta = TREND_META[item.trend] || TREND_META['平稳'];
    const color = growth > 0 ? '#2ee6a8' : 'rgba(125,142,163,.8)';
    return `<article class="repo-card ${index < 3 ? 'is-top' : ''}" data-name="${esc(item.fullName)}" style="--i:${Math.min(index, 12)}">
      <div class="rank ${index < 3 ? 'top' : ''}">${String(item.rank).padStart(2, '0')}</div>
      ${avatarBlock(item)}
      <div class="repo-main">
        <div class="repo-name"><span class="name">${esc(item.name)}</span><span class="owner">@${esc(item.owner)}</span></div>
        <p class="repo-desc">${esc(item.description || '暂无项目简介')}</p>
        <div class="repo-meta">
          ${langDot(item.language)}
          <span class="cat-tag">${esc(item.category.label)}</span>
          <span class="meta-item">${icon('star')}${fmt(item.stars)}</span>
          <span class="meta-item">${fmt(item.velocity)}/时</span>
          ${item.trend !== '平稳' ? `<span class="trend-chip ${tMeta.cls}">${tMeta.icon}${esc(item.trend)}</span>` : ''}
          ${item.isNew ? '<span class="new-chip">新项目</span>' : ''}
        </div>
      </div>
      <div class="repo-side">
        <span class="growth-num" style="color:${color}">${item.heat >= 70 ? '🔥' : ''}${fmtSigned(growth)}</span>
        <span class="growth-cap">${state.periodLabel || '7天'}新增</span>
        <button class="bell-btn ${watched ? 'on' : ''}" data-watch="${esc(item.fullName)}" type="button"
          aria-label="${watched ? '取消关注' : '关注并订阅提醒'}" aria-pressed="${watched}">
          ${icon(watched ? 'bell-on' : 'bell')}
        </button>
      </div>
      <div class="card-spark">${sparkline(item.spark, { color })}</div>
    </article>`;
  }

  function heroHtml(item) {
    if (!item) return '';
    const growth = item.growth[`d${state.periodDays || 7}`];
    const tMeta = TREND_META[item.trend] || TREND_META['平稳'];
    const watched = Boolean(state.watches[item.fullName]);
    return `<article class="hero-card" data-name="${esc(item.fullName)}">
      <div class="hero-top">
        <span class="hero-badge">${icon('bolt')}TOP 1</span>
        <div class="hero-title">
          <div class="hero-name"><span class="owner">${esc(item.owner)} /</span> ${esc(item.name)}</div>
          <p class="hero-desc">${esc(item.description || '暂无项目简介')}</p>
        </div>
        <span class="heat-ring" title="热度指数">${item.heat}<small>热度</small></span>
      </div>
      <div class="hero-metrics">
        <div class="hero-growth">
          <strong>${fmtSigned(growth)}</strong>
          <span>${state.periodLabel || '7天'}新增星标</span>
        </div>
        <span class="hero-trend ${tMeta.cls}">${tMeta.icon} ${esc(item.trend)} · ${item.momentum.toFixed(2)}x</span>
      </div>
      <div class="hero-chart">${sparkline(item.spark, { h: 96, color: '#2ee6a8' })}</div>
      <div class="hero-foot">
        <span>总星标 <b>${fmt(item.stars)}</b></span>
        <span>增速 <b>${item.velocity}/时</b></span>
        ${langDot(item.language)}
        <div class="hero-actions">
          <button class="icon-btn" data-watch="${esc(item.fullName)}" type="button" aria-label="订阅提醒">
            ${icon(watched ? 'bell-on' : 'bell')}
          </button>
        </div>
      </div>
    </article>`;
  }

  /* ---------------- 渲染主流程 ---------------- */
  function applyMeta() {
    const meta = state.data?.meta;
    if (!meta) return;
    $('#freshnessText').textContent = relTime(meta.updatedAt);
    $('#freshness').title = meta.lastCollectAt
      ? `最近采集：${new Date(meta.lastCollectAt).toLocaleString('zh-CN')}`
      : '数据时间未知';
    $('#metaCollect').textContent = meta.lastCollectAt
      ? new Date(meta.lastCollectAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      : '—';
    $('#metaTracked').textContent = `${meta.tracked} 个`;
    $('#metaSource').textContent = meta.source === 'live' ? '自动采集' : '静态快照';
    $('#dataNote').textContent = meta.source === 'seed'
      ? '当前为种子快照：项目元数据来自 GitHub，逐日曲线由建模回填；GitHub Actions 首次运行后会自动更新。'
      : '数据由 GitHub Actions 每 30 分钟自动采集并部署到 GitHub Pages；安装后可离线查看。';
  }

  function render() {
    if (!state.data) return;
    const { items, total, facets, filters } = state.data;
    state.periodDays = state.data.periodDays;
    state.periodLabel = state.data.periodLabel;

    applyMeta();
    renderActiveFilters();
    renderTicker(items);

    const hero = items[0];
    $('#hero').innerHTML = hero ? heroHtml(hero) : '';

    const rest = items.slice(1);
    const visible = rest.slice(0, Math.max(0, state.visible));
    $('#repoList').innerHTML = visible.map((item, i) => cardHtml(item, i + 1)).join('');

    if (rest.length > visible.length) {
      $('#repoList').insertAdjacentHTML('beforeend',
        `<button class="load-more" id="btnLoadMore" type="button">加载更多项目 · 还剩 ${rest.length - visible.length} 个</button>`);
      const btn = $('#btnLoadMore');
      if (btn) {
        btn.addEventListener('click', () => {
          state.visible += 20;
          render();
        });
      }
    }

    $('#resultCount').textContent = `${total} 个项目 · 追踪 ${state.data.meta.tracked}`;
    const empty = total === 0;
    $('#emptyState').hidden = !empty;
    $('#hero').hidden = empty;
    $('.list-head').hidden = empty;
    $('#skeletonList').hidden = true;

    $('#filterCount').hidden = !hasFilters();
    $('#filterCount').textContent = filterCount();

    // 同步筛选面板选项（如果已打开）
    if (!$('#filterSheet').hidden) renderFilterOptions(facets, filters);

    checkWatches(items);
  }

  function hasFilters() {
    return state.language !== 'all' || state.category !== 'all' || Number(state.minGrowth) > 0;
  }

  function filterCount() {
    return ['language', 'category'].filter((k) => state[k] !== 'all').length + (Number(state.minGrowth) > 0 ? 1 : 0);
  }

  function renderTicker(items) {
    const top = [...items].sort((a, b) => b.growth.d1 - a.growth.d1).slice(0, 4);
    if (!top.length) {
      $('#ticker').innerHTML = '';
      return;
    }
    $('#ticker').innerHTML = top.map((it) => `
      <span class="ticker-item">
        <i>●</i><span>${esc(it.name)}</span><b>${fmtSigned(it.growth.d1)}</b>
      </span>`).join('');
  }

  function renderActiveFilters() {
    const pills = [];
    if (state.language !== 'all') pills.push(['language', state.language]);
    if (state.category !== 'all') {
      const label = state.data?.filters?.categories?.find((c) => c.id === state.category)?.label || state.category;
      pills.push(['category', label]);
    }
    if (Number(state.minGrowth) > 0) pills.push(['minGrowth', `周期新增 ≥ ${fmt(state.minGrowth)}`]);
    $('#activeFilters').innerHTML = pills.map(([key, label]) => `
      <span class="pill-tag">${esc(label)}
        <button type="button" data-clear="${key}" aria-label="移除筛选">${icon('close')}</button>
      </span>`).join('');
  }

  /* ---------------- 数据获取 ---------------- */
  function buildLocalData() {
    const ranking = buildRanking(state.db, {
      period: state.period,
      sort: state.sort,
      language: state.language,
      category: state.category,
      minGrowth: state.minGrowth
    });
    return {
      ...ranking,
      meta: {
        ...(state.db.meta || {}),
        tracked: Object.keys(state.db.repos || {}).length,
        hasToken: true,
        serverTime: new Date().toISOString()
      },
      filters: { periods: PERIODS, sorts: SORTS, categories: CATEGORIES }
    };
  }

  function syncUrl() {
    const p = new URLSearchParams();
    if (state.period !== '7d') p.set('period', state.period);
    if (state.sort !== 'heat') p.set('sort', state.sort);
    if (state.language !== 'all') p.set('language', state.language);
    if (state.category !== 'all') p.set('category', state.category);
    if (Number(state.minGrowth) > 0) p.set('min', state.minGrowth);
    const qs = p.toString();
    history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}`);
  }

  async function fetchTrending({ silent = false, force = false } = {}) {
    if (state.loading) return;
    state.loading = true;
    $('#btnRefresh').classList.add('is-spinning');
    if (!silent && !state.data) {
      $('#skeletonList').hidden = false;
      $('#emptyState').hidden = true;
    }
    try {
      const res = await fetch(`data.json${force ? `?t=${Date.now()}` : ''}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const db = await res.json();
      if (!db || !db.repos) throw new Error('数据格式错误');
      state.db = db;
      state.data = buildLocalData();
      state.visible = 19;
      localStorage.setItem(CACHE_KEY, JSON.stringify(db));
      render();
      $('#skeletonList').hidden = true;
    } catch (err) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        try {
          state.db = JSON.parse(cached);
          state.data = buildLocalData();
          render();
          toast('网络异常，已展示上次缓存数据');
        } catch { /* ignore */ }
      } else {
        toast('数据加载失败，请检查网络');
        $('#skeletonList').hidden = true;
        $('#emptyState').hidden = false;
      }
    } finally {
      state.loading = false;
      $('#btnRefresh').classList.remove('is-spinning');
    }
  }

  async function manualRefresh() {
    toast('正在同步最新榜单…', 1600);
    await fetchTrending({ silent: true, force: true });
    toast('数据已更新');
  }

  /* ---------------- 周期 / 筛选 ---------------- */
  function setPeriod(period) {
    state.period = period;
    state.visible = 19;
    const seg = $('#periodSeg');
    const buttons = $$('button', seg);
    buttons.forEach((b, i) => {
      const active = b.dataset.period === period;
      b.classList.toggle('is-active', active);
      if (active) seg.style.setProperty('--seg-index', i);
    });
    syncUrl();
    fetchTrending({ silent: true });
  }

  function openFilterSheet() {
    state.draft = {
      sort: state.sort,
      language: state.language,
      category: state.category,
      minGrowth: Number(state.minGrowth)
    };
    $('#filterSheet').hidden = false;
    $('#filterBackdrop').hidden = false;
    requestAnimationFrame(() => {
      $('#filterSheet').classList.add('is-open');
      $('#filterBackdrop').classList.add('is-open');
    });
    renderFilterOptions(state.data?.facets, state.data?.filters);
  }

  function closeSheet(id) {
    const sheet = $(`#${id}`);
    if (!sheet) return;
    sheet.classList.remove('is-open');
    const backdrop = $(`#${id.replace('Sheet', 'Backdrop')}`);
    if (backdrop) backdrop.classList.remove('is-open');
    setTimeout(() => {
      sheet.hidden = true;
      if (backdrop) backdrop.hidden = true;
    }, 320);
  }

  function renderFilterOptions(facets, filters) {
    if (!filters) return;
    const draft = state.draft || state;
    $('#sortOptions').innerHTML = Object.entries(filters.sorts).map(([key, label]) => `
      <button class="option-btn ${draft.sort === key ? 'is-active' : ''}" data-sort="${key}" type="button">${esc(label)}</button>
    `).join('');

    const langs = facets?.languages || [];
    $('#languageOptions').innerHTML = [
      `<button class="chip ${draft.language === 'all' ? 'is-active' : ''}" data-lang="all" type="button">全部</button>`,
      ...langs.map((l) => `<button class="chip ${draft.language === l.name ? 'is-active' : ''}" data-lang="${esc(l.name)}" type="button">
        <i class="dot" style="--lang-color:${LANG_COLORS[l.name] || '#7d8ea3'}"></i>${esc(l.name)}<span class="cnt">${l.count}</span>
      </button>`)
    ].join('');

    const catCounts = new Map((facets?.categories || []).map((c) => [c.id, c.count]));
    $('#categoryOptions').innerHTML = [
      `<button class="chip ${draft.category === 'all' ? 'is-active' : ''}" data-cat="all" type="button">全部</button>`,
      ...(filters.categories || []).map((c) => {
        const count = catCounts.get(c.id);
        if (!count) return '';
        return `<button class="chip ${draft.category === c.id ? 'is-active' : ''}" data-cat="${c.id}" type="button">${esc(c.label)}<span class="cnt">${count}</span></button>`;
      })
    ].join('');

    const range = $('#minGrowth');
    range.value = Math.min(2000, Number(draft.minGrowth) || 0);
    updateRangeHint();
    range.style.setProperty('--fill', `${(Number(range.value) / 2000) * 100}%`);
  }

  function updateRangeHint() {
    const v = Number($('#minGrowth').value);
    $('#minGrowthHint').textContent = v === 0 ? '不限' : `+${fmt(v)} 以上`;
    $('#minGrowth').style.setProperty('--fill', `${(v / 2000) * 100}%`);
  }

  function applyFilters() {
    state.sort = state.draft.sort;
    state.language = state.draft.language;
    state.category = state.draft.category;
    state.minGrowth = Number(state.draft.minGrowth);
    state.visible = 19;
    closeSheet('filterSheet');
    syncUrl();
    fetchTrending({ silent: true });
  }

  function resetFilters() {
    state.draft = { sort: 'heat', language: 'all', category: 'all', minGrowth: 0 };
    renderFilterOptions(state.data?.facets, state.data?.filters);
  }

  /* ---------------- 关注 / 通知 ---------------- */
  function loadWatches() {
    try {
      state.watches = JSON.parse(localStorage.getItem(WATCH_KEY) || '{}');
    } catch { state.watches = {}; }
    try {
      state.watchCache = JSON.parse(localStorage.getItem('sr:watchCache:v1') || '{}');
    } catch { state.watchCache = {}; }
    try {
      const prefs = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
      state.notifyThreshold = Number(prefs.threshold || 50);
    } catch { /* ignore */ }
    $('#thresholdSelect').value = String(state.notifyThreshold);
  }

  function saveWatches() {
    localStorage.setItem(WATCH_KEY, JSON.stringify(state.watches));
    localStorage.setItem('sr:watchCache:v1', JSON.stringify(state.watchCache));
    updateNotifyUi();
  }

  function snapshotOf(item) {
    return {
      fullName: item.fullName, owner: item.owner, name: item.name, avatar: item.avatar,
      description: item.description, language: item.language, category: item.category,
      stars: item.stars, growth: item.growth, velocity: item.velocity, trend: item.trend,
      heat: item.heat, spark: item.spark, url: item.url,
      at: Date.now()
    };
  }

  function toggleWatch(fullName) {
    if (state.watches[fullName]) {
      delete state.watches[fullName];
      toast('已取消关注');
    } else {
      const source = findItem(fullName) || state.watchCache[fullName];
      state.watches[fullName] = {
        at: Date.now(),
        lastStars: source?.stars ?? null
      };
      if (source) state.watchCache[fullName] = { ...snapshotOf(source) };
      toast('已关注，点击「我的 → 开启通知」接收星标提醒');
      if ('Notification' in window && Notification.permission === 'default') {
        requestNotifyPermission(false);
      }
    }
    saveWatches();
    refreshWatchUi();
    // 局部刷新铃铛状态
    if (state.data) {
      $$('[data-watch]').forEach((btn) => {
        if (btn.dataset.watch !== fullName) return;
        const on = Boolean(state.watches[fullName]);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
        btn.innerHTML = icon(on ? 'bell-on' : 'bell');
      });
    }
  }

  function findItem(fullName) {
    return state.data?.items?.find((i) => i.fullName === fullName) || null;
  }

  function refreshWatchUi() {
    const names = Object.keys(state.watches);
    $('#watchCount').textContent = names.length ? `${names.length} 个项目` : '';
    $('#watchDot').hidden = names.length === 0;
    $('#watchEmpty').hidden = names.length > 0;
    $('#watchNotice').hidden = names.length === 0;

    const list = names
      .map((n) => state.watchCache[n])
      .filter(Boolean)
      .map((cached) => {
        const fresh = findItem(cached.fullName);
        const merged = fresh ? { ...cached, ...fresh } : cached;
        const days = state.periodDays || 7;
        return { ...merged, growth: merged.growth || {}, periodGrowth: (merged.growth && merged.growth[`d${days}`]) ?? 0 };
      });

    $('#watchList').innerHTML = list.map((item, i) => {
      const tMeta = TREND_META[item.trend] || TREND_META['平稳'];
      return `<article class="repo-card" data-name="${esc(item.fullName)}" style="--i:${i}">
        <div class="rank top">★</div>
        ${avatarBlock(item)}
        <div class="repo-main">
          <div class="repo-name"><span class="name">${esc(item.name)}</span><span class="owner">@${esc(item.owner)}</span></div>
          <p class="repo-desc">${esc(item.description || '暂无项目简介')}</p>
          <div class="repo-meta">
            ${langDot(item.language)}
            <span class="meta-item">${icon('star')}${fmt(item.stars)}</span>
            <span class="meta-item">${fmt(item.velocity || 0)}/时</span>
            <span class="trend-chip ${tMeta.cls}">${tMeta.icon}${esc(item.trend || '平稳')}</span>
          </div>
        </div>
        <div class="repo-side">
          <span class="growth-num">${fmtSigned(item.periodGrowth)}</span>
          <span class="growth-cap">${state.periodLabel || '7天'}新增</span>
          <button class="bell-btn on" data-watch="${esc(item.fullName)}" type="button" aria-label="取消关注">${icon('bell-on')}</button>
        </div>
      </article>`;
    }).join('');

    updateNotifyUi();
  }

  async function mergeWatchData(items) {
    let changed = false;
    for (const item of items) {
      if (state.watches[item.fullName]) {
        state.watchCache[item.fullName] = { ...snapshotOf(item) };
        changed = true;
      }
    }
    if (changed) localStorage.setItem('sr:watchCache:v1', JSON.stringify(state.watchCache));
  }

  function hydrateWatchCache() {
    if (!state.db) return;
    let changed = false;
    for (const fullName of Object.keys(state.watches)) {
      if (findItem(fullName)) continue;
      const d = buildDetail(state.db, fullName);
      if (!d) continue;
      state.watchCache[fullName] = {
        fullName: d.fullName, owner: d.owner, name: d.name, avatar: d.avatar,
        description: d.description, language: d.language, category: d.category,
        stars: d.metrics.stars, growth: d.metrics.growth, velocity: d.metrics.velocity,
        trend: d.metrics.trend, heat: d.heat,
        spark: (d.daily || []).map((p) => p.delta),
        url: d.url
      };
      changed = true;
    }
    if (changed) localStorage.setItem('sr:watchCache:v1', JSON.stringify(state.watchCache));
    refreshWatchUi();
  }

  function checkWatches(items) {
    if (!items) return;
    mergeWatchData(items);
    const granted = 'Notification' in window && Notification.permission === 'granted';
    let changed = false;
    for (const [fullName, watch] of Object.entries(state.watches)) {
      const fresh = items.find((i) => i.fullName === fullName) || state.watchCache[fullName];
      if (!fresh || typeof fresh.stars !== 'number') continue;
      if (watch.lastStars === null || watch.lastStars === undefined) {
        watch.lastStars = fresh.stars;
        changed = true;
        continue;
      }
      const delta = fresh.stars - watch.lastStars;
      if (delta >= state.notifyThreshold && granted) {
        showNotification(fresh, delta);
        watch.lastStars = fresh.stars;
        changed = true;
      }
    }
    if (changed) localStorage.setItem(WATCH_KEY, JSON.stringify(state.watches));
    refreshWatchUi();
    if (Object.keys(state.watches).length) hydrateWatchCache();
  }

  async function showNotification(item, delta) {
    try {
      const reg = await navigator.serviceWorker.ready;
      reg.showNotification('高星雷达 · 星标激增', {
        body: `${item.fullName} 新增 ${fmtExact(delta)} 个星标，当前 ${fmt(item.stars)}。`,
        icon: new URL('icons/icon-192.png', location.href).href,
        badge: new URL('icons/favicon-32.png', location.href).href,
        tag: `star-${item.fullName}`,
        data: { url: `./?repo=${encodeURIComponent(item.fullName)}`, name: item.fullName }
      });
    } catch { /* 通知失败不阻塞 */ }
  }

  async function requestNotifyPermission(fromAction = false) {
    if (!('Notification' in window)) {
      toast('当前浏览器不支持系统通知');
      return;
    }
    if (Notification.permission === 'granted') {
      toast('通知已开启');
      updateNotifyUi();
      return;
    }
    const res = await Notification.requestPermission();
    updateNotifyUi();
    if (res === 'granted') {
      toast('通知已开启，关注项目星标增长时将提醒你');
      if (fromAction) {
        try {
          const reg = await navigator.serviceWorker.ready;
          reg.showNotification('高星雷达 · 通知已开启', {
            body: `已关注 ${Object.keys(state.watches).length} 个项目。新增星标达到 +${state.notifyThreshold} 时提醒你。`,
            icon: new URL('icons/icon-192.png', location.href).href,
            tag: 'star-welcome'
          });
        } catch { /* 忽略 */ }
      }
    } else {
      if (fromAction) toast('通知权限被拒绝，可在系统设置中重新开启');
    }
  }

  function updateNotifyUi() {
    const btn = $('#btnNotify');
    const label = $('#notifyState');
    if (!('Notification' in window)) {
      label.textContent = '当前浏览器不支持系统通知';
      btn.textContent = '不支持';
      btn.disabled = true;
      return;
    }
    if (Notification.permission === 'granted') {
      btn.textContent = '已开启';
      btn.disabled = true;
      label.textContent = `已关注 ${Object.keys(state.watches).length} 个项目，新增 ≥ ${state.notifyThreshold} 星标时提醒`;
    } else if (Notification.permission === 'denied') {
      btn.textContent = '已禁用';
      btn.disabled = false;
      label.textContent = '通知权限被拒绝，请在系统设置中允许通知';
    } else {
      btn.textContent = '开启';
      btn.disabled = false;
      label.textContent = '开启后可接收已关注项目的增长提醒';
    }
  }

  /* ---------------- 详情 ---------------- */
  async function openDetail(fullName) {
    const el = $('#detail');
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => el.classList.add('is-open'));
    $('#detailBody').innerHTML = `<div class="detail-loading">${icon('radar')}<span>正在读取项目数据…</span></div>`;
    try {
      if (!state.db) throw new Error('数据尚未加载');
      const repo = buildDetail(state.db, fullName);
      if (!repo) throw new Error('not found');
      repo.meta = state.db.meta;
      state.detail = repo;
      renderDetail(repo);
    } catch {
      $('#detailBody').innerHTML = '<div class="empty"><p>项目数据读取失败</p></div>';
    }
  }

  function closeDetail() {
    const el = $('#detail');
    el.classList.remove('is-open');
    document.body.style.overflow = '';
    setTimeout(() => { el.hidden = true; }, 360);
  }

  function renderDetail(repo) {
    const m = repo.metrics;
    const watched = Boolean(state.watches[repo.fullName]);
    const tMeta = TREND_META[m.trend] || TREND_META['平稳'];
    const history = (repo.history || []).slice(-90);
    const daily = repo.daily || [];
    const maxDaily = Math.max(...daily.map((d) => d.delta), 1);

    $('#detailBody').innerHTML = `
      <div class="detail-hero">
        ${avatarBlock({ owner: repo.owner, avatar: repo.avatar }, 'lg')}
        <div class="detail-title">
          <h2 id="detailName"><span class="owner">${esc(repo.owner)} /</span><br>${esc(repo.name)}</h2>
          <div class="detail-tags">
            <span class="cat-tag">${esc(repo.category?.label || '其他')}</span>
            ${langDot(repo.language)}
            <span class="trend-chip ${tMeta.cls}">${tMeta.icon} ${esc(m.trend)} · ${m.momentum.toFixed(2)}x</span>
            ${m.isNew ? '<span class="new-chip">新项目</span>' : ''}
          </div>
        </div>
      </div>
      <p class="detail-desc">${esc(repo.description || '暂无项目简介')}</p>

      <dl class="stat-grid">
        <div class="stat accent"><dt>24 小时新增</dt><dd>${fmtSigned(m.growth.d1)}<small>星</small></dd></div>
        <div class="stat accent"><dt>7 天新增</dt><dd>${fmtSigned(m.growth.d7)}<small>星</small></dd></div>
        <div class="stat accent"><dt>30 天新增</dt><dd>${fmtSigned(m.growth.d30)}<small>星</small></dd></div>
        <div class="stat warn"><dt>增长速率</dt><dd>${fmt(m.velocity)}<small>星/时</small></dd></div>
        <div class="stat cool"><dt>7 天增长率</dt><dd>${m.rate7.toFixed(1)}<small>%</small></dd></div>
        <div class="stat"><dt>总星标</dt><dd>${fmt(repo.stars)}</dd></div>
        <div class="stat"><dt>Fork</dt><dd>${fmt(repo.forks)}</dd></div>
        <div class="stat"><dt>热度指数</dt><dd>${repo.heat}<small>/ 100</small></dd></div>
        <div class="stat"><dt>项目年龄</dt><dd>${m.ageDays != null ? Math.round(m.ageDays / 30) : '—'}<small>${m.ageDays != null ? '个月' : ''}</small></dd></div>
      </dl>

      <div class="chart-card">
        <div class="chart-head"><span>星标增长趋势 · 近 90 天</span><em>累计星标</em></div>
        <div class="chart-wrap" id="chartWrap" data-labels="${esc(history.map((p) => p.d).join(','))}">
          ${largeChart(history)}
          <div class="chart-tip" id="chartTip"></div>
        </div>
        <div class="bars">
          ${daily.map((d, i) => `<i class="${i === daily.length - 1 ? 'today' : ''}" style="height:${Math.max(3, (d.delta / maxDaily) * 100)}%" title="${d.d}: +${d.delta}"></i>`).join('')}
        </div>
        <div class="bars-cap"><span>30 天前</span><span>每日新增</span><span>今天</span></div>
      </div>

      <div class="info-list">
        <div class="info-row"><span>创建时间</span><b>${dateLabel(repo.createdAt)}</b></div>
        <div class="info-row"><span>最近推送</span><b>${relTime(repo.pushedAt)}</b></div>
        <div class="info-row"><span>许可证</span><b>${esc(repo.license || '未标注')}</b></div>
        <div class="info-row"><span>项目主页</span><b>${repo.homepage ? `<a href="${esc(repo.homepage)}" target="_blank" rel="noopener noreferrer">访问</a>` : '—'}</b></div>
        <div class="info-row"><span>热度排名</span><b>${esc(repo.category?.label || '其他')} · 指数 ${repo.heat}</b></div>
        <div class="info-row"><span>数据更新</span><b>${relTime(repo.meta?.updatedAt)}</b></div>
      </div>
      ${m.estimated ? '<p class="detail-note">部分时间窗口的历史快照不足，增长数据按已有区间外推估算；运行采集器后可获得精确值。</p>' : ''}
      ${repo.metricsSource === 'sampled' ? '<p class="detail-note">近期曲线基于 GitHub stargazers 时间戳采样回填。</p>' : ''}
    `;

    $('#detailFoot').innerHTML = `
      <a class="btn-primary" href="${esc(repo.url)}" target="_blank" rel="noopener noreferrer">
        ${icon('github')} 在 GitHub 打开
      </a>
      <button class="btn-sub ${watched ? 'on' : ''}" id="btnDetailWatch" type="button">
        ${icon(watched ? 'bell-on' : 'bell')} ${watched ? '已订阅' : '订阅提醒'}
      </button>
    `;

    $('#btnDetailWatch').addEventListener('click', () => {
      const item = snapshotOf({
        ...repo,
        growth: m.growth, velocity: m.velocity, trend: m.trend, heat: repo.heat,
        spark: daily.map((d) => d.delta)
      });
      state.watchCache[repo.fullName] = item;
      toggleWatch(repo.fullName);
      renderDetail(repo);
    });

    bindChartScrub(history);
  }

  function bindChartScrub(history) {
    const wrap = $('#chartWrap');
    const tip = $('#chartTip');
    if (!wrap || !tip || !history.length) return;
    const move = (clientX) => {
      const rect = wrap.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const idx = Math.round(ratio * (history.length - 1));
      const p = history[idx];
      if (!p) return;
      tip.innerHTML = `${p.d.slice(5)} · <b>${fmt(p.s)}</b> ⭐`;
      tip.style.left = `${(idx / Math.max(1, history.length - 1)) * 100}%`;
      tip.classList.add('show');
    };
    wrap.addEventListener('pointermove', (e) => move(e.clientX));
    wrap.addEventListener('pointerdown', (e) => move(e.clientX));
    wrap.addEventListener('pointerleave', () => tip.classList.remove('show'));
  }

  /* ---------------- 安装 ---------------- */
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function isIOS() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function defaultPlatform() {
    if (isIOS()) return 'ios';
    if (/android/i.test(navigator.userAgent)) return 'android';
    return 'desktop';
  }

  function setupInstall() {
    if (isStandalone()) {
      $('#btnInstall').hidden = true;
      return;
    }
    if (isIOS()) $('#btnInstall').hidden = false;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredPrompt = e;
      $('#btnInstall').hidden = false;
    });
    window.addEventListener('appinstalled', () => {
      state.deferredPrompt = null;
      $('#btnInstall').hidden = true;
      toast('已安装到桌面，欢迎使用高星雷达');
    });
  }

  async function triggerInstall() {
    if (state.deferredPrompt) {
      state.deferredPrompt.prompt();
      const choice = await state.deferredPrompt.userChoice;
      state.deferredPrompt = null;
      if (choice?.outcome === 'accepted') toast('正在安装…');
      return;
    }
    openInstallGuide(isIOS() ? 'ios' : defaultPlatform());
  }

  function openInstallGuide(platform = defaultPlatform()) {
    const sheet = $('#installSheet');
    sheet.hidden = false;
    $('#installBackdrop').hidden = false;
    $('#installBody').innerHTML = buildInstallBody(platform);
    requestAnimationFrame(() => {
      sheet.classList.add('is-open');
      $('#installBackdrop').classList.add('is-open');
    });
    bindInstallTabs();
  }

  function buildInstallBody(platform) {
    const steps = {
      ios: [
        '用 <b>Safari 浏览器</b>打开本页面（微信 / 夸克等内置浏览器不支持安装）。',
        '点击底部工具栏的 <b>分享按钮</b>（方框 + 向上箭头）。',
        '在弹出菜单中选择 <b>「添加到主屏幕」</b>，然后点击右上角「添加」。',
        '桌面会出现「高星雷达」图标，打开即为全屏应用。'
      ],
      android: [
        '使用 <b>Chrome / Edge / 三星浏览器</b>打开本页面。',
        '点击右上角 <b>⋮ 菜单</b>，选择 <b>「安装应用」</b> 或「添加到主屏幕」。',
        '若出现安装弹窗，点击 <b>「安装」</b> 即可。',
        '安装后从桌面图标启动，支持离线查看上次数据。'
      ],
      desktop: [
        '使用 <b>Chrome / Edge</b> 打开本页面。',
        '点击地址栏右侧的 <b>安装图标</b>（显示器带箭头）。',
        '或打开浏览器菜单 → <b>「安装 高星雷达」</b>。',
        '安装后将作为独立窗口运行，可从任务栏 / 程序坞启动。'
      ]
    };
    const installed = isStandalone();
    return `
      <div class="install-hero">
        <img src="icons/icon-192.png" alt="高星雷达图标" />
        <div><strong>GitHub 新晋高星雷达</strong><span>轻量 PWA · 离线可用 · 无广告</span></div>
      </div>
      ${installed ? '<div class="install-note">当前已以独立应用模式运行。</div>' : `
        <div class="platform-tabs">
          <button data-platform="ios" class="${platform === 'ios' ? 'is-active' : ''}">iPhone</button>
          <button data-platform="android" class="${platform === 'android' ? 'is-active' : ''}">Android</button>
          <button data-platform="desktop" class="${platform === 'desktop' ? 'is-active' : ''}">桌面端</button>
        </div>
        <div class="steps">
          ${steps[platform].map((s, i) => `<div class="step"><span class="step-num">${i + 1}</span><p>${s}</p></div>`).join('')}
        </div>
      `}
      ${state.deferredPrompt ? '<button class="btn-primary" id="btnInstallNow" style="width:100%" type="button">立即安装</button>' : ''}
      <div class="install-note" style="margin-top:14px">安装要求：页面需通过 HTTPS 访问（localhost 调试除外）。首次打开后，数据会缓存到本地，弱网或离线时依然可以查看上次榜单。</div>
    `;
  }

  function bindInstallTabs() {
    $$('#installBody [data-platform]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('#installBody').innerHTML = buildInstallBody(btn.dataset.platform);
        bindInstallTabs();
      });
    });
    const now = $('#btnInstallNow');
    if (now) {
      now.addEventListener('click', async () => {
        closeSheet('installSheet');
        await triggerInstall();
      });
    }
  }

  /* ---------------- 下拉刷新 ---------------- */
  function setupPullToRefresh() {
    const el = document.createElement('div');
    el.className = 'ptr';
    el.innerHTML = `${icon('refresh')}<span>下拉刷新</span>`;
    document.body.appendChild(el);
    let startY = null;
    let pulling = false;

    window.addEventListener('touchstart', (e) => {
      if (window.scrollY > 0 || state.view !== 'radar' || !$('#detail').hidden) return;
      startY = e.touches[0].clientY;
      pulling = false;
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (startY === null) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 12 && window.scrollY <= 0) {
        pulling = true;
        const capped = Math.min(110, dy);
        el.style.transform = `translateX(-50%) translateY(${capped - 30}px)`;
        el.classList.add('visible');
        el.querySelector('span').textContent = capped > 70 ? '松开刷新' : '下拉刷新';
      }
    }, { passive: true });

    window.addEventListener('touchend', () => {
      if (startY === null) return;
      const visible = el.classList.contains('visible');
      const triggered = pulling && el.querySelector('span').textContent === '松开刷新';
      startY = null;
      pulling = false;
      el.classList.remove('visible');
      el.style.transform = '';
      el.querySelector('span').textContent = '下拉刷新';
      if (visible && triggered) {
        el.classList.add('spin');
        manualRefresh().finally(() => setTimeout(() => el.classList.remove('spin'), 600));
      }
    }, { passive: true });
  }

  /* ---------------- 视图切换 ---------------- */
  function switchView(view) {
    state.view = view;
    ['radar', 'watch', 'more'].forEach((v) => {
      $(`#view-${v}`).hidden = v !== view;
    });
    $$('.tabbar button').forEach((b) => b.classList.toggle('is-active', b.dataset.view === view));
    if (view === 'watch') refreshWatchUi();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    $('#periodSeg').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-period]');
      if (btn) setPeriod(btn.dataset.period);
    });

    $('#btnRefresh').addEventListener('click', manualRefresh);
    $('#btnInstall').addEventListener('click', triggerInstall);
    $('#btnInstallGuide').addEventListener('click', () => openInstallGuide());
    $('#btnForceRefresh').addEventListener('click', manualRefresh);

    $('#btnFilter').addEventListener('click', openFilterSheet);
    $('#filterBackdrop').addEventListener('click', () => closeSheet('filterSheet'));
    $('#installBackdrop').addEventListener('click', () => closeSheet('installSheet'));
    $$('[data-close-sheet]').forEach((btn) => btn.addEventListener('click', () => closeSheet(btn.dataset.closeSheet)));

    $('#filterSheet').addEventListener('click', (e) => {
      const sortBtn = e.target.closest('[data-sort]');
      if (sortBtn) {
        state.draft.sort = sortBtn.dataset.sort;
        $$('#sortOptions .option-btn').forEach((b) => b.classList.toggle('is-active', b === sortBtn));
      }
      const langBtn = e.target.closest('[data-lang]');
      if (langBtn) {
        state.draft.language = langBtn.dataset.lang;
        $$('#languageOptions .chip').forEach((b) => b.classList.toggle('is-active', b === langBtn));
      }
      const catBtn = e.target.closest('[data-cat]');
      if (catBtn) {
        state.draft.category = catBtn.dataset.cat;
        $$('#categoryOptions .chip').forEach((b) => b.classList.toggle('is-active', b === catBtn));
      }
    });

    $('#minGrowth').addEventListener('input', (e) => {
      if (state.draft) state.draft.minGrowth = Number(e.target.value);
      updateRangeHint();
    });

    $('#btnApplyFilter').addEventListener('click', applyFilters);
    $('#btnResetFilter').addEventListener('click', resetFilters);
    $('#btnResetEmpty').addEventListener('click', () => {
      state.language = 'all';
      state.category = 'all';
      state.minGrowth = 0;
      state.sort = 'heat';
      syncUrl();
      fetchTrending();
    });

    $('#activeFilters').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clear]');
      if (!btn) return;
      const key = btn.dataset.clear;
      if (key === 'language') state.language = 'all';
      if (key === 'category') state.category = 'all';
      if (key === 'minGrowth') state.minGrowth = 0;
      syncUrl();
      fetchTrending({ silent: true });
    });

    document.addEventListener('click', (e) => {
      const watchBtn = e.target.closest('[data-watch]');
      if (watchBtn) {
        e.stopPropagation();
        toggleWatch(watchBtn.dataset.watch);
        return;
      }
      const card = e.target.closest('.repo-card, .hero-card');
      if (card && card.dataset.name) openDetail(card.dataset.name);
    });

    $$('.tabbar button').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    $('#btnCloseDetail').addEventListener('click', closeDetail);
    $('#btnShare').addEventListener('click', async () => {
      const repo = state.detail;
      if (!repo) return;
      const shareData = { title: `${repo.fullName} · 高星雷达`, text: repo.description, url: repo.url };
      if (navigator.share) {
        try { await navigator.share(shareData); } catch { /* 用户取消 */ }
      } else {
        try {
          await navigator.clipboard.writeText(repo.url);
          toast('项目链接已复制');
        } catch { toast(repo.url); }
      }
    });

    $('#btnNotify').addEventListener('click', () => requestNotifyPermission(true));
    $('#thresholdSelect').addEventListener('change', (e) => {
      state.notifyThreshold = Number(e.target.value);
      localStorage.setItem(PREF_KEY, JSON.stringify({ threshold: state.notifyThreshold }));
      updateNotifyUi();
      toast(`提醒阈值已设为 +${state.notifyThreshold} 星`);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if ($('#detail').classList.contains('is-open')) closeDetail();
        closeSheet('filterSheet');
        closeSheet('installSheet');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.data) {
        const age = Date.now() - Date.parse(state.data.meta.updatedAt || 0);
        if (age > 5 * 60000) fetchTrending({ silent: true });
      }
    });

    window.addEventListener('popstate', () => {
      if ($('#detail').classList.contains('is-open')) closeDetail();
    });
  }

  /* ---------------- 启动 ---------------- */
  function initFromUrl() {
    const p = new URLSearchParams(location.search);
    const period = p.get('period');
    if (['1d', '7d', '30d'].includes(period)) state.period = period;
    const sort = p.get('sort');
    if (['heat', 'growth', 'velocity', 'rate', 'stars'].includes(sort)) state.sort = sort;
    if (p.get('language')) state.language = p.get('language');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('min')) state.minGrowth = Number(p.get('min')) || 0;

    const seg = $('#periodSeg');
    const buttons = $$('button', seg);
    buttons.forEach((b, i) => {
      const active = b.dataset.period === state.period;
      b.classList.toggle('is-active', active);
      if (active) seg.style.setProperty('--seg-index', i);
    });
  }

  async function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.register('sw.js', { scope: './' });
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            toast('新版本已就绪，重新打开应用即可更新', 3200);
          }
        });
      });
    } catch (err) {
      console.warn('Service Worker 注册失败', err);
    }
  }

  function boot() {
    initFromUrl();
    loadWatches();
    bindEvents();
    setupInstall();
    setupPullToRefresh();
    updateNotifyUi();
    refreshWatchUi();

    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) {
      try {
        state.db = JSON.parse(cached);
        state.data = buildLocalData();
        render();
      } catch { /* ignore */ }
    }

    fetchTrending({ silent: Boolean(cached) });
    registerSW();

    setInterval(() => {
      if (state.data) $('#freshnessText').textContent = relTime(state.data.meta.updatedAt);
    }, 30000);

    setInterval(() => {
      if (document.visibilityState === 'visible') fetchTrending({ silent: true });
    }, 300000);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data?.type === 'open-repo' && event.data.name) openDetail(event.data.name);
      });
    }

    const deepRepo = new URLSearchParams(location.search).get('repo');
    if (deepRepo) setTimeout(() => openDetail(deepRepo), 600);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

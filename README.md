# GitHub 新晋高星雷达

以 **星标增量** 为核心指标的 GitHub 开源项目热度雷达。纯 PWA 实现，可直接安装到 iOS / Android 手机桌面，全屏启动、离线可看。

> 追踪维度：24 小时 / 7 天 / 30 天星标增量、增长速率（星/小时）、增长率、动量加速度，并据此计算 0–100 的热度指数。

## 在线使用（固定地址）

**https://eloran-27.github.io/star-radar/**

- GitHub Pages 托管，GitHub Actions 每 30 分钟自动采集并部署
- 无需本机常开、无需注册账号、无需 Token
- 手机浏览器打开即可「添加到主屏幕」，断网可查看最近一次榜单

---

## 功能

- **飙升榜**：按综合热度、周期增量、增长速率、增长率、总星数排序
- **多维筛选**：时间周期（24h / 7d / 30d）、编程语言、项目分类、最小增量
- **趋势曲线**：卡片迷你曲线 + 详情页 90 天累计曲线与 30 天逐日增量柱状图
- **项目详情**：指标总览、许可、创建时间、最近推送、一键跳转 GitHub
- **星标提醒**：关注项目后可设置阈值（+20 / +50 / +100 / +500），数据刷新时通过系统通知提醒
- **桌面安装引导**：Android / iOS / 桌面端分平台步骤，支持 `beforeinstallprompt` 一键安装
- **离线可用**：Service Worker 缓存应用外壳与最近一次榜单
- 无广告、无账号、无第三方统计；前端资源合计约 **675 KB**（含 100 个项目的快照数据）

## 本地开发（可选）

需要 Node.js ≥ 18（无任何 npm 依赖）。

```bash
npm start          # 启动 Web 服务，默认 http://localhost:8787
```

前端直接读取 `web/data.json` 静态快照，本地服务同时提供采集 API 与定时器。

首次打开即可看到内置的 100 个真实 GitHub 高星项目（元数据来自 GitHub 搜索 API）。

### 采集实时数据（推荐）

```bash
# Windows PowerShell
$env:GITHUB_TOKEN="ghp_xxx"; npm start

# macOS / Linux
GITHUB_TOKEN=ghp_xxx npm start
```

- 不带 Token：60 次/小时的匿名限额，服务会每 30 分钟轮换采集 25 个项目（约 1.5 小时覆盖全量，满足 ≤2 小时延迟）。
- 带 Token：5000 次/小时，每个周期采集全部项目。
- 可选：`npm run collect` 手动采集一次、`npm run discover` 发现新项目。

### 回填真实星标历史（可选）

GitHub 不提供逐日星标历史，本项目提供基于 stargazers 时间戳的采样回填：

```bash
# 需 Token；默认回填星数最多的 20 个项目
GITHUB_TOKEN=ghp_xxx npm run backfill
```

### 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `GITHUB_TOKEN` | 空 | GitHub Personal Access Token（只读 public_repo 即可） |
| `PORT` | `8787` | 服务端口 |
| `COLLECT_INTERVAL_MIN` | `30` | 星标快照间隔（分钟） |
| `DISCOVER_INTERVAL_MIN` | `360` | 发现新项目间隔（分钟） |
| `MAX_TRACKED` | `100` / `300` | 追踪上限（无 Token / 有 Token） |
| `COLLECT_DISABLED` | 空 | 设为 `1` 可关闭内置定时采集 |

## 安装到手机桌面

线上版本已通过 HTTPS 提供：

**https://eloran-27.github.io/star-radar/**

- **Android（Chrome / Edge / 三星 / 小米 / OPPO / vivo 等 Chromium 内核）**：菜单 → 安装应用 / 添加到主屏幕；页面内也会出现「安装」按钮。
- **iOS / iPadOS（Safari 16.4+）**：分享按钮 → 添加到主屏幕。已配置 `apple-touch-icon`、`black-translucent` 状态栏与安全区适配。
- **桌面 Chrome / Edge**：地址栏右侧安装图标。

本地调试时，PWA 安装要求 `localhost` 或 HTTPS；可部署到任意静态托管（GitHub Pages / Cloudflare Pages 等）。

## 数据与算法

### 采集

1. **线上（GitHub Actions）**：`.github/workflows/deploy.yml` 每 30 分钟运行 `scripts/cloud-collect.js`，使用 Actions 内置 `GITHUB_TOKEN` 刷新全部项目，写入 `web/data.json` 后部署 Pages；快照以单提交形式保存到 `data` 分支，避免仓库历史膨胀。
2. `discover` 通过 GitHub Search API 发现近半年高星新项目，并按语言 / 分类做多样性配额。
3. 本地 `collect` 每 30 分钟为追踪项目写入当日星标快照（`history: [{ d, s }]`），支持 ETag 条件请求节省限额。
4. 本地 `backfill` 读取 stargazers 的 `starred_at`，还原最近 30 天的真实日增曲线。

### 指标

- 周期增量：当前星标数 − N 天前快照（历史不足时按已有区间外推并标记为估算）
- 增长速率：日增 / 24（星/小时）
- 增长率：周期增量 / 周期起点星数
- 动量：`当日速率 ÷ 7 日均速率`，用于判定「飙升 / 升温 / 平稳 / 降温」
- 热度指数（0–100）：

```text
raw = 0.5·log10(1 + 日增×4)
    + 0.3·log10(1 + 周均日增×2)
    + 0.1·log10(1 + 月均日增)
    + 0.1·log10(1 + min(动量,6)×10)
heat = raw / 全量项目最大 raw × 100
```

## API（本地服务）

线上静态版本不依赖这些接口：榜单与指标在浏览器内基于 `data.json` 计算。以下接口仅用于本地 Node 服务或二次开发：

| 接口 | 说明 |
| --- | --- |
| `GET /api/trending?period=7d&sort=heat&language=all&category=all&minGrowth=0` | 榜单（`period`: `1d/7d/30d`；`sort`: `heat/growth/velocity/rate/stars`） |
| `GET /api/repo?name=owner/repo` | 项目详情（含 90 天历史与 30 天逐日增量） |
| `GET /api/meta` | 数据新鲜度、追踪数量、筛选项 |
| `POST /api/refresh` | 触发一次采集（120 秒冷却，后台执行） |

## 目录结构

```text
web/                     PWA 静态站点（GitHub Pages 发布目录）
  index.html  app.js  styles.css  sw.js  manifest.webmanifest  data.json
  metrics.js             增长指标与热度排序（浏览器 / Node 共用）
  categories.js          分类规则（浏览器 / Node 共用）
  icons/                 PWA 图标
scripts/
  cloud-collect.js       GitHub Actions 采集（Actions Token）
  seed.js  make-icons.js 种子数据 / 图标生成
.github/workflows/
  deploy.yml             每 30 分钟采集 + 部署 Pages
server/                  本地 Node 服务（可选，零依赖）
  index.js collector.js scoring.js store.js categories.js config.js
data/db.json             本地快照源
```

## 验证结果

已完成自动化验收（Edge Chromium，CDP 移动设备模拟 + 线上 GitHub Pages）：

| 检查项 | 结果 |
| --- | --- |
| 线上地址 `https://eloran-27.github.io/star-radar/` | 200，100 个项目 |
| Manifest 解析错误 / 可安装性错误（`Page.getAppManifest`、`Page.getInstallabilityErrors`） | 0 / 0 |
| Service Worker 注册、激活并接管页面（子路径 scope） | 通过 |
| 断网后重新加载（19 张卡片 + 榜单数据） | 通过 |
| 390×844 / 320×720 移动视口横向溢出 | 无（`scrollWidth === viewport`） |
| 筛选项（19 种语言 / 10 个分类）、周期切换、详情、关注、设置页 | 全部通过，无控制台错误 |
| GitHub Actions 首次部署 | 成功（25 秒） |
| 资源体积 | 675 KB（含 100 个项目快照，远低于 5 MB） |

**实体机复测清单**（发布前建议执行一次）：iPhone Safari 添加到主屏幕并断网启动；Android Chrome 安装后验证全屏、离线与通知权限；HarmonyOS 浏览器确认「添加到桌面」入口。自动化测试无法替代实体设备验证，iOS 的安装入口依赖 Safari 分享菜单。

## 已知边界

- 星标提醒在应用打开 / 前台刷新时检测，未接入服务端 Web Push（避免额外基础设施）；如需后台推送可扩展 Push API。
- 线上数据由 GitHub Actions 每 30 分钟采集，快照保存在仓库 `data` 分支；GitHub 定时任务在高峰期可能延迟几分钟。
- 种子数据中的逐日曲线为基于真实星数与项目年龄的建模回填，Actions 首次采集后逐日替换为真实快照（页面「我的 → 数据状态」会标明当前来源）。
- 星标历史窗口为 100 天，详情页展示最近 90 天，30 天前的增量按快照计算。

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(__dirname, '..');
export const WEB_DIR = path.join(ROOT, 'web');
export const DATA_DIR = path.join(ROOT, 'data');
export const DB_FILE = path.join(DATA_DIR, 'db.json');

export const PORT = Number(process.env.PORT || 8787);
export const HOST = process.env.HOST || '0.0.0.0';

/** 可选 GitHub Token（大幅提升限额：60/h -> 5000/h） */
export const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';

/** 采集轮询间隔（分钟），要求数据延迟 <= 2 小时 */
export const COLLECT_INTERVAL_MIN = Math.max(5, Number(process.env.COLLECT_INTERVAL_MIN || 30));
/** 发现新项目的间隔（分钟） */
export const DISCOVER_INTERVAL_MIN = Math.max(60, Number(process.env.DISCOVER_INTERVAL_MIN || 360));
/** 历史保留天数 */
export const HISTORY_DAYS = 90;
/** 单次采集的最大项目数（无 Token 时通过轮换控制请求量） */
export const MAX_TRACKED = Number(process.env.MAX_TRACKED || (GITHUB_TOKEN ? 300 : 100));
/** 标签 */
export const APP_VERSION = '1.0.0';

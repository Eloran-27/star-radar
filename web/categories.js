/**
 * 项目分类规则（纯函数，无运行时依赖）。
 * 本地服务、种子脚本与 Cloudflare Worker 共用。
 */
const RULES = [
  {
    id: 'ai',
    label: 'AI / 大模型',
    topics: [
      'ai', 'llm', 'llms', 'gpt', 'chatgpt', 'agent', 'agents', 'ai-agent', 'ai-agents',
      'agentic', 'machine-learning', 'deep-learning', 'neural-network', 'transformer',
      'diffusion', 'langchain', 'rag', 'chatbot', 'openai', 'anthropic', 'claude',
      'claude-code', 'codex', 'copilot', 'mcp', 'ai-skills', 'agent-skills', 'prompt',
      'prompts', 'embedding', 'embeddings', 'inference', 'fine-tuning', 'multimodal',
      'stable-diffusion', 'comfyui', 'ollama', 'vllm', 'voice', 'speech', 'computer-vision'
    ],
    words: ['llm', 'rag', 'gpt', 'agent', 'agents', 'chatbot', 'prompt', 'inference', 'diffusion', 'transformer', 'llms', 'mcp'],
    zh: ['大模型', '智能体', '人工智能', '模型推理', '训练', '智能']
  },
  {
    id: 'devtools',
    label: '开发工具',
    topics: [
      'cli', 'developer-tools', 'devtools', 'editor', 'code-editor', 'terminal', 'shell',
      'ide', 'compiler', 'linter', 'lint', 'build-tool', 'bundler', 'debugger', 'git',
      'vscode', 'vscode-extension', 'neovim', 'plugin', 'testing', 'code-review', 'sdk',
      'toolchain', 'package-manager', 'automation', 'code-quality', 'static-analysis'
    ],
    words: ['cli', 'compiler', 'debugger', 'linter', 'terminal', 'sdk', 'ide'],
    zh: ['开发工具', '命令行', '插件', '调试', '编译器', '代码审查']
  },
  {
    id: 'web',
    label: '前端 / Web',
    topics: [
      'react', 'vue', 'svelte', 'nextjs', 'next.js', 'nuxt', 'angular', 'css', 'html',
      'frontend', 'tailwind', 'tailwindcss', 'vite', 'web', 'browser', 'dom', 'threejs',
      'three.js', 'canvas', 'webgl', 'animation', 'ui', 'ui-components', 'component-library',
      'design-system', 'webassembly', 'wasm', 'astro', 'remix', 'shadcn'
    ],
    words: ['react', 'vue', 'svelte', 'nextjs', 'nuxt', 'css', 'html', 'frontend', 'webgl', 'tailwind'],
    zh: ['前端', '组件库', '浏览器', '网页']
  },
  {
    id: 'mobile',
    label: '移动 / 跨端',
    topics: [
      'android', 'ios', 'flutter', 'react-native', 'swift', 'swiftui', 'kotlin', 'mobile',
      'mobile-app', 'objective-c', 'uniapp', 'taro', 'harmonyos', 'android-app', 'ios-app'
    ],
    words: ['android', 'ios', 'flutter', 'swiftui', 'kotlin', 'mobile'],
    zh: ['安卓', '移动端', '手机', '客户端']
  },
  {
    id: 'infra',
    label: '云原生 / 基础设施',
    topics: [
      'kubernetes', 'k8s', 'docker', 'container', 'containers', 'devops', 'cloud',
      'serverless', 'terraform', 'infrastructure', 'monitoring', 'observability', 'proxy',
      'gateway', 'nginx', 'linux', 'self-hosted', 'homelab', 'deployment', 'ci', 'cicd',
      'distributed-systems', 'runtime', 'virtualization', 'networking'
    ],
    words: ['kubernetes', 'docker', 'devops', 'serverless', 'terraform', 'observability', 'proxy', 'self-hosted'],
    zh: ['部署', '容器', '云原生', '服务器', '网关', '运维']
  },
  {
    id: 'data',
    label: '数据 / 数据库',
    topics: [
      'database', 'sql', 'postgres', 'postgresql', 'mysql', 'sqlite', 'redis', 'mongodb',
      'analytics', 'data', 'data-analysis', 'streaming', 'kafka', 'etl', 'data-pipeline',
      'olap', 'clickhouse', 'duckdb', 'storage', 'query-engine', 'big-data', 'spark',
      'data-visualization', 'charts', 'dashboard'
    ],
    words: ['database', 'sql', 'postgres', 'sqlite', 'redis', 'mongodb', 'analytics', 'kafka', 'duckdb', 'clickhouse'],
    zh: ['数据库', '数据分析', '可视化', '大数据', '引擎']
  },
  {
    id: 'security',
    label: '安全 / 隐私',
    topics: [
      'security', 'privacy', 'encryption', 'cryptography', 'pentest', 'penetration-testing',
      'vulnerability', 'auth', 'authentication', 'zero-trust', 'malware', 'scanner',
      'password-manager', 'vpn', 'antidetect-browser'
    ],
    words: ['security', 'encryption', 'cryptography', 'pentest', 'vulnerability', 'privacy'],
    zh: ['安全', '隐私', '加密', '漏洞', '渗透']
  },
  {
    id: 'productivity',
    label: '效率 / 生活',
    topics: [
      'productivity', 'note-taking', 'notes', 'knowledge-base', 'obsidian', 'notion',
      'calendar', 'todo', 'task-management', 'workflow', 'rss', 'bookmark', 'finance',
      'health', 'fitness', 'music', 'video', 'game', 'games', 'awesome', 'awesome-list',
      'tutorial', 'tutorials', 'book', 'books', 'course', 'learning', 'interview',
      'roadmap', 'guide', 'image-editing', 'photo-editor', 'design', 'converter'
    ],
    words: ['productivity', 'notes', 'todo', 'rss', 'finance', 'tutorial', 'interview', 'roadmap', 'guide', 'converter', 'photo'],
    zh: ['指南', '教程', '面试', '理财', '笔记', '效率', '学习', '手册', '人生', '资源', '书籍', '课程', '攻略']
  }
];

export const UNCATEGORIZED = { id: 'other', label: '其他' };

export const CATEGORIES = [
  ...RULES.map((r) => ({ id: r.id, label: r.label })),
  UNCATEGORIZED
];

const TOKEN_SPLIT = /[^a-z0-9+#.]+/;

function tokensOf(str) {
  return str
    .toLowerCase()
    .split(TOKEN_SPLIT)
    .filter(Boolean);
}

function scoreRule(rule, topicSet, textTokens, text) {
  let score = 0;
  for (const t of rule.topics) {
    if (topicSet.has(t)) score += t.length > 3 ? 12 : 9;
    else if (t.includes(' ')) {
      if (text.includes(t)) score += 4;
    } else if (textTokens.has(t)) score += t.length > 3 ? 5 : 3;
  }
  for (const w of rule.words) {
    if (topicSet.has(w)) score += 4;
    else if (textTokens.has(w)) score += 2;
  }
  for (const kw of rule.zh || []) {
    if (text.includes(kw)) score += 6;
  }
  return score;
}

export function classify(repo) {
  const topics = (repo.topics || []).map((t) => String(t).toLowerCase());
  const topicSet = new Set(topics);
  const text = [repo.name || '', repo.description || ''].join(' ').toLowerCase();
  const textTokens = new Set(tokensOf(text));

  let best = { id: 'other', label: '其他', score: 0 };
  for (const rule of RULES) {
    const score = scoreRule(rule, topicSet, textTokens, text);
    if (score > best.score) best = { id: rule.id, label: rule.label, score };
  }
  if (best.score >= 3) return { id: best.id, label: best.label };

  // 无明确信号时，以语言做兜底
  const fallback = {
    Python: 'ai', 'Jupyter Notebook': 'ai', Rust: 'devtools', Go: 'infra',
    TypeScript: 'web', JavaScript: 'web', Vue: 'web', Svelte: 'web', CSS: 'web',
    Swift: 'mobile', Kotlin: 'mobile', Dart: 'mobile', 'C#': 'devtools',
    Java: 'infra', C: 'devtools', 'C++': 'devtools', Shell: 'devtools', Zig: 'devtools',
    Ruby: 'web', PHP: 'web', Elixir: 'web', Lua: 'devtools'
  }[repo.language];
  if (fallback) {
    const rule = RULES.find((r) => r.id === fallback);
    if (rule) return { id: rule.id, label: rule.label };
  }
  return { id: 'other', label: '其他' };
}

export function categoryLabel(id) {
  return (CATEGORIES.find((c) => c.id === id) || UNCATEGORIZED).label;
}

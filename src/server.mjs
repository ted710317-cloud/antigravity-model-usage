import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { UsageStore } from './scanner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://model-usage/dashboard.html';

function parseDataDirArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--data_dir=')) {
      return arg.slice('--data_dir='.length);
    }
    if (arg === '--data_dir' && argv[i + 1]) {
      return argv[i + 1];
    }
  }
  return process.env.MODEL_USAGE_DATA_DIR || undefined;
}

function loadDashboardHtml() {
  const overridePath = process.env.MODEL_USAGE_APP_HTML;
  const candidate =
    overridePath && fs.existsSync(overridePath)
      ? overridePath
      : path.join(__dirname, 'dashboard.html');
  return fs.readFileSync(candidate, 'utf8');
}

function formatSummaryText(data) {
  const fmt = (n) => {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return String(Math.round(n));
  };
  const q5 = data.quota.rolling5h;
  const q7 = data.quota.rolling7d;
  const s = data.summary;
  const lines = [
    `Model 用量監控 [${data.settings.activeProfile?.name || '預設'}] (${data.range})`,
    `- 5 小時${q5.mode === 'fixed' ? '固定週期' : '滾動'}額度: 已用 ${fmt(q5.used)} / ${fmt(q5.limit)} (剩餘 ${q5.remainingPct.toFixed(1)}%)`,
    `- 7 天${q7.mode === 'fixed' ? '固定週期' : '滾動'}額度: 已用 ${fmt(q7.used)} / ${fmt(q7.limit)} (剩餘 ${q7.remainingPct.toFixed(1)}%)`,
    `- 區間總用量: ${fmt(s.totalTokens)} (${s.calls} 次呼叫, ${s.conversations} 個對話)`,
    `- 快取命中率: ${s.cacheHitRate.toFixed(1)}% (快取讀取 ${fmt(s.cacheRead)}, 新輸入 ${fmt(s.newInput)}, 輸出 ${fmt(s.output)})`,
  ];
  if (data.models.length > 0) {
    lines.push(
      '- 主要模型: ' +
        data.models
          .slice(0, 5)
          .map((m) => `${m.modelName} ${fmt(m.totalTokens)} (${m.sharePct.toFixed(1)}%)`)
          .join(' | ')
    );
  }
  return lines.join('\n');
}

const dataDir = parseDataDirArg(process.argv.slice(2));
const store = new UsageStore(dataDir);

const server = new McpServer({
  name: 'model-usage-monitor',
  version: '1.0.0',
});

registerAppResource(
  server,
  'Model Usage Dashboard',
  APP_URI,
  {
    description: 'Interactive Antigravity Model Usage & Quota Monitor dashboard.',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: loadDashboardHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  })
);

registerAppTool(
  server,
  'open_model_usage',
  {
    title: 'Model Usage',
    description:
      'Open the Model Usage Monitor dashboard and inspect local Antigravity token usage, cache hit rate, rolling 5h/7d Gemini quota estimates, and per-model breakdown.',
    inputSchema: z.object({
      range: z
        .enum(['5h', '24h', '7d', '30d', 'all'])
        .optional()
        .describe('Time window for usage breakdown (default: 24h).'),
    }),
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ['model', 'app'],
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Model Usage' },
          { type: 'aux_pane', title: 'Model Usage' },
        ],
      },
    },
  },
  async (args) => {
    const range = args?.range || '24h';
    const data = store.getDashboardData(range);
    return {
      content: [{ type: 'text', text: formatSummaryText(data) }],
      structuredContent: data,
    };
  }
);

registerAppTool(
  server,
  'app_get_usage',
  {
    title: 'Refresh Model Usage Data',
    description: 'Internal app tool to fetch latest model usage statistics.',
    inputSchema: z.object({
      range: z.enum(['5h', '24h', '7d', '30d', 'all']).optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const data = store.getDashboardData(args?.range || '24h');
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: data,
    };
  }
);

registerAppTool(
  server,
  'app_save_settings',
  {
    title: 'Save Model Usage Settings',
    description: 'Internal app tool to persist quota limits and refresh preferences.',
    inputSchema: z.object({
      limit5h: z.number().positive().optional(),
      limit7d: z.number().positive().optional(),
      quotaScope: z.enum(['gemini', 'all']).optional(),
      cacheWeight: z.number().min(0).max(1).optional(),
      windowMode: z.enum(['rolling', 'fixed']).optional(),
      reset5hAtSec: z.number().nullable().optional(),
      reset7dAtSec: z.number().nullable().optional(),
      analysisScope: z.enum(['account', 'all']).optional(),
      autoSwitchByLogin: z.boolean().optional(),
      autoRefresh: z.boolean().optional(),
      autoRefreshSec: z.number().min(5).max(300).optional(),
      range: z.enum(['5h', '24h', '7d', '30d', 'all']).optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const { range, ...settingsPatch } = args || {};
    store.saveSettings(settingsPatch);
    const data = store.getDashboardData(range || '24h');
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: data,
    };
  }
);

registerAppTool(
  server,
  'app_switch_account',
  {
    title: 'Switch Account Profile',
    description: 'Internal app tool to switch active tracking account profile.',
    inputSchema: z.object({
      profileId: z.string(),
      backdateMinutes: z.number().min(0).max(10080).optional(),
      range: z.enum(['5h', '24h', '7d', '30d', 'all']).optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    store.switchAccount(args.profileId, args.backdateMinutes || 0);
    const data = store.getDashboardData(args?.range || '24h');
    return {
      content: [{ type: 'text', text: 'switched' }],
      structuredContent: data,
    };
  }
);

registerAppTool(
  server,
  'app_create_account',
  {
    title: 'Create Account Profile',
    description: 'Internal app tool to create a new account profile and switch to it.',
    inputSchema: z.object({
      name: z.string(),
      email: z.string().nullable().optional(),
      limit5h: z.number().positive().optional(),
      limit7d: z.number().positive().optional(),
      quotaScope: z.enum(['gemini', 'all']).optional(),
      cacheWeight: z.number().min(0).max(1).optional(),
      windowMode: z.enum(['rolling', 'fixed']).optional(),
      reset5hAtSec: z.number().nullable().optional(),
      reset7dAtSec: z.number().nullable().optional(),
      backdateMinutes: z.number().min(0).max(10080).optional(),
      range: z.enum(['5h', '24h', '7d', '30d', 'all']).optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const { range, ...input } = args;
    store.createAccount(input);
    const data = store.getDashboardData(range || '24h');
    return {
      content: [{ type: 'text', text: 'created' }],
      structuredContent: data,
    };
  }
);

registerAppTool(
  server,
  'app_manage_account',
  {
    title: 'Manage Account Profile',
    description: 'Internal app tool to rename, delete, or reset baseline for an account profile.',
    inputSchema: z.object({
      action: z.enum(['rename', 'delete', 'reset']),
      profileId: z.string(),
      name: z.string().optional(),
      email: z.string().nullable().optional(),
      range: z.enum(['5h', '24h', '7d', '30d', 'all']).optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    if (args.action === 'rename' && args.name) {
      store.renameAccount(args.profileId, args.name, args.email);
    } else if (args.action === 'delete') {
      store.deleteAccount(args.profileId);
    } else if (args.action === 'reset') {
      store.resetAccountBaseline(args.profileId);
    }
    const data = store.getDashboardData(args?.range || '24h');
    return {
      content: [{ type: 'text', text: 'updated' }],
      structuredContent: data,
    };
  }
);

registerAppTool(
  server,
  'app_calibrate_account',
  {
    title: 'Calibrate Account Limits from Official Percentages',
    description: 'Internal app tool to back-calculate 5h/7d token limits from official remaining percentages.',
    inputSchema: z.object({
      calibrateMode: z.enum(['offset', 'limit']).optional(),
      remaining5hPct: z.number().min(0).max(99.9).nullable().optional(),
      remaining7dPct: z.number().min(0).max(99.9).nullable().optional(),
      windowMode: z.enum(['rolling', 'fixed']).optional(),
      reset5hAtSec: z.number().nullable().optional(),
      reset7dAtSec: z.number().nullable().optional(),
      range: z.enum(['5h', '24h', '7d', '30d', 'all']).optional(),
    }),
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    const { range, ...input } = args || {};
    store.calibrateAccountByPct(input);
    const data = store.getDashboardData(range || '24h');
    return {
      content: [{ type: 'text', text: 'calibrated' }],
      structuredContent: data,
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);

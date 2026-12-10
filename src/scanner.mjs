import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_MODEL_ENUM_MAP = {
  MODEL_OPENAI_GPT_OSS_120B_MEDIUM: 'GPT-OSS 120B (Medium)',
  MODEL_PLACEHOLDER_M26: 'Claude Opus 4.6 (Thinking)',
  MODEL_PLACEHOLDER_M35: 'Claude Sonnet 4.6 (Thinking)',
  MODEL_PLACEHOLDER_M318: 'Gemini 3.8 Flash (High)',
  MODEL_PLACEHOLDER_M319: 'Gemini 3.8 Flash (Medium)',
  MODEL_PLACEHOLDER_M320: 'Gemini 3.8 Flash (Low)',
  MODEL_PLACEHOLDER_M401: 'Claude Opus 5.5 (Medium)',
  MODEL_PLACEHOLDER_M403: 'Claude Sonnet 5.5 (Low)',
  MODEL_PLACEHOLDER_M404: 'Claude Sonnet 5.5 (Medium)',
  MODEL_PLACEHOLDER_M405: 'Claude Sonnet 5.5 (High)',
  MODEL_PLACEHOLDER_M418: 'Gemini 4 Argon (Medium)',
  MODEL_PLACEHOLDER_M525: 'Gemini 4 Hydrogen (High)',
  MODEL_PLACEHOLDER_M526: 'Gemini 4 Hydrogen (Medium)',
  MODEL_PLACEHOLDER_M527: 'Gemini 4 Hydrogen (Low)',
  MODEL_PLACEHOLDER_M530: 'Gemini 4 Hydrogen Tiered (High)',
};

export const DEFAULT_SETTINGS = {
  limit5h: 20_000_000,
  limit7d: 100_000_000,
  quotaScope: 'gemini', // 'gemini' | 'all'
  cacheWeight: 1.0, // 1.0 | 0.1 | 0.0
  windowMode: 'rolling', // 'rolling' | 'fixed'
  reset5hAtSec: null,
  reset7dAtSec: null,
  autoRefresh: true,
  autoRefreshSec: 15,
};

function decodeVarint(buf, i) {
  let res = 0n;
  let shift = 0n;
  while (i < buf.length) {
    const b = buf[i++];
    res |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      return [Number(res), i];
    }
    shift += 7n;
    if (shift > 63n) break;
  }
  return [Number(res), i];
}

function skipField(buf, i, wt) {
  if (wt === 0) {
    const [, next] = decodeVarint(buf, i);
    return next;
  }
  if (wt === 1) return i + 8;
  if (wt === 2) {
    const [len, next] = decodeVarint(buf, i);
    return next + len;
  }
  if (wt === 5) return i + 4;
  return buf.length;
}

function parseUsageMsg(buf) {
  let i = 0;
  const out = {};
  while (i < buf.length) {
    const [tag, afterTag] = decodeVarint(buf, i);
    const fn = tag >> 3;
    const wt = tag & 7;
    if (fn === 0) break;
    if (wt === 0 && (fn === 1 || fn === 2 || fn === 3 || fn === 5 || fn === 9 || fn === 10)) {
      const [val, next] = decodeVarint(buf, afterTag);
      out[fn] = val;
      i = next;
    } else {
      i = skipField(buf, afterTag, wt);
    }
  }
  return out;
}

function parseKvMsg(buf) {
  let i = 0;
  let k = null;
  let v = null;
  while (i < buf.length) {
    const [tag, afterTag] = decodeVarint(buf, i);
    const fn = tag >> 3;
    const wt = tag & 7;
    if (fn === 0) break;
    if (wt === 2 && (fn === 1 || fn === 2)) {
      const [len, start] = decodeVarint(buf, afterTag);
      const end = Math.min(buf.length, start + len);
      const s = Buffer.from(buf.subarray(start, end)).toString('utf8');
      if (fn === 1) k = s;
      else v = s;
      i = end;
    } else {
      i = skipField(buf, afterTag, wt);
    }
  }
  return [k, v];
}

function parseGenMsg1(buf) {
  let i = 0;
  let u4 = null;
  let u17 = null;
  let slug = null;
  let displayName = null;
  const kv = {};

  while (i < buf.length) {
    const [tag, afterTag] = decodeVarint(buf, i);
    const fn = tag >> 3;
    const wt = tag & 7;
    if (fn === 0) break;
    if (wt === 2) {
      const [len, start] = decodeVarint(buf, afterTag);
      const end = Math.min(buf.length, start + len);
      const sub = buf.subarray(start, end);
      if (fn === 4) {
        u4 = parseUsageMsg(sub);
      } else if (fn === 17) {
        // fallback nested field 2 inside 17
        let j = 0;
        while (j < sub.length) {
          const [t2, a2] = decodeVarint(sub, j);
          const f2 = t2 >> 3;
          const w2 = t2 & 7;
          if (f2 === 0) break;
          if (f2 === 2 && w2 === 2) {
            const [l2, s2] = decodeVarint(sub, a2);
            const e2 = Math.min(sub.length, s2 + l2);
            u17 = parseUsageMsg(sub.subarray(s2, e2));
            j = e2;
          } else {
            j = skipField(sub, a2, w2);
          }
        }
      } else if (fn === 19) {
        slug = Buffer.from(sub).toString('utf8');
      } else if (fn === 21) {
        displayName = Buffer.from(sub).toString('utf8');
      } else if (fn === 20) {
        const [k, v] = parseKvMsg(sub);
        if (k) kv[k] = v;
      }
      i = end;
    } else {
      i = skipField(buf, afterTag, wt);
    }
  }

  const usage = u4 && (u4[2] || u4[3] || u4[5]) ? u4 : u17;
  return { usage, slug, displayName, kv };
}

function parseGenRow(buf) {
  let i = 0;
  while (i < buf.length) {
    const [tag, afterTag] = decodeVarint(buf, i);
    const fn = tag >> 3;
    const wt = tag & 7;
    if (fn === 0) break;
    if (fn === 1 && wt === 2) {
      const [len, start] = decodeVarint(buf, afterTag);
      const end = Math.min(buf.length, start + len);
      return parseGenMsg1(buf.subarray(start, end));
    }
    i = skipField(buf, afterTag, wt);
  }
  return null;
}

function parseStepTimestamp(buf) {
  let i = 0;
  while (i < buf.length) {
    const [tag, afterTag] = decodeVarint(buf, i);
    const fn = tag >> 3;
    const wt = tag & 7;
    if (fn === 0) break;
    if (fn === 1 && wt === 2) {
      const [len, start] = decodeVarint(buf, afterTag);
      const end = Math.min(buf.length, start + len);
      const sub = buf.subarray(start, end);
      let j = 0;
      while (j < sub.length) {
        const [t2, a2] = decodeVarint(sub, j);
        const f2 = t2 >> 3;
        const w2 = t2 & 7;
        if (f2 === 0) break;
        if (f2 === 1 && w2 === 0) {
          const [ts] = decodeVarint(sub, a2);
          return ts;
        }
        j = skipField(sub, a2, w2);
      }
      i = end;
    } else {
      i = skipField(buf, afterTag, wt);
    }
  }
  return null;
}

function prettifySlug(slug) {
  if (!slug) return 'Unknown Model';
  return slug
    .split('-')
    .map((part) => {
      if (/^\d+(\.\d+)?$/.test(part)) return part;
      if (part === 'gpt' || part === 'oss') return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function resolveModelName(slug, displayName, modelEnum, enumMap) {
  let name = displayName;
  if (name && slug && slug.includes('tiered') && !name.toLowerCase().includes('tiered')) {
    name = name.replace(/\s*\(([^)]+)\)$/, ' Tiered ($1)');
  }
  if (!name && modelEnum) {
    name = enumMap.get(modelEnum) || DEFAULT_MODEL_ENUM_MAP[modelEnum] || null;
  }
  if (!name && slug) {
    name = prettifySlug(slug);
  }
  return name || modelEnum || 'Unknown Model';
}

export class UsageStore {
  constructor(dataDir, antigravityDir) {
    this.dataDir = dataDir || path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'model-usage');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.antigravityDir = antigravityDir || process.env.ANTIGRAVITY_DATA_DIR || path.join(os.homedir(), '.gemini', 'antigravity');
    this.conversationsDir = path.join(this.antigravityDir, 'conversations');
    this.settingsPath = path.join(this.dataDir, 'settings.json');
    this.cacheDbPath = path.join(this.dataDir, 'usage_cache.db');
    this.db = new DatabaseSync(this.cacheDbPath);
    this.initCacheDb();
  }

  initCacheDb() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS scanned_files (
        filename TEXT PRIMARY KEY,
        mtime_ms REAL NOT NULL,
        size INTEGER NOT NULL,
        sig TEXT
      );
      CREATE TABLE IF NOT EXISTS usage_events (
        filename TEXT NOT NULL,
        gen_idx INTEGER NOT NULL,
        ts INTEGER NOT NULL,
        model_slug TEXT,
        model_name TEXT NOT NULL,
        model_enum TEXT,
        is_gemini INTEGER NOT NULL,
        input_tokens INTEGER NOT NULL,
        cache_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        thinking_tokens INTEGER NOT NULL,
        response_tokens INTEGER NOT NULL,
        PRIMARY KEY (filename, gen_idx)
      );
      CREATE INDEX IF NOT EXISTS idx_events_ts ON usage_events(ts);
      CREATE TABLE IF NOT EXISTS model_enum_map (
        model_enum TEXT PRIMARY KEY,
        model_name TEXT NOT NULL
      );
    `);
    // Migrate older scanned_files tables that lack the sig column
    const cols = this.db.prepare("PRAGMA table_info('scanned_files')").all();
    if (!cols.some((c) => c.name === 'sig')) {
      this.db.exec('ALTER TABLE scanned_files ADD COLUMN sig TEXT;');
    }
  }

  loadSettings() {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
        return { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch {
      // ignore corrupted settings and use defaults
    }
    return { ...DEFAULT_SETTINGS };
  }

  saveSettings(partial) {
    const current = this.loadSettings();
    const next = {
      ...current,
      ...partial,
    };
    if (typeof next.limit5h !== 'number' || !Number.isFinite(next.limit5h) || next.limit5h <= 0) {
      next.limit5h = current.limit5h;
    }
    if (typeof next.limit7d !== 'number' || !Number.isFinite(next.limit7d) || next.limit7d <= 0) {
      next.limit7d = current.limit7d;
    }
    if (next.quotaScope !== 'gemini' && next.quotaScope !== 'all') {
      next.quotaScope = current.quotaScope;
    }
    if (typeof next.cacheWeight !== 'number' || next.cacheWeight < 0 || next.cacheWeight > 1) {
      next.cacheWeight = current.cacheWeight;
    }
    if (next.windowMode !== 'rolling' && next.windowMode !== 'fixed') {
      next.windowMode = current.windowMode;
    }
    if (next.reset5hAtSec !== null && (typeof next.reset5hAtSec !== 'number' || !Number.isFinite(next.reset5hAtSec) || next.reset5hAtSec <= 0)) {
      next.reset5hAtSec = current.reset5hAtSec;
    }
    if (next.reset7dAtSec !== null && (typeof next.reset7dAtSec !== 'number' || !Number.isFinite(next.reset7dAtSec) || next.reset7dAtSec <= 0)) {
      next.reset7dAtSec = current.reset7dAtSec;
    }
    if (typeof next.autoRefreshSec !== 'number' || next.autoRefreshSec < 5 || next.autoRefreshSec > 300) {
      next.autoRefreshSec = current.autoRefreshSec;
    }
    next.autoRefresh = Boolean(next.autoRefresh);
    fs.writeFileSync(this.settingsPath, JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  syncCache() {
    if (!fs.existsSync(this.conversationsDir)) {
      return { scanned: 0, skipped: 0, totalFiles: 0 };
    }

    const entries = fs.readdirSync(this.conversationsDir, { withFileTypes: true });
    const diskFiles = new Map();
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.db')) continue;
      const full = path.join(this.conversationsDir, ent.name);
      try {
        const st = fs.statSync(full);
        let walMtime = 0;
        let walSize = 0;
        try {
          const wst = fs.statSync(`${full}-wal`);
          walMtime = wst.mtimeMs;
          walSize = wst.size;
        } catch {
          // no -wal file
        }
        const sig = `${st.mtimeMs}:${st.size}:${walMtime}:${walSize}`;
        diskFiles.set(ent.name, { full, mtimeMs: st.mtimeMs, size: st.size, sig });
      } catch {
        // file disappeared mid-scan
      }
    }

    const cachedFiles = new Map();
    for (const row of this.db.prepare('SELECT filename, mtime_ms, size, sig FROM scanned_files').all()) {
      cachedFiles.set(row.filename, { mtimeMs: row.mtime_ms, size: row.size, sig: row.sig || null });
    }

    const enumMap = new Map(Object.entries(DEFAULT_MODEL_ENUM_MAP));
    for (const row of this.db.prepare('SELECT model_enum, model_name FROM model_enum_map').all()) {
      enumMap.set(row.model_enum, row.model_name);
    }

    const toParse = [];
    for (const [name, info] of diskFiles) {
      const prev = cachedFiles.get(name);
      if (!prev || !prev.sig || prev.sig !== info.sig) {
        toParse.push({ name, ...info });
      }
    }

    const toDelete = [];
    for (const name of cachedFiles.keys()) {
      if (!diskFiles.has(name)) {
        toDelete.push(name);
      }
    }

    if (toParse.length === 0 && toDelete.length === 0) {
      return { scanned: 0, skipped: diskFiles.size, totalFiles: diskFiles.size };
    }

    const delEventsStmt = this.db.prepare('DELETE FROM usage_events WHERE filename = ?');
    const delFileStmt = this.db.prepare('DELETE FROM scanned_files WHERE filename = ?');
    const upsertFileStmt = this.db.prepare(
      'INSERT OR REPLACE INTO scanned_files (filename, mtime_ms, size, sig) VALUES (?, ?, ?, ?)'
    );
    const insertEventStmt = this.db.prepare(`
      INSERT OR REPLACE INTO usage_events (
        filename, gen_idx, ts, model_slug, model_name, model_enum,
        is_gemini, input_tokens, cache_tokens, output_tokens,
        thinking_tokens, response_tokens
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const upsertEnumStmt = this.db.prepare(
      'INSERT OR REPLACE INTO model_enum_map (model_enum, model_name) VALUES (?, ?)'
    );

    let scanned = 0;
    const parsedBatch = [];

    for (const file of toParse) {
      try {
        const src = new DatabaseSync(file.full, { readOnly: true });
        try {
          src.exec('PRAGMA busy_timeout = 1500;');
          const genRows = src.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx').all();
          const extracted = [];
          const neededSteps = new Set();

          for (const row of genRows) {
            if (!row.data) continue;
            const parsed = parseGenRow(row.data);
            if (!parsed || !parsed.usage) continue;
            const u = parsed.usage;
            const inp = u[2] || 0;
            const out = u[3] || 0;
            const cache = u[5] || 0;
            if (inp === 0 && out === 0 && cache === 0) continue;

            const modelEnum = parsed.kv.model_enum || null;
            if (parsed.displayName && modelEnum && !(parsed.slug && parsed.slug.includes('tiered'))) {
              enumMap.set(modelEnum, parsed.displayName);
              upsertEnumStmt.run(modelEnum, parsed.displayName);
            }

            const lsi = parsed.kv.last_step_index;
            const stepIdx = lsi && /^\d+$/.test(lsi) ? Number(lsi) : null;
            if (stepIdx !== null) neededSteps.add(stepIdx);

            extracted.push({
              genIdx: row.idx,
              stepIdx,
              inp,
              out,
              cache,
              thinking: u[9] || 0,
              response: u[10] || (u[9] ? Math.max(0, out - u[9]) : out),
              slug: parsed.slug || null,
              displayName: parsed.displayName || null,
              modelEnum,
            });
          }

          const stepTs = new Map();
          if (neededSteps.size > 0) {
            const idxList = Array.from(neededSteps);
            // Query in chunks of 400 to stay well under SQLite variable limit
            for (let k = 0; k < idxList.length; k += 400) {
              const chunk = idxList.slice(k, k + 400);
              const placeholders = chunk.map(() => '?').join(',');
              const stepRows = src
                .prepare(`SELECT idx, metadata FROM steps WHERE idx IN (${placeholders})`)
                .all(...chunk);
              for (const sr of stepRows) {
                if (sr.metadata) {
                  const ts = parseStepTimestamp(sr.metadata);
                  if (ts) stepTs.set(sr.idx, ts);
                }
              }
            }
          }

          const fallbackTs = Math.floor(file.mtimeMs / 1000);
          const events = extracted.map((ev) => {
            const ts = (ev.stepIdx !== null && stepTs.get(ev.stepIdx)) || fallbackTs;
            const modelName = resolveModelName(ev.slug, ev.displayName, ev.modelEnum, enumMap);
            const isGemini = `${modelName} ${ev.slug || ''}`.toLowerCase().includes('gemini') ? 1 : 0;
            return {
              ...ev,
              ts,
              modelName,
              isGemini,
            };
          });

          parsedBatch.push({ file, events });
          scanned++;
        } finally {
          src.close();
        }
      } catch {
        // Ignore transiently locked or unreadable DB; will retry on next sync
      }
    }

    this.db.exec('BEGIN');
    try {
      for (const name of toDelete) {
        delEventsStmt.run(name);
        delFileStmt.run(name);
      }
      for (const { file, events } of parsedBatch) {
        delEventsStmt.run(file.name);
        for (const ev of events) {
          insertEventStmt.run(
            file.name,
            ev.genIdx,
            ev.ts,
            ev.slug,
            ev.modelName,
            ev.modelEnum,
            ev.isGemini,
            ev.inp,
            ev.cache,
            ev.out,
            ev.thinking,
            ev.response
          );
        }
        upsertFileStmt.run(file.name, file.mtimeMs, file.size, file.sig);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return { scanned, skipped: diskFiles.size - toParse.length, totalFiles: diskFiles.size };
  }

  resolveCycleWindow(nowSec, periodSec, anchorResetSec, windowMode) {
    if (windowMode === 'fixed' && typeof anchorResetSec === 'number' && anchorResetSec > 0) {
      let cycleEnd = anchorResetSec;
      if (cycleEnd <= nowSec) {
        const steps = Math.floor((nowSec - cycleEnd) / periodSec) + 1;
        cycleEnd += steps * periodSec;
      }
      return {
        mode: 'fixed',
        sinceSec: cycleEnd - periodSec,
        resetAtSec: cycleEnd,
      };
    }
    return {
      mode: 'rolling',
      sinceSec: nowSec - periodSec,
      resetAtSec: null,
    };
  }

  queryWindowQuota(sinceSec, limit, scope, cacheWeight) {
    const scopeClause = scope === 'gemini' ? 'AND is_gemini = 1' : '';
    const row = this.db
      .prepare(
        `
      SELECT
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(cache_tokens), 0) AS cache_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COUNT(*) AS calls,
        MIN(ts) AS oldest_ts
      FROM usage_events
      WHERE ts >= ? ${scopeClause}
    `
      )
      .get(sinceSec);

    const newInput = row.input_tokens || 0;
    const cacheRead = row.cache_tokens || 0;
    const output = row.output_tokens || 0;
    const used = Math.round(newInput + cacheRead * cacheWeight + output);
    const remaining = Math.max(0, limit - used);
    const remainingPct = limit > 0 ? Math.max(0, Math.min(100, (remaining / limit) * 100)) : 0;
    const usedPct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;

    return {
      limit,
      used,
      remaining,
      remainingPct,
      usedPct,
      newInput,
      cacheRead,
      output,
      calls: row.calls || 0,
      oldestTs: row.oldest_ts || null,
    };
  }

  getDashboardData(range = '24h') {
    const syncInfo = this.syncCache();
    const settings = this.loadSettings();
    const nowSec = Math.floor(Date.now() / 1000);

    const w5h = this.resolveCycleWindow(nowSec, 5 * 3600, settings.reset5hAtSec, settings.windowMode);
    const q5h = this.queryWindowQuota(w5h.sinceSec, settings.limit5h, settings.quotaScope, settings.cacheWeight);
    q5h.mode = w5h.mode;
    q5h.windowSec = 5 * 3600;
    q5h.sinceSec = w5h.sinceSec;
    q5h.resetAtSec = w5h.resetAtSec;
    q5h.releaseAtSec = w5h.mode === 'fixed' ? w5h.resetAtSec : (q5h.oldestTs ? q5h.oldestTs + 5 * 3600 : null);

    const w7d = this.resolveCycleWindow(nowSec, 7 * 86400, settings.reset7dAtSec, settings.windowMode);
    const q7d = this.queryWindowQuota(w7d.sinceSec, settings.limit7d, settings.quotaScope, settings.cacheWeight);
    q7d.mode = w7d.mode;
    q7d.windowSec = 7 * 86400;
    q7d.sinceSec = w7d.sinceSec;
    q7d.resetAtSec = w7d.resetAtSec;
    q7d.releaseAtSec = w7d.mode === 'fixed' ? w7d.resetAtSec : (q7d.oldestTs ? q7d.oldestTs + 7 * 86400 : null);

    const rangeSecondsMap = {
      '5h': 5 * 3600,
      '24h': 86400,
      '7d': 7 * 86400,
      '30d': 30 * 86400,
      all: 0,
    };
    const validRange = Object.hasOwn(rangeSecondsMap, range) ? range : '24h';
    const sinceSec = rangeSecondsMap[validRange] > 0 ? nowSec - rangeSecondsMap[validRange] : 0;

    const totals = this.db
      .prepare(
        `
      SELECT
        COUNT(*) AS calls,
        COUNT(DISTINCT filename) AS conversations,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(cache_tokens), 0) AS cache_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(thinking_tokens), 0) AS thinking_tokens,
        COALESCE(SUM(response_tokens), 0) AS response_tokens
      FROM usage_events
      WHERE ts >= ?
    `
      )
      .get(sinceSec);

    const newInput = totals.input_tokens || 0;
    const cacheRead = totals.cache_tokens || 0;
    const output = totals.output_tokens || 0;
    const totalTokens = newInput + cacheRead + output;
    const cacheHitRate = newInput + cacheRead > 0 ? (cacheRead / (newInput + cacheRead)) * 100 : 0;

    const modelRows = this.db
      .prepare(
        `
      SELECT
        model_name,
        MAX(is_gemini) AS is_gemini,
        COUNT(*) AS calls,
        COUNT(DISTINCT filename) AS conversations,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(cache_tokens), 0) AS cache_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(thinking_tokens), 0) AS thinking_tokens,
        COALESCE(SUM(response_tokens), 0) AS response_tokens
      FROM usage_events
      WHERE ts >= ?
      GROUP BY model_name
      ORDER BY (SUM(input_tokens) + SUM(cache_tokens) + SUM(output_tokens)) DESC
    `
      )
      .all(sinceSec);

    const models = modelRows.map((r) => {
      const mTotal = (r.input_tokens || 0) + (r.cache_tokens || 0) + (r.output_tokens || 0);
      return {
        modelName: r.model_name,
        isGemini: Boolean(r.is_gemini),
        calls: r.calls || 0,
        conversations: r.conversations || 0,
        inputTokens: r.input_tokens || 0,
        cacheTokens: r.cache_tokens || 0,
        outputTokens: r.output_tokens || 0,
        thinkingTokens: r.thinking_tokens || 0,
        responseTokens: r.response_tokens || 0,
        totalTokens: mTotal,
        sharePct: totalTokens > 0 ? (mTotal / totalTokens) * 100 : 0,
      };
    });

    return {
      updatedAt: new Date().toISOString(),
      range: validRange,
      settings,
      syncInfo,
      quota: {
        rolling5h: q5h,
        rolling7d: q7d,
      },
      summary: {
        totalTokens,
        calls: totals.calls || 0,
        conversations: totals.conversations || 0,
        cacheHitRate,
        cacheRead,
        newInput,
        output,
        thinking: totals.thinking_tokens || 0,
        response: totals.response_tokens || 0,
      },
      models,
    };
  }
}

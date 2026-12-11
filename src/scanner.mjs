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

export const DEFAULT_PROFILE = {
  id: 'default',
  name: '帳號 1 (預設)',
  email: null,
  limit5h: 20_000_000,
  limit7d: 100_000_000,
  quotaScope: 'gemini', // 'gemini' | 'all'
  cacheWeight: 1.0, // 1.0 | 0.1 | 0.0
  windowMode: 'rolling', // 'rolling' | 'fixed'
  reset5hAtSec: null,
  reset7dAtSec: null,
  offset5h: 0,
  offset5hUntilSec: null,
  offset7d: 0,
  offset7dUntilSec: null,
};

export const DEFAULT_SETTINGS = {
  activeProfileId: 'default',
  profiles: [{ ...DEFAULT_PROFILE }],
  sessions: [{ profileId: 'default', startTs: 0, endTs: null }],
  analysisScope: 'account', // 'account' | 'all'
  autoSwitchByLogin: true,
  lastDetectedUsername: null,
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
    this.db.exec('PRAGMA busy_timeout = 5000;');
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    } catch {
      // ignore if another process holds a transient lock while switching WAL
    }
    this.db.exec(`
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

  sanitizeProfile(raw, fallback = DEFAULT_PROFILE) {
    const p = { ...fallback, ...(raw || {}) };
    p.id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : fallback.id;
    p.name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : fallback.name;
    p.email = typeof p.email === 'string' && p.email.trim() ? p.email.trim().toLowerCase() : null;
    if (typeof p.limit5h !== 'number' || !Number.isFinite(p.limit5h) || p.limit5h <= 0) {
      p.limit5h = fallback.limit5h;
    }
    if (typeof p.limit7d !== 'number' || !Number.isFinite(p.limit7d) || p.limit7d <= 0) {
      p.limit7d = fallback.limit7d;
    }
    if (p.quotaScope !== 'gemini' && p.quotaScope !== 'all') {
      p.quotaScope = fallback.quotaScope;
    }
    if (typeof p.cacheWeight !== 'number' || !Number.isFinite(p.cacheWeight) || p.cacheWeight < 0 || p.cacheWeight > 1) {
      p.cacheWeight = fallback.cacheWeight;
    }
    if (p.windowMode !== 'rolling' && p.windowMode !== 'fixed') {
      p.windowMode = fallback.windowMode;
    }
    if (p.reset5hAtSec !== null && (typeof p.reset5hAtSec !== 'number' || !Number.isFinite(p.reset5hAtSec) || p.reset5hAtSec <= 0)) {
      p.reset5hAtSec = fallback.reset5hAtSec;
    }
    if (p.reset7dAtSec !== null && (typeof p.reset7dAtSec !== 'number' || !Number.isFinite(p.reset7dAtSec) || p.reset7dAtSec <= 0)) {
      p.reset7dAtSec = fallback.reset7dAtSec;
    }
    if (typeof p.offset5h !== 'number' || !Number.isFinite(p.offset5h) || p.offset5h < 0) {
      p.offset5h = 0;
    }
    if (p.offset5hUntilSec !== null && (typeof p.offset5hUntilSec !== 'number' || !Number.isFinite(p.offset5hUntilSec))) {
      p.offset5hUntilSec = null;
    }
    if (typeof p.offset7d !== 'number' || !Number.isFinite(p.offset7d) || p.offset7d < 0) {
      p.offset7d = 0;
    }
    if (p.offset7dUntilSec !== null && (typeof p.offset7dUntilSec !== 'number' || !Number.isFinite(p.offset7dUntilSec))) {
      p.offset7dUntilSec = null;
    }
    return p;
  }

  normalizeSettings(raw) {
    const parsed = raw && typeof raw === 'object' ? raw : {};
    let profiles;
    if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
      profiles = parsed.profiles.map((p, idx) =>
        this.sanitizeProfile(p, { ...DEFAULT_PROFILE, id: `acc_${idx + 1}`, name: `帳號 ${idx + 1}` })
      );
    } else {
      // Migrate legacy flat settings.json seamlessly
      profiles = [this.sanitizeProfile(parsed, DEFAULT_PROFILE)];
    }

    const activeProfileId = profiles.some((p) => p.id === parsed.activeProfileId)
      ? parsed.activeProfileId
      : profiles[0].id;

    let sessions = Array.isArray(parsed.sessions)
      ? parsed.sessions
          .filter((s) => s && typeof s.profileId === 'string' && typeof s.startTs === 'number')
          .map((s) => ({
            profileId: s.profileId,
            startTs: Math.max(0, Math.floor(s.startTs)),
            endTs: typeof s.endTs === 'number' && Number.isFinite(s.endTs) ? Math.floor(s.endTs) : null,
          }))
      : [{ profileId: activeProfileId, startTs: 0, endTs: null }];

    if (sessions.length === 0) {
      sessions = [{ profileId: activeProfileId, startTs: 0, endTs: null }];
    }

    const analysisScope = parsed.analysisScope === 'all' ? 'all' : 'account';
    const autoSwitchByLogin =
      parsed.autoSwitchByLogin !== undefined ? Boolean(parsed.autoSwitchByLogin) : DEFAULT_SETTINGS.autoSwitchByLogin;
    const lastDetectedUsername =
      typeof parsed.lastDetectedUsername === 'string' && parsed.lastDetectedUsername.trim()
        ? parsed.lastDetectedUsername.trim().toLowerCase()
        : null;
    const autoRefresh = parsed.autoRefresh !== undefined ? Boolean(parsed.autoRefresh) : DEFAULT_SETTINGS.autoRefresh;
    const autoRefreshSec =
      typeof parsed.autoRefreshSec === 'number' && parsed.autoRefreshSec >= 5 && parsed.autoRefreshSec <= 300
        ? parsed.autoRefreshSec
        : DEFAULT_SETTINGS.autoRefreshSec;

    const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];
    return {
      activeProfileId,
      activeProfile,
      profiles,
      sessions,
      analysisScope,
      autoSwitchByLogin,
      lastDetectedUsername,
      autoRefresh,
      autoRefreshSec,
      // Expose active profile quota settings at top level for compatibility
      limit5h: activeProfile.limit5h,
      limit7d: activeProfile.limit7d,
      quotaScope: activeProfile.quotaScope,
      cacheWeight: activeProfile.cacheWeight,
      windowMode: activeProfile.windowMode,
      reset5hAtSec: activeProfile.reset5hAtSec,
      reset7dAtSec: activeProfile.reset7dAtSec,
    };
  }

  writeSettingsStore(state) {
    const toPersist = {
      activeProfileId: state.activeProfileId,
      profiles: state.profiles,
      sessions: state.sessions,
      analysisScope: state.analysisScope,
      autoSwitchByLogin: state.autoSwitchByLogin,
      lastDetectedUsername: state.lastDetectedUsername ?? null,
      autoRefresh: state.autoRefresh,
      autoRefreshSec: state.autoRefreshSec,
    };
    fs.writeFileSync(this.settingsPath, JSON.stringify(toPersist, null, 2), 'utf8');
    return this.normalizeSettings(toPersist);
  }

  loadSettings() {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
        return this.normalizeSettings(parsed);
      }
    } catch {
      // ignore corrupted settings and use defaults
    }
    return this.normalizeSettings(DEFAULT_SETTINGS);
  }

  saveSettings(partial) {
    const current = this.loadSettings();
    const updatedProfiles = current.profiles.map((p) =>
      p.id === current.activeProfileId ? this.sanitizeProfile({ ...p, ...(partial || {}) }, p) : p
    );
    const next = {
      activeProfileId: current.activeProfileId,
      profiles: updatedProfiles,
      sessions: current.sessions,
      analysisScope: partial?.analysisScope === 'all' ? 'all' : partial?.analysisScope === 'account' ? 'account' : current.analysisScope,
      autoSwitchByLogin:
        partial?.autoSwitchByLogin !== undefined ? Boolean(partial.autoSwitchByLogin) : current.autoSwitchByLogin,
      lastDetectedUsername:
        partial?.lastDetectedUsername !== undefined ? partial.lastDetectedUsername : current.lastDetectedUsername,
      autoRefresh: partial?.autoRefresh !== undefined ? Boolean(partial.autoRefresh) : current.autoRefresh,
      autoRefreshSec:
        typeof partial?.autoRefreshSec === 'number' && partial.autoRefreshSec >= 5 && partial.autoRefreshSec <= 300
          ? partial.autoRefreshSec
          : current.autoRefreshSec,
    };
    return this.writeSettingsStore(next);
  }

  applyAccountSwitch(state, targetProfileId, switchTs) {
    const t = Math.max(0, Math.floor(switchTs));
    const trimmed = [];
    for (const s of state.sessions) {
      if (s.startTs >= t) continue; // superseded by backdated switch
      const cappedEnd = s.endTs === null ? t : Math.min(s.endTs, t);
      if (cappedEnd > s.startTs) {
        trimmed.push({ profileId: s.profileId, startTs: s.startTs, endTs: cappedEnd });
      }
    }
    trimmed.push({ profileId: targetProfileId, startTs: t, endTs: null });
    return {
      ...state,
      activeProfileId: targetProfileId,
      sessions: trimmed,
    };
  }

  switchAccount(targetProfileId, backdateMinutes = 0) {
    const current = this.loadSettings();
    if (!current.profiles.some((p) => p.id === targetProfileId)) {
      throw new Error(`找不到帳號: ${targetProfileId}`);
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const t = nowSec - Math.max(0, Math.round((backdateMinutes || 0) * 60));
    const next = this.applyAccountSwitch(current, targetProfileId, t);
    return this.writeSettingsStore(next);
  }

  createAccount(input) {
    const current = this.loadSettings();
    const name =
      typeof input?.name === 'string' && input.name.trim()
        ? input.name.trim()
        : `帳號 ${current.profiles.length + 1}`;
    const id = `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newProfile = this.sanitizeProfile(
      {
        id,
        name,
        email: typeof input?.email === 'string' && input.email.trim() ? input.email.trim().toLowerCase() : null,
        limit5h: input?.limit5h ?? current.activeProfile.limit5h,
        limit7d: input?.limit7d ?? current.activeProfile.limit7d,
        quotaScope: input?.quotaScope ?? current.activeProfile.quotaScope,
        cacheWeight: input?.cacheWeight ?? current.activeProfile.cacheWeight,
        windowMode: input?.windowMode ?? 'rolling',
        reset5hAtSec: input?.reset5hAtSec ?? null,
        reset7dAtSec: input?.reset7dAtSec ?? null,
      },
      DEFAULT_PROFILE
    );
    const nowSec = Math.floor(Date.now() / 1000);
    const t = nowSec - Math.max(0, Math.round((input?.backdateMinutes || 0) * 60));
    const nextState = this.applyAccountSwitch(
      {
        ...current,
        profiles: [...current.profiles, newProfile],
      },
      newProfile.id,
      t
    );
    return this.writeSettingsStore(nextState);
  }

  renameAccount(profileId, name, email) {
    const current = this.loadSettings();
    const clean = typeof name === 'string' ? name.trim() : '';
    if (!clean) throw new Error('帳號名稱不可為空');
    const cleanEmail = email === undefined ? undefined : (typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null);
    const profiles = current.profiles.map((p) =>
      p.id === profileId
        ? { ...p, name: clean, ...(cleanEmail !== undefined ? { email: cleanEmail } : {}) }
        : p
    );
    return this.writeSettingsStore({ ...current, profiles });
  }

  getAppStoragePath() {
    if (process.env.ANTIGRAVITY_APP_STORAGE_PATH) {
      return process.env.ANTIGRAVITY_APP_STORAGE_PATH;
    }
    if (process.platform === 'win32') {
      return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Antigravity', 'app_storage.json');
    }
    if (process.platform === 'darwin') {
      return path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'app_storage.json');
    }
    return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Antigravity', 'app_storage.json');
  }

  detectLoginUsername() {
    try {
      const storagePath = this.getAppStoragePath();
      if (!fs.existsSync(storagePath)) return null;
      const raw = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
      const val = raw && typeof raw['agy.onboarding.lastLoginUsername'] === 'string'
        ? raw['agy.onboarding.lastLoginUsername'].trim().toLowerCase()
        : '';
      return val || null;
    } catch {
      return null;
    }
  }

  syncDetectedLoginAccount(nowSec) {
    const detected = this.detectLoginUsername();
    let settings = this.loadSettings();
    if (!detected) {
      return { settings, detectedUsername: null };
    }
    if (!settings.autoSwitchByLogin || detected === settings.lastDetectedUsername) {
      return { settings, detectedUsername: detected };
    }

    const matched = settings.profiles.find(
      (p) => (p.email && p.email.toLowerCase() === detected) || p.name.trim().toLowerCase() === detected
    );

    if (matched) {
      if (matched.id === settings.activeProfileId) {
        settings = this.writeSettingsStore({ ...settings, lastDetectedUsername: detected });
      } else {
        const next = this.applyAccountSwitch(
          { ...settings, lastDetectedUsername: detected },
          matched.id,
          nowSec
        );
        settings = this.writeSettingsStore(next);
      }
      return { settings, detectedUsername: detected };
    }

    // First time seeing this login email: auto-create profile and switch to it
    const id = `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newProfile = this.sanitizeProfile(
      {
        id,
        name: detected,
        email: detected,
        limit5h: 24_000_000,
        limit7d: 100_000_000,
        quotaScope: 'gemini',
        cacheWeight: 0.1,
        windowMode: 'fixed',
        reset5hAtSec: nowSec + 5 * 3600,
        reset7dAtSec: nowSec + 7 * 86400,
      },
      DEFAULT_PROFILE
    );
    const next = this.applyAccountSwitch(
      {
        ...settings,
        profiles: [...settings.profiles, newProfile],
        lastDetectedUsername: detected,
      },
      newProfile.id,
      nowSec
    );
    settings = this.writeSettingsStore(next);
    return { settings, detectedUsername: detected };
  }

  deleteAccount(profileId) {
    const current = this.loadSettings();
    if (current.profiles.length <= 1) {
      throw new Error('至少須保留一個帳號');
    }
    const profiles = current.profiles.filter((p) => p.id !== profileId);
    let sessions = current.sessions.filter((s) => s.profileId !== profileId);
    let activeProfileId = current.activeProfileId === profileId ? profiles[0].id : current.activeProfileId;
    if (!sessions.some((s) => s.endTs === null)) {
      const nowSec = Math.floor(Date.now() / 1000);
      sessions.push({ profileId: activeProfileId, startTs: nowSec, endTs: null });
    }
    return this.writeSettingsStore({ ...current, profiles, sessions, activeProfileId });
  }

  resetAccountBaseline(profileId) {
    const current = this.loadSettings();
    const targetId = profileId || current.activeProfileId;
    const nowSec = Math.floor(Date.now() / 1000);
    let sessions = current.sessions.filter((s) => s.profileId !== targetId);
    if (targetId === current.activeProfileId) {
      // Close any other open session just in case, then open fresh at nowSec
      sessions = sessions.map((s) => (s.endTs === null ? { ...s, endTs: nowSec } : s));
      sessions.push({ profileId: targetId, startTs: nowSec, endTs: null });
    }
    const profiles = current.profiles.map((p) =>
      p.id === targetId
        ? { ...p, offset5h: 0, offset5hUntilSec: null, offset7d: 0, offset7dUntilSec: null }
        : p
    );
    return this.writeSettingsStore({ ...current, profiles, sessions });
  }

  calibrateAccountByPct(input) {
    this.syncCache();
    const settings = this.loadSettings();
    const nowSec = Math.floor(Date.now() / 1000);
    const accountFilter = this.buildIntervalWhere(settings.sessions, settings.activeProfileId);
    const calMode = input?.calibrateMode === 'offset' ? 'offset' : 'limit';

    const nextPatch = {};
    if (input?.windowMode === 'rolling' || input?.windowMode === 'fixed') {
      nextPatch.windowMode = input.windowMode;
    }
    const mode = nextPatch.windowMode || settings.windowMode;

    if (typeof input?.reset5hAtSec === 'number' && input.reset5hAtSec > 0) {
      nextPatch.reset5hAtSec = Math.floor(input.reset5hAtSec);
    }
    if (typeof input?.reset7dAtSec === 'number' && input.reset7dAtSec > 0) {
      nextPatch.reset7dAtSec = Math.floor(input.reset7dAtSec);
    }

    const r5 = nextPatch.reset5hAtSec ?? settings.reset5hAtSec;
    const r7 = nextPatch.reset7dAtSec ?? settings.reset7dAtSec;

    if (typeof input?.remaining5hPct === 'number' && input.remaining5hPct >= 0 && input.remaining5hPct < 100) {
      const w5h = this.resolveCycleWindow(nowSec, 5 * 3600, r5, mode);
      const q5h = this.queryWindowQuota(w5h.sinceSec, settings.limit5h, settings.quotaScope, settings.cacheWeight, accountFilter, 0, null, nowSec);
      const usedRatio = (100 - input.remaining5hPct) / 100;
      if (calMode === 'offset') {
        const targetUsed = Math.round(settings.limit5h * usedRatio);
        nextPatch.offset5h = Math.max(0, targetUsed - q5h.trackedUsed);
        nextPatch.offset5hUntilSec = w5h.resetAtSec || (nowSec + 5 * 3600);
      } else if (q5h.trackedUsed > 0 && usedRatio > 0) {
        nextPatch.limit5h = Math.max(1_000_000, Math.round(q5h.trackedUsed / usedRatio));
        nextPatch.offset5h = 0;
        nextPatch.offset5hUntilSec = null;
      }
    }

    if (typeof input?.remaining7dPct === 'number' && input.remaining7dPct >= 0 && input.remaining7dPct < 100) {
      const w7d = this.resolveCycleWindow(nowSec, 7 * 86400, r7, mode);
      const q7d = this.queryWindowQuota(w7d.sinceSec, settings.limit7d, settings.quotaScope, settings.cacheWeight, accountFilter, 0, null, nowSec);
      const usedRatio = (100 - input.remaining7dPct) / 100;
      if (calMode === 'offset') {
        const targetUsed = Math.round(settings.limit7d * usedRatio);
        nextPatch.offset7d = Math.max(0, targetUsed - q7d.trackedUsed);
        nextPatch.offset7dUntilSec = w7d.resetAtSec || (nowSec + 7 * 86400);
      } else if (q7d.trackedUsed > 0 && usedRatio > 0) {
        nextPatch.limit7d = Math.max(1_000_000, Math.round(q7d.trackedUsed / usedRatio));
        nextPatch.offset7d = 0;
        nextPatch.offset7dUntilSec = null;
      }
    }

    return this.saveSettings(nextPatch);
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

  buildIntervalWhere(sessions, profileId) {
    if (!Array.isArray(sessions) || sessions.length === 0) {
      return { sql: '1=1', params: [] };
    }
    const mine = sessions.filter((s) => s.profileId === profileId);
    if (mine.length === 0) {
      return { sql: '1=0', params: [] };
    }
    const parts = [];
    const params = [];
    for (const s of mine) {
      if (s.endTs === null) {
        parts.push('ts >= ?');
        params.push(s.startTs);
      } else {
        parts.push('(ts >= ? AND ts < ?)');
        params.push(s.startTs, s.endTs);
      }
    }
    return { sql: `(${parts.join(' OR ')})`, params };
  }

  queryWindowQuota(sinceSec, limit, scope, cacheWeight, intervalFilter, offset = 0, offsetUntilSec = null, nowSec = Math.floor(Date.now() / 1000)) {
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
      WHERE ts >= ? ${scopeClause} AND ${intervalFilter.sql}
    `
      )
      .get(sinceSec, ...intervalFilter.params);

    const newInput = row.input_tokens || 0;
    const cacheRead = row.cache_tokens || 0;
    const output = row.output_tokens || 0;
    const trackedUsed = Math.round(newInput + cacheRead * cacheWeight + output);
    const activeOffset = offset > 0 && (!offsetUntilSec || nowSec < offsetUntilSec) ? offset : 0;
    const used = trackedUsed + activeOffset;
    const remaining = Math.max(0, limit - used);
    const remainingPct = limit > 0 ? Math.max(0, Math.min(100, (remaining / limit) * 100)) : 0;
    const usedPct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;

    return {
      limit,
      used,
      trackedUsed,
      offsetTokens: activeOffset,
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
    const nowSec = Math.floor(Date.now() / 1000);
    const { settings, detectedUsername } = this.syncDetectedLoginAccount(nowSec);
    const accountFilter = this.buildIntervalWhere(settings.sessions, settings.activeProfileId);

    const w5h = this.resolveCycleWindow(nowSec, 5 * 3600, settings.reset5hAtSec, settings.windowMode);
    const q5h = this.queryWindowQuota(
      w5h.sinceSec,
      settings.limit5h,
      settings.quotaScope,
      settings.cacheWeight,
      accountFilter,
      settings.activeProfile.offset5h || 0,
      settings.activeProfile.offset5hUntilSec || null,
      nowSec
    );
    q5h.mode = w5h.mode;
    q5h.windowSec = 5 * 3600;
    q5h.sinceSec = w5h.sinceSec;
    q5h.resetAtSec = w5h.resetAtSec;
    q5h.releaseAtSec = w5h.mode === 'fixed' ? w5h.resetAtSec : (q5h.oldestTs ? q5h.oldestTs + 5 * 3600 : null);

    const w7d = this.resolveCycleWindow(nowSec, 7 * 86400, settings.reset7dAtSec, settings.windowMode);
    const q7d = this.queryWindowQuota(
      w7d.sinceSec,
      settings.limit7d,
      settings.quotaScope,
      settings.cacheWeight,
      accountFilter,
      settings.activeProfile.offset7d || 0,
      settings.activeProfile.offset7dUntilSec || null,
      nowSec
    );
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

    const analysisFilter = settings.analysisScope === 'all' ? { sql: '1=1', params: [] } : accountFilter;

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
      WHERE ts >= ? AND ${analysisFilter.sql}
    `
      )
      .get(sinceSec, ...analysisFilter.params);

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
      WHERE ts >= ? AND ${analysisFilter.sql}
      GROUP BY model_name
      ORDER BY (SUM(input_tokens) + SUM(cache_tokens) + SUM(output_tokens)) DESC
    `
      )
      .all(sinceSec, ...analysisFilter.params);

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
      detectedLoginUsername: detectedUsername,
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

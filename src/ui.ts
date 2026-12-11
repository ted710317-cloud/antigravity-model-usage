import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

interface QuotaWindow {
  mode: 'rolling' | 'fixed';
  limit: number;
  used: number;
  trackedUsed?: number;
  offsetTokens?: number;
  remaining: number;
  remainingPct: number;
  usedPct: number;
  newInput: number;
  cacheRead: number;
  output: number;
  calls: number;
  oldestTs: number | null;
  windowSec: number;
  sinceSec: number;
  resetAtSec: number | null;
  releaseAtSec: number | null;
}

interface ModelRow {
  modelName: string;
  isGemini: boolean;
  calls: number;
  conversations: number;
  inputTokens: number;
  cacheTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  responseTokens: number;
  totalTokens: number;
  sharePct: number;
}

interface AccountProfile {
  id: string;
  name: string;
  email: string | null;
  limit5h: number;
  limit7d: number;
  quotaScope: 'gemini' | 'all';
  cacheWeight: number;
  windowMode: 'rolling' | 'fixed';
  reset5hAtSec: number | null;
  reset7dAtSec: number | null;
}

interface DashboardSettings {
  activeProfileId: string;
  activeProfile: AccountProfile;
  profiles: AccountProfile[];
  analysisScope: 'account' | 'all';
  autoSwitchByLogin: boolean;
  limit5h: number;
  limit7d: number;
  quotaScope: 'gemini' | 'all';
  cacheWeight: number;
  windowMode: 'rolling' | 'fixed';
  reset5hAtSec: number | null;
  reset7dAtSec: number | null;
  autoRefresh: boolean;
  autoRefreshSec: number;
}

interface DashboardData {
  updatedAt: string;
  range: string;
  detectedLoginUsername?: string | null;
  settings: DashboardSettings;
  quota: {
    rolling5h: QuotaWindow;
    rolling7d: QuotaWindow;
  };
  summary: {
    totalTokens: number;
    calls: number;
    conversations: number;
    cacheHitRate: number;
    cacheRead: number;
    newInput: number;
    output: number;
    thinking: number;
    response: number;
  };
  models: ModelRow[];
}

const app = new App({ name: 'Model Usage', version: '1.0.0' }, {});

let currentRange = '24h';
let currentData: DashboardData | null = null;
let autoTimer: number | null = null;
let isFetching = false;

const el = {
  lastUpdated: document.getElementById('lastUpdated')!,
  accountPillBtn: document.getElementById('accountPillBtn') as HTMLButtonElement,
  activeAccountName: document.getElementById('activeAccountName')!,
  accountMenu: document.getElementById('accountMenu')!,
  autoRefreshToggle: document.getElementById('autoRefreshToggle') as HTMLInputElement,
  refreshBtn: document.getElementById('refreshBtn') as HTMLButtonElement,
  quotaTitle: document.getElementById('quotaTitle')!,
  quota5hCard: document.getElementById('quota5hCard')!,
  quota7dCard: document.getElementById('quota7dCard')!,
  kpiTotal: document.getElementById('kpiTotal')!,
  kpiTotalSub: document.getElementById('kpiTotalSub')!,
  kpiCacheRate: document.getElementById('kpiCacheRate')!,
  kpiCacheSub: document.getElementById('kpiCacheSub')!,
  kpiInput: document.getElementById('kpiInput')!,
  kpiInputSub: document.getElementById('kpiInputSub')!,
  kpiOutput: document.getElementById('kpiOutput')!,
  kpiOutputSub: document.getElementById('kpiOutputSub')!,
  modelCountBadge: document.getElementById('modelCountBadge')!,
  modelList: document.getElementById('modelList')!,
  settingsModal: document.getElementById('settingsModal')!,
  settingsModalTitle: document.getElementById('settingsModalTitle')!,
  openCalibrateBtn: document.getElementById('openCalibrateBtn')!,
  openSettingsBtn: document.getElementById('openSettingsBtn')!,
  closeSettingsBtn: document.getElementById('closeSettingsBtn')!,
  saveSettingsBtn: document.getElementById('saveSettingsBtn')!,
  resetSettingsBtn: document.getElementById('resetSettingsBtn')!,
  inputLimit5h: document.getElementById('inputLimit5h') as HTMLInputElement,
  inputLimit7d: document.getElementById('inputLimit7d') as HTMLInputElement,
  selectWindowMode: document.getElementById('selectWindowMode') as HTMLSelectElement,
  fixedResetFields: document.getElementById('fixedResetFields')!,
  inputReset5hHours: document.getElementById('inputReset5hHours') as HTMLInputElement,
  inputReset5hMins: document.getElementById('inputReset5hMins') as HTMLInputElement,
  inputReset7dDays: document.getElementById('inputReset7dDays') as HTMLInputElement,
  inputReset7dHours: document.getElementById('inputReset7dHours') as HTMLInputElement,
  selectScope: document.getElementById('selectScope') as HTMLSelectElement,
  selectCacheWeight: document.getElementById('selectCacheWeight') as HTMLSelectElement,
  selectRefreshSec: document.getElementById('selectRefreshSec') as HTMLSelectElement,
  createAccountModal: document.getElementById('createAccountModal')!,
  closeCreateAccountBtn: document.getElementById('closeCreateAccountBtn')!,
  cancelCreateAccountBtn: document.getElementById('cancelCreateAccountBtn')!,
  confirmCreateAccountBtn: document.getElementById('confirmCreateAccountBtn')!,
  inputNewAccName: document.getElementById('inputNewAccName') as HTMLInputElement,
  inputNewAccEmail: document.getElementById('inputNewAccEmail') as HTMLInputElement,
  inputNewAcc5h: document.getElementById('inputNewAcc5h') as HTMLInputElement,
  inputNewAcc7d: document.getElementById('inputNewAcc7d') as HTMLInputElement,
  selectNewAccMode: document.getElementById('selectNewAccMode') as HTMLSelectElement,
  inputBackdateMin: document.getElementById('inputBackdateMin') as HTMLInputElement,
  manageAccountModal: document.getElementById('manageAccountModal')!,
  closeManageAccountBtn: document.getElementById('closeManageAccountBtn')!,
  cancelManageAccountBtn: document.getElementById('cancelManageAccountBtn')!,
  saveManageAccountBtn: document.getElementById('saveManageAccountBtn')!,
  deleteAccBtn: document.getElementById('deleteAccBtn') as HTMLButtonElement,
  resetAccBaselineBtn: document.getElementById('resetAccBaselineBtn')!,
  inputEditAccName: document.getElementById('inputEditAccName') as HTMLInputElement,
  inputEditAccEmail: document.getElementById('inputEditAccEmail') as HTMLInputElement,
  fillDetectedEmailBtn: document.getElementById('fillDetectedEmailBtn') as HTMLButtonElement,
  detectedEmailHint: document.getElementById('detectedEmailHint')!,
  calibrateModal: document.getElementById('calibrateModal')!,
  calibrateModalTitle: document.getElementById('calibrateModalTitle')!,
  calibrateStatsBox: document.getElementById('calibrateStatsBox')!,
  selectCalMode: document.getElementById('selectCalMode') as HTMLSelectElement,
  closeCalibrateBtn: document.getElementById('closeCalibrateBtn')!,
  cancelCalibrateBtn: document.getElementById('cancelCalibrateBtn')!,
  confirmCalibrateBtn: document.getElementById('confirmCalibrateBtn')!,
  inputCalRem5h: document.getElementById('inputCalRem5h') as HTMLInputElement,
  inputCalRem7d: document.getElementById('inputCalRem7d') as HTMLInputElement,
  calPreview5h: document.getElementById('calPreview5h')!,
  calPreview7d: document.getElementById('calPreview7d')!,
  inputCal5hHours: document.getElementById('inputCal5hHours') as HTMLInputElement,
  inputCal5hMins: document.getElementById('inputCal5hMins') as HTMLInputElement,
  inputCal7dDays: document.getElementById('inputCal7dDays') as HTMLInputElement,
  inputCal7dHours: document.getElementById('inputCal7dHours') as HTMLInputElement,
};

function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 10_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function fmtLimit(n: number): string {
  if (n >= 1_000_000 && n % 1_000_000 === 0) return `${n / 1_000_000}M`;
  return fmtTokens(n);
}

function fmtTimeOnly(date: Date): string {
  return date.toLocaleTimeString('zh-TW', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

function fmtShortClock(epochSec: number): string {
  return new Date(epochSec * 1000).toLocaleTimeString('zh-TW', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function fmtShortDateClock(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return `${md} ${fmtShortClock(epochSec)}`;
}

function fmtReleaseText(q: QuotaWindow, isWeekly: boolean): string {
  const nowSec = Math.floor(Date.now() / 1000);
  if (q.mode === 'fixed' && q.resetAtSec) {
    const diff = Math.max(0, q.resetAtSec - nowSec);
    const days = Math.floor(diff / 86400);
    const hours = Math.floor((diff % 86400) / 3600);
    const mins = Math.floor((diff % 3600) / 60);
    if (isWeekly) {
      return `將於 ${days} 天 ${hours} 小時後完全重置 (${fmtShortDateClock(q.resetAtSec)})`;
    }
    return `將於 ${hours} 小時 ${mins} 分後完全重置 (${fmtShortClock(q.resetAtSec)})`;
  }

  const releaseAtSec = q.releaseAtSec;
  if (!releaseAtSec) {
    return isWeekly ? '目前 7 天內無滾動用量' : '目前 5 小時內無滾動用量';
  }
  const diff = Math.max(0, releaseAtSec - nowSec);
  if (diff <= 0) {
    return '滾動窗口額度即將釋放';
  }
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (days > 0) {
    return `最早用量將於 ${days} 天 ${hours} 小時後開始釋放`;
  }
  return `最早用量將於 ${hours} 小時 ${mins} 分後開始釋放 (${fmtShortClock(releaseAtSec)})`;
}

function colorForModel(name: string, idx: number): string {
  const low = name.toLowerCase();
  if (low.includes('claude') && low.includes('opus')) return '#a855f7';
  if (low.includes('claude')) return '#8b5cf6';
  if (low.includes('tiered') || low.includes('argon')) return '#f97316';
  if (low.includes('flash') || low.includes('medium')) return '#10b981';
  if (low.includes('low')) return '#f43f5e';
  if (low.includes('gemini')) return '#3b82f6';
  const palette = ['#3b82f6', '#a855f7', '#10b981', '#f97316', '#f43f5e', '#06b6d4'];
  return palette[idx % palette.length];
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderQuotaCard(container: HTMLElement, title: string, subtitle: string, q: QuotaWindow, isWeekly: boolean) {
  const tone = q.remainingPct >= 40 ? 'green' : q.remainingPct >= 15 ? 'amber' : 'red';
  const fillWidth = Math.max(0, Math.min(100, q.remainingPct));

  container.innerHTML = `
    <div class="quota-top">
      <div>
        <div class="quota-name">${escapeHtml(title)}</div>
        <div class="quota-sub">${escapeHtml(subtitle)}</div>
      </div>
      <div class="quota-pct pct-${tone}">剩餘 ${q.remainingPct.toFixed(1)}%</div>
    </div>
    <div class="progress-track">
      <div class="progress-fill fill-${tone}" style="width: ${fillWidth.toFixed(2)}%"></div>
    </div>
    <div class="quota-meta-row">
      <span>已用 ${fmtTokens(q.used)} / 上限 ${fmtLimit(q.limit)}</span>
      <span style="color: var(--text-muted)">已佔 ${q.usedPct.toFixed(1)}%</span>
    </div>
    <div class="quota-meta-row muted">
      <span>剩餘可用 ${fmtTokens(q.remaining)}${q.offsetTokens && q.offsetTokens > 0 ? `（含校準補齊 ${fmtTokens(q.offsetTokens)}）` : ''}</span>
      <span>新輸入 ${fmtTokens(q.newInput)} &nbsp; 輸出 ${fmtTokens(q.output)}</span>
    </div>
    <div class="quota-foot">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="9"></circle>
        <polyline points="12 7 12 12 15 14"></polyline>
      </svg>
      <span>${escapeHtml(fmtReleaseText(q, isWeekly))}</span>
    </div>
  `;
}

function renderAccountMenu(data: DashboardData) {
  const active = data.settings.activeProfile;
  el.activeAccountName.textContent = active?.name || '預設帳號';

  const itemsHtml = (data.settings.profiles || [])
    .map((p) => {
      const isAct = p.id === data.settings.activeProfileId;
      const emailTag = p.email ? `<span class="account-item-sub">${escapeHtml(p.email)}</span>` : '';
      return `
        <button class="account-menu-item ${isAct ? 'active' : ''}" data-profile-id="${escapeHtml(p.id)}" type="button">
          <span><span>${escapeHtml(p.name)}</span>${emailTag}</span>
          <span>${isAct ? '✓' : ''}</span>
        </button>
      `;
    })
    .join('');

  const autoOn = data.settings.autoSwitchByLogin !== false;
  const loginNote = data.detectedLoginUsername
    ? `<div class="account-menu-meta">目前登入：${escapeHtml(data.detectedLoginUsername)}</div>`
    : '';

  el.accountMenu.innerHTML = `
    ${itemsHtml}
    <div class="account-menu-divider"></div>
    <button class="account-menu-item" data-action="toggle-auto-switch" type="button">
      <span>自動依登入帳號切換</span>
      <span>${autoOn ? '✓ 開啟' : '關閉'}</span>
    </button>
    ${loginNote}
    <div class="account-menu-divider"></div>
    <button class="account-menu-item" data-action="create" type="button">
      <span>+ 新增並切換帳號...</span>
    </button>
    <button class="account-menu-item" data-action="manage" type="button">
      <span>✎ 管理 / 綁定目前帳號...</span>
    </button>
  `;
}

function renderDashboard(data: DashboardData) {
  currentData = data;
  currentRange = data.range;

  el.lastUpdated.textContent = `最後更新: ${fmtTimeOnly(new Date(data.updatedAt))}`;
  el.autoRefreshToggle.checked = data.settings.autoRefresh;
  renderAccountMenu(data);

  const accLabel = data.settings.activeProfile?.name || '預設帳號';
  el.quotaTitle.textContent =
    data.settings.quotaScope === 'all'
      ? `全模型額度剩餘估算 · ${accLabel}`
      : `Gemini 帳戶額度剩餘估算 · ${accLabel}`;

  const isFixed5h = data.quota.rolling5h.mode === 'fixed';
  const isFixed7d = data.quota.rolling7d.mode === 'fixed';

  renderQuotaCard(
    el.quota5hCard,
    isFixed5h ? '每 5 小時額度週期' : '每 5 小時滾動用量',
    isFixed5h ? '官方固定重置參考 (Fixed 5h)' : '預估額度參考 (Rolling 5h)',
    data.quota.rolling5h,
    false
  );
  renderQuotaCard(
    el.quota7dCard,
    isFixed7d ? '每週 (7 天) 額度週期' : '每週 (7 天) 用量',
    isFixed7d ? '官方固定重置參考 (Fixed 7d)' : '預估額度參考 (Rolling 7d)',
    data.quota.rolling7d,
    true
  );

  document.querySelectorAll<HTMLButtonElement>('.time-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.range === data.range);
  });
  document.querySelectorAll<HTMLButtonElement>('.scope-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scope === (data.settings.analysisScope || 'account'));
  });

  const s = data.summary;
  el.kpiTotal.textContent = fmtTokens(s.totalTokens);
  el.kpiTotalSub.textContent = `呼叫 ${s.calls.toLocaleString()} 次 · ${s.conversations} 個對話`;
  el.kpiCacheRate.textContent = `${s.cacheHitRate.toFixed(1)}%`;
  el.kpiCacheSub.textContent = `快取讀取 ${fmtTokens(s.cacheRead)}`;
  el.kpiInput.textContent = fmtTokens(s.newInput);
  el.kpiOutput.textContent = fmtTokens(s.output);
  el.kpiOutputSub.textContent =
    s.thinking > 0
      ? `思考 ${fmtTokens(s.thinking)} · 回覆 ${fmtTokens(s.response)}`
      : '包含思考與回覆';

  el.modelCountBadge.textContent = `${data.models.length} 個模型`;
  if (data.models.length === 0) {
    el.modelList.innerHTML = '<div class="empty-state">此區間尚無 Model 用量紀錄</div>';
  } else {
    el.modelList.innerHTML = data.models
      .map((m, idx) => {
        const color = colorForModel(m.modelName, idx);
        const barWidth = m.sharePct > 0 ? Math.max(0.6, Math.min(100, m.sharePct)) : 0;
        const pctStr = m.sharePct >= 10 ? m.sharePct.toFixed(1) : m.sharePct.toFixed(1);
        return `
          <div class="model-row">
            <div class="model-row-top">
              <div class="model-name-wrap">
                <span class="model-dot" style="background: ${color}"></span>
                <span class="model-name" title="${escapeHtml(m.modelName)}">${escapeHtml(m.modelName)}</span>
              </div>
              <div class="model-total">
                ${fmtTokens(m.totalTokens)}<span>(${pctStr}%)</span>
              </div>
            </div>
            <div class="model-bar-track">
              <div class="model-bar-fill" style="width: ${barWidth.toFixed(2)}%; background: ${color}"></div>
            </div>
            <div class="model-sub">
              <span>對話 ${m.conversations} 個 · 呼叫 ${m.calls} 次</span>
              <span>輸入 ${fmtTokens(m.inputTokens)}</span>
              <span>快取 ${fmtTokens(m.cacheTokens)}</span>
              <span>輸出 ${fmtTokens(m.outputTokens)}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  scheduleAutoRefresh();
}

async function fetchUsage(range: string) {
  if (isFetching) return;
  isFetching = true;
  el.refreshBtn.disabled = true;
  el.refreshBtn.classList.add('spin');
  try {
    const res = await app.callServerTool({
      name: 'app_get_usage',
      arguments: { range },
    });
    if (res?.structuredContent) {
      renderDashboard(res.structuredContent as unknown as DashboardData);
    }
  } catch (err) {
    el.lastUpdated.textContent = `更新失敗: ${err instanceof Error ? err.message : String(err)}`;
    if (!currentData) {
      el.modelList.innerHTML = `<div class="empty-state">讀取失敗：${escapeHtml(err instanceof Error ? err.message : String(err))}（請點右上角「重新整理」重試）</div>`;
    }
  } finally {
    isFetching = false;
    el.refreshBtn.disabled = false;
    el.refreshBtn.classList.remove('spin');
  }
}

function scheduleAutoRefresh() {
  if (autoTimer !== null) {
    window.clearInterval(autoTimer);
    autoTimer = null;
  }
  const enabled = currentData?.settings.autoRefresh ?? el.autoRefreshToggle.checked;
  const sec = currentData?.settings.autoRefreshSec ?? 15;
  if (enabled) {
    autoTimer = window.setInterval(() => {
      void fetchUsage(currentRange);
    }, sec * 1000);
  }
}

function syncWindowModeFields() {
  el.fixedResetFields.classList.toggle('hidden', el.selectWindowMode.value !== 'fixed');
}

function openSettingsModal() {
  if (!currentData) return;
  const st = currentData.settings;
  el.settingsModalTitle.textContent = `額度估算設定（${st.activeProfile?.name || '預設'}）`;
  el.inputLimit5h.value = String(Math.round(st.limit5h / 1_000_000));
  el.inputLimit7d.value = String(Math.round(st.limit7d / 1_000_000));
  el.selectWindowMode.value = st.windowMode || 'rolling';
  const nowSec = Math.floor(Date.now() / 1000);
  const rem5 = currentData.quota.rolling5h.resetAtSec
    ? Math.max(0, currentData.quota.rolling5h.resetAtSec - nowSec)
    : 5 * 3600;
  const rem7 = currentData.quota.rolling7d.resetAtSec
    ? Math.max(0, currentData.quota.rolling7d.resetAtSec - nowSec)
    : 7 * 86400;
  el.inputReset5hHours.value = String(Math.floor(rem5 / 3600));
  el.inputReset5hMins.value = String(Math.floor((rem5 % 3600) / 60));
  el.inputReset7dDays.value = String(Math.floor(rem7 / 86400));
  el.inputReset7dHours.value = String(Math.floor((rem7 % 86400) / 3600));
  syncWindowModeFields();

  el.selectScope.value = st.quotaScope;
  el.selectCacheWeight.value = String(st.cacheWeight);
  el.selectRefreshSec.value = String(st.autoRefreshSec);
  el.settingsModal.classList.add('open');
}

function closeSettingsModal() {
  el.settingsModal.classList.remove('open');
}

async function saveSettings(partial: Partial<DashboardSettings>) {
  try {
    const res = await app.callServerTool({
      name: 'app_save_settings',
      arguments: { ...partial, range: currentRange },
    });
    if (res?.structuredContent) {
      renderDashboard(res.structuredContent as unknown as DashboardData);
    }
  } catch (err) {
    el.lastUpdated.textContent = `儲存設定失敗: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function callAccountTool(name: string, args: Record<string, unknown>) {
  try {
    const res = await app.callServerTool({
      name,
      arguments: { ...args, range: currentRange },
    });
    if (res?.structuredContent) {
      renderDashboard(res.structuredContent as unknown as DashboardData);
    }
  } catch (err) {
    el.lastUpdated.textContent = `帳號操作失敗: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// Wire DOM events
document.querySelectorAll<HTMLButtonElement>('.time-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const r = btn.dataset.range || '24h';
    currentRange = r;
    void fetchUsage(r);
  });
});

document.querySelectorAll<HTMLButtonElement>('.scope-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const sc = btn.dataset.scope === 'all' ? 'all' : 'account';
    void saveSettings({ analysisScope: sc });
  });
});

function positionAccountMenu() {
  const rect = el.accountPillBtn.getBoundingClientRect();
  const menuWidth = Math.min(240, window.innerWidth - 24);
  const fitsOnLeft = rect.left + menuWidth <= window.innerWidth - 12;
  const fitsOnRight = rect.right - menuWidth >= 12;

  if (!fitsOnLeft && fitsOnRight) {
    el.accountMenu.style.left = 'auto';
    el.accountMenu.style.right = '0';
  } else {
    el.accountMenu.style.right = 'auto';
    const overflowRight = rect.left + menuWidth - (window.innerWidth - 12);
    el.accountMenu.style.left = overflowRight > 0 ? `${Math.max(-rect.left + 12, -overflowRight)}px` : '0';
  }
}

el.accountPillBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = !el.accountMenu.classList.contains('open');
  if (willOpen) {
    positionAccountMenu();
  }
  el.accountMenu.classList.toggle('open');
});

window.addEventListener('resize', () => {
  if (el.accountMenu.classList.contains('open')) {
    positionAccountMenu();
  }
});

document.addEventListener('click', (e) => {
  if (!el.accountMenu.contains(e.target as Node) && e.target !== el.accountPillBtn) {
    el.accountMenu.classList.remove('open');
  }
});

el.accountMenu.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.account-menu-item');
  if (!btn) return;
  el.accountMenu.classList.remove('open');
  const pid = btn.dataset.profileId;
  const action = btn.dataset.action;
  if (pid) {
    if (pid !== currentData?.settings.activeProfileId) {
      void callAccountTool('app_switch_account', { profileId: pid });
    }
    return;
  }
  if (action === 'toggle-auto-switch' && currentData) {
    void saveSettings({ autoSwitchByLogin: !(currentData.settings.autoSwitchByLogin !== false) });
    return;
  }
  if (action === 'create') {
    const count = (currentData?.settings.profiles.length || 1) + 1;
    el.inputNewAccName.value = `帳號 ${count}`;
    el.inputNewAccEmail.value = '';
    el.inputNewAcc5h.value = String(Math.round((currentData?.settings.limit5h || 24_000_000) / 1_000_000));
    el.inputNewAcc7d.value = String(Math.round((currentData?.settings.limit7d || 100_000_000) / 1_000_000));
    el.selectNewAccMode.value = currentData?.settings.windowMode || 'fixed';
    el.inputBackdateMin.value = '0';
    el.createAccountModal.classList.add('open');
  } else if (action === 'manage' && currentData) {
    el.inputEditAccName.value = currentData.settings.activeProfile.name;
    el.inputEditAccEmail.value = currentData.settings.activeProfile.email || '';
    const det = currentData.detectedLoginUsername;
    el.fillDetectedEmailBtn.disabled = !det;
    el.detectedEmailHint.textContent = det ? `目前系統偵測 Antigravity 登入帳號：${det}` : '尚未偵測到系統登入帳號';
    el.deleteAccBtn.disabled = currentData.settings.profiles.length <= 1;
    el.manageAccountModal.classList.add('open');
  }
});

const closeCreateModal = () => el.createAccountModal.classList.remove('open');
el.closeCreateAccountBtn.addEventListener('click', closeCreateModal);
el.cancelCreateAccountBtn.addEventListener('click', closeCreateModal);
el.createAccountModal.addEventListener('click', (e) => {
  if (e.target === el.createAccountModal) closeCreateModal();
});
el.confirmCreateAccountBtn.addEventListener('click', async () => {
  const name = el.inputNewAccName.value.trim() || `帳號 ${(currentData?.settings.profiles.length || 1) + 1}`;
  const email = el.inputNewAccEmail.value.trim().toLowerCase() || null;
  const lim5 = Math.max(1, Number(el.inputNewAcc5h.value) || 24) * 1_000_000;
  const lim7 = Math.max(1, Number(el.inputNewAcc7d.value) || 100) * 1_000_000;
  const mode = el.selectNewAccMode.value === 'fixed' ? 'fixed' : 'rolling';
  const backMin = Math.max(0, Number(el.inputBackdateMin.value) || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  const startSec = nowSec - backMin * 60;
  closeCreateModal();
  await callAccountTool('app_create_account', {
    name,
    email,
    limit5h: lim5,
    limit7d: lim7,
    windowMode: mode,
    reset5hAtSec: mode === 'fixed' ? startSec + 5 * 3600 : null,
    reset7dAtSec: mode === 'fixed' ? startSec + 7 * 86400 : null,
    backdateMinutes: backMin,
  });
});

const closeManageModal = () => el.manageAccountModal.classList.remove('open');
el.closeManageAccountBtn.addEventListener('click', closeManageModal);
el.cancelManageAccountBtn.addEventListener('click', closeManageModal);
el.manageAccountModal.addEventListener('click', (e) => {
  if (e.target === el.manageAccountModal) closeManageModal();
});
el.fillDetectedEmailBtn.addEventListener('click', () => {
  if (currentData?.detectedLoginUsername) {
    el.inputEditAccEmail.value = currentData.detectedLoginUsername;
  }
});
el.saveManageAccountBtn.addEventListener('click', async () => {
  if (!currentData) return;
  const name = el.inputEditAccName.value.trim();
  if (!name) return;
  const email = el.inputEditAccEmail.value.trim().toLowerCase() || null;
  closeManageModal();
  await callAccountTool('app_manage_account', {
    action: 'rename',
    profileId: currentData.settings.activeProfileId,
    name,
    email,
  });
});
el.resetAccBaselineBtn.addEventListener('click', async () => {
  if (!currentData) return;
  closeManageModal();
  await callAccountTool('app_manage_account', {
    action: 'reset',
    profileId: currentData.settings.activeProfileId,
  });
});
el.deleteAccBtn.addEventListener('click', async () => {
  if (!currentData || currentData.settings.profiles.length <= 1) return;
  closeManageModal();
  await callAccountTool('app_manage_account', {
    action: 'delete',
    profileId: currentData.settings.activeProfileId,
  });
});

// Calibrate Modal
function updateCalibratePreview() {
  if (!currentData) return;
  const calMode = el.selectCalMode.value === 'offset' ? 'offset' : 'limit';
  const used5 = currentData.quota.rolling5h.trackedUsed ?? currentData.quota.rolling5h.used;
  const used7 = currentData.quota.rolling7d.trackedUsed ?? currentData.quota.rolling7d.used;
  const lim5 = currentData.quota.rolling5h.limit;
  const lim7 = currentData.quota.rolling7d.limit;

  const previewRow = (rawVal: string, tracked: number, lim: number, label: string, targetEl: HTMLElement) => {
    const v = rawVal.trim();
    if (v === '') {
      targetEl.textContent = `留空則維持目前 ${label} 設定`;
      targetEl.classList.remove('calibrate-preview-ok');
      return;
    }
    const rem = Number(v);
    if (!Number.isFinite(rem) || rem < 0 || rem >= 100) {
      targetEl.textContent = '請輸入 0 ~ 99.9 之間的剩餘百分比';
      targetEl.classList.remove('calibrate-preview-ok');
      return;
    }
    const usedRatio = (100 - rem) / 100;
    if (calMode === 'offset') {
      const targetUsed = Math.round(lim * usedRatio);
      const diff = Math.max(0, targetUsed - tracked);
      targetEl.textContent = `目標已用 ${fmtTokens(targetUsed)} / ${fmtLimit(lim)} → 補齊歷史差額 +${fmtTokens(diff)}（重置即歸零）`;
      targetEl.classList.add('calibrate-preview-ok');
    } else if (tracked <= 0) {
      targetEl.textContent = `此帳號 ${label} 內本機尚無已用量，請改選「補齊差額」或先對話幾輪`;
      targetEl.classList.remove('calibrate-preview-ok');
    } else {
      const est = Math.max(1_000_000, Math.round(tracked / usedRatio));
      targetEl.textContent = `已消耗 ${(100 - rem).toFixed(1)}% → 推算 ${label} 總上限約 ${fmtTokens(est)}`;
      targetEl.classList.add('calibrate-preview-ok');
    }
  };

  previewRow(el.inputCalRem5h.value, used5, lim5, '5h', el.calPreview5h);
  previewRow(el.inputCalRem7d.value, used7, lim7, '7d', el.calPreview7d);
}

el.openCalibrateBtn.addEventListener('click', () => {
  if (!currentData) return;
  const accName = currentData.settings.activeProfile?.name || '預設帳號';
  const t5 = currentData.quota.rolling5h.trackedUsed ?? currentData.quota.rolling5h.used;
  const t7 = currentData.quota.rolling7d.trackedUsed ?? currentData.quota.rolling7d.used;
  el.calibrateModalTitle.textContent = `依官方百分比校準 · ${accName}`;
  el.calibrateStatsBox.innerHTML = `
    <div>目前帳號本機追蹤已用：</div>
    <div>• 5 小時週期本機追蹤：<strong>${fmtTokens(t5)}</strong>（目前上限 ${fmtLimit(currentData.quota.rolling5h.limit)}）</div>
    <div>• 7 天週期本機追蹤：<strong>${fmtTokens(t7)}</strong>（目前上限 ${fmtLimit(currentData.quota.rolling7d.limit)}）</div>
  `;
  el.selectCalMode.value = 'offset';
  el.inputCalRem5h.value = '';
  el.inputCalRem7d.value = '';
  el.inputCal5hHours.value = '';
  el.inputCal5hMins.value = '';
  el.inputCal7dDays.value = '';
  el.inputCal7dHours.value = '';
  updateCalibratePreview();
  el.calibrateModal.classList.add('open');
});

const closeCalibrateModal = () => el.calibrateModal.classList.remove('open');
el.closeCalibrateBtn.addEventListener('click', closeCalibrateModal);
el.cancelCalibrateBtn.addEventListener('click', closeCalibrateModal);
el.calibrateModal.addEventListener('click', (e) => {
  if (e.target === el.calibrateModal) closeCalibrateModal();
});
el.selectCalMode.addEventListener('change', updateCalibratePreview);
el.inputCalRem5h.addEventListener('input', updateCalibratePreview);
el.inputCalRem7d.addEventListener('input', updateCalibratePreview);

el.confirmCalibrateBtn.addEventListener('click', async () => {
  if (!currentData) return;
  const calMode = el.selectCalMode.value === 'offset' ? 'offset' : 'limit';
  const v5 = el.inputCalRem5h.value.trim();
  const v7 = el.inputCalRem7d.value.trim();
  const rem5 = v5 !== '' ? Number(v5) : null;
  const rem7 = v7 !== '' ? Number(v7) : null;

  const nowSec = Math.floor(Date.now() / 1000);
  const h5s = el.inputCal5hHours.value.trim();
  const m5s = el.inputCal5hMins.value.trim();
  const d7s = el.inputCal7dDays.value.trim();
  const h7s = el.inputCal7dHours.value.trim();

  const has5hTime = h5s !== '' || m5s !== '';
  const has7dTime = d7s !== '' || h7s !== '';
  const reset5hAtSec = has5hTime ? nowSec + (Math.max(0, Number(h5s) || 0) * 3600) + (Math.max(0, Number(m5s) || 0) * 60) : null;
  const reset7dAtSec = has7dTime ? nowSec + (Math.max(0, Number(d7s) || 0) * 86400) + (Math.max(0, Number(h7s) || 0) * 3600) : null;

  closeCalibrateModal();
  await callAccountTool('app_calibrate_account', {
    calibrateMode: calMode,
    remaining5hPct: rem5 !== null && Number.isFinite(rem5) && rem5 >= 0 && rem5 < 100 ? rem5 : null,
    remaining7dPct: rem7 !== null && Number.isFinite(rem7) && rem7 >= 0 && rem7 < 100 ? rem7 : null,
    ...(has5hTime || has7dTime ? { windowMode: 'fixed' } : {}),
    ...(reset5hAtSec ? { reset5hAtSec } : {}),
    ...(reset7dAtSec ? { reset7dAtSec } : {}),
  });
});

el.refreshBtn.addEventListener('click', () => {
  void fetchUsage(currentRange);
});

el.autoRefreshToggle.addEventListener('change', () => {
  void saveSettings({ autoRefresh: el.autoRefreshToggle.checked });
});

el.openSettingsBtn.addEventListener('click', openSettingsModal);
el.closeSettingsBtn.addEventListener('click', closeSettingsModal);
el.selectWindowMode.addEventListener('change', syncWindowModeFields);
el.settingsModal.addEventListener('click', (e) => {
  if (e.target === el.settingsModal) closeSettingsModal();
});

el.saveSettingsBtn.addEventListener('click', async () => {
  const lim5 = Math.max(1, Number(el.inputLimit5h.value) || 20) * 1_000_000;
  const lim7 = Math.max(1, Number(el.inputLimit7d.value) || 100) * 1_000_000;
  const windowMode = el.selectWindowMode.value === 'fixed' ? 'fixed' : 'rolling';
  const nowSec = Math.floor(Date.now() / 1000);
  const h5 = Math.max(0, Number(el.inputReset5hHours.value) || 0);
  const m5 = Math.max(0, Number(el.inputReset5hMins.value) || 0);
  const d7 = Math.max(0, Number(el.inputReset7dDays.value) || 0);
  const h7 = Math.max(0, Number(el.inputReset7dHours.value) || 0);
  const reset5hAtSec = windowMode === 'fixed' ? nowSec + h5 * 3600 + m5 * 60 : null;
  const reset7dAtSec = windowMode === 'fixed' ? nowSec + d7 * 86400 + h7 * 3600 : null;
  const scope = el.selectScope.value === 'all' ? 'all' : 'gemini';
  const weight = Number(el.selectCacheWeight.value);
  const sec = Number(el.selectRefreshSec.value) || 15;
  closeSettingsModal();
  await saveSettings({
    limit5h: lim5,
    limit7d: lim7,
    windowMode,
    reset5hAtSec,
    reset7dAtSec,
    quotaScope: scope,
    cacheWeight: Number.isFinite(weight) ? weight : 1.0,
    autoRefreshSec: sec,
  });
});

el.resetSettingsBtn.addEventListener('click', async () => {
  closeSettingsModal();
  await saveSettings({
    limit5h: 20_000_000,
    limit7d: 100_000_000,
    windowMode: 'rolling',
    reset5hAtSec: null,
    reset7dAtSec: null,
    quotaScope: 'gemini',
    cacheWeight: 1.0,
    autoRefresh: true,
    autoRefreshSec: 15,
  });
});

function applyHostContext(ctx: ReturnType<App['getHostContext']>) {
  if (!ctx) return;
  if (ctx.theme) {
    document.documentElement.setAttribute('data-theme', ctx.theme);
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

// Register handlers BEFORE connect()
app.ontoolinput = ({ arguments: args }) => {
  if (args && typeof args.range === 'string') {
    currentRange = args.range;
  }
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    renderDashboard(result.structuredContent as unknown as DashboardData);
  }
};

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

async function init() {
  try {
    await app.connect();
    applyHostContext(app.getHostContext());
    // Give host a brief tick to deliver cached ontoolresult before fallback fetch
    await new Promise((r) => window.setTimeout(r, 120));
    if (!currentData) {
      await fetchUsage(currentRange);
    }
  } catch (err) {
    el.lastUpdated.textContent = `連線失敗: ${err instanceof Error ? err.message : String(err)}`;
    el.modelList.innerHTML = `<div class="empty-state">無法連線至 Model Usage MCP 伺服器，請重新開啟此頁面或點「重新整理」</div>`;
  }
}

void init();

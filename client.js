window.__ModuleLoader__.load({
  id: 'dsh-approval-pill',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useSyncExternalStore } = React;

    const PILL_ID = 'dsh-approval-pill';
    const BOT_CREW_API = '/__dsh_bot_crew';

    // ---------- Pure helpers ----------

    function redactSecrets(text) {
      if (typeof text !== 'string' || !text) return text || '';
      return text
        .replace(/\b(Authorization\s*:\s*Bearer\s+)[^\s,;"']+/gi, '$1***')
        .replace(/\b(Cookie\s*:\s*)[^\n]+/gi, '$1***')
        .replace(/\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|gho_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,})\b/g, '***')
        .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret)["']?\s*[:=]\s*["']?)([^"'\s,}]{3,})/gi, '$1***');
    }

    function classifySessionState(status) {
      const pi = status && status.pendingInteraction;
      if (pi) {
        if (pi.kind === 'approval') return 'approval';
        if (pi.kind === 'plan-review') return 'plan-review';
        return 'question';
      }
      if (status && status.running) return 'running';
      return 'inactive';
    }

    function isLiveSessionState(s) {
      return s === 'approval' || s === 'question' || s === 'plan-review' || s === 'running';
    }

    function toMs(v) {
      if (typeof v === 'number' && v > 0) return v < 1e11 && v > 1e9 ? v * 1000 : v;
      if (typeof v === 'string') { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; }
      return 0;
    }

    function shortCwd(cwd) {
      if (!cwd) return '';
      const p = String(cwd).split(/[\\/]+/).filter(Boolean);
      return p.length <= 2 ? String(cwd) : p.slice(-2).join('/');
    }

    function resolveReason(pi, localeSvc) {
      try {
        if (localeSvc?.resolveText && pi.displayReason != null) {
          const r = localeSvc.resolveText(pi.displayReason);
          if (typeof r === 'string' && r) return r;
        }
      } catch { /* fallback */ }
      const r = pi.displayReason;
      if (typeof r === 'string') return r;
      if (r && typeof r === 'object') return r.zh || r.en || '';
      return typeof pi.reason === 'string' ? pi.reason : '';
    }

    // Only sessions currently running or waiting on the user — never idle/history sessions.
    function buildLiveItems(statusMap, byId, localeSvc, archivedIds) {
      const out = [];
      const byIdMap = byId || {};
      const archivedSet = archivedIds instanceof Set ? archivedIds : new Set();
      const entries = statusMap instanceof Map ? Array.from(statusMap.entries()) : Object.entries(statusMap || {});

      const subsRunningByParent = new Map();
      for (const [id, st] of entries) {
        if (!st?.running) continue;
        const row = byIdMap[id] || {};
        const parentId = row.parentId || row.parentSessionId;
        const isSub = row.origin === 'subagent' || Boolean(parentId);
        const shownSeparately = Boolean(st.pendingInteraction?.kind === 'approval');
        if (isSub && parentId && !shownSeparately) subsRunningByParent.set(String(parentId), (subsRunningByParent.get(String(parentId)) || 0) + 1);
      }

      for (const [id, st] of entries) {
        const row = byIdMap[id] || {};
        if (row.archived || row.archivedAt || archivedSet.has(String(id))) continue;
        const parentId = row.parentId || row.parentSessionId;
        const isSub = row.origin === 'subagent' || Boolean(parentId);
        const pi = st?.pendingInteraction;
        const hasApproval = pi && pi.kind === 'approval';
        if (isSub && !hasApproval) continue;

        const state = classifySessionState(st);
        if (!isLiveSessionState(state)) continue;
        const cleanTitle = redactSecrets(String(row.title || '').trim()) || shortCwd(row.cwd) || `会话 ${String(id).slice(0, 6)}`;
        const approval = hasApproval ? {
          key: String(pi.key || id),
          toolName: redactSecrets(String(pi.toolName || 'tool')),
          reason: redactSecrets(resolveReason(pi, localeSvc)),
          _raw: pi,
        } : null;
        out.push({
          id: String(id),
          title: cleanTitle,
          cwd: String(row.cwd || ''),
          shortCwd: shortCwd(row.cwd || ''),
          state,
          isSubagent: Boolean(isSub && hasApproval),
          runningSubs: (isSub && hasApproval) ? 0 : (subsRunningByParent.get(String(id)) || 0),
          updatedAt: toMs(row.updatedAt),
          canJump: true,
          approval,
        });
      }
      const rank = { approval: 0, question: 1, 'plan-review': 1, running: 2 };
      return out.sort((a, b) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9) || b.updatedAt - a.updatedAt);
    }

    // Merge pending approvals living inside Bot Crew group cards (via local owner-authenticated HTTP endpoint)
    function mergeBotCrewApprovals(nativeItems, bcApprovals, opts = {}) {
      // Only exclude exact Bot Crew session ids reported by the server; never hide origin==='side' blindly
      const bcSessionIds = new Set(Array.isArray(opts.botSessionIds) ? opts.botSessionIds.map(String) : []);
      const out = (nativeItems || []).filter((i) => !bcSessionIds.has(String(i.id)));
      if (!Array.isArray(bcApprovals) || !bcApprovals.length) return out;
      const existingKeys = new Set(out.filter((i) => i.approval?.key).map((i) => String(i.approval.key)));
      for (const b of bcApprovals) {
        if (!b?.approvalId) continue;
        const key = `botcrew:${b.approvalId}`;
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        const answer = async (outcome) => {
          const r = await fetch(`${BOT_CREW_API}/approval`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ approvalId: b.approvalId, outcome }),
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`);
        };
        const botLabel = b.senderName || 'Bot';
        out.unshift({
          id: key,
          title: b.roomTitle || (opts.zh ? 'Bot 群聊' : 'Bot room'),
          cwd: '',
          shortCwd: '',
          state: 'approval',
          isSubagent: false,
          isBotCrew: true,
          runningSubs: 0,
          updatedAt: b.ts || Date.now(),
          canJump: true,
          approval: {
            key,
            toolName: redactSecrets(b.toolName || 'tool'),
            reason: redactSecrets(`[${botLabel}] ${b.reason || ''}`),
            _raw: { key, answerable: true, answer },
          },
        });
      }
      return out;
    }

    // Track sessions that were running and just finished (without now awaiting approval) for a lightweight "done" notice.
    function diffCompletedRuns(prevRunningMap, nextStatusMap, byIdMap = {}, existingCompleted = [], holdMs = 90 * 1000, now = Date.now(), botSessionIds = []) {
      const bcSet = new Set((botSessionIds || []).map(String));
      const out = (existingCompleted || []).filter((c) => now - c.finishedAt < holdMs && !(nextStatusMap?.get?.(c.id)?.running));
      const seen = new Set(out.map((c) => c.id));
      if (!prevRunningMap || typeof prevRunningMap.forEach !== 'function') return out;
      prevRunningMap.forEach((meta, id) => {
        const st = nextStatusMap?.get?.(id);
        // Still running, or now waiting on an approval/question -> not a completed notification
        if (!st || st.running || st.pendingInteraction) return;
        const row = byIdMap[id] || {};
        if (row.origin === 'subagent' || row.parentId || row.parentSessionId || bcSet.has(String(id))) return;
        if (seen.has(id)) return;
        seen.add(id);
        out.unshift({
          id: String(id),
          title: String(meta.title || row.title || '会话'),
          cwd: String(meta.cwd || row.cwd || ''),
          shortCwd: shortCwd(meta.cwd || row.cwd || ''),
          state: st.completionFailed ? 'failed' : 'completed',
          finishedAt: now,
          canJump: true,
        });
      });
      return out.slice(0, 8);
    }

    function computePollIntervalMs({ open = false, botApprovalsCount = 0, botCrewRunningCount = 0 } = {}) {
      if (open || botApprovalsCount > 0) return 2500;
      if (botCrewRunningCount > 0) return 3000;
      return 12000;
    }

    function isMissionToggleShortcut(e) {
      if (!e || e.isComposing || e.altKey) return false;
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return false;
      return String(e.key || '').toLowerCase() === 'm' || e.code === 'KeyM';
    }

    function selectBatchApprovables(items) {
      const out = [];
      for (const c of items || []) {
        if (c && c.state === 'approval' && c.approval) {
          out.push({ key: String(c.approval.key), sessionTitle: c.title, toolName: c.approval.toolName, raw: c.approval._raw });
        }
      }
      return out;
    }

    function formatApprovalSourceLabel(sessionTitle, toolName) {
      return `${sessionTitle} · ${toolName}`;
    }

    function createDecisionGuard() {
      const inflight = new Set();
      const settled = new WeakSet();
      return {
        canAnswer(interaction) {
          if (!interaction || interaction.answerable === false || typeof interaction.answer !== 'function') return false;
          if (settled.has(interaction)) return false;
          if (interaction.key && inflight.has(String(interaction.key))) return false;
          return true;
        },
        begin(interaction) {
          if (!this.canAnswer(interaction)) return false;
          if (interaction.key) inflight.add(String(interaction.key));
          return true;
        },
        end(interaction, settledNow) {
          if (interaction?.key) inflight.delete(String(interaction.key));
          if (settledNow && interaction) settled.add(interaction);
        },
      };
    }

    // ---------- Store over official session status services + Bot Crew polling ----------

    function createStatusHub(ctx) {
      let version = 0;
      const listeners = new Set();
      const toggleCallbacks = new Set();
      const subs = [];
      const bound = new WeakSet();
      let timer = null;
      let pollBusy = false;
      let prevRunning = new Map();
      let completedItems = [];
      let botCrewApprovals = [];
      let botSessionIds = [];
      let botCrewUnavailableUntil = 0;
      let popoverOpenCount = 0;

      const sources = () => {
        let list = null, statusSrc = null;
        try { list = ctx.get('sessions')?.list || null; } catch { /* ignore */ }
        try { statusSrc = ctx.get('uiSession:sessionStatus') || ctx.get('uiSession')?.sessionStatus || null; } catch { /* ignore */ }
        return [list, statusSrc].filter(Boolean);
      };
      const notify = () => { version += 1; for (const fn of listeners) fn(); };

      const pollBotCrew = async () => {
        if (Date.now() < botCrewUnavailableUntil || pollBusy) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        pollBusy = true;
        try {
          const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const t = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
          const r = await fetch(`${BOT_CREW_API}/pending-approvals`, { credentials: 'same-origin', signal: ctrl?.signal });
          if (t) clearTimeout(t);
          if (r.status === 404) {
            // Bot Crew absent or reloading: pause for 5 minutes, then retry (supports late install / reload)
            botCrewUnavailableUntil = Date.now() + 5 * 60 * 1000;
            botCrewApprovals = [];
            botSessionIds = [];
            return;
          }
          const j = await r.json().catch(() => null);
          const next = (j && Array.isArray(j.items)) ? j.items : [];
          const nextIds = (j && Array.isArray(j.sessionIds)) ? j.sessionIds.map(String) : [];
          if (JSON.stringify(next) !== JSON.stringify(botCrewApprovals) || JSON.stringify(nextIds) !== JSON.stringify(botSessionIds)) {
            botCrewApprovals = next;
            botSessionIds = nextIds;
            notify();
          }
        } catch {
          // Network/timeout error: do not permanently disable, retry next cycle
        } finally {
          pollBusy = false;
        }
      };

      const sync = () => {
        for (const s of sources()) {
          if (s && typeof s.subscribe === 'function' && !bound.has(s)) {
            bound.add(s);
            try { subs.push(s.subscribe(notify)); } catch { /* ignore */ }
          }
        }
      };

      const buildSnapshot = () => {
        let byId = {}, statusMap = new Map(), archivedIds = new Set();
        try { byId = ctx.get('sessions')?.list?.getSnapshot?.()?.byId || {}; } catch { /* ignore */ }
        try { archivedIds = new Set(ctx.get('workspaces')?.list?.getSnapshot?.()?.archivedSessionIds || []); } catch { /* optional */ }
        try {
          const uiSess = ctx.get('uiSession');
          statusMap = (ctx.get('uiSession:sessionStatus') || uiSess?.sessionStatus)?.getSnapshot?.() || new Map();
        } catch { /* ignore */ }
        if (!(statusMap instanceof Map)) statusMap = new Map(Object.entries(statusMap || {}));

        // Completion diff: compare previous running snapshot against current
        if (statusMap.size || prevRunning.size) {
          completedItems = diffCompletedRuns(prevRunning, statusMap, byId, completedItems, 90 * 1000, Date.now(), botSessionIds);
          const nowRunning = new Map();
          for (const [id, st] of statusMap.entries()) {
            if (st?.running) nowRunning.set(id, { title: byId[id]?.title || '', cwd: byId[id]?.cwd || '' });
          }
          prevRunning = nowRunning;
        }

        const native = buildLiveItems(statusMap, byId, ctx.get('locale'), archivedIds);
        const items = mergeBotCrewApprovals(native, botCrewApprovals, { zh: true, botSessionIds });
        // Attach non-duplicated completed rows at the end (only if not already listed in active items)
        const activeIds = new Set(items.map((i) => i.id));
        for (const c of completedItems) {
          if (!activeIds.has(c.id)) items.push(c);
        }
        return { items, statusMap };
      };

      const runPollLoop = () => {
        timer = null;
        if (listeners.size === 0) return;
        let runningBotCount = 0;
        try {
          const sm = (ctx.get('uiSession:sessionStatus') || ctx.get('uiSession')?.sessionStatus)?.getSnapshot?.();
          if (sm && typeof sm.get === 'function') {
            for (const sid of botSessionIds) if (sm.get(sid)?.running) runningBotCount++;
          }
        } catch { /* ignore */ }
        const delay = computePollIntervalMs({
          open: popoverOpenCount > 0,
          botApprovalsCount: botCrewApprovals.length,
          botCrewRunningCount: runningBotCount,
        });
        timer = setTimeout(() => {
          timer = null;
          if (listeners.size === 0) return;
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
            sync();
            Promise.resolve(pollBotCrew()).finally(() => { notify(); runPollLoop(); });
          } else {
            runPollLoop();
          }
        }, delay);
        if (typeof timer.unref === 'function') timer.unref();
      };

      return {
        onToggle(fn) { toggleCallbacks.add(fn); return () => toggleCallbacks.delete(fn); },
        triggerToggle() { for (const fn of toggleCallbacks) { try { fn(); } catch { /* ignore */ } } },
        refresh() { notify(); },
        setPopoverOpen(isOpen) {
          const prev = popoverOpenCount > 0;
          popoverOpenCount = isOpen ? popoverOpenCount + 1 : Math.max(0, popoverOpenCount - 1);
          const next = popoverOpenCount > 0;
          if (prev !== next && listeners.size > 0) {
            if (timer) { clearTimeout(timer); timer = null; }
            if (next) pollBotCrew();
            runPollLoop();
          }
        },
        dismissCompleted(id) { completedItems = completedItems.filter((c) => c.id !== id); notify(); },
        toggleListenerCount() { return toggleCallbacks.size; },
        subscribe(fn) {
          sync();
          pollBotCrew();
          listeners.add(fn);
          if (listeners.size === 1 && !timer) runPollLoop();
          return () => {
            listeners.delete(fn);
            if (listeners.size === 0 && timer) { clearTimeout(timer); timer = null; }
          };
        },
        getSnapshot() { return version; },
        snapshot: buildSnapshot,
        dispose() {
          for (const off of subs.splice(0)) { try { off?.(); } catch { /* ignore */ } }
          if (timer) { clearInterval(timer); timer = null; }
          listeners.clear();
          toggleCallbacks.clear();
        },
      };
    }

    // ---------- UI ----------

    const CSS = `
.mc-pill-root { position: relative; display: inline-flex; align-items: center; }
.mc-pill-btn {
  display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary);
  font-size: 12px; font-weight: 500; line-height: 1; cursor: pointer; font-family: inherit;
  white-space: nowrap; transition: border-color .12s, background .12s;
}
.mc-pill-btn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
.mc-pill-btn[data-warn="true"] { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 50%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); color: var(--dsw-alias-state-warn-primary); }
.mc-pill-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.mc-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; flex: none; }
.mc-dot[data-tone="warn"] { background: var(--dsw-alias-state-warn-primary); }
.mc-dot[data-tone="brand"] { background: var(--dsw-alias-brand-primary); }
.mc-dot[data-tone="done"] { background: #16a34a; }
.mc-dot[data-tone="err"] { background: var(--dsw-alias-state-error-primary, #dc2626); }
.mc-popover {
  position: fixed; z-index: 9999; width: 360px; max-width: calc(100vw - 24px);
  max-height: min(440px, calc(100vh - 100px)); overflow-y: auto;
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1));
  color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px;
  box-shadow: 0 12px 36px rgba(0,0,0,0.18);
  padding: 8px;
  font-family: inherit;
}
.mc-pop-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 6px 8px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.mc-row { border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); border-radius: 9px; padding: 8px 10px; margin-bottom: 6px; }
.mc-row:last-child { margin-bottom: 0; }
.mc-row[data-state="approval"] { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l1)); }
.mc-row-top { display: flex; align-items: center; gap: 7px; min-width: 0; }
.mc-row-title { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mc-tag { flex: none; font-size: 10px; line-height: 1; padding: 2px 5px; border-radius: 4px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.mc-appr-tool { margin-top: 6px; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; font-weight: 600; }
.mc-appr-why { margin-top: 3px; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-secondary); word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.mc-row-actions { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
.mc-mini-btn {
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  border-radius: 6px; padding: 3px 9px; font-size: 11.5px; cursor: pointer; font-family: inherit; white-space: nowrap;
}
.mc-mini-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.mc-mini-btn:disabled { opacity: .45; cursor: not-allowed; }
.mc-mini-btn[data-primary="true"] { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); border-color: transparent; color: var(--dsw-alias-label-primary-foreground, #ffffff); }
.mc-mini-btn[data-primary="true"]:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); }
.mc-mini-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.mc-toast { font-size: 11.5px; color: var(--dsw-alias-state-error-primary); padding: 4px 6px; }
`;

    const DICT = {
      zh: {
        pillApprove: (n) => `${n} 待批`, pillRunning: (n) => `${n} 运行`, pillDone: (n) => `${n} 完成`, pillSep: ' · ',
        ariaOpen: '审批与运行状态', headerTitle: '审批与运行', subHint: '仅显示活跃会话',
        allow: '允许', reject: '拒绝', go: '去会话', openBotCrew: '去群聊',
        waitingQ: '等你回答提问', waitingPlan: '等你审阅计划', running: '运行中', completed: '已完成', failedRun: '出错或已中断',
        settled: '该审批已被处理', failed: '操作失败', botTag: 'Bot 群',
        batchAllow: (n) => `全部允许（${n}）`,
        confirmBatchAllow: (n) => `确认允许这 ${n} 项？`,
        batchDone: (n) => `已允许 ${n} 项`,
      },
      en: {
        pillApprove: (n) => `${n} approval`, pillRunning: (n) => `${n} running`, pillDone: (n) => `${n} done`, pillSep: ' · ',
        ariaOpen: 'Approvals & running sessions', headerTitle: 'Approvals & activity', subHint: 'Active sessions only',
        allow: 'Allow', reject: 'Reject', go: 'Open', openBotCrew: 'Open room',
        waitingQ: 'Waiting for answer', waitingPlan: 'Plan review', running: 'Running', completed: 'Completed', failedRun: 'Failed or aborted',
        settled: 'Already handled', failed: 'Action failed', botTag: 'Bot room',
        batchAllow: (n) => `Allow all (${n})`,
        confirmBatchAllow: (n) => `Confirm allow ${n}?`,
        batchDone: (n) => `Allowed ${n}`,
      },
    };

    function detectZh(ctx) {
      try {
        const loc = ctx.get('locale')?.getLocale?.() || ctx.get('locale')?.getSnapshot?.();
        const id = String(loc?.active || loc?.id || '');
        if (id) return id.toLowerCase().startsWith('zh');
      } catch { /* ignore */ }
      if (typeof document !== 'undefined') {
        const lang = String(document.documentElement.lang || '').toLowerCase();
        if (lang) return lang.startsWith('zh');
      }
      return true;
    }

    function HeaderPill(ctx, hub, isZhRef) {
      return function HeaderPillComp(props) {
        useSyncExternalStore(hub.subscribe, hub.getSnapshot);
        const [open, setOpen] = useState(false);
        const [toast, setToast] = useState('');
        const [busyKeys, setBusyKeys] = useState({});
        const [anchorRect, setAnchorRect] = useState(null);
        const btnRef = useRef(null);
        const popRef = useRef(null);
        const guardRef = useRef(null);
        if (!guardRef.current) guardRef.current = createDecisionGuard();
        const dict = isZhRef.current ? DICT.zh : DICT.en;

        const { items } = hub.snapshot();
        const fmtLabels = { pillApprove: dict.pillApprove, pillRunning: dict.pillRunning, pillSep: dict.pillSep };
        let appr = 0, run = 0, done = 0;
        for (const c of items || []) {
          if (c.state === 'approval' || c.state === 'question' || c.state === 'plan-review') appr += 1;
          else if (c.state === 'running') run += 1;
          else if (c.state === 'completed') done += 1;
          else if (c.state === 'failed') done += 1;
        }
        const parts = [];
        if (appr) parts.push(dict.pillApprove(appr));
        if (run) parts.push(dict.pillRunning(run));
        if (done) parts.push(dict.pillDone(done));
        const summaryText = parts.join(' · ');
        const hasAttention = appr > 0;

        const closePopover = () => { setOpen(false); setAnchorRect(null); };
        const togglePopover = () => {
          if (!open) {
            try { setAnchorRect(btnRef.current?.getBoundingClientRect?.() || null); } catch { setAnchorRect(null); }
          }
          setOpen((o) => !o);
        };

        useEffect(() => hub.onToggle(() => togglePopover()), []);
        useEffect(() => {
          hub.setPopoverOpen(open);
          return () => { if (open) hub.setPopoverOpen(false); };
        }, [open]);

        useEffect(() => {
          if (!open) return undefined;
          const onKey = (e) => {
            if (e.key === 'Escape') {
              // MUST stopPropagation: DSH binds global Esc to REJECT active approvals!
              e.preventDefault();
              e.stopPropagation();
              if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
              closePopover();
              try { btnRef.current?.focus?.(); } catch { /* ignore */ }
            }
          };
          const onPointer = (e) => {
            const t = e.target;
            if (!t) return;
            if (btnRef.current && btnRef.current.contains(t)) return;
            if (popRef.current && popRef.current.contains(t)) return;
            closePopover();
          };
          const onResize = () => closePopover();
          const onScroll = (e) => {
            if (popRef.current && e?.target && typeof popRef.current.contains === 'function' && popRef.current.contains(e.target)) return;
            // Re-anchor to button rather than closing on internal header scrolls
            try { const r = btnRef.current?.getBoundingClientRect?.(); if (r) setAnchorRect(r); } catch { /* ignore */ }
          };
          window.addEventListener('keydown', onKey, true);
          window.addEventListener('resize', onResize);
          window.addEventListener('scroll', onScroll, true);
          document.addEventListener('pointerdown', onPointer, true);
          return () => {
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('resize', onResize);
            window.removeEventListener('scroll', onScroll, true);
            document.removeEventListener('pointerdown', onPointer, true);
          };
        }, [open]);

        useEffect(() => {
          if (open && items.length === 0) closePopover();
        }, [items.length, open]);

        useEffect(() => {
          if (!toast) return undefined;
          const t = setTimeout(() => setToast(''), 3000);
          return () => clearTimeout(t);
        }, [toast]);

        const onJump = (item) => {
          setToast('');
          try {
            if (item.isBotCrew) {
              const layout = ctx.get('layout');
              if (layout && typeof layout.selectPanel === 'function') layout.selectPanel('bot-crew');
              else throw new Error('layout unavailable');
            } else {
              const uw = ctx.get('uiWorkspace');
              if (!uw || typeof uw.openSession !== 'function') throw new Error('uiWorkspace unavailable');
              uw.openSession(item.id);
            }
            if (item.state === 'completed' || item.state === 'failed') hub.dismissCompleted(item.id);
            closePopover();
          } catch (e) {
            setToast(`${dict.failed}: ${e?.message || e}`);
          }
        };

        const onDecide = async (interaction, outcome) => {
          const guard = guardRef.current;
          if (!guard.begin(interaction)) { setToast(dict.settled); return; }
          const key = String(interaction.key || interaction);
          setBusyKeys((m) => ({ ...m, [key]: true }));
          let ok = false;
          try {
            await Promise.resolve(interaction.answer(outcome));
            ok = true;
            hub.refresh();
          } catch (e) {
            const msg = String(e?.message || e || '');
            if (!msg.includes('already settled')) setToast(`${dict.failed}: ${msg}`);
          } finally {
            guard.end(interaction, ok);
            setBusyKeys((m) => { const n = { ...m }; delete n[key]; return n; });
          }
        };

        const batchArmRef = useRef(null);
        if (!batchArmRef.current) batchArmRef.current = { armedUntil: 0, timer: null, targets: [] };
        const batchTargets = selectBatchApprovables(items).filter((t) => guardRef.current.canAnswer(t.raw));
        const [batchArmed, setBatchArmed] = useState(false);
        const [batchBusy, setBatchBusy] = useState(false);
        useEffect(() => () => { if (batchArmRef.current.timer) clearTimeout(batchArmRef.current.timer); }, []);

        const onBatchAllow = async () => {
          if (batchBusy) return;
          const nowMs = Date.now();
          const st = batchArmRef.current;
          if (!(nowMs < st.armedUntil)) {
            st.targets = batchTargets.slice();
            st.armedUntil = nowMs + 3000;
            setBatchArmed(true);
            if (st.timer) clearTimeout(st.timer);
            st.timer = setTimeout(() => { st.armedUntil = 0; st.targets = []; setBatchArmed(false); }, 3000);
            return;
          }
          if (st.timer) { clearTimeout(st.timer); st.timer = null; }
          st.armedUntil = 0;
          const frozen = st.targets.splice(0);
          setBatchArmed(false);
          setBatchBusy(true);
          const guard = guardRef.current;
          let ok = 0;
          try {
            for (const t of frozen) {
              const raw = t.raw;
              if (!guard.begin(raw)) continue;
              const key = String(raw.key || '');
              setBusyKeys((m) => ({ ...m, [key]: true }));
              let done = false;
              try {
                await Promise.resolve(raw.answer('allowed-once'));
                done = true; ok += 1;
              } catch { /* ignore settled */ } finally {
                guard.end(raw, done);
                setBusyKeys((m) => { const n = { ...m }; delete n[key]; return n; });
              }
            }
            hub.refresh();
            setToast(dict.batchDone(ok));
          } finally { setBatchBusy(false); }
        };

        if (items.length === 0) return null;

        let popLeft = 12, popTop = 44;
        if (anchorRect) {
          const width = Math.min(360, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 24);
          const rightEdge = anchorRect.right || (popLeft + width);
          popLeft = Math.max(12, Math.min(rightEdge - width, (typeof window !== 'undefined' ? window.innerWidth : 1200) - width - 12));
          popTop = (anchorRect.bottom || 40) + 6;
        }

        const popoverNode = open && h('div', {
          ref: popRef, className: 'mc-popover', role: 'dialog', 'aria-label': dict.headerTitle,
          style: { left: `${Math.round(popLeft)}px`, top: `${Math.round(popTop)}px` },
        },
          h('div', { className: 'mc-pop-head' },
            h('span', { style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, dict.headerTitle),
            batchTargets.length > 1
              ? h('button', {
                  type: 'button', className: 'mc-mini-btn', 'data-primary': !batchArmed ? 'true' : undefined,
                  disabled: batchBusy, onClick: onBatchAllow, style: { fontSize: 11 },
                }, batchArmed ? dict.confirmBatchAllow(batchArmRef.current.targets.length) : dict.batchAllow(batchTargets.length))
              : h('span', { style: { fontSize: 11 } }, dict.subHint),
          ),
          items.map((c) => {
            const isApproval = c.state === 'approval' && c.approval;
            const canAnswer = isApproval && guardRef.current.canAnswer(c.approval._raw);
            const isBusy = isApproval && busyKeys[c.approval.key];
            const tone = c.state === 'running' ? 'brand' : (c.state === 'completed' ? 'done' : (c.state === 'failed' ? 'err' : 'warn'));
            const statusLine = c.state === 'running' ? dict.running
              : c.state === 'question' ? dict.waitingQ
              : c.state === 'plan-review' ? dict.waitingPlan
              : c.state === 'completed' ? dict.completed
              : c.state === 'failed' ? dict.failedRun : '';

            return h('div', { key: c.id, className: 'mc-row', 'data-state': c.state },
              h('div', { className: 'mc-row-top' },
                h('span', { className: 'mc-dot', 'data-tone': tone }),
                h('span', { className: 'mc-row-title', title: c.title }, c.title),
                c.isBotCrew && h('span', { className: 'mc-tag' }, dict.botTag),
                c.isSubagent && h('span', { className: 'mc-tag' }, isZhRef.current ? '子任务' : 'Sub'),
                !isApproval && h('button', {
                  type: 'button', className: 'mc-mini-btn', title: isZhRef.current ? dict.go : dict.go,
                  onClick: () => onJump(c),
                }, c.isBotCrew ? dict.openBotCrew : dict.go),
              ),

              !isApproval && statusLine && h('div', { className: 'mc-appr-why', style: { WebkitLineClamp: 'unset' } },
                statusLine,
                c.shortCwd ? ` · ${c.shortCwd}` : '',
                c.runningSubs > 0 ? ` · ${isZhRef.current ? `子任务 ${c.runningSubs} 个` : `${c.runningSubs} sub`}` : '',
              ),

              isApproval && h('div', null,
                h('div', { className: 'mc-appr-tool' }, c.approval.toolName, c.isSubagent ? ` (${isZhRef.current ? '子任务' : 'subagent'})` : ''),
                c.approval.reason && h('div', { className: 'mc-appr-why', title: c.approval.reason }, c.approval.reason),
                h('div', { className: 'mc-row-actions' },
                  h('button', {
                    type: 'button', className: 'mc-mini-btn', 'data-primary': 'true',
                    disabled: !canAnswer || isBusy,
                    onClick: (e) => { e.stopPropagation(); onDecide(c.approval._raw, 'allowed-once'); },
                  }, dict.allow),
                  h('button', {
                    type: 'button', className: 'mc-mini-btn',
                    disabled: !canAnswer || isBusy,
                    onClick: (e) => { e.stopPropagation(); onDecide(c.approval._raw, 'rejected'); },
                  }, dict.reject),
                  h('button', {
                    type: 'button', className: 'mc-mini-btn', style: { marginLeft: 'auto' },
                    onClick: () => onJump(c),
                  }, c.isBotCrew ? dict.openBotCrew : dict.go),
                ),
              ),
            );
          }),
          toast && h('div', { className: 'mc-toast', role: 'status' }, toast),
        );

        const Portal = typeof props.useDocumentPortal === 'function' ? props.useDocumentPortal() : null;
        return h('div', { className: 'mc-pill-root' },
          h('style', null, CSS),
          h('button', {
            ref: btnRef, type: 'button',
            className: 'mc-pill-btn', 'data-warn': hasAttention ? 'true' : undefined,
            'aria-label': dict.ariaOpen, title: `${dict.ariaOpen} (Ctrl+Shift+M)`,
            'aria-expanded': open ? 'true' : 'false',
            onClick: togglePopover,
          },
            h('span', { className: 'mc-dot', 'data-tone': hasAttention ? 'warn' : (run > 0 ? 'brand' : 'done') }),
            h('span', null, summaryText),
            h('span', { style: { fontSize: 10, opacity: 0.75 } }, open ? '▴' : '▾'),
          ),
          popoverNode && (Portal ? h(Portal, null, popoverNode) : popoverNode),
        );
      };
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const isZhRef = { current: detectZh(ctx) };
        const hub = createStatusHub(ctx);
        const Pill = HeaderPill(ctx, hub, isZhRef);
        const disposers = [];

        try {
          const loc = ctx.get('locale');
          const off = loc?.subscribe?.(() => { isZhRef.current = detectZh(ctx); hub.refresh(); });
          if (typeof off === 'function') disposers.push(off);
        } catch { /* ignore */ }

        const label = () => (isZhRef.current ? '审批胶囊' : 'Approval pill');

        disposers.push(ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities', id: PILL_ID, order: -1, label,
        }, Pill)));

        const onKey = (e) => {
          if (!isMissionToggleShortcut(e)) return;
          e.preventDefault();
          e.stopPropagation();
          hub.triggerToggle();
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('keydown', onKey, true);
          disposers.push(() => { try { window.removeEventListener('keydown', onKey, true); } catch { /* ignore */ } });
        }

        ctx.effect(() => () => {
          hub.dispose();
          for (const d of disposers) { try { d?.(); } catch { /* ignore */ } }
        }, 'dsh-approval-pill: header pill lifecycle');
      },
      __helpers: {
        redactSecrets, classifySessionState, isLiveSessionState, buildLiveItems, isMissionToggleShortcut, createDecisionGuard,
        selectBatchApprovables, formatApprovalSourceLabel, mergeBotCrewApprovals, diffCompletedRuns, computePollIntervalMs,
      },
    };
  },
});

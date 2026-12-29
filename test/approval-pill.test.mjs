import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clientSource = fs.readFileSync(path.join(root, 'client.js'), 'utf8');

function loadHelpers() {
  let loaded = null;
  const fakeWindow = { __ModuleLoader__: { load(s) { loaded = s; } }, addEventListener() {}, removeEventListener() {} };
  new Function('window', 'document', clientSource)(fakeWindow, { documentElement: { lang: 'zh-CN' } });
  const fakeReact = { createElement: () => ({}), useState: (x) => [x, () => {}], useEffect: () => {}, useRef: (x) => ({ current: x }), useMemo: (fn) => fn(), useCallback: (fn) => fn, useSyncExternalStore: () => 0 };
  return loaded.factory(() => fakeReact).__helpers;
}

test('manifest & cordis.patch.yml follow official store rules (no @local, dsh.bundle patch matches package name)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-approval-pill');
  assert.notEqual(pkg.private, true);
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.equal(pkg.engines?.dsh, '>=0.4.0-0 <0.5.0-0');
  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8');
  assert.ok(patch.includes("name: 'dsh-approval-pill'"));
  assert.ok(clientSource.includes("id: 'dsh-approval-pill'"), 'client module id matches package name');
});

test('Esc inside popover stops propagation so it NEVER triggers global reject-approval shortcut', () => {
  // In onKey Escape handler, both preventDefault and stopPropagation must be called, and stopImmediatePropagation if available
  const idx = clientSource.indexOf("if (e.key === 'Escape')");
  assert.ok(idx > -1);
  const seg = clientSource.slice(idx, idx + 420);
  assert.ok(seg.includes('e.preventDefault()') && seg.includes('e.stopPropagation()'), 'Escape calls preventDefault + stopPropagation');
});

test('mergeBotCrewApprovals merges Bot Crew pending items without duplicating DSH-native ones', () => {
  const { mergeBotCrewApprovals } = loadHelpers();
  const nativeItems = [{ id: 's1', title: '会话甲', state: 'approval', approval: { key: 'k1', toolName: 'pwsh', reason: 'native', _raw: { answer() {} } } }];
  const bcList = [
    { approvalId: 'ap1', roomId: 'grp1', roomTitle: '画图群', botId: 'b-claude', senderName: 'Claude', toolName: 'pwsh', reason: 'headless Chrome 权限' },
  ];
  const merged = mergeBotCrewApprovals(nativeItems, bcList, { botCrew: true, zh: true });
  assert.equal(merged.length, 2);
  const bc = merged.find((x) => x.isBotCrew);
  assert.ok(bc, 'bot crew approval present');
  assert.equal(bc.title, '画图群');
  assert.equal(bc.approval.toolName, 'pwsh');
  assert.ok(bc.approval.reason.includes('Claude'), 'reason notes which bot requested');
  assert.equal(bc.canJump, true, 'jump goes to Bot Crew panel');
  assert.ok(typeof bc.approval._raw.answer === 'function', 'exposes uniform .answer(outcome) interface');
});

test('diffCompletedRuns detects running->done transitions and running->approval failure stops cleanly', () => {
  const { diffCompletedRuns } = loadHelpers();
  const prev = new Map([
    ['s-done', { running: true, title: '网页开发', cwd: '' }],
    ['s-still', { running: true, title: '还在跑', cwd: '' }],
  ]);
  const nextMap = new Map([
    ['s-done', { running: false, lastTurnOutcome: 'completed' }],
    ['s-still', { running: true }],
  ]);
  const settled = diffCompletedRuns(prev, nextMap, { 's-done': { title: '网页开发', cwd: '' }, 's-still': { title: '还在跑', cwd: '' } }, [], 60000, 100000);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].id, 's-done');
  assert.equal(settled[0].state, 'completed');
  // If session started waiting for approval, it is NOT a completion (approval item already shown)
  const nextApproval = new Map([
    ['s-done', { running: false, pendingInteraction: { kind: 'approval' } }],
  ]);
  const settled2 = diffCompletedRuns(prev, nextApproval, { 's-done': { title: '网页开发' } }, [], 60000, 100000);
  assert.equal(settled2.length, 0, 'sessions now awaiting approval are not reported as completed');
});

test('Standalone (no Bot Crew): origin side sessions (official Side chat) are NEVER hidden blindly', () => {
  const { buildLiveItems, diffCompletedRuns } = loadHelpers();
  const byId = {
    side1: { id: 'side1', title: 'Side chat 讨论', origin: 'side', cwd: '/proj', updatedAt: 10 },
  };
  const statusMap = new Map([
    ['side1', { running: true, pendingInteraction: { kind: 'approval', key: 'sk1', toolName: 'edit', reason: '改文件', answerable: true, answer() {} } }],
  ]);
  // No botCrewSessionIds passed (standalone) -> side1 approval MUST be visible
  const items = buildLiveItems(statusMap, byId, { resolveText: (x) => x }, new Set());
  assert.equal(items.length, 1, 'side session approval remains visible when Bot Crew is absent');
  assert.equal(items[0].id, 'side1');
});

test('Dedup by exact Bot sessionIds (not origin): hide only Bot Crew bot sessions from native list', () => {
  const { mergeBotCrewApprovals } = loadHelpers();
  const nativeItems = [
    { id: 'bc-bot-1', title: 'Kimi', state: 'running' },
    { id: 'user-side-1', title: '用户自己的侧聊', state: 'running', origin: 'side' },
  ];
  const out = mergeBotCrewApprovals(nativeItems, [], { botSessionIds: ['bc-bot-1'] });
  assert.equal(out.length, 1, 'only exact Bot Crew session id removed');
  assert.equal(out[0].id, 'user-side-1', 'other side sessions kept untouched');
});

test('Completion diff distinguishes failure (completionFailed) from normal completion', () => {
  const { diffCompletedRuns } = loadHelpers();
  const prev = new Map([
    ['ok1', { running: true, title: '正常任务' }],
    ['err1', { running: true, title: '报错任务' }],
  ]);
  const next = new Map([
    ['ok1', { running: false, completionFailed: false }],
    ['err1', { running: false, completionFailed: true }],
  ]);
  const byId = { ok1: { title: '正常任务' }, err1: { title: '报错任务' } };
  const out = diffCompletedRuns(prev, next, byId, [], 60000, 100000);
  assert.equal(out.find((x) => x.id === 'ok1').state, 'completed');
  assert.equal(out.find((x) => x.id === 'err1').state, 'failed', 'failed session reported as failed, not completed');
});

test('Adaptive polling interval: fast (2.5s) when popover open or pending bot approvals, slow (12s) when idle', () => {
  const { computePollIntervalMs } = loadHelpers();
  assert.equal(computePollIntervalMs({ open: true, botApprovalsCount: 0, botCrewRunningCount: 0 }), 2500);
  assert.equal(computePollIntervalMs({ open: false, botApprovalsCount: 2, botCrewRunningCount: 0 }), 2500);
  assert.equal(computePollIntervalMs({ open: false, botApprovalsCount: 0, botCrewRunningCount: 3 }), 3000, 'poll faster while bot crew bots are running natively');
  assert.equal(computePollIntervalMs({ open: false, botApprovalsCount: 0, botCrewRunningCount: 0 }), 12000);
});

test('no marketing emojis in row rendering (clean typography only)', () => {
  assert.ok(!clientSource.includes('📁') && !clientSource.includes('💬') && !clientSource.includes('📋'), 'removed decorative emoji clutter from popover rows');
});

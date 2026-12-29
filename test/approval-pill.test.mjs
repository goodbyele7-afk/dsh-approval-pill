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

test('no marketing emojis in row rendering (clean typography only)', () => {
  assert.ok(!clientSource.includes('📁') && !clientSource.includes('💬') && !clientSource.includes('📋'), 'removed decorative emoji clutter from popover rows');
});

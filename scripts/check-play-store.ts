// store 层集成验证：用内存版 Web Storage 打 play store 的持久化闭环（中断、重试、并发、退回）。
// 运行：node --experimental-strip-types scripts/check-play-store.ts
import assert from 'node:assert/strict'

class MemoryStorage {
  private map = new Map<string, string>()
  get length() { return this.map.size }
  clear() { this.map.clear() }
  getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null }
  key(index: number) { return [...this.map.keys()][index] ?? null }
  removeItem(key: string) { this.map.delete(key) }
  setItem(key: string, value: string) { this.map.set(key, String(value)) }
}
// 必须在 import 应用模块之前装好全局存储与 window 事件桩。
const memory = new MemoryStorage()
Object.assign(globalThis, {
  localStorage: memory,
  sessionStorage: new MemoryStorage(),
  window: { addEventListener() {} },
})

const { play } = await import('../src/play-store.ts')
const { workspace } = await import('../src/store.ts')
import type { PendingStep } from '../src/core/play-types.ts'

assert.ok(workspace.state().items.length > 0, '种子转移条目应已装载')

// 开局
const opened = play.startSession('晴天', '领信', '交信', '集成局')
assert.equal(opened.code, null)
const sessionId = opened.session!.id
assert.equal(play.activeSession()?.id, sessionId)

const firstEdge = play.activeSession()!.ruleSnapshot.edges.find(e => e.action === '离开邮局')!

// 1. 开启模拟中断：保存失败，但挂起槽里留下这一步
play.setSimulateFailure(true)
const failed = play.queueAndSave(sessionId, firstEdge.id)
assert.equal(failed.code, 'simulated-failure')
let session = play.activeSession()!
assert.equal(session.steps.length, 0, '中断时不能记步')
assert.ok(play.pending(sessionId), '挂起槽必须保留这一步')

// 2. 关闭中断后重试：恰好记一步
play.setSimulateFailure(false)
const retried = play.savePending(sessionId)
assert.equal(retried.code, null)
session = play.activeSession()!
assert.equal(session.steps.length, 1)
assert.equal(play.pending(sessionId), undefined, '成功后挂起槽清空')

// 3. 再点一次“重试”（槽已空）不会凭空记步
const again = play.savePending(sessionId)
assert.equal(again.code, 'edge-unavailable')
assert.equal(play.activeSession()!.steps.length, 1)

// 4. 并发：两个页面基于同一修订号各自提交，先到的落定、后到的被 revision 拒绝
const baseRevision = play.activeSession()!.revision
const baseStepNo = play.activeSession()!.steps.length
const pendingA: PendingStep = {
  sessionId, baseStepNo, baseRevision, clientStepId: crypto.randomUUID(),
  edgeId: session.ruleSnapshot.edges.find(e => e.action === '翻山')!.id, note: '', at: new Date().toISOString(),
}
const pendingB: PendingStep = {
  sessionId, baseStepNo, baseRevision, clientStepId: crypto.randomUUID(),
  edgeId: session.ruleSnapshot.edges.find(e => e.action === '撤回路口')!.id, note: '', at: new Date().toISOString(),
}
// 先保存 A：落定
const win = play.savePending(sessionId, pendingA)
assert.equal(win.code, null)
assert.equal(play.activeSession()!.steps.length, 2)
// 后到的 B 仍拿着旧修订号：被拒，不记步，且不会留下挂起
const lose = play.savePending(sessionId, pendingB)
assert.equal(lose.code, 'conflict-revision')
assert.equal(play.activeSession()!.steps.length, 2, '被拒动作不记步')
assert.equal(play.pending(sessionId), undefined, '被拒后无残留挂起，页面只剩已落定走法')

// 5. 退回改走：步数截断、旧路线留档、旧挂起被清
play.setSimulateFailure(true)
play.queueAndSave(sessionId, session.ruleSnapshot.edges.find(e => e.action === '抵达骑楼')!.id)
assert.ok(play.pending(sessionId))
const rew = play.rewind(sessionId, 1)
assert.equal(rew.code, 'conflict-base', '有挂起时退回应提示旧动作被拦')
session = play.activeSession()!
assert.equal(session.steps.length, 1)
assert.equal(play.pending(sessionId), undefined, '退回清掉旧路线挂起')
assert.ok(session.branches.some(b => b.kind === 'rewind'), '旧路线留档')

// 6. 刷新页面等价：重新从 localStorage 读文档，最后落定位置不变
const { readPlayDoc } = await import('../src/core/play-storage.ts')
const reloaded = readPlayDoc()!
assert.equal(reloaded.sessions[0].steps.length, 1, '恢复到最后落定的位置')
assert.equal(reloaded.sessions[0].steps[0].action, '离开邮局')

// 7. 一路走到交信后状态封存
play.setSimulateFailure(false)
for (const action of ['翻山', '抵达骑楼', '交付信件']) {
  const edge = play.activeSession()!.ruleSnapshot.edges.find(e => e.action === action)!
  const out = play.queueAndSave(sessionId, edge.id)
  assert.equal(out.code, null, action + ' 应落定')
}
session = play.activeSession()!
assert.equal(session.status, 'finished')
assert.equal(session.steps.at(-1)!.to, '交信')
assert.ok(session.branches.some(b => b.kind === 'finish'))

console.log('store 集成断言通过：中断恢复、重试幂等、并发只收先到、退回隔离、刷新恢复均符合预期。')

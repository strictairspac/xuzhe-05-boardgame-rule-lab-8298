// 纯 Node 验证：不依赖 DOM，直接打 play-engine 的核心不变量。
// 运行：node --experimental-strip-types scripts/check-play.ts
import assert from 'node:assert/strict'
import {
  availableEdges,
  createSession,
  currentSourceHash,
  currentStateOf,
  emptyPlayDoc,
  rewind,
  snapshotRules,
  submitStep,
  edgesByIdOf,
  hashEdges,
  toRuleEdges,
} from '../src/core/play-engine.ts'
import { seedRecords } from '../src/domain/records.ts'
import type { Item } from '../src/core/types.ts'
import type { PendingStep, PlayDoc, PlaySession } from '../src/core/play-types.ts'

let doc: PlayDoc = emptyPlayDoc()
const items: Item[] = structuredClone(seedRecords)
const snapshot = snapshotRules(items, '晴天', '领信', '交信')
const session = createSession(doc, snapshot, '测试局')

function pendingFor(s: PlaySession, edgeId: string, override: Partial<PendingStep> = {}): PendingStep {
  return {
    sessionId: s.id,
    baseStepNo: s.steps.length,
    baseRevision: s.revision,
    clientStepId: crypto.randomUUID(),
    edgeId,
    note: '',
    at: new Date().toISOString(),
    ...override,
  }
}
function edgeIdByAction(action: string) {
  const edge = session.ruleSnapshot.edges.find(e => e.action === action)!
  assert.ok(edge, '缺少动作 ' + action)
  return edge.id
}
function apply(s: PlaySession, p: PendingStep) {
  return submitStep(s, p, edgesByIdOf(s))
}

// 1. 一路走到交信：领信→选路→翻山→骑楼→交信
const path = ['离开邮局', '翻山', '抵达骑楼', '交付信件']
for (const action of path) {
  const out = apply(session, pendingFor(session, edgeIdByAction(action)))
  assert.equal(out.code, null, '走法应落定: ' + action)
}
assert.equal(session.status, 'finished')
assert.equal(currentStateOf(session), '交信')
assert.equal(session.steps.length, 4)
assert.equal(session.revision, 4)
// 通关路线封存到 branches
assert.ok(session.branches.some(b => b.kind === 'finish' && b.steps.length === 4))

// 2. 两页同一步并发：只收先保存的一步，后到者 revision 过期
const s2 = createSession(doc, snapshotRules(items, '晴天', '领信', '交信'), '并发局')
const firstEdges = availableEdges(s2.ruleSnapshot.edges, '晴天', '领信')
assert.equal(firstEdges.length, 1)
const first = pendingFor(s2, firstEdges[0].id)
const second = pendingFor(s2, firstEdges[0].id) // 另一个页、不同 clientStepId
assert.equal(apply(s2, first).code, null)
const lost = apply(s2, second)
assert.equal(lost.code, 'conflict-revision')
assert.equal(s2.steps.length, 1, '被拒的一步不能记步')

// 3. 幂等：同一 clientStepId 重试不重复记步
const retryOut = apply(s2, first)
assert.equal(retryOut.code, null)
assert.equal(s2.steps.length, 1)
assert.equal(s2.steps[0].clientStepId, first.clientStepId)

// 4. 开局后规则改了不影响本局：哈希变化但快照边数不变
const before = hashEdges(toRuleEdges(items))
const edited: Item[] = structuredClone(seedRecords).map(item =>
  item.id === 'RG02' ? { ...item, values: { ...item.values, when: '雨天' } } : item,
)
assert.notEqual(currentSourceHash(edited), before)
assert.equal(s2.ruleSnapshot.edges.length, seedRecords.length, '本局快照不被后续编辑改动')
assert.equal(s2.ruleSnapshot.sourceHash, before)

// 5. 退回改走：旧路线留档，旧页面未保存动作不能接到新路
const s3 = createSession(doc, snapshotRules(items, '晴天', '领信', '交信'), '退回局')
for (const action of ['离开邮局', '翻山', '抵达骑楼']) {
  assert.equal(apply(s3, pendingFor(s3, edgeIdByActionOn(s3, action))).code, null)
}
// 另一页在“骑楼”上准备投递但还没保存成功
const stalePending = pendingFor(s3, edgeIdByActionOn(s3, '交付信件'))
// 退回到第 1 步之后（保留“领信→选路”），旧的第 2、3 步留档
const rew = rewind(s3, 1)
assert.equal(rew.code, null)
assert.equal(s3.steps.length, 1)
assert.equal(s3.status, 'active')
assert.equal(s3.branches[0].kind, 'rewind')
assert.equal(s3.branches[0].steps.length, 2)
// 旧挂起动作：revision 与步号都已过期，无论命中哪个冲突码都必须被拒、不能接到新路
const staleOut = apply(s3, stalePending)
assert.ok(staleOut.code === 'conflict-base' || staleOut.code === 'conflict-revision')
assert.equal(s3.steps.length, 1, '旧路线动作不能接到新路上')

// 专门验证步号拦截：revision 恰好相同、但 baseStepNo 对不上当前主线
const baseOnly = pendingFor(s3, edgeIdByActionOn(s3, '翻山'), { baseRevision: s3.revision, baseStepNo: 3 })
assert.equal(baseOnly.baseStepNo, 3)
assert.equal(apply(s3, baseOnly).code, 'conflict-base')
assert.equal(s3.steps.length, 1)

// 6. 退回到 0 后可以走另一条合法路线（晴天仍可重新翻山）
assert.equal(rewind(s3, 0).code, null)
assert.equal(s3.steps.length, 0)
assert.equal(currentStateOf(s3), '领信')
assert.equal(apply(s3, pendingFor(s3, edgeIdByActionOn(s3, '离开邮局'))).code, null)

// 7. 雨天条件过滤：选路状态只有避雨一条
const rainy = createSession(doc, snapshotRules(items, '雨天', '领信', '交信'), '雨天局')
apply(rainy, pendingFor(rainy, edgeIdByActionOn(rainy, '离开邮局')))
const atXuanlu = availableEdges(rainy.ruleSnapshot.edges, '雨天', '选路')
assert.deepEqual(atXuanlu.map(e => e.action), ['走入亭子'])
// 晴天专属翻山在雨天不可用
const blocked = apply(rainy, pendingFor(rainy, edgeIdByActionOn(rainy, '翻山')))
assert.equal(blocked.code, 'edge-unavailable')

// 8. 起点不匹配的边被拒
const bad = apply(rainy, pendingFor(rainy, edgeIdByActionOn(rainy, '交付信件')))
assert.equal(bad.code, 'edge-mismatch')

// 9. 已终局再提交被拒
const done = apply(session, pendingFor(session, edgeIdByActionOn(session, '离开邮局')))
assert.equal(done.code, 'finished')

console.log('全部断言通过：并发、幂等、规则快照、退回隔离、条件过滤均符合预期。')

function edgeIdByActionOn(s: PlaySession, action: string) {
  const edge = s.ruleSnapshot.edges.find(e => e.action === action)!
  assert.ok(edge)
  return edge.id
}

import type { Item } from './types'
import type {
  PendingStep,
  PlayBranch,
  PlayConflictCode,
  PlayDoc,
  PlayOutcome,
  PlaySession,
  PlayStep,
  RuleEdge,
  RuleSnapshot,
} from './play-types'

/** 从转移条目（记录页里维护的 Item）提取规则边。 */
export function toRuleEdges(items: Item[]): RuleEdge[] {
  return items
    .map(item => ({
      id: item.id,
      name: item.name,
      from: String(item.values.from ?? '').trim(),
      to: String(item.values.to ?? '').trim(),
      action: String(item.values.action ?? '').trim(),
      when: String(item.values.when ?? '任何').trim() || '任何',
    }))
    .filter(edge => edge.from && edge.to && edge.action)
}

/** 内容哈希：只看转移语义，不看分组、备注等无关字段。规则一改，哈希就变。 */
export function hashEdges(edges: RuleEdge[]): string {
  const body = edges
    .map(edge => [edge.id, edge.from, edge.to, edge.action, edge.when].join('|'))
    .sort()
    .join('\n')
  let hash = 0x811c9dc5
  for (let index = 0; index < body.length; index += 1) {
    hash ^= body.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function edgeActive(edge: RuleEdge, weather: string): boolean {
  return edge.when === '任何' || weather === '合并审阅' || edge.when === weather
}

/** 当前规则卡下，某状态可走的边。开局后条目再怎么改，也只在新的一局生效。 */
export function availableEdges(edges: RuleEdge[], weather: string, state: string): RuleEdge[] {
  return edges.filter(edge => edgeActive(edge, weather) && edge.from === state)
}

export function snapshotRules(items: Item[], weather: string, start: string, finish: string): RuleSnapshot {
  const edges = toRuleEdges(items)
  return { weather, start: start.trim(), finish: finish.trim(), edges, sourceHash: hashEdges(edges), at: new Date().toISOString() }
}

export function currentSourceHash(items: Item[]): string {
  return hashEdges(toRuleEdges(items))
}

function fail(code: Exclude<PlayConflictCode, 'ok'>, message: string): PlayOutcome {
  return { code, message, session: null }
}

function ok(session: PlaySession): PlayOutcome {
  return { code: null, message: '', session }
}

export function createSession(doc: PlayDoc, snapshot: RuleSnapshot, title: string): PlaySession {
  const now = new Date().toISOString()
  const session: PlaySession = {
    id: crypto.randomUUID(),
    title: title.trim() || `${snapshot.weather}试玩 ${new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(now))}`,
    weather: snapshot.weather,
    start: snapshot.start,
    finish: snapshot.finish,
    status: 'active',
    revision: 0,
    steps: [],
    branches: [],
    ruleSnapshot: snapshot,
    createdAt: now,
    updatedAt: now,
  }
  doc.sessions = [session, ...doc.sessions]
  doc.activeSessionId = session.id
  return session
}

function archiveBranch(session: PlaySession, kind: PlayBranch['kind'], forkAt: number, label: string, steps: PlayStep[]): PlayBranch {
  return { id: crypto.randomUUID(), kind, forkAt, label, steps: steps.map(step => ({ ...step })), at: new Date().toISOString() }
}

/**
 * 提交一步。纯函数，返回结果由调用方负责持久化。
 * 同一 clientStepId 重试走幂等通道；revision / baseStepNo 对不上即判定被另一页抢先或主线已退回。
 */
export function submitStep(session: PlaySession, pending: PendingStep, edgesById: Map<string, RuleEdge>): PlayOutcome {
  if (session.status === 'finished') return fail('finished', '本局已走到交信并封存，改走请退回某一步后再提交。')

  // 幂等：同一提交端步骤已经落定，直接回该局，绝不重复记步。
  const settled = session.steps.find(step => step.clientStepId === pending.clientStepId)
  if (settled) return ok(session)
  if (session.branches.some(branch => branch.steps.some(step => step.clientStepId === pending.clientStepId))) {
    return fail('conflict-base', '这一步属于已退回的旧路线，不能接到当前路线上。')
  }

  // 两页同时提交：只收先保存的一步，后到者的 revision 已经过期。
  if (pending.baseRevision !== session.revision) {
    return fail('conflict-revision', `另一页已先保存第 ${session.steps.length + 1} 步，本步未被采用，页面将显示已落定的走法。`)
  }
  // 退回改走后，旧页面没保存成功的动作挂在旧步号上，不允许接到新路线。
  if (pending.baseStepNo !== session.steps.length) {
    return fail('conflict-base', `当前路线已退回到第 ${session.steps.length} 步，这个挂起动作属于旧路线，已被拒绝。`)
  }

  const edge = edgesById.get(pending.edgeId)
  if (!edge) return fail('edge-unavailable', '该转移条目已不存在，请按本局规则卡重选走法。')
  const currentState = session.steps.length ? session.steps[session.steps.length - 1].to : session.start
  if (!edgeActive(edge, session.weather)) return fail('edge-unavailable', `「${edge.action}」在${session.weather}条件下不启用。`)
  if (edge.from !== currentState) return fail('edge-mismatch', `当前位于「${currentState}」，该走法的起点是「${edge.from}」。`)

  const step: PlayStep = {
    clientStepId: pending.clientStepId,
    stepNo: session.steps.length + 1,
    edgeId: edge.id,
    from: edge.from,
    to: edge.to,
    action: edge.action,
    when: edge.when,
    at: new Date().toISOString(),
  }
  session.steps = [...session.steps, step]
  session.revision += 1
  session.updatedAt = step.at
  if (edge.to === session.finish) {
    session.status = 'finished'
    session.branches = [
      archiveBranch(session, 'finish', 0, `通关路线 · ${step.action}收尾（${session.steps.length} 步到${session.finish}）`, session.steps),
      ...session.branches,
    ]
    session.updatedAt = new Date().toISOString()
  }
  return ok(session)
}

/**
 * 退回某一步改走：把该步及其之后的主线整体留档为旧路线，主线截到退回点。
 * 另一页挂着的、baseStepNo 落在被截掉区间的动作，之后提交会被 submitStep 拒绝。
 */
export function rewind(session: PlaySession, targetStepNo: number): PlayOutcome {
  if (targetStepNo < 0 || targetStepNo >= session.steps.length) {
    return fail('edge-mismatch', '退回位置不在当前路线上。')
  }
  const kept = session.steps.slice(0, targetStepNo)
  const dropped = session.steps.slice(targetStepNo)
  const forkState = targetStepNo === 0 ? session.start : kept[kept.length - 1].to
  session.branches = [
    archiveBranch(session, 'rewind', targetStepNo, `旧路线 · 退回至「${forkState}」改走（原第 ${dropped.map(step => step.stepNo).join('、')} 步留档）`, dropped),
    ...session.branches,
  ]
  session.steps = kept
  session.status = 'active'
  session.revision += 1
  session.updatedAt = new Date().toISOString()
  return ok(session)
}

/** 终局封存后若想整条重开：退回起点，通关路线仍留在对照档里。 */
export function rewindToStart(session: PlaySession): PlayOutcome {
  if (session.steps.length === 0) return fail('edge-mismatch', '当前还没有落定的走法。')
  return rewind(session, 0)
}

export function currentStateOf(session: PlaySession): string {
  return session.steps.length ? session.steps[session.steps.length - 1].to : session.start
}

export function edgesByIdOf(session: PlaySession): Map<string, RuleEdge> {
  return new Map(session.ruleSnapshot.edges.map(edge => [edge.id, edge]))
}

export function emptyPlayDoc(): PlayDoc {
  return { sessions: [], activeSessionId: null, simulateFailure: false }
}

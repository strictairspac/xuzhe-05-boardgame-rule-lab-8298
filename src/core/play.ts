import { workspace } from './state'
import {
  createSession,
  currentSourceHash,
  edgesByIdOf,
  emptyPlayDoc,
  rewind as engineRewind,
  rewindToStart as engineRewindToStart,
  snapshotRules,
  submitStep,
} from './play-engine'
import {
  clearPending,
  pendingKeyPrefix,
  playStorageKey,
  readPending,
  readPlayDoc,
  writePending,
  writePlayDoc,
} from './play-storage'
import type { PendingStep, PlayDoc, PlayOutcome, PlaySession, RuleSnapshot } from './play-types'

const observers = new Set<() => void>()
let doc: PlayDoc = readPlayDoc() ?? emptyPlayDoc()

function notify() {
  for (const refresh of observers) refresh()
}

// 两个标签页同时开着：另一个页保存成功或改动挂起槽后，本页靠 storage 事件同步并显示已落定的走法。
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === playStorageKey()) {
      const next = readPlayDoc()
      if (next) doc = next
      notify()
    } else if (event.key?.startsWith(pendingKeyPrefix)) {
      notify()
    }
  })
}

function persist(next: PlayDoc): PlayOutcome | null {
  try {
    writePlayDoc(next)
    return null
  } catch {
    return { code: 'storage-failure', message: '保存中断：进度没有写入浏览器，挂起步已保留，恢复后可重试且不会重复记步。', session: null }
  }
}

function update(mutator: (draft: PlayDoc) => PlaySession | undefined): PlayOutcome {
  const next: PlayDoc = { ...doc, sessions: doc.sessions.map(session => ({ ...session, steps: [...session.steps], branches: [...session.branches] })) }
  const session = mutator(next)
  const error = persist(next)
  if (error || !session) return error ?? { code: 'unknown-session', message: '这局试玩不存在，可能已在另一页被删除。', session: null }
  doc = next
  notify()
  return { code: null, message: '', session }
}

export const play = {
  state: () => doc,
  subscribe(refresh: () => void) {
    observers.add(refresh)
    return () => { observers.delete(refresh) }
  },
  activeSession(): PlaySession | undefined {
    return doc.sessions.find(session => session.id === doc.activeSessionId) ?? doc.sessions[0]
  },
  selectSession(id: string) {
    if (!doc.sessions.some(session => session.id === id)) return
    doc = { ...doc, activeSessionId: id }
    persist(doc)
    notify()
  },
  setSimulateFailure(on: boolean) {
    doc = { ...doc, simulateFailure: on }
    persist(doc)
    notify()
  },
  rulesChanged(session: PlaySession): boolean {
    return currentSourceHash(workspace.state().items) !== session.ruleSnapshot.sourceHash
  },
  startSession(weather: string, start: string, finish: string, title: string): PlayOutcome {
    if (workspace.state().role === 'reader') return { code: 'edge-unavailable', message: '访客仅可查看已有判例，不能开局。', session: null }
    const snapshot: RuleSnapshot = snapshotRules(workspace.state().items, weather, start, finish)
    if (!snapshot.edges.length) return { code: 'edge-unavailable', message: '当前没有可用的转移条目，先到转移条目页录入规则。', session: null }
    if (!snapshot.start || !snapshot.finish) return { code: 'edge-mismatch', message: '请填写开局状态与终局。', session: null }
    const next: PlayDoc = { ...doc, sessions: [], activeSessionId: null }
    const session = createSession(next, snapshot, title)
    const error = persist(next)
    if (error) return error
    doc = next
    notify()
    return { code: null, message: '', session }
  },
  removeSession(id: string): PlayOutcome {
    clearPending(id)
    const next: PlayDoc = {
      ...doc,
      sessions: doc.sessions.filter(session => session.id !== id),
      activeSessionId: doc.activeSessionId === id ? null : doc.activeSessionId,
    }
    const error = persist(next)
    if (error) return error
    doc = next
    notify()
    return { code: null, message: '', session: null }
  },
  /** 把一步先写入挂起槽（localStorage），再尝试保存，保证任何中断都不丢动作。 */
  queueAndSave(sessionId: string, edgeId: string, note = ''): PlayOutcome {
    const session = doc.sessions.find(item => item.id === sessionId)
    if (!session) return { code: 'unknown-session', message: '这局试玩不存在，可能已在另一页被删除。', session: null }
    const pending: PendingStep = {
      sessionId,
      baseStepNo: session.steps.length,
      baseRevision: session.revision,
      clientStepId: crypto.randomUUID(),
      edgeId,
      note: note.trim(),
      at: new Date().toISOString(),
    }
    writePending(pending)
    notify()
    return this.savePending(sessionId, pending)
  },
  /** 保存（或中断后重试）挂起步。幂等键保证同一 clientStepId 只记一次。 */
  savePending(sessionId: string, provided?: PendingStep): PlayOutcome {
    const pending = provided ?? readPending(sessionId)
    if (!pending) return { code: 'edge-unavailable', message: '没有待保存的走法。', session: null }
    if (doc.simulateFailure) {
      return { code: 'simulated-failure', message: '已模拟保存中断：这一步留在挂起区，恢复后重试即可，不会重复记步。', session: null }
    }
    const index = doc.sessions.findIndex(item => item.id === sessionId)
    if (index < 0) {
      clearPending(sessionId)
      notify()
      return { code: 'unknown-session', message: '这局试玩不存在，挂起步已清理。', session: null }
    }
    const target = doc.sessions[index]
    const outcome = submitStep(target, pending, edgesByIdOf(target))
    if (outcome.code) {
      // 并发抢先、退回改走、规则失效：动作已被判定不可采用，移出挂起槽，页面显示已落定的路线。
      // simulated-failure 已在前面拦截；这里出现的任何拒绝都不是“可重试的中断”。
      clearPending(sessionId)
      notify()
      return outcome
    }
    const next: PlayDoc = { ...doc, sessions: [...doc.sessions] }
    next.sessions[index] = outcome.session as PlaySession
    const error = persist(next)
    if (error) {
      // 真正的写盘失败：不动挂起槽，下次进入页面仍能重试，幂等键保证不会重复记步。
      notify()
      return error
    }
    doc = next
    clearPending(sessionId)
    notify()
    return outcome
  },
  discardPending(sessionId: string) {
    clearPending(sessionId)
    notify()
  },
  pending(sessionId: string): PendingStep | undefined {
    return readPending(sessionId)
  },
  rewind(sessionId: string, targetStepNo: number): PlayOutcome {
    const pending = readPending(sessionId)
    const outcome = update(draft => {
      const target = draft.sessions.find(item => item.id === sessionId)
      if (!target) return undefined
      const result = engineRewind(target, targetStepNo)
      return result.code ? undefined : result.session ?? undefined
    })
    if (!outcome.code && pending) {
      // 退回后旧步号上的挂起动作不可能再落到新路线，直接清掉并提示。
      clearPending(sessionId)
      notify()
      return { code: 'conflict-base', message: '已退回改走，另一页尚未保存的旧路线动作已被拦下，不能接到新路上。', session: outcome.session }
    }
    return outcome
  },
  rewindToStart(sessionId: string): PlayOutcome {
    return update(draft => {
      const target = draft.sessions.find(item => item.id === sessionId)
      if (!target) return undefined
      const result = engineRewindToStart(target)
      return result.code ? undefined : result.session ?? undefined
    })
  },
}

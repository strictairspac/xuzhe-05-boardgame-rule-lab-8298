import { meta } from './workspace'
import type { PendingStep, PlayDoc, PlaySession } from './play-types'

const docKey = meta.slug + ':play:v1'
export const pendingKeyPrefix = meta.slug + ':play:pending:'
const pendingPrefix = pendingKeyPrefix

function isSession(value: unknown): value is PlaySession {
  const session = value as PlaySession
  return Boolean(
    session && typeof session.id === 'string' && typeof session.title === 'string'
      && Array.isArray(session.steps) && Array.isArray(session.branches)
      && typeof session.revision === 'number' && session.ruleSnapshot
      && (session.status === 'active' || session.status === 'finished'),
  )
}

export function readPlayDoc(): PlayDoc | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(docKey) ?? 'null')
    if (!data || !Array.isArray(data.sessions)) return undefined
    if (!data.sessions.every(isSession)) return undefined
    return {
      sessions: data.sessions,
      activeSessionId: typeof data.activeSessionId === 'string' ? data.activeSessionId : null,
      simulateFailure: Boolean(data.simulateFailure),
    }
  } catch {
    return undefined
  }
}

export function writePlayDoc(doc: PlayDoc): void {
  try {
    localStorage.setItem(docKey, JSON.stringify(doc))
  } catch (error) {
    throw new Error('浏览器无法保存试玩进度，请释放存储空间后重试。', { cause: error })
  }
}

/**
 * 挂起步按局存放在 localStorage（与试玩文档同库）：
 * - 同一浏览器两个标签页共享同一个挂起槽，任一页都能在保存中断后重试；
 * - 槽位随 storage 事件跨页同步，重试成功后清除，不会残留为重复记步；
 * - 按局隔离，同时进行多局也互不覆盖。
 */
export function readPending(sessionId: string): PendingStep | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(pendingPrefix + sessionId) ?? 'null')
    if (!data || data.sessionId !== sessionId || typeof data.clientStepId !== 'string' || typeof data.edgeId !== 'string') return undefined
    return data as PendingStep
  } catch {
    return undefined
  }
}

export function writePending(pending: PendingStep): void {
  localStorage.setItem(pendingPrefix + pending.sessionId, JSON.stringify(pending))
}

export function clearPending(sessionId: string): void {
  localStorage.removeItem(pendingPrefix + sessionId)
}

export function playStorageKey(): string {
  return docKey
}

export function pendingStorageKey(sessionId: string): string {
  return pendingPrefix + sessionId
}

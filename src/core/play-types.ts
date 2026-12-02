// 试玩判例模块的领域类型。一局试玩（PlaySession）从领信开局、一路记步到交信。

export type RuleEdge = {
  id: string
  name: string
  from: string
  to: string
  action: string
  when: string
}

/** 开局瞬间冻结的规则卡。开局之后编辑转移条目只会更新这张快照的来源哈希，不改变快照本身。 */
export type RuleSnapshot = {
  weather: string
  start: string
  finish: string
  edges: RuleEdge[]
  /** 开局时转移条目的内容哈希；用于和当前条目对比，提示“规则已改、本局仍按旧规”。 */
  sourceHash: string
  at: string
}

export type PlayStep = {
  /** 提交端生成的幂等键：同一步无论重试多少次，只记一次。 */
  clientStepId: string
  stepNo: number
  edgeId: string
  from: string
  to: string
  action: string
  when: string
  at: string
}

export type PlayBranchKind = 'rewind' | 'finish'

/** 退回改走时，被替换下来的旧路线整体留档，供对照。 */
export type PlayBranch = {
  id: string
  kind: PlayBranchKind
  /** 从第几步开始分叉（退回点的步号；0 表示从起点改走）。 */
  forkAt: number
  label: string
  steps: PlayStep[]
  at: string
}

export type PlayStatus = 'active' | 'finished'

export type PlaySession = {
  id: string
  title: string
  weather: string
  start: string
  finish: string
  status: PlayStatus
  /** 乐观锁版本：每落定一步 +1。提交时必须带上自己读到的版本，对不上就是被另一页抢先了。 */
  revision: number
  /** 当前主线（已落定）的走法。 */
  steps: PlayStep[]
  /** 历史路线，含被退回的旧路线和到交信后封存的通关路线。 */
  branches: PlayBranch[]
  ruleSnapshot: RuleSnapshot
  createdAt: string
  updatedAt: string
}

/** 浏览器端尚未保存成功的一步。写入 sessionStorage，保存中断、刷新页面后仍可重试。 */
export type PendingStep = {
  sessionId: string
  /** 提交所依据的主线步号：主线被退回改走后，对不上的挂起动作会被拒绝，不能接到新路上。 */
  baseStepNo: number
  /** 提交所依据的乐观锁版本。 */
  baseRevision: number
  clientStepId: string
  edgeId: string
  note: string
  at: string
}

export type PlayDoc = {
  sessions: PlaySession[]
  activeSessionId: string | null
  /** 演示用开关：打开后保存一律失败，用来演练“保存中断后恢复”。 */
  simulateFailure: boolean
}

export type PlayConflictCode =
  | 'ok'
  | 'idempotent'
  | 'conflict-revision'
  | 'conflict-base'
  | 'unknown-session'
  | 'finished'
  | 'edge-unavailable'
  | 'edge-mismatch'
  | 'storage-failure'
  | 'simulated-failure'

export type PlayOutcome = {
  code: Exclude<PlayConflictCode, 'ok'> | null
  message: string
  session: PlaySession | null
}

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { availableEdges, currentStateOf } from '../core/play-engine'
import { play, usePlay } from '../play-store'
import { useWorkspace } from '../store'
import { meta, rowTime } from '../core/workspace'
import { scenarios } from '../domain/controls'
import SectionHead from '../components/SectionHead.vue'
import type { PendingStep, PlaySession } from '../core/play-types'

const app = usePlay()
const workspace = useWorkspace()

// play 是模块单例、挂起槽不进响应式 state；用版本号在它 notify 时（含另一页 storage 事件）重算派生数据。
const tick = ref(0)
let unsubscribe: (() => void) | undefined
onMounted(() => { unsubscribe = play.subscribe(() => { tick.value += 1 }) })
onBeforeUnmount(() => unsubscribe?.())

const starter = scenarios[0].values
const draft = ref({ title: '', weather: String(starter.weather), start: String(starter.start), finish: String(starter.finish) })
const feedback = ref('')
const feedbackTone = ref<'warn' | 'good'>('warn')

const sessions = computed(() => { void tick.value; return app.state.sessions })
const session = computed<PlaySession | undefined>(() => { void tick.value; return play.activeSession() })
const pending = computed<PendingStep | undefined>(() => { void tick.value; return session.value ? play.pending(session.value.id) : undefined })
const stateNow = computed(() => (session.value ? currentStateOf(session.value) : ''))
const moves = computed(() => {
  if (!session.value) return []
  return availableEdges(session.value.ruleSnapshot.edges, session.value.weather, stateNow.value)
})
const drifted = computed(() => (session.value ? play.rulesChanged(session.value) : false))
const canOperate = computed(() => workspace.state.role !== 'reader')
const simulateFailure = computed(() => app.state.simulateFailure)

function announce(message: string, tone: 'warn' | 'good' = 'warn') {
  feedback.value = message
  feedbackTone.value = tone
}

function begin() {
  const outcome = play.startSession(draft.value.weather, draft.value.start, draft.value.finish, draft.value.title)
  if (outcome.code) announce(outcome.message)
  else {
    draft.value.title = ''
    announce('已按开局瞬间的规则卡冻结本局，之后修改转移条目不影响这局。', 'good')
  }
}

function chooseMove(edgeId: string) {
  if (!session.value) return
  const outcome = play.queueAndSave(session.value.id, edgeId)
  if (outcome.code) announce(outcome.message)
  else announce('走法已落定并记步。', 'good')
}

function retry() {
  if (!session.value) return
  const outcome = play.savePending(session.value.id)
  if (outcome.code) announce(outcome.message)
  else announce('重试成功，挂起步只记了一次。', 'good')
}

function dropPending() {
  if (!session.value) return
  play.discardPending(session.value.id)
  announce('已放弃这条未保存的走法。', 'good')
}

function rewindTo(stepNo: number) {
  if (!session.value) return
  const outcome = play.rewind(session.value.id, stepNo)
  announce(outcome.code ? outcome.message : '已退回，旧路线保留在下方对照档，可在当前状态重新选走法。', outcome.code ? 'warn' : 'good')
}

function rewindStart() {
  if (!session.value) return
  const outcome = play.rewindToStart(session.value.id)
  announce(outcome.code ? outcome.message : '已退回起点，通关路线仍留在对照档。', outcome.code ? 'warn' : 'good')
}

function removeSession(id: string) {
  const outcome = play.removeSession(id)
  if (outcome.code) announce(outcome.message)
  else announce('该试玩局已删除。', 'good')
}

function pick(id: string) {
  play.selectSession(id)
  feedback.value = ''
}

function toggleFailure() {
  play.setSimulateFailure(!simulateFailure.value)
  announce(simulateFailure.value ? '已关闭模拟中断，恢复正常保存。' : '已开启模拟中断：接下来保存会失败，用来演练挂起与重试。', 'good')
}

function stepEdge(edgeId: string) {
  return session.value?.ruleSnapshot.edges.find(edge => edge.id === edgeId)
}
</script>

<template>
  <main>
    <SectionHead title="试玩判例" hint="从领信开局边走边记，按开局时冻结的规则卡判步，一路走到交信；多页并发只收先保存的一步。">
      <label class="switch-role"><input type="checkbox" :checked="simulateFailure" @change="toggleFailure" /> 模拟保存中断</label>
    </SectionHead>

    <p v-if="feedback" class="feedback" :class="['feedback-' + feedbackTone]" role="alert">{{ feedback }}</p>

    <div class="work-grid trial-grid">
      <!-- 左栏：开局与局次 -->
      <div class="result-stack">
        <form class="panel" novalidate @submit.prevent="begin">
          <h2>新开一局</h2>
          <div class="form-grid">
            <label class="field"><span>判例标题（可选）</span>
              <input v-model="draft.title" type="text" placeholder="留空则自动命名" :disabled="!canOperate" /></label>
            <label class="field"><span>试玩条件</span>
              <select v-model="draft.weather" :disabled="!canOperate">
                <option v-for="option in ['晴天', '雨天', '合并审阅']" :key="option" :value="option">{{ option }}</option>
              </select></label>
            <div class="form-grid compact">
              <label class="field"><span>开局状态</span><input v-model="draft.start" type="text" :disabled="!canOperate" /></label>
              <label class="field"><span>终局</span><input v-model="draft.finish" type="text" :disabled="!canOperate" /></label>
            </div>
          </div>
          <div class="actions action-row">
            <AppButton primary type="submit" :disabled="!canOperate">冻结规则并开局</AppButton>
          </div>
          <p v-if="!canOperate" class="muted" style="margin-top:10px">访客仅可查看已有判例。</p>
        </form>

        <section class="panel">
          <h2>试玩局次</h2>
          <div v-if="!sessions.length" class="empty">还没有试玩局，先在上方开局。</div>
          <div v-else class="run-list">
            <button v-for="row in sessions" :key="row.id" type="button" class="run-choice"
              :aria-pressed="session?.id === row.id" @click="pick(row.id)">
              <strong>{{ row.title }} <StatusPill :tone="row.status === 'finished' ? 'good' : 'neutral'">{{ row.status === 'finished' ? '已到交信' : '进行中' }}</StatusPill></strong>
              <small>{{ row.weather }} · {{ row.start }} → {{ row.finish }} · 修订 {{ row.revision }} · {{ rowTime(row.updatedAt) }}</small>
              <small>{{ row.steps.length }} 步落定 · {{ row.branches.length }} 条对照路线</small>
            </button>
          </div>
        </section>
      </div>

      <!-- 右栏：当前局 -->
      <div class="result-stack">
        <section v-if="!session" class="panel empty">选择或新开一局后，在这里边走边记。</section>

        <template v-else>
          <section class="panel">
            <div class="actions">
              <h2 style="margin-bottom:0">{{ session.title }}</h2>
              <StatusPill :tone="session.status === 'finished' ? 'good' : 'neutral'">{{ session.status === 'finished' ? '已到交信' : '进行中' }}</StatusPill>
              <AppButton class="small-button" :disabled="!canOperate" @click="removeSession(session.id)">删除本局</AppButton>
            </div>
            <p class="snapshot-line">
              规则卡冻结于 {{ rowTime(session.ruleSnapshot.at) }}，快照内 {{ session.ruleSnapshot.edges.length }} 条转移 ·
              内容哈希 <code>{{ session.ruleSnapshot.sourceHash }}</code> · 修订号 {{ session.revision }}
            </p>
            <div v-if="drifted" class="drift-banner" role="status">
              转移条目在开局后被改过（当前哈希 {{ session.ruleSnapshot.sourceHash }} 已过期）。本局仍按冻结的旧规则判步，新规要新开一局才生效。
            </div>
            <p class="muted">当前位置：<strong class="state-now">{{ stateNow }}</strong>
              <span v-if="session.status === 'finished'"> · 已抵达终局「{{ session.finish }}」</span>
            </p>

            <!-- 挂起步：保存中断后恢复 -->
            <div v-if="pending" class="pending-box" role="alert">
              <h3>有一步尚未保存</h3>
              <p class="muted">
                依据修订 {{ pending.baseRevision }} / 第 {{ pending.baseStepNo }} 步提交，动作「{{ stepEdge(pending.edgeId)?.action ?? '已删除的转移' }}」
                （{{ stepEdge(pending.edgeId)?.from ?? '—' }} → {{ stepEdge(pending.edgeId)?.to ?? '—' }}），挂起于 {{ rowTime(pending.at) }}。
              </p>
              <div class="actions">
                <AppButton primary :disabled="!canOperate" @click="retry">重试保存</AppButton>
                <AppButton :disabled="!canOperate" @click="dropPending">放弃该步</AppButton>
              </div>
            </div>

            <!-- 可选走法：只来自冻结快照 -->
            <h3>本状态可走（按开局规则卡）</h3>
            <div v-if="!moves.length" class="empty">快照规则里「{{ stateNow }}」没有可启用的转移。{{ session.status === 'active' ? '可退回前面的步改走。' : '' }}</div>
            <div v-else class="move-grid">
              <button v-for="edge in moves" :key="edge.id" type="button" class="move-card" :disabled="!canOperate || session.status === 'finished' || Boolean(pending)"
                @click="chooseMove(edge.id)">
                <strong>{{ edge.action }}</strong>
                <small>{{ edge.from }} → {{ edge.to }}</small>
                <small class="muted">条件：{{ edge.when }} · {{ edge.id }}</small>
              </button>
            </div>
            <p v-if="pending" class="muted" style="margin-top:8px">挂起步处理完之前不能继续选新走法，避免同一步记两次。</p>
          </section>

          <!-- 主线时间线 -->
          <section class="panel">
            <h2>落定路线（{{ session.steps.length }} 步）</h2>
            <ol v-if="session.steps.length" class="step-timeline">
              <li v-for="step in session.steps" :key="step.clientStepId" class="step-row">
                <span class="step-no">第 {{ step.stepNo }} 步</span>
                <span class="step-body"><strong>{{ step.action }}</strong>
                  <small>{{ step.from }} → {{ step.to }} · 条件 {{ step.when }} · {{ step.edgeId }} · {{ rowTime(step.at) }}</small></span>
                <AppButton v-if="canOperate" class="small-button"
                  @click="rewindTo(step.stepNo - 1)">退回到此之前改走</AppButton>
              </li>
            </ol>
            <div v-else class="empty">还没有落定的走法，从「领信」选第一步开始。</div>
            <div v-if="canOperate && session.steps.length" class="actions action-row">
              <AppButton @click="rewindStart">退回起点重开</AppButton>
            </div>
          </section>

          <!-- 旧路线对照 -->
          <section class="panel">
            <h2>路线对照档（{{ session.branches.length }}）</h2>
            <p class="muted">退回改走时被替换下来的旧路线整段留档；通关后主线也会封存一份。</p>
            <div v-if="!session.branches.length" class="empty">暂无旧路线。退回某一步改走后，原路线会出现在这里。</div>
            <div v-else class="branch-list">
              <article v-for="branch in session.branches" :key="branch.id" class="branch-card" :data-kind="branch.kind">
                <div class="actions">
                  <h3 style="margin-bottom:0">{{ branch.label }}</h3>
                  <StatusPill :tone="branch.kind === 'finish' ? 'good' : 'warn'">{{ branch.kind === 'finish' ? '通关封存' : '退回留档' }}</StatusPill>
                </div>
                <p class="muted">分叉于第 {{ branch.forkAt }} 步之后 · 留档 {{ rowTime(branch.at) }}</p>
                <ol class="branch-steps">
                  <li v-for="step in branch.steps" :key="step.clientStepId">
                    <span class="step-no">原第 {{ step.stepNo }} 步</span>
                    <span class="step-body"><strong>{{ step.action }}</strong><small>{{ step.from }} → {{ step.to }} · {{ step.edgeId }}</small></span>
                  </li>
                </ol>
              </article>
            </div>
          </section>
        </template>
      </div>
    </div>
  </main>
</template>

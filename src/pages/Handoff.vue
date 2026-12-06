<script setup lang="ts">
import { computed, ref } from 'vue'
import { exportHandoff } from '../core/exports'
import { meta, rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import {
  annotateReceipts,
  carryChoices,
  credentialById,
  deriveForms,
  inFlightSet,
  planOrder,
  previewPlan,
  relayCredentials,
} from '../domain/relay'
import type { RelayCredential } from '../core/types'
import ResultPanel from '../components/ResultPanel.vue'
import SectionHead from '../components/SectionHead.vue'

const app = useWorkspace()
const selected = ref('')
const note = ref('')
const error = ref('')
const relayError = ref('')
const run = computed(() => app.state.runs.find(row => row.id === selected.value) ?? app.state.runs[0])
const signed = computed(() => app.state.handoffs.find(item => item.runId === run.value?.id))

const relay = computed(() => app.state.relay)
const confirmedIds = computed(() => {
  const ids = new Set<string>()
  for (const receipt of relay.value.receipts) if (receipt.delivered) ids.add(receipt.credentialId)
  return ids
})
const inFlight = computed(() => inFlightSet(relay.value))
const forms = computed(() => deriveForms(relay.value))
const receipts = computed(() => annotateReceipts(relay.value))
const plans = computed(() => planOrder
  .map(id => previewPlan(relay.value, id))
  .filter((item): item is NonNullable<typeof item> => Boolean(item)))
const choices = computed(() => carryChoices(relay.value))
const isReviewer = computed(() => app.state.role === 'reviewer')

function choose(id: string) {
  selected.value = id
  note.value = ''
  error.value = ''
}
function carry(id: string) {
  relayError.value = workspace.carry(id)
}
function receipt(id: string) {
  relayError.value = workspace.receiveReceipt(id)
}
function stale() {
  relayError.value = workspace.staleReceipt()
}
function reset() {
  relayError.value = workspace.resetRelay()
}
function statusOf(credential: RelayCredential) {
  if (confirmedIds.value.has(credential.id)) return { text: '对面已确认收到', tone: 'good' as const }
  if (inFlight.value.has(credential.id)) return { text: '在途·尚无回执', tone: 'warn' as const }
  return { text: '未送达', tone: 'neutral' as const }
}
function credentialLabel(id: string) {
  return credentialById.get(id)?.label ?? id
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[3]" hint="检查输入快照和演算结论，签发并导出交接凭证。" />
    <div v-if="run" class="work-grid">
      <div class="result-stack">
        <section class="panel"><h2>演算历史</h2><div class="run-list">
          <button v-for="row in app.state.runs" :key="row.id" class="run-choice" :aria-pressed="run.id === row.id" @click="choose(row.id)">
            <strong>{{ row.scenario }}</strong><small>{{ rowTime(row.at) }} · {{ row.inputs.length }} 条输入</small>
          </button>
        </div></section>
        <section class="panel">
          <div class="actions"><h2>交接凭证</h2><StatusPill :tone="signed ? 'good' : 'neutral'">{{ signed ? '已签发' : '待签发' }}</StatusPill></div>
          <p v-if="signed" class="signed-note">{{ signed.note }}<br /><small>{{ rowTime(signed.at) }}</small></p>
          <label v-else class="field"><span>交接说明</span><textarea v-model="note" rows="3" :disabled="!isReviewer" /></label>
          <div class="actions action-row">
            <AppButton v-if="!signed" primary :disabled="!isReviewer" @click="error = workspace.sign(run.id, note)">{{ meta.handoff }}</AppButton>
            <AppButton :disabled="!signed || app.state.role === 'reader'" @click="exportHandoff(run, signed)">导出凭证</AppButton>
          </div>
          <p v-if="error" class="feedback" role="alert">{{ error }}</p>
          <p v-if="!signed && !isReviewer">请切换到复核员签发。</p>
        </section>
      </div>
      <ResultPanel :result="run.result" />
    </div>
    <section v-else class="empty">暂无结果。<RouterLink class="app-link" to="/workbench">前往{{ meta.modules[2] }}</RouterLink></section>

    <section class="relay panel">
      <div class="relay-head">
        <div>
          <h2>下一趟捎什么 · 离线合并预演</h2>
          <p>两间教室离线合并交接配准单，全靠对面发回的回执同步收件情况。一趟只能捎一份凭证，以下结论只按「对面已确认收到」的凭证推导；已捎出但没有回执的一律算在途，不算送到。</p>
        </div>
        <div class="actions">
          <AppButton secondary :disabled="!isReviewer" @click="stale">模拟旧回执晚到</AppButton>
          <AppButton secondary :disabled="!isReviewer" @click="reset">重置演示</AppButton>
        </div>
      </div>

      <div class="relay-grid">
        <div class="relay-block">
          <h3>凭证收件事实</h3>
          <ul class="credential-list">
            <li v-for="credential in relayCredentials" :key="credential.id">
              <div class="credential-main">
                <strong>{{ credential.id }} · {{ credential.label }}</strong>
                <small>{{ credential.purpose }}</small>
              </div>
              <StatusPill :tone="statusOf(credential).tone">{{ statusOf(credential).text }}</StatusPill>
            </li>
          </ul>
        </div>

        <div class="relay-block">
          <h3>两张配准单现状</h3>
          <div class="form-status-list">
            <article v-for="form in forms" :key="form.id" class="form-status">
              <div class="actions">
                <strong>{{ form.name }}</strong>
                <StatusPill v-if="form.printing" tone="warn">还会印</StatusPill>
                <StatusPill v-else-if="form.waiting" tone="warn">还得等 {{ form.missing.join('、') }}</StatusPill>
                <StatusPill v-else tone="good">{{ form.id === 'A' ? '已停印' : '可以开印' }}</StatusPill>
              </div>
              <p>{{ form.detail }}</p>
            </article>
          </div>

          <h3>回执流水（按到达顺序）</h3>
          <ul class="receipt-list">
            <li v-for="receipt in receipts" :key="receipt.id">
              <code>#{{ receipt.seq }}</code>
              <span>{{ receipt.credentialLabel }}</span>
              <span class="receipt-meta">
                <em v-if="receipt.outOfOrder" class="flag">乱序</em>
                <em v-if="receipt.duplicate" class="flag">重复确认</em>
                <small>{{ rowTime(receipt.at) }}</small>
              </span>
            </li>
          </ul>
          <p class="rule-note">旧回执晚到只追加流水，确认集合只增不减，已确认的收件不会被抹掉。</p>
        </div>
      </div>

      <div v-if="inFlight.size" class="in-flight">
        <h3>在途凭证（捎出未回执，不计送达）</h3>
        <div v-for="id in inFlight" :key="id" class="in-flight-row">
          <span>{{ credentialLabel(id) }}</span>
          <AppButton primary :disabled="!isReviewer" @click="receipt(relay.dispatches.find(item => item.credentialId === id)!.id)">
            登记对面送达回执
          </AppButton>
        </div>
        <p v-if="!isReviewer" class="muted">切换到复核员可登记回执。</p>
      </div>

      <h3 class="plan-title">两种送法预演（依据当前已确认收件）</h3>
      <div class="plan-grid">
        <article v-for="plan in plans" :key="plan.credentialId" class="plan-card">
          <header><strong>{{ plan.title }}</strong></header>
          <p>{{ plan.rationale }}</p>
          <div class="plan-stage">
            <div class="plan-row">
              <span>甲单</span>
              <StatusPill :tone="plan.formA.tone">{{ plan.formA.label }}</StatusPill>
            </div>
            <div class="plan-row">
              <span>乙单</span>
              <StatusPill :tone="plan.formB.tone">{{ plan.formB.label }}</StatusPill>
            </div>
          </div>
          <dl class="plan-compare">
            <dt>本趟之后：</dt>
            <dd>甲单 — {{ plan.after.formA.detail }}</dd>
            <dd>乙单 — {{ plan.after.formB.detail }}</dd>
          </dl>
          <AppButton
            primary
            :disabled="!isReviewer || !choices.some(item => item.id === plan.credentialId)"
            @click="carry(plan.credentialId)"
          >
            {{ choices.some(item => item.id === plan.credentialId) ? '签发：下一趟捎这份' : '该凭证已在途或已确认' }}
          </AppButton>
        </article>
      </div>
      <p v-if="relayError" class="feedback" role="alert">{{ relayError }}</p>
      <p v-if="!isReviewer" class="muted">当前身份仅可查看预演；切换到复核员（签发人）即可安排下一趟捎件。</p>
    </section>
  </main>
</template>

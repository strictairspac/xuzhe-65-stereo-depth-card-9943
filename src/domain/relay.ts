import type {
  RelayCredential,
  RelayDispatch,
  RelayFormId,
  RelayFormStatus,
  RelayReceipt,
  RelayState,
} from '../core/types'

/**
 * 两间离线教室之间的「捎件」模型。
 *
 * 约定：
 * - 一趟只能捎一份凭证，签收凭据是对面发回的回执（receipt）。
 * - 只有 delivered=true 的回执能证明对面已收到；捎出但还没有回执的凭证只算「在途」。
 * - 回执可能乱序、迟到甚至重复，确认集合只做并集追加，任何旧回执都不会抹掉已确认的收件。
 */

export const relayCredentials: RelayCredential[] = [
  { id: 'A1', label: '甲单·旧版配准底稿', formId: 'A', purpose: '对面据此开印甲单' },
  { id: 'A2', label: '甲单·撤单通知', formId: 'A', purpose: '对面停印并撤回甲单' },
  { id: 'B1', label: '乙单·配准底稿', formId: 'B', purpose: '乙单开印底稿' },
  { id: 'B2', label: '乙单·样张核对', formId: 'B', purpose: '乙单开印样张确认' },
  { id: 'B3', label: '乙单·开印放行', formId: 'B', purpose: '乙单最后一份凭证，齐套即可开印' },
]

export const credentialById = new Map(relayCredentials.map(item => [item.id, item]))

/**
 * 初始收件事实：
 * - 甲单底稿 A1 已确认收到，所以对面仍照它印甲单；撤单 A2 尚未送达。
 * - 乙单 B1、B2 已确认收到，只差最后一份 B3。
 * - 流水末尾故意放一条更晚到达、序号更旧的重复回执，演示乱序/迟到不抹除已确认收件。
 */
export function seedRelay(): RelayState {
  return {
    receipts: [
      { id: 'r-a1', credentialId: 'A1', seq: 1, at: '2026-12-03T09:12:00.000Z', delivered: true },
      { id: 'r-b1', credentialId: 'B1', seq: 2, at: '2026-12-03T15:40:00.000Z', delivered: true },
      { id: 'r-b2', credentialId: 'B2', seq: 3, at: '2026-12-04T10:05:00.000Z', delivered: true },
      { id: 'r-b1-late', credentialId: 'B1', seq: 2, at: '2026-12-04T16:20:00.000Z', delivered: true },
    ],
    dispatches: [],
  }
}

/** 已确认收到的凭证集合：只认真正的送达回执，并集追加，乱序/重复/迟到都不影响结果。 */
export function confirmedSet(state: RelayState): Set<string> {
  const confirmed = new Set<string>()
  for (const receipt of state.receipts) {
    if (receipt.delivered && credentialById.has(receipt.credentialId)) confirmed.add(receipt.credentialId)
  }
  return confirmed
}

/** 已捎出但还没有送达回执的凭证：绝不算作已经送到。 */
export function inFlightSet(state: RelayState): Set<string> {
  const confirmed = confirmedSet(state)
  const pending = new Set<string>()
  for (const dispatch of state.dispatches) {
    if (!confirmed.has(dispatch.credentialId)) pending.add(dispatch.credentialId)
  }
  return pending
}

function formName(id: RelayFormId) {
  return id === 'A' ? '甲单' : '乙单'
}

function formStatus(id: RelayFormId, confirmed: Set<string>): RelayFormStatus {
  const name = formName(id)
  const members = relayCredentials.filter(item => item.formId === id)
  const missing = members.filter(item => !confirmed.has(item.id)).map(item => item.id)

  if (id === 'A') {
    const base = confirmed.has('A1')
    const withdrawn = confirmed.has('A2')
    const printing = base && !withdrawn
    const detail = withdrawn
      ? '撤单通知已确认收到，对面已停印甲单。'
      : base
        ? '对面已确认收到旧版底稿，撤单通知还没送到，仍在照甲单印制。'
        : '底稿与撤单均未确认收到，对面无版可印。'
    return { id, name, printing, waiting: false, missing, detail }
  }

  const ready = members.every(item => confirmed.has(item.id))
  const waiting = !ready
  const detail = ready
    ? '乙单三份凭证全部确认收到，可以开印赶上开课。'
    : '乙单还在等最后一份凭证：' + missing.join('、') + '，未齐套前不能开印。'
  return { id, name, printing: false, waiting, missing, detail }
}

export function deriveForms(state: RelayState): RelayFormStatus[] {
  const confirmed = confirmedSet(state)
  return [formStatus('A', confirmed), formStatus('B', confirmed)]
}

export type PlanStage = { label: string; tone: 'good' | 'warn' | 'neutral' }

export type PlanPreview = {
  credentialId: string
  title: string
  rationale: string
  before: { formA: RelayFormStatus; formB: RelayFormStatus }
  after: { formA: RelayFormStatus; formB: RelayFormStatus }
  formA: PlanStage
  formB: PlanStage
}

function stageOf(status: RelayFormStatus): PlanStage {
  if (status.id === 'A') {
    return status.printing
      ? { label: '还会印', tone: 'warn' }
      : { label: '停止印制', tone: 'good' }
  }
  return status.waiting
    ? { label: '还得等 ' + status.missing.join('、'), tone: 'warn' }
    : { label: '可以开印', tone: 'good' }
}

/**
 * 预演某一种送法。预演只依据「对面已确认收到的凭证」：
 * 假设这趟捎出的凭证下一趟带回送达回执，其余在途凭证没有回执，一律不计入送达。
 */
export function previewPlan(state: RelayState, credentialId: string): PlanPreview | undefined {
  const credential = credentialById.get(credentialId)
  if (!credential) return

  const beforeForms = deriveForms(state)
  const virtual: RelayState = {
    ...state,
    receipts: [
      ...state.receipts,
      { id: 'preview-receipt', credentialId, seq: -1, at: new Date(0).toISOString(), delivered: true },
    ],
  }
  const afterForms = deriveForms(virtual)
  const formA = afterForms.find(item => item.id === 'A')!
  const formB = afterForms.find(item => item.id === 'B')!
  const beforeA = beforeForms.find(item => item.id === 'A')!
  const beforeB = beforeForms.find(item => item.id === 'B')!

  const rationale = credentialId === 'A2'
    ? '先把撤单通知送到，对面确认后立即停印甲单；乙单的放行凭证要再等一趟。'
    : '先补齐乙单最后一份凭证，确认后即可开印赶上开课；甲单撤单要再等一趟，期间继续印制。'

  return {
    credentialId,
    title: credentialId === 'A2' ? '送法一：先捎撤单（停甲）' : '送法二：先补乙单（赶开课）',
    rationale,
    before: { formA: beforeA, formB: beforeB },
    after: { formA, formB },
    formA: stageOf(formA),
    formB: stageOf(formB),
  }
}

export const planOrder = ['A2', 'B3']

export type AnnotatedReceipt = RelayReceipt & {
  credentialLabel: string
  outOfOrder: boolean
  duplicate: boolean
}

/** 按到达顺序标注回执：序号倒退为乱序，同一凭证再次确认即为重复（不抹除原确认）。 */
export function annotateReceipts(state: RelayState): AnnotatedReceipt[] {
  let maxSeq = 0
  const seen = new Set<string>()
  return state.receipts.map(receipt => {
    const outOfOrder = receipt.seq < maxSeq
    const duplicate = seen.has(receipt.credentialId)
    maxSeq = Math.max(maxSeq, receipt.seq)
    seen.add(receipt.credentialId)
    return {
      ...receipt,
      credentialLabel: credentialById.get(receipt.credentialId)?.label ?? receipt.credentialId,
      outOfOrder,
      duplicate,
    }
  })
}

/** 可选的下一趟凭证：已确认或仍在途的都不重复捎。 */
export function carryChoices(state: RelayState): RelayCredential[] {
  const confirmed = confirmedSet(state)
  const inFlight = inFlightSet(state)
  return relayCredentials.filter(item => !confirmed.has(item.id) && !inFlight.has(item.id))
}

export function dispatchCredential(state: RelayState, credentialId: string): RelayState {
  return {
    ...state,
    dispatches: [{ id: crypto.randomUUID(), credentialId, at: new Date().toISOString() }, ...state.dispatches],
  }
}

/** 对面发回送达回执：确认集合只增不减，迟到的旧回执不会覆盖任何既有确认。 */
export function acknowledgeDispatch(state: RelayState, dispatchId: string): RelayState {
  const dispatch = state.dispatches.find(item => item.id === dispatchId)
  if (!dispatch) return state
  return {
    ...state,
    dispatches: state.dispatches.filter(item => item.id !== dispatchId),
    receipts: [
      ...state.receipts,
      { id: crypto.randomUUID(), credentialId: dispatch.credentialId, seq: Date.now(), at: new Date().toISOString(), delivered: true },
    ],
  }
}

/** 演示用：让一条序号更旧的回执晚到，验证已确认收件不会被抹掉。 */
export function appendStaleReceipt(state: RelayState): RelayState {
  const oldest = state.receipts.reduce((min, item) => Math.min(min, item.seq), Number.POSITIVE_INFINITY)
  return {
    ...state,
    receipts: [
      ...state.receipts,
      { id: crypto.randomUUID(), credentialId: 'B1', seq: oldest - 1, at: new Date().toISOString(), delivered: true },
    ],
  }
}

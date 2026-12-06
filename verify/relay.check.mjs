import assert from 'node:assert/strict'
import {
  acknowledgeDispatch,
  annotateReceipts,
  appendStaleReceipt,
  carryChoices,
  confirmedSet,
  deriveForms,
  dispatchCredential,
  inFlightSet,
  previewPlan,
  seedRelay,
} from '../src/domain/relay.ts'

let state = seedRelay()
const snapshot = JSON.stringify(state)

// 1. 初始收件事实：A1/B1/B2 已确认；A2、B3 未确认
assert.deepEqual([...confirmedSet(state)].sort(), ['A1', 'B1', 'B2'])
let forms = deriveForms(state)
const formA = forms.find(f => f.id === 'A')
const formB = forms.find(f => f.id === 'B')
assert.equal(formA.printing, true, '甲单：撤单未到，对面仍照旧底稿印')
assert.equal(formB.waiting, true)
assert.deepEqual(formB.missing, ['B3'], '乙单只差最后一份凭证 B3')
console.log('1) 初始：甲单还会印；乙单还得等 B3 —— OK')

// 2. 捎出 A2 但还没有回执：不算送达，甲单继续印
let dispatched = dispatchCredential(state, 'A2')
assert.ok(inFlightSet(dispatched).has('A2'), 'A2 在途')
assert.deepEqual([...confirmedSet(dispatched)].sort(), ['A1', 'B1', 'B2'], '在途凭证不计入确认')
assert.equal(deriveForms(dispatched).find(f => f.id === 'A').printing, true)
assert.deepEqual(carryChoices(dispatched).map(c => c.id).sort(), ['B3'], '一趟一份：在途的 A2 不可重复捎')
console.log('2) A2 已捎出未回执：仍算在途，甲单还会印 —— OK')

// 3. A2 回执到达：甲单停印；乙单仍等 B3
let afterA2 = acknowledgeDispatch(dispatched, dispatched.dispatches[0].id)
assert.deepEqual([...confirmedSet(afterA2)].sort(), ['A1', 'A2', 'B1', 'B2'])
assert.equal(deriveForms(afterA2).find(f => f.id === 'A').printing, false)
assert.deepEqual(deriveForms(afterA2).find(f => f.id === 'B').missing, ['B3'])
console.log('3) A2 回执到：甲单停印；乙单还得等 B3 —— OK')

// 4. 预演送法一（先捎撤单 A2），从原始事实出发
const planA = previewPlan(state, 'A2')
assert.equal(planA.formA.label, '停止印制')
assert.equal(planA.formA.tone, 'good')
assert.match(planA.formB.label, /B3/)
assert.equal(planA.formB.tone, 'warn')
console.log('4) 送法一（先撤单）：甲单停止印制，乙单还得等 B3 —— OK')

// 5. 预演送法二（先补 B3）
const planB = previewPlan(state, 'B3')
assert.equal(planB.formA.label, '还会印')
assert.equal(planB.formA.tone, 'warn')
assert.equal(planB.formB.label, '可以开印')
assert.equal(planB.formB.tone, 'good')
console.log('5) 送法二（先补乙）：乙单可以开印，甲单还会印 —— OK')

// 6. B3 实际送达：乙单齐套开印
const b3Dispatch = dispatchCredential(state, 'B3')
let withB3 = acknowledgeDispatch(b3Dispatch, b3Dispatch.dispatches[0].id)
const b3Form = deriveForms(withB3).find(f => f.id === 'B')
assert.equal(b3Form.waiting, false)
assert.equal(b3Form.printing, false)
console.log('6) B3 回执到：乙单三份齐套，可以开印 —— OK')

// 7. 乱序/迟到/重复回执：确认集合只增不减
const beforeStale = [...confirmedSet(state)].sort()
const stale = appendStaleReceipt(state)
const annotated = annotateReceipts(stale)
const last = annotated[annotated.length - 1]
assert.equal(last.outOfOrder, true, '序号倒退应标为乱序')
assert.equal(last.duplicate, true, 'B1 再次确认应标为重复')
assert.deepEqual([...confirmedSet(stale)].sort(), beforeStale, '旧回执晚到不抹掉任何已确认收件')
console.log('7) 旧回执晚到（乱序+重复）：已确认收件保持不变 —— OK')

// 8. 种子数据自身含一条迟到的重复 B1 回执
const seedNotes = annotateReceipts(seedRelay())
assert.ok(seedNotes.some(r => r.credentialId === 'B1' && r.duplicate && r.outOfOrder))
console.log('8) 种子流水自带乱序重复回执演示 —— OK')

// 9. 预演不修改真实状态
assert.equal(JSON.stringify(state), snapshot, '预演/推导纯函数无副作用')
console.log('9) 纯函数无副作用 —— OK')

console.log('\n全部 9 条规则验证通过。')

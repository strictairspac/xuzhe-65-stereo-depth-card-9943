import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import {
  acknowledgeDispatch,
  appendStaleReceipt,
  credentialById,
  dispatchCredential,
  inFlightSet,
  seedRelay,
} from '../domain/relay'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import type { Item, Parameters, Role, Snapshot, State } from './types'

export function createWorkspace() {
  const stored = readState()
  let current: State = stored
    ? { ...stored, relay: stored.relay ?? seedRelay() }
    : { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator', relay: seedRelay() }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    carry(credentialId: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后安排下一趟捎件。'
      if (!credentialById.has(credentialId)) return '这份凭证不存在。'
      if (inFlightSet(current.relay).has(credentialId)) return '这份凭证已经在途，等回执即可，不要重复捎。'
      return commit({ ...current, relay: dispatchCredential(current.relay, credentialId) })
    },
    receiveReceipt(dispatchId: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后登记回执。'
      if (!current.relay.dispatches.some(item => item.id === dispatchId)) return '这笔捎件已经不存在。'
      return commit({ ...current, relay: acknowledgeDispatch(current.relay, dispatchId) })
    },
    staleReceipt() {
      if (current.role !== 'reviewer') return '请切换到复核员后演示乱序回执。'
      return commit({ ...current, relay: appendStaleReceipt(current.relay) })
    },
    resetRelay() {
      if (current.role !== 'reviewer') return '请切换到复核员后重置演示。'
      return commit({ ...current, relay: seedRelay() })
    },
  }
}

export const workspace = createWorkspace()

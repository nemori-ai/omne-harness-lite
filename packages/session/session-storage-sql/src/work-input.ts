import type { WorkSnapshot } from '@omne-harness/session-contract'
import type { JsonValue } from '@omne-harness/sql-contract'
import { encodeValue } from './codec.ts'
import type { WorkIndexInput } from './worker/history-index.ts'
import { settledDigest, settledText, type SettledExecutions } from './worker/settled-executions.ts'

export function unindexed(snapshot: WorkSnapshot): WorkSnapshot {
  const { historyIndex: _index, ...rest } = snapshot
  return rest
}

export function indexInput(snapshot: WorkSnapshot): JsonValue {
  const reference = (execution: Readonly<{ execution: string; readThrough: string }>) => ({
    execution: execution.execution,
    readThrough: execution.readThrough,
  })
  const { run } = snapshot
  const input: WorkIndexInput = {
    tenant: snapshot.tenant,
    session: snapshot.session,
    revision: snapshot.revision,
    pending: snapshot.pending,
    run:
      run.kind === 'active'
        ? { kind: run.kind, run: run.run, execution: reference(run.execution) }
        : { kind: run.kind },
  }
  return encodeValue(input)
}

export type Settled = Readonly<{ digest: string; list: SettledExecutions }>

const settledTexts = new WeakMap<object, string>()
const settledLists = new WeakMap<object, Readonly<{ active: string | null; settled: Settled }>>()

function textOfSettled(item: SettledExecutions[number]): string {
  let text = settledTexts.get(item)
  if (text === undefined) {
    text = settledText(item)
    settledTexts.set(item, text)
  }
  return text
}

export function settledOf(snapshot: WorkSnapshot): Settled {
  const all = snapshot.executions ?? []
  const active = snapshot.run.kind === 'active' ? snapshot.run.run : null
  const known = settledLists.get(all)
  if (known?.active === active) return known.settled
  const others = all.filter(item => item.run !== active)
  const settled = {
    digest: settledDigest(others.map(textOfSettled)),
    list: others.map(item => ({
      run: item.run,
      execution: {
        execution: item.execution.execution,
        readThrough: item.execution.readThrough,
      },
    })),
  }
  settledLists.set(all, { active, settled })
  return settled
}

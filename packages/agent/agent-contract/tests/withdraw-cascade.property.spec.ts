import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  extendLoopRecord,
  foldLoopRecord,
  loopObligations,
  type ActionId,
  type AgentOperationId,
  type ConsumptionId,
  type LoopIssueTarget,
  type LoopRecordEntry,
  type LoopRecordRule,
} from '@omne-harness/agent-contract'

const RUNS = { seed: 20261205, numRuns: 400 }
const CALLS = 3

// One carrier of docs/architecture/verification/workflow-interrupt/WorkflowInterrupt.tla, as its record sees it.
type Model = {
  exec: 'running' | 'interrupting' | 'ended'
  calls: ('started' | 'settled')[]
  caused: Set<number>
}
type Move =
  | Readonly<{ kind: 'launch' | 'interrupt' | 'close' }>
  | Readonly<{ kind: 'report' | 'cause' | 'refuse'; at: number }>
  | Readonly<{ kind: 'miscause'; at: number; other: number }>

const moveArb: fc.Arbitrary<Move> = fc.oneof(
  fc.constantFrom<Move>({ kind: 'launch' }, { kind: 'interrupt' }, { kind: 'close' }),
  fc.record({ kind: fc.constantFrom('report', 'cause', 'refuse'), at: fc.nat(CALLS - 1) }),
  fc.record({ kind: fc.constant('miscause'), at: fc.nat(CALLS - 1), other: fc.nat(CALLS - 1) }),
)

const action = (call: number) => `tool-${call}` as ActionId
const target = (call: number): LoopIssueTarget => ({
  kind: 'tool',
  tool: 'Files',
  action: action(call),
})
const CONTROL = 'op-cancel' as AgentOperationId
const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: {
    name: 'carrier',
    version: 'sha256:v1',
    attendance: 'unattended',
    closing: 'withdraw',
  },
}
const launched = (call: number): LoopRecordEntry[] => [
  { kind: 'asked', call, target: target(call), request: { call } },
  { kind: 'agent-pass', call, point: 'before_action', action: null, chain: [] },
  { kind: 'agent-passed', call, point: 'before_action', action: null, outcome: 'go', effect: null },
  { kind: 'issued', call, target: target(call) },
]

// What the move writes, and the rule the record must answer when the model does not allow it.
function written(
  model: Model,
  move: Move,
): Readonly<{ entries: LoopRecordEntry[]; refused: LoopRecordRule | null }> | null {
  const { exec, calls, caused } = model
  if (exec === 'ended') return null
  switch (move.kind) {
    case 'launch': {
      if (calls.length === CALLS) return null
      const refused = exec === 'interrupting' ? 'after-cancel' : null
      return { entries: launched(calls.length + 1), refused }
    }
    case 'interrupt':
      return exec === 'running'
        ? { entries: [{ kind: 'cancelled', control: CONTROL }], refused: null }
        : null
    case 'close': {
      if (exec !== 'interrupting') return null
      const refused = calls.includes('started') ? 'obligations-open' : null
      return {
        entries: [{ kind: 'finished', standing: NO_STANDING, outcome: { kind: 'cancelled' } }],
        refused,
      }
    }
  }
  const call = move.at + 1
  const state = calls[move.at]
  if (state === undefined) return null
  switch (move.kind) {
    case 'report': {
      if (state === 'settled') return null
      const entry: LoopRecordEntry =
        exec === 'running'
          ? {
              kind: 'fed',
              call,
              answer: { kind: 'received', consumption: `c-${call}` as ConsumptionId },
            }
          : { kind: 'custody', call, action: null, why: 'cancel' }
      return { entries: [entry], refused: null }
    }
    case 'refuse': {
      if (exec !== 'interrupting' || state === 'settled') return null
      const value = { ok: false, text: 'Tool took no call' }
      return { entries: [{ kind: 'fed', call, answer: { kind: 'inline', value } }], refused: null }
    }
    case 'miscause': {
      // A cause whose call and action are not the same call out: no call it names is owed.
      if (move.other === move.at || calls[move.other] === undefined) return null
      const named = action(move.other + 1)
      const refused: LoopRecordRule =
        exec === 'running'
          ? 'stopping-before-cancel'
          : caused.has(move.other + 1)
            ? 'stopping-again'
            : 'settled'
      return { entries: [{ kind: 'stopping', call, action: named }], refused }
    }
    case 'cause': {
      const refused: LoopRecordRule | null =
        exec === 'running'
          ? 'stopping-before-cancel'
          : caused.has(call)
            ? 'stopping-again'
            : state === 'settled'
              ? 'settled'
              : null
      return { entries: [{ kind: 'stopping', call, action: action(call) }], refused }
    }
  }
}

function moved(model: Model, move: Move): Model {
  switch (move.kind) {
    case 'launch':
      return { ...model, calls: [...model.calls, 'started'] }
    case 'interrupt':
      return { ...model, exec: 'interrupting' }
    case 'close':
      return { ...model, exec: 'ended' }
    case 'report':
    case 'refuse':
      return {
        ...model,
        calls: model.calls.map((state, at) => (at === move.at ? 'settled' : state)),
      }
    case 'cause':
      return { ...model, caused: new Set([...model.caused, move.at + 1]) }
    case 'miscause':
      return model
  }
}

const STATE = { running: 'open', interrupting: 'cancelled', ended: 'finished' } as const
const ascending = (a: number, b: number) => a - b
const inFlight = (model: Model) =>
  model.calls.flatMap((state, at) => (state === 'started' ? [at + 1] : []))

describe('the record of a withdrawing carrier against the interrupt model (AG-54, WorkflowInterrupt)', () => {
  it('takes every move the model allows, answers each it does not with the rule, and names from any prefix the calls still out', () => {
    fc.assert(
      fc.property(fc.array(moveArb, { maxLength: 24 }), moves => {
        let model: Model = { exec: 'running', calls: [], caused: new Set() }
        let record: LoopRecordEntry[] = [ADOPTED]
        let extended = foldLoopRecord(record)
        for (const move of moves) {
          const write = written(model, move)
          if (write === null) continue
          const folded = foldLoopRecord([...record, ...write.entries])
          // The writer folds on from the view it has: it must land where the whole fold lands.
          const onward = 'ok' in extended ? extendLoopRecord(extended.ok, write.entries) : extended
          if (write.refused !== null) {
            // NoLaunchAfterInterrupt, NoOrphanAfterEnd and CauseBeforeStop, as the record keeps them: at the move's first entry.
            expect('failure' in folded && folded.failure).toEqual({
              at: record.length,
              rule: write.refused,
            })
            expect('failure' in onward && onward.failure.rule).toBe(write.refused)
            continue
          }
          if (!('ok' in folded))
            throw new Error(`${move.kind} broke ${JSON.stringify(folded.failure)}`)
          expect(onward).toEqual(folded)
          extended = onward
          record = [...record, ...write.entries]
          model = moved(model, move)
          const view = folded.ok
          expect(view.state.kind).toBe(STATE[model.exec])
          // CascadeKnowsAll: a drive that takes over here computes from the record the calls still out.
          expect(
            loopObligations(view)
              .map(owed => owed.call)
              .sort(ascending),
          ).toEqual(inFlight(model))
          expect([...view.stopping].sort()).toEqual([...model.caused].sort(ascending).map(action))
        }
      }),
      RUNS,
    )
  })
})

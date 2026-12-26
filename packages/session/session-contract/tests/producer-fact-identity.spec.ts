import { describe, expect, it } from 'vitest'
import type { ProducerFact } from '../src/faces.ts'
import type { DurableEvidence, SessionOperationId } from '../src/identity.ts'
import { deriveSessionOperation } from '../src/operations.ts'

// A producer fact is received once: its operation identity covers what tells two facts apart and nothing else.
type Kind = ProducerFact['kind']
const KINDS = [
  'input-handover',
  'agent-exit',
  'execution',
  'account',
  'files-touched',
  'others-changed',
  'release',
  'cascade',
  'routed-input',
  'continuity-handoff',
  'scope-release',
  'control-refused',
] as const satisfies readonly Kind[]
type Missing = Exclude<Kind, (typeof KINDS)[number]>
const everyKind: [Missing] extends [never] ? true : Missing = true

function random(seed: number) {
  let state = seed >>> 0
  return (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return (state >>> 16) % n
  }
}

const evidence = (record: string, revision: string): DurableEvidence => ({
  owner: 'producer',
  record,
  revision,
  digest: `producer:${record}@${revision}`,
})
const op = (n: number) => `sop_${String(n).padStart(64, '0')}` as SessionOperationId
const session = (n: number) => String(n).padStart(64, 'a') as never

/** A fact of a kind, and the fields that say which fact it is; the rest is payload a replay may carry anew. */
function factOf(kind: Kind, pick: (n: number) => number): { fact: ProducerFact; key: unknown[] } {
  const a = pick(6)
  const b = pick(6)
  const source = evidence(`rec-${pick(4)}`, String(pick(4)))
  switch (kind) {
    case 'input-handover': {
      const accepted = pick(2) === 0
      const result = accepted
        ? ({ kind: 'accepted', receipt: source } as const)
        : ({ kind: 'rejected', reason: `r${pick(3)}`, rejection: source } as const)
      return {
        fact: { kind, execution: `exe_${a}`, input: `in_${b}` as never, result },
        key: [a, b],
      }
    }
    case 'agent-exit': {
      const advance = {
        run: `run_${a}` as never,
        attempt: `att_${b}` as never,
        instance: { owner: 'agent', id: `i${pick(2)}` },
      } as const
      return { fact: { kind, advance, source }, key: [a, b, advance.instance.id] }
    }
    case 'execution':
    case 'account': {
      const producer =
        pick(2) === 0 ? { kind: 'model', call: `c${a}` } : { kind: 'tool', call: `c${a}` }
      const key = [producer.kind, a, source.record, source.revision]
      return { fact: { kind, producer, source } as ProducerFact, key }
    }
    case 'files-touched': {
      const producer = { kind: 'tool', call: `c${a}` } as const
      const files = [{ kind: 'gone', path: `p${b}`, atMs: b, isDirectory: false }] as const
      const fileTouches = [{ workspace: 'w', instance: 'i', files }]
      return {
        fact: { kind, producer, source, fileTouches },
        key: [a, source.record, source.revision],
      }
    }
    case 'others-changed': {
      const place = { workspace: 'w', instance: 'i', position: b }
      return {
        fact: { kind, source, reminder: null, from: [], heard: [place], marks: [], changes: [] },
        key: [source.record, source.revision],
      }
    }
    case 'release': {
      const result = {
        producer: { kind: 'tool', call: `c${pick(3)}` },
        version: `v${b}`,
        delivery: null,
        source,
      } as const
      return { fact: { kind, consumption: `con_${a}` as never, result, source }, key: [a, b] }
    }
    case 'cascade': {
      const refused = pick(2) === 0
      const fact: ProducerFact = {
        kind,
        child: session(a),
        childOperation: op(b),
        source,
        ...(refused ? { refusal: { reason: `r${pick(3)}` } } : {}),
      }
      return { fact, key: [a, b, refused] }
    }
    case 'routed-input':
      return { fact: { kind, originalOperation: op(a), source }, key: [a] }
    case 'continuity-handoff':
      return { fact: { kind, successor: session(a), createOperation: op(b), source }, key: [a, b] }
    case 'scope-release':
      return {
        fact: { kind, archive: op(a), scope: `scope-${b}`, dispositions: ['released'], source },
        key: [a, b, source.record, source.revision],
      }
    case 'control-refused':
      return { fact: { kind, control: op(a), execution: `exe_${b}`, source }, key: [a, b] }
  }
}

const operationOf = (fact: ProducerFact) => deriveSessionOperation({ kind: 'fact', fact })

describe('the operation identity of a producer fact', () => {
  it('covers every kind of producer fact', () => {
    expect(everyKind).toBe(true)
  })

  it('is the same exactly when the fact is the same, across kinds and payloads', () => {
    const next = random(2379)
    const byKey = new Map<string, SessionOperationId>()
    const byOperation = new Map<SessionOperationId, string>()
    for (let round = 0; round < 1500; round += 1) {
      const kind = KINDS[next(KINDS.length)]!
      const { fact, key } = factOf(kind, next)
      const identity = JSON.stringify([kind, ...key])
      const operation = operationOf(fact)
      expect(operation, identity).toMatch(/^sop_[0-9a-f]{64}$/u)
      const known = byKey.get(identity)
      if (known !== undefined) expect(operation, `a replay of ${identity}`).toBe(known)
      else byKey.set(identity, operation)
      const taken = byOperation.get(operation)
      if (taken !== undefined) expect(identity, 'two facts share one operation').toBe(taken)
      else byOperation.set(operation, identity)
    }
    console.info(`producer fact identity: distinct=${byKey.size}`)
    expect(byKey.size).toBeGreaterThanOrEqual(200)
  })
})

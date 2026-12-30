import { describe, expect, it } from 'vitest'
import {
  atHandoffLimit,
  handoffsSoFar,
  segmentOf,
  type SessionFrozen,
  type WorkSnapshot,
} from '../src/index.ts'
import { compactionInputId } from '../src/compaction-input.ts'
import { mayHandOff } from '../src/compaction-request.ts'
import { materializeModelView } from '../src/model-view.ts'
import { nextSession } from '../src/segment.ts'
import { creation, evidence } from '../src/testing.ts'
import { OPERATIONS, type Node } from './changeover-operations.ts'
import { origin } from './changeover-search.ts'
import { REAL, base, commit, committed, operationOf, type Session } from './changeover-session.ts'

const LIMIT = 5
const begin = (): Node => origin({ core: REAL })
function on(node: Node, name: string, tag: string): Node {
  const operation = OPERATIONS.find(item => item.name === name)!
  return { ...node, session: committed(operation.act(node, tag)!) }
}
/** The Run of the session that follows this many handoffs. */
function afterHandoffs(count: number): Session {
  let node = begin()
  for (let n = 1; n <= count; n += 1)
    for (const name of ['handoff', 'completed', 'start']) node = on(node, name, `${name}-${n}`)
  return node.session
}
const noting = (session: Session, tag = 'note', limit = LIMIT) =>
  commit(session, {
    kind: 'noteHandoffLimit',
    input: { ...base, operation: operationOf(tag), limit },
  })
const noted = ({ log }: Session) =>
  log.filter(entry => entry.kind === 'session.handoff-limit-reached')
const atLimit = afterHandoffs(LIMIT)

describe('how often a work thread hands off', () => {
  it('counts the sessions, and is at its limit in the sixth of them', () => {
    for (let count = 0; count <= LIMIT + 1; count += 1) {
      const { snapshot } = afterHandoffs(count)
      expect(segmentOf(snapshot)).toBe(count + 1)
      expect(handoffsSoFar(snapshot)).toBe(count)
      expect(atHandoffLimit(snapshot, LIMIT)).toBe(count >= LIMIT)
    }
  })

  it('is at no limit where the session hands off for another reason never', () => {
    const { snapshot } = atLimit
    const frozen: SessionFrozen = {
      cause: 'tool-shape-lost',
      capability: 'Files',
      evidence: evidence('frozen'),
      commit: evidence('frozen-commit'),
    }
    const never: Partial<WorkSnapshot>[] = [
      { relation: { kind: 'child', parent: snapshot.session, basis: evidence('child') } },
      { creation: creation({ noHandoff: true }) },
      { creation: creation({ once: true }) },
      { frozen },
      { lifecycle: 'archived' },
    ]
    for (const more of never) expect(atHandoffLimit({ ...snapshot, ...more }, LIMIT)).toBe(false)
  })
})

it('is at its limit also in a Run that only compacts, which hands off never', () => {
  const { snapshot } = atLimit
  const request = operationOf('asked') as never
  const initial = [compactionInputId(snapshot.session, request)]
  const run = { ...snapshot.run, kind: 'active', initial } as unknown as WorkSnapshot['run']
  const only = { ...snapshot, run, compactionRequest: request }
  expect(mayHandOff(only)).toBe(false)
  expect(atHandoffLimit(only, LIMIT)).toBe(true)
})

describe('what a person is told of the limit', () => {
  it('is one entry that says how often the work was handed on, and nothing for the model', () => {
    const session = committed(noting(atLimit))
    expect(noted(session)).toEqual([{ kind: 'session.handoff-limit-reached', handoffs: LIMIT }])
    const view = (rows: Session['rows']) =>
      materializeModelView({ epoch: 'epoch:0', rows: [] }, rows)
    expect(view(session.rows)).toEqual(view(atLimit.rows))
  })

  it('comes once in a session', () => {
    const session = committed(noting(atLimit))
    expect(noting(session, 'again')).toMatchObject({
      kind: 'refused',
      failure: { kind: 'invalid' },
    })
  })

  it('comes again in the session after it, where the limit was lifted for a while', () => {
    let node: Node = { ...begin(), session: committed(noting(atLimit)) }
    expect(node.session.snapshot.limitTold).toBe(true)
    const ended = { ...node.session.snapshot, outOfHandoffs: true } as const
    const next = nextSession(ended, { ordinal: 7, from: '1' as never })
    expect([next.limitTold, next.outOfHandoffs]).toEqual([undefined, undefined])
    for (const name of ['handoff', 'completed', 'start']) node = on(node, name, `${name}-lifted`)
    expect(noted(committed(noting(node.session, 'seventh')))).toHaveLength(2)
  })

  it('comes by the limit it is given, whatever that is', () => {
    expect(noted(committed(noting(afterHandoffs(2), 'note', 2)))).toHaveLength(1)
    for (const limit of [6, 0, 1.5, Number.NaN])
      expect(noting(atLimit, 'note', limit)).toMatchObject({ kind: 'refused' })
  })

  it('does not come before the limit', () => {
    for (let count = 0; count < LIMIT; count += 1)
      expect(noting(afterHandoffs(count))).toMatchObject({
        kind: 'refused',
        failure: { kind: 'invalid' },
      })
  })
})

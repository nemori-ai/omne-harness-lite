import { describe, expect, it } from 'vitest'
import { dispatchLoopKey, dispatchRequestSchema, dispatchSchema } from '../src/index.ts'

const GRAPH = { start: 'take', nodes: { take: { kind: 'take', exits: { taken: { to: 'end' } } } } }

describe('the loop a dispatch records', () => {
  const dispatch = {
    id: `dsp_${'1'.repeat(64)}`,
    tenant: 'tenant-1',
    dispatcher: 'session-1',
    line: 'session-1',
    call: 'call-1',
    mode: 'workflow',
    agent: 'coding',
    instruction: 'the eight items',
    expectation: null,
    context: null,
    place: null,
    session: 'session-2',
    state: 'accepted',
    report: null,
    failure: null,
    stop: null,
    delivery: null,
    acceptedAt: '2026-12-06T00:00:00.000Z',
    changedAt: '2026-12-06T00:00:00.000Z',
  }

  it('reads back the graph of a workflow whole, and nothing beside it', () => {
    expect(dispatchSchema.parse({ ...dispatch, loop: { graph: GRAPH } }).loop).toEqual({
      graph: GRAPH,
    })
    expect(
      dispatchSchema.safeParse({ ...dispatch, loop: { graph: GRAPH, digest: 'x' } }).success,
    ).toBe(false)
    expect(dispatchSchema.safeParse({ ...dispatch, loop: {} }).success).toBe(false)
  })

  it('is fixed by the name it names or by the graph it hands in', () => {
    const basis = { owner: 'o', record: 'r', revision: '1', digest: 'd' }
    expect(dispatchLoopKey(null)).toBeNull()
    expect(dispatchLoopKey({ name: 'careful' })).toBe('name:careful')
    expect(dispatchLoopKey({ name: 'careful', basis } as never)).toBe('name:careful')
    expect(dispatchLoopKey({ graph: GRAPH })).toBe(`graph:${JSON.stringify(GRAPH)}`)
    expect(dispatchLoopKey({ graph: structuredClone(GRAPH) })).toBe(
      dispatchLoopKey({ graph: GRAPH }),
    )
    expect(dispatchLoopKey({ graph: { ...GRAPH, start: 'end' } })).not.toBe(
      dispatchLoopKey({ graph: GRAPH }),
    )
  })

  it('keeps the name and the exact version of the workflow definition its graph was taken from, and is fixed by that name (C309)', () => {
    const definition = { name: 'triage', version: 'v3' }
    expect(dispatchSchema.parse({ ...dispatch, loop: { graph: GRAPH, definition } }).loop).toEqual({
      graph: GRAPH,
      definition,
    })
    expect(dispatchLoopKey({ graph: GRAPH, definition })).toBe('definition:triage')
    expect(dispatchLoopKey({ definition: { name: 'triage' } })).toBe('definition:triage')
    expect(dispatchLoopKey({ graph: GRAPH, definition })).not.toBe(
      dispatchLoopKey({ graph: GRAPH }),
    )
  })
})

describe('a request for a workflow (C309)', () => {
  const asked = { mode: 'workflow', instruction: 'the eight items', call: 'call-1' }

  it('hands in a graph, or names a workflow definition: one of the two', () => {
    expect(dispatchRequestSchema.safeParse({ ...asked, graph: GRAPH }).success).toBe(true)
    expect(dispatchRequestSchema.safeParse({ ...asked, definition: 'triage' }).success).toBe(true)
    expect(dispatchRequestSchema.safeParse(asked).success).toBe(false)
    expect(dispatchRequestSchema.safeParse({ ...asked, agent: 'helper' }).success).toBe(false)
    expect(
      dispatchRequestSchema.safeParse({ ...asked, graph: GRAPH, definition: 'triage' }).success,
    ).toBe(false)
    expect(dispatchRequestSchema.safeParse({ ...asked, definition: 'not a name' }).success).toBe(
      false,
    )
  })
})

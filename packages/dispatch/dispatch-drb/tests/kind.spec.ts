import { createAgentKind, type DefinitionLook } from '@omne-harness/dispatch-drb'
import type { Asker, Json, ResourceRef, Role, TenantId } from '@omne-harness/drb-contract'
import { describe, expect, it } from 'vitest'

const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
const ROLE: Role = { name: 'designer', purpose: 'the poster designer' }
const NOT_FOUND = 'no agent definition of this name can be dispatched to, or you may not see it'
const member = (scope?: Json, identity = 'designer'): ResourceRef => ({
  kind: 'dispatch.agent',
  identity,
  ...(scope === undefined ? {} : { scope }),
})

/** The dispatch port as a double: it answers what the test sets, and keeps every name asked. */
function world(answer: DefinitionLook | Error = { kind: 'read', type: 'master' }) {
  const asked: string[] = []
  const kind = createAgentKind({
    async typeOf(asker, name) {
      expect(asker).toEqual(ASKER)
      asked.push(name)
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  return { kind, asked }
}
const MASTER = { kind: 'read', type: 'master' } as const

it('writes one subscription for each event type of the reports, about this definition', async () => {
  const kind = createAgentKind({ events: ['delivered', 'failed'], typeOf: async () => MASTER })
  const scope = { kind: 'subject', equals: 'designer' }
  expect(await kind.changes(member(), ASKER)).toEqual({
    state: 'observable',
    source: 'dispatch.reports',
    filter: { scope },
    subscriptions: [
      { type: 'delivered', scope },
      { type: 'failed', scope },
    ],
    standing: { state: 'watching' },
  })
})
const NON_MASTER = { kind: 'read', type: 'non-master' } as const
const UNSEEN = { kind: 'read', type: null } as const
const DOWN = { kind: 'unavailable', reason: 'the catalog is not there' } as const

describe('recognising and using a member', () => {
  it('names no member with a scope, and asks nothing', async () => {
    const w = world()
    expect(await w.kind.resolve(member({ mode: 'spawn' }), ASKER)).toEqual({ state: 'not-found' })
    expect(w.asked).toEqual([])
  })

  it.each([
    [
      'a master',
      MASTER,
      { state: 'found', title: 'designer', describe: 'Agent 定义 designer（master）' },
      { state: 'ready' },
    ],
    [
      'a non-master',
      NON_MASTER,
      { state: 'found', title: 'designer', describe: 'Agent 定义 designer（non-master）' },
      { state: 'ready' },
    ],
    ['one not seen', UNSEEN, { state: 'not-found' }, { state: 'unavailable', reason: NOT_FOUND }],
    [
      'one that cannot be read',
      DOWN,
      { state: 'basis-unavailable', reason: 'the catalog is not there' },
      { state: 'basis-unavailable', reason: 'the catalog is not there' },
    ],
    [
      'one whose port throws',
      new Error('boom'),
      { state: 'basis-unavailable', reason: 'dispatch could not be asked: boom' },
      { state: 'basis-unavailable', reason: 'dispatch could not be asked: boom' },
    ],
  ])('%s', async (_, answer, resolved, availability) => {
    const w = world(answer)
    expect(await w.kind.resolve(member(), ASKER)).toEqual(resolved)
    expect(await w.kind.availability(member(), ASKER)).toEqual(availability)
    expect(w.asked).toEqual(['designer', 'designer'])
  })
})

describe('the operations of a member', () => {
  it.each([
    ['a master', MASTER],
    ['a non-master', NON_MASTER],
  ])(
    '%s takes a task as a delegate, without a mode to choose, and can be withdrawn from',
    async (_, answer) => {
      const offered = await world(answer).kind.operations(member(), ROLE, ASKER)
      if (offered.state !== 'supported') throw new Error('expected operations')
      expect(offered.value.map(({ bind: _bind, summary: _s, ...rest }) => rest)).toEqual([
        {
          name: 'dispatch',
          parameters: {
            type: 'object',
            properties: {
              instruction: { type: 'string' },
              expectation: { type: 'string' },
            },
            required: ['instruction'],
          },
          target: { tool: 'Agents', command: 'dispatch' },
          effect: 'external',
        },
        {
          name: 'show',
          parameters: {
            type: 'object',
            properties: {
              dispatch: { type: 'string', description: 'The id the dispatch answered.' },
            },
            required: ['dispatch'],
          },
          target: { tool: 'Agents', command: 'show' },
          effect: 'internal',
        },
        {
          name: 'withdraw',
          parameters: {
            type: 'object',
            properties: {
              dispatch: { type: 'string', description: 'The id the dispatch answered.' },
            },
            required: ['dispatch'],
          },
          target: { tool: 'Agents', command: 'withdraw' },
          effect: 'internal',
        },
      ])
    },
  )

  it('has none for a definition not seen, and throws when it cannot be read', async () => {
    expect(await world(UNSEEN).kind.operations(member(), ROLE, ASKER)).toEqual({
      state: 'unsupported',
      reason: NOT_FOUND,
    })
    await expect(world(DOWN).kind.operations(member(), ROLE, ASKER)).rejects.toThrow(
      'the catalog is not there',
    )
  })

  it.each([
    [
      'dispatch fills the name of the definition and the mode delegate in',
      'dispatch',
      { instruction: 'go' },
      { ok: true, arguments: { mode: 'delegate', instruction: 'go', agent: 'designer' } },
    ],
    [
      'dispatch takes the same name and delegate again',
      'dispatch',
      { mode: 'delegate', instruction: 'go', agent: 'designer' },
      { ok: true, arguments: { mode: 'delegate', instruction: 'go', agent: 'designer' } },
    ],
    [
      'dispatch refuses another definition',
      'dispatch',
      { mode: 'delegate', instruction: 'go', agent: 'writer' },
      { ok: false, reason: 'this member is the agent definition designer; "writer" leaves it' },
    ],
    [
      'dispatch refuses a spawn',
      'dispatch',
      { mode: 'spawn', instruction: 'go' },
      {
        ok: false,
        reason:
          'a task handed over through a DRB is a delegate: "spawn" would need a moment of this conversation to fork at or would give no report',
      },
    ],
    [
      'dispatch refuses a handoff',
      'dispatch',
      { mode: 'handoff', instruction: 'go' },
      {
        ok: false,
        reason:
          'a task handed over through a DRB is a delegate: "handoff" would need a moment of this conversation to fork at or would give no report',
      },
    ],
    [
      'dispatch refuses an input that is no object',
      'dispatch',
      'go',
      { ok: false, reason: 'the input is not an object of parameters' },
    ],
    [
      'show passes the dispatch id on',
      'show',
      { dispatch: 'dsp_1' },
      { ok: true, arguments: { dispatch: 'dsp_1' } },
    ],
    [
      'withdraw refuses an input that is no object',
      'withdraw',
      ['dsp_1'],
      { ok: false, reason: 'the input is not an object of parameters' },
    ],
  ])('%s', async (_, name, input, bound) => {
    const offered = await world().kind.operations(member(), ROLE, ASKER)
    if (offered.state !== 'supported') throw new Error('expected operations')
    const spec = offered.value.find(each => each.name === name)
    expect(spec?.bind(input as Json, undefined)).toEqual(bound)
  })
})

describe('the changes of a member', () => {
  it.each([
    [
      'observable on the reports, about this definition',
      MASTER,
      {
        state: 'observable',
        source: 'dispatch.reports',
        filter: { scope: { kind: 'subject', equals: 'designer' } },
      },
    ],
    ['unsupported when not seen', UNSEEN, { state: 'unsupported', reason: NOT_FOUND }],
  ])('%s', async (_, answer, changes) => {
    expect(await world(answer).kind.changes(member(), ASKER)).toEqual(changes)
  })

  it('throws when the definition cannot be read; gives a session nothing; settles nothing', async () => {
    await expect(world(DOWN).kind.changes(member(), ASKER)).rejects.toThrow(
      'the catalog is not there',
    )
    const { kind } = world()
    expect(await kind.contributes(member(), ASKER)).toEqual({ roots: [], layer: [] })
    expect(await kind.settle(member(), 'delete', 'drb_1' as never, ASKER)).toEqual({
      state: 'done',
    })
  })
})

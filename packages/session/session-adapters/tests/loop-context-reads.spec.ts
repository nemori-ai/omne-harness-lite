import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { TenantId } from '@omne-harness/legal-identity'
import type { DeclarationChange, SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import { creation, evidence } from '@omne-harness/session-contract/testing'
import { createLoopContextReads, type LoopContextReadPorts } from '../src/cordis.ts'

const TENANT = { account: 'a', org: null } as unknown as TenantId
const SCOPE = 'session-scope:loop-read'
const WORK = {
  session: 'ses-1' as SessionId,
  snapshot: {
    contextScopes: [{ generation: '1', scope: SCOPE, operation: 'op-1', ended: null }],
  } as unknown as WorkSnapshot,
}
const entry = (key: string, value: unknown) => ({
  key,
  revision: '1',
  state: { kind: 'value', value },
  evidence: {},
  volatility: 'stable',
})
const snapshot = (blocks: unknown[], missing: unknown[] = []) => ({
  kind: 'success' as const,
  value: { scope: { ref: SCOPE }, viewRevision: '1', cursor: 'c', blocks, missing, perRead: [] },
})

function world(read: () => unknown, over: Partial<LoopContextReadPorts<string>> = {}) {
  const asked: unknown[] = []
  const worked: unknown[] = []
  let ended = 0
  const ports: LoopContextReadPorts<string> = {
    work: async access => {
      worked.push(access)
      return succeed(WORK)
    },
    eligibility: () => ({
      current: async request => {
        asked.push(request)
        return { kind: 'current', eligibility: { eligibility: 'e-1' } }
      },
    }),
    context: () =>
      ({
        bind: async () => ({
          kind: 'bound',
          reader: {
            snapshot: async () => read(),
            end: async () => void (ended += 1),
          },
        }),
      }) as never,
    ...over,
  }
  const reads = createLoopContextReads(ports)
  const run = (blocks: readonly string[]) =>
    reads.read({ principal: 'p', tenant: TENANT, execution: 'x' as never, blocks })
  return { run, asked, worked, ended: () => ended }
}

describe('a loop reads the runtime context as the model of its session (C215)', () => {
  it('reads every named block of the open scope as a model reader, and ends the reader', async () => {
    const w = world(() => snapshot([entry('workspace', 'w-1'), entry('time', 't-1')]))
    expect(await w.run(['workspace'])).toEqual(
      succeed({ kind: 'read', values: { workspace: 'w-1' }, missing: [] }),
    )
    expect(w.asked).toEqual([
      { principal: 'p', tenant: TENANT, scope: { ref: SCOPE }, consumer: 'model' },
    ])
    expect(w.ended()).toBe(1)
    expect(w.worked).toEqual([{ principal: 'p', tenant: TENANT }])
  })

  it('reads none when one named block is missing, with each cause, never an empty value', async () => {
    const w = world(() =>
      snapshot([entry('workspace', 'w-1')], [{ key: 'time', cause: 'no-value', revision: null }]),
    )
    expect(await w.run(['workspace', 'time', 'mode'])).toEqual(
      succeed({
        kind: 'read',
        values: {},
        missing: [
          { block: 'time', cause: 'no-value' },
          { block: 'mode', cause: 'not-readable' },
        ],
      }),
    )
  })

  it('answers refused when the eligibility or the read is refused, and unavailable when it is unknown', async () => {
    const refused = world(() => ({ kind: 'refused', reason: 'unauthorized' }))
    expect(await refused.run(['workspace'])).toEqual(
      succeed({ kind: 'refused', reason: 'unauthorized' }),
    )
    const unknown = world(() => ({ kind: 'unknown', cause: 'source-unknown' }))
    expect(await unknown.run(['workspace'])).toEqual(
      succeed({ kind: 'unavailable', reason: 'source-unknown' }),
    )
    const denied = world(() => snapshot([]), {
      eligibility: () => ({ current: async () => ({ kind: 'refused' }) }) as never,
    })
    expect(await denied.run(['workspace'])).toEqual(
      succeed({ kind: 'refused', reason: 'eligibility' }),
    )
  })

  it('answers unavailable without an open scope or an assembled runtime context, and refused for a principal of no session', async () => {
    const closed = world(() => snapshot([]), {
      work: async () =>
        succeed({ ...WORK, snapshot: { contextScopes: [] } as unknown as WorkSnapshot }),
    })
    expect(await closed.run(['workspace'])).toEqual(
      succeed({ kind: 'unavailable', reason: 'the session has no open context scope' }),
    )
    const bare = world(() => snapshot([]), { context: () => undefined })
    expect(await bare.run(['workspace'])).toEqual(
      succeed({ kind: 'unavailable', reason: 'no runtime context is assembled' }),
    )
    const nobody = world(() => snapshot([]), {
      work: async () => fail({ kind: 'denied', action: 'loop-context-read' }),
    })
    expect(await nobody.run(['workspace'])).toEqual(succeed({ kind: 'refused', reason: 'denied' }))
  })

  it('answers each other way a read ends, never as an empty value', async () => {
    const odd = world(() => snapshot([entry('count', 1n)]))
    expect(await odd.run(['count'])).toEqual(
      succeed({
        kind: 'read',
        values: {},
        missing: [{ block: 'count', cause: 'uninterpretable' }],
      }),
    )
    const short = world(() => ({
      kind: 'missing',
      items: [{ key: 'time', cause: 'not-registered', revision: null }],
    }))
    expect(await short.run(['time'])).toEqual(
      succeed({ kind: 'read', values: {}, missing: [{ block: 'time', cause: 'not-registered' }] }),
    )
    const absent = world(() => snapshot([]), {
      eligibility: () => ({ current: async () => ({ kind: 'absent' }) }) as never,
    })
    expect(await absent.run(['time'])).toEqual(
      succeed({ kind: 'unavailable', reason: 'the reader eligibility is absent' }),
    )
    const unbound = (bound: unknown) =>
      world(() => snapshot([]), { context: () => ({ bind: async () => bound }) as never })
    expect(await unbound({ kind: 'refused', reason: 'scope-ended' }).run(['time'])).toEqual(
      succeed({ kind: 'refused', reason: 'scope-ended' }),
    )
    expect(await unbound({ kind: 'unknown', cause: 'eligibility-unknown' }).run(['time'])).toEqual(
      succeed({ kind: 'unavailable', reason: 'eligibility-unknown' }),
    )
    const unheld = world(() => snapshot([]), { eligibility: () => undefined })
    expect(await unheld.run(['time'])).toEqual(
      succeed({ kind: 'unavailable', reason: 'no runtime context is assembled' }),
    )
    const lost = fail({ kind: 'unavailable', owner: 'session', diagnostic: 'down' })
    const down = world(() => snapshot([]), { work: async () => lost as never })
    expect(await down.run(['time'])).toEqual(lost)
  })
})

describe('a loop reads the loop selection of its session from Session itself (C103)', () => {
  const BLOCK = 'session.loop-selection'
  const reselected = (name: string | null): DeclarationChange => ({
    kind: 'loop',
    name,
    authorization: evidence('loop'),
  })
  const selecting = {
    ...WORK,
    snapshot: {
      ...WORK.snapshot,
      creation: creation({ initialLoop: { name: 'careful', basis: evidence('loop') } }),
      changes: [reselected('planner'), reselected('live')],
    } as unknown as WorkSnapshot,
  }
  const SELECTION = { current: 'live', previous: 'planner' }
  const worked = async () => succeed(selecting)
  const modes = entry('session.modes', { permission: 'ask' })

  it('answers the block from the work alone: no open scope, no runtime context', async () => {
    const bare = world(() => snapshot([]), {
      work: async () =>
        succeed({ ...selecting, snapshot: { ...selecting.snapshot, contextScopes: [] } }),
      eligibility: () => undefined,
      context: () => undefined,
    })
    expect(await bare.run([BLOCK])).toEqual(
      succeed({ kind: 'read', values: { [BLOCK]: SELECTION }, missing: [] }),
    )
    const asking = world(() => snapshot([entry(BLOCK, 'registered')]), { work: worked })
    expect(await asking.run([BLOCK])).toEqual(
      succeed({ kind: 'read', values: { [BLOCK]: SELECTION }, missing: [] }),
    )
    expect(asking.asked).toEqual([])
  })

  it('joins the blocks the runtime context reads, all or none', async () => {
    const both = world(() => snapshot([modes]), { work: worked })
    expect(await both.run(['session.modes', BLOCK])).toEqual(
      succeed({
        kind: 'read',
        values: { 'session.modes': { permission: 'ask' }, [BLOCK]: SELECTION },
        missing: [],
      }),
    )
    const short = world(() => snapshot([]), { work: worked })
    expect(await short.run([BLOCK, 'session.modes'])).toEqual(
      succeed({
        kind: 'read',
        values: {},
        missing: [{ block: 'session.modes', cause: 'not-readable' }],
      }),
    )
    const refused = world(() => ({ kind: 'refused', reason: 'unauthorized' }), { work: worked })
    expect(await refused.run(['session.modes', BLOCK])).toEqual(
      succeed({ kind: 'refused', reason: 'unauthorized' }),
    )
    const closed = world(() => snapshot([modes]), {
      work: async () =>
        succeed({ ...selecting, snapshot: { ...selecting.snapshot, contextScopes: [] } }),
    })
    expect(await closed.run(['session.modes', BLOCK])).toEqual(
      succeed({ kind: 'unavailable', reason: 'the session has no open context scope' }),
    )
  })

  it('answers no block when the work of the session is refused or down', async () => {
    const nobody = world(() => snapshot([]), {
      work: async () => fail({ kind: 'denied', action: 'loop-context-read' }),
    })
    expect(await nobody.run([BLOCK])).toEqual(succeed({ kind: 'refused', reason: 'denied' }))
    const lost = fail({ kind: 'unavailable', owner: 'session', diagnostic: 'down' })
    const down = world(() => snapshot([]), { work: async () => lost as never })
    expect(await down.run([BLOCK])).toEqual(lost)
  })
})

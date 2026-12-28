import {
  bindPorts,
  type Port,
  type PortAnswer,
  type PortFactory,
} from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'

type Caller = Readonly<{ principal: string; tenant: string }>

const CALLER: Caller = { principal: 'p-alice', tenant: 'alice' }

/** A port whose domain answers with what it was given and whom it was given by. */
function echoes(seen: unknown[]): PortFactory<Caller> {
  return caller => ({
    send: async input => {
      seen.push([caller, input])
      return { outcome: 'done', value: { got: input, tenant: caller.tenant } }
    },
  })
}

describe('the ports of one call', () => {
  it('each method reaches the domain with the caller of the call, and answers what the domain answered', async () => {
    const seen: unknown[] = []
    const bound = bindPorts({ notifications: () => echoes(seen) }, CALLER)
    expect(await bound.ports['notifications']?.['send']?.({ title: 'hi' })).toEqual({
      outcome: 'done',
      value: { got: { title: 'hi' }, tenant: 'alice' },
    })
    expect(seen).toEqual([[CALLER, { title: 'hi' }]])
  })

  it('once closed, every method answers closed and the domain is not called', async () => {
    const seen: unknown[] = []
    const bound = bindPorts({ notifications: () => echoes(seen) }, CALLER)
    const kept = bound.ports['notifications']
    bound.close()
    expect(await kept?.['send']?.({ title: 'later' })).toEqual({ outcome: 'closed' })
    expect(seen).toEqual([])
  })

  it('tells the port that the call is over, so that it stops what it does for it', async () => {
    const told: (AbortSignal | undefined)[] = []
    const factory: PortFactory<Caller> = (_, ended) => ({
      wait: () => {
        told.push(ended)
        return new Promise(resolve =>
          ended?.addEventListener('abort', () => resolve({ outcome: 'closed' })),
        )
      },
    })
    const bound = bindPorts({ slow: () => factory }, CALLER)
    const waiting = [bound.ports['slow']?.['wait']?.({}), bound.ports['slow']?.['wait']?.({})]
    await expect.poll(() => told.map(signal => signal?.aborted)).toEqual([false, false])
    expect(told[0]).toBe(told[1])
    bound.close()
    expect(await Promise.all(waiting)).toEqual([{ outcome: 'closed' }, { outcome: 'closed' }])
  })

  it('a port whose owner is not there now answers unavailable, and the binding stays open', async () => {
    let there = false
    const seen: unknown[] = []
    const bound = bindPorts({ notifications: () => (there ? echoes(seen) : undefined) }, CALLER)
    expect(await bound.ports['notifications']?.['send']?.({})).toEqual({
      outcome: 'unavailable',
      reason: 'notifications is not there now',
    })
    there = true
    expect((await bound.ports['notifications']?.['send']?.({}))?.outcome).toBe('done')
  })

  it.each([
    ['allowed', 'done'],
    ['not-allowed', 'refused'],
    ['unreadable', 'unavailable'],
  ] as const)(
    'a port a person has to allow answers by how that stands now: %s, %s',
    async (standing, outcome) => {
      const seen: unknown[] = []
      const ports = { notes: () => echoes(seen), models: () => echoes(seen) }
      const guard = {
        guard: () => undefined,
        onMisfit: () => {},
        standing: (port: string) => (port === 'models' ? Promise.resolve(standing) : undefined),
      }
      const bound = bindPorts(ports, CALLER, guard)
      expect((await bound.ports['models']?.['send']?.({}))?.outcome).toBe(outcome)
      expect(seen).toHaveLength(standing === 'allowed' ? 1 : 0)
      expect((await bound.ports['notes']?.['send']?.({}))?.outcome).toBe('done')
    },
  )

  it('reads at each call whether a person allows a port, and a call closed meanwhile does nothing', async () => {
    const seen: unknown[] = []
    let standing: 'allowed' | 'not-allowed' = 'allowed'
    let read = () => {}
    const guard = {
      guard: () => undefined,
      onMisfit: () => {},
      standing: async () => (read(), standing),
    }
    const bound = bindPorts({ models: () => echoes(seen) }, CALLER, guard)
    const send = bound.ports['models']?.['send']
    expect((await send?.({}))?.outcome).toBe('done')
    standing = 'not-allowed'
    expect(await send?.({})).toMatchObject({
      outcome: 'refused',
      reason: expect.stringMatching(/^not-allowed: /u),
    })
    standing = 'allowed'
    read = () => bound.close()
    expect(await send?.({})).toEqual({ outcome: 'closed' })
    expect(seen).toHaveLength(1)
  })

  it('only data crosses: a function or an object that is not plain is refused before the domain', async () => {
    const seen: unknown[] = []
    const send = bindPorts({ notifications: () => echoes(seen) }, CALLER).ports['notifications']?.[
      'send'
    ]
    const notData = [() => 1, { at: new Date(0) }, { deep: [Number.NaN] }, { big: 1n }]
    for (const input of notData)
      expect(await send?.(input as never)).toEqual({
        outcome: 'refused',
        reason: 'the input is not data',
      })
    expect(seen).toEqual([])
  })

  it('what the plugin is handed is a copy: it cannot change what the domain keeps, nor the domain what it holds', async () => {
    const kept: { tags: string[] }[] = []
    const bound = bindPorts<Caller>(
      {
        store: () => () => ({
          put: async input => {
            kept.push(input as { tags: string[] })
            return { outcome: 'done', value: kept[0] ?? null }
          },
        }),
      },
      CALLER,
    )
    const input = { tags: ['a'] }
    const answer = await bound.ports['store']?.['put']?.(input)
    input.tags.push('b')
    expect(kept[0]).toEqual({ tags: ['a'] })
    if (answer?.outcome !== 'done') throw new Error('not done')
    ;(answer.value as { tags: string[] }).tags.push('c')
    expect(kept[0]).toEqual({ tags: ['a'] })
  })

  it('a domain that throws answers unavailable with what it said; a method it does not have is refused', async () => {
    const bound = bindPorts<Caller>(
      {
        broken: () => () => ({
          go: async () => {
            throw new Error('down')
          },
        }),
      },
      CALLER,
    )
    expect(await bound.ports['broken']?.['go']?.(null)).toEqual({
      outcome: 'unavailable',
      reason: 'down',
    })
    expect(await bound.ports['broken']?.['missing']?.(null)).toEqual({
      outcome: 'refused',
      reason: 'broken has no method missing',
    })
  })

  it('a factory that throws answers unavailable; an answer that is not done reaches the plugin as a copy', async () => {
    const kept = { outcome: 'refused', reason: 'no' } as const
    const bound = bindPorts<Caller>(
      {
        throws: () => () => {
          throw new Error('cannot make')
        },
        refuses: () => () => ({ go: async () => kept }),
      },
      CALLER,
    )
    expect(await bound.ports['throws']?.['go']?.(null)).toEqual({
      outcome: 'unavailable',
      reason: 'cannot make',
    })
    const answer = await bound.ports['refuses']?.['go']?.(null)
    expect(answer).toEqual(kept)
    expect(answer).not.toBe(kept)
  })

  it('a method whose takes is a sentence, not a declared shape, reaches the domain unchecked', async () => {
    const seen: unknown[] = []
    const recorded: unknown[] = []
    const bound = bindPorts({ notifications: () => echoes(seen) }, CALLER, {
      guard: () => ({ takes: '{}' as never }),
      onMisfit: (port, method, says) => recorded.push({ port, method, says }),
    })
    expect(await bound.ports['notifications']?.['send']?.({})).toEqual({
      outcome: 'done',
      value: { got: {}, tenant: 'alice' },
    })
    expect(recorded).toEqual([])
  })

  it('carries every kind of data: true, a number, null, nested lists, an object with no prototype', async () => {
    const seen: [caller: unknown, input: unknown][] = []
    const send = bindPorts({ notifications: () => echoes(seen) }, CALLER).ports['notifications']?.[
      'send'
    ]
    const bare = Object.assign(Object.create(null) as Record<string, unknown>, {
      at: [1, [false, null]],
    })
    for (const input of [true, 0, -2.5, null, [1, ['a']], bare]) await send?.(input as never)
    expect(seen.map(([, input]) => input)).toEqual([
      true,
      0,
      -2.5,
      null,
      [1, ['a']],
      { at: [1, [false, null]] },
    ])
    expect(await send?.(Number.POSITIVE_INFINITY)).toEqual({
      outcome: 'refused',
      reason: 'the input is not data',
    })
  })

  it('what a domain answers reaches the plugin as that answer: unavailable, unknown and closed as they are, done with what is not data as unavailable', async () => {
    const answering = (answer: PortAnswer) =>
      bindPorts<Caller>({ said: () => () => ({ go: async () => answer }) }, CALLER).ports['said']?.[
        'go'
      ]?.(null)
    expect(await answering({ outcome: 'unavailable', reason: 'down' })).toEqual({
      outcome: 'unavailable',
      reason: 'down',
    })
    expect(await answering({ outcome: 'unknown' })).toEqual({ outcome: 'unknown' })
    expect(await answering({ outcome: 'closed' })).toEqual({ outcome: 'closed' })
    expect(await answering({ outcome: 'done', value: new Date(0) as never })).toEqual({
      outcome: 'unavailable',
      reason: 'said answered what is not data',
    })
  })

  it('the ports and their methods are frozen; there is no port the call was not bound with', () => {
    const bound = bindPorts({ notifications: () => echoes([]) }, CALLER)
    expect(Object.isFrozen(bound.ports)).toBe(true)
    expect(bound.ports['storage']).toBeUndefined()
    expect(Object.keys(bound.ports)).toEqual(['notifications'])
  })

  it('a port takes one piece of data: a method written with a tenant beside it is not a port', () => {
    const answer: PortAnswer = { outcome: 'closed' }
    // @ts-expect-error a port method takes the input alone; there is no place for a tenant
    const withTenant: Port = { send: async (_tenant: string, _input: unknown) => answer }
    expect(withTenant).toBeDefined()
  })

  it('guards a port method input against its declared takes shape, reports a port failure, and withholds credential values', async () => {
    const seen: unknown[] = []
    const recorded: { port: string; method: string; says: string }[] = []
    const guards: Record<string, Record<string, { takes: unknown; carriesCredential?: true }>> = {
      notifications: {
        send: {
          takes: {
            kind: 'object',
            fields: { title: { shape: { kind: 'text' } } },
          },
        },
      },
      outbound: {
        request: {
          carriesCredential: true,
          takes: {
            kind: 'object',
            fields: { credential: { shape: { kind: 'text' } } },
          },
        },
      },
    }
    const bound = bindPorts(
      {
        notifications: () => echoes(seen),
        outbound: () => echoes(seen),
        unguarded: () => echoes(seen),
      },
      CALLER,
      {
        guard: (port, method) => guards[port]?.[method] as never,
        onMisfit: (port, method, says) => recorded.push({ port, method, says }),
      },
    )
    const ok = await bound.ports['notifications']?.['send']?.({ title: 'hello' })
    expect(ok?.outcome).toBe('done')
    const unguardedOk = await bound.ports['unguarded']?.['send']?.({ any: 1 })
    expect(unguardedOk?.outcome).toBe('done')
    expect(seen).toHaveLength(2)

    const bad = await bound.ports['notifications']?.['send']?.({ title: 99 })
    expect(bad).toEqual({
      outcome: 'refused',
      reason: 'title: the number 99; this place takes text',
    })
    const secretBad = await bound.ports['outbound']?.['request']?.({
      credential: ['sk-top-secret-token'],
    })
    expect(secretBad?.outcome).toBe('refused')
    expect(JSON.stringify(secretBad)).not.toContain('sk-top-secret-token')
    expect(JSON.stringify(recorded)).not.toContain('sk-top-secret-token')
    expect(seen).toHaveLength(2)
    expect(recorded).toEqual([
      {
        port: 'notifications',
        method: 'send',
        says: 'title: the number 99; this place takes text',
      },
      {
        port: 'outbound',
        method: 'request',
        says: expect.stringContaining('credential'),
      },
    ])
  })
})

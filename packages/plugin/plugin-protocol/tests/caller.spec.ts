import { describe, expect, it } from 'vitest'
import { callerBound, type PortAnswer } from '../src/index.ts'

type Who = Readonly<{
  ports: Readonly<{ who: Readonly<{ ask(input: null): Promise<PortAnswer> }> }>
}>
const asked = async (at: Who): Promise<string> => {
  const answer = await at.ports.who.ask(null)
  return answer.outcome === 'done' ? String(answer.value) : answer.outcome
}

/** A bind that records whom it opened for and whether each opening was closed. */
function binder() {
  const opened: { principal: unknown; closed: boolean }[] = []
  const bind = (principal: unknown) => {
    const one = { principal, closed: false }
    opened.push(one)
    return {
      ports: {
        who: {
          ask: async (): Promise<PortAnswer> =>
            one.closed ? { outcome: 'closed' } : { outcome: 'done', value: String(principal) },
        },
      },
      close: () => void (one.closed = true),
    }
  }
  return { opened, bind }
}

describe('the ports of one call, where the point names its caller', () => {
  it('opens the ports for the field the point names, strips a non-plain host token while keeping plain data, and closes them when the call settles', async () => {
    const { opened, bind } = binder()
    const seen: object[] = []
    const item = callerBound(
      {
        name: 'tidy',
        run: async (_input: unknown, at: Who) => {
          seen.push(at)
          return asked(at)
        },
      },
      { argument: 1, field: 'principal' },
      bind,
    ) as { run(input: unknown, at: object): Promise<string> }
    expect(await item.run({}, { jobId: 'j1', principal: 'alice' })).toBe('alice')
    const uncloneablePrincipal = { kind: 'system', hidden: Symbol('host-principal') }
    expect(await item.run({}, { jobId: 'j2', principal: uncloneablePrincipal })).toBe(
      '[object Object]',
    )
    expect(opened).toEqual([
      { principal: 'alice', closed: true },
      { principal: uncloneablePrincipal, closed: true },
    ])
    expect(seen[0]).toHaveProperty('principal', 'alice')
    expect(seen[1]).not.toHaveProperty('principal')
    expect(seen[1]).toHaveProperty('jobId', 'j2')
  })

  it('closes them also when the call throws, and when it answers at once', async () => {
    const { opened, bind } = binder()
    const item = callerBound(
      {
        fails: async () => {
          throw new Error('broken')
        },
        sync: (at: { principal: string }) => at.principal.length,
      },
      { argument: 0, field: 'principal' },
      bind,
    ) as { fails(at: object): Promise<never>; sync(at: object): number }
    await expect(item.fails({ principal: 'bob' })).rejects.toThrow('broken')
    expect(item.sync({ principal: 'carol' })).toBe(5)
    expect(opened.map(one => one.closed)).toEqual([true, true])
  })

  it('gives closed ports when the argument has no such field, and leaves an argument that is no object as it is', async () => {
    const { opened, bind } = binder()
    const item = callerBound(
      {
        run: async (_input: unknown, at: Who) => asked(at),
        watch: (tenant: unknown) => typeof tenant,
      },
      { argument: 1, field: 'principal' },
      bind,
    ) as {
      run(input: unknown, at: object): Promise<string>
      watch(tenant: string, more: string): string
    }
    expect(await item.run({}, { jobId: 'j1' })).toBe('closed')
    expect(item.watch('t1', 'not an object')).toBe('string')
    expect(opened).toEqual([{ principal: undefined, closed: true }])
  })

  it('hands the item as it is where the point names no caller', () => {
    const { opened, bind } = binder()
    const item = { run: () => 1 }
    expect(callerBound(item, 'none', bind)).toBe(item)
    expect(callerBound(item, undefined, bind)).toBe(item)
    expect(opened).toEqual([])
  })
})

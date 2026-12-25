import type { ContextRegistration, SourceSettlement } from '@omne-harness/request-context-contract'
import { describe, expect, it } from 'vitest'
import { createRegistrations } from '../src/registrations.ts'

function sources() {
  const registered: string[] = []
  const withdrawn: string[] = []
  const settled = Promise.resolve<SourceSettlement>({ kind: 'settled' })
  const register = (name: string) => async () => {
    registered.push(name)
    const handle = {
      withdraw: () => {
        withdrawn.push(name)
        return { kind: 'withdrawn', settled }
      },
    } as unknown as ContextRegistration
    return { ok: handle }
  }
  return { registered, withdrawn, register }
}
const done = async () => ({ ok: 'ran' })

describe('the source sets of the targets a process works for', () => {
  it('are held from one request to the next, and past the bound the one not used for longest is withdrawn', async () => {
    const { registered, withdrawn, register } = sources()
    const held = createRegistrations(2)
    for (const name of ['a', 'b', 'a', 'c'])
      expect(await held.using(name, register(name), done)).toEqual({ ok: 'ran' })
    expect([registered, withdrawn]).toEqual([['a', 'b', 'c'], ['b']])
    expect(await held.using('b', register('b'), done)).toEqual({ ok: 'ran' })
    expect([registered, withdrawn]).toEqual([
      ['a', 'b', 'c', 'b'],
      ['b', 'a'],
    ])
  })

  it('are never withdrawn from a request under way: the bound waits for it to end', async () => {
    const { withdrawn, register } = sources()
    const held = createRegistrations(1)
    const running = Promise.withResolvers<Readonly<{ ok: string }>>()
    const slow = held.using('slow', register('slow'), () => running.promise)
    await held.using('quick', register('quick'), done)
    expect(withdrawn).toEqual(['quick'])
    running.resolve({ ok: 'late' })
    expect(await slow).toEqual({ ok: 'late' })
    await held.using('next', register('next'), done)
    expect(withdrawn).toEqual(['quick', 'slow'])
  })

  it('are asked for again after a refusal, and all withdrawn at the close, after which none is given', async () => {
    const { registered, withdrawn, register } = sources()
    const held = createRegistrations(4)
    const failure = { kind: 'unavailable' } as never
    expect(await held.using('a', async () => ({ failure }), done)).toEqual({ failure })
    await held.using('a', register('a'), done)
    expect(registered).toEqual(['a'])
    expect(await held.close()).toEqual({ kind: 'settled' })
    expect(withdrawn).toEqual(['a'])
    expect(await held.using('b', register('b'), done)).toHaveProperty('failure')
    expect(registered).toEqual(['a'])
  })

  it('one still being asked for at the close is withdrawn when it comes, runs nothing, and what is left open is told', async () => {
    const outstanding = [{ source: 'late' }] as never
    const settled = Promise.resolve<SourceSettlement>({ kind: 'unavailable', outstanding })
    const asked = Promise.withResolvers<Readonly<{ ok: ContextRegistration }>>()
    const held = createRegistrations(4)
    let ran = false
    const using = held.using(
      'late',
      () => asked.promise,
      async () => {
        ran = true
        return { ok: 'ran' }
      },
    )
    const closing = held.close()
    asked.resolve({ ok: { withdraw: () => ({ settled }) } as unknown as ContextRegistration })
    expect(await using).toMatchObject({ failure: { diagnostic: 'agent-context-closed' } })
    expect(await closing).toEqual({ kind: 'unavailable', outstanding })
    expect(ran).toBe(false)
  })
})

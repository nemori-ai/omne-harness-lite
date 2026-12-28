import type { ModelCallId } from '@omne-harness/model-contract'
import { LIVE_NOT_OPENED } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import { createLegHandshake, legHandshake, legOfHandshake } from '../src/index.ts'
import { asked, open, registry, stateOf, T1, T2, textOf, watch } from './world.ts'

const CALL = 'mcall_live_1' as ModelCallId

async function taken() {
  const legs = registry()
  const leg = await open(legs)
  const mine = watch(legs, leg, 'login-erin')
  const other = watch(legs, leg, 'login-other')
  const port = createLegHandshake(legs)
  const target = { tenant: T1, handshake: legHandshake(leg), call: CALL }
  return { legs, leg, mine, other, port, target }
}

describe('the handshake port over the legs', () => {
  it('gives the offer the device gave to the call that takes it, and the leg is taken', async () => {
    const { legs, leg, mine, port, target } = await taken()
    expect(await port.offer(target)).toEqual({ kind: 'offer', sdp: 'v=0 offer of the device' })
    expect(await stateOf(legs)).toEqual({ leg, state: 'taken' })
    expect(mine.at(-1)).toEqual({ kind: 'changed', view: { leg, state: 'taken' } })
  })

  it('gives the answer to the login that gave the offer only, and the leg is connected', async () => {
    const { legs, leg, mine, other, port, target } = await taken()
    await port.offer(target)
    expect(await port.answer({ ...target, sdp: 'v=0 answer of the upstream' })).toBe('given')
    expect(await stateOf(legs)).toEqual({ leg, state: 'connected' })
    const answer = { kind: 'answer', leg, answer: 'v=0 answer of the upstream' }
    expect(mine.slice(-2)).toEqual([answer, { kind: 'changed', view: { leg, state: 'connected' } }])
    expect(other.filter(change => change.kind === 'answer')).toEqual([])
  })

  it.each(LIVE_NOT_OPENED)('ends the leg as not opened, with the kind of cause: %s', async kind => {
    const { legs, leg, mine, port, target } = await taken()
    await port.offer(target)
    await port.notOpened({ ...target, reason: kind })
    const ended = {
      leg,
      state: 'ended',
      reason: { kind: 'not-opened', cause: { by: 'upstream', cause: kind } },
    }
    expect(await stateOf(legs)).toEqual(ended)
    expect(mine.at(-1)).toEqual({ kind: 'changed', view: ended })
  })

  it('ends the leg as the call closed, with the end of the call', async () => {
    const { legs, leg, mine, port, target } = await taken()
    await port.offer(target)
    await port.answer({ ...target, sdp: 'v=0 answer of the upstream' })
    await port.ended({ ...target, end: 'completed' })
    const ended = { leg, state: 'ended', reason: { kind: 'call-closed', outcome: 'completed' } }
    expect(await stateOf(legs)).toEqual(ended)
    expect(mine.at(-1)).toEqual({ kind: 'changed', view: ended })
  })

  it('answers another tenant with the reference as if there were no such leg, and the leg stays ready', async () => {
    const { legs, leg, port, target } = await taken()
    const theirs = { ...target, tenant: T2 }
    expect(await port.offer(theirs)).toEqual({ kind: 'unavailable' })
    expect(await port.answer({ ...theirs, sdp: 'v=0' })).toBe('unavailable')
    expect(await stateOf(legs)).toEqual({ leg, state: 'ready' })
  })

  it('answers that the basis is unavailable, not that the leg ended, when this process does not know the leg', async () => {
    const legs = registry()
    const known = await open(legs, asked({ session: 'ses_known' }))
    const port = createLegHandshake(legs)
    const unknown = legHandshake({ tenant: textOf(T1), session: 'ses_1', leg: 'no-such-leg' })
    const target = { tenant: T1, handshake: unknown, call: CALL }
    expect(await port.offer(target)).toEqual({ kind: 'unavailable' })
    expect(await port.answer({ ...target, sdp: 'v=0' })).toBe('unavailable')
    await port.notOpened({ ...target, reason: 'unknown' })
    await port.ended({ ...target, end: 'failed' })
    expect(await stateOf(legs, asked({ session: 'ses_known' }))).toEqual({
      leg: known,
      state: 'ready',
    })
  })

  it('does not know a reference that names no leg at all', async () => {
    const port = createLegHandshake(registry())
    const target = { tenant: T1, handshake: 'not a leg', call: CALL }
    expect(await port.offer(target)).toEqual({ kind: 'unknown-handshake' })
    expect(await port.answer({ ...target, sdp: 'v=0' })).toBe('unknown-handshake')
  })

  it('reads a reference back as the leg it names, for the tenant of the call', () => {
    const leg = { tenant: textOf(T1), session: 'ses_1', leg: 'abc' }
    expect(legOfHandshake(T1, legHandshake(leg))).toEqual(leg)
    expect(legOfHandshake(T2, legHandshake(leg))).toEqual({ ...leg, tenant: textOf(T2) })
    for (const text of ['', '[]', '["s"]', '["", "l"]', '["s", 1]', '{}'])
      expect(legOfHandshake(T1, text)).toBeUndefined()
  })
})

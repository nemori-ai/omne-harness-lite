import { describe, expect, it } from 'vitest'
import { createHandshakeDouble } from '@omne-harness/model-contract/testing'
import type { LiveHandshakeDouble } from '@omne-harness/model-contract/conformance'
import { eventually } from './runtime-fixture.ts'
import { HANDSHAKE, liveFixture, UPSTREAM } from './live-fixture.ts'
import { unbox } from './memory-fixture.ts'

const SECRET = 'sk-FAKE-model-direct-0123456789'
const OFFER = 'v=0 offer of the device'

function direct(port: LiveHandshakeDouble | undefined = createHandshakeDouble()) {
  port?.know(HANDSHAKE, OFFER)
  const f = liveFixture({ direct: { handshake: () => port, secret: SECRET } })
  const target = { tenant: f.tenant, call: f.admit.call, handshake: HANDSHAKE }
  const told = () => port?.calls() ?? []
  return { f, port, target, told }
}

async function opened(w: ReturnType<typeof direct>) {
  await w.f.admitted()
  const drive = w.f.drive()
  await w.f.open()
  return { drive }
}

describe('a direct live call in Model (C301)', () => {
  it('takes the offer once, gives the device the answer, and keeps the number the session was made under', async () => {
    const w = direct()
    const { drive } = await opened(w)
    expect(w.told()).toEqual([
      { method: 'offer', input: w.target },
      { method: 'answer', input: { ...w.target, sdp: `answer to ${OFFER}` } },
    ])
    expect(w.f.devices.map(device => device?.offer)).toEqual([OFFER])
    expect(w.f.upstream.seen.opens).toBe(1)
    w.f.upstream.play({ kind: 'closed' })
    await drive
    await eventually(() => w.told().some(each => each.method === 'ended'))
    const [dispatch] = unbox(await w.f.assembly.dependencies.commands.dispatches(w.f.target))
    expect(dispatch?.request).toBe(UPSTREAM)
  })

  it('tells the device once how the call ended, and settles though the device side throws', async () => {
    const w = direct()
    const { drive } = await opened(w)
    w.f.upstream.play({ kind: 'closed' })
    await drive
    await eventually(() => !w.f.holds())
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(w.told().filter(each => each.method === 'ended')).toEqual([
      { method: 'ended', input: { ...w.target, end: 'completed' } },
    ])
    const port = createHandshakeDouble()
    const throwing = direct({
      ...port,
      ended: () => Promise.reject(new Error('the device side is gone')),
    })
    const { drive: settling } = await opened(throwing)
    throwing.f.upstream.play({ kind: 'closed' })
    expect(await settling).toEqual({ ok: undefined })
    expect((await throwing.f.settlement()).termination).toEqual({
      kind: 'completed',
      reason: 'stop',
    })
  })

  const unknown = (): LiveHandshakeDouble | undefined => createHandshakeDouble()
  const absent = (): LiveHandshakeDouble | undefined => undefined
  it.each([
    ['answers no such handshake', unknown, 'handshake-unknown', ['offer']],
    ['is not in the assembly', absent, 'handshake-absent', []],
  ] as const)(
    'refuses the send as without basis, surely unsent, when the side holding the device %s',
    async (_case, make, diagnostic, told) => {
      const port = make()
      const f = liveFixture({ direct: { handshake: () => port, secret: SECRET } })
      await f.admitted()
      expect(await f.drive()).toEqual({
        failure: { kind: 'unavailable', dependency: 'live-handshake', diagnostic },
      })
      expect(f.upstream.seen.opens).toBe(0)
      expect(f.devices).toEqual([])
      expect(port?.calls().map(each => each.method) ?? []).toEqual(told)
      const [dispatch] = unbox(await f.assembly.dependencies.commands.dispatches(f.target))
      expect(dispatch).toMatchObject({ send: 'prepared', materialization: null })
    },
  )

  it('tells the device once that the call did not open when it is refused after the offer was taken', async () => {
    const port = createHandshakeDouble()
    port.know(HANDSHAKE, OFFER)
    const f = liveFixture({ direct: { handshake: () => port, secret: null } })
    await f.admitted()
    await f.drive()
    expect(f.upstream.seen.opens).toBe(0)
    const target = { tenant: f.tenant, call: f.admit.call, handshake: HANDSHAKE }
    expect(port.calls()).toEqual([
      { method: 'offer', input: target },
      { method: 'notOpened', input: { ...target, reason: 'unreachable' } },
    ])
  })

  it('answers the media of a direct call by its name, and gives the side holding the device no key', async () => {
    const w = direct()
    const { drive } = await opened(w)
    expect(await w.f.provider.live.media(w.f.target)).toEqual({
      failure: { kind: 'invalid', field: 'media', reason: 'direct' },
    })
    w.f.upstream.play({ kind: 'closed' })
    await drive
    await eventually(() => w.told().some(each => each.method === 'ended'))
    expect(JSON.stringify(w.told())).not.toContain(SECRET)
    expect(JSON.stringify(await w.f.settlement())).not.toContain(SECRET)
  })
})

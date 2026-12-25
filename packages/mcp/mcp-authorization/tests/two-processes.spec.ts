// Two processes use one grant over the same store: each has its own flights, so both may refresh at one moment.
import { describe, expect, it } from 'vitest'
import { RESOURCE, connected, issued, keyOf, never, refused, world } from './fixture.ts'

type World = ReturnType<typeof world>

async function bearerOf(w: World) {
  const handle = await w.authorization.acquire(keyOf(), RESOURCE, never)
  if (!('ok' in handle)) return handle
  const headers = new Headers()
  await handle.ok.authorize(headers, new Map())
  return { ok: headers.get('authorization') }
}

/** Two processes over one store, both at the moment the first token is due. */
async function twoDue() {
  const a = world()
  await connected(a)
  const b = world({ records: a.records, secrets: a.secrets })
  a.advance(3600_000)
  b.advance(3600_000)
  return { a, b }
}

const stateOf = async (w: World) => {
  const read = await w.records.read(keyOf())
  if (!('ok' in read) || read.ok === 'absent') throw new Error('no grant')
  return { state: read.ok.state, revision: read.ok.revision }
}

describe('two processes refresh one grant at the same moment', () => {
  it('a refusal of refresh material the other process has replaced asks for no new connection: this use gets the token the other one kept', async () => {
    const { a, b } = await twoDue()
    a.server.answer(issued('at-2', 'rt-2'))
    b.server.answer(async () => {
      expect(await bearerOf(a)).toEqual({ ok: 'Bearer at-2' })
      return refused()
    })
    expect(await bearerOf(b)).toEqual({ ok: 'Bearer at-2' })
    expect(await stateOf(a)).toEqual({ state: 'valid', revision: 2 })
    expect(b.server.tokenRequests()).toHaveLength(1)
  })

  it('while the other process has kept its refresh material and not its facts yet, the refusal makes this use unknown and writes nothing', async () => {
    const { a, b } = await twoDue()
    b.server.answer(async () => {
      await a.secrets.write({ kind: 'refresh', key: keyOf() }, 'rt-2')
      return refused()
    })
    expect(await bearerOf(b)).toEqual({ failure: 'unknown' })
    expect(await stateOf(a)).toEqual({ state: 'valid', revision: 1 })
  })

  it('a refusal that lands before the other process kept anything asks for a new connection; the process that was issued the tokens takes that back', async () => {
    const { a, b } = await twoDue()
    b.server.answer(refused())
    a.server.answer(async () => {
      expect(await bearerOf(b)).toEqual({ failure: 'rejected' })
      expect(await stateOf(a)).toEqual({ state: 'reconnect', revision: 2 })
      return issued('at-2', 'rt-2')
    })
    expect(await bearerOf(a)).toEqual({ ok: 'Bearer at-2' })
    expect(await stateOf(a)).toEqual({ state: 'valid', revision: 3 })
    expect(await bearerOf(b)).toEqual({ ok: 'Bearer at-2' })
  })

  it("facts read before the other process refreshed and material read after it: the tokens issued are kept and their facts go over the other one's", async () => {
    const a = world()
    await connected(a)
    let reads = 0
    const between: { run?: () => Promise<unknown> } = {}
    const b = world({
      secrets: a.secrets,
      records: {
        ...a.records,
        read: async key => {
          const read = await a.records.read(key)
          reads += 1
          if (reads === 2) await between.run?.()
          return read
        },
      },
    })
    a.advance(3600_000)
    b.advance(3600_000)
    a.server.answer(issued('at-2', 'rt-2'))
    between.run = () => bearerOf(a)
    b.server.answer(issued('at-3', 'rt-3'))
    expect(await bearerOf(b)).toEqual({ ok: 'Bearer at-3' })
    expect(b.server.tokenRequests()[0]?.body).toMatchObject({ fields: { refresh_token: 'rt-2' } })
    expect(await stateOf(a)).toEqual({ state: 'valid', revision: 3 })
    expect(a.secrets.peek({ kind: 'refresh', key: keyOf() })).toBe('rt-3')
  })

  it('a new connection asked for with more scopes meanwhile is not taken back', async () => {
    const { a } = await twoDue()
    a.server.answer(async () => {
      const read = await a.records.read(keyOf())
      if (!('ok' in read) || read.ok === 'absent') throw new Error('no grant')
      const wanted = { ...read.ok, state: 'reconnect' as const, wanted: ['admin'], revision: 2 }
      expect(await a.records.write(keyOf(), wanted, 1)).toHaveProperty('ok')
      return issued('at-2', 'rt-2')
    })
    expect(await bearerOf(a)).toEqual({ failure: 'unknown' })
    expect(await stateOf(a)).toEqual({ state: 'reconnect', revision: 2 })
  })

  it('a refusal of refresh material nobody replaced still asks for a new connection', async () => {
    const { a, b } = await twoDue()
    b.server.answer(refused())
    expect(await bearerOf(b)).toEqual({ failure: 'rejected' })
    expect(await stateOf(a)).toEqual({ state: 'reconnect', revision: 2 })
    expect(await bearerOf(a)).toEqual({ failure: 'rejected' })
  })
})

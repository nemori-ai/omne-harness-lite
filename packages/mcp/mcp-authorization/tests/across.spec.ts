// What a refresh does when the store it shares with other processes does not answer, or answers that the grant moved on.
import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { GrantFacts } from '@omne-harness/mcp-contract/provider'
import { replacedSince, writeOver, type Mine } from '../src/across.ts'
import { connected, keyOf, world } from './fixture.ts'

type World = ReturnType<typeof world>
type Records = World['deps']['records']
type Secrets = World['deps']['secrets']

const MINE: Mine = { expiresAt: 1_900_000_000_000, minted: 'refresh' }

async function standing(w: World): Promise<GrantFacts> {
  const read = await w.records.read(keyOf())
  if (!('ok' in read) || read.ok === 'absent') throw new Error('no grant')
  return read.ok
}

async function connectedWorld() {
  const w = world()
  await connected(w)
  return { w, facts: await standing(w) }
}

const withRecords = (w: World, records: Partial<Records>) => ({
  ...w.deps,
  records: { ...w.records, ...records },
})
const withSecrets = (w: World, read: Secrets['read']) => ({
  ...w.deps,
  secrets: { ...w.secrets, read },
})

/** Another process wrote the grant once more: the facts this one read are one revision behind. */
async function movedOn(w: World, facts: GrantFacts, change: Partial<GrantFacts> = {}) {
  const next = { ...facts, ...change, revision: facts.revision + 1 }
  expect('ok' in (await w.records.write(keyOf(), next, facts.revision))).toBe(true)
  return next
}

describe('writing the facts of tokens that were issued over the ones that stand', () => {
  it('gives up after four writes that do not land, and says the facts are not written', async () => {
    const { w, facts } = await connectedWorld()
    let writes = 0
    const deps = withRecords(w, {
      write: async () => {
        writes += 1
        return fail('unavailable')
      },
    })
    expect(await writeOver(deps, keyOf(), facts, MINE)).toBe(false)
    expect(writes).toBe(4)
    expect(await standing(w)).toEqual(facts)
  })

  it('stops at once when the facts cannot be read after a write that did not land', async () => {
    const { w, facts } = await connectedWorld()
    let writes = 0
    const deps = withRecords(w, {
      write: async () => {
        writes += 1
        return fail('unavailable')
      },
      read: async () => fail('unavailable'),
    })
    expect(await writeOver(deps, keyOf(), facts, MINE)).toBe(false)
    expect(writes).toBe(1)
  })

  it('stops at once when the grant is gone', async () => {
    const { w, facts } = await connectedWorld()
    let writes = 0
    const deps = withRecords(w, {
      write: async () => {
        writes += 1
        return fail('unavailable')
      },
      read: async () => succeed('absent' as const),
    })
    expect(await writeOver(deps, keyOf(), facts, MINE)).toBe(false)
    expect(writes).toBe(1)
  })

  it('goes over valid facts another process wrote meanwhile, whatever they ask for', async () => {
    const { w, facts } = await connectedWorld()
    const theirs = await movedOn(w, facts, { wanted: ['more'] })
    expect(await writeOver(w.deps, keyOf(), facts, MINE)).toBe(true)
    expect(await standing(w)).toEqual({ ...theirs, ...MINE, revision: theirs.revision + 1 })
  })
})

describe('a refusal of refresh material, looked at against what the store holds now', () => {
  const sentOf = (facts: GrantFacts) => ({ facts, refresh: 'rt-1' })

  /** Another process refreshed: new material is kept, and with `written` its facts too. */
  async function refreshedElsewhere(w: World, facts: GrantFacts) {
    await w.secrets.write({ kind: 'refresh', key: keyOf() }, 'rt-2')
    await w.secrets.write({ kind: 'access', key: keyOf() }, 'at-2')
    return movedOn(w, facts)
  }

  it('does not know while the kept refresh material cannot be read, even when the facts moved on', async () => {
    const { w, facts } = await connectedWorld()
    await refreshedElsewhere(w, facts)
    const deps = withSecrets(w, async slot =>
      slot.kind === 'refresh' ? fail('unavailable') : w.secrets.read(slot),
    )
    expect(await replacedSince(deps, keyOf(), sentOf(facts))).toEqual({ kind: 'unknown' })
  })

  it('does not know while the facts cannot be read', async () => {
    const { w, facts } = await connectedWorld()
    await refreshedElsewhere(w, facts)
    const deps = withRecords(w, { read: async () => fail('unavailable') })
    expect(await replacedSince(deps, keyOf(), sentOf(facts))).toEqual({ kind: 'unknown' })
  })

  it('says the grant is gone when its facts are', async () => {
    const { w, facts } = await connectedWorld()
    await refreshedElsewhere(w, facts)
    const deps = withRecords(w, { read: async () => succeed('absent' as const) })
    expect(await replacedSince(deps, keyOf(), sentOf(facts))).toEqual({ kind: 'gone' })
  })

  it('says refused when the grant now asks for a new connection', async () => {
    const { w, facts } = await connectedWorld()
    await w.secrets.write({ kind: 'refresh', key: keyOf() }, 'rt-2')
    await movedOn(w, facts, { state: 'reconnect' })
    expect(await replacedSince(w.deps, keyOf(), sentOf(facts))).toEqual({ kind: 'refused' })
  })

  it('gives the token the other process kept once its facts are written', async () => {
    const { w, facts } = await connectedWorld()
    await refreshedElsewhere(w, facts)
    expect(await replacedSince(w.deps, keyOf(), sentOf(facts))).toEqual({
      kind: 'refreshed',
      token: 'at-2',
    })
  })

  it('does not know when the facts moved on and no access token is kept', async () => {
    const { w, facts } = await connectedWorld()
    await refreshedElsewhere(w, facts)
    const absent = withSecrets(w, async slot =>
      slot.kind === 'access' ? succeed('absent' as const) : w.secrets.read(slot),
    )
    expect(await replacedSince(absent, keyOf(), sentOf(facts))).toEqual({ kind: 'unknown' })
    const unreadable = withSecrets(w, async slot =>
      slot.kind === 'access' ? fail('unavailable') : w.secrets.read(slot),
    )
    expect(await replacedSince(unreadable, keyOf(), sentOf(facts))).toEqual({ kind: 'unknown' })
  })
})

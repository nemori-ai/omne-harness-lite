import { describe, expect, it } from 'vitest'
import { markReadonly, type Actor, type DrbId, type Instant } from '@omne-harness/drb-contract'
import { SESSION_SIDE, storeOnlyFor } from '../src/testing/index.ts'
import { ASKER, codeOf, dir, role, TENANT, valueOf, world } from './world.ts'

const SYSTEM: Actor = { kind: 'system', component: 'drb.idle-check' }
const HERE = 'session-1'
const THERE = 'session-2'
const ID = 'drb_onlyforone' as DrbId
const PLACE = { directory: true } as const

/** A DRB only for the first session, which stands as told, and what the ways it is looked at make of it. */
async function standing() {
  const w = world([])
  await storeOnlyFor(w.store, TENANT, ID, HERE, [
    { ref: dir('/site'), role: role('site'), ...PLACE },
    { ref: markReadonly(dir('/docs'), true), role: role('docs'), ...PLACE },
  ])
  w.ports.selected.set(HERE, ID)
  const tell = async (to: DrbId | null, consumer = HERE) =>
    valueOf(await w.services.use.moved(ASKER, SESSION_SIDE, consumer, to))
  await tell(ID)
  const life = async () => {
    const read = await w.store.get(TENANT, ID)
    if (read.kind !== 'read' || read.value === null) throw new Error('it is not there')
    const { life: now } = read.value
    return now.state === 'open' ? now.sleep : now.state
  }
  /** How many are listed when those without a name are asked for, and how many are said to be left out when not. */
  const listed = async () => {
    const query = { state: 'open', text: '', limit: 9 } as const
    const all = valueOf(await w.services.manage.list(ASKER, { ...query, unnamed: true }))
    return [all.drbs.length, valueOf(await w.services.manage.list(ASKER, query)).unnamed]
  }
  const pass = async () => valueOf(await w.services.close.idle(ASKER, SYSTEM))
  return { ...w, tell, life, listed, pass }
}
type World = Awaited<ReturnType<typeof standing>>
const archive = (w: World, archived = true) =>
  void (archived ? w.ports.archived.add(HERE) : w.ports.archived.delete(HERE))

describe('a DRB only for one session, told at once and by each idle pass', () => {
  for (const [how, look] of [
    ['when the session side tells', (w: World, to: DrbId | null) => w.tell(to)],
    ['by the next pass alone', (w: World) => w.pass()],
  ] as const) {
    it(`sleeps when its session is archived, wakes with it, and keeps what is attached, ${how}`, async () => {
      const w = await standing()
      archive(w)
      await look(w, null)
      expect(await w.life()).toBe('sleeping')
      await look(w, null)
      expect(await w.life()).toBe('sleeping')
      archive(w, false)
      await look(w, ID)
      expect(await w.life()).toBe('awake')
      expect(valueOf(await w.services.attached.read(ASKER, HERE)).places).toHaveLength(2)
    })

    it(`sleeps and is listed no more once its session works elsewhere, and is there as it was when that one comes back, ${how}`, async () => {
      const w = await standing()
      w.ports.selected.set(HERE, null)
      await look(w, null)
      expect([await w.life(), await w.listed()]).toEqual(['sleeping', [0, 0]])
      w.ports.selected.set(HERE, ID)
      await look(w, ID)
      expect([await w.life(), await w.listed()]).toEqual(['awake', [1, 1]])
      const history = valueOf(await w.services.manage.history(ASKER, ID, 0, 20))
      expect(history.map(each => each.what.kind)).not.toContain('released')
      expect(valueOf(await w.services.attached.read(ASKER, HERE)).places).toHaveLength(2)
    })
  }

  it('is not woken by the agent of another session that names it: it sleeps with its own', async () => {
    const w = await standing()
    archive(w)
    await w.tell(null)
    const other: Actor = { kind: 'agent', principal: 'p1', consumer: THERE }
    expect(codeOf(await w.services.close.wake(ASKER, other, ID))).toBe('only-for-another')
    expect(await w.life()).toBe('sleeping')
  })

  it('stays awake for another session that works in it; an archived one alone lets it sleep, and is not told it is gone', async () => {
    for (const leaves of [true, false]) {
      const w = await standing()
      w.ports.selected.set(THERE, ID)
      await w.tell(ID, THERE)
      w.ports.selected.set(HERE, null)
      await w.tell(null)
      expect([await w.life(), (await w.pass()).slept]).toEqual(['awake', []])
      if (leaves) w.ports.selected.set(THERE, null)
      else w.ports.archived.add(THERE)
      await w.tell(null, THERE)
      expect(await w.life()).toBe('sleeping')
      expect(await w.listed()).toEqual(leaves ? [0, 0] : [1, 1])
      expect((await w.pass()).unread).toEqual([])
      expect(await w.listed()).toEqual(leaves ? [0, 0] : [1, 1])
    }
  })

  it('stays when a session comes back to it while it is being judged', async () => {
    const w = await standing()
    w.ports.selected.set(HERE, null)
    const { consumers } = w.ports.ports()
    const using: typeof consumers = {
      ...consumers!,
      async using(tenant, drbs) {
        w.ports.selected.set(HERE, ID)
        return consumers!.using(tenant, drbs)
      },
    }
    w.ports.over({ consumers: using })
    await w.tell(null)
    expect(await w.life()).toBe('awake')
  })

  it('is left for the next pass when anything was recorded while who uses it was read', async () => {
    const w = await standing()
    w.ports.selected.set(HERE, null)
    const { consumers } = w.ports.ports()
    const using: typeof consumers = {
      ...consumers!,
      async using(tenant, drbs) {
        const read = await consumers!.using(tenant, drbs)
        w.ports.over({})
        const what = { kind: 'used', consumer: THERE } as const
        const at = '2026-12-26T09:00:00.000Z' as Instant
        await w.store.note(TENANT, { drb: ID, by: SYSTEM, at, what })
        return read
      },
    }
    w.ports.over({ consumers: using })
    await w.tell(null)
    expect(await w.life()).toBe('awake')
    expect((await w.pass()).slept).toEqual([ID])
  })

  it('is left as it is while who uses it or how a session stands cannot be read, and is named', async () => {
    const away = async () => ({ kind: 'unavailable', reason: 'away' }) as const
    for (const over of ['using', 'stands'] as const) {
      const w = await standing()
      w.ports.selected.set(HERE, null)
      const { consumers } = w.ports.ports()
      w.ports.over({ consumers: { ...consumers!, [over]: away } })
      const { unread, slept } = await w.pass()
      expect(unread.some(({ drb, reason }) => drb === ID && reason.includes('away'))).toBe(true)
      expect([slept, await w.life()]).toEqual([[], 'awake'])
    }
  })

  it('stays awake while the record holds that somebody uses it, though the list of who selects what does not say so yet', async () => {
    const w = await standing()
    const { consumers } = w.ports.ports()
    const none = async () => ({ kind: 'read', value: [] }) as const
    w.ports.over({ consumers: { ...consumers!, using: none } })
    valueOf(await w.services.use.moved(ASKER, SYSTEM, HERE, ID))
    expect([(await w.pass()).slept, await w.life()]).toEqual([[], 'awake'])
  })

  it('is asked after no more by a pass while nobody selects it', async () => {
    const w = await standing()
    w.ports.selected.set(HERE, null)
    await w.pass()
    const { consumers } = w.ports.ports()
    let asked = 0
    const stands: typeof consumers = {
      ...consumers!,
      async stands(...input) {
        asked += 1
        return consumers!.stands(...input)
      },
    }
    w.ports.over({ consumers: stands })
    await w.pass()
    expect(asked).toBe(0)
  })
})

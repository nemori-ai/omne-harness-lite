import { describe, expect, it } from 'vitest'
import { markReadonly, type Actor, type DrbId } from '@omne-harness/drb-contract'
import { SESSION_SIDE, storeOnlyFor } from '../src/testing/index.ts'
import { AGENT, ASKER, codeOf, dir, role, TENANT, valueOf, world } from './world.ts'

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
  const pass = async () => valueOf(await w.services.close.idle(ASKER, SYSTEM))
  return { ...w, tell, life, pass }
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
      expect(await w.store.kept(TENANT, HERE)).toEqual({ kind: 'read', value: [] })
    })

    it(`is released by the system once its session works elsewhere, ${how}`, async () => {
      const w = await standing()
      w.ports.selected.set(HERE, null)
      await look(w, null)
      expect(await w.life()).toBe('released')
      const history = valueOf(await w.services.manage.history(ASKER, ID, 0, 20))
      expect(history.at(-1)).toMatchObject({ what: { kind: 'released' }, by: { kind: 'system' } })
      expect(await w.store.kept(TENANT, HERE)).toMatchObject({
        value: [{ ref: { identity: '/docs' } }],
      })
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

  it('stays for another session that works in it, and goes when that one leaves or is archived', async () => {
    for (const leaves of [true, false]) {
      const w = await standing()
      w.ports.selected.set(THERE, ID)
      await w.tell(ID, THERE)
      w.ports.selected.set(HERE, null)
      await w.tell(null)
      expect([await w.life(), (await w.pass()).released]).toEqual(['awake', []])
      if (leaves) w.ports.selected.set(THERE, null)
      else w.ports.archived.add(THERE)
      await w.tell(null, THERE)
      expect(await w.life()).toBe('released')
    }
  })

  it('stays when its session comes back to it while it is being judged', async () => {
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

  it('stays awake for others while its own session is archived, and for a schedule that means to work in it', async () => {
    const w = await standing()
    w.ports.scheduled.set(ID, ['each morning'])
    archive(w)
    await w.tell(null)
    expect(await w.life()).toBe('awake')
    archive(w, false)
    w.ports.selected.set(HERE, null)
    await w.tell(null)
    expect(await w.life()).toBe('awake')
    w.ports.scheduled.clear()
    expect((await w.pass()).released).toEqual([ID])
  })

  it('is left as it is while who uses it, how its session stands or what is owed cannot be read, and is named', async () => {
    const away = async () => ({ kind: 'unavailable', reason: 'away' }) as const
    const blind = async (over: 'using' | 'stands' | 'intending') => {
      const w = await standing()
      w.ports.selected.set(HERE, null)
      const { consumers, schedules } = w.ports.ports()
      w.ports.over(
        over === 'intending'
          ? { schedules: { ...schedules!, intending: away } }
          : { consumers: { ...consumers!, [over]: away } },
      )
      const { unread, released } = await w.pass()
      expect(unread.some(({ drb, reason }) => drb === ID && reason.includes('away'))).toBe(true)
      expect([released, await w.life()]).toEqual([[], 'awake'])
    }
    for (const over of ['using', 'stands', 'intending'] as const) await blind(over)
  })

  it('goes with what its session left behind when that session is there no more', async () => {
    const w = await standing()
    w.ports.selected.set(HERE, null)
    w.ports.scheduled.set(ID, ['each morning'])
    await w.tell(null)
    expect(await w.store.keptFor(TENANT)).toEqual({ kind: 'read', value: [HERE] })
    await w.pass()
    expect(await w.store.keptFor(TENANT)).toEqual({ kind: 'read', value: [HERE] })
    w.ports.gone.add(HERE)
    w.ports.scheduled.clear()
    expect((await w.pass()).released).toEqual([ID])
    expect(await w.store.keptFor(TENANT)).toEqual({ kind: 'read', value: [] })
  })

  it('says in the release which call made through it had not ended, and stays when one is begun meanwhile', async () => {
    const w = await standing()
    const search = async () => {
      const input = { drb: ID, operation: 'site.search', input: { path: 'x' }, request: null }
      return (await w.services.operate.do(ASKER, AGENT, input as never)).kind
    }
    expect(await search()).toBe('done')
    w.ports.live.add('call-1')
    w.ports.selected.set(HERE, null)
    const { schedules } = w.ports.ports()
    const intending: typeof schedules = {
      async intending(tenant, drb) {
        w.ports.over({})
        await search()
        return schedules!.intending(tenant, drb)
      },
    }
    w.ports.over({ schedules: intending })
    expect((await w.pass()).released).toEqual([])
    expect((await w.pass()).released).toEqual([ID])
    const history = valueOf(await w.services.manage.history(ASKER, ID, 0, 20))
    expect(history.map(each => each.what)).toContainEqual({
      kind: 'unsettled-at-release',
      call: 'call-1',
    })
  })
})

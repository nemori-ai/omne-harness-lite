import type { Press } from '@omne-harness/im-contract'
import { describe, expect, it } from 'vitest'
import { ACCOUNT, createWorld, settled, TENANT } from './world.ts'

const standing = async (
  application: Awaited<ReturnType<ReturnType<typeof createWorld>['holds']>>['application'],
) => {
  const read = await application.accounts.list(TENANT)
  if (read.kind !== 'read') return read.kind
  return read.value.map(({ account, standing: now }) => `${account}: ${now?.state ?? 'none'}`)
}
const ask = {
  id: 'c1',
  session: 's',
  text: '数什么时候能给？',
  target: { person: 'li' },
} as const

describe('a tenant without an account', () => {
  it('costs nothing: no connection, no timer, not one read of the storage', async () => {
    const world = createWorld()
    const { application, lets } = await world.holds()
    expect(await application.exchanges.sessions(TENANT, 'work')).toEqual({
      kind: 'read',
      value: [],
    })
    expect(await application.accounts.list(TENANT)).toEqual({ kind: 'read', value: [] })
    await world.passes(3 * 86_400_000)
    expect([world.links.size, world.timers.size, world.state.inUse]).toEqual([0, 0, 0])
    expect(world.storage.counts).toEqual({ commits: 0, reads: 0 })
    await lets()
    expect(world.watchers.size).toBe(0)
  })
})

describe('an account', () => {
  it('is linked as soon as it is there, and let go as soon as it is not', async () => {
    const world = createWorld()
    const { application } = await world.holds()
    await world.changes([ACCOUNT])
    expect(await standing(application)).toEqual(['slack: linked'])
    expect(world.links.size).toBe(1)
    await world.changes([ACCOUNT])
    expect(world.state.checks).toBe(1)
    await world.changes([{ ...ACCOUNT, keys: { ...ACCOUNT.keys, botToken: 'z' } }])
    expect([world.state.checks, world.links.size]).toEqual([2, 1])
    await world.changes([])
    expect(world.links.size).toBe(0)
  })

  it('is linked anew where its platform is brought anew, and says which of what it needs is not there', async () => {
    const world = createWorld()
    const { application } = await world.holds([ACCOUNT])
    world.state.provider = { ...world.state.provider }
    await world.changes([ACCOUNT])
    expect([world.state.checks, world.links.size]).toEqual([2, 1])

    world.state.checked = { kind: 'fault', faults: [{ kind: 'key-missing', what: 'botToken' }] }
    await world.changes([{ ...ACCOUNT, person: '' }])
    const read = await application.accounts.list(TENANT)
    expect(read).toMatchObject({
      value: [
        {
          standing: {
            state: 'fault',
            faults: [
              { kind: 'key-missing', what: 'person' },
              { kind: 'key-missing', what: 'botToken' },
            ],
          },
        },
      ],
    })
    expect(await application.exchanges.send(TENANT, ask)).toEqual({
      kind: 'refused',
      reason: { kind: 'no-account' },
    })
    expect([world.links.size, world.state.sends]).toEqual([0, []])
  })

  it('goes on from where it was, whoever holds the tenant next', async () => {
    const world = createWorld()
    const { application, lets } = await world.holds([ACCOUNT])
    await application.exchanges.send(TENANT, ask)
    await world.hears('周四')
    await lets()
    expect([world.links.size, world.timers.size]).toEqual([0, 0])
    const next = await world.holds([ACCOUNT])
    expect(world.state.cursors).toEqual([null, 'here'])
    await world.passes(3_000)
    expect(world.said.map(({ session }) => session)).toEqual(['s'])
    await next.lets()
  })

  it('says what is wrong with it, and is tried again later, less and less often', async () => {
    const world = createWorld()
    const faults = [{ kind: 'key-refused', what: 'botToken' }] as const
    world.state.checked = { kind: 'fault', faults }
    const { application } = await world.holds([ACCOUNT])
    const read = await application.accounts.list(TENANT)
    expect(read).toMatchObject({ value: [{ standing: { state: 'fault', faults } }] })
    await world.passes(60_000)
    const early = world.state.checks
    await world.passes(3_600_000)
    expect(early).toBeGreaterThan(2)
    expect(world.state.checks - early).toBeLessThan(10)
    world.state.checked = { kind: 'ready', self: { id: 'bot', name: '助理', bot: 'b', team: null } }
    await world.passes(600_000)
    expect(await standing(application)).toEqual(['slack: linked'])
  })

  it('tells whoever looks at it how it stands: what is wrong stays told while it is tried again', async () => {
    const world = createWorld()
    const { application } = await world.holds()
    const seen: string[] = []
    let looking = Promise.resolve()
    world.shown.add(() => {
      looking = looking.then(async () => void seen.push(...(await standing(application))))
    })
    world.state.checked = { kind: 'fault', faults: [{ kind: 'key-refused', what: 'botToken' }] }
    await world.changes([ACCOUNT])
    await world.passes(3_600_000)
    await looking
    expect(seen.at(-1)).toBe('slack: fault')
    const before = seen.length
    await world.passes(3_600_000)
    world.state.checked = { kind: 'ready', self: { id: 'bot', name: '助理', bot: 'b', team: null } }
    await world.passes(3_600_000)
    await looking
    expect(seen.slice(before)).toEqual(['slack: linked'])
  })

  it('leaves no connection behind where it is let go of while it is being linked', async () => {
    const world = createWorld()
    let goes = (): void => {}
    world.state.checking = new Promise<void>(resolve => {
      goes = resolve
    })
    const { application, lets } = await world.holds([ACCOUNT])
    const letting = lets()
    goes()
    await letting
    await settled()
    expect([world.links.size, world.timers.size]).toEqual([0, 0])
    await application.close()
  })

  it('says what kept it from being linked, and that the name of the person is missing before all else', async () => {
    const world = createWorld()
    world.state.connects = 'no'
    const { application } = await world.holds([ACCOUNT])
    const faults = async () => {
      const read = await application.accounts.list(TENANT)
      return read.kind === 'read' ? read.value.flatMap(each => each.standing?.faults ?? []) : []
    }
    expect(await faults()).toEqual([{ kind: 'unreachable', what: null }])
    world.state.fault = { kind: 'key-refused', what: 'appToken' }
    await world.passes(60_000)
    expect(await faults()).toEqual([{ kind: 'key-refused', what: 'appToken' }])
    world.state.connects = 'yes'
    await world.passes(600_000)
    expect(await standing(application)).toEqual(['slack: linked'])
    await world.changes([{ ...ACCOUNT, person: '' }])
    expect(await faults()).toEqual([{ kind: 'key-missing', what: 'person' }])
    expect(world.links.size).toBe(0)
  })

  it('is asked which threads go on only once it is known where the last word to a group went', async () => {
    const world = createWorld()
    const { application } = await world.holds([ACCOUNT])
    const [link] = world.links
    world.state.answer = { kind: 'unknown', reason: 'no answer' }
    await application.exchanges.send(TENANT, { ...ask, target: { group: 'g' } })
    await expect(link?.goingOn()).rejects.toThrow('cannot be told yet')
    const alone = createWorld()
    const other = await alone.holds([ACCOUNT])
    await other.application.exchanges.send(TENANT, ask)
    expect(await [...alone.links][0]?.goingOn()).toEqual([
      { place: 'dm', topic: null, sent: ['m1'] },
    ])
  })

  it('stops the talks of a place the assistant is taken out of, and of no other', async () => {
    const world = createWorld()
    const { application } = await world.holds([ACCOUNT])
    await application.exchanges.send(TENANT, ask)
    const [link] = world.links
    const states = async () => {
      const mine = await application.exchanges.mine(TENANT, 's')
      return mine.kind === 'done' ? mine.value.map(({ state }) => state) : []
    }
    await link?.moved('dm', 'in')
    await link?.moved('elsewhere', 'out')
    expect(await states()).toEqual(['talking'])
    await link?.moved('dm', 'out')
    expect(await states()).toEqual(['stopped'])
  })

  it('is read again in a while where it cannot be read', async () => {
    const world = createWorld()
    world.state.readable = false
    const { application } = await world.holds([ACCOUNT])
    expect(world.links.size).toBe(0)
    world.state.readable = true
    await world.passes(60_000)
    expect(await standing(application)).toEqual(['slack: linked'])
  })

  it('answers a code in private, once, and knows who sent it by the platform and its workspace', async () => {
    const world = createWorld()
    const self = { id: 'bot', name: '助理', bot: 'b', team: 'T1' }
    world.state.checked = { kind: 'ready', self }
    const { application } = await world.holds([ACCOUNT])
    await world.hears('ACDE3467', { id: 'm1' })
    await world.hears('ACDE3467', { id: 'm1' })
    await settled()
    expect(world.state.bound).toEqual([{ platform: 'slack/T1', account: 'li' }])
    expect(world.state.sends).toEqual(['绑上了。'])
    const read = await application.accounts.list(TENANT)
    expect(read).toMatchObject({ value: [{ standing: { boundAs: 'slack/T1' } }] })
  })

  it('opens the desk of the person where they can be known, hands it what is pressed, and closes it with the account', async () => {
    const world = createWorld()
    const self = { id: 'bot', name: '助理', bot: 'b', team: 'T1' }
    world.state.checked = { kind: 'ready', self }
    world.state.asked = ['D1:7']
    await world.holds([ACCOUNT])
    expect(world.state.desks).toMatchObject([{ boundAs: 'slack/T1', use: { account: 'slack' } }])
    const [link] = world.links
    const press = { from: 'li', place: { id: 'D1', kind: 'private' }, on: 'D1:7', value: 'k:1' }
    await link?.pressed(press as Press)
    expect(world.state.presses).toEqual([press])
    expect(await link?.goingOn()).toEqual([{ place: null, topic: null, sent: ['D1:7'] }])
    await world.changes([])
    await settled()
    expect(world.state.desks).toEqual([])
  })

  it('takes nobody for the person on a platform a tenant brought, or on the account of the person', async () => {
    for (const how of ['tenant', 'person'] as const) {
      const world = createWorld()
      const { provider } = world.state
      if (how === 'tenant') world.state.ofDeployment = false
      else world.state.provider = { ...provider, about: { ...provider.about, speaksAs: 'person' } }
      const { application } = await world.holds([ACCOUNT])
      await world.hears('ACDE3467')
      await settled()
      expect(world.state.bound).toEqual([])
      expect(world.state.sends).toEqual([])
      expect(world.state.desks).toEqual([])
      const [link] = world.links
      await link?.pressed({} as Press)
      expect(world.state.presses).toEqual([])
      const read = await application.accounts.list(TENANT)
      expect(read).toMatchObject({ value: [{ standing: { boundAs: null } }] })
    }
  })

  it('of a platform that is asked is heard from where it was, said to be off while it does not answer, and goes on by itself', async () => {
    const world = createWorld()
    const { connect: _connect, ...rest } = world.state.provider
    const talk = ['早先说的']
    const from: (string | null)[] = []
    let answers = true
    world.state.provider = {
      ...rest,
      async pull({ cursor }) {
        if (!answers) throw new Error('no answer')
        from.push(cursor)
        const at = cursor === null ? talk.length : Number(cursor)
        const heard = talk.slice(at).map((text, nth) => ({
          id: `h${String(at + nth)}`,
          kind: 'said' as const,
          of: null,
          topic: null,
          quotes: null,
          addressed: 'no' as const,
          place: { id: 'dm', name: '小李', kind: 'private' as const },
          from: { id: 'li', name: '小李', kind: 'colleague' as const },
          text,
          files: [],
          at: '2027-01-01T01:00:00.000Z',
        }))
        return { heard, cursor: String(talk.length) }
      },
    }
    const { application, lets } = await world.holds([ACCOUNT])
    expect(await standing(application)).toEqual(['slack: linked'])
    await application.exchanges.send(TENANT, ask)
    talk.push('周四能给')
    await world.passes(10_000)
    await world.passes(120_000)
    expect(world.said.map(({ text }) => text)).toEqual([expect.stringContaining('周四能给')])

    answers = false
    await world.passes(10_000)
    expect(await standing(application)).toEqual(['slack: away'])
    talk.push('改到周五')
    answers = true
    await world.passes(600_000)
    expect(await standing(application)).toEqual(['slack: linked'])
    expect(world.said).toHaveLength(2)
    expect(world.said[1]?.text).toContain('改到周五')

    // What was said while nobody asked is there on the next start, and nothing before it.
    await lets()
    await application.close()
    talk.push('还是周四')
    const asked = from.length
    const next = await world.holds([ACCOUNT])
    await world.passes(120_000)
    expect(from[asked]).toBe('3')
    expect(world.said).toHaveLength(3)
    expect(world.said[2]?.text).toContain('还是周四')
    expect(JSON.stringify(world.said)).not.toContain('早先说的')
    await next.lets()
    expect(world.timers.size).toBe(0)
  })

  it('that is taken away still has what was heard on it handed over', async () => {
    const world = createWorld()
    const { application } = await world.holds([ACCOUNT])
    await application.exchanges.send(TENANT, ask)
    await world.hears('周四能给')
    await world.changes([])
    expect(world.links.size).toBe(0)
    await world.passes(10_000)
    expect(world.said.map(({ text }) => text).join()).toContain('周四能给')
  })

  it('is not used where two are of one platform, or where nobody brings the platform', async () => {
    const world = createWorld()
    const { application } = await world.holds([ACCOUNT, { ...ACCOUNT, account: 'other' }])
    expect(await standing(application)).toEqual(['slack: collides', 'other: collides'])
    expect(world.links.size).toBe(0)
    await world.changes([ACCOUNT])
    expect(await standing(application)).toEqual(['slack: linked'])
    world.state.placed = false
    await world.changes([ACCOUNT])
    expect(await standing(application)).toEqual(['slack: fault'])
    expect(world.links.size).toBe(0)
  })

  it('that hears nothing for a while tells the person once, and not where it comes back in time', async () => {
    const world = createWorld()
    await world.holds([ACCOUNT])
    const [link] = world.links
    link?.state('away')
    await world.passes(60_000)
    link?.state('linked')
    await world.passes(3_600_000)
    expect(world.told).toEqual([])
    link?.state('away')
    await world.passes(3_600_000)
    expect(world.told.map(({ kind, place }) => [kind, place])).toEqual([['not-hearing', 'Slack']])
  })

  it('whose key was taken back is let go, told of, and tried again', async () => {
    const world = createWorld()
    const { application } = await world.holds([ACCOUNT])
    world.state.checked = { kind: 'fault', faults: [{ kind: 'key-refused', what: 'appToken' }] }
    const [link] = world.links
    link?.lost({ kind: 'key-refused', what: 'appToken' })
    await settled()
    expect(world.links.size).toBe(0)
    expect(await standing(application)).toEqual(['slack: fault'])
    await world.passes(3_600_000)
    expect(world.told.map(({ kind }) => kind)).toEqual(['not-hearing'])
  })
})

describe('the end of the provider', () => {
  it('lets what is being sent have its ending, hears no more, and answers that it is away', async () => {
    const world = createWorld()
    const { application } = await world.holds([ACCOUNT])
    const sending = application.exchanges.send(TENANT, ask)
    await application.close()
    expect(await sending).toMatchObject({ kind: 'done', value: { fate: 'sent' } })
    expect([world.links.size, world.timers.size, world.watchers.size]).toEqual([0, 0, 0])
    expect(await application.exchanges.send(TENANT, { ...ask, id: 'c2' })).toEqual({
      kind: 'unavailable',
    })
    expect(world.errors).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import type { Actor, Asker, DrbId } from '@omne-harness/drb-contract'
import { TENANT, caller, dir, domain, member } from './world.ts'

const SYSTEM: Actor = { kind: 'system', component: 'drb.idle-check' }
const ASKER: Asker = { tenant: TENANT, principal: 'principal-1' }

async function asleep() {
  const d = domain()
  const a = caller(d)
  const id = (await a.make('poster', [member('files', dir('/drafts'))], { use: true })) as DrbId
  const slept = await d.services.close.sleep(ASKER, SYSTEM, id)
  expect(slept.kind).toEqual('done')
  return { d, a, id }
}

const lastOf = async (d: ReturnType<typeof domain>, id: DrbId) => {
  const read = await d.services.manage.history(ASKER, id, 0, 50)
  if (read.kind !== 'done') throw new Error(JSON.stringify(read))
  const last = read.value.at(-1)
  return [last?.what.kind, last?.by]
}

const AGENT = { kind: 'agent', principal: 'agent-1', consumer: 'session-1' }

describe('a sleeping DRB the agent uses again', () => {
  it('wakes as that agent before show answers, and show answers it awake', async () => {
    const { d, a, id } = await asleep()
    const { value } = await a.ok('show')
    expect(value.state).toEqual('awake')
    const read = await d.services.manage.history(ASKER, id, 0, 50)
    if (read.kind !== 'done') throw new Error(JSON.stringify(read))
    expect(read.value.slice(-2).map(entry => [entry.what, entry.by])).toEqual([
      [{ kind: 'woke', revision: 1 }, AGENT],
      [
        {
          kind: 'checked',
          members: [
            {
              member: 'm1',
              role: 'files',
              verified: false,
              note: 'its kind does not say whether it checked',
            },
          ],
        },
        AGENT,
      ],
    ])
  })

  it.each([
    ['show', (id: DrbId) => ({ drb: id })],
    ['do', (id: DrbId) => ({ drb: id, operation: 'files.search', input: { path: 'x' } })],
    ['use', (id: DrbId) => ({ drb: id })],
    ['adjust', (id: DrbId) => ({ drb: id, revision: 1, title: 'two' })],
    ['subscribe', (id: DrbId) => ({ drb: id })],
    ['unsubscribe', (id: DrbId) => ({ drb: id })],
    ['handoff', (id: DrbId) => ({ drb: id, to: 'session-2', message: 'go on', request: 'h1' })],
    ['history', (id: DrbId) => ({ drb: id })],
    ['impact', (id: DrbId) => ({ drb: id, action: 'release' })],
  ])('wakes before %s', async (command, params) => {
    const { d, a, id } = await asleep()
    await a.run(command, params(id))
    const read = await d.services.manage.history(ASKER, id, 0, 50)
    if (read.kind !== 'done') throw new Error(JSON.stringify(read))
    expect(read.value.map(entry => [entry.what.kind, entry.by.kind]).slice(2, 4)).toEqual([
      ['slept', 'system'],
      ['woke', 'agent'],
    ])
  })

  it('does not wake when the call reaches no DRB: none named and none selected, or the selection cannot be read', async () => {
    const d = domain()
    const woken: unknown[] = []
    const close = d.services.close
    const services = {
      ...d.services,
      close: {
        ...close,
        wake: (asker: Asker, by: Actor, id: DrbId) => {
          woken.push(id)
          return close.wake(asker, by, id)
        },
      },
    }
    const none = caller(d, { services: () => services })
    const unreadable = caller(d, {
      services: () => services,
      selected: async () => ({ kind: 'unavailable', reason: 'the session is away' }),
    })
    await none.run('show')
    await unreadable.run('show')
    const id = (await none.make('poster', [member('files', dir('/drafts'))])) as DrbId
    expect((await d.services.close.sleep(ASKER, SYSTEM, id)).kind).toEqual('done')
    await none.run('show', { drb: id })
    expect(woken).toEqual([id])
  })

  it('does not wake a DRB it only finds, and leaves an awake one as it is', async () => {
    const { d, a, id } = await asleep()
    await a.ok('find')
    expect(await lastOf(d, id)).toEqual(['slept', SYSTEM])
    await a.ok('show')
    await a.ok('show')
    const read = await d.services.manage.history(ASKER, id, 0, 50)
    expect(read.kind === 'done' && read.value.map(entry => entry.what.kind)).toEqual([
      'created',
      'used',
      'slept',
      'woke',
      'checked',
    ])
  })
})

import { describe, expect, it } from 'vitest'
import type { Actor, DrbId } from '@omne-harness/drb-contract'
import { TENANT, caller, dir, domain, member } from './world.ts'

const SYSTEM: Actor = { kind: 'system', component: 'drb.idle-check' }
const ASKER = { tenant: TENANT, principal: 'principal-1' }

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
    expect(await lastOf(d, id)).toEqual(['woke', AGENT])
  })

  it.each([
    ['do', (id: DrbId) => ({ drb: id, operation: 'files.search', input: { path: 'x' } })],
    ['history', (id: DrbId) => ({ drb: id })],
    ['subscribe', (id: DrbId) => ({ drb: id })],
  ])('wakes before %s', async (command, params) => {
    const { d, a, id } = await asleep()
    await a.ok(command, params(id))
    const read = await d.services.manage.history(ASKER, id, 0, 50)
    if (read.kind !== 'done') throw new Error(JSON.stringify(read))
    expect(read.value.map(entry => [entry.what.kind, entry.by.kind]).slice(2, 4)).toEqual([
      ['slept', 'system'],
      ['woke', 'agent'],
    ])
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
    ])
  })
})

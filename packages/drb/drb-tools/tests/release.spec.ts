import { describe, expect, it } from 'vitest'
import { attachDrbReleaseSource, describeClosing, type DrbArguments } from '@omne-harness/drb-tools'
import {
  DEFAULT_RELEASE_DETAIL_POLICY,
  judgeReleaseDescription,
} from '@omne-harness/tool-contract/provider'
import { checkReleaseDescription } from '@omne-harness/tool-contract/testing'
import { SESSION, author, caller, dir, domain, member, type Domain } from './world.ts'

const tool = author()

it('the release card is described for release and delete alone', () => {
  const describing = tool.registration.operations
    .filter(([, slot]) => slot.describeRelease !== null)
    .map(([name]) => name)
  expect(describing.sort()).toEqual(['delete', 'release'])
})

/** The rows of the card, read three times over the same state: the same each time and the state unchanged. */
async function described(d: Domain, command: 'release' | 'delete', params: unknown) {
  const decoded = tool.decode(command, params)
  if ('failure' in decoded) throw new Error(JSON.stringify(decoded.failure))
  const signal = new AbortController().signal
  const detach = attachDrbReleaseSource(signal, caller(d).source)
  const checked = await checkReleaseDescription(
    describeClosing,
    {
      principal: 'principal-1',
      tenant: { tenant: 'as the call names it, not as DRB does' } as never,
      arguments: decoded.ok as DrbArguments,
      signal,
    },
    { state: async () => [d.store.commits(), [...d.ports.selected], d.ports.calls.length] },
  )
  detach()
  if ('failure' in checked) throw new Error(checked.failure)
  expect(
    judgeReleaseDescription(checked.ok, undefined, DEFAULT_RELEASE_DETAIL_POLICY),
  ).toHaveProperty('ok')
  return checked.ok.rows
}

async function inUse() {
  const d = domain()
  const a = caller(d)
  const id = await a.make('poster', [member('files', dir('/drafts'))], { use: true })
  await a.ok('subscribe')
  const basis = (await a.ok('impact', { drb: id, action: 'release' })).value.basis as string
  return { d, a, id, basis }
}

const STAYS = ['成员本身：它们指向的东西不动', '各会话的记录，以及经它发出的调用的结局']

const CARRIES =
  '它还在用：删除带上释放的后果，下面这些会话不能再用它，订了它的收到已释放；它的说明与记录也没有了'

describe('what a release or a delete would end, shown on its card', () => {
  it('says a delete of a released one only takes away what it says and its record', async () => {
    const { d, a, id, basis } = await inUse()
    await a.ok('release', { drb: id, basis })
    const deleting = (await a.ok('impact', { drb: id, action: 'delete' })).value.basis as string
    expect((await described(d, 'delete', { drb: id, basis: deleting }))[2]).toEqual({
      label: '后果',
      value: '它已释放：只去掉它的说明与记录',
    })
  })

  it('names the sessions, the subscribers, the unsettled calls and what stays, on the current basis', async () => {
    const { d, id, basis } = await inUse()
    expect(await described(d, 'release', { drb: id, basis })).toEqual([
      { label: '要做的', value: '释放 DRB' },
      { label: 'DRB', value: id },
      { label: '受影响的会话', value: [SESSION] },
      { label: '订阅者', value: [SESSION] },
      { label: '打算用它的日程', value: '没有' },
      { label: '没收场的操作', value: '没有' },
      { label: '留下的', value: [...STAYS].sort() },
      { label: '依据', value: '与现在的影响一致' },
    ])
  })

  it('says the basis is out of date when the impact changed since', async () => {
    const { d, a, id, basis } = await inUse()
    d.ports.live.add('call-1')
    await a.ok('do', { operation: 'files.write', input: { path: 'a' } })
    const rows = await described(d, 'release', { drb: id, basis })
    expect(rows).toContainEqual({ label: '没收场的操作', value: ['call-1'] })
    expect(rows.at(-1)).toEqual({
      label: '依据',
      value: '已过期：影响变了，这次提交会被拒绝并给出新的依据',
    })
  })

  it('describes a delete the same way, and says so when the impact cannot be read', async () => {
    const { d, id } = await inUse()
    const deleting = (await caller(d).ok('impact', { drb: id, action: 'delete' })).value.basis
    const rows = await described(d, 'delete', { drb: id, basis: deleting })
    expect(rows[0]).toEqual({ label: '要做的', value: '删除 DRB' })
    expect(rows[2]).toEqual({ label: '后果', value: CARRIES })
    const consumers = d.ports.ports().consumers
    if (consumers !== undefined)
      consumers.using = async () => ({ kind: 'unavailable', reason: 'the directory is down' })
    expect(await described(d, 'delete', { drb: id, basis: deleting })).toEqual([
      { label: '要做的', value: '删除 DRB' },
      { label: 'DRB', value: id },
      { label: '影响', value: '现在读不到：the directory is down' },
    ])
  })
})

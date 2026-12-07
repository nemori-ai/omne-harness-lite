import { describe, expect, it } from 'vitest'
import { caller, dir, domain, member } from './world.ts'

const drafts = member('files', dir('/drafts'))
const input = { title: 'poster', purpose: 'p', scope: '', members: [drafts], request: 'k1' }

describe('a limit met through the tool is told by the domain: the limit, what was given and what to do next', () => {
  it('a title too long, on create and on adjust', async () => {
    const a = caller(domain())
    const long = {
      kind: 'invalid',
      reason:
        'refused too-long: the title has 121 characters; it holds at most 120. Next: shorten the title; what does not fit goes in the purpose.',
    }
    expect(await a.failure('create', { ...input, title: 'x'.repeat(121) })).toEqual(long)
    const id = await a.make('poster', [drafts])
    expect(await a.failure('adjust', { drb: id, revision: 1, title: 'x'.repeat(121) })).toEqual({
      ...long,
      reason: `${long.reason} Detail: {"current":1}`,
    })
  })

  it('more members than a DRB holds', async () => {
    const a = caller(domain())
    const members = Array.from({ length: 65 }, (_, at) => member(`m${String(at)}`, dir('/drafts')))
    expect(await a.failure('create', { ...input, members })).toEqual({
      kind: 'invalid',
      reason:
        'refused too-many-members: a DRB holds at most 64 members; this would be 65. Next: put some of them into a DRB of their own and hold that DRB as one member.',
    })
  })
})

describe('a read that leaves something out says so', () => {
  it('find tells that more DRBs match than it gives', async () => {
    const a = caller(domain())
    for (const title of ['a', 'b', 'c']) await a.make(title, [drafts])
    const two = (await a.ok('find', { limit: 2 })).value
    expect([two.drbs.length, two.more]).toEqual([2, true])
    const all = (await a.ok('find', { limit: 3 })).value
    expect([all.drbs.length, all.more]).toEqual([3, false])
  })

  it('history tells that entries are left, and reads on from after', async () => {
    const a = caller(domain())
    const id = await a.make('poster', [drafts], { use: true })
    for (const message of ['one', 'two', 'three']) await a.ok('note', { message })
    const first = (await a.ok('history', { limit: 2 })).value
    expect([first.records.length, first.more, first.after]).toEqual([2, true, 2])
    const rest = (await a.ok('history', { after: first.after, limit: 10 })).value
    expect([rest.records.map((each: any) => each.seq), rest.more]).toEqual([[3, 4, 5], false])
    expect((await a.ok('show', { drb: id })).value.recorded).toBe(5)
  })
})

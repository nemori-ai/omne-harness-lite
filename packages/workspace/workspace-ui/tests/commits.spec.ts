import { describe, expect, it } from 'vitest'
import { commit, recheck, type Pending } from '../src/index.ts'

type Script = readonly (Readonly<{ outcome: string; body?: unknown }> | 'throw')[]

function clientOf(sent: Script, queried: Script = []) {
  const calls: [string, unknown][] = []
  const answer = (script: Script, at: number) => {
    const next = script[at]
    if (next === 'throw' || next === undefined) throw new Error('lost')
    return next
  }
  const handler = {
    get(_: unknown, name: string) {
      return async (body: unknown) => {
        calls.push([name, body])
        const asked = calls.filter(
          ([called]) => called.startsWith('query-') === name.startsWith('query-'),
        )
        return answer(name.startsWith('query-') ? queried : sent, asked.length - 1)
      }
    },
  }
  return { client: new Proxy({}, handler) as never, calls }
}

const REGISTER: Pending = {
  name: 'register',
  body: { tenant: 't' as never, operation: 'op-1', address: '/srv/blog' },
}
const GRANT: Pending = {
  name: 'grant-participation',
  body: { tenant: 't' as never, operation: 'op-2', workspace: 'wsp_blog', target: 'u' as never },
}
const REMOVE: Pending = { ...GRANT, name: 'remove' } as Pending

describe('a commit on a workspace and what a person is told', () => {
  it('says nothing when it did what was asked, each other answer in its tone and never a raw code, and asks for the list again only when something changed', async () => {
    type Case = [Pending, Readonly<{ outcome: string; body?: unknown }>, object]
    const cases: Case[] = [
      [
        REGISTER,
        { outcome: 'succeeded', body: {} },
        { text: null, tone: 'neutral', changed: true },
      ],
      [
        REGISTER,
        { outcome: 'no-change', body: {} },
        { text: '这个目录已经登记过了', tone: 'neutral', changed: true },
      ],
      [
        GRANT,
        { outcome: 'no-change', body: {} },
        { text: '对方已经是参与者了', tone: 'neutral', changed: true },
      ],
      [
        REMOVE,
        { outcome: 'no-change', body: {} },
        { text: '对方本来就不在这个工作区里', tone: 'neutral', changed: true },
      ],
      [
        REGISTER,
        { outcome: 'invalid', body: { reason: 'occupied' } },
        { text: '没有登记：这个目录已经属于另一个工作区', tone: 'danger', changed: false },
      ],
      [
        GRANT,
        { outcome: 'invalid', body: { reason: 'brand-new' } },
        { text: '没有授予成。', tone: 'danger', changed: false },
      ],
      [
        REMOVE,
        { outcome: 'conflict', body: {} },
        { text: '没有移除：刚好有别的改动，刷新之后再试', tone: 'danger', changed: false },
      ],
      [
        GRANT,
        { outcome: 'denied' },
        { text: '没有授予：没有权限', tone: 'danger', changed: false },
      ],
      [
        REMOVE,
        { outcome: 'basis-unavailable' },
        { text: '没有移除：服务暂时不可用，稍后再试', tone: 'caution', changed: false },
      ],
      [
        REGISTER,
        { outcome: 'protocol-rejected' },
        { text: '没有登记成。', tone: 'danger', changed: false },
      ],
    ]
    for (const [pending, answer, told] of cases) {
      const { client, calls } = clientOf([answer])
      expect(await commit(client, pending)).toEqual({ ...told, pending: null })
      expect(calls).toEqual([[pending.name, pending.body]])
    }
  })

  it('an end it does not learn is asked again with the same body, once', async () => {
    const done = clientOf([{ outcome: 'unknown' }], [{ outcome: 'succeeded', body: {} }])
    expect(await commit(done.client, GRANT)).toEqual({
      text: null,
      tone: 'neutral',
      changed: true,
      pending: null,
    })
    expect(done.calls).toEqual([
      ['grant-participation', GRANT.body],
      ['query-grant-participation', GRANT.body],
    ])
    const lost = clientOf(['throw'], [{ outcome: 'not-committed', body: {} }])
    expect(await commit(lost.client, REMOVE)).toEqual({
      text: '没有移除成。',
      tone: 'danger',
      changed: false,
      pending: null,
    })
    const still = clientOf([{ outcome: 'unknown' }], ['throw'])
    expect(await commit(still.client, REGISTER)).toEqual({
      text: '不知道登记成没有',
      tone: 'unknown',
      changed: false,
      pending: REGISTER,
    })
    expect(still.calls).toHaveLength(2)
  })

  it('what was sent and got no answer may have been done: it is asked for, not called a failure', async () => {
    const lost = clientOf([{ outcome: 'uncertain' }], [{ outcome: 'succeeded', body: {} }])
    expect(await commit(lost.client, GRANT)).toMatchObject({ text: null, changed: true })
    const unsent = clientOf([{ outcome: 'unavailable' }])
    expect(await commit(unsent.client, GRANT)).toMatchObject({ text: '没有授予：连不上服务' })
  })

  it('no room for one more copy says what is full', async () => {
    const back: Pending = {
      name: 'bring-back-copy',
      body: { ...GRANT.body, copy: 'wsc_1' } as never,
    }
    const told = async (body: unknown) =>
      (await commit(clientOf([{ outcome: 'limited', body }]).client, back)).text
    expect(await told({ what: 'copies', most: 12 })).toBe(
      '没有找回：没关的副本已经有 12 份，先丢弃用不着的',
    )
    expect(await told({ what: 'disk', missingBytes: 5 })).toContain('没有找回：磁盘满了')
  })

  it('asking again sends only the query, with the body kept', async () => {
    const { client, calls } = clientOf([], [{ outcome: 'basis-unavailable' }])
    expect(await recheck(client, REGISTER)).toMatchObject({ pending: REGISTER })
    expect(calls).toEqual([['query-register', REGISTER.body]])
  })
})

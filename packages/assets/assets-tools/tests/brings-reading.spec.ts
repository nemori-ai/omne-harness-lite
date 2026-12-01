import { describe, expect, it } from 'vitest'
import type { ChangeImpact } from '@omne-harness/assets'
import { ALICE, bound, id, json, world } from './world.ts'

type Told = Awaited<ReturnType<ChangeImpact['of']>>
const line = (mark: '+' | '-', of: string | null) =>
  ({ mark, of, point: 'notification.sources', key: 'feed', says: '→ in effect' }) as const
const telling = (...lines: ReturnType<typeof line>[]): Told => ({
  kind: 'changes',
  lines,
  loads: null,
  advice: null,
})
const DATA = { text: 'x' }
const refusal = (brings: string, actual: string, said: string) =>
  `brings is ${brings}, but this note brings ${said}. Send it again with brings ${actual}; nothing was changed.`

async function ask(told: Told | 'throws', command: 'publish' | 'enable', brings: string) {
  const asked: Parameters<ChangeImpact['of']>[0][] = []
  const w = world({
    impact: {
      async of(input) {
        asked.push(input)
        if (told === 'throws') throw new Error('not now')
        return told
      },
    },
  })
  const s = bound(w)
  await s.text('publish', { id: 'held', category: 'note', name: 'w', data: DATA })
  asked.length = 0
  const params = {
    id: 'op',
    category: 'note',
    name: 'w',
    ...(command === 'publish' ? { data: DATA } : {}),
    brings,
  }
  const answer = await s.run(command, params)
  return { asked, answer }
}

describe('a category that is not a plugin or an MCP endpoint brings a source when its impact puts one at notification.sources', () => {
  it.each(['publish', 'enable'] as const)(
    '%s: a new line of its own is a source',
    async command => {
      const { answer } = await ask(telling(line('+', null)), command, 'code')
      expect(answer).toEqual({
        failure: expect.objectContaining({
          kind: 'invalid',
          reason: refusal('code', 'source', 'a notification source'),
        }),
      })
    },
  )

  it.each([
    ['one taken away', line('-', null)],
    ['one that is not of this asset', line('+', 'other')],
  ] as const)('%s is not a source', async (_case, each) => {
    for (const command of ['publish', 'enable'] as const) {
      const { answer } = await ask(telling(each), command, 'data')
      expect('ok' in answer).toBe(true)
    }
  })

  it('an impact with no line brings only data, so brings data goes on', async () => {
    const { answer } = await ask(telling(), 'publish', 'data')
    expect('ok' in answer).toBe(true)
  })

  it('an impact that cannot be read is data for a note', async () => {
    const note = await ask('throws', 'publish', 'data')
    expect('ok' in note.answer).toBe(true)
  })
})

describe('what is asked of the impact', () => {
  it('a publish asks as a publish, with the content; an enable asks as an enable; both for the acting tenant', async () => {
    const published = await ask(telling(), 'publish', 'data')
    expect(published.asked).toEqual([
      {
        tenant: ALICE.tenant,
        capability: id('note', 'w'),
        change: 'publish',
        content: { kind: 'data', body: json(DATA) },
      },
    ])
    const enabled = await ask(telling(), 'enable', 'data')
    expect(enabled.asked).toEqual([
      { tenant: ALICE.tenant, capability: id('note', 'w'), change: 'enable' },
    ])
  })
})

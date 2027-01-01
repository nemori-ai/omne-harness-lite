import type { ImProvider, SendInput } from '@omne-harness/im-contract'
import { describe, expect, it } from 'vitest'
import { guestProvider } from '../src/guest.ts'

const ABOUT = {
  hearsUnaddressed: true,
  topics: true,
  history: false,
  startsTalks: true,
  speaksAs: 'assistant',
  maxChars: 2_000,
  carriesId: true,
}
const AT = '2027-01-01T08:00:00+08:00'
const WORD = {
  id: 'm1',
  place: { id: 'g', name: '华东', kind: 'group' },
  from: { id: 'u', name: '小李', kind: 'colleague' },
  addressed: 'yes',
  text: '在吗',
  at: AT,
}
function code(more: Record<string, unknown> = {}) {
  const asked: [string, Record<string, unknown>][] = []
  const answers: Record<string, unknown> = {
    check: { kind: 'ready', self: { id: 'bot', name: '小助理' } },
    pull: { heard: [WORD], cursor: 'c1' },
    send: { kind: 'sent', id: 'm2', place: 'g' },
    people: { kind: 'read', people: [], groups: [{ id: 'g', name: '华东', outside: false }] },
  }
  const part = (name: string) => async (input: Record<string, unknown>) => {
    asked.push([name, input])
    if (answers[name] instanceof Error) throw answers[name]
    return answers[name]
  }
  const made = {
    about: ABOUT,
    form: { title: '内部聊天', steps: [{ says: '在插件页填令牌' }] },
    ...Object.fromEntries(Object.keys(answers).map(name => [name, part(name)])),
    ...more,
  }
  return { made, asked, answers, part }
}
const ACCESS = {
  account: 'house',
  options: {},
  keys: { token: 'secret' },
  signal: new AbortController().signal,
}
const SEND: SendInput = {
  ...ACCESS,
  id: 'n1',
  text: '好',
  to: { place: null, person: 'u', topic: null },
}
const made = (given: unknown): ImProvider => guestProvider(given, 'the IM')

describe('a platform that a tenant brings', () => {
  it('is asked as the IM, and is handed neither a key nor anything that is no data', async () => {
    const { made: given, asked } = code()
    const provider = made(given)
    await provider.send(SEND)
    await provider.pull?.({ ...ACCESS, cursor: null })
    expect(asked).toEqual([
      [
        'send',
        { account: 'house', options: {}, id: 'n1', text: '好', to: SEND.to, principal: 'the IM' },
      ],
      ['pull', { account: 'house', options: {}, cursor: null, principal: 'the IM' }],
    ])
    expect(provider.form).toEqual({
      title: '内部聊天',
      keys: [],
      steps: [{ says: '在插件页填令牌', link: null }],
    })
  })

  it.each(['connect', 'card', 'recard'])('is not taken with %s, and is told why', name => {
    const given = { ...code().made, [name]: async () => ({}) }
    expect(() => made(given)).toThrow(new RegExp(`^${name}: a platform a tenant brings`, 'u'))
  })

  it('has no buttons, whatever it says of itself', () => {
    const { made: given } = code({ about: { ...ABOUT, buttons: true } })
    const provider = made(given)
    expect(provider.about.buttons).toBe(false)
    expect([provider.connect, provider.card, provider.recard]).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it.each([
    ['one platform', null],
    ['one platform', []],
    ['about.maxChars', { about: { ...ABOUT, maxChars: 0 } }],
    ['about', { about: { ...ABOUT, whatever: true } }],
    ['form.title', { form: {} }],
    ['form', { form: { title: 'x', keys: [{ item: 'token' }] } }],
    ['pull: a function', { pull: undefined }],
    ['send: a function', { send: 'x' }],
    ['history: it is there', { about: { ...ABOUT, history: true } }],
    ['history: it is there', { history: async () => ({}) }],
    ['reads: a platform has no such part', { reads: async () => ({}) }],
  ])('is refused, and says what of it is wrong: %s', (says, more) => {
    const given = more === null || Array.isArray(more) ? more : { ...code().made, ...more }
    expect(() => made(given)).toThrow(says)
  })
})

describe('what it answers', () => {
  it('is put in the one shape every platform has, with what it left out', async () => {
    const provider = made(code().made)
    expect(await provider.check(ACCESS)).toEqual({
      kind: 'ready',
      self: { id: 'bot', name: '小助理', bot: null, team: null },
    })
    expect(await provider.pull?.({ ...ACCESS, cursor: 'c0' })).toEqual({
      heard: [
        {
          ...WORD,
          kind: 'said',
          of: null,
          topic: null,
          quotes: null,
          files: [],
          at: '2027-01-01T00:00:00.000Z',
        },
      ],
      cursor: 'c1',
    })
    expect(await provider.send(SEND)).toEqual({ kind: 'sent', id: 'm2', place: 'g', topic: null })
    expect(await provider.people({ ...ACCESS, find: { name: '华' } })).toMatchObject({
      groups: [{ id: 'g', kind: 'group' }],
    })
  })

  it('leaves out of a page what cannot be read, tells of it, and cuts what people wrote too long', async () => {
    const { made: given, answers } = code()
    const wrong: string[] = []
    const provider = guestProvider(given, 'the IM', says => void wrong.push(says))
    const long = { ...WORD, id: 'm2', text: '长'.repeat(20_001) }
    const bare = { ...WORD, id: 'm4', text: null, from: { ...WORD.from, name: null } }
    answers.pull = { heard: [WORD, long, { ...WORD, id: 'm3', from: null }, bare], cursor: 'c2' }
    const page = await provider.pull?.({ ...ACCESS, cursor: 'c1' })
    expect(page?.cursor).toBe('c2')
    expect(page?.heard.map(({ id }) => id)).toEqual(['m1', 'm2', 'm4'])
    expect(page?.heard[1]?.text).toBe(`${'长'.repeat(20_000)}…[cut here]`)
    expect(page?.heard[2]).toMatchObject({ text: '', from: { name: '' } })
    expect(wrong).toEqual([expect.stringContaining('heard.2 is left out.from')])
  })

  it('is not taken where it gives no cursor: the next time it would begin anew, and lose what was said between', async () => {
    const { made: given, answers } = code()
    const wrong: string[] = []
    const provider = guestProvider(given, 'the IM', says => void wrong.push(says))
    answers.pull = { heard: [], cursor: null }
    await expect(provider.pull?.({ ...ACCESS, cursor: 'c1' })).rejects.toThrow('cursor')
    expect(wrong).toEqual([expect.stringContaining('what pull answered.cursor')])
  })

  it('finds the first of many, and no more than can be shown', async () => {
    const { made: given, answers } = code()
    const people = Array.from({ length: 300 }, (_, at) => ({
      id: `u${String(at)}`,
      name: 'x',
      outside: false,
    }))
    answers.people = { kind: 'read', people, groups: [] }
    const found = await made(given).people({ ...ACCESS, find: { group: 'g' } })
    expect(found.kind === 'read' && found.people).toHaveLength(200)
  })

  it.each([
    ['throws', new Error('boom')],
    ['says something else', { kind: 'sent' }],
    ['says nothing', undefined],
  ])(
    'is not believed where it %s: a message is then not known, and the rest did not come this time',
    async (_how, answer) => {
      const at = code({ about: { ...ABOUT, history: true } })
      const given = { ...at.made, find: at.part('find'), history: at.part('history') }
      for (const name of ['check', 'pull', 'send', 'people', 'find', 'history'])
        at.answers[name] = answer
      const provider = made(given)
      expect(await provider.send(SEND)).toMatchObject({ kind: 'unknown' })
      await expect(provider.find({ ...SEND, since: AT, byText: false })).rejects.toThrow()
      expect(await provider.people({ ...ACCESS, find: { id: 'u' } })).toMatchObject({
        kind: 'unavailable',
      })
      const place = { id: 'g', name: 'g', kind: 'group' } as const
      expect(
        await provider.history?.({ ...ACCESS, place, topic: null, before: null, limit: 10 }),
      ).toMatchObject({ kind: 'unavailable' })
      expect(await provider.check(ACCESS)).toMatchObject({
        kind: 'fault',
        faults: [{ kind: 'unreachable' }],
      })
      await expect(provider.pull?.({ ...ACCESS, cursor: null })).rejects.toThrow()
    },
  )

  it('cannot be looked for where the platform has no way to', async () => {
    const provider = made(code().made)
    expect(await provider.find({ ...SEND, since: AT, byText: true })).toEqual({ kind: 'cannot' })
  })
})

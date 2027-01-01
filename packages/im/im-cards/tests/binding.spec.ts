import { describe, expect, it } from 'vitest'
import type { Heard } from '@omne-harness/im-contract'
import { createPerson, type Bindings } from '../src/index.ts'

const who = { platform: 'slack/T1', account: 'U1' }
const heard = (text: string): Heard => ({
  id: 'm1',
  kind: 'said',
  of: null,
  place: { id: 'D1', name: '王宁', kind: 'private' },
  topic: null,
  quotes: null,
  from: { id: 'U1', name: '王宁', kind: 'colleague' },
  addressed: 'no',
  text,
  files: [],
  at: '2027-01-01T00:00:00.000Z',
})

function world() {
  const codes = new Map([['ACDE3467', 't']])
  const bound = new Map<string, string>()
  const state = { isAway: false }
  const bindings: Bindings = {
    async bind({ platform, account, code }) {
      if (state.isAway) return 'unavailable'
      const tenant = codes.get(code)
      if (tenant === undefined) return 'not-bound'
      codes.delete(code)
      bound.set(`${platform}/${account}`, tenant)
      return 'bound'
    },
    isOf: async (tenant, { platform, account }) =>
      state.isAway
        ? { kind: 'unavailable' }
        : { kind: 'read', value: bound.get(`${platform}/${account}`) === tenant },
    accountOf: async () => ({ kind: 'read', value: null }),
  }
  const person = createPerson(bindings)
  const sends = (text: string, tenant = 't') =>
    person.takes(tenant, 'binding', { account: 'a', who, heard: heard(text) })
  return { codes, bound, state, person, sends }
}

describe('a code in a private message', () => {
  it.each([
    ['ACDE3467', 'binding'],
    ['acde-3467', 'binding'],
    ['码是 ACDE3467', null],
    ['好的', null],
  ])('reads %j as %s', async (text, word) => {
    const { person } = world()
    expect(await person.readsAs('t', 'a', heard(text))).toEqual({ kind: 'read', value: word })
  })

  it('binds, and sent again says what stands instead of that it failed', async () => {
    const { sends, person } = world()
    expect(await sends('acde 3467')).toMatchObject({ value: expect.stringContaining('绑上了') })
    expect(await person.isThem('t', who)).toEqual({ kind: 'read', value: true })
    expect(await sends('ACDE3467')).toMatchObject({ value: expect.stringContaining('已经绑着') })
  })

  it('says one thing for every code that binds nothing, and does not say what was wrong', async () => {
    const { sends, codes } = world()
    const wrong = await sends('TTTT3333')
    codes.set('ACDE3467', 'somebody else')
    expect(await sends('ACDE3467')).toEqual(wrong)
    expect(wrong).toMatchObject({ value: expect.stringContaining('没绑上') })
  })

  it('has to come again while nobody can tell', async () => {
    const { sends, state, codes } = world()
    state.isAway = true
    expect(await sends('ACDE3467')).toEqual({ kind: 'unavailable' })
    expect(codes.size).toBe(1)
  })
})

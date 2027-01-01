import { describe, expect, it } from 'vitest'
import { createWorld, heard, THERE } from './world.ts'

const who = { platform: THERE, account: 'U1' }
function world() {
  const made = createWorld()
  made.codes.set('ACDE3467', { tenant: 't', late: false })
  return made
}

describe('a code in a private message', () => {
  it.each([
    ['ACDE3467', 'binding'],
    ['acde-3467', 'binding'],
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
    codes.set('ACDE3467', { tenant: 't', late: true })
    expect(await sends('ACDE3467')).toEqual(wrong)
    expect(wrong).toMatchObject({ value: expect.stringContaining('没绑上') })
  })

  it.each([
    ['in a group', '@助理 ACDE3467', { place: { id: 'C1', name: 'huadong', kind: 'group' } }],
    ['among other words', '码是acde-3467，收到没', {}],
  ] as const)('is void as soon as it was said %s', async (_where, text, more) => {
    const { person, codes, sends, state } = world()
    state.isAway = true
    expect(await person.readsAs('t', 'a', heard(text, more))).toEqual({ kind: 'unavailable' })
    state.isAway = false
    expect(await person.readsAs('t', 'a', heard(text, more))).toMatchObject({ value: 'spilt' })
    expect(codes.size).toBe(0)
    const given = { account: 'a', who, heard: heard(text, more) }
    expect(await person.takes('t', 'spilt', given)).toMatchObject({
      value: expect.stringContaining('作废'),
    })
    expect(await sends('ACDE3467')).toMatchObject({ value: expect.stringContaining('没绑上') })
    // Words that only look like one are words.
    expect(await person.readsAs('t', 'a', heard(text, more))).toMatchObject({ value: null })
  })

  it('binds from a message that was put right, and says so where another tenant of theirs asked for it', async () => {
    const { person, sends } = world()
    const edited = heard('ACDE3467', { kind: 'edited', of: 'm1' })
    expect(await person.readsAs('t', 'a', edited)).toMatchObject({ value: 'binding' })
    expect(await sends('ACDE3467', 'another')).toMatchObject({
      value: expect.stringContaining('要这个码的那一个身份'),
    })
  })

  it('has to come again while nobody can tell', async () => {
    const { sends, state, codes } = world()
    state.isAway = true
    expect(await sends('ACDE3467')).toEqual({ kind: 'unavailable' })
    expect(codes.size).toBe(1)
  })
})

import { writeJsonText } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import { world } from './support.ts'

const opened = async () => {
  const it_ = world()
  const { text } = await it_.call('open', { app: 'Notes' })
  const window = /window=(w\S+)/u.exec(text)![1]!
  const asks = { window, reason: 'Solve the check for humans' }
  const read = async () => (await it_.call('read', { app: 'Notes', window })).text
  const key = () => Object.keys(it_.account.sides)[0]!
  return { ...it_, window, asks, read, key }
}

const WITH_PERSON = 'the person has this window now'

describe('handoff', () => {
  it('gives a window to the person with a card that says which and what for, and refuses it meanwhile', async () => {
    const { call, asks, read, account, key } = await opened()
    const { card } = await call('handoff', asks)
    expect(JSON.parse(writeJsonText(card as never))).toEqual({
      questions: [
        expect.objectContaining({
          title: 'Solve the check for humans',
          description: expect.stringMatching(/Solve the check for humans.*30 分钟没人动这扇窗口/u),
          detail: {
            state: 'given',
            rows: [
              { label: '应用', value: 'Notes' },
              { label: '窗口', value: 'Plan' },
            ],
            typed: { kind: 'computer-window', value: JSON.stringify({ window: key() }) },
          },
          options: [
            expect.objectContaining({ id: 'o1', label: '交回' }),
            expect.objectContaining({ id: 'o2', label: '做不了' }),
          ],
        }),
      ],
    })
    expect(account.sides[key()]!.hold).toMatchObject({ holder: 'person', token: 'call-7' })
    expect(await read()).toContain(WITH_PERSON)
    expect((await call('handoff', asks)).text).toContain(WITH_PERSON)
  })

  it.each([
    ['o1', 'the person gave the window back'],
    ['o2', 'the person cannot do it; find another way'],
  ])('has it back with the answer %s, and has it looked at again', async (answers, said) => {
    const { call, asks, read, account, window } = await opened()
    const { text } = await call('handoff', asks, { answers })
    expect(text).toBe(
      `done Computer handoff window=${window}: ${said}. It may have changed: look at it before you act on it`,
    )
    const steps = [{ do: 'fill', on: `${window}:b`, text: 'Porto' }]
    expect((await call('act', { app: 'Notes', window, steps })).text).toContain(
      'what became of the last steps in this window is not known',
    )
    expect(await read()).toContain('Lisbon')
    expect(account.sides).toEqual({})
  })

  it.each([
    ['o1', 'done', 'the person gave the window back'],
    ['o2', 'cannot', 'the person cannot do it; find another way'],
  ] as const)('has it back from beside the window too, with %s', async (answers, did, said) => {
    const { call, asks, desktop, key, read } = await opened()
    const meanwhile = async () => {
      const window = key()
      await desktop.person.giveBack('mine', window, did)
      await desktop.person.replied('mine', { window, token: 'call-7', heard: true })
    }
    const { text } = await call('handoff', asks, { answers, meanwhile })
    expect(text).toMatch(/^done Computer handoff/u)
    expect(text).toContain(said)
    expect(await read()).toContain('Lisbon')
  })

  it('brings a card for a reason and a title of any length', async () => {
    const { call, asks, paper } = await opened()
    paper.apps[0]!.windows[0]!.title = '长'.repeat(900)
    const { card } = await call('handoff', { ...asks, reason: '🙂'.repeat(5000) })
    const { questions } = JSON.parse(writeJsonText(card as never))
    const { title, description, detail } = questions[0]
    expect([...title]).toHaveLength(256)
    expect([...description].length).toBeLessThan(4096)
    expect([...detail.rows[1]!.value]).toHaveLength(500)
  })

  it('stays with the person who took it over before the card was answered', async () => {
    const { call, asks, desktop, key, read } = await opened()
    const meanwhile = async () => {
      const at = key()
      await desktop.person.take('mine', at, null)
      await desktop.person.giveBack('mine', at, 'done')
      await desktop.person.take('mine', at, null)
    }
    const { text } = await call('handoff', asks, { answers: 'o1', meanwhile })
    expect(text).toContain('They have the window again, so it stays with them')
    expect(await read()).toContain(WITH_PERSON)
  })

  it('has it back by itself where nobody waits for the card any more, but not from one who took it over', async () => {
    const { call, asks, desktop, waits, key, read } = await opened()
    await call('handoff', asks)
    waits.now = 'unknown'
    expect(await read()).toContain(WITH_PERSON)
    waits.now = 'no'
    expect(await read()).toContain('Lisbon')

    waits.now = 'yes'
    await call('handoff', asks)
    await desktop.person.take('mine', key(), null)
    waits.now = 'no'
    expect(await read()).toContain(WITH_PERSON)
  })

  it('says so where nobody can be asked, or the window is gone', async () => {
    const { call, asks, account } = await opened()
    expect((await call('handoff', asks, { canAsk: false })).text).toMatch(
      /did not run: nobody can be asked here/u,
    )
    expect(account.sides).toEqual({})
    const none = await call('handoff', { ...asks, window: 'w9' })
    expect(none.text).toContain('this window is gone, or not one of this session')
  })
})

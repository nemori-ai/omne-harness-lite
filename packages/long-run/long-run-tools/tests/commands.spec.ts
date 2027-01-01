import { LINE } from '@omne-harness/long-run/testing'
import { describe, expect, it, vi } from 'vitest'
import { askedOf, picks, skips, textOf, world, writes } from './world.ts'

const ASKS = ['把合同录进台账', '总价写进合计.txt']
async function opened(asks = ASKS) {
  const made = world()
  made.says('把合同录进台账，总价写进合计.txt')
  await made.run('open', { why: '要干很久', asks })
  return made
}
const ask = (question = '按哪天算？') => ({
  ask: 'R1',
  for: { person: { question, options: ['签约日', '生效日'], ifNoAnswer: '按签约日算' } },
})

describe('open', () => {
  it('says what stands and that handoffs have no limit now, and does it once', async () => {
    const { run } = world()
    const first = textOf(await run('open', { why: '要干很久', asks: ASKS }))
    expect(first).toContain('Open. R1, R2 stand as you wrote them; handoffs are no longer limited.')
    expect(first).toContain('Open: 2 with you (R1, R2).')
    const again = textOf(await run('open', { why: '再来', asks: ['别的'] }))
    expect(again).toContain('It is open already')
  })

  it('says so when the organization keeps the limit', async () => {
    const { run, set } = world()
    set.lift = 'locked'
    expect(textOf(await run('open', { why: 'x', asks: ASKS }))).toContain('handoffs stay limited')
  })
})

describe('record', () => {
  it('tells what a new wording moved: the ask is with the agent, and what it said before', async () => {
    const { run, says, calls } = await opened()
    calls('look', ['合计.txt'])
    await run('done', {
      asks: [{ ask: 'R2', saw: '1,234', again: 'cat 合计.txt', calls: ['look'] }],
    })
    says('金额带千分位')
    const text = textOf(
      await run('record', { words: 'new', changes: [{ ask: 'R2', says: '总价带千分位' }] }),
    )
    expect(text).toBe(
      [
        'done LongRun record',
        'R2 is with you (wording 2): 总价带千分位',
        'Before, R2 said "总价写进合计.txt". Look again at what was written for that, and change R2 again if some of it is still wanted: it asks only what it says now.',
        'Open: 2 with you (R1, R2).',
      ].join('\n'),
    )
  })

  it('turns away a wording no word of the person calls for, and says where it goes', async () => {
    const { run } = await opened()
    const text = JSON.stringify(
      await run('record', { words: 'new', changes: [{ ask: 'R1', says: '已录到第 40 份' }] }),
    )
    expect(text).toContain('no word of theirs is named here for R1')
    expect(text).toContain('say how far the work is in next')
    expect(textOf(await run('show', { asks: ['R1'] }))).toContain('把合同录进台账')
  })

  it('that loosens or drops asks the person about each, with what stands beside what would', async () => {
    const { run, says } = await opened()
    says('合计不要了，台账大致录录就行')
    const asked = askedOf(
      await run('record', {
        words: 'new',
        drops: ['R2'],
        changes: [{ ask: 'R1', says: '台账大致录一遍', looser: true }],
      }),
    )
    expect(asked.cards.map(({ cardId, description }) => [cardId, description])).toEqual([
      ['R1', '原来要的：把合同录进台账\n\n改成：台账大致录一遍'],
      ['R2', expect.stringContaining('拿掉之后，不再做，也不再核')],
    ])
    expect(textOf(await run('show', {}))).toContain('2 with the person (R1, R2)')
    const text = textOf(
      await asked.answer({
        kind: 'answer',
        value: {
          answers: [
            { cardId: 'R1', kind: 'selection', optionId: 'keep' },
            { cardId: 'R2', kind: 'selection', optionId: 'let' },
          ],
        },
      }),
    )
    expect(text).toContain('R1: the person keeps it as it was.\nR2: the person let it be so.')
    expect(text).toContain('R2 is dropped.\nOpen: 1 with you (R1).')
  })

  it('closed or not answered leaves what was asked as it stood', async () => {
    const { run, says } = await opened()
    says('合计不要了')
    const asked = askedOf(await run('record', { words: 'new', drops: ['R2'] }))
    expect(asked.closed).toContain('R2 came back to you as it stood')
    expect(textOf(await asked.answer({ kind: 'declined' } as never))).toContain(
      'keeps it as it was',
    )
  })
})

describe('what holds from now on', () => {
  it('is written as such, stands on its own, and is not taken as done', async () => {
    const { run, says } = await opened()
    says('每录完一份跟我说一声')
    const wrote = textOf(await run('record', { words: 'new', rules: ['每录完一份说一声'] }))
    expect(wrote).toContain('R3 holds from now on: 每录完一份说一声')
    expect(wrote).toContain('Open: 2 with you (R1, R2).')
    const shown = textOf(await run('show', {}))
    expect(shown).toContain('Holds for all the work:\n  R3 每录完一份说一声')
    const refused = JSON.stringify(
      await run('done', { asks: [{ ask: 'R3', saw: '说了', again: null, calls: [] }] }),
    )
    expect(refused).toContain('R3 holds for all the work: it is never done')
  })

  it('can stand from the first word on', async () => {
    const { run } = world()
    await run('open', { why: '要干很久', asks: ['录进台账'], rules: ['R2: 每份说一声'] })
    expect(textOf(await run('show', { asks: ['R2'] }))).toContain('R2 (wording 1): 每份说一声')
  })
})

describe('done', () => {
  it('is not taken on a call made before the ask said what it says, and names the way', async () => {
    const { run, says, calls } = await opened()
    calls('early', ['合计.txt'])
    says('带千分位')
    await run('record', { words: 'new', changes: [{ ask: 'R2', says: '总价带千分位' }] })
    const proof = { ask: 'R2', saw: '1,234', again: 'cat 合计.txt', calls: ['early'] }
    expect(await run('done', { asks: [proof] })).toEqual({
      failure: {
        kind: 'closed',
        why: 'early ran before R2 came to say what it says now',
        instead: 'look again now, then say so with the id of that call',
      },
    })
    calls('now', ['合计.txt'])
    expect(textOf(await run('done', { asks: [{ ...proof, calls: ['now'] }] }))).toContain(
      'R2 met.\nOpen: 1 with you (R1).',
    )
  })

  it('keeps apart what nobody can look at again', async () => {
    const { run } = await opened()
    const text = textOf(
      await run('done', { asks: [{ ask: 'R1', saw: '财务口头答应了', again: null, calls: [] }] }),
    )
    expect(text).toContain(
      'R1 taken as done, listed for the person as something nobody can look at',
    )
    expect(textOf(await run('show', {}))).toContain('Taken as done, nobody can look again:\n  R1')
  })
})

describe('wait', () => {
  it('puts the question on a card that names the ask, and comes back with the choice', async () => {
    const { run } = await opened()
    const asked = askedOf(await run('wait', ask()))
    expect(asked.cards).toMatchObject([
      {
        cardId: 'R1',
        title: '按哪天算？',
        description: '关系到这一条：把合同录进台账',
        declineConsequence: '按签约日算',
        options: [{ label: '签约日' }, { label: '生效日' }],
      },
    ])
    expect(textOf(await asked.answer(picks('R1', 'choice-2')))).toContain(
      'R1: the person answered: 生效日\nR1 is with you: 把合同录进台账',
    )
  })

  it('comes back with their own words, or with what was to happen without an answer', async () => {
    const said = askedOf(await (await opened()).run('wait', ask()))
    expect(textOf(await said.answer(writes('R1', '都不是，按到账日')))).toContain(
      'the person answered: 都不是，按到账日',
    )
    const skipped = askedOf(await (await opened()).run('wait', ask()))
    expect(textOf(await skipped.answer(skips('R1')))).toContain(
      'They did not answer. You said what you would then do: 按签约日算',
    )
  })

  it('is refused while the person is asked already, and taken back with null', async () => {
    const { run, stopped } = await opened()
    askedOf(await run('wait', ask()))
    expect(await run('wait', ask('再问一遍？'))).toMatchObject({
      failure: { kind: 'closed', why: 'the person is being asked about R1' },
    })
    expect(textOf(await run('wait', { ask: 'R1', for: null }))).toContain('Open: 2 with you')
    expect(stopped).toEqual(['ref-call-2'])
  })

  it.each([
    [{ until: '2027-01-01T09:00:00+08:00' }, 'R1 waits for 2027-01-01T09:00:00+08:00.'],
    [{ event: '财务放行' }, 'R1 waits for 财务放行.'],
  ])('for %j needs no card', async (what, line) => {
    const { run } = await opened()
    const text = textOf(await run('wait', { ask: 'R1', for: what }))
    expect(text).toContain(`${line}\nOpen: 1 with you (R2); 1 waiting (R1).`)
  })

  it('where nobody attends says there is no one to ask', async () => {
    const { run, set } = await opened()
    set.kind = 'unattended'
    expect(await run('wait', ask())).toMatchObject({
      failure: { why: expect.stringContaining('no one to ask') },
    })
  })
})

describe('show', () => {
  it('gives an ask in full: the words, how it came back, what to do next', async () => {
    const { run, calls, says } = await opened()
    calls('look', ['合计.txt'])
    await run('done', {
      asks: [{ ask: 'R2', saw: '1,234', again: 'cat 合计.txt', calls: ['look'] }],
    })
    says('再看看')
    await run('record', {
      words: 'new',
      aside: '催了一句',
      next: [{ ask: 'R1', says: '从 HT015 起；作废的 desk.py 读不了' }],
    })
    const text = textOf(await run('show', { asks: ['R1', 'R2', 'R9'] }))
    expect(text).toContain('next: 从 HT015 起；作废的 desk.py 读不了')
    expect(text).toContain('saw: 1,234\n  look again: cat 合计.txt')
    expect(text).toContain('Not in the book: R9.')
  })
})

it('show gives the words in full where it is given their numbers, and says to write the asks down where there are none', async () => {
  const { run, says, longRuns, caller } = world()
  const long = `把首页弄快\n${'慢的地方都列出来 '.repeat(40)}没叫你动手就先别动手`
  says(long)
  await longRuns.open(caller, { session: LINE, operation: 'by-person', call: null, asks: [] })
  const text = textOf(await run('show', { asks: ['W1'] }))
  expect(text).toContain(`W1: ${long}`)
  expect(text).toContain('What they want is not written down yet.')
  await run('record', { words: 'new', asks: ['首页快'] })
  const mixed = textOf(await run('show', { asks: ['W1', 'R1'] }))
  expect(mixed).toMatch(/^done LongRun show\nR1 /u)
  expect(mixed).toContain('Has an outcome, or is not in the book: W1.')
  expect(textOf(await run('show', {}))).not.toContain('not written down yet')
})

describe('a note of what is next', () => {
  it('says the ask is still with the agent, and says nothing of one that is not', async () => {
    const { run, says } = await opened()
    await run('wait', { ask: 'R2', for: { event: '稿子来了' } })
    says('等翻译稿')
    const noted = textOf(
      await run('record', {
        words: 'new',
        aside: '在等',
        next: [
          { ask: 'R1', says: '稿子到了再做' },
          { ask: 'R2', says: '到了再合' },
        ],
      }),
    )
    expect(noted).toContain('R1 is still with you: nobody was asked and nothing is waited for.')
    says('知道了')
    const waits = { words: 'new', aside: '好', next: [{ ask: 'R2', says: '合完再看' }] }
    expect(textOf(await run('record', waits))).not.toContain('still with you')
  })
})

describe('a call that cannot be served', () => {
  it('without a book is told to ask for one first', async () => {
    expect(await world().run('show', {})).toMatchObject({
      failure: { kind: 'needs', first: 'ask for one with LongRun open' },
    })
  })

  it('names what is wrong in the arguments, and the numbers there are', async () => {
    const { run } = await opened()
    expect(await run('record', { words: 'new' })).toMatchObject({ failure: { kind: 'invalid' } })
    expect(await run('wait', { ask: 'R7', for: null })).toEqual({
      failure: {
        kind: 'invalid',
        problems: [{ at: 'ask', got: 'R7', takes: 'one in the book: R1, R2' }],
      },
    })
    expect(
      await run('done', { asks: [{ ask: 'one', saw: 'x', again: null, calls: [] }] }),
    ).toMatchObject({
      failure: { kind: 'invalid', reason: 'arguments' },
    })
  })

  it('whose write the store refused says why, and when asking again does not help', async () => {
    const { run, store } = await opened()
    const write = vi.spyOn(store, 'write')
    const event = { ask: 'R1', for: { event: 'x' } }
    for (const [lasting, what] of [
      [true, 'the book was not written: command_limit: 9 > 8; asking again does not help'],
      [false, 'the book was not written: command_limit: 9 > 8'],
    ] as const) {
      const said = 'command_limit: 9 > 8'
      write.mockResolvedValueOnce({ kind: 'rolled-back', said, lasting })
      expect(await run('wait', event)).toEqual({ failure: { kind: 'fault', what, effect: 'none' } })
    }
    store.readable(false)
    expect(await run('wait', event)).toMatchObject({
      failure: { kind: 'fault', what: 'the book cannot be read or written now' },
    })
  })

  it('whose write is not known may be sent again', async () => {
    const { run, store } = await opened()
    store.failNext('unknown-before-commit')
    expect(await run('wait', { ask: 'R1', for: { event: 'x' } })).toMatchObject({
      failure: { kind: 'resend' },
    })
  })
})

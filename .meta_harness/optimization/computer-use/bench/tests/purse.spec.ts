import { describe, expect, it } from 'vitest'
import { costIn, Purse, usageIn } from '../src/purse.ts'

describe('the money of a series of runs', () => {
  it('lets nothing through that could take it over its limit, also while others are under way', () => {
    const purse = new Purse(1)
    const [one, two] = [purse.take('a', 0.5), purse.take('b', 0.5)]
    expect(purse.take('c', 0.01)).toBeNull()
    purse.settle(one!, 0.1)
    expect(purse.counted).toBeCloseTo(0.1)
    expect(purse.take('c', 0.5)).toBeNull()
    expect(purse.take('c', 0.4)).not.toBeNull()
    purse.settle(two!, 0.5)
    expect(purse.take('d', 0.1)).toBeNull()
  })

  it('counts the most it could have been where nobody told the cost, and says so', () => {
    const purse = new Purse(1)
    expect(purse.settle(purse.take('a', 0.6)!, null)).toEqual({
      run: 'a',
      cost: null,
      counted: 0.6,
    })
    expect(purse.settle(purse.take('b', 0.4)!, 0)).toEqual({ run: 'b', cost: 0, counted: 0 })
    expect(purse.counted).toBe(0.6)
  })

  it('goes on from what was spent before', () => {
    expect(
      new Purse(1, [
        { run: 'a', counted: 0.7 },
        { run: 'a', counted: 0.2 },
      ]).take('a', 0.2),
    ).toBeNull()
  })

  it('holds every run to a limit of its own, also over what it spent before and has under way', () => {
    const purse = new Purse(10, [{ run: 'a', counted: 0.4 }], 1)
    expect(purse.take('a', 0.5)).not.toBeNull()
    expect(purse.take('a', 0.2)).toBeNull()
    const other = purse.take('b', 0.5)!
    purse.settle(other, 0.6)
    expect(purse.take('b', 0.5)).toBeNull()
    expect(purse.take('c', 1)).not.toBeNull()
  })

  it('takes no request twice, and none without a price', () => {
    const purse = new Purse(1)
    const ticket = purse.take('a', 0.1)!
    purse.settle(ticket, 0)
    expect(() => purse.settle(ticket, 0)).toThrow('once')
    expect(() => purse.take('a', 0)).toThrow('cost something')
    expect(() => new Purse(Number.NaN)).toThrow('limit')
  })
})

describe('what an answer says that it cost', () => {
  const line = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`
  it.each([
    ['one body', JSON.stringify({ usage: { cost: 0.02 } }), 0.02],
    [
      'a stream',
      `: keep-alive\n\n${line({ choices: [] })}${line({ usage: { cost: 0.03 } })}data: [DONE]\n`,
      0.03,
    ],
    ['an event of messages', line({ message: { usage: { cost: 0.01 } } }), 0.01],
    ['the end of responses', line({ response: { usage: { cost: 0.04 } } }), 0.04],
    ['nothing of it', line({ usage: { prompt_tokens: 3 } }), null],
    ['no number', JSON.stringify({ usage: { cost: '1' } }), null],
    ['less than nothing', JSON.stringify({ usage: { cost: -1 } }), null],
    ['a broken body', '{"usage":', null],
    ['no body', '', null],
  ])('%s', (_name, body, cost) => {
    expect(costIn(body)).toBe(cost)
  })
  it('is what was told last', () => {
    const body = line({ usage: { cost: 0.01, prompt_tokens: 5 } }) + line({ usage: { cost: 0.02 } })
    expect(usageIn(body)).toEqual({ cost: 0.02, prompt_tokens: 5 })
  })
})

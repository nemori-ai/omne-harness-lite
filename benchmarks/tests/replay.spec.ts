import { describe, expect, it } from 'vitest'
import {
  allocated,
  MAX_ARGUMENT_BYTES,
  MAX_BLOCK_BYTES,
  MAX_REASONING_BYTES,
  playedOf,
  replayOf,
  sizedBytes,
  TOKEN_BYTES,
  triggerOf,
} from '../src/replay.ts'
import { followCall, followMark, followScriptOf, MAX_INPUT_BYTES } from '../src/script.ts'
import {
  historyTokensOf,
  RUNS_COMMAND,
  shapeOf,
  WRITES_FILE,
  type Shape,
  type ShapeCall,
  type ShapeRound,
  type ShapeStep,
} from '../src/shape.ts'

const call = (args: number, result: number, kind: ShapeCall[3] = 0): ShapeCall => [
  args,
  result,
  0,
  kind,
]
const step = (context: number, calls: readonly ShapeCall[], a = 0, th = 0): ShapeStep => ({
  a,
  th,
  in: context,
  out: 0,
  calls,
})

function shape(rounds: readonly ShapeRound[], compactions: Shape['compactions'] = []): Shape {
  const steps = rounds.flatMap(round => round.steps)
  return {
    version: 1,
    source: 'synthetic',
    label: '0000abcd',
    window: 1_000_000,
    modelCalls: steps.length,
    toolCalls: steps.reduce((sum, one) => sum + one.calls.length, 0),
    compactionCount: compactions.length,
    historyTokens: 0,
    peakContextTokens: steps.reduce((most, one) => Math.max(most, one.in), 0),
    rounds,
    compactions,
  }
}

function seeded(seed: number): (below: number) => number {
  let state = (seed * 2654435761 + 1) >>> 0
  return below => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state % below
  }
}

describe('a shape read from a file', () => {
  const given = shape([{ u: 10, steps: [step(100, [call(5, 7, 2)], 3, 4)] }])

  it('is taken as it is when it holds numbers, a source and a label', () => {
    expect(shapeOf(JSON.parse(JSON.stringify(given)))).toEqual(given)
    expect(shapeOf({ ...given, badLines: 2 }).badLines).toBe(2)
  })

  it('is refused with the place of any text in it, so no content of a session gets in', () => {
    const round = { u: 1, steps: [{ ...step(1, []), note: 'what the user said' }] }
    expect(() => shapeOf({ ...given, rounds: [round] })).toThrow(/rounds\[0\]\.steps\[0\]\.note/u)
    expect(() => shapeOf({ ...given, title: 'a session' })).toThrow(/title is not a field/u)
    expect(() => shapeOf({ ...given, rounds: [{ u: 'ten', steps: [] }] })).toThrow(
      /rounds\[0\]\.u is not a whole number/u,
    )
    expect(() => shapeOf({ ...given, label: 'a path/of/a/file' })).toThrow(/label/u)
    expect(() => shapeOf({ ...given, source: 'somewhere' })).toThrow(/source/u)
  })

  it('is refused on a number that is no count, on a call that is not four numbers, on a kind it does not know', () => {
    const withCall = (one: unknown) => ({
      ...given,
      rounds: [{ u: 0, steps: [{ ...step(1, []), calls: [one] }] }],
    })
    expect(() => shapeOf({ ...given, window: -1 })).toThrow(/window/u)
    expect(() => shapeOf({ ...given, window: 1.5 })).toThrow(/window/u)
    expect(() => shapeOf(withCall([1, 2, 0]))).toThrow(/four numbers/u)
    expect(() => shapeOf(withCall([1, 2, 0, 4]))).toThrow(/kind of call/u)
    expect(() => shapeOf({ ...given, version: 2 })).toThrow(/version/u)
  })

  it('counts the history as the peaks of the stretches between compactions, added up', () => {
    const long = shape(
      [{ u: 0, steps: [step(100, []), step(900, []), step(50, []), step(700, []), step(60, [])] }],
      [
        { afterStep: 2, pre: 900, post: 50 },
        { afterStep: 4, pre: 700, post: 60 },
      ],
    )
    expect(historyTokensOf(long)).toBe(900 + 700 + 60)
  })
})

describe('what a step of a replay carries', () => {
  it('adds up to four bytes for each token the context grew by, split as the recorded bytes are', () => {
    const given = shape([
      {
        u: 0,
        steps: [step(1000, [call(100, 300)], 60, 40), step(1500, [])],
      },
    ])
    const [first] = allocated(given).steps
    expect(first).toEqual({
      text: 240,
      reasoning: 160,
      calls: [{ kind: 0, args: 400, result: 1200 }],
      input: 0,
    })
  })

  it('holds for random shapes: the bytes of every step whose growth is known add up to that growth', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const next = seeded(seed)
      let context = 10_000
      const rounds: ShapeRound[] = Array.from({ length: 2 + next(4) }, () => ({
        u: 1 + next(500),
        steps: Array.from({ length: 1 + next(6) }, () => {
          context += 1 + next(4000)
          return step(
            context,
            Array.from({ length: next(3) }, () => call(1 + next(900), 1 + next(5000), 0)),
            next(300),
            next(2000),
          )
        }),
      }))
      const given = shape(rounds)
      const steps = rounds.flatMap(round => round.steps)
      const { steps: scaled, clampedBytes } = allocated(given)
      expect(clampedBytes).toBe(0)
      scaled.slice(0, -1).forEach((one, at) => {
        const bytes =
          one.text +
          one.reasoning +
          one.input +
          one.calls.reduce((sum, made) => sum + made.args + made.result, 0)
        const growth = ((steps[at + 1]?.in ?? 0) - (steps[at]?.in ?? 0)) * TOKEN_BYTES
        expect(
          Math.abs(bytes - growth),
          `seed ${String(seed)} step ${String(at)}`,
        ).toBeLessThanOrEqual(3 + one.calls.length * 2)
      })
    }
  })

  it('gives a step that recorded no bytes its whole growth: to its first result, or to its text', () => {
    const given = shape([
      { u: 0, steps: [step(100, [call(0, 0), call(0, 0)]), step(600, []), step(900, [])] },
    ])
    const [called, said] = allocated(given).steps
    expect(called?.calls.map(made => made.result)).toEqual([2000, 0])
    expect(said?.text).toBe(1200)
  })

  it('scales a step across a compaction, where the growth is not known, as the middle step of the session is scaled', () => {
    const given = shape(
      [
        {
          u: 0,
          steps: [
            step(100, [call(0, 100)]),
            step(200, [call(0, 100)]),
            step(40, [call(0, 100)]),
            step(140, []),
          ],
        },
      ],
      [{ afterStep: 2, pre: 200, post: 40 }],
    )
    expect(allocated(given).steps.map(one => one.calls[0]?.result)).toEqual([
      400,
      400,
      400,
      undefined,
    ])
  })

  it('cuts a block above the most one result may be and says how many bytes it left out', () => {
    const given = shape([{ u: 0, steps: [step(0, [call(0, 10)]), step(100_000, [])] }])
    const { steps, clampedBytes } = allocated(given)
    expect(steps[0]?.calls[0]?.result).toBe(MAX_BLOCK_BYTES)
    expect(clampedBytes).toBe(400_000 - MAX_BLOCK_BYTES)
  })

  it('cuts the arguments of a call to what the product takes of one call and counts what it left out', () => {
    const given = shape([{ u: 0, steps: [step(0, [call(10, 0)]), step(50_000, [])] }])
    const { steps, clampedBytes } = allocated(given)
    expect(steps[0]?.calls[0]?.args).toBe(MAX_ARGUMENT_BYTES)
    expect(clampedBytes).toBe(200_000 - MAX_ARGUMENT_BYTES)
  })

  it('cuts the reasoning of a step to what the product takes of one reply', () => {
    const given = shape([{ u: 0, steps: [step(0, [], 0, 10), step(50_000, [])] }])
    const { steps, clampedBytes } = allocated(given)
    expect(steps[0]?.reasoning).toBe(MAX_REASONING_BYTES)
    expect(clampedBytes).toBe(200_000 - MAX_REASONING_BYTES)
  })

  it('keeps an input within one argument of the command line and hands the rest to the first result after it', () => {
    const given = shape([
      { u: 0, steps: [step(0, [call(0, 10)]), step(10, [])] },
      { u: 100_000, steps: [step(50_010, [call(0, 0)]), step(50_020, [])] },
    ])
    const { steps } = allocated(given)
    expect(steps[1]?.input).toBe(MAX_INPUT_BYTES)
    expect(steps[2]?.calls[0]?.result).toBe(200_000 - MAX_INPUT_BYTES + 40)
  })
})

describe('the rounds of a replay', () => {
  it('end with an answer that calls nothing; a step in the middle that only spoke speaks with the next one', () => {
    const given = shape([
      {
        u: 0,
        steps: [
          step(100, [], 25, 0),
          step(200, [call(0, 50)], 25, 0),
          step(300, [], 50, 0),
          step(400, []),
        ],
      },
    ])
    const [round] = replayOf(given).rounds
    expect(round?.steps).toHaveLength(1)
    expect(round?.steps[0]?.textBytes).toBe(400 + 133)
    expect(round?.closing.textBytes).toBe(400)
  })

  it('give a round that was cut off in the source a short answer of its own, and fold an input no call followed into the next round', () => {
    const given = shape([
      { u: 0, steps: [step(100, [call(0, 100)])] },
      { u: 40, steps: [] },
      { u: 60, steps: [step(300, [call(0, 100)]), step(400, [])] },
    ])
    const { rounds } = replayOf(given)
    expect(rounds).toHaveLength(2)
    expect(rounds[0]?.closing.textBytes).toBe(2)
    expect(rounds[1]?.inputBytes).toBe(400)
  })

  it('compact at the share of the window the source compacted at, never above the line of the release nor so low that a compaction has nothing to summarize', () => {
    expect(triggerOf({ ...shape([]), peakContextTokens: 700_000 })).toBe(70)
    expect(triggerOf({ ...shape([]), peakContextTokens: 832_000 })).toBe(83)
    expect(triggerOf({ ...shape([]), window: 258_400, peakContextTokens: 254_651 })).toBe(83)
    expect(triggerOf({ ...shape([]), peakContextTokens: 10 })).toBe(20)
    expect(replayOf(shape([]), 25).triggerPercent).toBe(25)
  })
})

describe('the calls that stand in for the tools of the source', () => {
  it('read a file of the size of the result, write a text of the size of the arguments, or run a command of both sizes', () => {
    const given = shape([
      {
        u: 0,
        steps: [
          step(0, [call(102, 4000, 0), call(3000, 10, WRITES_FILE), call(500, 2000, RUNS_COMMAND)]),
          step(2403, []),
        ],
      },
    ])
    const { rounds, files } = playedOf(replayOf(given))
    const [read, write, run] = rounds[0]?.steps[0] ?? []
    expect(read).toEqual({
      tool: 'Files',
      arguments: { command: 'read', params: { path: `sized/${String(sizedBytes(4000))}.txt` } },
    })
    expect(files[`sized/${String(sizedBytes(4000))}.txt`]).toBe(sizedBytes(4000))
    const written = write?.arguments as { params: { path: string; text: string; mode: string } }
    expect([written.params.path, written.params.text.length, written.params.mode]).toEqual([
      'scratch/r1-s1-c2.txt',
      3000,
      'create',
    ])
    expect(run?.tool).toBe('Shell')
    expect(Buffer.byteLength(JSON.stringify(run?.arguments))).toBe(500)
    expect(JSON.stringify(run?.arguments)).toContain(`cat sized/${String(sizedBytes(2000))}.txt #`)
  })

  it('keep the sizes on a grid of a sixteenth of a doubling, so a long replay needs a few hundred files', () => {
    expect(sizedBytes(0)).toBe(1)
    expect(sizedBytes(1024)).toBe(1024)
    const grid = new Set(Array.from({ length: 60_000 }, (_, bytes) => sizedBytes(bytes + 1)))
    expect(grid.size).toBeLessThan(300)
    for (const bytes of [300, 5000, 59_000])
      expect(Math.abs(sizedBytes(bytes) / bytes - 1)).toBeLessThan(0.03)
  })
})

describe('the script of one round of a replay', () => {
  const round = {
    steps: [
      [
        { tool: 'Files', arguments: {} },
        { tool: 'Files', arguments: {} },
      ],
      [{ tool: 'Shell', arguments: {} }],
    ],
    said: [
      { textBytes: 30, reasoningBytes: 0 },
      { textBytes: 0, reasoningBytes: 50 },
      { textBytes: 80, reasoningBytes: 0 },
    ],
  }
  const { script, places } = followScriptOf(7, round, [{ when: { has: ['Summarize'] }, say: 's' }])
  const after = (script.follow as { after: Record<string, Record<string, unknown>> }).after

  it('answers the mark of the round with the first step, each call of a step with the next, the last calls with the closing answer', () => {
    expect(Object.keys(after)).toEqual([
      followMark(7),
      followCall(7, 1, 1),
      followCall(7, 1, 2),
      followCall(7, 2, 1),
    ])
    const first = (after[followMark(7)] ?? {})['call'] as { id: string }[]
    expect(first.map(made => made.id)).toEqual([followCall(7, 1, 1), followCall(7, 1, 2)])
    expect(after[followCall(7, 1, 1)]).toEqual(after[followCall(7, 1, 2)])
    expect(after[followCall(7, 2, 1)]).toEqual({ text: { seed: 70_002, bytes: 80 } })
  })

  it('says the text and the reasoning of a step with its calls, and nothing where the shape has none', () => {
    expect(after[followMark(7)]?.['text']).toEqual({ seed: 70_000, bytes: 30 })
    expect('reasoning' in (after[followMark(7)] ?? {})).toBe(false)
    expect(after[followCall(7, 1, 1)]?.['reasoning']).toEqual({ seed: 75_001, bytes: 50 })
    expect('text' in (after[followCall(7, 1, 1)] ?? {})).toBe(false)
  })

  it('places every entry: the rules given first have no place, each entry the step it answers', () => {
    expect(places).toEqual([
      null,
      { round: 7, step: 1 },
      { round: 7, step: 2 },
      { round: 7, step: 2 },
      { round: 7, step: 'end' },
    ])
  })

  it('closes a round that has no text of its own with a sentence that holds no mark', () => {
    const bare = followScriptOf(3, { steps: [] })
    const answers = (bare.script.follow as { after: Record<string, { say?: string }> }).after
    expect(answers[followMark(3)]?.say).toBe('finished round 3')
    expect(bare.places).toEqual([{ round: 3, step: 'end' }])
  })
})

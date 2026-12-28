import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { WriteEnd } from '@omne-harness/workspace-contract'
import { createWriteRegister, type WriteRegister } from '../src/write-register.ts'

const TENANT = 'one'
const START = 105
const NAMES = 7
const atOf = (name: number) => 100 + 3 * name
const DAY = 86_400_000

type Act =
  | Readonly<{ act: 'write'; name: number; asked: 'a' | 'b' }>
  | Readonly<{ act: 'ask' | 'end'; name: number }>
  | Readonly<{ act: 'clock'; by: number }>
  | Readonly<{ act: 'held since'; ms: number }>
  | Readonly<{ act: 'let go' | 'take up' | 'too long' | 'turn' }>

const name = fc.nat({ max: NAMES - 1 })
const acts: fc.Arbitrary<Act> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({ act: fc.constant('write'), name, asked: fc.constantFrom('a', 'b') }),
  },
  { weight: 4, arbitrary: fc.record({ act: fc.constantFrom('ask', 'end'), name }) },
  {
    weight: 2,
    arbitrary: fc.record({ act: fc.constant('clock'), by: fc.constantFrom(-4, 1, 3, 9) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ act: fc.constant('held since'), ms: fc.constantFrom(90, 103, 109) }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ act: fc.constantFrom('let go', 'take up', 'too long', 'turn', 'turn') }),
  },
) as fc.Arbitrary<Act>

const turn = () => new Promise<void>(resolve => void setImmediate(resolve))
type Run = { readonly asked: string; isOver: boolean; end(): void; readonly gives: WriteEnd }

/** What everybody was told and what was done, whatever comes in whatever order. A name that is ahead is not held to what was said of it. */
async function played(
  acts: readonly Act[],
  remembered: number,
  build: typeof createWriteRegister,
): Promise<Readonly<{ broken: readonly string[]; seen: ReadonlySet<string> }>> {
  let nowMs = START
  let heardMs = START
  const timers = new Set<() => void>()
  const register: WriteRegister = build({
    now: () => ((heardMs = Math.max(heardMs, nowMs)), nowMs),
    after: (_ms, run) => {
      timers.add(run)
      return () => void timers.delete(run)
    },
    remembered,
    letGoWithinMs: 1,
  })
  register.standing(TENANT, { key: '-', atMs: 0, asked: '' })
  const runs = new Map<number, Run>()
  const every: Run[] = []
  const neverDone = new Set<number>()
  const [broken, seen] = [new Set<string>(), new Set<string>()]
  const isRunning = (of: number) => runs.get(of)?.isOver === false

  function write(of: number, asked: string): void {
    const named = { key: String(of), atMs: atOf(of), asked }
    const standing = register.standing(TENANT, named)
    seen.add(standing.kind)
    const known = runs.get(of)
    if (standing.kind === 'taken') {
      if (known?.asked !== asked) broken.add('the end of another request was given')
      void standing.end.then(end => {
        if (end !== known?.gives) broken.add('another end was given than it had')
      })
    }
    if (known !== undefined && !known.isOver && ['forgotten', 'new'].includes(standing.kind))
      broken.add('one under way is not known')
    if (standing.kind !== 'new') return
    if (known !== undefined) broken.add('one was done twice')
    if (neverDone.has(of)) broken.add('one was done that was said to be never done')
    const done = Promise.withResolvers<WriteEnd>()
    const gives: WriteEnd = { kind: 'unknown', overwritten: null, leftover: `${of}` as never }
    const run: Run = { asked, isOver: false, gives, end: () => done.resolve(gives) }
    runs.set(of, run)
    every.push(run)
    void register.take(TENANT, named, () => done.promise)
  }

  async function ask(of: number): Promise<void> {
    const [wasRunning, wasAhead] = [isRunning(of), atOf(of) > heardMs]
    const had = runs.has(of)
    const fate = register.fate(TENANT, { key: String(of), atMs: atOf(of) })
    let isPromised = false
    void fate.then(({ kind }) => void (isPromised = kind === 'never-seen'))
    await Promise.resolve()
    await Promise.resolve()
    if (isPromised && !wasAhead) neverDone.add(of)
    const answer = await fate
    seen.add(`asked: ${answer.kind}`)
    if (answer.kind === 'never-seen' && had)
      broken.add('one that was done was said to be never seen')
    if (answer.kind === 'forgotten' && wasRunning) broken.add('one under way was forgotten')
    if (answer.kind === 'ended' && answer.end !== runs.get(of)?.gives)
      broken.add('another end was given than it had')
  }

  function letGo(): void {
    void register.letGo(TENANT).then(() => {
      const isUnderWay = [...runs.values()].some(({ isOver }) => !isOver)
      seen.add(isUnderWay ? 'let go with one under way' : 'let go')
    })
  }

  for (const act of acts) {
    if (act.act === 'write') write(act.name, act.asked)
    else if (act.act === 'ask') void ask(act.name)
    else if (act.act === 'end') {
      const run = runs.get(act.name)
      if (run !== undefined) {
        run.end()
        run.isOver = true
      }
    } else if (act.act === 'clock') nowMs += act.by
    else if (act.act === 'held since') register.heldSince(TENANT, act.ms)
    else if (act.act === 'let go') letGo()
    else if (act.act === 'take up') register.takeUp(TENANT)
    else if (act.act === 'too long') for (const run of timers) run()
    else await turn()
  }
  for (const run of every) {
    run.end()
    run.isOver = true
  }
  await register.settled()
  await turn()
  nowMs = heardMs + DAY
  const later = register.standing(TENANT, { key: 'later', atMs: nowMs, asked: '' })
  if (later.kind !== 'new') broken.add(`nothing can be done any more: ${later.kind}`)
  return { broken: [...broken], seen }
}

const some = fc.array(acts, { minLength: 1, maxLength: 40, size: 'max' })

describe('the names of writes, in whatever order they are given, asked about and let go', () => {
  it.each([
    ['more are asked about than it remembers', 3],
    ['it remembers all', 50],
  ])(
    'none is done twice, nor after it was said to be never done, and none under way is forgotten: %s',
    async (_name, remembered) => {
      const all = new Set<string>()
      await fc.assert(
        fc.asyncProperty(some, async order => {
          const { broken, seen } = await played(order, remembered, createWriteRegister)
          for (const each of seen) all.add(each)
          expect(broken).toEqual([])
        }),
        { numRuns: 4_000 },
      )
      for (const standing of [
        'new',
        'asked-before',
        'forgotten',
        'ahead',
        'taken',
        'other',
        'unavailable',
      ])
        expect(all).toContain(standing)
      for (const told of ['ended', 'never-seen', 'forgotten', 'unavailable'])
        expect(all).toContain(`asked: ${told}`)
      expect(all).toContain('let go with one under way')
    },
  )

  it.each<[string, (register: WriteRegister) => WriteRegister, string]>([
    [
      'asking leaves nothing behind',
      register => ({
        ...register,
        fate: async (tenant, { key, atMs }) => {
          const { kind } = register.standing(tenant, { key, atMs, asked: '' })
          return kind === 'new' ? { kind: 'never-seen' } : register.fate(tenant, { key, atMs })
        },
      }),
      'one was done that was said to be never done',
    ],
    [
      'what it forgot is taken for new',
      register => ({
        ...register,
        standing: (tenant, write) => {
          const standing = register.standing(tenant, write)
          return standing.kind === 'forgotten' ? { kind: 'new' } : standing
        },
      }),
      'one was done twice',
    ],
  ])('finds out that %s', async (_name, broken, what) => {
    const found = new Set<string>()
    const orders = fc.sample(some, { numRuns: 3_000, seed: 1 })
    for (const order of orders) {
      const seen = await played(order, 3, options => broken(createWriteRegister(options)))
      for (const each of seen.broken) found.add(each)
    }
    expect(found).toContain(what)
  })
})

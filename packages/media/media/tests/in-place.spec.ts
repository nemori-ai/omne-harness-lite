import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  EngineDeclaration,
  EngineOutput,
  InPlaceAnswer,
  InPlaceInput,
} from '@omne-harness/media-contract'
import { createScriptedEngine } from '@omne-harness/media-contract/testing'
import { T1, ok, pdf, world, type World } from './world.ts'

const PDF = 'application/pdf'
const OFF = { kind: 'unavailable', diagnostic: 'off' } as const
const live = () => new AbortController().signal
const tick = () => new Promise(resolve => setImmediate(resolve))
const TEXT: EngineOutput = { kind: 'converted', text: '违约金 5%', derived: [] }

/** A definition in force for every PDF, and the engine it names, working in place as the test says. */
function inPlace(
  w: World,
  answer: ((input: InPlaceInput) => Promise<EngineOutput>) | null = async () => TEXT,
  declaration: Partial<EngineDeclaration> = {},
) {
  const { engine, calls: converted } = createScriptedEngine(async () => TEXT, {
    name: 'pdf.fixture',
    ...declaration,
  })
  const calls: InPlaceInput[] = []
  const registration = w.engines.contribute({
    ...engine,
    convert: engine.convert,
    ...(answer !== null && {
      convertInPlace(input: InPlaceInput) {
        calls.push(input)
        return answer(input)
      },
    }),
  })
  const asked: unknown[] = []
  w.conversion.definitions = {
    async resolve(input) {
      asked.push(input)
      if (input.mediaType !== PDF) return succeed({ kind: 'none' })
      return succeed({
        kind: 'resolved',
        definition: { name: 'application-pdf', revision: '1' },
        engine: 'pdf.fixture',
        parameters: { characters: 40_000 },
        egress: { kind: 'in-process' },
      })
    },
  }
  return { registration, calls, converted, asked }
}
const textOf = (
  w: World,
  given: { signal?: AbortSignal; mediaType?: string; size?: number } = {},
) =>
  w.media.inPlace.textOf({
    access: { tenant: T1, principal: 'someone' },
    mediaType: given.mediaType ?? PDF,
    bytes: given.size === undefined ? pdf('合同') : new Uint8Array(given.size),
    signal: given.signal ?? live(),
  })

describe('the text in bytes that are no medium', () => {
  it('comes from the engine of the converter in force, asked with nobody’s parameters, and leaves nothing behind', async () => {
    const w = world()
    const { calls, converted, asked } = inPlace(w)
    expect(await textOf(w)).toEqual({ kind: 'text', text: '违约金 5%' })
    expect(asked).toEqual([{ tenant: T1, mediaType: PDF }])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      access: { tenant: T1, principal: 'someone' },
      media: { mediaType: PDF, bytes: pdf('合同') },
      parameters: {},
    })
    expect(converted).toEqual([])
    expect(w.medium.sealed.size).toBe(0)
  })

  it('is of an unknown type where no converter is in force, and where the engine works on media only or sends them away', async () => {
    const none = world()
    inPlace(none)
    expect(await textOf(none, { mediaType: 'image/png' })).toEqual({ kind: 'unknown-type' })
    const media = world()
    inPlace(media, null)
    expect(await textOf(media)).toEqual({ kind: 'unknown-type' })
    const away = world()
    const { calls } = inPlace(away, async () => TEXT, {
      egress: { kind: 'remote', destination: 'https://example.invalid' },
    })
    expect(await textOf(away)).toEqual({ kind: 'unknown-type' })
    expect(calls).toEqual([])
    const other = world()
    inPlace(other, async () => TEXT, { accepts: ['audio/*'] })
    expect(await textOf(other)).toEqual({ kind: 'unknown-type' })
  })

  it('cannot be had from bytes that hold none, that the engine refuses, or that are more than it takes', async () => {
    const refusing = world()
    inPlace(refusing, async () => ({ kind: 'inconvertible', reason: 'encrypted' }))
    expect(await textOf(refusing)).toEqual({ kind: 'inconvertible', reason: 'encrypted' })
    const small = world()
    const { calls } = inPlace(small, async () => TEXT, { maxBytes: 8 })
    expect(await textOf(small, { size: 8 })).toEqual({ kind: 'text', text: '违约金 5%' })
    expect(await textOf(small, { size: 9 })).toEqual({ kind: 'inconvertible', reason: 'too-large' })
    expect(calls).toHaveLength(1)
  })

  it.each<[string, (w: World) => void, InPlaceAnswer]>([
    [
      'the definitions cannot be read',
      w => void (w.conversion.definitions = { resolve: async () => fail(OFF) }),
      { kind: 'failed', reason: 'basis-unavailable' },
    ],
    [
      'reading the definitions throws',
      w => void (w.conversion.definitions = { resolve: () => Promise.reject(new Error('off')) }),
      { kind: 'failed', reason: 'basis-unavailable' },
    ],
    [
      'the definitions are not there',
      w => void (w.conversion.definitions = null),
      { kind: 'failed', reason: 'basis-unavailable' },
    ],
    [
      'the engines are not there',
      w => void (w.conversion.engines = null),
      { kind: 'failed', reason: 'engine-unavailable' },
    ],
  ])('is not had now, with why, when %s', async (_, off, answer) => {
    const w = world()
    inPlace(w)
    off(w)
    expect(await textOf(w)).toEqual(answer)
  })

  it('ends at the time limit, when the engine leaves and when nobody waits, and tells the engine', async () => {
    const w = world()
    const { registration, calls } = inPlace(w, () => new Promise(() => {}))
    const late = textOf(w)
    await tick()
    w.elapse(5_000)
    expect(await late).toEqual({ kind: 'failed', reason: 'timeout' })
    const stop = new AbortController()
    const left = textOf(w, { signal: stop.signal })
    await tick()
    stop.abort()
    expect(await left).toEqual({ kind: 'failed', reason: 'cancelled' })
    const withdrawn = textOf(w)
    await tick()
    await registration.release()
    expect(await withdrawn).toEqual({ kind: 'failed', reason: 'engine-unavailable' })
    expect(calls.map(({ signal }) => signal.aborted)).toEqual([true, true, true])
    expect(await textOf(w, { signal: AbortSignal.abort() })).toEqual({
      kind: 'failed',
      reason: 'cancelled',
    })
  })

  it('takes its turn with the conversions of media: together no more than the engine declares', async () => {
    const w = world()
    const gate = Promise.withResolvers<EngineOutput>()
    const { calls, converted } = inPlace(w, () => gate.promise, { concurrency: 1 })
    const first = textOf(w)
    await tick()
    const { ref } = await w.staged(T1, 'up-1', pdf('甲'), PDF)
    const second = w.media.representations.ensure({
      access: { tenant: T1, principal: 'someone' },
      ref,
      signal: live(),
    })
    await tick()
    expect([calls.length, converted.length]).toEqual([1, 0])
    expect(await textOf(w)).toEqual({ kind: 'failed', reason: 'engine-unavailable' })
    gate.resolve(TEXT)
    expect(await first).toEqual({ kind: 'text', text: '违约金 5%' })
    expect(ok(await second)).toMatchObject({ kind: 'done' })
  })

  it('takes no turn when it was stopped while the converter was looked up, and does not wait for one', async () => {
    const w = world()
    const { calls } = inPlace(w, () => new Promise(() => {}), { concurrency: 1 })
    const first = new AbortController()
    const running = textOf(w, { signal: first.signal })
    await tick()
    const stop = new AbortController()
    const { resolve } = w.conversion.definitions!
    w.conversion.definitions = {
      async resolve(input) {
        stop.abort()
        return resolve(input)
      },
    }
    const cancelled = { kind: 'failed', reason: 'cancelled' }
    expect(await textOf(w, { signal: stop.signal })).toEqual(cancelled)
    expect(calls).toHaveLength(1)
    first.abort()
    expect(await running).toEqual(cancelled)
  })

  it('is no answer when the engine breaks or answers nonsense', async () => {
    for (const [answer, reason] of [
      [() => Promise.reject(new Error('broken')), 'engine-error'],
      [async () => ({ kind: 'failed', reason: 'error' }) as const, 'engine-error'],
      [async () => ({ kind: 'converted' }) as never, 'invalid-result'],
    ] as const) {
      const w = world()
      inPlace(w, answer)
      expect(await textOf(w)).toEqual({ kind: 'failed', reason })
    }
  })
})

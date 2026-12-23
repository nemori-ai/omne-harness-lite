import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import {
  declarationProblem,
  type ConverterEngine,
  type EngineInput,
  type EngineOutput,
  type EngineParameters,
} from '../engine.ts'
import { digestText } from '../sniff.ts'

export type EngineSample = Readonly<{
  mediaType: string
  bytes: Uint8Array
  parameters: EngineParameters
  expect: 'converted' | 'inconvertible'
}>
export type EngineWorld = Readonly<{
  engine: ConverterEngine
  /** Media the engine is to convert in the suite, with what each must come to. */
  samples: readonly EngineSample[]
  dispose?(): Promise<void>
}>
export type EngineConformanceCase = Readonly<{
  name: string
  run(create: () => Promise<EngineWorld>): Promise<void>
}>

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
assert.ok(organization.ok && account.ok)
const ACCESS = { tenant: tenant(organization.value, account.value), principal: null }
const WAIT_MS = 2_000

function inputOf(sample: EngineSample, signal: AbortSignal) {
  const handed = Uint8Array.from(sample.bytes)
  const input: EngineInput = {
    access: ACCESS,
    media: {
      reference: {
        storage: 'conformance',
        key: 'medium',
        mediaType: sample.mediaType,
        bytes: String(handed.byteLength),
        digest: digestText(createHash('sha256').update(handed).digest('hex')),
      },
      mediaType: sample.mediaType,
      bytes: handed.byteLength,
      async *open() {
        yield handed
      },
    },
    parameters: sample.parameters,
    signal,
  }
  return { input, handed }
}

function bounded<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new assert.AssertionError({ message: what })), WAIT_MS)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** A converted answer is text and typed bytes; which kind an answer must be is the sample's to say. */
function shaped(output: EngineOutput): void {
  const value = output as { kind?: unknown; text?: unknown; derived?: unknown }
  if (value.kind !== 'converted') return
  assert.equal(typeof value.text, 'string')
  for (const item of value.derived as { mediaType?: unknown; bytes?: unknown }[]) {
    assert.ok(typeof item.mediaType === 'string' && item.mediaType !== '')
    assert.ok(item.bytes instanceof Uint8Array)
  }
}

async function within(
  create: () => Promise<EngineWorld>,
  check: (world: EngineWorld) => Promise<void>,
): Promise<void> {
  const world = await create()
  try {
    await check(world)
  } finally {
    await world.dispose?.()
  }
}
const live = (): AbortSignal => new AbortController().signal

export const engineConformanceCases: readonly EngineConformanceCase[] = [
  {
    name: 'the declaration holds together',
    run: create =>
      within(create, async ({ engine, samples }) => {
        assert.equal(declarationProblem(engine.declaration), null)
        assert.ok(samples.length > 0, 'the world gives no sample')
      }),
  },
  {
    name: 'every answer is one of the three kinds',
    run: create =>
      within(create, async ({ engine, samples }) => {
        for (const sample of samples) {
          const output = await bounded(engine.convert(inputOf(sample, live()).input), 'no answer')
          shaped(output)
          assert.equal(output.kind, sample.expect)
        }
      }),
  },
  {
    name: 'it reads the medium and leaves its bytes alone',
    run: create =>
      within(create, async ({ engine, samples }) => {
        for (const sample of samples) {
          const { input, handed } = inputOf(sample, live())
          await bounded(engine.convert(input), 'no answer')
          assert.deepEqual(handed, sample.bytes)
        }
      }),
  },
  {
    name: 'the same medium gets the same answer',
    run: create =>
      within(create, async ({ engine, samples }) => {
        for (const sample of samples) {
          const first = await bounded(engine.convert(inputOf(sample, live()).input), 'no answer')
          const again = await bounded(engine.convert(inputOf(sample, live()).input), 'no answer')
          assert.deepEqual(again, first)
        }
      }),
  },
  {
    name: 'a cancelled conversion ends',
    run: create =>
      within(create, async ({ engine, samples }) => {
        const [sample] = samples
        assert.ok(sample !== undefined, 'the world gives no sample')
        const cancelled = AbortSignal.abort()
        const work = engine.convert(inputOf(sample, cancelled).input).catch(() => undefined)
        const output = await bounded(work, 'the engine went on after it was cancelled')
        if (output !== undefined && sample.expect === 'converted')
          assert.notEqual(output.kind, 'inconvertible')
      }),
  },
]

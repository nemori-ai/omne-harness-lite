import { describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import { composeFamilies, recordAdoption } from '@omne-harness/pi-ai-transport'
import { componentAdoption } from '@omne-harness/pi-ai-transport/family-kit'
import {
  createOpenAiFamily,
  OPENAI_OWNER,
  OPENAI_RECORDS,
  openAiTokenizerResources,
  type OpenAiFamilyConfig,
  type OpenAiRecord,
} from '@omne-harness/pi-ai-openai'
import { defineOpenAiFamily } from '@omne-harness/pi-ai-openai/testing'
import {
  bindingOf,
  CONFIG,
  encodeInput,
  FAMILY,
  fixedRequest,
  LAB_FAMILY,
  supplierOf,
  tool,
} from './support/openai.ts'
import {
  LAB_CHAT as LAB,
  LAB_OWNER,
  LAB_RECORDS,
  LAB_RESPONSES,
  labEfforts,
} from './support/lab.ts'

const RECORDS: readonly OpenAiRecord[] = OPENAI_RECORDS
const labFamily = (config: OpenAiFamilyConfig) =>
  defineOpenAiFamily(LAB_OWNER, LAB_RECORDS, config, labEfforts)
const live = () => new AbortController().signal

describe('createOpenAiFamily', () => {
  it('refuses a configuration that no binding could use', () => {
    expect(() =>
      createOpenAiFamily({ ...CONFIG, margin: { ...CONFIG.margin, percent: '-1' } }),
    ).toThrow(RangeError)
    expect(() =>
      createOpenAiFamily({ ...CONFIG, margin: { ...CONFIG.margin, percent: '1.5' } }),
    ).toThrow(RangeError)
  })

  it('cannot be composed with a second family of the same owner', () => {
    expect(() => composeFamilies([FAMILY, createOpenAiFamily(CONFIG)])).toThrow(RangeError)
  })
})

describe('defineOpenAiFamily', () => {
  it('binds the records it is given under the owner it is given: adoption, meter and rules', async () => {
    const binding = await bindingOf(LAB)
    try {
      expect(binding.adoption).toEqual(recordAdoption(LAB_OWNER, LAB))
      expect(binding.counting.meter).toEqual(componentAdoption(LAB_OWNER, LAB, 'meter'))
      const request = fixedRequest(LAB, { tools: [tool('lookup', { kind: 'string', value: 'x' })] })
      expect(binding.encode(encodeInput(request))).toEqual({
        failure: {
          kind: 'unsupported',
          field: '/tools/0/argumentsSchema',
          adapter: recordAdoption(LAB_OWNER, LAB),
        },
      })
    } finally {
      await binding.release()
    }
  })

  it('binds the effort mapping it is given: xhigh goes out only when the mapping holds it', async () => {
    const request = fixedRequest(LAB, {
      parameters: [{ kind: 'reasoning-effort', value: 'xhigh' }],
    })
    const withXhigh = (record: OpenAiRecord) => ({ ...labEfforts(record), xhigh: 'xhigh' as const })
    for (const [efforts, effort] of [
      [labEfforts, null],
      [withXhigh, 'xhigh'],
    ] as const) {
      const family = defineOpenAiFamily(LAB_OWNER, LAB_RECORDS, CONFIG, efforts)
      const acquired = await composeFamilies([family]).acquire(supplierOf(LAB), live())
      if (!('ok' in acquired)) throw new Error(JSON.stringify(acquired.failure))
      const encoded = acquired.ok.encode(encodeInput(request))
      await acquired.ok.release()
      if (effort === null) expect(encoded).toMatchObject({ failure: { kind: 'unsupported' } })
      else {
        if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
        expect(JSON.parse(writeJsonText(encoded.ok.body)).reasoning.effort).toBe(effort)
      }
    }
  })
})

describe('acquire', () => {
  it.each(RECORDS.map(record => [record.name, record] as const))(
    '%s gives one binding for exactly its supplier and adoption',
    async (_name, record) => {
      const supplier = supplierOf(record)
      const acquired = await composeFamilies([FAMILY]).acquire(supplier, live())
      if (!('ok' in acquired)) throw new Error(JSON.stringify(acquired.failure))
      const binding = acquired.ok
      expect(binding.supplier).toEqual(supplier)
      expect(binding.adoption).toEqual(recordAdoption(OPENAI_OWNER, record))
      const picture = { storage: 's', key: 'k', mediaType: 'image/tiff', bytes: '9', digest: 'd' }
      expect(binding.mediaLimits(picture)).toEqual({
        mediaTypes: record.wire.image?.mediaTypes,
        maxBytes: 4_194_304,
        image: { maxWidth: 2000, maxHeight: 2000 },
        fewestBytes: true,
      })
      const file = 'file' in record.wire ? record.wire.file : undefined
      expect(binding.mediaLimits({ ...picture, mediaType: 'application/pdf' })).toEqual(
        file === undefined ? null : { ...file, image: null },
      )
      const voice = 'engine' in record ? record.wire.voice : undefined
      expect(binding.mediaLimits({ ...picture, mediaType: 'audio/wav' })).toEqual(
        voice === undefined
          ? null
          : { mediaTypes: voice.mediaTypes, maxBytes: 37_748_736, image: null },
      )
      expect(binding.counting).toBe(binding.meter.basis)
      expect(binding.counting.supplier.adoption).toEqual(supplier.adoption)
      expect(binding.counting.tokenization).toEqual({
        kind: 'local',
        definition: record.meter.tokenizer,
      })
      await binding.release()
      await expect(binding.release()).resolves.toBeUndefined()
    },
  )

  it.each([
    [LAB_RESPONSES.name, LAB_RESPONSES, 'responses', 'openai-responses-items-v1'],
    [LAB.name, LAB, 'chat-completions', 'openai-responses-v1'],
  ] as const)(
    '%s binds the interface its record names: %s, with its reasoning format',
    async (_name, record, endpoint, format) => {
      const binding = await bindingOf(record)
      expect(binding.endpoint).toBe(endpoint)
      expect(binding.replayFormat).toBe(format)
      await binding.release()
    },
  )

  it('an adoption that no record has is not installed; no name or prefix matches it', async () => {
    const contributions = composeFamilies([LAB_FAMILY])
    const supplier = supplierOf(LAB)
    for (const adoption of [
      { ...supplier.adoption, name: `${LAB.name}-mini` },
      { ...supplier.adoption, revision: '2' },
      { ...supplier.adoption, digest: '0'.repeat(64) },
    ])
      expect(await contributions.acquire({ ...supplier, adoption }, live())).toEqual({
        failure: {
          kind: 'unavailable',
          dependency: LAB_OWNER,
          diagnostic: 'adoption-not-installed',
        },
      })
  })

  it('a supplier whose model differs from the record is invalid', async () => {
    const supplier = { ...supplierOf(LAB), model: 'lab/another-model' }
    expect(await composeFamilies([LAB_FAMILY]).acquire(supplier, live())).toEqual({
      failure: { kind: 'invalid', field: 'supplier.model', reason: 'route-mismatch' },
    })
  })

  it('a tokenizer definition other than the records name is unavailable', async () => {
    const resources = openAiTokenizerResources()
    const family = labFamily({
      ...CONFIG,
      tokenizer: {
        ...resources,
        definition: {
          ...resources.definition,
          configuration: { ...resources.definition.configuration, revision: '2' },
        },
      },
    })
    expect(await composeFamilies([family]).acquire(supplierOf(LAB), live())).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: LAB_OWNER,
        diagnostic: 'tokenizer-definition-mismatch',
      },
    })
  })

  it('an executor that cannot acquire the tokenizer reports unavailable, never another encoding', async () => {
    const family = labFamily({
      ...CONFIG,
      executor: {
        acquire: () => ({ failure: { kind: 'unavailable', diagnostic: 'provider-down' } }),
      },
    })
    expect(await composeFamilies([family]).acquire(supplierOf(LAB), live())).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: LAB_OWNER,
        diagnostic: 'tokenizer-unavailable',
      },
    })
  })

  it('an acquire that is cancelled before it starts calls nothing and is unavailable', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await composeFamilies([LAB_FAMILY]).acquire(supplierOf(LAB), controller.signal)).toEqual(
      {
        failure: { kind: 'unavailable', dependency: LAB_OWNER, diagnostic: 'cancelled' },
      },
    )
  })

  it('an acquire that is cancelled while the family works gives no binding', async () => {
    let reads = 0
    const signal: AbortSignal = Object.create(AbortSignal.prototype, {
      aborted: { get: () => reads++ > 0 },
    })
    expect(await composeFamilies([LAB_FAMILY]).acquire(supplierOf(LAB), signal)).toEqual({
      failure: { kind: 'unavailable', dependency: LAB_OWNER, diagnostic: 'cancelled' },
    })
  })
})

it('forwards the signal and propagates tokenizer cleanup failure from binding release', async () => {
  const controller = new AbortController()
  const entered: AbortSignal[] = []
  const family = labFamily({
    ...CONFIG,
    executor: {
      acquire(definition, signal) {
        entered.push(signal)
        const acquired = CONFIG.executor.acquire(definition, signal)
        if ('failure' in acquired) return acquired
        return {
          ok: {
            tokenizer: acquired.ok.tokenizer,
            async release() {
              await acquired.ok.release()
              return { failure: { kind: 'unavailable', diagnostic: 'cleanup-failed' } }
            },
          },
        }
      },
    },
  })
  const acquired = await composeFamilies([family]).acquire(supplierOf(LAB), controller.signal)
  if ('failure' in acquired) throw new Error(JSON.stringify(acquired.failure))
  expect(entered).toEqual([controller.signal])
  await expect(acquired.ok.release()).rejects.toThrow('tokenizer-unavailable')
})

it.each([
  ['chat-completions', LAB, labFamily],
  ['Responses', LAB_RESPONSES, labFamily],
] as const)(
  'releases an acquired tokenizer when the %s binding constructor rejects its decoder limits',
  async (_engine, record, define) => {
    let releases = 0
    const family = define({
      ...CONFIG,
      limits: { toolArguments: { ...CONFIG.limits.toolArguments, maxDepth: 0 } },
      executor: {
        acquire(definition, signal) {
          const acquired = CONFIG.executor.acquire(definition, signal)
          if ('failure' in acquired) return acquired
          return {
            ok: {
              tokenizer: acquired.ok.tokenizer,
              async release() {
                releases += 1
                return acquired.ok.release()
              },
            },
          }
        },
      },
    })
    await expect(
      composeFamilies([family]).acquire(supplierOf(record), new AbortController().signal),
    ).rejects.toThrow(RangeError)
    expect(releases).toBe(1)
  },
)

import { describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import { composeFamilies, recordAdoption } from '@omne-harness/pi-ai-transport'
import { componentAdoption } from '@omne-harness/pi-ai-transport/family-kit'
import {
  createAnthropicFamily,
  ANTHROPIC_OWNER,
  ANTHROPIC_RECORDS,
  anthropicTokenizerResources,
  type AnthropicFamilyConfig,
  type AnthropicRecord,
} from '@omne-harness/pi-ai-anthropic'
import { defineAnthropicFamily } from '@omne-harness/pi-ai-anthropic/testing'
import {
  CONFIG,
  encodeInput,
  FAMILY,
  fixedRequest,
  LAB_FAMILY,
  supplierOf,
} from './support/anthropic.ts'
import { LAB_MESSAGES as LAB, LAB_OWNER, LAB_RECORDS, labEfforts } from './support/lab.ts'

const RECORDS: readonly AnthropicRecord[] = ANTHROPIC_RECORDS
const labFamily = (config: AnthropicFamilyConfig) =>
  defineAnthropicFamily(LAB_OWNER, LAB_RECORDS, config, labEfforts)
const live = () => new AbortController().signal

describe('createAnthropicFamily', () => {
  it('refuses a configuration that no binding could use', () => {
    expect(() =>
      createAnthropicFamily({ ...CONFIG, margin: { ...CONFIG.margin, percent: '-1' } }),
    ).toThrow(RangeError)
    expect(() =>
      createAnthropicFamily({ ...CONFIG, margin: { ...CONFIG.margin, percent: '1.5' } }),
    ).toThrow(RangeError)
  })

  it('cannot be composed with a second family of the same owner', () => {
    expect(() => composeFamilies([FAMILY, createAnthropicFamily(CONFIG)])).toThrow(RangeError)
  })
})

describe('defineAnthropicFamily', () => {
  const CURRENT = RECORDS.filter(record => record.status === 'current')
  const OWNER = LAB_OWNER

  it.each(CURRENT.map(record => [record.name, record] as const))(
    '%s binds under the owner it is given: adoption and meter',
    async (_name, record) => {
      const family = defineAnthropicFamily(OWNER, [record], CONFIG, () => ({}))
      const supplier = { ...supplierOf(record), adoption: recordAdoption(OWNER, record) }
      const acquired = await composeFamilies([family]).acquire(supplier, live())
      if (!('ok' in acquired)) throw new Error(JSON.stringify(acquired.failure))
      expect(acquired.ok.adoption).toEqual(recordAdoption(OWNER, record))
      expect(acquired.ok.counting.meter).toEqual(componentAdoption(OWNER, record, 'meter'))
      await acquired.ok.release()
    },
  )

  it.each(CURRENT.map(record => [record.name, record] as const))(
    '%s binds the effort mapping it is given: xhigh goes out only when the mapping holds it',
    async (_name, record) => {
      const request = fixedRequest(record, {
        parameters: [{ kind: 'reasoning-effort', value: 'xhigh' }],
      })
      for (const [efforts, effort] of [
        [() => ({}), null],
        [() => ({ xhigh: 'xhigh' as const }), 'xhigh'],
      ] as const) {
        const family = defineAnthropicFamily(ANTHROPIC_OWNER, [record], CONFIG, efforts)
        const acquired = await composeFamilies([family]).acquire(supplierOf(record), live())
        if (!('ok' in acquired)) throw new Error(JSON.stringify(acquired.failure))
        const encoded = acquired.ok.encode(encodeInput(request))
        await acquired.ok.release()
        if (effort === null) expect(encoded).toMatchObject({ failure: { kind: 'unsupported' } })
        else {
          if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
          expect(writeJsonText(encoded.ok.body)).toContain(`"${effort}"`)
        }
      }
    },
  )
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
      expect(binding.adoption).toEqual(recordAdoption(ANTHROPIC_OWNER, record))
      const picture = { storage: 's', key: 'k', mediaType: 'image/tiff', bytes: '9', digest: 'd' }
      expect(binding.mediaLimits(picture)).toEqual({
        mediaTypes: record.wire.image?.mediaTypes,
        maxBytes: 4_194_304,
        image: { maxWidth: 2000, maxHeight: 2000 },
        fewestBytes: true,
      })
      const { file } = record.wire
      expect(binding.mediaLimits({ ...picture, mediaType: 'application/pdf' })).toEqual(
        file === undefined ? null : { ...file, image: null },
      )
      expect(binding.mediaLimits({ ...picture, mediaType: 'audio/wav' })).toBeNull()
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

  it('an adoption that no record has is not installed; no name or prefix matches it', async () => {
    const contributions = composeFamilies([LAB_FAMILY])
    const supplier = supplierOf(LAB)
    for (const adoption of [
      { ...supplier.adoption, name: `${LAB.name}-mini` },
      { ...supplier.adoption, revision: String(Number(LAB.revision) + 1) },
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
    const resources = anthropicTokenizerResources()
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

it('releases an acquired tokenizer when the binding constructor rejects its decoder limits', async () => {
  let releases = 0
  const family = labFamily({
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
    composeFamilies([family]).acquire(supplierOf(LAB), new AbortController().signal),
  ).rejects.toThrow(RangeError)
  expect(releases).toBe(1)
})

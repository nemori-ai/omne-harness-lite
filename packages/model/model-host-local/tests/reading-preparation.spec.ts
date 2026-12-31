import { accountCodec, organizationCodec, tenant as tenantOf } from '@omne-harness/legal-identity'
import { createModelProfiles, NO_RESEND_RETRY_POLICY } from '@omne-harness/model'
import {
  judgeEmbeddingAsk,
  judgeRerankAsk,
  type EmbeddingAsk,
  type RerankAsk,
} from '@omne-harness/model-contract'
import { judgeFixedModelRequest } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { createEmbeddingPreparation, createRerankPreparation } from '../src/reading-preparation.ts'
import { createOfficialProfileSource } from '../src/profile-source.ts'
import { LAB_DECISIONS, LAB_EMBEDDING, LAB_RERANK, labDefinitions } from './support/lab.ts'

const organization = organizationCodec.parse('org_00000000000000000000000001')
const account = accountCodec.parse('acc_00000000000000000000000001')
if (!organization.ok || !account.ok) throw new Error('no tenant for the tests')
const access = { principal: 'alice', tenant: tenantOf(organization.value, account.value) }
const adoption = (name: string) => ({
  owner: 'tests',
  name,
  revision: '1',
  digest: '3'.repeat(64),
})
const source = adoption('source')
const official = createOfficialProfileSource<string>({
  definitions: labDefinitions({ retryPolicy: adoption('retry'), compactionTriggerPercent: '80' }),
  updatedAt: '2026-12-31T00:00:00Z',
})

function scene({ off = false, maxVectorBytes = 100_000 } = {}) {
  let credentials = 0
  const options = {
    profiles: createModelProfiles<string>({
      async read(input) {
        const read = await official.read(input)
        if (!('ok' in read)) return read
        const candidates = read.ok.candidates.map(each => ({ ...each, excluded: off }))
        return { ok: { ...read.ok, candidates } }
      },
    }),
    supplierOf({ supplier }: { supplier: { adoption: never; provider: never; model: string } }) {
      credentials += 1
      return { ok: { ...supplier, credential: { layer: 'official' as const } } }
    },
  }
  return {
    credentials: () => credentials,
    embedding: createEmbeddingPreparation<string>({ ...options, maxVectorBytes } as never),
    rerank: createRerankPreparation<string>(options as never),
  }
}

const text = (said: string) => [{ kind: 'text', text: said }]
const embedding = (over: object = {}): EmbeddingAsk =>
  judgeEmbeddingAsk({ items: [text('a'), text('b')], ...over })!
const rerank = (over: object = {}): RerankAsk =>
  judgeRerankAsk({ query: text('q'), documents: [text('a'), text('b')], ...over })!

describe('the fixed request of an embedding call', () => {
  it('says the length of its vectors though none was asked, to its one supplier, sent once', async () => {
    const { embedding: preparation } = scene()
    const ask = embedding({ purpose: 'query' })
    const prepared = await preparation.prepare({
      ...access,
      model: LAB_EMBEDDING.name,
      ask,
      source,
    })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    expect(judgeFixedModelRequest(prepared.ok)).toEqual({ ok: prepared.ok })
    expect(prepared.ok).toMatchObject({
      kind: 'embedding',
      suppliers: [{ provider: 'openrouter', model: LAB_EMBEDDING.name }],
      fallback: false,
      retryPolicy: NO_RESEND_RETRY_POLICY,
      ask: { ...ask, dimensions: '8' },
      source,
    })
  })

  it('names every place the model does not take, before a credential is read (MD-99)', async () => {
    const { embedding: preparation, credentials } = scene()
    const ask = embedding({ purpose: 'clustering', dimensions: '9' })
    const refused = await preparation.prepare({ ...access, model: LAB_EMBEDDING.name, ask, source })
    expect(refused).toMatchObject({
      failure: {
        kind: 'invalid',
        field: 'ask/purpose',
        problems: [
          { at: 'purpose', given: 'clustering', takes: 'it takes query' },
          { at: 'dimensions', given: '9', takes: 'it takes 8, 4' },
        ],
      },
    })
    expect(credentials()).toBe(0)
  })

  it('is not formed for more vectors than one result holds', async () => {
    const asked = (maxVectorBytes: number) =>
      scene({ maxVectorBytes }).embedding.prepare({
        ...access,
        model: LAB_EMBEDDING.name,
        ask: embedding(),
        source,
      })
    expect(await asked(94)).toHaveProperty('ok')
    expect(await asked(93)).toMatchObject({ failure: { field: 'ask/items' } })
    expect(() => scene({ maxVectorBytes: 0 })).toThrow(RangeError)
  })
})

describe('the fixed request of a rerank call', () => {
  it('is the ask as given', async () => {
    const { rerank: preparation } = scene()
    const ask = rerank({ top: '1' })
    const prepared = await preparation.prepare({ ...access, model: LAB_RERANK.name, ask, source })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    expect(judgeFixedModelRequest(prepared.ok)).toEqual({ ok: prepared.ok })
    expect(prepared.ok).toMatchObject({ kind: 'rerank', ask })
  })

  it('names what the model does not take', async () => {
    const ask = rerank({ documents: [text('a'), text('b'), text('c')], instructions: 'short' })
    expect(
      await scene().rerank.prepare({ ...access, model: LAB_RERANK.name, ask, source }),
    ).toMatchObject({
      failure: { kind: 'invalid', problems: [{ at: 'documents' }, { at: 'instructions' }] },
    })
  })
})

describe('a model that is not asked', () => {
  const refused = (reason: string) => ({ failure: { kind: 'invalid', field: 'model', reason } })
  it('is one of another kind', async () => {
    const { embedding: embeds, rerank: reranks, credentials } = scene()
    for (const model of [LAB_DECISIONS.name, 'lab/none', LAB_RERANK.name])
      expect(await embeds.prepare({ ...access, model, ask: embedding(), source })).toEqual(
        refused('not-an-embedding-model'),
      )
    for (const model of [LAB_DECISIONS.name, LAB_EMBEDDING.name])
      expect(await reranks.prepare({ ...access, model, ask: rerank(), source })).toEqual(
        refused('not-a-rerank-model'),
      )
    expect(credentials()).toBe(0)
  })

  it('is one the tenant turned off', async () => {
    const { embedding: embeds, credentials } = scene({ off: true })
    const model = LAB_EMBEDDING.name
    expect(await embeds.prepare({ ...access, model, ask: embedding(), source })).toEqual(
      refused('excluded'),
    )
    expect(credentials()).toBe(0)
  })
})

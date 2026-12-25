import { describe, expect, it } from 'vitest'
import type {
  ModelProductStore,
  ProductFact,
  SendDemand,
  SentFact,
  TransportFact,
} from '@omne-harness/model-contract/provider'
import { storingProducts, withoutProducts } from '../src/products.ts'

const CONSUMER = { owner: 'tests', work: 'session-1', position: 'call-1', purpose: 'generate' }
const DEMAND = {
  principal: 'alice',
  tenant: 'tenant-1',
  call: 'mcall_1',
  dispatch: 'mdisp_1',
  consumer: CONSUMER,
} as unknown as SendDemand<string>
const ENDED: TransportFact = { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}
async function readAll(source: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  for await (const chunk of source) chunks.push(chunk)
  return new Uint8Array(Buffer.concat(chunks))
}
const product = (over: Partial<ProductFact> = {}): ProductFact => ({
  kind: 'product',
  index: '0',
  output: 'image',
  mediaType: 'image/png',
  bytes: once(PNG),
  ...over,
})
const REF = {
  storage: 'media',
  key: 'k1',
  mediaType: 'image/png',
  bytes: '4',
  digest: 'sha256:' + 'a'.repeat(64),
}

async function* stream(...facts: SentFact[]): AsyncGenerator<SentFact> {
  for (const fact of facts) yield fact
}
async function collect(source: AsyncIterable<TransportFact>): Promise<TransportFact[]> {
  const seen: TransportFact[] = []
  for await (const fact of source) seen.push(fact)
  return seen
}
function storeOf(answer: Awaited<ReturnType<ModelProductStore<string>['store']>>) {
  const asked: unknown[] = []
  const store: ModelProductStore<string> = {
    async store(input) {
      asked.push({ ...input, bytes: await readAll(input.bytes) })
      return answer
    },
  }
  return { store, asked }
}
const failedWith = (diagnostic: string) => ({
  kind: 'ended',
  termination: {
    kind: 'failed',
    fault: { cause: 'output-unavailable', diagnostic, upstreamStatus: null, made: true },
  },
})
const signal = new AbortController().signal

describe('the products of a send', () => {
  it('are taken into media for the consumer the call was admitted for, then sealed as a block that names them', async () => {
    const { store, asked } = storeOf({
      ok: { ref: REF, facts: { kind: 'image', widthPixels: 2, heightPixels: 2 } },
    })
    const facts = await collect(
      storingProducts(stream(product(), ENDED), DEMAND, () => store, signal),
    )
    expect(asked).toEqual([
      {
        principal: 'alice',
        tenant: 'tenant-1',
        call: 'mcall_1',
        holder: CONSUMER,
        mediaType: 'image/png',
        bytes: PNG,
      },
    ])
    expect(facts).toHaveLength(2)
    const [sealed, last] = facts
    expect(sealed).toMatchObject({
      kind: 'block-seal',
      index: '0',
      block: { kind: 'image', ref: REF, transcript: null, facts: { kind: 'image' } },
    })
    expect(JSON.stringify(sealed)).not.toContain('inline')
    expect(last).toEqual(ENDED)
  })

  it('leave the other facts as they are', async () => {
    const opened: TransportFact = { kind: 'response', request: 'gen-1' }
    const facts = await collect(storingProducts(stream(opened, ENDED), DEMAND, undefined, signal))
    expect(facts).toEqual([opened, ENDED])
  })

  it.each([
    [
      'media refuses one for good',
      { failure: { kind: 'refused', reason: 'too-large' } },
      'too-large',
    ],
    [
      'media cannot take one now',
      { failure: { kind: 'unavailable', diagnostic: 'busy' } },
      'store-busy',
    ],
    [
      'what media stored is not what the model makes',
      { ok: { ref: { ...REF, mediaType: 'audio/mpeg' }, facts: { kind: 'file' } } },
      'not-the-output-of-the-model',
    ],
  ] as const)(
    'end the call output-unavailable when %s, and stop reading',
    async (_case, answer, diagnostic) => {
      const { store } = storeOf(answer as never)
      const facts = await collect(
        storingProducts(
          stream(product(), product({ index: '1' }), ENDED),
          DEMAND,
          () => store,
          signal,
        ),
      )
      expect(facts).toEqual([failedWith(diagnostic)])
    },
  )

  it('end the call output-unavailable when storing throws', async () => {
    const store: ModelProductStore<string> = {
      async store() {
        throw new Error('the media service went away')
      },
    }
    const facts = await collect(
      storingProducts(stream(product(), ENDED), DEMAND, () => store, signal),
    )
    expect(facts).toEqual([failedWith('store-threw')])
  })

  it('end the call when no store is wired at all', async () => {
    expect(
      await collect(storingProducts(stream(product(), ENDED), DEMAND, undefined, signal)),
    ).toEqual([failedWith('product-store-absent')])
  })

  it('end the call when there is no store to take them', async () => {
    expect(
      await collect(storingProducts(stream(product(), ENDED), DEMAND, () => null, signal)),
    ).toEqual([failedWith('product-store-absent')])
    expect(
      await collect(withoutProducts(stream({ kind: 'response', request: null }, product(), ENDED))),
    ).toEqual([{ kind: 'response', request: null }, failedWith('product-store-absent')])
  })
})

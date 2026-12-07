import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ModelFault } from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { decodeMediaBody, type Progress } from '../src/fact-stream.ts'
import type { PiResponseDecoder } from '../src/family.ts'
import {
  ResponseBodyReadError,
  type ExchangeResources,
  type InFlightExchange,
} from '../src/http.ts'
import { readAll } from './support/read-all.ts'

const WAV = Uint8Array.from([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WAVE'), 1, 2, 3])
const URL_OF = new URL('https://openrouter.ai/api/v1/audio/speech')

function resourcesOf(closed = false) {
  const inFlight = new Set<InFlightExchange>()
  return { resources: { closed, inFlight } as unknown as ExchangeResources, inFlight }
}

function decoderOf(seen: { path?: string }): PiResponseDecoder<SentFact> {
  return {
    accept: () => ({ ok: [] }),
    acceptProduct: ({ mediaType, files }) => {
      seen.path = files.path(0)
      return {
        ok: [{ kind: 'product', index: '0', output: 'voice', mediaType, bytes: files.read(0) }],
      }
    },
    end: () => ({
      ok: [
        {
          kind: 'account',
          event: 'usage',
          value: {
            usage: [],
            cost: [{ state: 'unknown', unit: 'openrouter-credit', source: 'billable' }],
            trimmed: { state: 'unknown', unit: 'token' },
            place: 'openrouter',
            duration: { state: 'unknown' },
            revision: '1',
          },
        },
        { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
      ],
    }),
    refused: (): ModelFault | null => null,
  }
}

async function read(
  chunks: readonly Uint8Array[],
  options: Readonly<{ closed?: boolean; fail?: string }> = {},
): Promise<{
  facts: SentFact[]
  end: unknown
  seen: { path?: string }
  inFlight: Set<InFlightExchange>
  taken: number[][]
}> {
  const { resources, inFlight } = resourcesOf(options.closed)
  const seen: { path?: string } = {}
  const progress: Progress = { bodyComplete: false }
  const body = (async function* () {
    for (const chunk of chunks) yield chunk
    if (options.fail !== undefined) throw new ResponseBodyReadError(options.fail)
  })()
  const reading = decodeMediaBody({
    body,
    decoder: decoderOf(seen),
    mediaType: 'audio/wav',
    resources,
    url: URL_OF,
    progress,
  })
  const facts: SentFact[] = []
  const taken: number[][] = []
  for (;;) {
    const step = await reading.next()
    if (step.done) return { facts, end: step.value, seen, inFlight, taken }
    if (step.value.kind === 'product') taken.push(Array.from(await readAll(step.value.bytes)))
    facts.push(step.value)
  }
}

describe('an answer whose body is one product', () => {
  it('keeps the bytes beside the exchange, hands them on as the product, then removes them', async () => {
    const { facts, end, seen, inFlight, taken } = await read([WAV.slice(0, 5), WAV.slice(5)])
    const [product] = facts
    expect(product).toMatchObject({
      kind: 'product',
      index: '0',
      output: 'voice',
      mediaType: 'audio/wav',
    })
    expect(taken).toEqual([Array.from(WAV)])
    expect(existsSync(dirname(seen.path ?? ''))).toBe(false)
    expect(inFlight.size).toBe(0)
    expect(end).toEqual({ kind: 'decoded', termination: { kind: 'completed', reason: 'stop' } })
  })

  it('drops the bytes when the body stops short', async () => {
    const { facts, end, inFlight } = await read([WAV.slice(0, 5)], { fail: 'downstream reset' })
    expect(facts).toEqual([])
    expect(end).toEqual({ kind: 'body-lost' })
    expect(inFlight.size).toBe(0)
  })

  it('refuses to read a body when the network has closed', async () => {
    const { facts, end } = await read([WAV], { closed: true })
    expect(facts).toEqual([])
    expect(end).toMatchObject({ kind: 'decoder-fault', fault: { cause: 'output-unavailable' } })
  })
})

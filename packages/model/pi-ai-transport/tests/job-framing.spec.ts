import type { ModelFault } from '@omne-harness/model-contract'
import type { SentFact, TransportFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { decodeBody, type Progress } from '../src/fact-stream.ts'
import type { PiProtocolFrame, PiResponseDecoder } from '../src/family.ts'

const ENDPOINT = new URL('https://queue.fal.run/fal-ai/flux/schnell')

const handle = {
  id: 'job-1',
  poll: 'https://queue.fal.run/jobs/job-1/status',
  result: 'https://queue.fal.run/jobs/job-1',
  cancel: 'https://queue.fal.run/jobs/job-1/cancel',
}

function decoderOf(facts: readonly TransportFact[]): PiResponseDecoder<SentFact> {
  return {
    accept: (_frame: PiProtocolFrame) => ({ ok: [] }),
    end: () => ({ ok: facts }),
    refused: (): ModelFault | null => null,
  }
}

async function decode(
  end: readonly TransportFact[],
  options: Readonly<{ url?: URL; framing?: 'job' | 'whole' }> = {},
): Promise<{ facts: SentFact[]; end: unknown }> {
  const progress: Progress = { bodyComplete: false }
  const body = (async function* () {
    yield new TextEncoder().encode('{"ok":true}')
  })()
  const reading = decodeBody({
    body,
    decoder: decoderOf(end),
    url: options.url ?? ENDPOINT,
    endMarker: null,
    framing: options.framing ?? 'job',
    limits: {
      maxEventBytes: 1024,
      json: {
        maxBytes: 1024,
        maxDepth: 32,
        maxItems: 64,
        maxMembers: 64,
        maxStringLength: 1024,
        maxNumberLength: 64,
      },
    },
    received: () => true,
    progress,
  })
  const facts: SentFact[] = []
  for (;;) {
    const step = await reading.next()
    if (step.done) return { facts, end: step.value }
    facts.push(step.value)
  }
}

describe('the job framing', () => {
  it('ends the submission segment with the handle, and with no ended fact after it', async () => {
    const { facts, end } = await decode([{ kind: 'submitted', job: handle }])
    expect(facts).toEqual([{ kind: 'submitted', job: handle }])
    expect(end).toEqual({ kind: 'submitted' })
  })

  it('still closes a segment that ends with ended, and rejects a second ending', async () => {
    const ended = {
      kind: 'ended',
      termination: {
        kind: 'failed',
        fault: { cause: 'upstream-unavailable', upstreamStatus: null, diagnostic: 'x' },
      },
    } as const
    const both = await decode([ended, { kind: 'submitted', job: handle }])
    expect(both.end).toEqual({
      kind: 'decoder-fault',
      fault: {
        cause: 'upstream-protocol',
        diagnostic: 'decoder-ended-twice',
        upstreamStatus: null,
      },
    })
  })

  it('refuses an address outside the submission host, or not over https', async () => {
    for (const job of [
      { ...handle, poll: 'https://elsewhere.test/jobs/job-1/status' },
      { ...handle, result: 'http://queue.fal.run/jobs/job-1' },
      { ...handle, cancel: 'https://queue.fal.run.evil.test/jobs/job-1/cancel' },
      { ...handle, id: '' },
    ]) {
      const { facts, end } = await decode([{ kind: 'submitted', job }])
      expect(facts).toEqual([])
      expect(end).toEqual({
        kind: 'decoder-fault',
        fault: { cause: 'upstream-protocol', diagnostic: 'job-handle', upstreamStatus: null },
      })
    }
  })

  it('accepts a handle without a result or cancel address', async () => {
    const { facts } = await decode([
      { kind: 'submitted', job: { ...handle, result: null, cancel: null } },
    ])
    expect(facts).toEqual([{ kind: 'submitted', job: { ...handle, result: null, cancel: null } }])
  })
})

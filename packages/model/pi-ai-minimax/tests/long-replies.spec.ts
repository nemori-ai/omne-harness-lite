import { readdirSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import { replayStream } from '@omne-harness/pi-ai-transport/testing'
import { checked, recordedRequest, withBinding } from './support/requests.ts'

/** Eleven replies of minimax-m4 from one real benchmark run, 15,000 to 33,000 output tokens each. */
const DIRECTORY = new URL('./fixtures/long-replies/', import.meta.url)

/** The output limit that run asked for. */
function asked(): LlmModelRequest {
  const request = recordedRequest()
  const parameters = (request['parameters'] as readonly { kind: string }[]).map(parameter =>
    parameter.kind === 'max-output-tokens' ? { ...parameter, value: '32768' } : parameter,
  )
  return checked({ ...request, parameters })
}

const ENDINGS: Readonly<Record<string, unknown>> = {
  tool_calls: { kind: 'completed', reason: 'tool-suggestions' },
  length: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
}

it.each(readdirSync(DIRECTORY).toSorted())(
  'takes the whole of the real reply %s, as long as its output limit allowed',
  name =>
    withBinding(asked(), async binding => {
      const stream = gunzipSync(readFileSync(new URL(name, DIRECTORY)))
      const finish = /"native_finish_reason":"([a-z_]+)"/.exec(stream.toString('utf8'))?.[1] ?? ''
      const facts = await replayStream(binding, stream, asked())
      expect(facts.at(-1)).toEqual({ kind: 'ended', termination: ENDINGS[finish] })
      const calls = new Set(
        [...stream.toString('utf8').matchAll(/"tool_calls":\[\{"index":(\d+),"id":"/g)].map(
          match => match[1],
        ),
      )
      const sealed = facts.filter(
        fact => fact.kind === 'block-seal' && fact.block.kind === 'tool_call',
      )
      expect(sealed.length).toBe(finish === 'tool_calls' ? calls.size : sealed.length)
    }),
)

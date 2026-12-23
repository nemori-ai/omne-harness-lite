import { askedIn, type Asked } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayAnswer, GatewayScript } from '../fixtures/model-gateway.ts'

const PATH = '/api/v1/batches'
export const BATCH_COST = 0.0006

type Submission = Readonly<{
  endpoint: string
  model: string
  provider: unknown
  requests: readonly Readonly<{ custom_id: string; body: Record<string, unknown> }>[]
}>
type Batch = { asked: Asked; submission: Submission; status: string; reply: string }

/** One reply of words, whole, as each interface answers it outside a stream. */
const WHOLE: Readonly<Record<string, (model: string, text: string) => object>> = {
  '/v1/chat/completions': (model, text) => ({
    model,
    provider: 'Lab',
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 9, completion_tokens: 2 },
  }),
  '/v1/messages': (model, text) => ({
    id: 'msg_batch',
    type: 'message',
    role: 'assistant',
    model,
    provider: 'Anthropic',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 9, output_tokens: 2, cost: null },
  }),
  '/v1/responses': (model, text) => ({
    id: 'resp_batch',
    object: 'response',
    model,
    status: 'completed',
    output: [
      {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        status: 'completed',
        phase: 'final_answer',
        content: [{ type: 'output_text', text, annotations: [], logprobs: [] }],
      },
    ],
    usage: {
      input_tokens: 9,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 2,
      output_tokens_details: { reasoning_tokens: 0 },
    },
  }),
}

const json = (body: unknown, status = 200): GatewayAnswer => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

/**
 * The batch interface of a scripted gateway beside its other interfaces. A batch runs until the test ends it, by the
 * words of its question; `refuses` answers the submission of such a question at once instead.
 */
export function batching(
  script: GatewayScript,
  options: Readonly<{ refuses?: (asked: Asked) => string | null }> = {},
) {
  const batches = new Map<string, Batch>()
  const told: string[] = []
  const submit = (submission: Submission): GatewayAnswer => {
    const [only] = submission.requests
    if (only === undefined) throw new Error('a batch of nothing')
    const { asked } = askedIn(`/api${submission.endpoint}`, JSON.stringify(only.body))
    const refused = options.refuses?.(asked) ?? null
    if (refused !== null) return json({ error: { message: refused } }, 400)
    const id = `batch-${String(batches.size + 1)}`
    batches.set(id, { asked, submission, status: 'validating', reply: '' })
    return json({ id, object: 'batch', status: 'validating' }, 202)
  }
  const viewOf = (id: string, { submission, status, reply }: Batch) => {
    const [only] = submission.requests
    const whole = WHOLE[submission.endpoint]
    const done = status === 'completed'
    return {
      id,
      status,
      provider: 'Lab',
      usage: done ? { cost: BATCH_COST } : null,
      results: done
        ? [
            {
              custom_id: only?.custom_id,
              response: { status_code: 200, body: whole?.(submission.model, reply) },
              error: null,
            },
          ]
        : null,
      error: status === 'failed' ? { message: 'Failed to submit batch to provider.' } : null,
    }
  }
  const answering: GatewayScript = request => {
    const { method, path, posted } = request
    if (method === 'POST' && path === PATH) return submit(posted as unknown as Submission)
    if (!path.startsWith(`${PATH}/`)) return script(request)
    const [id = '', action] = path.slice(PATH.length + 1).split('/')
    const batch = batches.get(id)
    if (batch === undefined) return json({ error: { message: 'no such batch' } }, 404)
    if (method === 'GET') return json(viewOf(id, batch))
    told.push(`${action === 'cancel' ? 'cancel' : 'drop'} ${id}`)
    if (method === 'DELETE') batches.delete(id)
    return json({ id })
  }
  const ending = (words: string): Batch => {
    const found = [...batches.values()].find(batch => batch.asked.mentions(words))
    if (found === undefined) throw new Error(`no batch asks: ${words}`)
    return found
  }
  return {
    script: answering,
    /** What was asked of batches after their submission, in order: to stop one, or to keep it no longer. */
    told,
    submissions: (words: string) =>
      [...batches.values()]
        .filter(batch => batch.asked.mentions(words))
        .map(each => each.submission),
    finish(words: string, reply: string): void {
      Object.assign(ending(words), { status: 'completed', reply })
    },
    fail(words: string): void {
      ending(words).status = 'failed'
    },
  }
}

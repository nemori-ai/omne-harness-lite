import { createHash } from 'node:crypto'

const WORDS = ['copper', 'harbor', 'ledger', 'granite', 'orchard', 'signal', 'meadow', 'turbine']

export function filler(seed: string, sentences: number): string {
  let x = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0
  const next = (n: number) => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0), x % n)
  return Array.from({ length: sentences }, () => {
    const [a, b, c] = [next(8), next(8), next(9000) + 100]
    return `On day ${String(next(900))} the ${WORDS[a] ?? ''} ${WORDS[b] ?? ''} counted ${String(c)}.`
  }).join(' ')
}

export const SURVEY_PATH = '/api/v1/messages'
// Well inside the time the upstream takes to answer a cold request of this size: about half a second.
const IN_FLIGHT_MS = 150

export type SurveyStep = Readonly<{ id: string; waitMs: number; body: string }>
export type SurveyExchange = Readonly<{
  id: string
  /** The moment the request was started: the lifetime of an entry runs from it. */
  at: string
  /** The moment its answer had come: a request started before it reads nothing this one wrote. */
  answered?: string
  digest: string
  status: number
  input: number
  read: number
  write: number
  cost: number | null
}>
export type Survey = Readonly<{ run: string; route: string; exchanges: readonly SurveyExchange[] }>

export const digestOf = (body: string): string => createHash('sha256').update(body).digest('hex')

/**
 * The requests that measure the upstream semantics the Messages engine relies on. Chains a to d share nothing:
 * a and b ask whether a mark inside the part read makes an entry, c and d whether a read renews. Chains e and f
 * share their system: f1 starts while e1 is being answered, and asks whether it reads what e1 writes.
 */
export function surveyChains(run: string, route: string): readonly (readonly SurveyStep[])[] {
  const mark = { cache_control: { type: 'ephemeral', ttl: '5m' } }
  const system = (tag: string, marked: boolean) => [
    {
      type: 'text',
      text: `Survey ${run}-${tag}. Answer ok.\n${filler(`${run}${tag}`, 400)}`,
      ...(marked ? mark : {}),
    },
  ]
  const user = (tag: string, marked: boolean) => ({
    role: 'user',
    content: [
      { type: 'text', text: `Entry ${tag}. ${filler(tag, 40)} Complete?`, ...(marked ? mark : {}) },
    ],
  })
  const reply = { role: 'assistant', content: [{ type: 'text', text: 'ok' }] }
  const step = (id: string, waitMs: number, system: unknown, messages: unknown[]): SurveyStep => ({
    id,
    waitMs,
    body: JSON.stringify({
      model: route,
      provider: { order: ['anthropic'], allow_fallbacks: false },
      max_tokens: 8,
      system,
      messages,
    }),
  })
  const inner = (tag: string, innerMark: boolean) => [
    step(`${tag}1`, 0, system(tag, false), [user('m1', true)]),
    step(`${tag}2`, 5_000, system(tag, innerMark), [user('m1', false), reply, user('m2', true)]),
    step(`${tag}3`, 3_000, system(tag, true), [user('x1', true)]),
  ]
  const renewal = (tag: string, read: boolean) => [
    step(`${tag}1`, 0, system(tag, true), [user('m1', true)]),
    ...(read
      ? [step(`${tag}2`, 210_000, system(tag, false), [user('m1', false), reply, user('m2', true)])]
      : []),
    step(`${tag}3`, read ? 180_000 : 390_000, system(tag, true), [user('x1', true)]),
  ]
  const flight = [
    [
      step('e1', 0, system('e', true), [user('m1', true)]),
      step('e3', 5_000, system('e', true), [user('m1', false), reply, user('m2', true)]),
    ],
    [step('f1', IN_FLIGHT_MS, system('e', true), [user('n1', true)])],
  ]
  return [inner('a', true), inner('b', false), renewal('c', true), renewal('d', false), ...flight]
}

async function send(key: string, step: SurveyStep): Promise<SurveyExchange> {
  const at = new Date().toISOString()
  const response = await fetch(`https://openrouter.ai${SURVEY_PATH}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: step.body,
    signal: AbortSignal.timeout(180_000),
  })
  const usage = ((await response.json()) as { usage?: Record<string, number> }).usage ?? {}
  return {
    id: step.id,
    at,
    answered: new Date().toISOString(),
    digest: digestOf(step.body),
    status: response.status,
    input: usage['input_tokens'] ?? 0,
    read: usage['cache_read_input_tokens'] ?? 0,
    write: usage['cache_creation_input_tokens'] ?? 0,
    cost: typeof usage['cost'] === 'number' ? usage['cost'] : null,
  }
}

/** Sends the chains side by side, each in its order, and gives every exchange in the order they were started. */
export async function sendSurvey(
  key: string,
  chains: readonly (readonly SurveyStep[])[],
  sleep: (ms: number) => Promise<void>,
): Promise<readonly SurveyExchange[]> {
  const sent = await Promise.all(
    chains.map(async chain => {
      const exchanges: SurveyExchange[] = []
      for (const step of chain) {
        if (step.waitMs > 0) await sleep(step.waitMs)
        exchanges.push(await send(key, step))
      }
      return exchanges
    }),
  )
  return sent.flat().toSorted((one, other) => one.at.localeCompare(other.at))
}

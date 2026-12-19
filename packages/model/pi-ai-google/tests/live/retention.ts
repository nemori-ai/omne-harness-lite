// Measures how long the pinned upstream keeps an implicit prefix: one chain per wait, as described
// in tests/fixtures/observations/cache-retention.json. Prints the rows to append there. Run:
//   node --experimental-strip-types tests/live/retention.ts <origin> <model> <upstream> [<minutes>...]
type Json = Record<string, unknown>

const [origin, model, upstream, ...waits] = process.argv.slice(2)
if (origin === undefined || model === undefined || upstream === undefined)
  throw new Error('usage: retention.ts <origin> <model> <upstream> [<minutes>...]')
const minutes = waits.length === 0 ? [1, 3, 5, 10, 20, 40] : waits.map(Number)
const SENTENCE = 'The quick brown fox jumps over the lazy dog near the quiet river bank at dawn. '
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const rows: Json[] = []

async function turn(id: string, messages: unknown[]) {
  const at = new Date().toISOString()
  const response = await fetch(new URL('/api/v1/chat/completions', origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      provider: { order: [upstream], allow_fallbacks: false },
      max_tokens: 16,
      messages,
    }),
  })
  const json = (await response.json()) as Json
  const usage = (json.usage ?? {}) as Json
  const details = (usage.prompt_tokens_details ?? {}) as Json
  const row = {
    model,
    id,
    at,
    status: response.status,
    input: usage.prompt_tokens,
    read: details.cached_tokens,
    written: details.cache_write_tokens,
    served: json.provider,
    cost: usage.cost,
  }
  rows.push(row)
  console.error(JSON.stringify(row))
}

async function chain(wait: number, offset: number) {
  await sleep(offset)
  const system = `Chain ${wait} ${Date.now()}-${Math.random()}. ${SENTENCE.repeat(400)}`
  const messages: unknown[] = [
    { role: 'system', content: system },
    { role: 'user', content: 'Say ok.' },
  ]
  await turn(`g${wait}-write`, messages)
  await sleep(20_000)
  messages.push({ role: 'assistant', content: 'ok' }, { role: 'user', content: 'Say ok again.' })
  await turn(`g${wait}-confirm`, messages)
  await sleep(wait * 60_000)
  messages.push(
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'Say ok once more.' },
  )
  await turn(`g${wait}-read`, messages)
}

await Promise.all(minutes.map((wait, index) => chain(wait, index * 1500)))
console.log(JSON.stringify(rows, null, 2))

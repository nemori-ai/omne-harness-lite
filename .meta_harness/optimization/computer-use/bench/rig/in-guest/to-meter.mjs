// Preloaded into the server of a run: what would go to the provider goes to the meter on the machine of the bench, and is
// written down with its answer. The product is told nothing of it and is changed nowhere.
import { appendFileSync } from 'node:fs'

const { BENCH_METER: meter, BENCH_FORWARDED: file } = process.env
const own = globalThis.fetch
let next = 0
if (meter !== undefined)
  globalThis.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : String(input?.url ?? input)
    if (!url.startsWith('https://openrouter.ai/')) return own.call(this, input, init)
    const exchange = `${String(process.pid)}.${String((next += 1))}`
    const write = more =>
      appendFileSync(file, `${JSON.stringify({ exchange, at: Date.now(), url, ...more })}\n`)
    write({ part: 'request', body: typeof init?.body === 'string' ? init.body : null })
    const to = url.replace('https://openrouter.ai', meter)
    const answered = await own.call(
      this,
      typeof input === 'string' ? to : new Request(to, input),
      init,
    )
    void answered
      .clone()
      .text()
      .then(body => write({ part: 'response', status: answered.status, body }))
      .catch(failure =>
        write({ part: 'response', status: answered.status, broken: String(failure) }),
      )
    return answered
  }

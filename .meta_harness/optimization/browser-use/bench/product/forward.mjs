// Preloaded into the server of a run: writes down each request that goes to the provider and its answer, as they are.
// It changes nothing in either.
import { appendFileSync } from 'node:fs'

const file = process.env.BROWSER_BENCH_FORWARDED
const own = globalThis.fetch
let next = 0
if (file !== undefined)
  globalThis.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : String(input?.url ?? input)
    if (!url.includes('openrouter.ai')) return own.call(this, input, init)
    const exchange = `${String(process.pid)}.${String((next += 1))}`
    const write = more =>
      appendFileSync(file, `${JSON.stringify({ exchange, at: Date.now(), url, ...more })}\n`)
    write({ part: 'request', body: typeof init?.body === 'string' ? init.body : null })
    const answered = await own.call(this, input, init)
    void answered
      .clone()
      .text()
      .then(body => write({ part: 'response', status: answered.status, body }))
      .catch(failure =>
        write({ part: 'response', status: answered.status, broken: String(failure) }),
      )
    return answered
  }

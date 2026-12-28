// Preloaded into the server of a run: what would go to the provider goes to the meter on the machine of the bench, and is
// written down with its answer. The product is told nothing of it and is changed nowhere.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { withKept } from './kept.mjs'

const {
  BENCH_METER: meter,
  BENCH_FORWARDED: file,
  BENCH_KEPT: kept,
  BENCH_TOOL: tool,
} = process.env
/** Only what asks the model with the tools of the other hands is given back what they said and showed. */
function given(body) {
  if (tool === undefined || !existsSync(join(kept, 'words.json'))) return body
  const asked = JSON.parse(body)
  if (!asked.tools?.some(one => one.name === tool)) return body
  return JSON.stringify(withKept(asked, tool, name => readFileSync(join(kept, name), 'utf8')))
}
const own = globalThis.fetch
let next = 0
if (meter !== undefined)
  globalThis.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : String(input?.url ?? input)
    if (!url.startsWith('https://openrouter.ai/')) return own.call(this, input, init)
    const exchange = `${String(process.pid)}.${String((next += 1))}`
    const write = more =>
      appendFileSync(file, `${JSON.stringify({ exchange, at: Date.now(), url, ...more })}\n`)
    const body = typeof init?.body === 'string' ? given(init.body) : null
    write({ part: 'request', body })
    const to = url.replace('https://openrouter.ai', meter)
    const answered = await own.call(
      this,
      typeof input === 'string' ? to : new Request(to, input),
      body === null ? init : { ...init, body },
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

// What one run asked of the model, added up from the exchanges the capture preload wrote: one usage per answer,
// as the upstream reported it. An answer without a usage is counted and not guessed.
import { closeSync, existsSync, openSync, readSync } from 'node:fs'

/** Calls `visit` with each non-empty line of a UTF-8 file, reading in chunks so files over V8's string limit still work. */
export function eachJsonlLine(file, visit) {
  if (!existsSync(file)) return
  const fd = openSync(file, 'r')
  const chunk = Buffer.allocUnsafe(8 * 1024 * 1024)
  let carry = Buffer.alloc(0)
  try {
    for (;;) {
      const got = readSync(fd, chunk, 0, chunk.length, null)
      if (got === 0) break
      const data =
        carry.length > 0 ? Buffer.concat([carry, chunk.subarray(0, got)]) : chunk.subarray(0, got)
      let start = 0
      for (;;) {
        const nl = data.indexOf(10, start)
        if (nl < 0) break
        if (nl > start) visit(data.toString('utf8', start, nl))
        start = nl + 1
      }
      carry = start < data.length ? Buffer.from(data.subarray(start)) : Buffer.alloc(0)
    }
    if (carry.length > 0) visit(carry.toString('utf8'))
  } finally {
    closeSync(fd)
  }
}

/** The last usage object in one answer body: a JSON body, or a stream of `data:` lines. */
function lastUsage(body) {
  let found
  const take = value => {
    if (value === null || typeof value !== 'object') return
    if (value.usage !== null && typeof value.usage === 'object')
      found = { ...found, ...value.usage }
    if (value.message !== undefined) take(value.message)
    if (value.response !== undefined) take(value.response)
  }
  try {
    take(JSON.parse(body))
  } catch {
    for (const line of body.split('\n')) {
      if (!line.startsWith('data:')) continue
      try {
        take(JSON.parse(line.slice(5)))
      } catch {
        // `data: [DONE]` and keep-alive lines carry nothing.
      }
    }
  }
  return found
}

const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

export function usageOf(file) {
  const sum = {
    exchanges: 0,
    failed: 0,
    unreported: 0,
    input: 0,
    output: 0,
    cached: 0,
    cost: 0,
    uncosted: 0,
  }
  if (!existsSync(file)) return sum
  eachJsonlLine(file, line => {
    if (line.trim() === '') return
    const record = JSON.parse(line)
    if (record.part !== 'response') return
    sum.exchanges += 1
    if (record.status !== 200) {
      sum.failed += 1
      return
    }
    const usage = lastUsage(record.body ?? '')
    if (usage === undefined) {
      sum.unreported += 1
      return
    }
    sum.input += number(usage.prompt_tokens ?? usage.input_tokens)
    sum.output += number(usage.completion_tokens ?? usage.output_tokens)
    sum.cached += number(
      usage.prompt_tokens_details?.cached_tokens ??
        usage.input_tokens_details?.cached_tokens ??
        usage.cache_read_input_tokens,
    )
    if (typeof usage.cost === 'number') sum.cost += usage.cost
    else sum.uncosted += 1
  })
  return sum
}

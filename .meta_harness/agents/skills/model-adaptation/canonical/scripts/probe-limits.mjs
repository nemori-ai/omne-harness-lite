// probe-limits.mjs <model> <provider> [--sizes MB,MB,...] [--image MB] [--halve n] [--out file]
// Finds how large one request to a model may be. Small pictures are made heavy with a chunk every decoder skips, so
// the bytes are many and the tokens few. Climbs the sizes until one is refused, then halves the gap.
// The key comes from OPENROUTER_API_KEY and goes only into the Authorization header.
import { randomBytes } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { crc32, deflateSync, gzipSync, zstdCompressSync } from 'node:zlib'

const [model, provider, ...rest] = process.argv.slice(2)
if (model === undefined || provider === undefined) throw new Error('give a model and a provider')
const flag = (name, fallback) => {
  const at = rest.indexOf(`--${name}`)
  return at < 0 ? fallback : rest[at + 1]
}
const sizes = flag('sizes', '10,30,60,100').split(',').map(Number)
const eachImage = Number(flag('image', '4')) * 1e6
const halvings = Number(flag('halve', '2'))
const out = flag('out', 'limits.jsonl')
const zip = flag('zip', '')
const zipped = text =>
  zip === 'gzip' ? gzipSync(text, { level: 1 }) : zip === 'zstd' ? zstdCompressSync(text) : text
const SIDE = 64

function chunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length)
  head.write(type, 4, 'latin1')
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0)
  return Buffer.concat([head, data, sum])
}

function picture(bytes) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(SIDE, 0)
  header.writeUInt32BE(SIDE, 4)
  header[8] = 8
  header[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(SIDE * 3, 200)])
  const rows = Buffer.concat(Array.from({ length: SIDE }, () => row))
  const filler = Math.max(0, Math.floor(bytes * 0.75) - 400)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('prVt', randomBytes(filler)),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

function bodyOf(total) {
  const images = Math.max(1, Math.ceil(total / eachImage))
  const content = Array.from({ length: images }, () => ({
    type: 'image_url',
    image_url: { url: `data:image/png;base64,${picture(total / images)}` },
  }))
  const text = JSON.stringify({
    model,
    provider: { order: [provider], allow_fallbacks: false },
    max_tokens: 16,
    usage: { include: true },
    messages: [
      { role: 'user', content: [...content, { type: 'text', text: 'Reply with one word: ok' }] },
    ],
  })
  return { images, text }
}

let spent = 0

function readAnswer(status, text) {
  let answer
  try {
    answer = JSON.parse(text)
  } catch {
    return { status, said: text, cost: 0, by: '' }
  }
  const failure = answer.error ?? answer.choices?.[0]?.error
  const by = answer.provider ?? failure?.metadata?.provider_name ?? ''
  const cost = answer.usage?.cost ?? 0
  if (failure)
    return {
      status: failure.code ?? status,
      said: `${failure.message} ${failure.metadata?.raw ?? ''}`,
      cost,
      by,
    }
  const choice = answer.choices?.[0]
  return { status, said: choice?.message?.content ?? choice?.finish_reason ?? '', cost, by }
}

async function ask(megabytes) {
  const { images, text } = bodyOf(megabytes * 1e6)
  const packed = zipped(text)
  const from = Date.now()
  let answer
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'content-type': 'application/json',
        ...(zip === '' ? {} : { 'content-encoding': zip }),
      },
      body: packed,
      signal: AbortSignal.timeout(170_000),
    })
    answer = readAnswer(response.status, await response.text())
  } catch (error) {
    answer = { status: 0, said: `${error.name}: ${error.cause?.code ?? error.message}`, cost: 0, by: '' }
  }
  spent += answer.cost
  const line = {
    at: new Date().toISOString(),
    model,
    provider,
    bytes: Buffer.byteLength(text),
    zip,
    wire: Buffer.byteLength(packed),
    images,
    ...answer,
    ms: Date.now() - from,
    said: String(answer.said).replace(/\s+/g, ' ').slice(0, 260),
  }
  appendFileSync(out, `${JSON.stringify(line)}\n`)
  const size = (line.bytes / 1e6).toFixed(1)
  const seconds = (line.ms / 1000).toFixed(0)
  console.log(`${size} MB${zip === '' ? '' : ` (${zip} ${(line.wire / 1e6).toFixed(1)})`} x${images} -> ${line.status} ${line.by} ${seconds}s $${line.cost.toFixed(5)} ${line.said.slice(0, 150)}`)
  return line.status === 200
}

let taken = 0
let refused = null
for (const size of sizes) {
  if (await ask(size)) taken = size
  else {
    refused = size
    break
  }
}
for (let round = 0; round < halvings && refused !== null && refused - taken > 1; round += 1) {
  const middle = (taken + refused) / 2
  if (await ask(middle)) taken = middle
  else refused = middle
}
console.log(`${model} @${provider}: taken ${taken} MB, refused ${refused ?? '-'} MB, spent $${spent.toFixed(4)}`)

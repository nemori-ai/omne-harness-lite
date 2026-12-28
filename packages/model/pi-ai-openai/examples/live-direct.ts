// One real direct live call through the transport. Run: node --env-file=<file> --experimental-strip-types
// examples/live-direct.ts <output dir> <wav>. The key is read from GPT_LIVE_API_KEY and is redacted from every record.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeModelOperationId, type LiveModelRequest } from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  type LiveFact,
  type TokenizerSource,
} from '@omne-harness/model-contract/provider'
import {
  OPENAI_LIVE_OWNER,
  OPENAI_LIVE_RECORDS,
  createOpenAiLiveFamily,
} from '@omne-harness/pi-ai-openai'
import {
  composeFamilies,
  createNetworkResources,
  createPiTransport,
  recordAdoption,
  type LiveSocket,
} from '@omne-harness/pi-ai-transport'
import { exampleAdoption } from './support.ts'

const clock = () =>
  /* wall-clock: operation-timing -- a probe measures how long the upstream takes */ Date.now()
const KEY = process.env['GPT_LIVE_API_KEY'] ?? ''
// Counts a character as a token: more than the upstream counts, so what is said always fits.
const CHARACTERS: TokenizerSource = {
  acquire: definition => ({
    ok: {
      tokenizer: {
        definition,
        count: async segments => ({
          ok: {
            tokens: String(segments.reduce((n, s) => n + ('text' in s ? s.text.length : 1), 0)),
          },
        }),
      },
      release: async () => {},
    },
  }),
}
const HERE = dirname(fileURLToPath(import.meta.url))
const [out = '', wav = ''] = process.argv.slice(2)
const T0 = clock()
const HARD_STOP_MS = 38_000
mkdirSync(out, { recursive: true })
const file = join(out, 'call.jsonl')
writeFileSync(file, '')

function redact(text: string): string {
  const cut = KEY === '' ? text : text.split(KEY).join('<redacted>')
  return cut.replace(/(Bearer\s+)[^\s"']+/giu, '$1<redacted>')
}
function record(what: string, data: Readonly<Record<string, unknown>> = {}): void {
  appendFileSync(file, `${redact(JSON.stringify({ t: clock() - T0, what, ...data }))}\n`)
}
const say = (line: string) => process.stdout.write(`${redact(line)}\n`)
const sdpShown = (sdp: unknown) => (typeof sdp === 'string' ? `<sdp ${sdp.length} chars>` : sdp)
for (const kind of ['uncaughtException', 'unhandledRejection'])
  process.on(kind, error => {
    say(`${kind}: ${String(error instanceof Error ? error.message : error).slice(0, 300)}`)
    process.exit(3)
  })
if (KEY === '' || out === '' || wav === '') {
  say(`usage: live-direct.ts <out> <wav>; key ${KEY === '' ? 'missing' : 'set'}`)
  process.exit(2)
}

// The page: it makes the offer and takes the answer; the in-memory handshake below answers it.
const page = readFileSync(join(HERE, 'live-direct.html'), 'utf8')
const offered = Promise.withResolvers<string>()
const answered = Promise.withResolvers<Readonly<Record<string, unknown>>>()
const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html' })
    return res.end(page)
  }
  let raw = ''
  for await (const chunk of req) raw += String(chunk)
  const parsed: unknown = JSON.parse(raw)
  const sdp = typeof parsed === 'object' && parsed !== null && 'sdp' in parsed ? parsed.sdp : null
  offered.resolve(String(sdp))
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(await answered.promise))
})
await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
const address = server.address()
const port = typeof address === 'object' && address !== null ? address.port : 0

type Page = Readonly<{
  evaluate(script: string): Promise<unknown>
  exposeFunction(name: string, fn: (item: Readonly<Record<string, unknown>>) => void): Promise<void>
  goto(url: string): Promise<unknown>
}>
type Browser = Readonly<{ newPage(): Promise<Page>; close(): Promise<void> }>
const desktop = createRequire(resolve(HERE, '../../../../apps/desktop/package.json'))
const { chromium } = desktop('@playwright/test') as {
  chromium: { launch(options: Readonly<Record<string, unknown>>): Promise<Browser> }
}
const browser = await chromium.launch({
  headless: true,
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${wav}%noloop`,
    '--autoplay-policy=no-user-gesture-required',
  ],
})
const tab = await browser.newPage()
await tab.exposeFunction('report', item => {
  if (item['kind'] === 'dc') record('device.event', { data: item['data'] })
  else record(`page.${String(item['name'] ?? item['kind'])}`, item)
})
await tab.goto(`http://127.0.0.1:${port}/`)
void tab.evaluate('window.startCall()')
const offer = await offered.promise
record('handshake.offer', { sdp: sdpShown(offer) })

// The in-memory handshake: the offer the page made, its answer back to the page, a failure to open.
const device = {
  offer,
  async answer(sdp: string) {
    record('handshake.answer', { sdp: sdpShown(sdp) })
    answered.resolve({ ok: true, sdp })
    return true
  },
  notOpened(reason: string) {
    record('handshake.not-opened', { reason })
    answered.resolve({ ok: false, reason })
  },
}

type SocketConstructor = new (url: URL, init: Readonly<{ headers: unknown }>) => LiveSocket
const AUDIO = new Set(['session.output_audio.delta', 'session.input_audio.append'])
const echoes = { count: 0 }
let secrets: ReadonlyMap<string, string> | undefined
const network = createNetworkResources({ maxConnections: 2, idleConnectionTimeoutMs: 1_000 })
const transport = createPiTransport({
  now: () =>
    /* wall-clock: clock-source -- an example run has no clock of Model: the system one ages its marks */ Date.now(),
  network,
  families: composeFamilies([createOpenAiLiveFamily({ tokenizers: CHARACTERS })]),
  routes: {
    openai: {
      endpoints: {
        'live-sessions': { url: 'wss://api.openai.com/v1/live/sessions', endMarker: null },
        'live-sessions-direct': { url: 'https://api.openai.com/v1/live/sessions', endMarker: null },
      },
      accounting: { place: 'openai', costUnit: 'USD' },
      auth: { kind: 'bearer', item: 'apiKey' },
    },
  },
  credential: { read: () => secrets },
  limits: {
    connectTimeoutMs: 30_000,
    maxErrorBodyBytes: 4_096,
    json: {
      maxBytes: 1_048_576,
      maxDepth: 64,
      maxItems: 4_096,
      maxMembers: 1_024,
      maxStringLength: 1_048_576,
      maxNumberLength: 64,
    },
  },
  async liveCreate({ url, headers, body, signal }) {
    const shown: unknown = JSON.parse(body)
    const made = shown as { transport: { sdp: unknown } }
    made.transport.sdp = sdpShown(made.transport.sdp)
    record('create.request', { url: url.href, headers: Object.keys(headers), body: shown })
    const init = { method: 'POST', headers: { ...headers, 'content-type': 'application/json' } }
    const response = await fetch(url, { ...init, body, signal })
    const text = await response.text()
    const answer: unknown = JSON.parse(text)
    const reply = answer as { transport?: { sdp?: unknown } }
    if (reply.transport !== undefined) reply.transport.sdp = sdpShown(reply.transport.sdp)
    record('create.response', { status: response.status, body: answer })
    return { status: response.status, body: text }
  },
  liveSocket(url, headers) {
    record('side.attach', { url: url.href.replace(/sessions\/[^/]+\//u, 'sessions/<id>/') })
    const socket = new (WebSocket as unknown as SocketConstructor)(url, { headers })
    socket.addEventListener('message', ({ data }) => {
      const event: unknown = JSON.parse(String(data))
      const type =
        typeof event === 'object' && event !== null && 'type' in event ? event.type : null
      if (typeof type === 'string' && AUDIO.has(type)) echoes.count += 1
      else record('side.event', { event })
    })
    return socket
  },
})

const record0 = OPENAI_LIVE_RECORDS[0]
if (record0 === undefined) throw new Error('no live record')
const judged = judgeModelRequest('live', {
  kind: 'live',
  profile: exampleAdoption('live-profile'),
  suppliers: [
    {
      adoption: recordAdoption(OPENAI_LIVE_OWNER, record0),
      provider: 'openai',
      model: record0.route.model,
      credential: { layer: 'official' },
    },
  ],
  fallback: false,
  retryPolicy: exampleAdoption('retry-policy'),
  source: exampleAdoption('source'),
  input: ['voice', 'text'],
  instructions: 'Be concise. Answer in one short sentence.',
  history: [],
  voice: 'marin',
  media: { via: 'direct', handshake: 'hs-probe-301' },
})
if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
const request: LiveModelRequest = judged.ok
const [supplier] = request.suppliers
const prepared = await transport.transport.prepare(request, supplier, { unaccepted: [], device })
if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared.failure))
const materialized = await prepared.ok.materialize(new AbortController().signal)
if (!('ok' in materialized) || !('open' in materialized.ok)) throw new Error('not a live session')
secrets = new Map([['apiKey', KEY]])
const session = materialized.ok.open(new AbortController().signal)
secrets = undefined
record('opened-locally')

const id = decodeModelOperationId('mop_probe301ctx1')
if (!('ok' in id)) throw new Error('no operation id')
const facts: { t: number; fact: LiveFact }[] = []
let openedAt: number | null = null
let closedAt: number | null = null
let pageClosedAt: number | null = null
const reading = (async () => {
  for await (const fact of session.facts) {
    facts.push({ t: clock() - T0, fact })
    record('fact', { fact })
    if (fact.kind === 'opened') openedAt = clock()
    if (fact.kind === 'closed') closedAt = clock()
  }
})()
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
while (openedAt === null && clock() - T0 < HARD_STOP_MS) await sleep(20)
const steps: [number, () => Promise<unknown> | unknown][] = [
  [
    3_000,
    () => {
      const command = { type: 'say', use: 'context', about: null, content: [] } as const
      const text = { kind: 'text', id: 'ctx', text: 'Note: the caller is testing the line.' }
      const said = {
        ...command,
        content: [{ ...text, visibility: { toHuman: true, toModel: true } }],
      }
      record('side.command', { result: session.input.send(said as never, id.ok) })
    },
  ],
  [
    4_000,
    async () =>
      record('device.command', {
        result: await tab.evaluate(
          `window.dcSend({ type: 'session.thinking.append', event_id: 'evt_dc_ctx', delegation_id: null, content: 'from the page' })`,
        ),
      }),
  ],
  [
    14_000,
    async () => {
      pageClosedAt = clock()
      await tab.evaluate('window.closeCall()')
    },
  ],
]
const start = openedAt ?? clock()
for (const [after, step] of steps) {
  while (clock() < start + after && closedAt === null && clock() - T0 < HARD_STOP_MS)
    await sleep(20)
  if (closedAt !== null || clock() - T0 >= HARD_STOP_MS) break
  await step()
}
while (closedAt === null && clock() - T0 < HARD_STOP_MS) await sleep(20)
if (closedAt === null) {
  record('hard-stop')
  session.input.close()
  await sleep(1_000)
}
await session.facts[Symbol.asyncIterator]().return?.()
await Promise.race([reading, sleep(1_000)])
await browser.close()
server.close()
await transport.close()
await network.close()

const transcripts = (who: string) =>
  facts.filter(
    ({ fact }) => fact.kind === 'event' && fact.event.t === 'transcript' && fact.event.who === who,
  ).length
const summary = {
  opened: openedAt !== null,
  callerTranscripts: transcripts('caller'),
  modelTranscripts: transcripts('model'),
  command: facts.find(({ fact }) => fact.kind === 'command')?.fact ?? null,
  account: facts.find(({ fact }) => fact.kind === 'account')?.fact ?? null,
  closed: closedAt !== null,
  closedAfterPageMs: closedAt !== null && pageClosedAt !== null ? closedAt - pageClosedAt : null,
  echoesDropped: echoes.count,
  wallSeconds: ((clock() - T0) / 1000).toFixed(1),
}
record('summary', summary)
const written = readFileSync(file, 'utf8')
say(JSON.stringify({ ...summary, keyInRecords: KEY !== '' && written.includes(KEY) }))
process.exit(0)

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { canvasProtocol } from '@omne-harness/canvas-protocol'
import { drbProtocol } from '@omne-harness/drb-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import { mediaProtocol } from '@omne-harness/media-protocol'
import { notificationProtocol } from '@omne-harness/notification-protocol'
import { createClient, type ClientOf } from '@omne-harness/sdk/core'
import { userMessageId } from '@omne-harness/session-protocol'
import { distributionPath } from '../../r9/support.ts'
import { until, type Placed } from '../../support/lab-placement.ts'
import { uploadAsset } from '../../support/plugin-packages.ts'
import {
  entriesOf,
  protocolTransport,
  readWholeHistory,
  savedCredentials,
  sessionRef,
  tenantOf,
} from '../../support/protocol-clients.ts'

export type MediaRef = Readonly<
  Record<'storage' | 'key' | 'mediaType' | 'bytes' | 'digest', string>
>

export type TranscribeGate = Readonly<{
  arrived(): number
  inFlight(): number
  peakInFlight(): number
  release(status?: number, text?: string): void
}>

export type TranscribeDouble = Readonly<{
  url: string
  hold(prefix: string): TranscribeGate
  fail(prefix: string): void
  calls(prefix: string): number
  close(): Promise<void>
}>

type Reply = Readonly<{ status: number; text: string }>

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => (text += chunk))
    req.on('end', () => resolve(text))
    req.on('error', reject)
  })
}

function tagOfAudio(rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as { input_audio?: { data?: string } }
    const data = parsed.input_audio?.data
    if (typeof data !== 'string') return ''
    const bytes = Buffer.from(data, 'base64')
    if (bytes.length <= 44) return ''
    return bytes.subarray(44).toString('utf8').replace(/\0+$/u, '')
  } catch {
    return ''
  }
}

function respond(res: ServerResponse, reply: Reply): void {
  const payload =
    reply.status >= 200 && reply.status < 300
      ? JSON.stringify({ text: reply.text })
      : JSON.stringify({ error: { message: reply.text } })
  res.writeHead(reply.status, { 'content-type': 'application/json' })
  res.end(payload)
}

export async function startTranscribeDouble(): Promise<TranscribeDouble> {
  const seen: string[] = []
  const failing = new Set<string>()
  const gates = new Map<
    string,
    {
      arrived: number
      inFlight: number
      peak: number
      released: Reply | null
      waiters: ((reply: Reply) => void)[]
    }
  >()

  const server = createServer((req, res) => {
    void (async () => {
      const tag = tagOfAudio(await readBody(req))
      seen.push(tag)
      for (const prefix of failing) {
        if (tag.startsWith(prefix)) {
          respond(res, { status: 500, text: 'upstream failure' })
          return
        }
      }
      for (const [prefix, state] of gates) {
        if (!tag.startsWith(prefix)) continue
        state.arrived += 1
        if (state.released !== null) {
          respond(res, state.released)
          return
        }
        state.inFlight += 1
        if (state.inFlight > state.peak) state.peak = state.inFlight
        const reply = await new Promise<Reply>(resolve => state.waiters.push(resolve))
        state.inFlight -= 1
        respond(res, reply)
        return
      }
      respond(res, { status: 200, text: `words:${tag}` })
    })()
  })

  const port = await new Promise<number>(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve(typeof address === 'object' && address !== null ? address.port : 0)
    })
  })

  return {
    url: `http://127.0.0.1:${String(port)}/audio/transcriptions`,
    hold(prefix) {
      const state = {
        arrived: 0,
        inFlight: 0,
        peak: 0,
        released: null as Reply | null,
        waiters: [] as ((reply: Reply) => void)[],
      }
      gates.set(prefix, state)
      return {
        arrived: () => state.arrived,
        inFlight: () => state.inFlight,
        peakInFlight: () => state.peak,
        release(status = 200, text = 'transcribed words') {
          const reply = { status, text }
          state.released = reply
          for (const waiter of state.waiters.splice(0)) waiter(reply)
        },
      }
    },
    fail(prefix) {
      failing.add(prefix)
    },
    calls: prefix => seen.filter(tag => tag.startsWith(prefix)).length,
    close: () =>
      new Promise<void>(resolve => {
        for (const state of gates.values()) {
          const reply = { status: 200, text: 'closing' }
          state.released = reply
          for (const waiter of state.waiters.splice(0)) waiter(reply)
        }
        server.close(() => resolve())
      }),
  }
}

export function labDistribution(transcribeUrl: string, drbRetryMs = 1000): Record<string, unknown> {
  const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as {
    rows: readonly Readonly<{ id: string; config?: Record<string, unknown> }>[]
  }
  const rows = bundled.rows.map(row => {
    if (row.id === 'media-engine-transcribe')
      return { ...row, config: { ...row.config, endpoint: transcribeUrl } }
    if (row.id === 'drb') return { ...row, config: { ...row.config, retryMs: drbRetryMs } }
    return row
  })
  return { rows }
}

export function wavWithTag(tag: string): Uint8Array {
  const payload = Buffer.alloc(64)
  payload.write(tag.slice(0, 64), 0, 'utf8')
  const bytes = new Uint8Array(44 + payload.byteLength)
  const view = new DataView(bytes.buffer)
  const put = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at)
  put(0, 'RIFF')
  view.setUint32(4, 36 + payload.byteLength, true)
  put(8, 'WAVE')
  put(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 8000, true)
  view.setUint32(28, 8000, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  put(36, 'data')
  view.setUint32(40, payload.byteLength, true)
  bytes.set(payload, 44)
  return bytes
}

export const digestOf = (bytes: Uint8Array): string =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

export function treeOf(value: unknown): JsonValue {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(treeOf) }
  const entries = Object.entries(value as object).map(([key, item]) => ({
    key,
    value: treeOf(item),
  }))
  return { kind: 'object', entries }
}

const transportOf = (world: Placed, slot?: number) =>
  protocolTransport(
    slot === undefined ? world.lab.origin : world.lab.at(slot),
    savedCredentials(world.cli),
  )

export const mediaOf = (world: Placed, slot?: number): ClientOf<typeof mediaProtocol> =>
  createClient(mediaProtocol, transportOf(world, slot))

export const drbsOf = (world: Placed, slot?: number): ClientOf<typeof drbProtocol> =>
  createClient(drbProtocol, transportOf(world, slot))

export const notificationsOf = (
  world: Placed,
  slot?: number,
): ClientOf<typeof notificationProtocol> =>
  createClient(notificationProtocol, transportOf(world, slot))

export const canvasOf = (world: Placed, slot?: number): ClientOf<typeof canvasProtocol> =>
  createClient(canvasProtocol, transportOf(world, slot))

export async function uploadWav(world: Placed, upload: string, tag: string): Promise<MediaRef> {
  const client = mediaOf(world)
  const tenant = tenantOf(world.tenant)
  const bytes = wavWithTag(tag)
  const begun = await client['begin-upload']({
    tenant,
    upload,
    mediaType: 'audio/wav',
    bytes: bytes.byteLength,
  })
  if (begun.outcome !== 'succeeded' || begun.body.status.kind !== 'uploading')
    throw new Error(`begin-upload failed: ${JSON.stringify(begun)}`)
  const { partBytes } = begun.body.status
  for (let sequence = 0; sequence * partBytes < bytes.byteLength; sequence += 1) {
    const part = bytes.subarray(sequence * partBytes, (sequence + 1) * partBytes)
    const appended = await client['append-upload-part']({ tenant, upload, sequence, part })
    if (appended.outcome !== 'succeeded')
      throw new Error(`append-upload-part failed: ${JSON.stringify(appended)}`)
  }
  const committed = await client['commit-upload']({ tenant, upload, digest: digestOf(bytes) })
  if (committed.outcome !== 'succeeded')
    throw new Error(`commit-upload failed: ${JSON.stringify(committed)}`)
  return committed.body.ref
}

export async function selectMediaLoop(
  world: Placed,
  session: string,
  name: string,
  refs: readonly MediaRef[],
): Promise<void> {
  const tenant = tenantOf(world.tenant)
  const nodes: Record<string, unknown> = {
    take: { kind: 'take', exits: { taken: { to: 'read0' } } },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
  }
  refs.forEach((ref, index) => {
    const next = index + 1 < refs.length ? `read${String(index + 1)}` : 'end'
    const go = (out: string) => ({ to: next, set: { out: `'${out}'` } })
    nodes[`read${String(index)}`] = {
      kind: 'media',
      ref: JSON.stringify(ref),
      as: 'text',
      exits: { result: go('result'), failed: go('failed'), blocked: go('blocked') },
    }
  })
  const created = await uploadAsset(world.clients().assets, tenant, 'LoopDefinition', name, {
    'LOOP.md': `---\nname: ${name}\nsummary: Reads media ${name}\n---\n`,
    'loop.json': JSON.stringify({ start: 'take', vars: { out: null }, nodes }),
  })
  if (created.outcome !== 'succeeded')
    throw new Error(`uploadAsset loop failed: ${JSON.stringify(created)}`)
  let seq = 0
  await until(async () => {
    seq += 1
    const picked = await world.clients().session['select-loop']({
      tenant,
      session: sessionRef(session),
      controlId: `pick-${name}-${String(seq)}`,
      loop: name,
    })
    return picked.outcome === 'succeeded' || picked.outcome === 'no-change'
  }, `loop ${name} selectable on ${session}`)
}

export async function sendVoiceInput(world: Placed, session: string, input: string, ref: MediaRef) {
  const visibility = { toHuman: true, toModel: true }
  const blocks = [
    { kind: 'text', id: 'blk_words', visibility, text: 'listen' },
    { kind: 'voice', id: 'blk_voice', visibility, ref, transcript: null },
  ]
  const message = treeOf({
    id: await userMessageId(input),
    role: 'user',
    blocks,
  }) as Extract<JsonValue, { kind: 'object' }>
  return world.clients().session['send-input']({
    tenant: tenantOf(world.tenant),
    session: sessionRef(session),
    acceptId: `accept-${input}`,
    inputId: input,
    message,
  })
}

export async function sendTextInput(world: Placed, session: string, input: string, text: string) {
  const visibility = { toHuman: true, toModel: true }
  const blocks = [{ kind: 'text', id: 'blk_words', visibility, text }]
  const message = treeOf({
    id: await userMessageId(input),
    role: 'user',
    blocks,
  }) as Extract<JsonValue, { kind: 'object' }>
  const sent = await world.clients().session['send-input']({
    tenant: tenantOf(world.tenant),
    session: sessionRef(session),
    acceptId: `accept-${input}`,
    inputId: input,
    message,
  })
  if (sent.outcome !== 'succeeded') throw new Error(`send-input ${input}: ${sent.outcome}`)
}

export async function fastRoundOf(
  world: Placed,
  session: string,
  input: string,
  text: string,
): Promise<void> {
  const clients = world.clients()
  const countTerminals = async () =>
    entriesOf(await readWholeHistory(clients, world.tenant, session)).filter(
      e => e.kind === 'run.terminal',
    ).length
  const before = await countTerminals()
  await sendTextInput(world, session, input, text)
  await until(async () => (await countTerminals()) > before, `fast round ${input} on ${session}`)
}

export async function tryUntil(
  holds: () => boolean | Promise<boolean>,
  ms: number,
): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await holds()) return true
    await new Promise(done => setTimeout(done, 60))
  }
  return Boolean(await holds())
}

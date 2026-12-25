import type { ContentReference } from '@omne-harness/content-block'
import type { GenerationModelRequest, Supplier } from '@omne-harness/model-contract'
// @module-tag slow — starts an openssl child process and a real local HTTPS server
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PiMediaReader, PiRouteUploads } from '../src/config.ts'
import { defineGenerationFamily, type GenerationRecord } from '../src/family-kit/index.ts'
import { composeFamilies, recordAdoption, recordProvider } from '../src/family-table.ts'
import { createPiTransport } from '../src/transport.ts'
import { network } from './support/exchange.ts'
import {
  createCertificate,
  startHttpsServer,
  type Certificate,
  type CapturedRequest,
  type RequestHandler,
} from './support/https-server.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'
import { collect, slotFree } from './support/transport.ts'

const OWNER = 'test-uploads'
const MODEL = 'sand-ai/magi-2/reference-to-video'
const RECORD: GenerationRecord = {
  name: MODEL,
  revision: '1',
  route: { provider: 'fal', model: MODEL },
  status: 'current',
  generation: {
    output: 'video',
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
      { name: 'x-subtitles', required: false, value: { kind: 'text', maxLength: '2000' } },
      {
        name: 'videos',
        required: false,
        value: {
          kind: 'media',
          modality: 'video',
          max: '1',
          maxBytes: '104857600',
          mediaTypes: ['video/mp4'],
        },
      },
      {
        name: 'audios',
        required: false,
        value: {
          kind: 'media',
          modality: 'voice',
          max: '2',
          maxBytes: '104857600',
          mediaTypes: ['audio/mpeg'],
        },
      },
    ],
    wire: {
      prompt: { field: 'prompt' },
      'x-subtitles': { field: 'subtitle_url', file: { mediaType: 'text/srt' } },
      videos: {
        field: 'video_url',
        media: { entry: 'address', single: true, delivery: 'upload' },
      },
      audios: {
        field: 'audio_urls',
        media: { entry: 'address', delivery: 'upload' },
      },
    },
  },
  profile: { evidence: 'a test record' },
}
const reference = (key: string, mediaType: string, bytes: number): ContentReference => ({
  storage: 'media',
  key,
  mediaType,
  bytes: String(bytes),
  digest: `sha256:${key.length.toString(16).padStart(64, '0')}`,
})
const CLIP = reference('objects/aa/clip.mp4', 'video/mp4', 4_000)
const SONG = reference('objects/bb/song.mp3', 'audio/mpeg', 3_000)
const bytesOf = (medium: ContentReference) =>
  Uint8Array.from({ length: Number(medium.bytes) }, (_, index) => (index * 7) % 251)
const MEDIA: PiMediaReader = async medium => ({
  ok: {
    mediaType: medium.mediaType,
    bytes: bytesOf(medium),
    measurement: medium.mediaType.startsWith('video/')
      ? { reference: medium, bytes: medium.bytes, mediaType: medium.mediaType, kind: 'file' }
      : {
          reference: medium,
          bytes: medium.bytes,
          mediaType: medium.mediaType,
          kind: 'voice',
          durationMs: '1000',
          sampleRate: '44100',
          channels: '2',
        },
  },
})
const PARAMETERS: GenerationModelRequest['parameters'] = [
  { name: 'prompt', value: 'dance to it' },
  { name: 'videos', value: [CLIP] },
  { name: 'audios', value: [SONG, SONG] },
]
const NOW = Date.parse('2026-12-16T10:00:00.000Z')
const DEADLINE_MS = '1800400'

let certificate: Certificate
beforeAll(() => {
  certificate = createCertificate()
})
afterAll(() => certificate.dispose())

type Store = Readonly<{
  handler: RequestHandler
  /** The addresses the store gave, so a test can look for them where they must not be. */
  given: string[]
}>

/** A fal-like store and queue on one server: initiate answers addresses on its own host unless told otherwise. */
function storeOf(
  options: Readonly<{
    initiate?: (res: Parameters<RequestHandler>[0], request: CapturedRequest) => boolean
    put?: (res: Parameters<RequestHandler>[0]) => boolean
    hostOf?: (own: string) => string
    /** The host of the address to put the bytes at, when it is not the one of the file's address. */
    putOn?: (own: string) => string
  }> = {},
): Store {
  const given: string[] = []
  let count = 0
  const handler: RequestHandler = (res, request) => {
    const own = `https://${request.headers.host}`
    if (request.path?.startsWith('/storage/upload/initiate') === true) {
      if (options.initiate?.(res, request) === true) return
      count += 1
      const host = options.hostOf?.(own) ?? own
      const file = `${host}/files/f${count}`
      given.push(file)
      res.writeHead(200, { 'content-type': 'application/json' })
      const target = options.putOn?.(own) ?? host
      res.end(JSON.stringify({ upload_url: `${target}/put/f${count}?signed=1`, file_url: file }))
      return
    }
    if (request.path?.startsWith('/put/') === true) {
      if (options.put?.(res) === true) return
      res.writeHead(200)
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        request_id: 'job-1',
        status_url: `${own}/jobs/job-1/status`,
        response_url: `${own}/jobs/job-1`,
        cancel_url: `${own}/jobs/job-1/cancel`,
      }),
    )
  }
  return { handler, given }
}

type RunOptions = Readonly<{
  parameters?: GenerationModelRequest['parameters']
  uploads?: Partial<PiRouteUploads> | null
  /** The host name the store is asked on, in place of the server's own address. */
  storeOn?: string
  /** The credential is there only while the send starts, as the layer chosen for it is. */
  credentialAtStart?: true
  deadlineMs?: string
  /** The clock of the transport; absent, it stays at the start. */
  now?: () => number
  /** Runs once the materialized send exists, with its stop, before its facts are read. */
  during?: (stop: AbortController, close: () => Promise<void>) => void
  /** How long a quiet connection is waited on: long, so that only a stop ends an upload the store does not answer. */
  quietMs?: number
  /** Starts the send once more after its facts are read, as a second start would. */
  restart?: true
}>

async function run(store: Store, options: RunOptions = {}) {
  let starting = false
  const server = await startHttpsServer(certificate, store.handler)
  const resources = network(server.ca)
  const families = composeFamilies([
    defineGenerationFamily({ owner: OWNER, endpoint: 'queue', records: [RECORD] }),
  ])
  const uploads: PiRouteUploads = {
    url: new URL('/storage/upload/initiate?storage_type=fal-cdn-v3', server.url).href.replace(
      '127.0.0.1',
      options.storeOn ?? '127.0.0.1',
    ),
    hosts: [],
    lifetime: { header: 'x-fal-object-lifecycle', field: 'expiration_duration_seconds' },
    ...options.uploads,
  }
  const built = createPiTransport({
    now: options.now ?? (() => NOW),
    network: resources.handle,
    families,
    routes: {
      fal: {
        endpoints: { queue: { url: new URL('/', server.url).href, endMarker: null } },
        accounting: { place: 'fal', costUnit: 'usd' },
        auth: { kind: 'key', item: 'apiKey' },
        productHosts: [],
        ...(options.uploads === null ? {} : { uploads }),
      },
    },
    credential: {
      read: () =>
        options.credentialAtStart !== true || starting
          ? new Map([['apiKey', 'test-secret']])
          : undefined,
    },
    limits: {
      ...LIMITS,
      maxProductBytes: 4_194_304,
      ...(options.quietMs === undefined ? {} : { connectTimeoutMs: options.quietMs }),
    },
    media: MEDIA,
  })
  const supplier: Supplier = {
    adoption: recordAdoption(OWNER, RECORD),
    provider: recordProvider(RECORD),
    model: RECORD.route.model,
    credential: { layer: 'official' },
  }
  const request: GenerationModelRequest = {
    kind: 'generation',
    profile: REQUEST.profile,
    suppliers: [supplier],
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    parameters: options.parameters ?? PARAMETERS,
    sendBy: '2026-12-16T10:15:00.000Z',
    deadlineMs: options.deadlineMs ?? DEADLINE_MS,
    source: REQUEST.source,
  }
  try {
    const prepared = await built.transport.prepare(request, supplier, { unaccepted: [] })
    if (!('ok' in prepared)) return { refused: prepared.failure, requests: server.requests }
    const materialized = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in materialized) || !('start' in materialized.ok))
      throw new Error(JSON.stringify(materialized))
    const handle = materialized.ok
    const stop = new AbortController()
    starting = true
    const started = handle.start(stop.signal)
    starting = false
    options.during?.(stop, () => handle.close())
    const facts = await collect(started)
    const again = options.restart === true ? await collect(handle.start(stop.signal)) : undefined
    await handle.close()
    return {
      again,
      facts,
      receipt: handle.receipt,
      requests: server.requests,
      free: await slotFree(resources),
    }
  } finally {
    await built.close()
    await resources.close()
    await server.close()
  }
}

const paths = (requests: readonly CapturedRequest[]) =>
  requests.map(request => `${request.method} ${request.path?.split('?')[0]}`)
const failedWith = (cause: string, diagnostic: string, upstreamStatus: string | null = null) => [
  {
    kind: 'ended',
    termination: {
      kind: 'failed',
      fault: { cause, diagnostic, upstreamStatus, unsent: true, medium: expect.anything() },
    },
  },
]
const SUBMISSION = 'POST /sand-ai/magi-2/reference-to-video'

describe('a generation whose record uploads its media first', () => {
  it('puts each medium in the store once, in order, then submits the addresses it gave', async () => {
    const store = storeOf()
    const { facts, requests, receipt } = await run(store)
    expect(paths(requests)).toEqual([
      'POST /storage/upload/initiate',
      'PUT /put/f1',
      'POST /storage/upload/initiate',
      'PUT /put/f2',
      SUBMISSION,
    ])
    const [askClip, putClip, askSong, putSong, submission] = requests
    // Thirty minutes and the started second left, and ten minutes beside them.
    for (const ask of [askClip, askSong]) {
      expect(ask?.headers.authorization).toBe('Key test-secret')
      expect(ask?.headers['x-fal-object-lifecycle']).toBe('{"expiration_duration_seconds":2401}')
    }
    expect(JSON.parse(Buffer.from(askClip?.body ?? []).toString())).toEqual({
      content_type: 'video/mp4',
      file_name: 'input.mp4',
    })
    expect(JSON.parse(Buffer.from(askSong?.body ?? []).toString())).toEqual({
      content_type: 'audio/mpeg',
      file_name: 'input.mpeg',
    })
    expect(putClip?.headers.authorization).toBeUndefined()
    expect(putClip?.headers['content-type']).toBe('video/mp4')
    expect(Buffer.from(putClip?.body ?? [])).toEqual(Buffer.from(bytesOf(CLIP)))
    expect(Buffer.from(putSong?.body ?? [])).toEqual(Buffer.from(bytesOf(SONG)))
    expect(JSON.parse(Buffer.from(submission?.body ?? []).toString())).toEqual({
      prompt: 'dance to it',
      video_url: store.given[0],
      // The recording given twice is put once, and its address stands in both places.
      audio_urls: [store.given[1], store.given[1]],
    })
    expect(facts?.map(fact => fact.kind)).toEqual(['response', 'submitted'])
    // The addresses live in this send alone: the receipt names the media by their references.
    const written = JSON.stringify(receipt)
    for (const address of store.given) expect(written).not.toContain(address)
    expect(written).not.toContain('omne-upload')
    expect(receipt?.media).toEqual([
      { reference: CLIP, mediaType: 'video/mp4', bytes: '4000' },
      { reference: SONG, mediaType: 'audio/mpeg', bytes: '3000' },
    ])
  })

  it('takes the credential of the layer chosen as the send starts, for the store and the submission both', async () => {
    const { facts, requests } = await run(storeOf(), { credentialAtStart: true })
    expect(facts?.map(fact => fact.kind)).toEqual(['response', 'submitted'])
    expect(requests.map(request => request.headers.authorization)).toEqual([
      'Key test-secret',
      undefined,
      'Key test-secret',
      undefined,
      'Key test-secret',
    ])
  })

  it('puts a text the upstream takes as a file in the store, with no medium beside it', async () => {
    const store = storeOf()
    const srt = '1\n00:00:00,000 --> 00:00:01,000\n你好\n'
    const { facts, requests, receipt } = await run(store, {
      parameters: [
        { name: 'prompt', value: 'dance' },
        { name: 'x-subtitles', value: srt },
      ],
    })
    expect(paths(requests)).toEqual(['POST /storage/upload/initiate', 'PUT /put/f1', SUBMISSION])
    const [ask, put, submission] = requests
    expect(JSON.parse(Buffer.from(ask?.body ?? []).toString())).toEqual({
      content_type: 'text/srt',
      file_name: 'input.srt',
    })
    expect(Buffer.from(put?.body ?? []).toString()).toBe(srt)
    expect(JSON.parse(Buffer.from(submission?.body ?? []).toString())).toEqual({
      prompt: 'dance',
      subtitle_url: store.given[0],
    })
    expect(facts?.map(fact => fact.kind)).toEqual(['response', 'submitted'])
    expect(receipt?.media ?? []).toEqual([])
  })

  it('submits without the store when the call gives no medium to upload', async () => {
    const { facts, requests } = await run(storeOf(), {
      parameters: [{ name: 'prompt', value: 'dance' }],
    })
    expect(paths(requests)).toEqual([SUBMISSION])
    expect(facts?.map(fact => fact.kind)).toEqual(['response', 'submitted'])
  })

  it('refuses to prepare when the record uploads and the provider names no store', async () => {
    const prompted: GenerationModelRequest['parameters'] = [{ name: 'prompt', value: 'dance' }]
    for (const parameters of [PARAMETERS, prompted]) {
      const { refused, requests } = await run(storeOf(), { uploads: null, parameters })
      expect(refused).toEqual({
        kind: 'unsupported',
        field: 'route.uploads',
        adapter: recordAdoption(OWNER, RECORD),
      })
      expect(requests).toEqual([])
    }
  })

  it('ends upstream-protocol, sending no bytes, when the store answers an address off its list', async () => {
    const elsewhere = () => 'https://elsewhere.test'
    const plain = (own: string) => own.replace('https', 'http')
    for (const store of [
      storeOf({ hostOf: elsewhere }),
      storeOf({ hostOf: plain }),
      storeOf({ hostOf: elsewhere, putOn: own => own }),
      storeOf({ putOn: elsewhere }),
    ]) {
      const { facts, requests, free } = await run(store)
      expect(paths(requests)).toEqual(['POST /storage/upload/initiate'])
      expect(facts).toEqual(failedWith('upstream-protocol', 'upload-host'))
      expect(free).toBe(true)
    }
  })

  it('takes an address off the own host of the store only when the provider lists that host or a suffix of it', async () => {
    // The store is asked on localhost and answers on 127.0.0.1: a host of its own list, not its own.
    const listed = await run(storeOf({ hostOf: own => own.replace('localhost', '127.0.0.1') }), {
      storeOn: 'localhost',
      uploads: { hosts: ['0.0.1'] },
    })
    expect(listed.facts?.map(fact => fact.kind)).toEqual(['response', 'submitted'])
    const unlisted = await run(storeOf({ hostOf: own => own.replace('localhost', '127.0.0.1') }), {
      storeOn: 'localhost',
      uploads: { hosts: ['1.0.0.1'] },
    })
    expect(unlisted.facts).toEqual(failedWith('upstream-protocol', 'upload-host'))
  })

  it('ends input-rejected when the store refuses the medium, and upstream-unavailable when it cannot take it', async () => {
    const refusing = storeOf({
      initiate: res => {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end('{"detail":"bad content type"}')
        return true
      },
    })
    const refused = await run(refusing)
    expect(paths(refused.requests)).toEqual(['POST /storage/upload/initiate'])
    expect(refused.facts).toEqual(
      failedWith('input-rejected', 'upload-address-400: bad content type', '400'),
    )

    const busy = storeOf({
      put: res => {
        res.writeHead(503)
        res.end()
        return true
      },
    })
    const lost = await run(busy)
    expect(paths(lost.requests)).toEqual(['POST /storage/upload/initiate', 'PUT /put/f1'])
    expect(lost.facts).toEqual(failedWith('upstream-unavailable', 'upload-bytes-503', '503'))
    expect(lost.free).toBe(true)
  })

  it('ends upstream-unavailable with upload-deadline, submitting nothing, when the deadline from the send passes between two uploads', async () => {
    let at = NOW
    const { facts, requests } = await run(storeOf(), {
      deadlineMs: '1000',
      now: () => at,
      during: () => {
        at = NOW + 1001
      },
    })
    expect(paths(requests)).toEqual(['POST /storage/upload/initiate', 'PUT /put/f1'])
    const fault = { cause: 'upstream-unavailable', diagnostic: 'upload-deadline', unsent: true }
    expect(facts).toMatchObject([{ kind: 'ended', termination: { kind: 'failed', fault } }])
  })

  it('uploads no more once the call is stopped between two media, and ends interrupted', async () => {
    let stopNow = () => {}
    const store = storeOf({
      put: () => {
        stopNow()
        return false
      },
    })
    const { facts, requests, free } = await run(store, {
      during: stop => {
        stopNow = () => stop.abort()
      },
    })
    expect(paths(requests)).toEqual(['POST /storage/upload/initiate', 'PUT /put/f1'])
    expect(facts).toEqual([
      { kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } },
    ])
    expect(free).toBe(true)
  })

  it('stops an upload in flight when closed, frees the connection and submits nothing', async () => {
    let closeNow = () => Promise.resolve()
    const closed: Promise<void>[] = []
    const store = storeOf({
      initiate: () => {
        closed.push(closeNow())
        return true
      },
    })
    // The store never answers and a quiet connection is waited on for a minute: only the close ends it.
    const began = performance.now()
    const { facts, again, requests, free } = await run(store, {
      during: (_stop, close) => {
        closeNow = close
      },
      quietMs: 60_000,
      restart: true,
    })
    await Promise.all(closed)
    expect(performance.now() - began).toBeLessThan(10_000)
    expect(paths(requests)).toEqual(['POST /storage/upload/initiate'])
    const stopped = { kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } }
    expect(facts).toEqual([stopped])
    // Closed is where the send stays: a later start finds it closed, not started.
    expect(again).toEqual([stopped])
    expect(free).toBe(true)
  })
})

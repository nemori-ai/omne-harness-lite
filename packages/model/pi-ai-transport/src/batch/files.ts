// A provider that takes a batch as a file: the one request is put there first, and what comes back is a file too. A file
// is no submission: it is charged for nothing, may be put again, and expires by itself when no one is left to remove it.
import type { JsonValue } from '@omne-harness/json-text'
import type { Outcome } from '@omne-harness/operation-result'
import type { ExchangeResources } from '../http.ts'
import { fetchBytes } from '../job-follow.ts'
import { statusFault, type SendEnd } from '../termination.ts'
import { withWords, wordsOfBody } from '../upstream-words.ts'
import { textOf } from './reply.ts'

const ANSWER_BYTES = 65_536
/** Longer than the day a batch may take, so its request is there for as long as it runs. */
const REQUEST_KEPT_SECONDS = 172_800
/** The shortest the provider takes: the result is read within one look of its end. */
const RESULT_KEPT_SECONDS = 3_600

export type BatchFileAsk = Readonly<{
  files: URL
  /** The path that names the interface of the request. */
  endpoint: string
  header: string | null
  line: Uint8Array
  timeoutMs: number
}>

const notPut = (fault: Extract<SendEnd, { kind: 'upload-failed' }>['fault']) => ({
  failure: { kind: 'upload-failed' as const, fault },
})

/** Puts the request of a batch in the files of the provider; gives the submission that names it. */
export async function putBatchFile(
  resources: ExchangeResources,
  ask: BatchFileAsk,
  signal: AbortSignal,
): Promise<Outcome<Uint8Array, SendEnd>> {
  const form = new FormData()
  form.set('purpose', 'batch')
  form.set('expires_after[anchor]', 'created_at')
  form.set('expires_after[seconds]', String(REQUEST_KEPT_SECONDS))
  form.set(
    'file',
    new Blob([Buffer.from(ask.line)], { type: 'application/jsonl' }),
    'request.jsonl',
  )
  const written = new Response(form)
  const put = await fetchBytes(
    resources,
    {
      method: 'POST',
      url: ask.files,
      headers: {
        ...(ask.header === null ? {} : { authorization: ask.header }),
        'content-type': written.headers.get('content-type') ?? 'multipart/form-data',
        accept: 'application/json',
      },
      body: new Uint8Array(await written.arrayBuffer()),
      timeoutMs: ask.timeoutMs,
      maxBytes: ANSWER_BYTES,
    },
    signal,
  )
  if (put.kind === 'failed')
    return put.diagnostic === 'stopped'
      ? { failure: { kind: 'stopped' } }
      : notPut({
          cause: 'upstream-unavailable',
          diagnostic: `batch-file-${put.diagnostic}`,
          upstreamStatus: null,
        })
  const text = put.bytes.toString('utf8')
  if (put.status < 200 || put.status >= 300)
    return notPut(statusFault(put.status, withWords('batch-file', wordsOfBody(text))))
  const id = idIn(text)
  if (id === null)
    return notPut({
      cause: 'upstream-protocol',
      diagnostic: 'batch-file-without-id',
      upstreamStatus: null,
    })
  const submission = {
    input_file_id: id,
    endpoint: ask.endpoint,
    completion_window: '24h',
    output_expires_after: { anchor: 'created_at', seconds: RESULT_KEPT_SECONDS },
  }
  return { ok: new TextEncoder().encode(JSON.stringify(submission)) }
}

function idIn(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text)
    const id = typeof value === 'object' && value !== null ? Reflect.get(value, 'id') : null
    return typeof id === 'string' && id !== '' ? id : null
  } catch {
    return null
  }
}

/** The files a batch names: its request, its result and its errors. */
export function filesOf(batch: Readonly<Record<string, JsonValue | undefined>>): readonly string[] {
  return ['input_file_id', 'output_file_id', 'error_file_id'].flatMap(
    name => textOf(batch[name]) ?? [],
  )
}

export const fileUrl = (files: URL, id: string, part = ''): URL =>
  new URL(`${files.href}/${encodeURIComponent(id)}${part}`)

/** The file its result is in: the answers when there are any, else what went wrong. */
export function resultFile(batch: Readonly<Record<string, JsonValue | undefined>>): string | null {
  return textOf(batch['output_file_id']) ?? textOf(batch['error_file_id'])
}

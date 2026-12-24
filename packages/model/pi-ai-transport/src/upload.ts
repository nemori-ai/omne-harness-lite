import type { ContentReference } from '@omne-harness/content-block'
import type { ModelFault } from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type { CheckedUploads } from './config.ts'
import type { PiMaterializedMedia } from './family.ts'
import type { ExchangeResources } from './http.ts'
import { uploadToken } from './images/binding.ts'
import { fetchBytes, hostAllowed, type Fetched } from './job-follow.ts'
import { referenceKey } from './media-fit.ts'
import type { PiMadeFile, PiUploads } from './send.ts'
import { causeOfStatus, said, type SendEnd, type StatusCause } from './termination.ts'
import { wordsOfBody } from './upstream-words.ts'

export type UploadAsk = Readonly<{
  uploads: CheckedUploads
  /** The header the credential makes, for the request that asks for an address only; null when the route takes none. */
  authorization: string | null
  medium: PiMadeFile
  lifetimeSeconds: number
  timeoutMs: number
}>
/** The address the store gives the medium, a fault that ends the call unsubmitted, or a stop. */
export type Uploaded = Outcome<string, ModelFault | 'stopped'>

const ANSWER_BYTES = 65_536
const fault = (cause: StatusCause, diagnostic: string, status: number | null): ModelFault => ({
  cause,
  diagnostic,
  upstreamStatus: status === null ? null : String(status),
})

function refusal(step: string, fetched: Fetched): ModelFault | 'stopped' | null {
  if (fetched.kind === 'failed')
    return fetched.diagnostic === 'stopped'
      ? 'stopped'
      : fault('upstream-unavailable', `upload-${step}-${fetched.diagnostic}`, null)
  const { status } = fetched
  if (status >= 200 && status < 300) return null
  const passes = status < 400 || status >= 500 || status === 408
  const cause = passes ? 'upstream-unavailable' : causeOfStatus(status)
  const words = wordsOfBody(fetched.bytes.toString('utf8'))
  return said(fault(cause, `upload-${step}-${status}`, status), words)
}

function addressOf(text: unknown, uploads: CheckedUploads): URL | null {
  if (typeof text !== 'string' || !URL.canParse(text)) return null
  const url = new URL(text)
  return hostAllowed(url, uploads.hosts, uploads.url.host) ? url : null
}

/** Puts one medium in the provider's store: asks for an upload address with the credential, then sends the bytes without it. */
export async function uploadMedium(
  resources: ExchangeResources,
  ask: UploadAsk,
  signal: AbortSignal,
): Promise<Uploaded> {
  const { uploads, medium } = ask
  const lifetime = JSON.stringify({ [uploads.lifetime.field]: ask.lifetimeSeconds })
  const extension = medium.mime.split('/')[1]?.split(/[;+]/u)[0] ?? 'bin'
  const asked = await fetchBytes(
    resources,
    {
      method: 'POST',
      url: uploads.url,
      headers: {
        ...(ask.authorization === null ? {} : { authorization: ask.authorization }),
        'content-type': 'application/json',
        [uploads.lifetime.header]: lifetime,
      },
      body: new TextEncoder().encode(
        JSON.stringify({ content_type: medium.mime, file_name: `input.${extension}` }),
      ),
      timeoutMs: ask.timeoutMs,
      maxBytes: ANSWER_BYTES,
    },
    signal,
  )
  const refused = refusal('address', asked)
  if (refused !== null) return { failure: refused }
  if (asked.kind !== 'done') return { failure: fault('upstream-protocol', 'upload-address', null) }
  let answer: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(asked.bytes.toString('utf8'))
    if (typeof parsed === 'object' && parsed !== null) answer = parsed as Record<string, unknown>
  } catch {}
  const target = addressOf(answer['upload_url'], uploads)
  const address = addressOf(answer['file_url'], uploads)
  if (target === null || address === null)
    return { failure: fault('upstream-protocol', 'upload-host', null) }
  const put = await fetchBytes(
    resources,
    {
      method: 'PUT',
      url: target,
      headers: { 'content-type': medium.mime },
      body: medium.bytes,
      timeoutMs: ask.timeoutMs,
      maxBytes: ANSWER_BYTES,
    },
    signal,
  )
  const refusedPut = refusal('bytes', put)
  return refusedPut === null ? { ok: address.href } : { failure: refusedPut }
}

const GRACE_SECONDS = 600
const TIMEOUT_MS = 30_000
const DEADLINE_PASSED: SendEnd = {
  kind: 'upload-failed',
  fault: { cause: 'upstream-unavailable', diagnostic: 'upload-deadline', upstreamStatus: null },
}

/** A fault that names the medium it is about, when a caller gave that medium. */
const named = (
  failure: ModelFault,
  reference: ContentReference,
  given: readonly ContentReference[],
): ModelFault => (given.includes(reference) ? { ...failure, medium: reference } : failure)

export type UploadAllAsk = Readonly<{
  store: CheckedUploads
  header: string | null
  uploads: PiUploads
  media: readonly PiMaterializedMedia[]
  body: Uint8Array
  now: () => number
  timeoutMs: number | null | undefined
}>

/** Puts each medium in the store in turn, then writes the addresses it gave where the body holds their places. */
export async function uploadAll(
  resources: ExchangeResources,
  ask: UploadAllAsk,
  signal: AbortSignal,
): Promise<Outcome<Uint8Array, SendEnd>> {
  // The uploads begin at the send: the deadline of the upstream runs from here.
  const due = ask.now() + ask.uploads.deadlineMs
  let text = new TextDecoder().decode(ask.body)
  const { media, made } = ask.uploads
  const files: readonly PiMadeFile[] = [...ask.media, ...made]
  for (const reference of [...media, ...made.map(each => each.reference)]) {
    const left = due - ask.now()
    if (!(left > 0)) return { failure: DEADLINE_PASSED }
    const key = referenceKey(reference)
    const medium = files.find(read => referenceKey(read.reference) === key)
    if (medium === undefined) throw new Error('a medium to upload was not read')
    const put = await uploadMedium(
      resources,
      {
        uploads: ask.store,
        authorization: ask.header,
        medium,
        lifetimeSeconds: Math.ceil(left / 1000) + GRACE_SECONDS,
        timeoutMs: ask.timeoutMs ?? TIMEOUT_MS,
      },
      signal,
    )
    if (!('ok' in put))
      return {
        failure:
          put.failure === 'stopped'
            ? { kind: 'stopped' }
            : { kind: 'upload-failed', fault: named(put.failure, reference, media) },
      }
    text = text.replaceAll(JSON.stringify(uploadToken(reference)), JSON.stringify(put.ok))
  }
  return { ok: new TextEncoder().encode(text) }
}

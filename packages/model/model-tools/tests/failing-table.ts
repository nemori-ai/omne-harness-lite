import type { DispatchRecord, ModelFault, ModelFaultCause } from '@omne-harness/model-contract'

/** How far the request of a call got when it failed: what it cost, and whether it may be sent again, turn on it. */
export type Reach = 'unsent' | 'refused at once' | 'ran' | 'made'
type Marks = Partial<Omit<ModelFault, 'cause' | 'diagnostic'>> &
  Readonly<{ reported?: Readonly<Record<string, string | null>> }>
export type Cell = Readonly<{
  diagnostic: string
  marks?: Marks
  command?: 'chat' | 'decide' | 'generate'
  /** The other dispatches of the call, before the one that failed. */
  earlier?: readonly Partial<DispatchRecord>[]
  record?: Partial<DispatchRecord>
  kind: string
  told: string
}>

export const REF = {
  storage: 'local',
  key: 'k1',
  mediaType: 'image/png',
  bytes: '2048',
  digest: 'sha256:ab',
}
const SONG = { ...REF, mediaType: 'audio/flac' }
const JOB = { job: { id: 'j', poll: 'https://p/j', result: null, cancel: null } }
const COST = {
  account: { usage: [], cost: [{ state: 'known', lexeme: '0.04', unit: 'usd', source: 'b' }] },
} as unknown as Partial<DispatchRecord>
const LOST = {
  terminal: {
    kind: 'failed',
    fault: { cause: 'stream-lost', diagnostic: 'response-body-lost', upstreamStatus: null },
  },
} as const
const unsent = { unsent: true } as const
const made = { made: true } as const
const status = (upstreamStatus: string) => ({ upstreamStatus })
const limit = (most: string | null, actual: string | null = null) => ({
  reported: { metric: null, limit: most, actual },
})
const BEFORE = 'it is judged before the request leaves'
const NOTHING_MADE = 'what was made is lost only as output-unavailable'
const NOT_ASKED = 'it speaks of an answer, so the request had left'

/** Every cause a call may fail with, by how far its request got: cells of its own, or why there is none. */
export const TABLE: Readonly<
  Record<ModelFaultCause, Readonly<Record<Reach, readonly Cell[] | string>>>
> = {
  'profile-withdrawn': {
    unsent: [
      {
        diagnostic: 'the record of this model was replaced: make the call again',
        marks: unsent,
        kind: 'busy',
        told: 'Models chat did not run: the record of a/model was replaced, most often by an upgrade, before the request left; nothing was sent and nothing is charged. Nothing was done; send the same call again.',
      },
    ],
    'refused at once': BEFORE,
    ran: BEFORE,
    made: BEFORE,
  },
  excluded: {
    unsent: [
      {
        diagnostic: 'transport-denied: action=disclose',
        marks: unsent,
        kind: 'denied',
        told: 'Models chat did not run: a rule of this tenant keeps what this call carries from a/model; nothing was sent and nothing is charged. Nothing in this call changes that: take another way, or tell the person.',
      },
    ],
    'refused at once': BEFORE,
    ran: BEFORE,
    made: BEFORE,
  },
  modality: {
    unsent: [
      {
        diagnostic: 'media-not-taken',
        marks: { ...unsent, medium: REF },
        kind: 'closed',
        told: 'Models chat did not run: a/model takes no medium like {"storage":"local","key":"k1","mediaType":"image/png","bytes":"2048","digest":"sha256:ab"}; nothing was sent and nothing is charged. Sending it again will not help. Instead: Models search with input ["image"] lists the models that take one.',
      },
      {
        diagnostic: 'media-not-taken',
        marks: { ...unsent, medium: { ...REF, mediaType: 'application/pdf' } },
        kind: 'closed',
        told: 'Models chat did not run: a/model takes no medium like {"storage":"local","key":"k1","mediaType":"application/pdf","bytes":"2048","digest":"sha256:ab"}; nothing was sent and nothing is charged. Sending it again will not help. Instead: Models inspect gives in files what a model takes.',
      },
      {
        diagnostic: 'transport-unsupported: field=request.kind',
        marks: unsent,
        kind: 'closed',
        told: 'Models chat did not run: a/model takes no request of this form; nothing was sent and nothing is charged. Sending it again will not help. Instead: Models search lists other models.',
      },
    ],
    'refused at once': BEFORE,
    ran: BEFORE,
    made: BEFORE,
  },
  credential: {
    unsent: [
      {
        diagnostic: 'credential-missing',
        marks: unsent,
        kind: 'denied',
        told: 'Models chat did not run: a/model cannot be asked: no usable key is set for its provider; nothing was sent and nothing is charged. Only a person can set that key, in the model settings: tell them, or use a model that Models search shows with key available.',
      },
      {
        diagnostic: 'credential-unreadable',
        marks: unsent,
        kind: 'denied',
        told: 'Models chat did not run: a/model cannot be asked: the key of its provider cannot be read; nothing was sent and nothing is charged. Only a person can set that key, in the model settings: tell them, or use a model that Models search shows with key available.',
      },
      {
        diagnostic: 'credential-not-a-header-value',
        marks: unsent,
        kind: 'denied',
        told: 'Models chat did not run: a/model cannot be asked: the key of its provider has characters no key has; nothing was sent and nothing is charged. Only a person can set that key, in the model settings: tell them, or use a model that Models search shows with key available.',
      },
      {
        diagnostic: 'upload-address-401: bad key',
        marks: { ...unsent, ...status('401') },
        command: 'generate',
        kind: 'refused',
        told: 'Models generate: the provider refused it. Its words: bad key. It does not take the key of this tenant, or does not open a/model to it: sending this again will not help. Tell the person, or use another model. Nothing is charged for it.',
      },
    ],
    'refused at once': [
      {
        diagnostic: 'http-401: No auth credentials found',
        marks: status('401'),
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: No auth credentials found. It does not take the key of this tenant, or does not open a/model to it: sending this again will not help. Tell the person, or use another model. Nothing is charged for it.',
      },
      {
        diagnostic: 'http-403: User is locked. Reason: Exhausted balance.',
        marks: { ...status('403'), exhausted: true },
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: User is locked. Reason: Exhausted balance. Its account of this tenant has nothing left to spend: sending this again will not help. Tell the person, or use a model of another provider. Nothing is charged for it.',
      },
    ],
    ran: [
      {
        diagnostic: 'http-403',
        marks: status('403'),
        record: JOB,
        command: 'generate',
        kind: 'refused',
        told: 'Models generate: the provider refused it. Its words: none, only http-403. It does not take the key of this tenant, or does not open a/model to it: sending this again will not help. Tell the person, or use another model. It may be charged; its cost is not known yet.',
      },
    ],
    made: NOTHING_MADE,
  },
  'input-rejected': {
    unsent: [
      {
        diagnostic: 'material-unavailable',
        marks: { ...unsent, medium: REF },
        kind: 'invalid',
        told: 'Models chat did not run: one thing to correct. the image/png medium: nothing is kept under this reference: a field is not as it was given to you, or the medium is gone. Copy it whole from the receipt that made it, or, with Files among your tools, open the file again (nothing was sent and nothing is charged); you gave {"storage":"local","key":"k1","mediaType":"image/png","bytes":"2048","digest":"sha256:ab"}.',
      },
      {
        diagnostic: 'upload-bytes-415: unsupported media',
        marks: { ...unsent, ...status('415'), medium: SONG },
        command: 'generate',
        kind: 'refused',
        told: 'Models generate: the provider refused it. Its words: unsupported media. The medium {"storage":"local","key":"k1","mediaType":"audio/flac","bytes":"2048","digest":"sha256:ab"} was not taken into its file store, so the job was not submitted. Send that medium in another format or size. Nothing is charged for it.',
      },
      {
        diagnostic: 'transport-invalid: field=request/body reason=read-back',
        marks: unsent,
        kind: 'fault',
        told: 'Models chat broke inside: omne wrote a request that cannot be sent to a/model (transport-invalid); nothing was sent and nothing is charged. This is a fault of the tool, not of your call. Nothing was done.',
      },
    ],
    'refused at once': [
      {
        diagnostic: 'http-400: messages is too long',
        marks: status('400'),
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: messages is too long. It will refuse the same again: change what its words name. Nothing is charged for it.',
      },
      {
        diagnostic: 'http-422',
        marks: status('422'),
        command: 'generate',
        kind: 'refused',
        told: 'Models generate: the provider refused it. Its words: none, only http-422. It will refuse the same again: change what its words name. Nothing is charged for it.',
      },
      {
        diagnostic: 'http-402: Insufficient credits',
        marks: { ...status('402'), exhausted: true },
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: Insufficient credits. Its account of this tenant has nothing left to spend: sending this again will not help. Tell the person, or use a model of another provider. Nothing is charged for it.',
      },
    ],
    ran: [
      {
        diagnostic: 'job-input-rejected: body.image_url: Image too small',
        marks: status('422'),
        record: JOB,
        command: 'generate',
        kind: 'refused',
        told: 'Models generate: the provider refused it. Its words: body.image_url: Image too small. It will refuse the same again: change what its words name. It may be charged; its cost is not known yet.',
      },
      {
        diagnostic: 'in-band-error: blocked by policy',
        marks: status('400'),
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: blocked by policy. It will refuse the same again: change what its words name. It may be charged; its cost is not known yet.',
      },
      {
        diagnostic: 'finish-reason-content_filter',
        record: COST,
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: stopped with content_filter. It stopped partway by its own rules, and what it had written is not kept. Word it otherwise, or ask another model. It cost 0.04 usd.',
      },
      {
        diagnostic: 'generation-error moderation_blocked: the prompt was refused',
        command: 'generate',
        kind: 'refused',
        told: 'Models generate: the provider refused it. Its words: the prompt was refused. It will refuse the same again: change what its words name. It may be charged; its cost is not known yet.',
      },
    ],
    made: NOTHING_MADE,
  },
  'input-over-limit': {
    unsent: [
      {
        diagnostic: 'media-over-limit',
        marks: { ...unsent, ...limit('1024'), medium: SONG },
        kind: 'invalid',
        told: 'Models chat did not run: one thing to correct. the audio/flac medium: it takes at most 1024 bytes, each medium by itself, so sending fewer does not help (nothing was sent and nothing is charged); you gave {"storage":"local","key":"k1","mediaType":"audio/flac","bytes":"2048","digest":"sha256:ab"}.',
      },
      {
        diagnostic: 'media-type-not-taken',
        marks: { ...unsent, ...limit('1024'), medium: SONG },
        kind: 'invalid',
        told: 'Models chat did not run: one thing to correct. the audio/flac medium: a/model does not take its type; Models inspect a/model gives the types it takes (nothing was sent and nothing is charged); you gave {"storage":"local","key":"k1","mediaType":"audio/flac","bytes":"2048","digest":"sha256:ab"}.',
      },
      {
        diagnostic: 'media-unfit',
        marks: { ...unsent, ...limit('1024'), medium: REF },
        kind: 'invalid',
        told: 'Models chat did not run: one thing to correct. the image/png medium: it cannot be read as a picture, or cannot be made small enough: make it anew or send another (nothing was sent and nothing is charged); you gave {"storage":"local","key":"k1","mediaType":"image/png","bytes":"2048","digest":"sha256:ab"}.',
      },
      {
        diagnostic: 'request-over-limit',
        marks: { ...unsent, ...limit('1000', '1500') },
        kind: 'invalid',
        told: 'Models chat did not run: one thing to correct. the whole request: a/model takes at most 1000 bytes in one request: send fewer media or a shorter text (nothing was sent and nothing is charged); you gave 1500 bytes.',
      },
    ],
    'refused at once': [
      {
        diagnostic: 'http-400: prompt is too long',
        marks: { ...status('400'), ...limit(null) },
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: prompt is too long. This is more than it takes in one request: send less. Nothing is charged for it.',
      },
    ],
    ran: 'a request is measured before it runs',
    made: NOTHING_MADE,
  },
  'replay-rejected': {
    unsent: NOT_ASKED,
    'refused at once': [
      {
        diagnostic: 'replay-signature: Invalid signature in thinking block',
        marks: status('400'),
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: Invalid signature in thinking block. It will refuse the same again: ask in a new call without what its words name. Nothing is charged for it.',
      },
    ],
    ran: 'reasoning is judged before the request runs',
    made: NOTHING_MADE,
  },
  'upstream-unavailable': {
    unsent: [
      {
        diagnostic: 'connect-failed',
        marks: unsent,
        kind: 'busy',
        told: 'Models chat did not run: the provider of a/model could not be reached; nothing was sent and nothing is charged. Nothing was done; send the same call again in a minute.',
      },
      {
        diagnostic: 'connect-failed',
        marks: unsent,
        earlier: [LOST],
        kind: 'unknown',
        told: 'Models chat: whether an earlier try of this call was finished and charged (this time the provider of a/model could not be reached) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
      {
        diagnostic: 'send-deadline',
        marks: unsent,
        command: 'generate',
        kind: 'busy',
        told: 'Models generate did not run: omne could not send it in time: one of its media, the key or a free connection was not to be had; nothing was sent and nothing is charged. Nothing was done; send the same call again in a minute.',
      },
      {
        diagnostic: 'upload-deadline',
        marks: unsent,
        command: 'generate',
        kind: 'busy',
        told: 'Models generate did not run: its media did not reach the provider in time, so the job was not submitted; smaller media go faster; nothing was sent and nothing is charged. Nothing was done; send the same call again in a minute.',
      },
      {
        diagnostic: 'upload-bytes-503',
        marks: { ...unsent, ...status('503') },
        command: 'generate',
        kind: 'busy',
        told: 'Models generate did not run: the file store of its provider answered 503, so the job was not submitted; nothing was sent and nothing is charged. Nothing was done; send the same call again in a minute.',
      },
    ],
    'refused at once': [
      {
        diagnostic: 'http-429: slow down',
        marks: { ...status('429'), throttled: true },
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: slow down. It asks for fewer calls: wait a minute before you send this again. Nothing is charged for it.',
      },
      {
        diagnostic: 'http-429: You exceeded your current quota',
        marks: { ...status('429'), throttled: true, exhausted: true },
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: You exceeded your current quota. Its account of this tenant has nothing left to spend: sending this again will not help. Tell the person, or use a model of another provider. Nothing is charged for it.',
      },
    ],
    ran: [
      {
        diagnostic: 'http-503',
        marks: status('503'),
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: none, only http-503. The fault is on its side, not in your request. Sending it again is a new call: wait a minute first, or use another model. It may be charged; its cost is not known yet.',
      },
      {
        diagnostic: 'in-band-error: Overloaded',
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: Overloaded. The fault is on its side, not in your request. Sending it again is a new call: wait a minute first, or use another model. It may be charged; its cost is not known yet.',
      },
      {
        diagnostic: 'job-deadline',
        record: JOB,
        command: 'generate',
        kind: 'reported',
        told: 'Models generate has no result yet: the provider has not finished the job in the time a generation may take, and may still do so. Anything it gives comes into this session by itself as a reminder: wait for that. Sending the same again is a second call, charged separately.',
      },
      {
        diagnostic: 'job-deadline',
        command: 'generate',
        kind: 'unknown',
        told: 'Models generate: whether the provider finished this call and charged it (it gave no answer in the time a generation may take) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
      {
        diagnostic: 'stream-stall',
        kind: 'unknown',
        told: 'Models chat: whether the provider finished this call and charged it (it never answered) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
      {
        diagnostic: 'connect-failed',
        kind: 'unknown',
        told: 'Models chat: whether the provider finished this call and charged it (it never answered) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
    ],
    made: NOTHING_MADE,
  },
  'stream-lost': {
    unsent: NOT_ASKED,
    'refused at once': NOT_ASKED,
    ran: [
      {
        diagnostic: 'response-body-lost',
        kind: 'unknown',
        told: 'Models chat: whether the provider finished this call and charged it (its answer broke off on the way here) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
      {
        diagnostic: 'response-body-lost',
        record: COST,
        kind: 'unknown',
        told: 'Models chat: whether the provider finished this call, which cost 0.04 usd (its answer broke off on the way here) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
    ],
    made: NOTHING_MADE,
  },
  'runtime-lost': {
    unsent: 'a request known not to have left is sent, not lost',
    'refused at once': NOT_ASKED,
    ran: [
      {
        diagnostic: 'sending-unknown-let-go',
        kind: 'unknown',
        told: 'Models chat: whether the provider finished this call and charged it (omne lost this call while it was sending it) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
    ],
    made: NOTHING_MADE,
  },
  persistence: {
    unsent: 'the record of a request that did not leave is written with it',
    'refused at once': 'a refusal is itself the end',
    ran: [
      {
        diagnostic: 'execution-write-refused:conflict',
        kind: 'unknown',
        told: 'Models chat: whether the provider finished this call and charged it (omne could not keep the record of it) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
    ],
    made: NOTHING_MADE,
  },
  'policy-unavailable': {
    unsent: 'the policy is asked only after a try',
    'refused at once': 'a refusal is not tried again',
    ran: [
      {
        diagnostic: 'policy-threw',
        kind: 'unknown',
        told: 'Models chat: whether the provider finished this call and charged it (a try of it failed, and omne could not settle whether to try again) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
    ],
    made: NOTHING_MADE,
  },
  'upstream-protocol': {
    unsent: [
      {
        diagnostic: 'upload-host',
        marks: unsent,
        command: 'generate',
        kind: 'fault',
        told: 'Models generate broke inside: the file store of the provider answered in a way omne cannot read, upload-host; another model may do; nothing was sent and nothing is charged. This is a fault of the tool, not of your call. Nothing was done.',
      },
    ],
    'refused at once': 'a status is read, whatever its body',
    ran: [
      {
        diagnostic: 'provider-not-pinned',
        kind: 'unknown',
        told: 'Models chat: whether the provider finished this call and charged it (it answered in a way omne cannot read, provider-not-pinned; another model may do) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
    ],
    made: NOTHING_MADE,
  },
  'output-unavailable': {
    unsent: NOT_ASKED,
    'refused at once': NOT_ASKED,
    ran: [
      {
        diagnostic: 'job-failed: The prompt was refused by the content policy',
        record: JOB,
        command: 'generate',
        kind: 'refused',
        told: 'Models generate: the provider refused it. Its words: The prompt was refused by the content policy. It had taken the job and could not finish it. Read its words before you send this again, which is a new job. It may be charged; its cost is not known yet.',
      },
      {
        diagnostic: 'job-not-found',
        marks: status('404'),
        record: JOB,
        command: 'generate',
        kind: 'unknown',
        told: 'Models generate: whether the provider finished this call and charged it (it dropped the job before it gave a result) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
      {
        diagnostic: 'job-cancelled-upstream',
        record: JOB,
        command: 'generate',
        kind: 'unknown',
        told: 'Models generate: whether the provider finished this call and charged it (it dropped the job before it gave a result) is not known. Nothing here can tell, and sending it again may do it twice.',
      },
    ],
    made: [
      {
        diagnostic: 'storage-budget',
        marks: made,
        record: { ...JOB, ...COST },
        command: 'generate',
        kind: 'ungiven',
        told: 'Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and the storage of this tenant is full (tell the person). It cost 0.04 usd. Do not send it again for the result.',
      },
      {
        diagnostic: 'too-large',
        marks: made,
        record: JOB,
        command: 'generate',
        kind: 'ungiven',
        told: 'Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and it is larger than omne keeps; a smaller or shorter one would fit. It is charged. Do not send it again for the result.',
      },
      {
        diagnostic: 'product-too-large',
        marks: made,
        record: JOB,
        command: 'generate',
        kind: 'ungiven',
        told: 'Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and it is larger than omne keeps; a smaller or shorter one would fit. It is charged. Do not send it again for the result.',
      },
      {
        diagnostic: 'product-gone',
        marks: made,
        record: JOB,
        command: 'generate',
        kind: 'ungiven',
        told: 'Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and it was gone from where the provider had put it. It is charged. Do not send it again for the result.',
      },
      {
        diagnostic: 'product-host',
        marks: made,
        record: JOB,
        command: 'generate',
        kind: 'ungiven',
        told: 'Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and the provider had put it where omne does not fetch from. It is charged. Do not send it again for the result.',
      },
      {
        diagnostic: 'media-type',
        marks: made,
        record: JOB,
        command: 'generate',
        kind: 'ungiven',
        told: 'Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and it is of a type omne does not keep. It is charged. Do not send it again for the result.',
      },
      {
        diagnostic: 'not-the-output-of-the-model',
        marks: made,
        record: JOB,
        command: 'generate',
        kind: 'ungiven',
        told: 'Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and it is not of the kind this model makes. It is charged. Do not send it again for the result.',
      },
      {
        diagnostic: 'store-threw',
        marks: made,
        record: JOB,
        command: 'generate',
        kind: 'ungiven',
        told: 'Models generate ran to its end and its effects stand, but its result cannot be given: the provider made it, and omne had no place to keep it. It is charged. Do not send it again for the result.',
      },
    ],
  },
  unclassified: {
    unsent: NOT_ASKED,
    'refused at once': 'a status is always classed',
    ran: [
      {
        diagnostic: 'in-band-error: gremlins',
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: gremlins. omne does not know this error: read its words before you send this again. It may be charged; its cost is not known yet.',
      },
      {
        diagnostic: 'generation-error',
        kind: 'refused',
        told: 'Models chat: the provider refused it. Its words: none, only generation-error. omne does not know this error: read its words before you send this again. It may be charged; its cost is not known yet.',
      },
    ],
    made: NOTHING_MADE,
  },
}

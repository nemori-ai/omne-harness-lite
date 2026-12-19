import type { Outcome } from '@omne-harness/operation-result'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import type { WebFailure } from '@omne-harness/tool-definitions'
import { fetchBytes, fetchPage, type WebFetchOptions } from '@omne-harness/tool-host-local/web'
import { mayLeave, type BeforeOutbound } from '../../outbound-gate.ts'

const NOT_ON_DISK: PortAnswer = { outcome: 'unavailable', reason: 'storage-not-on-disk' }

export const WEB_PORT = 'web'

const urlOf = (input: unknown): string | undefined => {
  const url =
    typeof input === 'object' && input !== null ? (input as { url?: unknown }).url : undefined
  return typeof url === 'string' ? url : undefined
}

const INVALID = { outcome: 'refused', reason: 'invalid-url' } as const

/** One answer of the Web provider as the port answers it: done with what `done` makes of it, else the reason Web gives. */
function answered<T>(answer: Outcome<T, WebFailure>, done: (value: T) => PortData): PortAnswer {
  if ('ok' in answer) return { outcome: 'done', value: done(answer.ok) }
  const { failure } = answer
  if (failure.kind === 'unavailable') return { outcome: 'unavailable', reason: failure.diagnostic }
  return { outcome: 'refused', reason: failure.kind, ...failure }
}

/** Tool's own Web provider lent to the code of plugins: one GET, under the limits the Web tool fetches with. */
export function webPort(
  limits: WebFetchOptions,
  pass: BeforeOutbound = () => Promise.resolve(),
): PortFactory<PortCaller> {
  const never = () => new AbortController().signal
  return () => ({
    async fetch(input: unknown) {
      const url = urlOf(input)
      if (url === undefined) return INVALID
      if (!(await mayLeave(pass))) return NOT_ON_DISK
      return answered(await fetchPage({ url }, limits, never()), page => ({
        finalUrl: page.finalUrl,
        mediaType: page.mediaType,
        text: page.markdown,
        truncated: page.truncated,
      }))
    },
    async 'fetch-bytes'(input: unknown) {
      const url = urlOf(input)
      if (url === undefined) return INVALID
      if (!(await mayLeave(pass))) return NOT_ON_DISK
      return answered(await fetchBytes({ url }, limits, never()), got => ({
        finalUrl: got.finalUrl,
        mediaType: got.mediaType,
        data: Buffer.from(got.bytes).toString('base64'),
        bytes: got.bytes.byteLength,
      }))
    },
  })
}

const REFUSALS =
  'invalid-url, redirect-limit, timeout, upstream with its status, network with its diagnostic'

export const webPortEntry = (limits: WebFetchOptions, pass?: BeforeOutbound) => ({
  point: PORTS_POINT,
  key: WEB_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${WEB_PORT}@tool-bindings`,
  item: {
    make: webPort(limits, pass),
    methods: {
      fetch: {
        takes: {
          kind: 'object',
          fields: {
            url: {
              shape: { kind: 'pattern', pattern: '^https?://', says: 'an http or https address' },
            },
          },
        },
        says: 'only GET is sent',
        answers: `done with { finalUrl, mediaType, text, truncated }: HTML as Markdown, JSON and other text as it is; a body longer than the Web tool reads is cut there and truncated is true; refused with the reason the Web tool gives (${REFUSALS}, not-text with its mediaType); unavailable`,
      },
      'fetch-bytes': {
        takes: {
          kind: 'object',
          fields: {
            url: {
              shape: { kind: 'pattern', pattern: '^https?://', says: 'an http or https address' },
            },
          },
        },
        says: 'only GET is sent',
        answers: `done with { finalUrl, mediaType, data, bytes }: data is the whole body in base64, never cut, of any media type; bytes is how many there are; refused with the reason the Web tool gives (${REFUSALS}); unavailable`,
      },
    },
    example: '{"port": "web", "method": "fetch", "input": {"url": "https://example.com/page"}}',
  } satisfies PortItem,
})

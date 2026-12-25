import { createHash } from 'node:crypto'
import type { JsonValue } from '@omne-harness/json-text'
import { defineSchema, jsonSchemaDefinition } from '@omne-harness/schema-provider'
import {
  WAIT_RESPONSE_MAX_BYTES,
  defineToolWaitContract,
  describedAdoption,
  type ToolValueSchema,
  type ToolWaitContract,
} from '@omne-harness/tool-contract/provider'
import { OWNER } from './protocol.ts'

/** The content of an answer stays under this many bytes; a longer one is cut and says so. */
export const ANSWER_CONTENT_BYTES = 400_000

export type CallWaitRequest = Readonly<{ call: string }>
/** How a Model call ended (limit: at its output limit), with what it gave: a chat's reply, a decide's answers as JSON. */
export type CallWaitResponse = Readonly<{
  call: string
  result: string
  outcome: 'completed' | 'failed' | 'interrupted'
  content: string | null
  limit: boolean
  truncated: boolean
  fault: Readonly<{ cause: string; diagnostic: string }> | null
}>

const string = { type: 'string' } as const
const closed = (properties: Readonly<Record<string, unknown>>) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
})
const orNull = (schema: unknown) => ({ anyOf: [{ type: 'null' }, schema] })

const requestDocument = closed({ call: { type: 'string', minLength: 1, maxLength: 1024 } })
const responseDocument = closed({
  call: string,
  result: string,
  outcome: { enum: ['completed', 'failed', 'interrupted'] },
  content: orNull(string),
  limit: { type: 'boolean' },
  truncated: { type: 'boolean' },
  fault: orNull(closed({ cause: string, diagnostic: string })),
})

const sha256 = (text: string): string => `sha256:${createHash('sha256').update(text).digest('hex')}`
export const digestOf = (parts: readonly string[]): string => sha256(JSON.stringify(parts))

function valueSchema<T>(
  name: string,
  document: Readonly<Record<string, unknown>>,
  maxBytes: number,
): ToolValueSchema<T> {
  const id = `${OWNER}/call-${name}`
  return {
    identity: { id, revision: '1', digest: sha256(JSON.stringify(document)) },
    maxBytes,
    ref: defineSchema<T>({
      id,
      load: async () => jsonSchemaDefinition<T>({ document, numbers: 'exact-or-reject' }),
    }),
  }
}

const defined = defineToolWaitContract<CallWaitResponse, 'ask'>({
  kind: 'ask',
  adoption: describedAdoption({
    owner: OWNER,
    name: 'call-wait',
    revision: '1',
    changes: 'A tool waits for one Model call to end and takes what it gave.',
  }),
  expiry: 'forbidden',
  // A call that went to the background waits for its Model call there: nobody answers it but Model.
  background: 'waits',
  request: valueSchema<CallWaitRequest>('request', requestDocument, 2048),
  response: valueSchema<CallWaitResponse>('response', responseDocument, WAIT_RESPONSE_MAX_BYTES),
})
if ('failure' in defined) throw new TypeError(defined.failure.reason)

/** The one wait contract by which a Models call waits for the Model call it made. */
export const callWait: ToolWaitContract<CallWaitResponse, 'ask'> = defined.ok

const text = (value: string): JsonValue => ({ kind: 'string', value })
const object = (members: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(members).map(([key, value]) => ({ key, value })),
})

export function callWaitRequest(call: string): JsonValue {
  return object({ call: text(call) })
}

/** Reads the Model call out of the request text Tool keeps for the wait; null when it names none. */
export function readCallWaitRequest(kept: string): string | null {
  try {
    const value: unknown = JSON.parse(kept)
    if (typeof value !== 'object' || value === null) return null
    const call = Reflect.get(value, 'call')
    return typeof call === 'string' && call.length > 0 ? call : null
  } catch {
    return null
  }
}

const NULL: JsonValue = { kind: 'null' }
const jsonBytes = (value: string): number => Buffer.byteLength(JSON.stringify(value))

export function fitted(value: string, budget: number): string {
  const whole = value.toWellFormed()
  let low = 0
  let high = whole.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (jsonBytes(whole.slice(0, middle)) <= budget) low = middle
    else high = middle - 1
  }
  return whole.slice(0, low)
}

/** The answer of the wait: how the call ended and what it gave, with a long content cut and marked. */
export function callWaitAnswer(
  response: Omit<CallWaitResponse, 'truncated'>,
): Readonly<{ value: JsonValue; truncated: boolean }> {
  const shown = response.content === null ? null : fitted(response.content, ANSWER_CONTENT_BYTES)
  const truncated = shown !== null && shown !== response.content
  const { fault } = response
  return {
    truncated,
    value: object({
      call: text(response.call),
      result: text(response.result),
      outcome: text(response.outcome),
      content: shown === null ? NULL : text(shown),
      limit: { kind: 'boolean', value: response.limit },
      truncated: { kind: 'boolean', value: truncated },
      fault:
        fault === null
          ? NULL
          : object({ cause: text(fault.cause), diagnostic: text(fault.diagnostic) }),
    }),
  }
}

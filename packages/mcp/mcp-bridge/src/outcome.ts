import { judgeContentBlock } from '@omne-harness/content-block'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  sameJson,
  type CallOutcome,
  type DeliveredContent,
  type Generation,
  type InvokeResult,
  type NotSentReason,
  type OperationFailure,
  type TaskId,
  type UnavailableReason,
} from '@omne-harness/mcp-contract'
import type { ToolProgramDeclaration, ToolRenderedResult } from '@omne-harness/tool-contract'
import type { CallFailure, ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { oneLine, PEER_TEXT_BEGIN, PEER_TEXT_END } from './convert.ts'

export type BridgeResult = ToolRenderedResult<ToolMessageContentBlock>
export type ProgramData = Extract<ToolProgramDeclaration, { kind: 'json' }>

/** What one call to an endpoint came to, as the tool tells it. Nothing here is guessed as success. */
export type Settlement =
  | Readonly<{ effect: 'happened'; result: BridgeResult }>
  | Readonly<{ effect: 'reported'; failure: CallFailure }>
  | Readonly<{ effect: 'not-started'; failure: CallFailure }>
  | Readonly<{
      effect: 'unknown'
      failure: CallFailure
      cancelTask?: Readonly<{ taskId: TaskId; issuedAt: Generation }>
    }>

const PEER_LINE_MAX = 300
const CONFIG_ITEM = {
  target: 'address',
  credential: 'credential',
  'connect-timeout': 'connection timeout',
} as const

/** No credential yet: for an OAuth endpoint that is a connection nobody made, for another one a key nobody set. */
export const NO_CREDENTIAL =
  'the endpoint is not connected and has no credential: a person connects it on the 资产 page, tab MCP, with 连接, or sets its credential in its settings'

const CREDENTIAL_CAUSE = {
  rejected:
    'was rejected by the endpoint; the person needs to set the right one, or connect again if the endpoint signs in with OAuth',
  unknown: 'could not be read',
} as const

const UNAVAILABLE: Readonly<Record<UnavailableReason, string>> = {
  'connection-unavailable': 'the endpoint could not be reached',
  'authorization-required':
    'the endpoint is not connected: a person connects it on the 资产 page, tab MCP, with 连接',
  'credential-rejected':
    'the credential of the endpoint was rejected by the endpoint; the person needs to set the right one, or connect again if the endpoint signs in with OAuth',
  'credential-unavailable': 'the credential of the endpoint is not usable',
}

export function unavailableText(reason: UnavailableReason): string {
  return UNAVAILABLE[reason]
}

function peerLine(text: string): string {
  const line = oneLine(text)
  const points = [...line]
  return JSON.stringify(
    points.length <= PEER_LINE_MAX ? line : `${points.slice(0, PEER_LINE_MAX).join('')}...`,
  )
}

/** Why the endpoint gave nothing, or why a call was not sent to it. */
export function failureText(failure: OperationFailure | NotSentReason): string {
  switch (failure.kind) {
    case 'not-available-to-you':
      return 'the endpoint is not available to this caller'
    case 'blocked':
      return 'the endpoint is disabled'
    case 'unknown':
      return 'whether the endpoint may be used could not be read'
    case 'config-missing':
      return failure.item === 'credential'
        ? NO_CREDENTIAL
        : `the ${CONFIG_ITEM[failure.item]} of the endpoint is not set`
    case 'config-invalid':
      return `the ${CONFIG_ITEM[failure.item]} of the endpoint is not valid`
    case 'credential-unavailable':
      return failure.cause === 'missing'
        ? NO_CREDENTIAL
        : `the credential of the endpoint ${CREDENTIAL_CAUSE[failure.cause]}`
    case 'authorization-required':
      return UNAVAILABLE['authorization-required']
    case 'connection-unavailable':
      return UNAVAILABLE['connection-unavailable']
    case 'effect-unknown':
      return 'the endpoint did not answer'
    case 'error-answer':
      return `the endpoint answered with an error (code ${String(failure.code)}): ${peerLine(failure.message)}`
    case 'answer-malformed':
      return `the endpoint answered something that could not be read (${failure.what})`
    case 'correlation-key-in-use':
      return 'this call is already in flight'
    case 'cancelled':
      return 'the call was cancelled before it was sent'
    case 'definition-changed':
      return 'the definition of the action changed after the call was accepted; read its usage again, then call again'
    case 'action-unavailable':
      return 'the endpoint does not offer this action now'
    default: {
      const exhaustive: never = failure
      return exhaustive
    }
  }
}

const fault = (what: string): CallFailure => ({ kind: 'fault', what, effect: 'none' })
const byPerson = (why: string): CallFailure => ({
  kind: 'needs',
  why,
  first: 'ask the person to do that',
})

function notSent(failure: OperationFailure | NotSentReason): CallFailure {
  const why = failureText(failure)
  switch (failure.kind) {
    case 'not-available-to-you':
      return { kind: 'denied', why, change: null }
    case 'blocked':
      return { kind: 'denied', why, change: 'Only the person can enable it, in its settings' }
    case 'authorization-required':
      return byPerson(why)
    case 'credential-unavailable':
      return failure.cause === 'unknown' ? fault(why) : byPerson(why)
    case 'config-missing':
    case 'config-invalid':
      return { kind: 'needs', why, first: 'ask the person to correct its settings' }
    case 'error-answer':
      return {
        kind: 'refused',
        by: 'the endpoint',
        words: `${peerLine(failure.message)} (code ${String(failure.code)})`,
        next: 'The action was not sent',
      }
    case 'definition-changed':
      return {
        kind: 'stale',
        why: 'the definition of the action changed after the call was accepted',
        now: null,
        read: 'Tools inspect',
      }
    case 'action-unavailable':
      return { kind: 'closed', why, instead: 'Tools inspect shows the actions it offers' }
    case 'correlation-key-in-use':
      return { kind: 'unknown', what: 'the call that is under way already took effect', look: null }
    case 'cancelled':
      return { kind: 'reported', text: 'Stopped: the call was cancelled before it was sent.' }
    case 'unknown':
    case 'connection-unavailable':
    case 'effect-unknown':
    case 'answer-malformed':
      return fault(`${why}; nothing was sent`)
    default: {
      const exhaustive: never = failure
      return exhaustive
    }
  }
}

export const notStarted = (failure: CallFailure): Settlement => ({ effect: 'not-started', failure })
export const refusedBefore = (failure: OperationFailure | NotSentReason): Settlement =>
  notStarted(notSent(failure))

function textOf(value: JsonValue | undefined): string | undefined {
  return value?.kind === 'string' ? value.value : undefined
}

function memberOf(value: JsonValue, key: string): JsonValue | undefined {
  return value.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined
}

function deliveredText(item: DeliveredContent): string {
  if (item.kind === 'invalid') return item.block.text
  if (item.kind === 'block') {
    const { block } = item
    if (block.kind === 'text') return block.text
    const type = 'mediaType' in block ? ` of type ${block.mediaType}` : ''
    return `[the endpoint returned ${block.kind} content${type}; this version delivers text only]`
  }
  if (item.type === 'resource_link') {
    const name = textOf(memberOf(item.item, 'name')) ?? ''
    return `[resource link] ${textOf(memberOf(item.item, 'uri')) ?? ''} ${name}`.trimEnd()
  }
  const resource = memberOf(item.item, 'resource')
  const uri = resource === undefined ? '' : (textOf(memberOf(resource, 'uri')) ?? '')
  const text = resource === undefined ? undefined : textOf(memberOf(resource, 'text'))
  return text === undefined
    ? `[the endpoint returned a binary resource ${uri}; this version delivers text only]`
    : `[resource ${uri}]\n${text}`
}

const CARRIED_LIMITS = {
  maxBytes: 4_194_304,
  maxDepth: 64,
  maxItems: 262_144,
  maxMembers: 65_536,
  maxStringLength: 4_194_304,
  maxNumberLength: 128,
} as const

function carries(item: DeliveredContent, structured: JsonValue): boolean {
  if (item.kind !== 'block' || item.block.kind !== 'text') return false
  const read = readJsonText(item.block.text, CARRIED_LIMITS)
  return read.kind === 'ok' && sameJson(read.value, structured)
}

const ENVELOPE_BYTES = 2048
const encodedBytes = (text: string) => Buffer.byteLength(JSON.stringify(text))

// The longest head of the text that fits the result budget once it is written as JSON.
function fitted(text: string, maxBytes: number): Readonly<{ text: string; cutFrom?: number }> {
  const budget = Math.max(maxBytes - ENVELOPE_BYTES, Math.floor(maxBytes / 2))
  const whole = encodedBytes(text)
  if (whole <= budget) return { text }
  const points = [...text]
  let low = 0
  let high = points.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (encodedBytes(points.slice(0, middle).join('')) <= budget) low = middle
    else high = middle - 1
  }
  return { text: points.slice(0, low).join(''), cutFrom: whole }
}

const record = (members: Readonly<Record<string, string | undefined>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(members).flatMap(([key, value]) =>
    value === undefined ? [] : [{ key, value: { kind: 'string', value } }],
  ),
})

function itemOf(item: DeliveredContent): JsonValue {
  if (item.kind === 'invalid') return record({ type: 'undelivered', reason: item.reason })
  if (item.kind === 'block') {
    const { block } = item
    if (block.kind === 'text') return record({ type: 'text', text: block.text })
    return record({
      type: block.kind,
      mediaType: 'mediaType' in block ? block.mediaType : undefined,
    })
  }
  if (item.type === 'resource_link')
    return record({
      type: item.type,
      uri: textOf(memberOf(item.item, 'uri')),
      name: textOf(memberOf(item.item, 'name')),
    })
  const resource = memberOf(item.item, 'resource')
  return record({
    type: item.type,
    uri: resource === undefined ? undefined : textOf(memberOf(resource, 'uri')),
    text: resource === undefined ? undefined : textOf(memberOf(resource, 'text')),
  })
}

function programValue(outcome: Extract<CallOutcome, { kind: 'complete' | 'toolError' }>) {
  if (outcome.kind !== 'complete') return undefined
  if (outcome.output.kind === 'conforms') return outcome.structured
  return outcome.output.kind === 'no-schema'
    ? ({ kind: 'array', items: outcome.content.map(itemOf) } satisfies JsonValue)
    : undefined
}

function dataOf(
  outcome: Extract<CallOutcome, { kind: 'complete' | 'toolError' }>,
  program: ProgramData | undefined,
): BridgeResult['data'] {
  const value = program === undefined ? undefined : programValue(outcome)
  if (program === undefined || value === undefined) return { kind: 'none' }
  return { kind: 'json', contract: program.contract, schema: program.schema, value }
}

function cutNote(cutFrom: number | undefined, programmable: boolean): string {
  if (cutFrom === undefined) return ''
  const codeHint = programmable
    ? ', or when Code is available, call this programmable action in Code (see Tools inspect) to process its return within the program byte limit'
    : ''
  return `The result is cut here: the endpoint returned about ${String(cutFrom)} bytes, more than one result of this tool carries. Ask the action for less at a time${codeHint}.`
}

function textBlock(id: string, toHuman: boolean, text: string): ToolMessageContentBlock {
  const judged = judgeContentBlock({
    kind: 'text',
    id,
    visibility: { toHuman, toModel: true },
    text,
  })
  if (!('ok' in judged) || judged.ok.kind !== 'text')
    throw new TypeError('the result text of the endpoint is not a text block')
  return judged.ok
}

function answered(
  head: string,
  outcome: Extract<CallOutcome, { kind: 'complete' | 'toolError' }>,
  maxBytes: number,
  program: ProgramData | undefined,
  programmable: boolean,
): BridgeResult {
  const parts = outcome.content.map(deliveredText)
  const { structured } = outcome
  if (structured !== undefined && !outcome.content.some(item => carries(item, structured)))
    parts.push(`structured content: ${writeJsonText(structured)}`)
  const peer = fitted(parts.join('\n'), maxBytes)
  const empty = parts.length === 0
  const cut = cutNote(peer.cutFrom, programmable)
  const violates =
    outcome.kind === 'complete' && outcome.output.kind === 'violates'
      ? `\nThe structured content does not match the output schema the endpoint declared: ${outcome.output.reason}`
      : ''
  const content = [
    textBlock('mcp.head', false, `${head}\n${empty ? '' : `${PEER_TEXT_BEGIN}\n`}`),
    textBlock('mcp.result', true, empty ? 'The endpoint returned no content.' : peer.text),
    ...(empty ? [] : [textBlock('mcp.end', false, `\n${PEER_TEXT_END}${cut === '' ? '' : '\n'}`)]),
    ...(cut === '' ? [] : [textBlock('mcp.cut', true, cut)]),
    ...(violates === '' ? [] : [textBlock('mcp.violates', false, violates)]),
  ]
  return {
    content,
    data: dataOf(outcome, program),
    original: { kind: 'none' },
    attachments: [],
  }
}

function faultText(fault: Extract<CallOutcome, { kind: 'protocolError' }>['fault']): string {
  switch (fault.kind) {
    case 'peer-error':
      return `a protocol error (code ${String(fault.code)}): ${peerLine(fault.message)}`
    case 'result-type-unknown':
      return `a result of a type this version does not know (${peerLine(fault.resultType)})`
    case 'result-malformed':
      return 'a result that could not be read'
    case 'error-malformed':
      return 'an error that could not be read'
    default: {
      const exhaustive: never = fault
      return exhaustive
    }
  }
}

/** The call was sent and what became of it is not known; it is not sent again. */
export const notKnown = (what: string) => ({
  effect: 'unknown' as const,
  failure: {
    kind: 'unknown',
    what: `the action took effect (it was sent, and ${what})`,
    look: null,
  } satisfies CallFailure,
})

function textIn({ content }: BridgeResult): string {
  return content.map(block => (block.kind === 'text' ? block.text : '')).join('')
}

/** What MCP gave back, as what the tool call came to; an answer above `maxBytes` is cut and says so. */
export function settle(
  tool: string,
  action: string,
  result: InvokeResult,
  maxBytes: number,
  program?: ProgramData,
  programmable = program !== undefined,
): Settlement {
  if (result.kind === 'not-sent') return refusedBefore(result.reason)
  const { outcome } = result
  switch (outcome.kind) {
    case 'complete':
      return {
        effect: 'happened',
        result: answered(`done ${tool} ${action}`, outcome, maxBytes, program, programmable),
      }
    case 'toolError':
      return {
        effect: 'reported',
        failure: {
          kind: 'reported',
          text: textIn(
            answered(
              `${tool} ${action}: the endpoint reported that the action failed. Its report follows.`,
              outcome,
              maxBytes,
              program,
              programmable,
            ),
          ),
        },
      }
    case 'protocolError':
      return notKnown(`the endpoint answered with ${faultText(outcome.fault)}`)
    case 'unknown':
      return notKnown(
        outcome.cause === 'stream-broken'
          ? 'the connection broke before an answer arrived'
          : 'the wait for an answer was given up',
      )
    case 'inputRequired':
      return notKnown(
        'the endpoint asked a person for more input, which this version does not support',
      )
    case 'task':
      return {
        ...notKnown(
          'the endpoint turned it into a long-running task, which this version does not follow; the task was asked to cancel',
        ),
        cancelTask: { taskId: outcome.taskId, issuedAt: outcome.issuedAt },
      }
    default: {
      const exhaustive: never = outcome
      return exhaustive
    }
  }
}

import type { LiveCommand, ModelOperationId } from '@omne-harness/model-contract'
import type { LiveFact } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { CheckedConfig, CheckedRoute, DecisionsEndpoint } from '../config.ts'
import type { DecisionFailure, DecisionResponse } from '../decisions/contract.ts'
import { decisionFailure, readDecisionExchange } from '../decisions/exchange.ts'
import { DECISION_WIRES } from '../decisions/wire.ts'
import { startExchange, type HttpExchange } from '../http.ts'

export type LiveDecideCommand = Extract<LiveCommand, { type: 'decide' }>
export type LiveDecider = (
  command: LiveDecideCommand,
  signal: AbortSignal,
) => Promise<Outcome<DecisionResponse, DecisionFailure>>

export function createLiveDecider(
  input: Readonly<{
    config: CheckedConfig
    route: CheckedRoute
    headers: Readonly<Record<string, string>> | undefined
    decisions: Readonly<{ model: string; endpoint: DecisionsEndpoint }>
  }>,
): LiveDecider {
  const { config, route, headers, decisions } = input
  const wire = DECISION_WIRES[decisions.endpoint]
  const timeoutMs = config.limits.connectTimeoutMs ?? 30_000
  const maxRequestBytes =
    config.limits.maxDecisionBytes ?? config.limits.maxRequestBytes ?? config.limits.json.maxBytes

  return async (command, signal) => {
    if (signal.aborted) return decisionFailure('cancelled', 'not-sent')
    if (config.network.closed) return decisionFailure('unavailable', 'not-sent')
    if (headers === undefined) return decisionFailure('credential-unavailable', 'not-sent')
    const fixed = wire.prepare(
      { model: decisions.model, ...command.ask },
      { maxRequestBytes, maxQuestions: null },
    )
    if (fixed === null) return decisionFailure('invalid-request', 'not-sent')
    const deadline = AbortSignal.timeout(timeoutMs)
    const until = AbortSignal.any([signal, deadline])
    const seat = await config.network.capacity.reserve(until)
    if (seat === undefined)
      return decisionFailure(
        signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'unavailable',
        'not-sent',
      )
    let active: HttpExchange | undefined
    try {
      const started = startExchange(
        config.network,
        {
          url: route.url,
          headers: {
            ...headers,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: fixed.body,
          reservation: seat,
          connectTimeoutMs: config.limits.connectTimeoutMs,
          streamStallTimeoutMs: config.limits.streamStallTimeoutMs,
          maxErrorBodyBytes: config.limits.maxErrorBodyBytes,
        },
        until,
      )
      if (started.kind !== 'started')
        return decisionFailure(
          signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'unavailable',
          'not-sent',
        )
      active = started.exchange
      const answer = await readDecisionExchange(
        active,
        fixed.questions,
        wire,
        config.limits.json,
        until,
      )
      if (
        'failure' in answer &&
        answer.failure.kind === 'cancelled' &&
        deadline.aborted &&
        !signal.aborted
      )
        return decisionFailure('timeout', answer.failure.dispatch)
      return answer
    } finally {
      if (active !== undefined) {
        active.stop()
        await active.stopped
      } else seat.release()
    }
  }
}

export function sendLiveDecide(
  input: Readonly<{
    command: LiveDecideCommand
    id: ModelOperationId
    decide: LiveDecider | undefined
    signal: AbortSignal
    gone: () => boolean
    emitEvent: (fact: Extract<LiveFact, { kind: 'event' }>) => void
    emitCommand: (fact: Extract<LiveFact, { kind: 'command' }>) => void
  }>,
): 'sent' {
  const { command, id, decide, signal, gone, emitEvent, emitCommand } = input
  if (decide === undefined) {
    emitCommand({
      kind: 'command',
      id,
      outcome: { rejected: { code: 'unsupported', message: 'decisions-not-configured' } },
    })
    return 'sent'
  }
  void decide(command, signal).then(
    result => {
      if (gone()) return
      if ('ok' in result) {
        emitEvent({
          kind: 'event',
          event: {
            t: 'decided',
            id,
            tag: command.tag,
            answers: result.ok.answers,
            startMs: command.at?.startMs ?? null,
            endMs: command.at?.endMs ?? null,
          },
        })
        emitCommand({ kind: 'command', id, outcome: 'accepted' })
        return
      }
      const { kind, status } = result.failure
      emitCommand({
        kind: 'command',
        id,
        outcome: {
          rejected: { code: kind, message: status === undefined ? kind : String(status) },
        },
      })
    },
    () => {
      if (gone()) return
      emitCommand({
        kind: 'command',
        id,
        outcome: { rejected: { code: 'unavailable', message: 'unavailable' } },
      })
    },
  )
  return 'sent'
}

import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  canonicalDigest,
  checkToolResultBody,
  createIndependentToolScope,
  laterRunDelayMs,
  createToolBodyScope,
  type ToolConfiguration,
  type ToolLedgerPorts,
} from '@omne-harness/tool'
import {
  decodeToolOperationId,
  type FixedToolRequest,
  type ProgramCallFailure,
  type ToolFailure,
  type ToolTerminal,
  type ProcessBlock,
} from '@omne-harness/tool-contract'
import {
  callFailureText,
  commandArguments,
  defaultResultPolicy,
  personBlocks,
  renderToolResult,
  type CallFailure,
  type ToolMessageContentBlock,
  type ToolFinalPlanner,
  type ToolWaiter,
  type ToolBodyWrites,
  type ToolExecutionScope,
  type ToolPrimitiveFailure,
} from '@omne-harness/tool-contract/provider'
import type { ToolOperationSlot } from '@omne-harness/tool-contract/binding'
import type { LocalToolBindingsInput } from './executor-binding.ts'
import type { ToolEnvironmentValue } from './author-environment.ts'
import { programFailureBounded, programFailureOf, stopped } from './program-failure.ts'
import { createLocalTextResults } from './text-results.ts'

export type RuntimeAuthorExecution = Pick<
  LocalToolBindingsInput<unknown, ToolEnvironmentValue, ToolMessageContentBlock>,
  'scope' | 'settle'
>

const observedOf = ({
  directoryVisits,
  fileTouches,
}: Parameters<RuntimeAuthorExecution['settle']>[0]) => ({
  ...(directoryVisits === undefined ? {} : { directoryVisits }),
  ...(fileTouches === undefined ? {} : { fileTouches }),
})

function interruption(call: Parameters<RuntimeAuthorExecution['settle']>[0]): ToolTerminal | null {
  if (!call.execution.signal.aborted) return null
  const control: unknown = call.execution.signal.reason
  if (
    typeof control !== 'object' ||
    control === null ||
    !('operation' in control) ||
    !('start' in control) ||
    !('tenant' in control) ||
    !('call' in control) ||
    !('intent' in control)
  )
    return null
  const operation = decodeToolOperationId(control.operation)
  if (
    'failure' in operation ||
    control.call !== call.call ||
    canonicalDigest(control.tenant) !== canonicalDigest(call.tenant) ||
    canonicalDigest(control.start) !== canonicalDigest(call.start)
  )
    return null
  const intent = control.intent
  if (
    typeof intent !== 'object' ||
    intent === null ||
    !('kind' in intent) ||
    (intent.kind !== 'stop' && intent.kind !== 'withdraw')
  )
    return null
  return {
    kind: 'interrupted',
    cause: { kind: 'control', operation: operation.ok, withdrawn: intent.kind === 'withdraw' },
  }
}

function authorScope(
  input: Readonly<{ configuration: ToolConfiguration; bodyWrites: ToolBodyWrites<unknown> }>,
  text: ReturnType<typeof createLocalTextResults>,
  shutdown: AbortController,
  bodies: Set<() => ReturnType<ToolExecutionScope['finish']>>,
): RuntimeAuthorExecution['scope'] {
  const absentWaits: ToolWaiter = {
    wait: async request =>
      fail({
        kind: 'unavailable',
        operation: request.key,
        reason: 'The author wait provider is absent.',
      }),
  }
  return ({ execution, principal, tenant, call, start }) => {
    if (shutdown.signal.aborted) throw new Error('The author execution host has retired.')
    const blocks = new Map<string, ProcessBlock>()
    const scope = createIndependentToolScope({
      signal: execution.signal,
      limits: {
        authorBufferBytes: input.configuration.authorBufferBytes,
        authorBufferItems: input.configuration.authorBufferItems,
        authorWaitHistoryBytes: input.configuration.authorWaitHistoryBytes,
        authorWaitHistoryItems: input.configuration.authorWaitHistoryItems,
      },
      waits: absentWaits,
      process: {
        async receive({ sequence, update }) {
          const previous = blocks.get(update.index)
          const content =
            update.kind === 'replace'
              ? update.content
              : text.text(
                  (previous?.content.kind === 'text' ? previous.content.text : '') + update.text,
                )
          if ('failure' in content) return fail({ kind: 'invalid', reason: content.failure.reason })
          const block = 'ok' in content ? content.ok.content[0] : content
          if (block === undefined) return fail({ kind: 'invalid', reason: 'Empty process block.' })
          const next: ProcessBlock = {
            index: update.index,
            sequence,
            mode: update.kind === 'replace' ? 'replace' : 'append',
            state: update.close ? 'closed' : 'open',
            content: block,
            trim: null,
          }
          if (update.close) blocks.delete(update.index)
          else blocks.set(update.index, next)
          execution.publish({ kind: 'process', blocks: [next] })
          return succeed(undefined)
        },
      },
    })
    if ('failure' in scope) throw new TypeError(`Invalid author scope: ${scope.failure.reason}`)
    const bodySignal = AbortSignal.any([execution.signal, shutdown.signal])
    const body = createToolBodyScope({
      binding: { principal, tenant, call, start, source: execution.source },
      writes: {
        begin: request => input.bodyWrites.begin(request),
        append: request => input.bodyWrites.append(request),
        seal: request => input.bodyWrites.seal(request),
        inspect: request => input.bodyWrites.inspect(request),
      },
      signal: bodySignal,
      limits: scope.ok.limits,
    })
    const local = scope.ok
    let bodyClosing: ReturnType<ToolExecutionScope['finish']> | undefined
    const finishBody = (exit: 'returned' | 'failed') => {
      bodyClosing ??= body.finish(exit).then(answer => {
        if (body.handoffConfirmed) bodies.delete(retireBody)
        return answer
      })
      return bodyClosing
    }
    const retireBody = () => finishBody('failed')
    bodies.add(retireBody)
    let finished: ReturnType<ToolExecutionScope['finish']> | undefined
    return {
      context: {
        mode: local.context.mode,
        signal: local.context.signal,
        body: body.writer,
        emit: update => local.context.emit(update),
        wait: local.context.wait.bind(local.context),
      },
      limits: local.limits,
      finish(exit) {
        finished ??= Promise.all([local.finish(exit), finishBody(exit)]).then(
          outcomes =>
            outcomes.find(
              answer =>
                'failure' in answer &&
                (answer.failure.kind === 'unknown' || answer.failure.kind === 'unavailable'),
            ) ??
            outcomes.find(answer => 'failure' in answer) ??
            succeed(undefined),
        )
        return finished
      },
    }
  }
}

export function createRuntimeAuthorExecution(
  input: Readonly<{
    configuration: ToolConfiguration
    finalPlanner: ToolFinalPlanner<unknown, ToolMessageContentBlock>
    bodyWrites: ToolBodyWrites<unknown>
    bodySchemas?: ToolLedgerPorts<unknown>['bodySchemas']
  }>,
): RuntimeAuthorExecution &
  Readonly<{
    close(): Promise<Outcome<void, ToolPrimitiveFailure>>
    pending(): number
    retainedReturns(): number
    pendingBodyScopes(): number
  }> {
  const text = createLocalTextResults()
  const shutdown = new AbortController()
  const bodies = new Set<() => ReturnType<ToolExecutionScope['finish']>>()
  type FinalRequest = Parameters<typeof input.finalPlanner.planFinal>[0]
  const finals = new Map<string, FinalRequest>()
  let validating = 0
  const unencoded = new Map<AbortSignal, Parameters<RuntimeAuthorExecution['settle']>[0]>()
  const retry = (level: number, signal = shutdown.signal) =>
    new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(
        done,
        laterRunDelayMs(input.configuration.driverRetryDelayMs ?? 1000, level),
      )
      signal.addEventListener('abort', done, { once: true })
      if (signal.aborted) done()
    })
  const planFinal = async (request: FinalRequest) => {
    const key = canonicalDigest([request.tenant, request.call, request.operation])
    finals.set(key, request)
    for (let level = 0; !shutdown.signal.aborted; level += 1) {
      try {
        const answer = await input.finalPlanner.planFinal(request)
        if ('ok' in answer) {
          finals.delete(key)
          return answer
        }
        if (answer.failure.kind !== 'unavailable' && answer.failure.kind !== 'commit-unknown')
          return answer
      } catch {}
      await retry(level)
    }
    return fail({
      kind: 'unavailable' as const,
      dependency: 'toolFinalPlanner',
      diagnostic: 'Final planning remains unresolved after executor retirement.',
    })
  }
  return {
    async close() {
      shutdown.abort()
      const outcomes = await Promise.all([...bodies].map(finish => finish()))
      return bodies.size === 0
        ? succeed(undefined)
        : (outcomes.find(answer => 'failure' in answer) ??
            fail({
              kind: 'unknown',
              operation: 'body-scope-close',
              reason: 'Body custody handoff remains unconfirmed.',
            }))
    },
    pendingBodyScopes: () => bodies.size,
    pending: () => finals.size + validating,
    retainedReturns: () => unencoded.size,
    scope: authorScope(input, text, shutdown, bodies),
    async settle(call) {
      const authorInterruption = call.outcome.kind === 'failed' ? interruption(call) : null
      const closing = call.closing.then(outcome => ({
        outcome,
        interrupted:
          authorInterruption ??
          ('failure' in outcome && outcome.failure.kind === 'cancelled'
            ? interruption(call)
            : null),
      }))
      const author = call.operation.author
      const failed = (failure: ProgramCallFailure, cause: 'executor' | 'result') => ({
        result: failedResult(text, failure, call.outcome),
        terminal: { kind: 'failed', cause, diagnostic: failure.message } satisfies ToolTerminal,
      })
      const unkept = (reason: string) => failed(unkeptResult(call.request, reason), 'result')
      let encoded: ReturnType<typeof author.codec.encode>
      try {
        encoded =
          call.outcome.kind === 'returned'
            ? author.codec.encode(call.outcome.value)
            : reasonBytes(call.outcome.failure.message)
      } catch {
        encoded = fail({ reason: 'The original return codec threw.' })
      }
      if ('failure' in encoded) {
        unencoded.set(call.execution.signal, call)
        process.emitWarning(
          'The original Tool return remains in memory after output codec failure.',
          { code: 'TOOL_OUTPUT_CODEC_FAILED' },
        )
        return fail({
          kind: 'unavailable',
          dependency: 'author-output-codec',
          diagnostic: encoded.failure.reason,
        })
      }
      unencoded.delete(call.execution.signal)
      const bytes = encoded.ok.slice()
      const closed = await closing
      if (
        'failure' in closed.outcome &&
        (closed.outcome.failure.kind === 'unknown' || closed.outcome.failure.kind === 'unavailable')
      )
        return fail({
          kind: 'unavailable',
          dependency: 'author-scope',
          diagnostic: closed.outcome.failure.reason,
        })
      const executionFailure =
        call.outcome.kind === 'failed'
          ? call.outcome.failure
          : 'failure' in closed.outcome && closed.interrupted === null
            ? unclosed(call.request, closed.outcome.failure)
            : null
      let projected:
        | ReturnType<typeof failed>
        | {
            result: ReturnType<typeof defaultResultPolicy.judgeResult>
            terminal: ToolTerminal
          }
      try {
        if (executionFailure !== null) projected = failed(executionFailure, causeOf(call.outcome))
        else {
          const decoded = author.codec.decode(bytes)
          const argumentsValue = savedArguments(author, call.request)
          if ('failure' in decoded || 'failure' in argumentsValue) {
            projected = unkept('what it returned could not be read back')
          } else {
            const result = checkedResult(author, argumentsValue.ok, decoded.ok, text)
            projected =
              'failure' in result
                ? unkept(result.failure.reason)
                : {
                    result: defaultResultPolicy.judgeResult(result.ok),
                    terminal: { kind: 'completed' },
                  }
          }
        }
      } catch {
        projected = unkept('its return contract threw')
      }
      if ('failure' in projected.result)
        return fail({
          kind: 'unavailable',
          dependency: 'toolResultPolicy',
          diagnostic: projected.result.failure.reason,
        })
      if (projected.terminal.kind === 'completed') {
        validating++
        try {
          for (let level = 0; ; level += 1) {
            if (shutdown.signal.aborted)
              return fail({
                kind: 'unavailable',
                dependency: 'bodySchemas',
                diagnostic: 'Body validation remains unresolved after executor retirement.',
              })
            const checked = await checkToolResultBody({
              request: call.request,
              result: projected.result.ok,
              configuration: input.configuration,
              ...(input.bodySchemas === undefined ? {} : { schemas: input.bodySchemas }),
            })
            if ('ok' in checked) break
            if (checked.failure.kind === 'invalid' || checked.failure.kind === 'unsupported') {
              projected = unkept(checked.failure.reason)
              break
            }
            if (shutdown.signal.aborted) return checked
            await retry(level)
          }
        } finally {
          validating--
        }
      }
      if ('failure' in projected.result)
        return fail({
          kind: 'unavailable',
          dependency: 'toolResultPolicy',
          diagnostic: projected.result.failure.reason,
        })
      const finalOperation = decodeToolOperationId(`final:${canonicalDigest(call.start.operation)}`)
      if ('failure' in finalOperation)
        return fail({ kind: 'invalid', field: 'operation', reason: finalOperation.failure.reason })
      const plan = (final: Pick<FinalRequest['final'], 'result' | 'terminal'>) =>
        planFinal({
          principal: call.principal,
          tenant: call.tenant,
          call: call.call,
          operation: finalOperation.ok,
          start: call.start,
          source: call.execution.source,
          final: {
            kind: 'final',
            ...final,
            result: {
              ...final.result,
              ...observedOf(call),
            },
            effect: {
              kind: 'unknown',
              diagnostic: 'Author completion does not prove the disposition of external effects.',
            },
          },
        })
      const planned = await plan({
        result: projected.result.ok,
        terminal: closed.interrupted ?? projected.terminal,
      })
      if (!('failure' in planned) || !isResultRefusal(planned.failure)) return planned
      const refused = unkept(refusalText(planned.failure))
      if ('failure' in refused.result) return planned
      return plan({ result: refused.result.ok, terminal: closed.interrupted ?? refused.terminal })
    },
  }
}

const reasonBytes = (reason: string) =>
  succeed(new TextEncoder().encode(JSON.stringify({ reason })))

const causeOf = (outcome: Readonly<{ at?: 'result' }> | Readonly<{ kind: 'returned' }>) =>
  'at' in outcome ? (outcome.at ?? 'executor') : 'executor'

const TOO_LARGE = /too-large|exceeds|bounded-/u

const subjectOf = ({ availability, command }: FixedToolRequest) =>
  command === null ? availability.definition.name : `${availability.definition.name} ${command}`

function toldFailure(request: FixedToolRequest, failure: CallFailure): ProgramCallFailure {
  return programFailureOf(failure, callFailureText(subjectOf(request), failure))
}

const NOT_STORED = 'the store does not take it'

const unkeptResult = (request: FixedToolRequest, reason: string) =>
  toldFailure(request, {
    kind: 'ungiven',
    why: reason.startsWith(NOT_STORED)
      ? reason
      : TOO_LARGE.test(reason)
        ? `it is larger than one result may be (${reason})`
        : `it does not fit what the tool declares (${reason})`,
    read: null,
  })

const unclosed = (
  request: FixedToolRequest,
  { kind, reason }: Extract<ToolPrimitiveFailure, { reason: string }>,
) =>
  toldFailure(
    request,
    kind === 'cancelled'
      ? stopped(subjectOf(request))
      : { kind: 'fault', what: reason, effect: 'unknown' },
  )

/** Beside the words, what the tool told of its effect, which the ledger itself never knows, and what it has for a person. */
function failedResult(
  text: ReturnType<typeof createLocalTextResults>,
  failure: ProgramCallFailure,
  outcome: Parameters<RuntimeAuthorExecution['settle']>[0]['outcome'],
): ReturnType<typeof defaultResultPolicy.judgeResult> {
  const made = text.text(failure.message)
  const beside = personBlocks(outcome.kind === 'failed' ? outcome.forPerson : undefined)
  return 'failure' in made
    ? made
    : succeed({
        ...made.ok,
        content: [...made.ok.content, ...beside],
        data: { kind: 'none', failure: programFailureBounded(failure) },
      })
}

function isResultRefusal(
  failure: ToolFailure,
): failure is Extract<ToolFailure, { kind: 'invalid' | 'unsupported' }> {
  return failure.kind === 'invalid' || failure.kind === 'unsupported'
}

function refusalText(failure: Extract<ToolFailure, { kind: 'invalid' | 'unsupported' }>): string {
  if (failure.kind === 'unsupported') return failure.reason
  return failure.field === 'storage'
    ? `${NOT_STORED} (${failure.reason})`
    : `${failure.field}: ${failure.reason}`
}

function savedArguments(author: ToolOperationSlot['author'], request: FixedToolRequest) {
  const cut = commandArguments(request.availability.definition, request.command, request.arguments)
  return 'failure' in cut ? cut : author.parameters.parse(cut.ok)
}

function checkedResult(
  author: ToolOperationSlot['author'],
  args: unknown,
  value: unknown,
  text: ReturnType<typeof createLocalTextResults>,
) {
  if (author.kind === 'ordinary') {
    const checked = author.output.check({ arguments: args, value })
    return 'failure' in checked
      ? checked
      : renderToolResult(checked.ok, author, text, defaultResultPolicy)
  }
  const checked = author.output.check({ arguments: args, value })
  return 'failure' in checked
    ? checked
    : renderToolResult(checked.ok, author, text, defaultResultPolicy)
}

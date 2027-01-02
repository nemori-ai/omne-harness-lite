import type { JsonValue } from '@omne-harness/json-text'
import { fail } from '@omne-harness/operation-result'
import { acceptedRelation, canonicalDigest } from '@omne-harness/tool'
import type {
  Access,
  FixedToolRequest,
  ProgramCallAnswer,
  ProgramCallFailure,
  ProgramCallFailureKind,
  ProgramFunction,
  ProgramTools,
  Reply,
  ToolFailure,
  ToolForwardIntent,
  ToolInvokeOutcome,
  ToolInvokeRequest,
  ToolTerminal,
} from '@omne-harness/tool-contract'
import {
  attachProgramTools,
  callFailureText,
  type CallAccess,
  type CallFailure,
  isProgramSettled,
  programFunctions,
  type PositionExclusion,
  type ProgramActionAdmission,
  type ProgramParent,
  type ProgramPosition,
  type ProgramTable,
  type ToolChildren,
  type ToolExecutionScope,
  type ToolProgramRuntime,
} from '@omne-harness/tool-contract/provider'
import type { ContentBlock } from '@omne-harness/content-block'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import type { LocalToolBindingRegistry } from './bindings.ts'
import { operationOf, readCallArguments } from './executor-binding.ts'
import type { LocalInvocationSource } from './invocation-source.ts'
import { programFailureOf } from './program-failure.ts'
import type { ProgramArrival } from './program-receiver.ts'
import type { PreparedPosition } from './program-source.ts'
import { AFTER_OWNER_ENDED, OWNER_ENDED } from './source-parent.ts'

export type ArgumentsVerdict =
  | Readonly<{ kind: 'valid' }>
  | Readonly<{ kind: 'invalid'; reason: string }>
  | Readonly<{ kind: 'unavailable' }>

export type ArgumentsCheck<P> = (
  access: Access<P>,
  request: Pick<FixedToolRequest, 'availability' | 'command' | 'arguments'>,
) => Promise<ArgumentsVerdict>

export type LocalProgramCallsInput<P> = Readonly<{
  source(): Pick<LocalInvocationSource<P>['programs'], 'prepare' | 'arrivals'> | undefined
  runtime(): ToolProgramRuntime<P> | undefined
  children(): ToolChildren<P> | undefined
  admission(): ProgramActionAdmission<P> | undefined
  functions(parent: ProgramParent<P>, names: readonly string[]): Reply<readonly ProgramFunction[]>
  prepareTarget(parent: ProgramParent<P>, intent: ToolForwardIntent): Reply<ToolInvokeRequest>
  checkArguments: ArgumentsCheck<P>
  retryMs: number
  retryCapMs?: number
}>
export type LocalProgramCalls<P> = Readonly<{
  bind(parent: ProgramParent<P>, scope: ToolExecutionScope): ToolExecutionScope
}>

type Kind = ProgramCallFailureKind
const failed = (
  kind: Kind,
  effect: ProgramCallFailure['effect'],
  message: string,
): ProgramCallAnswer => ({ kind: 'failure', failure: { kind, effect, message } })
function neverReachedItsTool(entry: string, failure: CallFailure): ProgramCallAnswer {
  const said = programFailureOf(failure, callFailureText(entry.replace('.', ' '), failure))
  return {
    kind: 'failure',
    failure: failure.kind === 'closed' ? { ...said, kind: 'unsupported' } : said,
  }
}
const absent = (entry: string, what: string) =>
  neverReachedItsTool(entry, {
    kind: 'fault',
    what: `a program cannot call anything here now: ${what}`,
    effect: 'none',
  })

const ownerEnded = (entry: string) =>
  neverReachedItsTool(entry, { kind: 'closed', why: OWNER_ENDED, instead: AFTER_OWNER_ENDED })

function refusal(entry: string, failure: ToolFailure): ProgramCallAnswer {
  switch (failure.kind) {
    case 'denied':
      return neverReachedItsTool(entry, {
        kind: 'denied',
        why: 'this session may not make this call',
        change: null,
      })
    case 'invalid':
      return neverReachedItsTool(entry, {
        kind: 'invalid',
        problems: [{ at: failure.field, got: null, takes: failure.reason }],
      })
    case 'unsupported':
      if (failure.reason === OWNER_ENDED) return ownerEnded(entry)
      return neverReachedItsTool(entry, { kind: 'closed', why: failure.reason, instead: null })
    case 'unavailable':
      return neverReachedItsTool(entry, { kind: 'fault', what: failure.diagnostic, effect: 'none' })
    case 'commit-unknown':
      return neverReachedItsTool(entry, { kind: 'unknown', what: 'the call was made', look: null })
    default:
      return neverReachedItsTool(entry, {
        kind: 'fault',
        what: `the call was not taken (${failure.kind})`,
        effect: 'none',
      })
  }
}

const DENIALS: Readonly<Record<string, string>> = {
  'permission-policy': 'a rule does not allow it',
  'nobody-to-ask': 'it needs the approval of a person, and nobody can be asked here',
  declined: 'the person did not allow it this time',
  'deny-once': 'the person did not allow it this time',
  'human-guidance':
    'the person answered its approval card with words instead of a decision; end the program and read them',
}
const denied = (entry: string, reason: string): ProgramCallAnswer =>
  reason === OWNER_ENDED
    ? ownerEnded(entry)
    : neverReachedItsTool(entry, {
        kind: 'denied',
        why:
          DENIALS[reason] ??
          (reason.startsWith('rule/') ? `the rule ${reason} forbids it` : reason),
        change: null,
      })
const MOVED = {
  kind: 'busy',
  why: 'where this call goes changed while it was being allowed',
  again: 'now',
} as const satisfies CallFailure

const EXCLUSIONS: Readonly<Record<PositionExclusion['kind'], Kind>> = {
  denied: 'denied',
  'not-accepted': 'unavailable',
  unavailable: 'unavailable',
  closed: 'interrupted',
}
const EFFECTS: Readonly<Record<ProgramArrival['effect']['kind'], ProgramCallFailure['effect']>> = {
  'not-started': 'none',
  'not-occurred': 'none',
  occurred: 'occurred',
  unknown: 'unknown',
}

const STOPPED_BY: Readonly<
  Record<Extract<ToolTerminal, { kind: 'interrupted' }>['cause']['kind'], string>
> = {
  control: 'it was asked to stop before it ended',
  'foreground-limit': 'it ran longer than a call may take in front, and was asked to stop',
  'resume-rejected': 'it could not be resumed after its wait',
}
const EFFECT_WORDS: Readonly<Record<ProgramCallFailure['effect'], string>> = {
  none: 'Nothing was done.',
  occurred: 'What it did stands.',
  unknown: 'Whether part of it was done is not known: check before you call it again.',
}

export function programAnswerOf(
  request: FixedToolRequest,
  arrival: ProgramArrival,
): ProgramCallAnswer {
  const { terminal } = arrival
  const effect = EFFECTS[arrival.effect.kind]
  if (terminal.kind === 'failed') {
    const known = arrival.data.kind === 'none' ? arrival.data.failure : undefined
    if (known !== undefined) return { kind: 'failure', failure: known }
    const kind = terminal.cause === 'arguments' ? 'invalid' : 'failed'
    return failed(kind, effect, terminal.diagnostic)
  }
  if (terminal.kind === 'unavailable') return failed('unavailable', effect, terminal.reason)
  if (terminal.kind === 'interrupted') {
    const why = STOPPED_BY[terminal.cause.kind]
    return failed('interrupted', effect, `The call gave no result: ${why}. ${EFFECT_WORDS[effect]}`)
  }
  if (terminal.kind === 'no-response') return failed('no-response', effect, terminal.reason)
  const declared = programFunctions(request.availability.definition).find(
    one => one.command === request.command,
  )
  if (declared === undefined || declared.returns.program.kind !== 'json')
    return { kind: 'value', value: null, external: false }
  if (arrival.data.kind === 'none' && arrival.data.failure !== undefined)
    return { kind: 'failure', failure: arrival.data.failure }
  if (arrival.data.kind !== 'json')
    return failed(
      'failed',
      'unknown',
      'The call ended, but it gave the program no value. Do not make it again only for the value.',
    )
  return { kind: 'value', value: arrival.data.value, external: declared.external }
}

export function createLocalArgumentsCheck<P, E, B extends ContentBlock>(
  registry: () => LocalToolBindingRegistry<P, E, B> | undefined,
): ArgumentsCheck<P> {
  return async (access, request) => {
    const { availability } = request
    const loaded =
      availability.kind === 'available' ? registry()?.peek(access, availability) : undefined
    if (loaded === undefined || 'failure' in loaded) return { kind: 'unavailable' }
    const operation = operationOf(readToolRegistration(loaded.ok.implementation), request.command)
    if (operation === undefined) return { kind: 'unavailable' }
    const read = readCallArguments(request, operation)
    return 'failure' in read ? { kind: 'invalid', reason: read.failure.reason } : { kind: 'valid' }
  }
}

const targetOf = (entry: string): Pick<ToolForwardIntent, 'name' | 'command'> => {
  const dot = entry.indexOf('.')
  return dot < 0
    ? { name: entry, command: null }
    : { name: entry.slice(0, dot), command: entry.slice(dot + 1) }
}

type Relation = 'foreground' | 'background'
type Running<P> = Readonly<{
  input: LocalProgramCallsInput<P>
  parent: ProgramParent<P>
  relation: Readonly<{ now(): Relation; moved(): void }>
  signal: AbortSignal
  pause(unanswered?: number): Promise<void>
}>

/** TL-72: asks until the admission answers; a position it cannot answer for stays registered. */
async function admitted<P>(
  run: Running<P>,
  admission: ProgramActionAdmission<P>,
  ordinal: number,
  request: FixedToolRequest,
  mark: () => ReturnType<ToolChildren<P>['asking']>,
) {
  const { adoption, name } = request.availability.definition
  const { command } = request
  const target = { definition: adoption, name, command, arguments: request.arguments.effective }
  let asking = false
  let unanswered = 0
  while (!run.signal.aborted) {
    const relation = run.relation.now()
    const verdict = await admission
      .admit({ ...run.parent, ordinal, target, relation, asking }, run.signal)
      .catch(() => ({ kind: 'unanswerable' as const, diagnostic: 'threw' }))
    if (verdict.kind !== 'unanswerable') unanswered = 0
    if (verdict.kind === 'moved') {
      if (run.relation.now() === 'background') await run.pause()
      run.relation.moved()
      continue
    }
    if (verdict.kind === 'asks') {
      if (asking) await run.pause()
      else asking = await markedAsking(run, mark)
      continue
    }
    if (verdict.kind !== 'unanswerable') return verdict
    unanswered += 1
    await run.pause(unanswered)
  }
  return null
}

async function markedAsking<P>(
  run: Running<P>,
  mark: () => ReturnType<ToolChildren<P>['asking']>,
): Promise<boolean> {
  const marked = await mark()
  if ('failure' in marked) {
    await run.pause()
    return false
  }
  if ('kind' in marked.ok) {
    run.relation.moved()
    return false
  }
  if (marked.ok.state === 'registered' && marked.ok.asking === true) return true
  await run.pause()
  return false
}

type Ports<P> = Readonly<{
  source: NonNullable<ReturnType<LocalProgramCallsInput<P>['source']>>
  runtime: ToolProgramRuntime<P>
  children: ToolChildren<P>
  admission: ProgramActionAdmission<P>
}>
type Prepared = Extract<PreparedPosition, { kind: 'prepared' }>
type Ready<P> = Readonly<{
  ports: Ports<P>
  prepared: Prepared
  placed: ProgramParent<P> & Readonly<{ ordinal: number; target: ToolInvokeRequest }>
  at: Readonly<{
    principal: P
    tenant: ProgramParent<P>['tenant']
    call: ProgramParent<P>['call']
  }> &
    Readonly<{ ordinal: number }>
}>

type Missing = Readonly<{ missing: string }>
function portsOf<P>(input: LocalProgramCallsInput<P>): Ports<P> | Missing {
  const source = input.source()
  const runtime = input.runtime()
  const children = input.children()
  const admission = input.admission()
  if (source === undefined) return { missing: 'the source of the calls is away' }
  if (runtime === undefined) return { missing: 'the tools are away' }
  if (children === undefined) return { missing: 'the record of its calls is away' }
  if (admission === undefined) return { missing: 'nobody can say what is allowed' }
  return { source, runtime, children, admission }
}

async function chosen<P>(
  run: Running<P>,
  ordinal: number,
  entry: string,
  argumentsValue: JsonValue,
): Promise<Ready<P> | ProgramCallAnswer> {
  const { input, parent } = run
  const ports = portsOf(input)
  if ('missing' in ports) return absent(entry, ports.missing)
  if (argumentsValue.kind !== 'object')
    return neverReachedItsTool(entry, {
      kind: 'invalid',
      problems: [
        {
          at: 'the argument',
          got: argumentsValue.kind,
          takes: `it takes one object with the fields by name, as in ${entry}({ ... })`,
        },
      ],
    })
  const target = await input.prepareTarget(parent, {
    ...targetOf(entry),
    arguments: argumentsValue,
  })
  if ('failure' in target)
    return ['unavailable', 'commit-unknown'].includes(target.failure.kind)
      ? refusal(entry, target.failure)
      : neverReachedItsTool(entry, {
          kind: 'closed',
          why: 'it is not a function this program can call',
          instead: `Tools inspect with name "${targetOf(entry).name}" shows the functions of a tool`,
        })
  const placed = { ...parent, ordinal, target: target.ok }
  const prepared = await ports.source.prepare(placed)
  if (prepared.kind === 'association-unknown')
    return absent(entry, 'the call of the program itself is not found')
  if (prepared.kind === 'rejected') return refusal(entry, prepared.failure)
  const valid = await input.checkArguments(parent, prepared.request)
  if (valid.kind === 'unavailable') return absent(entry, 'its arguments cannot be checked')
  if (valid.kind === 'invalid') return failed('invalid', 'none', valid.reason)
  const { principal, tenant, call } = parent
  return { ports, prepared, placed, at: { principal, tenant, call, ordinal } }
}

/** Registers the position, asks, and hands it off; an answer here means the call is not made. */
async function released<P>(
  run: Running<P>,
  entry: string,
  ready: Ready<P>,
): Promise<ProgramPosition | ProgramCallAnswer> {
  const { ports, prepared, at } = ready
  const { children } = ports
  const { child, admission, target } = prepared
  const registered = await children.register({ ...at, child, admission, target })
  if ('failure' in registered) return refusal(entry, registered.failure)
  if (registered.ok.state !== 'registered') return registered.ok
  const verdict = await admitted(run, ports.admission, at.ordinal, prepared.request, () =>
    children.asking(at),
  )
  if (verdict === null)
    return failed(
      'interrupted',
      'none',
      'The program ended before this call was allowed, so it was not made.',
    )
  if (verdict.kind === 'denied' || verdict.releaseTarget !== prepared.request.releaseTarget) {
    const moved = verdict.kind !== 'denied'
    const exclusion = moved
      ? ({ kind: 'unavailable', reason: MOVED.why } as const)
      : ({ kind: 'denied', reason: verdict.reason } as const)
    const excluded = await children.exclude({ ...at, exclusion })
    if ('failure' in excluded) return refusal(entry, excluded.failure)
    return moved ? neverReachedItsTool(entry, MOVED) : denied(entry, verdict.reason)
  }
  const handed = await children.handOff(at)
  return 'failure' in handed ? refusal(entry, handed.failure) : handed.ok
}

/** A call the ledger did not accept: excluded under its own identity, or null when it runs after all. */
async function unaccepted<P>(
  entry: string,
  ready: Ready<P>,
  outcome: Exclude<ToolInvokeOutcome, { kind: 'accepted' }>,
): Promise<ProgramCallAnswer | null> {
  const rejected = outcome.kind === 'rejected' ? outcome.failure : null
  const reason = rejected?.kind ?? outcome.kind
  const exclusion = { kind: 'not-accepted', reason } as const
  const excluded = await ready.ports.children.exclude({ ...ready.at, exclusion })
  if ('failure' in excluded)
    return excluded.failure.kind === 'invalid'
      ? null
      : neverReachedItsTool(entry, { kind: 'unknown', what: 'the call was made', look: null })
  return rejected === null
    ? neverReachedItsTool(entry, { kind: 'fault', what: 'the call was not taken', effect: 'none' })
    : refusal(entry, rejected)
}

/** TL-65, TL-68: the fixed order of one position. Nothing is left behind before it is registered. */
async function place<P>(
  run: Running<P>,
  ordinal: number,
  entry: string,
  argumentsValue: JsonValue,
): Promise<ProgramCallAnswer> {
  const ready = await chosen(run, ordinal, entry, argumentsValue)
  if ('kind' in ready) return ready
  const position = await released(run, entry, ready)
  if ('kind' in position) return position
  if (position.state === 'excluded')
    return position.exclusion.kind === 'denied'
      ? denied(entry, position.exclusion.reason)
      : failed(
          EXCLUSIONS[position.exclusion.kind],
          'none',
          `The call was not made: ${position.exclusion.reason}.`,
        )
  const { source, runtime } = ready.ports
  const arrival = source.arrivals.wait(run.parent.tenant, ready.prepared.consumer, run.signal)
  const outcome = await runtime.invoke(ready.placed)
  const refused = outcome.kind === 'accepted' ? null : await unaccepted(entry, ready, outcome)
  if (refused !== null) return refused
  const arrived = await arrival
  return arrived === null
    ? failed(
        'interrupted',
        'unknown',
        `The program ended before this call gave a result. ${EFFECT_WORDS.unknown}`,
      )
    : programAnswerOf(ready.prepared.request, arrived)
}

type Calls = Map<number, Readonly<{ digest: string; answer: Promise<ProgramCallAnswer> }>>

async function excludeUnreleased<P>(
  children: ToolChildren<P>,
  access: CallAccess<P>,
  table: ProgramTable,
) {
  const exclusion = { kind: 'unavailable', reason: 'The call was never released.' } as const
  for (const { ordinal, state } of table.positions)
    if (state === 'registered') await children.exclude({ ...access, ordinal, exclusion })
}

/** TL-67: closes registration, lets every position already made run on, and gives the table. */
async function settle<P>(run: Running<P>, calls: Calls): Reply<ProgramTable> {
  const children = run.input.children()
  const { principal, tenant, call } = run.parent
  const access = { principal, tenant, call }
  if (children === undefined) return fail(ended('The position table is absent.'))
  let table = await children.seal(access)
  const open = () => 'ok' in table && !isProgramSettled(table.ok) && !run.signal.aborted
  while (open()) {
    const before = calls.size
    await Promise.allSettled([...calls.values()].map(one => one.answer))
    table = await children.table(access)
    if (!open() || calls.size !== before || 'failure' in table) continue
    await excludeUnreleased(children, access, table.ok)
    await run.pause()
  }
  return table
}

/** TL-69: the program failed. The table is closed for every call, each is asked to stop once. */
async function abandon<P>(run: Running<P>): Reply<ProgramTable> {
  const children = run.input.children()
  const { principal, tenant, call } = run.parent
  const access = { principal, tenant, call }
  if (children === undefined) return fail(ended('The position table is absent.'))
  const closed = await children.close({ ...access, reach: 'all', cause: 'failed' })
  return 'failure' in closed ? closed : children.dispose(access)
}

const ended = (diagnostic: string) =>
  ({ kind: 'unavailable', dependency: 'program-calls', diagnostic }) as const

function pauseOf(signal: AbortSignal, ms: number, capMs: number) {
  return (times = 1) =>
    new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, Math.min(ms * 2 ** (times - 1), capMs))
      signal.addEventListener('abort', done, { once: true })
    })
}

export function createLocalProgramCalls<P>(input: LocalProgramCallsInput<P>): LocalProgramCalls<P> {
  if (!Number.isSafeInteger(input.retryMs) || input.retryMs <= 0)
    throw new TypeError('retryMs: range')
  return {
    bind(parent, scope) {
      const lifetime = new AbortController()
      const { signal } = lifetime
      const stop = () => lifetime.abort()
      scope.context.signal.addEventListener('abort', stop, { once: true })
      if (scope.context.signal.aborted) stop()
      let relation = acceptedRelation(parent.request)
      const run: Running<P> = {
        input,
        parent,
        relation: {
          now: () => relation,
          moved() {
            relation = 'background'
          },
        },
        signal,
        pause: pauseOf(signal, input.retryMs, input.retryCapMs ?? input.retryMs),
      }
      const calls: Calls = new Map()
      const table = async (): Reply<ProgramTable> => {
        const { principal, tenant, call } = parent
        const children = input.children()
        return children === undefined
          ? fail(ended('The position table is absent.'))
          : children.table({ principal, tenant, call })
      }
      const value: ProgramTools = {
        functions: names =>
          signal.aborted
            ? Promise.resolve(fail(ended('The program has ended.')))
            : input.functions(parent, names),
        call(asked) {
          const digest = canonicalDigest([asked.entry, asked.arguments])
          const known = calls.get(asked.ordinal)
          if (known !== undefined)
            return known.digest === digest
              ? known.answer
              : Promise.resolve(
                  neverReachedItsTool(asked.entry, {
                    kind: 'fault',
                    what: 'this call has the number of another call of the program',
                    effect: 'none',
                  }),
                )
          if (signal.aborted)
            return Promise.resolve(
              failed('interrupted', 'none', 'The program has ended, so the call was not made.'),
            )
          const answer = place(run, asked.ordinal, asked.entry, asked.arguments).catch(() =>
            neverReachedItsTool(asked.entry, {
              kind: 'unknown',
              what: 'the call was made',
              look: null,
            }),
          )
          calls.set(asked.ordinal, { digest, answer })
          return answer
        },
        settle: () => settle(run, calls),
        table,
        abandon: () => abandon(run),
      }
      return attachProgramTools(scope, {
        value,
        close: async () => {
          stop()
          scope.context.signal.removeEventListener('abort', stop)
        },
      })
    },
  }
}

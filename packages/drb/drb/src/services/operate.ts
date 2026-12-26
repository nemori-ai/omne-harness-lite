import type { Outcome, DoInput, Done } from '@omne-harness/drb-contract'
import {
  admit,
  canonicalIntent,
  memberAt,
  refusal,
  standingOf,
  type Actor,
  type Asker,
  type Bound,
  type Calling,
  type Json,
  type MemberPath,
  type OperationSource,
  type OperationSpec,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, UNKNOWN } from '../outcome.ts'
import { pathOf } from './address.ts'
import { liveOf, NO_PORT, type DrbDependencies } from './context.ts'

const UNNAMED = refusal(
  'invalid-operation',
  'an operation is written <member>.<operation>',
  'show lists the members and what each can do',
)

function split(operation: string): Readonly<{ members: readonly string[]; name: string }> | null {
  const dot = operation.lastIndexOf('.')
  if (dot <= 0 || dot === operation.length - 1) return null
  const members = operation.slice(0, dot).split('/')
  return members.some(each => each === '') ? null : { members, name: operation.slice(dot + 1) }
}

const NOT_BOUND =
  'give what this operation takes, as show lists its parameters, and stay within what this member covers'
const unknownMember = (reason: string) => refused(refusal('unknown-member', reason, UNNAMED.next))
const REQUEST_REQUIRED = refusal(
  'request-required',
  'this operation has an effect outside: it takes a request key',
  'give request: your own id of this one act, the same again when you ask what became of it',
)
const NOT_MADE = refusal(
  'not-made',
  'the call of this request was not made',
  'use a new request key to do it',
)

type Live = Extract<Awaited<ReturnType<typeof liveOf>>, { kind: 'done' }>['value']
type Ready = Extract<Bound, { ok: true }>
type Aimed = Readonly<{
  kind: 'aimed'
  path: MemberPath
  name: string
  target: OperationSpec['target']
  arguments: Ready['arguments']
  request?: string
}>
type Waiting = Readonly<{
  kind: 'waiting'
  path: MemberPath
  name: string
  target: OperationSpec['target']
  source: OperationSource
  bind(given: Json): Promise<Bound>
}>
const unbound = (reason: string) => refused(refusal('out-of-scope', reason, NOT_BOUND))
/** The operation it waits on was done and gave nothing to take the input from: it failed, or the call was a person's own, which gets only what is shown. */
const noValue = (operation: string, answered: Done) => ({
  ...refusal(
    'source-gave-no-value',
    `${operation} was done and gave no value to take the input from`,
    'detail shows what it answered; a call a person makes gets only what is shown, so give the content itself',
  ),
  detail: { answered: answered.result },
})
type Head = Omit<Aimed, 'kind' | 'arguments' | 'request'>
const aimedAt = (head: Head, bound: Ready): Aimed => ({
  kind: 'aimed',
  ...head,
  arguments: bound.arguments,
  ...(bound.request === undefined ? {} : { request: bound.request }),
})
async function resolveBound(ask: () => Bound | Promise<Bound>): Promise<Ready | Outcome<never>> {
  try {
    const bound = await Promise.resolve(ask())
    if (bound?.ok === true) return bound
    if (bound?.ok === false) return unbound(bound.reason)
  } catch {
    return unavailable('operation bind failed')
  }
  return unavailable('operation bind answered out of shape')
}

async function boundOf(
  spec: OperationSpec,
  head: Head,
  input: Json,
  scope: Json | undefined,
): Promise<Aimed | Waiting | Outcome<never>> {
  let source: OperationSource | null
  try {
    source = (await Promise.resolve(spec.source?.(input))) ?? null
  } catch {
    return unavailable('operation source failed')
  }
  if (source !== null)
    return {
      kind: 'waiting',
      ...head,
      source,
      bind: given => Promise.resolve(spec.bind(input, scope, given)),
    }
  const bound = await resolveBound(() => spec.bind(input, scope))
  return 'ok' in bound ? aimedAt(head, bound) : bound
}

/** The operation the input names, bound to the scope of its member; a refusal when it names none or goes outside. */
async function aim(live: Live, input: DoInput): Promise<Aimed | Waiting | Outcome<never>> {
  const named = split(input.operation)
  if (named === null) return refused(UNNAMED)
  const path = pathOf(live.tenant, input.drb, named.members)
  if (typeof path === 'string') return unknownMember(path)
  const leaf = memberAt(live.tenant, input.drb, path)
  if (leaf === null) return unknownMember('that member is not reachable now')
  const offered = await live.asking.operations(leaf.member)
  if (offered.state === 'unsupported')
    return refused(refusal('unsupported', offered.reason, UNNAMED.next))
  const spec = offered.value.find(each => each.name === named.name)
  if (spec === undefined) {
    const reason = `this member has no operation "${named.name}"`
    return refused(refusal('unknown-operation', reason, UNNAMED.next))
  }
  if (spec.effect === 'external' && input.request === null) return refused(REQUEST_REQUIRED)
  const head = { path, name: named.name, target: spec.target }
  return boundOf(spec, head, input.input, leaf.member.ref.scope)
}

type Calls = NonNullable<ReturnType<DrbDependencies['ports']>['programCalls']>

/** What became of the call a request made before: asked of the call itself, never made again. */
async function recalled(
  calls: Calls | undefined,
  asker: Asker,
  call: string | null,
): Promise<Outcome<Done>> {
  if (call === null) return UNKNOWN
  if (call === 'none') return refused(NOT_MADE)
  if (calls === undefined) return UNKNOWN
  const outcome = await calls.outcome(asker, call)
  return outcome.kind === 'read' ? done({ call, result: outcome.value, recalled: true }) : UNKNOWN
}

type Note = (what: Parameters<DrbDependencies['store']['note']>[1]['what']) => Promise<unknown>

type Made = Readonly<{ outcome: Outcome<Done>; value: Json | null }>
const only = (outcome: Outcome<Done>): Made => ({ outcome, value: null })

/** Calls the target once and records which call it was, or that none was made and why. `value` is what the target gave a program, for an operation that waits on it. */
async function callOnce(call: Calling, aimed: Aimed, of: number, note: Note): Promise<Made> {
  let noted: string | null = null
  const noteCall = async (made: string) => {
    if (noted !== null) return
    noted = made
    await note({ kind: 'call', of, call: made })
  }
  const called = await call(aimed.target, aimed.arguments, noteCall).catch(() => undefined)
  if (called === undefined) return only(UNKNOWN)
  if (called.kind === 'called') {
    await noteCall(called.call)
    return {
      outcome: done({ call: called.call, result: called.result, recalled: false }),
      value: called.value ?? null,
    }
  }
  if (called.kind === 'unknown') {
    if (called.call !== null) await noteCall(called.call)
    return only(UNKNOWN)
  }
  await note({ kind: 'no-call', of, reason: called.reason })
  if (called.kind === 'unavailable') return only(unavailable(called.reason))
  const next = called.next ?? 'The gate of that tool decides this, not the DRB'
  return only(refused(refusal('refused-by-tool', called.reason, next)))
}

async function givenTo(
  bind: Waiting['bind'],
  operation: string,
  read: Made,
): Promise<Ready | Outcome<Done>> {
  if (read.outcome.kind !== 'done') return read.outcome
  if (read.value === null) return refused(noValue(operation, read.outcome.value))
  return resolveBound(() => bind(read.value))
}

/** Does one operation of a member through a DRB: it is recorded first, then the target tool is called once in the caller's name. */
export function createOperate(deps: DrbDependencies) {
  const { store, clock } = deps

  async function made(
    asker: Asker,
    by: Actor,
    input: DoInput,
    aimed: Aimed,
    call: Calling,
  ): Promise<Made> {
    const own = input.request === null ? aimed.request : undefined
    const recorded = await store.operation(asker.tenant, {
      drb: input.drb,
      member: aimed.path,
      operation: aimed.name,
      request: input.request ?? own ?? null,
      intent: canonicalIntent([aimed.path, aimed.name, own ?? input.input]),
      by,
      at: clock.now(),
    })
    if (recorded.kind !== 'committed') return only(uncommitted(recorded))
    if (recorded.value.kind === 'refused') return only(refused(recorded.value.refusal))
    if (recorded.value.kind === 'recalled')
      return only(await recalled(deps.ports().programCalls, asker, recorded.value.call))
    const note: Note = what =>
      store.note(asker.tenant, { drb: input.drb, by, at: clock.now(), what })
    return callOnce(call, aimed, recorded.value.seq, note)
  }

  function ownCalling(asker: Asker, drb: DoInput['drb']): Calling | undefined {
    const { programCalls } = deps.ports()
    if (programCalls === undefined) return undefined
    return (target, args, accepted) =>
      programCalls.call(asker, target, args, {
        drb,
        ...(accepted === undefined ? {} : { accepted }),
      })
  }

  /** One operation; one that waits on another of the same DRB has that one done first, as an operation of its own. */
  async function run(
    asker: Asker,
    by: Actor,
    input: DoInput,
    calling: Calling | undefined,
    nested: boolean,
  ): Promise<Made> {
    if (split(input.operation) === null) return only(refused(UNNAMED))
    const live = await liveOf(deps, asker, [input.drb])
    if (live.kind !== 'done') return only(live)
    const admission = admit('work', standingOf(live.value.tenant.get(input.drb)))
    if (admission.kind === 'refused') return only(refused(admission.refusal))
    const aimed = await aim(live.value, input)
    if (aimed.kind !== 'aimed' && aimed.kind !== 'waiting') return only(aimed)
    const call = calling ?? ownCalling(asker, input.drb)
    if (call === undefined) return only(unavailable(NO_PORT('program-calls')))
    if (aimed.kind === 'aimed') return made(asker, by, input, aimed, call)
    if (nested) return only(unbound('what it takes its input from needs a step of its own'))
    const { source, bind, ...head } = aimed
    const operation = `${source.member}.${source.operation}`
    const first = { drb: input.drb, operation, input: source.input, request: null }
    const read = await run(asker, by, first, calling, true)
    const bound = await givenTo(bind, operation, read)
    return 'ok' in bound ? made(asker, by, input, aimedAt(head, bound), call) : only(bound)
  }

  return {
    do: async (
      asker: Asker,
      by: Actor,
      input: DoInput,
      calling?: Calling,
    ): Promise<Outcome<Done>> => (await run(asker, by, input, calling, false)).outcome,
  }
}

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
  type DrbId,
  type Member,
  type MemberId,
  type MemberPath,
  type OperationSpec,
  type Tenant,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, UNKNOWN } from '../outcome.ts'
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

/** The path of ids the names lead to, each name the id of a member or the name of the role of exactly one. */
function pathOf(tenant: Tenant, from: DrbId, names: readonly string[]): MemberPath | string {
  const path: MemberId[] = []
  let within = from
  for (const name of names) {
    const members = tenant.get(within)?.definition.members ?? []
    const hits = members.filter((each: Member) => each.id === name || each.role.name === name)
    if (hits.length !== 1)
      return hits.length === 0 ? `no member "${name}"` : `"${name}" names several members`
    path.push(hits[0]!.id)
    within = hits[0]!.ref.identity as DrbId
  }
  return path
}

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
type Aimed = Readonly<{
  kind: 'aimed'
  path: MemberPath
  name: string
  target: OperationSpec['target']
  arguments: Extract<Bound, { ok: true }>['arguments']
}>

/** The operation the input names, bound to the scope of its member; a refusal when it names none or goes outside. */
async function aim(live: Live, input: DoInput): Promise<Aimed | Outcome<never>> {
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
  const bound = spec.bind(input.input, leaf.member.ref.scope)
  if (!bound.ok)
    return refused(refusal('out-of-scope', bound.reason, 'stay within what this member covers'))
  return { kind: 'aimed', path, name: named.name, target: spec.target, arguments: bound.arguments }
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

/** Calls the target once and records which call it was, or that none was made and why. */
async function callOnce(
  call: Calling,
  aimed: Aimed,
  of: number,
  note: Note,
): Promise<Outcome<Done>> {
  let noted: string | null = null
  const noteCall = async (made: string) => {
    if (noted !== null) return
    noted = made
    await note({ kind: 'call', of, call: made })
  }
  const called = await call(aimed.target, aimed.arguments, noteCall).catch(() => undefined)
  if (called === undefined) return UNKNOWN
  if (called.kind === 'called') {
    await noteCall(called.call)
    return done({ call: called.call, result: called.result, recalled: false })
  }
  if (called.kind === 'unknown') {
    if (called.call !== null) await noteCall(called.call)
    return UNKNOWN
  }
  await note({ kind: 'no-call', of, reason: called.reason })
  if (called.kind === 'unavailable') return unavailable(called.reason)
  return refused(
    refusal('refused-by-tool', called.reason, 'the gate of the tool itself decides this'),
  )
}

/** Does one operation of a member through a DRB: it is recorded first, then the target tool is called once in the caller's name. */
export function createOperate(deps: DrbDependencies) {
  const { store, clock } = deps
  return {
    async do(asker: Asker, by: Actor, input: DoInput, calling?: Calling): Promise<Outcome<Done>> {
      if (split(input.operation) === null) return refused(UNNAMED)
      const live = await liveOf(deps, asker)
      if (live.kind !== 'done') return live
      const admission = admit('work', standingOf(live.value.tenant.get(input.drb)))
      if (admission.kind === 'refused') return refused(admission.refusal)
      const aimed = await aim(live.value, input)
      if (aimed.kind !== 'aimed') return aimed
      const { programCalls } = deps.ports()
      const call: Calling | undefined =
        calling ??
        (programCalls &&
          ((target, args, accepted) =>
            programCalls.call(asker, target, args, {
              drb: input.drb,
              ...(accepted === undefined ? {} : { accepted }),
            })))
      if (call === undefined) return unavailable(NO_PORT('program-calls'))
      const recorded = await store.operation(asker.tenant, {
        drb: input.drb,
        member: aimed.path,
        operation: aimed.name,
        request: input.request,
        intent: canonicalIntent([aimed.path, aimed.name, input.input]),
        by,
        at: clock.now(),
      })
      if (recorded.kind !== 'committed') return uncommitted(recorded)
      if (recorded.value.kind === 'refused') return refused(recorded.value.refusal)
      if (recorded.value.kind === 'recalled')
        return recalled(programCalls, asker, recorded.value.call)
      const note: Note = what =>
        store.note(asker.tenant, { drb: input.drb, by, at: clock.now(), what })
      return callOnce(call, aimed, recorded.value.seq, note)
    },
  }
}

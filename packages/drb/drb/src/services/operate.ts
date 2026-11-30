import {
  canonicalIntent,
  memberAt,
  refusal,
  type Actor,
  type Asker,
  type DrbId,
  type Json,
  type Member,
  type MemberId,
  type MemberPath,
  type Tenant,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, UNKNOWN, type Outcome } from '../outcome.ts'
import { liveOf, NO_PORT, type DrbDependencies } from './context.ts'

export type DoInput = Readonly<{
  drb: DrbId
  /** `<member>.<operation>`; nested: `<member>/<member>.<operation>`. A member is named by its id or by the name of its role. */
  operation: string
  input: Json
  request: string | null
}>
export type Done = Readonly<{ call: string | null; result: Json; recalled: boolean }>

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

/** Does one operation of a member through a DRB: it is recorded first, then the target tool is called once in the caller's name. */
export function createOperate(deps: DrbDependencies) {
  const { store, clock } = deps
  return {
    async do(asker: Asker, by: Actor, input: DoInput): Promise<Outcome<Done>> {
      const named = split(input.operation)
      if (named === null) return refused(UNNAMED)
      const live = await liveOf(deps, asker)
      if (live.kind !== 'done') return live
      const path = pathOf(live.value.tenant, input.drb, named.members)
      const leaf = typeof path === 'string' ? null : memberAt(live.value.tenant, input.drb, path)
      if (typeof path === 'string' || leaf === null)
        return refused(
          refusal(
            'unknown-member',
            typeof path === 'string' ? path : 'that member is not reachable now',
            UNNAMED.next,
          ),
        )
      const offered = await live.value.asking.operations(leaf.member)
      if (offered.state === 'unsupported')
        return refused(refusal('unsupported', offered.reason, UNNAMED.next))
      const spec = offered.value.find(each => each.name === named.name)
      if (spec === undefined)
        return refused(
          refusal(
            'unknown-operation',
            `this member has no operation "${named.name}"`,
            UNNAMED.next,
          ),
        )
      if (spec.effect === 'external' && input.request === null)
        return refused(
          refusal(
            'request-required',
            'this operation has an effect outside: it takes a request key',
            'give request: your own id of this one act, the same again when you ask what became of it',
          ),
        )
      const bound = spec.bind(input.input, leaf.member.ref.scope)
      if (!bound.ok)
        return refused(refusal('out-of-scope', bound.reason, 'stay within what this member covers'))
      const { programCalls } = deps.ports()
      if (programCalls === undefined) return unavailable(NO_PORT('program-calls'))
      const intent = canonicalIntent([path, named.name, input.input])
      const recorded = await store.operation(asker.tenant, {
        drb: input.drb,
        member: path,
        operation: named.name,
        request: input.request,
        intent,
        by,
        at: clock.now(),
      })
      if (recorded.kind !== 'committed') return uncommitted(recorded)
      if (recorded.value.kind === 'refused') return refused(recorded.value.refusal)
      if (recorded.value.kind === 'recalled') {
        const { call } = recorded.value
        if (call === null) return UNKNOWN
        if (call === 'none')
          return refused(
            refusal(
              'not-made',
              'the call of this request was not made',
              'use a new request key to do it',
            ),
          )
        const outcome = await programCalls.outcome(asker, call)
        return outcome.kind === 'read'
          ? done({ call, result: outcome.value, recalled: true })
          : UNKNOWN
      }
      const of = recorded.value.seq
      const note = (what: Parameters<typeof store.note>[1]['what']) =>
        store.note(asker.tenant, { drb: input.drb, by, at: clock.now(), what })
      const called = await programCalls
        .call(asker, spec.target, bound.arguments)
        .catch(() => undefined)
      if (called === undefined) return UNKNOWN
      if (called.kind === 'called') {
        await note({ kind: 'call', of, call: called.call })
        return done({ call: called.call, result: called.result, recalled: false })
      }
      if (called.kind === 'unknown') {
        if (called.call !== null) await note({ kind: 'call', of, call: called.call })
        return UNKNOWN
      }
      await note({ kind: 'no-call', of, reason: called.reason })
      return called.kind === 'unavailable'
        ? unavailable(called.reason)
        : refused(
            refusal('refused-by-tool', called.reason, 'the gate of the tool itself decides this'),
          )
    },
  }
}

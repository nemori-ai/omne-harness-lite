import {
  findEventType,
  parseWith,
  scopeClosingSchema,
  scopePruneSchema,
  type BoxedLevel,
  type CallContext,
  type EventTypeName,
  type ClosedScope,
  type Level,
  type NotificationSending,
  type SourceName,
} from '@omne-harness/notification-contract'
import { ask } from './ports.ts'
import { notWritten, UNAVAILABLE } from './not-written.ts'
import type { SendingDependencies } from './sending.ts'

const refuse = <const R>(reason: R) => ({ kind: 'refused', reason }) as const
/** A closing notice is owed: a type that defaults to `off` still gives a weak one. */
const owed = (level: Level): BoxedLevel => (level === 'off' ? 'weak' : level)

type Closable =
  | Readonly<{ levels: ClosedScope['levels']; type: EventTypeName }>
  | 'not-closable'
  | null

/** The closing type of a source that closes scopes. Null: the source cannot be read now. */
function closableOf(deps: SendingDependencies, ctx: CallContext, source: SourceName): Closable {
  try {
    const found = deps.sources.lookup(source, ctx.tenant)
    if (found.kind !== 'registered') return null
    const { scopes } = found.declaration
    const type = scopes === undefined ? null : findEventType(found.declaration, scopes.closing)
    if (type === null) return 'not-closable'
    const { person, agent } = type.defaults
    return { levels: { person: owed(person), agent: owed(agent) }, type: type.name }
  } catch {
    return null
  }
}

async function permitted(deps: SendingDependencies, ctx: CallContext, source: SourceName) {
  const answer = await ask(deps.authority, ctx, { kind: 'send-as', source })
  if (answer === 'denied') return refuse('not-permitted')
  return answer === 'unavailable' ? UNAVAILABLE : null
}

/** The two acts a source does on its scopes, beside its sends. */
export function scopeActs(
  deps: SendingDependencies,
): Pick<NotificationSending, 'closeScope' | 'prune'> {
  return {
    async closeScope(ctx, input) {
      const parsed = parseWith(scopeClosingSchema, input)
      if ('refused' in parsed) return refuse(parsed.refused)
      const { identity, scope, at, content } = parsed.ok
      if (identity.tenant !== ctx.tenant) return refuse('not-permitted')
      const blocked = await permitted(deps, ctx, identity.source)
      if (blocked !== null) return blocked
      const closable = closableOf(deps, ctx, identity.source)
      if (closable === null) return UNAVAILABLE
      if (closable === 'not-closable') return refuse('not-closable')
      const facts = {
        type: closable.type,
        subject: scope,
        at,
        content,
        replaceKey: null,
        renotify: false,
        named: [],
        origin: null,
      }
      const command = {
        request: { identity, event: facts },
        levels: closable.levels,
        defaults: deps.defaults,
        now: deps.clock.now(),
      }
      const answer = await deps.store.closeScope(ctx.tenant, command)
      if (answer.kind === 'rolled-back') return notWritten(answer)
      if (answer.kind === 'unknown') return { kind: 'unknown' }
      const result = answer.value
      if (result.kind === 'conflict') return refuse('conflict')
      if (result.kind === 'closed') deps.accepted?.(ctx.tenant)
      const { event, recipients } = result
      return { kind: 'done', recalled: result.kind === 'recalled', value: { event, recipients } }
    },

    async prune(ctx, input) {
      const parsed = parseWith(scopePruneSchema, input)
      if ('refused' in parsed) return refuse(parsed.refused)
      const blocked = await permitted(deps, ctx, parsed.ok.source)
      if (blocked !== null) return blocked
      const answer = await deps.store.prune(ctx.tenant, parsed.ok)
      if (answer.kind === 'rolled-back') return notWritten(answer)
      if (answer.kind === 'unknown') return { kind: 'unknown' }
      return { kind: 'done', recalled: answer.value === 0, value: null }
    },
  }
}

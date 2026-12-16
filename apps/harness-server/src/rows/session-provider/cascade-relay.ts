import type { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import type { CascadeRelay } from '@omne-harness/session'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import {
  createSessionCalls,
  localityKey,
  type Locality,
  type SessionCalls,
  type SlotAccess,
} from '../../locality/index.ts'

/** The topic the process that holds a child session takes the controls of a cascade on. */
export const SESSION_CASCADE_TOPIC = 'session.cascade'

type Control = Parameters<CascadeRelay<unknown>['control']>[0]
type Controlled = NonNullable<Awaited<ReturnType<CascadeRelay<unknown>['control']>>>

const OWNER = '@omne-harness/session-provider'

const isOutcome = (value: unknown): value is Controlled =>
  typeof value === 'object' && value !== null && ('ok' in value || 'failure' in value)

/** The control as the process that holds the child makes it; a control whose fate is not known is unknown, made again under the same operation. */
export function cascadeRelayOver(
  calls: () => SessionCalls<'control'> | undefined,
): CascadeRelay<unknown> {
  return {
    async control(input: Control) {
      const through = calls()
      if (through === undefined) return undefined
      const said = await through.call('control', input as unknown as SlotAccess & Control)
      if (said.kind === 'answered' && isOutcome(said.answer)) return said.answer
      if (said.kind === 'unavailable')
        return { failure: { kind: 'unavailable', owner: OWNER, diagnostic: said.diagnostic } }
      return { failure: { kind: 'commit-unknown', operation: input.operation } }
    },
  }
}

/** Lays the calls a cascade sends to the process that holds a child, and answers those sent here. */
export function answerCascadeControls(ctx: Context): () => SessionCalls<'control'> | undefined {
  const held: { calls: SessionCalls<'control'> | undefined } = { calls: undefined }
  const maintainer = ctx.intercept(sessionKey, { caller: 'maintainer' })
  const away = (diagnostic: string) => ({
    failure: { kind: 'unavailable', owner: OWNER, diagnostic },
  })
  ctx.inject([localityKey], function sessionCascadeCalls(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const calls = createSessionCalls<'control'>({
        locality,
        topic: SESSION_CASCADE_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops: {
          control: async input => {
            const session = maintainer.get(sessionKey, false) as SessionService | undefined
            if (session === undefined) return away('Session is not here now')
            return session.work.control(input as never)
          },
        },
      })
      held.calls = calls
      return () => {
        if (held.calls === calls) held.calls = undefined
        calls.withdraw()
      }
    }, 'session-provider.cascade-calls')
  })
  return () => held.calls
}

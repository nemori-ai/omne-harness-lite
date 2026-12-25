import {
  decideMessage,
  messageRequestSchema,
  type Dispatching,
} from '@omne-harness/dispatch-contract'
import { INVALID, UNAVAILABLE, UNKNOWN, done, type Environment } from './answers.ts'
import { messageInputOf } from './identity.ts'

/** A message changes no dispatch: it is one input into the session of the receiver. */
export function createMessaging(env: Environment): Pick<Dispatching, 'message'> {
  const { sessions } = env
  return {
    async message(ctx, request) {
      const parsed = messageRequestSchema.safeParse(request)
      if (!parsed.success) return INVALID
      const blocked = await env.permit(ctx, 'message')
      if (blocked !== null) return blocked
      const { to, text, id, media = [] } = parsed.data
      const [receiver, sender] = await Promise.all([
        sessions.headRow(ctx.tenant, to),
        sessions.row(ctx.tenant, ctx.session),
      ])
      if (receiver.kind !== 'read' || sender.kind !== 'read') return UNAVAILABLE
      const decision = decideMessage({
        permitted: true,
        sender: ctx.session,
        to: receiver.value?.session ?? to,
        receiver: receiver.value,
      })
      if (decision.kind === 'refuse') return { kind: 'refused', reason: decision.reason }
      const input = messageInputOf(sender.value?.line ?? ctx.session, id)
      const from = { session: ctx.session, agent: sender.value?.agent ?? null }
      const source = 'dispatch.message' as const
      const carried = media.length === 0 ? {} : { media }
      const sent = await sessions.send(ctx.tenant, { to, input, source, text, from, ...carried })
      if (sent.kind === 'unknown') return UNKNOWN
      if (sent.kind === 'refused')
        return 'detail' in sent
          ? { kind: 'refused', reason: sent.reason, detail: sent.detail }
          : { kind: 'refused', reason: sent.reason }
      return done({ to: sent.to, input })
    },
  }
}

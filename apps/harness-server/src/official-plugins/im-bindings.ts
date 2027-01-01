import type { Context } from '@deepseek-ai/cordis'
import { outsideAccountsKey } from '@omne-harness/identity/cordis'
import type { ImHost } from '@omne-harness/im-plugin/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'

const AWAY = { kind: 'unavailable' } as const

/** What the IM may ask of identity: take a code, whether an account is the person of a tenant, and which account that is. */
export const bindingsOf = (ctx: Context): ReturnType<ImHost['bindings']> => {
  const outside = () => ctx.get(outsideAccountsKey)
  return {
    async bind(sent) {
      const answer = await outside()?.complete(sent)
      return answer === undefined || answer.kind === 'basis-unavailable'
        ? 'unavailable'
        : answer.kind
    },
    async spoil(code) {
      const answer = await outside()?.spoil({ code })
      if (answer === undefined || answer.kind === 'basis-unavailable') return 'unavailable'
      return answer.kind === 'spoiled' ? 'spoiled' : 'no-code'
    },
    async isOf(tenant, who) {
      const known = await outside()?.recognize(who)
      if (known === undefined || known.kind === 'basis-unavailable') return AWAY
      if (known.kind === 'not-bound') return { kind: 'read', value: false }
      const text = tenantCodec.encode(known.tenant)
      return { kind: 'read', value: text.ok && text.value === tenant }
    },
    async accountOf(tenant, platform) {
      const parsed = tenantCodec.parse(tenant)
      if (!parsed.ok) return { kind: 'read', value: null }
      const bound = await outside()?.accountOf({ tenant: parsed.value, platform })
      if (bound === undefined || bound.kind === 'basis-unavailable') return AWAY
      return { kind: 'read', value: bound.kind === 'bound' ? bound.account : null }
    },
  }
}

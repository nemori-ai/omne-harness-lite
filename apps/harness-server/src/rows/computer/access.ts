import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type { ComputerPrincipals, DesktopPeople, Reach } from '@omne-harness/computer-access'
import { OFFICIAL_SKILLS as COMPUTER_SKILLS } from '@omne-harness/computer-tools'
import { createComputerAccessPlugin } from '@omne-harness/computer-access/cordis'
import type { Answer } from '@omne-harness/computer-contract'
import type { DesktopCall } from '@omne-harness/computer-host-local'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { sessionInputSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import { COMPUTER_PRINCIPAL_KEY } from '../../entry/computer-principal.ts'
import { defineRow } from '../../row.ts'
import { COMPUTER_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { sessionScopesOf } from '../session-access/scope-places.ts'
import { bringOfficialSkills } from '../skills/official-skills.ts'
import { handOverCardsOf } from '../tool-hitl/hand-over-cards.ts'
import { computerInputSource, offerTelling } from './agent-notices.ts'
import { desktopHolderOf } from './holder.ts'
import { windowReturnAfterOf } from './tool-companion.ts'

function principalsOf(ctx: Context): ComputerPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const text = tenantCodec.encode(tenant)
      if (!text.ok) return { refused: 'denied' }
      const issued = await actForMember(login, text.value)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

function peopleOf(ctx: Context): DesktopPeople | undefined {
  const holder = desktopHolderOf(ctx)
  if (holder === undefined) return undefined
  const ask = async <T>(tenant: TenantId, call: DesktopCall): Promise<Reach<T>> => {
    const reply = await holder.ask(tenant, call)
    return reply.kind === 'answered'
      ? { kind: 'answered', answer: reply.answer as Answer<T> }
      : { kind: reply.kind }
  }
  return {
    keepOut: tenant => ask(tenant, { op: 'keep-out' }),
    waysOff: tenant => ask(tenant, { op: 'ways-off' }),
    reopen: (tenant, way, app) => ask(tenant, { op: 'reopen', way, app }),
    windows: tenant => ask(tenant, { op: 'person-desktop' }),
    take: (tenant, window, returnAfterMs) => ask(tenant, { op: 'take', window, returnAfterMs }),
    use: (tenant, window, batch) => ask(tenant, { op: 'use', window, batch }),
    lock: (tenant, at) => ask(tenant, { op: 'lock', at }),
    unlock: (tenant, at) => ask(tenant, { op: 'unlock', at }),
    giveBack: (tenant, window, did) => ask(tenant, { op: 'give-back', window, did }),
    replied: (tenant, at) => ask(tenant, { op: 'replied', ...at }),
    watch: (tenant, window, pixels) => ask(tenant, { op: 'watch', window, pixels }),
    sights: (tenant, watch) => ask(tenant, { op: 'sights', watch }),
    unwatch: (tenant, watch) => ask(tenant, { op: 'unwatch', watch }),
    subscribe(tenant, listener) {
      const text = tenantCodec.encode(tenant)
      return text.ok ? holder.subscribe(text.value, () => listener.changed()) : undefined
    },
    returnAfterMs: tenant => windowReturnAfterOf(ctx, tenant),
  }
}

const INJECTS = [accessRegistryKey, principalIssuerKey, COMPUTER_PRINCIPAL_KEY]
const plugin = createComputerAccessPlugin({
  principals: principalsOf,
  people: peopleOf,
  sessions: sessionScopesOf,
  cards: ctx => handOverCardsOf(ctx, 'computer-return'),
})

export const computerAccessRow = defineRow({
  row: 'computer-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: INJECTS,
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    ...plugin,
    inject: INJECTS,
    async apply(ctx: Context, config: unknown) {
      await bringOfficialSkills(ctx, 'computer-official-skills', COMPUTER_SKILLS)
      installRowGrant(ctx, COMPUTER_COMPONENT)
      ctx.inject([sessionInputSourcesKey], child => {
        child[sessionInputSourcesKey].register(computerInputSource(COMPUTER_COMPONENT))
      })
      offerTelling(ctx, ctx.get(COMPUTER_PRINCIPAL_KEY) as unknown)
      return plugin.apply(ctx, config)
    },
  },
})

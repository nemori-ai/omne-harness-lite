import type { Context } from '@deepseek-ai/cordis'
import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type {
  BrowserPeople,
  BrowserPrincipals,
  BrowserRemembered,
  BrowserSettings,
  BrowserSights,
} from '@omne-harness/browser-access'
import { createBrowserAccessPlugin } from '@omne-harness/browser-access/cordis'
import { personBrowser } from '@omne-harness/browser-host-local'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { sessionInputSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import { BROWSER_PRINCIPAL_KEY } from '../../entry/browser-principal.ts'
import { defineRow } from '../../row.ts'
import { OFFICIAL_SKILLS as BROWSER_SKILLS } from '@omne-harness/browser-tools'
import { bringOfficialSkills } from '../skills/official-skills.ts'
import { hostBrowserOffer, type HostedBrowser } from './browser.ts'
import { rememberedAtOf, rememberedSecrets, type RememberedSecrets } from './remembered-secrets.ts'
import { keptTenantIdentity, type KeptSites } from './tenant-identity.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { BROWSER_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { callClosingOf } from '../session-input-sources/close-call.ts'
import { agentNoticesOf, browserInputSource } from './agent-notices.ts'
import { handOverCardsOf } from '../tool-hitl/hand-over-cards.ts'
import { offerLapseSide } from './lapse.ts'
import { sessionScopesOf } from '../session-access/scope-places.ts'
import { browserChoicesOf } from './tool-bindings.ts'

/** A login that acts for a tenant is the person the tenant is. */
export function principalsFrom(
  actForMember: (login: LoginIdentity, tenant: string) => Promise<ActedFor>,
): BrowserPrincipals {
  return {
    async actingFor(login, tenant) {
      const text = tenantCodec.encode(tenant)
      if (!text.ok) return { refused: 'denied' }
      const issued = await actForMember(login, text.value)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

export type ActedFor =
  | Readonly<{ outcome: 'issued'; principal: Principal }>
  | Readonly<{ outcome: 'denied' | 'basis-unavailable' }>

const absent = () => Promise.resolve({ kind: 'absent' } as const)

/** A tree whose host offers no browser has no tab and its tabs never change; a login state it once kept can still go. */
export function noBrowserFrom(
  keptOf: (tenant: TenantId) => { clear(): Promise<'cleared' | 'unavailable'> },
): BrowserPeople {
  return {
    list: absent,
    open: absent,
    take: absent,
    lock: absent,
    close: absent,
    unlock: absent,
    giveBack: absent,
    replied: absent,
    heard: absent,
    use: absent,
    handFile: absent,
    answer: absent,
    async clearIdentity(tenant) {
      return { kind: 'answered', value: await keptOf(tenant).clear() }
    },
  }
}

const NO_SIGHTS: BrowserSights = {
  watch: () => undefined,
  subscribe: () => () => undefined,
}

export function peopleFrom(
  offer: HostedBrowser | undefined,
  none: () => BrowserPeople,
  seat: (seat: Extract<HostedBrowser, { seat: unknown }>['seat']) => BrowserPeople,
): BrowserPeople | undefined {
  if (offer === undefined) return undefined
  return offer === 'none' ? none() : seat(offer.seat)
}

export function rememberedFrom(
  of: (tenant: TenantId) => Pick<RememberedSecrets, 'entries' | 'replace' | 'remove'>,
  keptOf: (tenant: TenantId) => KeptSites,
): BrowserRemembered {
  return {
    list: tenant => of(tenant).entries(),
    sites: tenant => keptOf(tenant).sites(),
    replace: (tenant, site, name, value) => of(tenant).replace(site, name, value),
    remove: (tenant, site, name) => of(tenant).remove(site, name),
  }
}

export function sightsFrom(offer: HostedBrowser | undefined): BrowserSights | undefined {
  if (offer === undefined) return undefined
  if (offer === 'none') return NO_SIGHTS
  return {
    watch(tenant, ...input) {
      const text = tenantCodec.encode(tenant)
      return text.ok ? offer.watch(text.value, ...input) : undefined
    },
    subscribe(tenant, listener) {
      const text = tenantCodec.encode(tenant)
      return text.ok
        ? offer.changes.subscribe(text.value, () => listener.changed())
        : () => undefined
    },
  }
}

const custodyOf = (ctx: Context) => () => ctx.get(settingsSecretCustodyKey, false) ?? undefined

function principalsOf(ctx: Context): BrowserPrincipals {
  return principalsFrom(memberActingOfCall(ctx))
}

function identityOf(ctx: Context) {
  const logger = ctx.logger('browser-access')
  return (tenant: TenantId) =>
    keptTenantIdentity(custodyOf(ctx), tenant, line => logger.info('%s', line))
}

function peopleOf(ctx: Context): BrowserPeople | undefined {
  return peopleFrom(
    hostBrowserOffer(ctx),
    () => noBrowserFrom(identityOf(ctx)),
    seat => personBrowser(seat),
  )
}

function rememberedOf(ctx: Context): BrowserRemembered {
  return rememberedFrom(
    tenant => rememberedSecrets(custodyOf(ctx), tenant, rememberedAtOf(ctx)),
    identityOf(ctx),
  )
}

function settingsOf(ctx: Context): BrowserSettings {
  return {
    async of(tenant) {
      const chosen = await browserChoicesOf(ctx, tenant)
      if (chosen === undefined) throw new Error('the settings of the browser cannot be read')
      return chosen
    },
  }
}

const systemOf = (ctx: Context) => ctx.get(BROWSER_PRINCIPAL_KEY) as unknown

const plugin = createBrowserAccessPlugin({
  principals: principalsOf,
  scopes: sessionScopesOf,
  people: peopleOf,
  settings: settingsOf,
  notices: ctx => agentNoticesOf(ctx, systemOf(ctx)),
  cards: ctx => handOverCardsOf(ctx, 'browser-return'),
  remembered: rememberedOf,
  sights: ctx => sightsFrom(hostBrowserOffer(ctx)),
})

export const browserAccessRow = defineRow({
  row: 'browser-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey, BROWSER_PRINCIPAL_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    ...plugin,
    inject: [accessRegistryKey, principalIssuerKey, BROWSER_PRINCIPAL_KEY],
    async apply(ctx: Context, config: unknown) {
      await bringOfficialSkills(ctx, 'browser-official-skills', BROWSER_SKILLS)
      installRowGrant(ctx, BROWSER_COMPONENT)
      ctx.inject([sessionInputSourcesKey], child => {
        child[sessionInputSourcesKey].register(browserInputSource(BROWSER_COMPONENT))
      })
      offerLapseSide(ctx, {
        notices: agentNoticesOf(ctx, systemOf(ctx)),
        close: callClosingOf(ctx, 'nobody touched the tab for the time the tenant set'),
      })
      return plugin.apply(ctx, config)
    },
  },
})

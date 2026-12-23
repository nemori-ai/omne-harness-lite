import type { Context } from '@deepseek-ai/cordis'
import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type {
  BrowserChanges,
  BrowserPeople,
  BrowserPrincipals,
  BrowserRemembered,
  BrowserSurroundings,
  SessionScopes,
} from '@omne-harness/browser-access'
import { createBrowserAccessPlugin } from '@omne-harness/browser-access/cordis'
import { personBrowser } from '@omne-harness/browser-host-local'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { defineRow } from '../../row.ts'
import { OFFICIAL_SKILLS as BROWSER_SKILLS } from '@omne-harness/browser-tools'
import { bringOfficialSkills } from '../skills/official-skills.ts'
import { hostBrowserOffer, type HostedBrowser } from './browser.ts'
import { rememberedAtOf, rememberedSecrets, type RememberedSecrets } from './remembered-secrets.ts'
import { keptTenantIdentity, type KeptSites } from './tenant-identity.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { cardWaitsOf } from './tool-bindings.ts'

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

type ReadWork = (
  access: Readonly<{ principal: unknown; tenant: TenantId; session: SessionId }>,
) => Promise<
  | Readonly<{
      ok: Readonly<{ contextScopes?: readonly Readonly<{ scope: string; ended: string | null }>[] }>
    }>
  | Readonly<{ failure: Readonly<{ kind: string }> }>
  | undefined
>

/** The tabs of a session are in its latest scope; a session that never had one, or whose last one ended, has none. */
export function scopesFrom(readWork: ReadWork): SessionScopes {
  return {
    async scopeOf(principal, tenant, session) {
      const read = await readWork({ principal, tenant, session: session as SessionId })
      if (read === undefined) return { kind: 'unavailable' }
      if ('failure' in read)
        return { kind: read.failure.kind === 'denied' ? 'denied' : 'unavailable' }
      const binding = read.ok.contextScopes?.at(-1)
      if (binding === undefined || binding.ended !== null) return { kind: 'ended' }
      return { kind: 'scope', scope: binding.scope }
    },
  }
}

/** The front door takes calls only on the loopback address, so whoever asks is at this machine. */
export function surroundingsFrom(cardWaits: BrowserSurroundings['cardWaits']): BrowserSurroundings {
  return { present: () => 'yes', cardWaits }
}

const absent = () => Promise.resolve({ kind: 'absent' } as const)

/** A tree whose host offers no browser has no tab and its tabs never change; a login state it once kept can still go. */
export function noBrowserFrom(
  keptOf: (tenant: TenantId) => { clear(): Promise<'cleared' | 'unavailable'> },
): BrowserPeople {
  return {
    tabs: absent,
    show: absent,
    hide: absent,
    giveBack: absent,
    picture: absent,
    async clearIdentity(tenant) {
      return { kind: 'answered', value: await keptOf(tenant).clear() }
    },
  }
}

const NO_CHANGES: BrowserChanges = { subscribe: () => () => undefined }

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

export function changesFrom(offer: HostedBrowser | undefined): BrowserChanges | undefined {
  if (offer === undefined) return undefined
  if (offer === 'none') return NO_CHANGES
  return {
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

function scopesOf(ctx: Context): SessionScopes {
  return scopesFrom(sessionWorkReaderOf(ctx) as never)
}

function surroundingsOf(ctx: Context): BrowserSurroundings {
  return surroundingsFrom(cardWaitsOf(ctx) as never)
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

function changesOf(ctx: Context): BrowserChanges | undefined {
  return changesFrom(hostBrowserOffer(ctx))
}

const plugin = createBrowserAccessPlugin({
  principals: principalsOf,
  scopes: scopesOf,
  people: peopleOf,
  remembered: rememberedOf,
  surroundings: surroundingsOf,
  changes: changesOf,
})

export const browserAccessRow = defineRow({
  row: 'browser-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    ...plugin,
    inject: [accessRegistryKey, principalIssuerKey],
    async apply(ctx: Context, config: unknown) {
      await bringOfficialSkills(ctx, 'browser-official-skills', BROWSER_SKILLS)
      return plugin.apply(ctx, config)
    },
  },
})

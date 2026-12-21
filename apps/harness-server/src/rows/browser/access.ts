import type { Context } from '@deepseek-ai/cordis'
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
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { defineRow } from '../../row.ts'
import { OFFICIAL_SKILLS as BROWSER_SKILLS } from '@omne-harness/browser-tools'
import { bringOfficialSkills } from '../skills/official-skills.ts'
import { hostBrowserOffer } from './browser.ts'
import { rememberedAtOf, rememberedSecrets } from './remembered-secrets.ts'
import { keptTenantIdentity } from './tenant-identity.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { cardWaitsOf } from './tool-bindings.ts'

/** A login that acts for a tenant is the person the tenant is. */
function principalsOf(ctx: Context): BrowserPrincipals {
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

/** The tabs of a session are in its latest scope; a session that never had one, or whose last one ended, has none. */
function scopesOf(ctx: Context): SessionScopes {
  const readWork = sessionWorkReaderOf(ctx)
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
function surroundingsOf(ctx: Context): BrowserSurroundings {
  const cardWaits = cardWaitsOf(ctx)
  return { present: () => 'yes', cardWaits }
}

const absent = () => Promise.resolve({ kind: 'absent' } as const)
const custodyOf = (ctx: Context) => () => ctx.get(settingsSecretCustodyKey, false) ?? undefined

/** A tree whose host offers no browser has no tab and its tabs never change; a login state it once kept can still go. */
function noBrowser(ctx: Context): BrowserPeople {
  const logger = ctx.logger('browser-access')
  return {
    tabs: absent,
    show: absent,
    hide: absent,
    giveBack: absent,
    picture: absent,
    async clearIdentity(tenant) {
      const kept = keptTenantIdentity(custodyOf(ctx), tenant, line => logger.info('%s', line))
      return { kind: 'answered', value: await kept.clear() }
    },
  }
}
const NO_CHANGES: BrowserChanges = { subscribe: () => () => undefined }

function peopleOf(ctx: Context): BrowserPeople | undefined {
  const offer = hostBrowserOffer(ctx)
  if (offer === undefined) return undefined
  return offer === 'none' ? noBrowser(ctx) : personBrowser(offer.seat)
}

function rememberedOf(ctx: Context): BrowserRemembered {
  const of = (tenant: Parameters<BrowserRemembered['list']>[0]) =>
    rememberedSecrets(custodyOf(ctx), tenant, rememberedAtOf(ctx))
  return {
    list: tenant => of(tenant).entries(),
    replace: (tenant, site, name, value) => of(tenant).replace(site, name, value),
    remove: (tenant, site, name) => of(tenant).remove(site, name),
  }
}

function changesOf(ctx: Context): BrowserChanges | undefined {
  const offer = hostBrowserOffer(ctx)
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

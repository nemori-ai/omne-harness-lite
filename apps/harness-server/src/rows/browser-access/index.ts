import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type {
  BrowserChanges,
  BrowserPeople,
  BrowserPrincipals,
  BrowserSurroundings,
  SessionScopes,
} from '@omne-harness/browser-access'
import { createBrowserAccessPlugin } from '@omne-harness/browser-access/cordis'
import { personBrowser } from '@omne-harness/execution-environment-host-local'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { defineRow } from '../../row.ts'
import { hostBrowserOffer } from '../execution-host/browser.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { cardWaitsOf } from '../tool-bindings/browser.ts'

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

/** A tree whose host offers no browser has no tab, and its tabs never change. */
const NO_BROWSER: BrowserPeople = {
  tabs: absent,
  show: absent,
  hide: absent,
  giveBack: absent,
  picture: absent,
}
const NO_CHANGES: BrowserChanges = { subscribe: () => () => undefined }

function peopleOf(ctx: Context): BrowserPeople | undefined {
  const offer = hostBrowserOffer(ctx)
  if (offer === undefined) return undefined
  return offer === 'none' ? NO_BROWSER : personBrowser(offer.seat)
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
  plugin: { ...plugin, inject: [accessRegistryKey, principalIssuerKey] },
})

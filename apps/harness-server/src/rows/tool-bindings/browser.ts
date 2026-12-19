import type { Context } from '@deepseek-ai/cordis'
import type { BrowserIdentity } from '@omne-harness/execution-environment-contract'
import { browserTabWhere } from '@omne-harness/execution-environment-host-local'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  encodeToolInvocationRef,
  readSecretReference,
  type FixedToolRequest,
  type ToolCallId,
} from '@omne-harness/tool-contract'
import {
  decodeToolInvocationRef,
  type ToolExecutionScope,
} from '@omne-harness/tool-contract/provider'
import { toolRuntimeKey } from '@omne-harness/tool-cordis-contract/cordis'
import {
  attachBrowserHandoff,
  attachBrowserKeeping,
  attachBrowserReleaseSource,
  BROWSER_SHARED_LOGIN,
  type BrowserKeepingPort,
  type CardWaits,
} from '@omne-harness/tool-definitions'
import { invocationSourceIdentities } from '@omne-harness/tool-host-local'
import { heldConditions, type SessionInteractionRead } from '../../entry/meta-capabilities.ts'
import { sessionInteractionOf } from '../../entry/session-interaction.ts'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { hostBrowserSeat } from '../execution-host/browser.ts'
import {
  rememberedAtOf,
  rememberedSecrets,
  type RememberedSecrets,
} from '../execution-host/remembered-secrets.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { publishedViewReadsOf } from '../session-ad03/published-view.ts'
import { tenantActingSettingsKey } from '../governance/tenant-settings-service.ts'
import { FORM_SECRET_KEEPER } from '../tool-hitl/bridge.ts'
import { formSecretOf } from '../tool-hitl/form-secret-resolver.ts'
import { answered } from './answered.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'

/** The release of an action on a page reads the site of its tab and its elements at the holder of the tenant. */
export function attachReleaseBrowser(
  ctx: Context,
  input: Readonly<{ tenant: TenantId; name: string; signal: AbortSignal }>,
): () => void {
  if (input.name !== 'Browser') return () => undefined
  return attachBrowserReleaseSource(input.signal, async ({ tenant, tab, refs }) => {
    const seat = hostBrowserSeat(ctx)
    return seat === undefined ? undefined : browserTabWhere(seat, tenant, tab, refs)
  })
}

/** One call of a release tool as its row sees it. */
export type ReleaseCall = Readonly<{
  principal: unknown
  tenant: TenantId
  call: ToolCallId
  request: FixedToolRequest
}>

export type BrowserKeepingInput = Readonly<{
  tenant: TenantId
  principal: unknown
  scope: ScopeRef
  remembered: RememberedSecrets
  forms: ReturnType<typeof formSecretOf>
  owners: SessionScopeOwnershipSource | undefined
  interaction: SessionInteractionRead
}>

/** What a Browser call keeps for sign-ins: remembered for the tenant, taken for the session its scope belongs to. */
export function browserKeeping(input: BrowserKeepingInput): Omit<BrowserKeepingPort, 'identity'> {
  const oneTime = async (reference: string, origin: string) => {
    const parts = readSecretReference(reference)
    if (parts?.keeper !== FORM_SECRET_KEEPER) return undefined
    const taken = await input.forms({
      scope: input.scope.ref,
      body: parts.body,
      destination: origin,
    })
    return taken.kind === 'secret' ? taken.text : undefined
  }
  return {
    remembered: origin => input.remembered.names(origin),
    async remember(origin, values) {
      for (const { name, value } of values) {
        const text = value.kind === 'text' ? value.text : await oneTime(value.reference, origin)
        if (text === undefined || (await input.remembered.put(origin, name, text)) !== 'written')
          return 'not-remembered'
      }
      return 'remembered'
    },
    async personAnswers() {
      const owner = await input.owners?.lookup(input.scope)
      if (owner?.kind !== 'bound') return owner?.kind === 'unbound' ? 'cannot-ask' : 'unavailable'
      if (!tenantEquals(owner.tenant, input.tenant)) return 'cannot-ask'
      const facts = await input.interaction({
        principal: input.principal,
        tenant: input.tenant,
        session: owner.session,
      })
      if ('failure' in facts) return 'unavailable'
      return heldConditions(facts.ok).has('person-answers') ? 'can-ask' : 'cannot-ask'
    },
  }
}

// The services of the tree are taken at each call.
const BROWSER = { category: 'tool', name: 'Browser' } as const

async function identityOf(ctx: Context, call: ReleaseCall): Promise<BrowserIdentity> {
  const acting = ctx.get(tenantActingSettingsKey, false) ?? undefined
  if (acting === undefined) return 'session'
  const views = await acting.list({
    principal: call.principal,
    tenant: call.tenant,
    asset: BROWSER,
  })
  const view =
    typeof views === 'string' ? undefined : views.find(each => each.item === BROWSER_SHARED_LOGIN)
  const shared =
    view?.kind === 'ordinary' &&
    view.effective.value.kind === 'set' &&
    view.effective.value.value === true
  return shared ? 'tenant' : 'session'
}

function keepingOf(ctx: Context, call: ReleaseCall): BrowserKeepingPort {
  const now = () =>
    browserKeeping({
      tenant: call.tenant,
      principal: call.principal,
      scope: call.request.requesterScope,
      remembered: rememberedSecrets(
        () => ctx.get(settingsSecretCustodyKey, false) ?? undefined,
        call.tenant,
        rememberedAtOf(ctx),
      ),
      forms: formSecretOf(toolHitlHolder(ctx), call.tenant),
      owners: toolHitlHolder(ctx).scopeOwners(),
      interaction: sessionInteractionOf(ctx, publishedViewReadsOf),
    })
  return {
    remembered: origin => answered(() => now().remembered(origin), 'unavailable' as const),
    remember: (origin, values) =>
      answered(() => now().remember(origin, values), 'not-remembered' as const),
    personAnswers: () => answered(() => now().personAnswers(), 'unavailable' as const),
    identity: () => answered(() => identityOf(ctx, call), 'session' as const),
  }
}

/** What a call keeps for a site: what the tenant remembered there, and the one-time values of its forms. */
export function attachReleaseBrowserKeeping(
  ctx: Context,
  call: ReleaseCall,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  return attachBrowserKeeping(scope, keepingOf(ctx, call))
}

/** A Browser call's token is its own reference; the card of a hand-off waits while that call still holds. */
export function attachReleaseBrowserHandoff(
  ctx: Context,
  input: ReleaseCall,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const kept = attachReleaseBrowserKeeping(ctx, input, scope)
  const { admission } = invocationSourceIdentities(input.tenant, input.request.consumer)
  const token = encodeToolInvocationRef({ tenant: input.tenant, call: input.call, admission })
  if ('failure' in token) return kept
  const asking = cardWaitsOf(ctx)
  return attachBrowserHandoff(kept, {
    token: token.ok,
    cardWaits: text => asking(input.principal, input.tenant, text),
  })
}

export function cardWaitsOf(ctx: Context) {
  return async (principal: unknown, tenant: TenantId, token: string): Promise<CardWaits> => {
    const reference = decodeToolInvocationRef(token)
    const runtime = ctx.get(toolRuntimeKey, false)
    if (runtime === undefined || 'failure' in reference) return 'unknown'
    const contact = await runtime.queries
      .contact({ principal, tenant, reference: reference.ok })
      .catch(() => undefined)
    if (contact === undefined || 'failure' in contact) return 'unknown'
    if (contact.ok.kind === 'holding') return 'yes'
    return contact.ok.kind === 'unknown' ? 'unknown' : 'no'
  }
}

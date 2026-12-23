import type { Context } from '@deepseek-ai/cordis'
import type { BrowserIdentity } from '@omne-harness/browser-contract'
import type { BrowserChoices } from '@omne-harness/browser-access'
import { browserTabWhere } from '@omne-harness/browser-host-local'
import type { TenantId } from '@omne-harness/legal-identity'
import { encodeToolInvocationRef, readSecretReference } from '@omne-harness/tool-contract'
import {
  decodeToolInvocationRef,
  type ToolExecutionScope,
} from '@omne-harness/tool-contract/provider'
import { toolRuntimeKey } from '@omne-harness/tool-cordis-contract/cordis'
import {
  attachBrowserHandoff,
  attachBrowserKeeping,
  attachBrowserReleaseSource,
  BROWSER_RETURN_AFTER,
  BROWSER_RETURN_AFTER_DEFAULT,
  BROWSER_SHARED_LOGIN,
  returnAfterMsOf,
  type BrowserKeepingPort,
  type CardWaits,
} from '@omne-harness/browser-tools'
import { invocationSourceIdentities } from '@omne-harness/tool-host-local'
import { sessionInteractionOf } from '../../entry/session-interaction.ts'
import { hostBrowserSeat } from './browser.ts'
import { rememberedAtOf, rememberedSecrets, type RememberedSecrets } from './remembered-secrets.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { publishedViewReadsOf } from '../session-ad03/published-view.ts'
import { toolSettingReadsOf } from '../tool-host/setting-reads.ts'
import { FORM_SECRET_KEEPER } from '../tool-hitl/bridge.ts'
import { formSecretOf } from '../tool-hitl/form-secret-resolver.ts'
import { answered } from '../tool-bindings/answered.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'
import { personStanding, type PersonStandingInput } from '../tool-hitl/person-standing.ts'
import type { ReleaseCall, ToolCompanion } from '../tool-bindings/companion.ts'

export type BrowserKeepingInput = PersonStandingInput &
  Readonly<{ remembered: RememberedSecrets; forms: ReturnType<typeof formSecretOf> }>

/** What a Browser call keeps for sign-ins: remembered for the tenant, taken for the session its scope belongs to. */
export function browserKeeping(
  input: BrowserKeepingInput,
): Omit<BrowserKeepingPort, 'identity' | 'returnAfterMs'> {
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
    personAnswers: () => personStanding(input),
  }
}

/** How the browser is set for the tenant: what it or its organization set, else what the operator did, else as declared;
 *  undefined while that cannot be read. */
export async function browserChoicesOf(
  ctx: Context,
  tenant: TenantId,
): Promise<BrowserChoices | undefined> {
  const reads = toolSettingReadsOf(ctx)
  const own = await reads.tenantSettings(tenant, 'Browser')
  const operator = reads.operatorSettings('Browser')
  if ('failure' in own || operator === undefined) return undefined
  const set = { ...operator, ...own.ok }
  const minutes = set[BROWSER_RETURN_AFTER]
  return {
    identity: set[BROWSER_SHARED_LOGIN] === true ? 'tenant' : 'session',
    returnAfterMs: returnAfterMsOf(
      typeof minutes === 'number' ? minutes : BROWSER_RETURN_AFTER_DEFAULT,
    ),
  }
}

// The services of the tree are taken at each call.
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
    identity: () =>
      answered(
        async (): Promise<BrowserIdentity> =>
          (await browserChoicesOf(ctx, call.tenant))?.identity ?? 'session',
        'session' as const,
      ),
    returnAfterMs: async () => {
      const usual = returnAfterMsOf(BROWSER_RETURN_AFTER_DEFAULT)
      const chosen = await browserChoicesOf(ctx, call.tenant).catch(() => undefined)
      return chosen === undefined ? usual : chosen.returnAfterMs
    },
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

/** The release of an action on a page reads the site of its tab and its elements at the holder of the tenant. */
export const browserCompanion: ToolCompanion = {
  tool: 'Browser',
  lendToRelease: (ctx, { signal }) =>
    attachBrowserReleaseSource(signal, async ({ tenant, tab, refs }) => {
      const seat = hostBrowserSeat(ctx)
      return seat === undefined ? undefined : browserTabWhere(seat, tenant, tab, refs)
    }),
  attachToCall: attachReleaseBrowserHandoff,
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

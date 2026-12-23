import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Presence } from '@omne-harness/settings'
import type { ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import {
  ASK_REMEMBERED_ANSWERS,
  attachAskRemembering,
  type AskRememberingPort,
} from '@omne-harness/tool-definitions'
import type { ActingSettings } from '../governance/acting-settings.ts'
import { tenantActingSettingsKey } from '../governance/tenant-settings-service.ts'
import { answered } from './answered.ts'
import { attachReleaseBrowserKeeping } from '../browser/tool-bindings.ts'
import type { ReleaseCall } from './companion.ts'

const ASK = { category: 'tool', name: 'Ask' } as const
/** Forms answered together write the one setting together; each conflict means another write went in. */
const WRITE_ATTEMPTS = 8

export type AskRememberingInput = Readonly<{
  acting: ActingSettings
  principal: unknown
  tenant: TenantId
}>

const textsOf = (presence: Presence): Readonly<Record<string, string>> => {
  const value = presence.kind === 'set' ? presence.value : null
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  )
}

/** The plain answers of Ask as the work of a session reads and writes them: the tenant's own setting. */
export function askRemembering(input: AskRememberingInput): AskRememberingPort {
  const target = { principal: input.principal, tenant: input.tenant, asset: ASK }
  const read = async () => {
    const views = await input.acting.list(target)
    const view =
      typeof views === 'string'
        ? undefined
        : views.find(each => each.item === ASK_REMEMBERED_ANSWERS)
    return view?.kind === 'ordinary' ? view : undefined
  }
  return {
    async answers() {
      const view = await read()
      return view === undefined ? 'unavailable' : textsOf(view.effective.value)
    },
    async keep(values) {
      for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
        const view = await read()
        if (view === undefined) return 'not-remembered'
        const merged = { ...textsOf(view.own), ...values }
        const facts = JSON.stringify([merged, view.revision])
        const written = await input.acting.write({
          ...target,
          item: ASK_REMEMBERED_ANSWERS,
          operation: `ask-remember/${createHash('sha256').update(facts).digest('hex')}`,
          expectedRevision: view.revision,
          change: { kind: 'set', value: merged },
        })
        if (written.kind === 'written' || written.kind === 'no-change') return 'remembered'
        if (written.kind !== 'conflict') return 'not-remembered'
      }
      return 'not-remembered'
    },
  }
}

/** The settings face is taken at each call; a face that is not served answers as one that cannot be read. */
export function rememberingOf(ctx: Context, call: ReleaseCall): AskRememberingPort {
  const now = () => {
    const acting = ctx.get(tenantActingSettingsKey, false) ?? undefined
    if (acting === undefined) throw new Error('settings are not served')
    return askRemembering({ acting, principal: call.principal, tenant: call.tenant })
  }
  return {
    answers: () => answered(() => now().answers(), 'unavailable' as const),
    keep: values => answered(() => now().keep(values), 'not-remembered' as const),
  }
}

/** An Ask call reads and keeps the plain answers a person remembered, and the secret ones for a site. */
export function attachReleaseAsk(
  ctx: Context,
  call: ReleaseCall,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  return attachAskRemembering(
    attachReleaseBrowserKeeping(ctx, call, scope),
    rememberingOf(ctx, call),
  )
}

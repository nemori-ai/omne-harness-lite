import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { evaluateSettings } from '@omne-harness/settings'
import { backgroundAllowed } from '@omne-harness/tool'
import type { FixedToolRequest, ToolInvokeRequest } from '@omne-harness/tool-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { officialHolding, toolAsset } from '../assets/official-holdings.ts'

/** Settings items that, when a tool declares them, give the time limits of its calls. */
export const FOREGROUND_ITEM = 'foregroundMs'
export const BACKGROUND_AFTER_ITEM = 'backgroundAfterMs'
const LIMIT_ITEMS: readonly string[] = [FOREGROUND_ITEM, BACKGROUND_AFTER_ITEM]

type Values = Readonly<Record<string, unknown>>
/** The values given to the settings a release tool declares, weakest first. */
export type ToolSettingReads = Readonly<{
  operatorSettings(tool: string): Values | undefined
  /** What the tenant and its organization set for the tool, its permissions among them; empty when they set nothing. */
  tenantSettings(tenant: TenantId, tool: string): Promise<Outcome<Values, string>>
}>

type Limits = Pick<ToolInvokeRequest['limits'], 'foregroundMs' | 'backgroundAfterMs'>
/** The time limits of one call, with every setting they were read among: both hold as of the same read. */
export type SettledCall = Readonly<{ limits: Limits; settings: ReadonlyMap<string, unknown> }>
const NONE: SettledCall = {
  limits: { foregroundMs: null, backgroundAfterMs: null },
  settings: new Map(),
}

function milliseconds(settings: SettledCall['settings'], item: string): number | null {
  const value = settings.get(item)
  return typeof value === 'number' ? value : null
}

/** How long a call of this command stays in front where its tool has no setting that says so. */
function declaredAfter({
  availability: { definition },
  command,
}: Pick<FixedToolRequest, 'availability' | 'command'>): number | null {
  if (definition.kind === 'function') return null
  return definition.commands.find(({ name }) => name === command)?.background?.afterMs ?? null
}

const sourceOf = (id: string, given: Values) => ({
  id,
  values: Object.entries(given).map(([itemId, value]) => ({
    itemId,
    value: { kind: 'value' as const, value: value as JsonValue },
    locked: false,
  })),
})

// The limits of one call, read before admission: the threshold only for a call that may go to
// the background, the foreground limit for any. Unreadable settings admit nothing.
export async function toolLimitsOf(
  request: Pick<FixedToolRequest, 'availability' | 'command' | 'arguments'>,
  tenant: TenantId,
  reads: ToolSettingReads,
): Promise<Outcome<SettledCall, string>> {
  const { definition } = request.availability
  if (definition.declarations.settings === null) {
    const backgroundAfterMs = backgroundAllowed(request) ? declaredAfter(request) : null
    return succeed({ ...NONE, limits: { ...NONE.limits, backgroundAfterMs } })
  }
  const given = reads.operatorSettings(definition.name)
  if (given === undefined) return fail('the operator settings of the release tools are absent')
  let held: ReturnType<typeof officialHolding>
  try {
    held = officialHolding(toolAsset(definition))
  } catch {
    return fail(`the settings ${definition.name} declares cannot be read`)
  }
  if (held.kind !== 'declared')
    return fail(`the settings ${definition.name} declares are ${held.kind}`)
  const declared = new Set(held.definition.items.map(item => item.id))
  const limited = LIMIT_ITEMS.some(item => declared.has(item))
  const own = limited ? await reads.tenantSettings(tenant, definition.name) : succeed({})
  if ('failure' in own) return own
  const evaluated = evaluateSettings({
    definition: held.definition,
    sources: [
      sourceOf('operator', given),
      sourceOf(
        'tenant',
        Object.fromEntries(Object.entries(own.ok).filter(([id]) => declared.has(id))),
      ),
    ],
  })
  if (evaluated.kind !== 'complete')
    return fail(`the settings of ${definition.name} answered ${evaluated.kind}`)
  const settings = new Map(
    evaluated.entries.flatMap(({ itemId, value }) =>
      value.kind === 'value' ? [[itemId, value.value] as const] : [],
    ),
  )
  return succeed({
    settings,
    limits: {
      foregroundMs: milliseconds(settings, FOREGROUND_ITEM),
      backgroundAfterMs: backgroundAllowed(request)
        ? milliseconds(settings, BACKGROUND_AFTER_ITEM)
        : null,
    },
  })
}

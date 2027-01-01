import type { SettingDefinitions } from '@omne-harness/settings'
import type { JsonValue } from '@omne-harness/json-text'
import type { Shape } from '@omne-harness/shape'
import type { PackageLayout } from './package.ts'
import type { AssetSummary } from './summary.ts'

export type { JsonLimits, JsonRead, JsonValue } from '@omne-harness/json-text'

declare const capabilityIdBrand: unique symbol

export type CapabilityId = {
  readonly category: string
  readonly name: string
} & { readonly [capabilityIdBrand]: true }

export type Judgment = { readonly ok: true } | { readonly ok: false; readonly rejected: string }

export type JudgeContext = {
  readonly assetRef?: string
  readonly capabilityName?: string
  readonly definition?: string
}

export type Declarations = {
  readonly entries: readonly string[]
}

/** What the keys a person fills in on an asset are bound to besides its holding: the values of these settings of it. Under another value the same key is another one, and the old one opens nothing. */
export type KeyBinding = Readonly<{
  /** Names the kind of binding inside the custody of keys. */
  tag: string
  to: readonly Readonly<{ item: string; as?: 'address'; optional?: true }>[]
}>

/** A body contract written by the host: each function answers at once. */
export type SyncBodyContract = {
  readonly category: string
  readonly schema: JsonValue
  /** What a body of this category looks like. A body that does not fit is refused before `judge` sees it. */
  readonly shape?: Shape
  readonly judge: (body: unknown, context?: JudgeContext) => Judgment
  readonly deriveDeclarations: (body: JsonValue, context?: JudgeContext) => Declarations
  readonly settings?: (body: JsonValue, context?: JudgeContext) => SettingDefinitions | null
  readonly references: (body: JsonValue, context?: JudgeContext) => readonly CapabilityId[]
  readonly summarize?: (body: JsonValue, context?: JudgeContext) => AssetSummary
  readonly layout?: PackageLayout
  /** Said by a category whose assets keep keys: they are set on its page, and nowhere else. */
  readonly keys?: KeyBinding
}

export type BodyContract = {
  readonly category: string
  readonly schema: JsonValue
  readonly shape?: Shape
  readonly judge: (body: unknown, context?: JudgeContext) => Judgment | Promise<Judgment>
  readonly deriveDeclarations: (
    body: JsonValue,
    context?: JudgeContext,
  ) => Declarations | Promise<Declarations>
  readonly settings?: (
    body: JsonValue,
    context?: JudgeContext,
  ) => SettingDefinitions | null | Promise<SettingDefinitions | null>
  readonly references: (
    body: JsonValue,
    context?: JudgeContext,
  ) => readonly CapabilityId[] | Promise<readonly CapabilityId[]>
  readonly summarize?: (
    body: JsonValue,
    context?: JudgeContext,
  ) => AssetSummary | Promise<AssetSummary>
  readonly layout?: PackageLayout
  readonly keys?: KeyBinding
}

export function capabilityId(
  category: string,
  name: string,
):
  | { readonly ok: true; readonly id: CapabilityId }
  | { readonly ok: false; readonly rejected: 'incomplete-reference' } {
  if (category === '' || name === '') return { ok: false, rejected: 'incomplete-reference' }
  return { ok: true, id: Object.freeze({ category, name }) as CapabilityId }
}

export function refusal(reason: string): Judgment {
  return Object.freeze({ ok: false, rejected: reason })
}

import type { z } from 'zod'
import type { SettingExperiment, SettingRetired } from './schema.ts'

export type SettingJson = z.infer<ReturnType<typeof z.json>>
export type SettingOwner =
  | Readonly<{ kind: 'asset'; category: string; name: string }>
  | Readonly<{ kind: 'independent'; providerId: string; definitionId: string }>
export type Presence = Readonly<{ kind: 'unset' }> | Readonly<{ kind: 'set'; value: SettingJson }>
export type Editable =
  | Readonly<{ kind: 'yes' }>
  | Readonly<{ kind: 'no'; reason: 'locked' | 'not-a-source' | 'prohibited-above' }>
export type SecretState = 'unset' | 'available' | 'revoked' | 'unreadable'
export type PermissionChoice = Readonly<{
  value: string
  label: string
  description: string
  permitsOperation: boolean
}>
export type PermissionEffective =
  | Readonly<{ kind: 'value'; value: string; source: 'default' | 'organization' | 'tenant' }>
  | Readonly<{ kind: 'prohibited'; by: 'organization' | 'tenant' }>
  | Readonly<{ kind: 'empty-bound' }>
  | Readonly<{ kind: 'undeclared' }>
export type PermissionItemView = Readonly<{
  /** A permission row is presented by its permission, not by the stored setting item. */
  title: string
  purpose: string
  appliesAt: string
  choices: readonly PermissionChoice[]
  default: string
  own: string | null
  /** The tenant's own picks for single targets of a targeted item. */
  targets: readonly Readonly<{ target: string; pick: string }>[]
  effective: PermissionEffective
  bound: readonly string[] | null
  editable: Editable
}>
type SettingHead = Readonly<{
  owner: SettingOwner
  item: string
  revision: string
  declaration: Readonly<{
    title: string
    purpose: string
    appliesAt: string
    clearEffect: string
    group: Readonly<{ id: string; title: string; description: string }>
  }>
}>
export type OrdinaryFacts = Readonly<{
  kind: 'ordinary'
  valueSchema: SettingJson
  default: Presence
  own: Presence
  effective: Readonly<{
    value: Presence
    source: 'default' | 'organization' | 'tenant' | null
  }>
  lockedBy: 'organization' | null
  editable: Editable
  enumLabels?: readonly Readonly<{ value: SettingJson; title: string; description: string }>[]
  unit?: string
  byPerson?: true
  experiment?: SettingExperiment & Readonly<{ impact: string }>
  retired?: SettingRetired
}>
type PermissionFacts = Readonly<{ kind: 'permission' }> &
  Omit<PermissionItemView, 'title' | 'purpose' | 'appliesAt'>
/** Of a target whose stored values do not stand under its declaration of now. A kind of its own: who decides by a value must not take it for none, or for the default. */
type UnsettledFacts = Readonly<{
  kind: 'unsettled'
  reason: string
  now: string
  shown: OrdinaryFacts | PermissionFacts
}>
export type SettingView = SettingHead &
  (
    | OrdinaryFacts
    | (PermissionFacts &
        Readonly<{
          unasked?: readonly Readonly<{ by: string; target?: string }>[]
        }>)
    | Readonly<{ kind: 'secret'; own: SecretState; official: SecretState; editable: Editable }>
    | UnsettledFacts
  )

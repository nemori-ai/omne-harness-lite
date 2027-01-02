import type {
  AccessContribution,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import type {
  CategoryAsker,
  CategoryView,
  PackageReader,
  TenantManagement,
} from '@omne-harness/assets'
import type { AssetsProtocol } from '@omne-harness/assets-protocol'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'

export interface TargetTenantPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: string,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

/** Who asks for the categories: the tenant the login acts for, checked; with no tenant given, the deployment. */
export async function categoryAsker(
  principals: TargetTenantPrincipals,
  login: LoginIdentity,
  tenant: TenantId | undefined,
): Promise<CategoryAsker | 'denied' | 'basis-unavailable'> {
  if (tenant === undefined) return null
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new TypeError('assets-access: tenant is not a minted TenantId')
  try {
    const issued = await principals.actingFor(login, text.value)
    return 'refused' in issued ? issued.refused : text.value
  } catch {
    return 'basis-unavailable'
  }
}

export type SettingJson =
  | string
  | number
  | boolean
  | null
  | SettingJson[]
  | { [key: string]: SettingJson }

export type AssetQuery = Readonly<{ category?: string; name: string }>
export type Owner =
  | Readonly<{ kind: 'asset'; category: string; name: string }>
  | Readonly<{ kind: 'independent'; providerId: string; definitionId: string }>
export type OwnerQuery =
  | Readonly<{ kind: 'asset'; category?: string; name: string }>
  | Readonly<{ kind: 'independent'; providerId: string; definitionId: string }>
export type ListScope =
  | Readonly<{ kind: 'asset'; asset?: AssetQuery }>
  | Readonly<{ kind: 'independent' }>
export type Presence = Readonly<{ kind: 'unset' }> | Readonly<{ kind: 'set'; value: SettingJson }>
export type Editable =
  | Readonly<{ kind: 'yes' }>
  | Readonly<{ kind: 'no'; reason: 'locked' | 'not-a-source' | 'prohibited-above' }>
export type SecretState = 'unset' | 'available' | 'revoked' | 'unreadable'
type Layer = 'default' | 'organization' | 'tenant'

type OrdinaryFacts = Readonly<{
  kind: 'ordinary'
  valueSchema: SettingJson
  default: Presence
  own: Presence
  effective: Readonly<{ value: Presence; source: Layer | null }>
  lockedBy: 'organization' | null
  editable: Editable
  enumLabels?: readonly Readonly<{ value: SettingJson; title: string; description: string }>[]
  unit?: string
  experiment?: Readonly<{ consequence: string; impact: string }>
  retired?: Readonly<{ reason: string; now: string }>
}>
type PermissionFacts = Readonly<{
  kind: 'permission'
  choices: readonly Readonly<{
    value: string
    label: string
    description: string
    permitsOperation: boolean
  }>[]
  default: string
  own: string | null
  targets: readonly Readonly<{ target: string; pick: string }>[]
  effective:
    | Readonly<{ kind: 'value'; value: string; source: Layer }>
    | Readonly<{ kind: 'prohibited'; by: 'organization' | 'tenant' }>
    | Readonly<{ kind: 'empty-bound' }>
    | Readonly<{ kind: 'undeclared' }>
  bound: readonly string[] | null
  editable: Editable
}>

export type SettingView = Readonly<{
  owner: Owner
  item: string
  revision: string
  declaration: Readonly<{
    title: string
    purpose: string
    appliesAt: string
    clearEffect: string
    group: Readonly<{ id: string; title: string; description: string }>
  }>
}> &
  (
    | OrdinaryFacts
    | (PermissionFacts &
        Readonly<{ unasked?: readonly Readonly<{ by: string; target?: string }>[] }>)
    | Readonly<{ kind: 'secret'; own: SecretState; official: SecretState; editable: Editable }>
    | Readonly<{
        /** What was set of it does not stand under the declaration of now: nothing of it is in force. */
        kind: 'unsettled'
        reason: string
        now: string
        shown: OrdinaryFacts | PermissionFacts
      }>
  )

export type SettingInput =
  | Readonly<{ kind: 'ordinary'; value: SettingJson }>
  | Readonly<{ kind: 'permission'; pick: string; target?: string }>
  | Readonly<{ kind: 'secret'; secret: string }>

export type ReadRefusal =
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'not-visible' }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'unavailable' }>
export type WriteOutcome =
  | Readonly<{ kind: 'written'; revision: string }>
  | Readonly<{ kind: 'no-change' }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'not-visible' }>
  | Readonly<{ kind: 'invalid' }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{
      kind: 'not-writable'
      reason: 'locked' | 'out-of-bound' | 'prohibited-above' | 'not-a-source'
    }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'unknown' }>

type ItemInput = Readonly<{
  principal: Principal
  tenant: TenantId
  owner: OwnerQuery
  item: string
}>
type WriteInput = ItemInput & Readonly<{ operation: string; expectedRevision: string }>

export type CategoriesPort = Pick<
  CategoryView,
  'list' | 'describe' | 'lookup' | 'atPoint' | 'effectOf' | 'portraitOf' | 'elsewhereOf'
>

export type ManagementPort = TenantManagement<Principal>

export type AuthorAsker = Readonly<{ principal: Principal; tenant: string }>
type AuthorQuestion = Parameters<
  AccessContribution<AssetsProtocol>['operations']['ask-extensions']
>[1]
export type Said =
  | Readonly<{ kind: 'said' | 'refused'; text: string }>
  | Readonly<{ kind: 'not-found' | 'unavailable' }>

/** Answers what an author asks of the extensions of a tenant, in the words the agents of that tenant get. */
export interface AuthorQuestions {
  ask(
    asker: AuthorAsker,
    asked: Pick<AuthorQuestion, 'command' | 'params'> & Readonly<{ upload?: string | undefined }>,
  ): Promise<Said>
  package(
    asker: AuthorAsker,
    asked: Readonly<{ category: string; name: string }>,
  ): Promise<Readonly<{ kind: 'package'; version: string; from: PackageReader }> | Said>
}

export type ChangeListener = Readonly<{ changed(): void; closed(): void }>
export interface ChangesPort {
  subscribe(tenant: string, listener: ChangeListener): () => void
}

export interface TenantSettingsPort {
  list(
    input: Readonly<{
      principal: Principal
      tenant: TenantId
      scope: ListScope
      after: string | null
      limit: number
    }>,
  ): Promise<
    | Readonly<{
        kind: 'listed'
        items: readonly SettingView[]
        next: string | null
        completeness: 'complete' | 'partial'
      }>
    | ReadRefusal
  >
  describe(
    input: ItemInput,
  ): Promise<Readonly<{ kind: 'described'; item: SettingView }> | ReadRefusal>
  set(input: WriteInput & Readonly<{ value: SettingInput }>): Promise<WriteOutcome>
  clear(input: WriteInput & Readonly<{ target?: string }>): Promise<WriteOutcome>
}

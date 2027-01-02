import { goalDeclares } from '@omne-harness/goal-plugin/declares'
import { guardianDeclares } from '@omne-harness/guardian-plugin/declares'
import { imDeclares } from '@omne-harness/im-plugin/declares'
import { officeDeclares } from '@omne-harness/office-files-plugin/declares'
import { longRunDeclares } from '@omne-harness/long-run-plugin/declares'
import type { OfficialDeclares } from '@omne-harness/plugin-official/cordis'
import type { SettingName } from '@omne-harness/session-contract'
import type { SystemPurpose } from './rows/authorization/cells.ts'
import type { ServiceName } from './types.ts'

export type ListedPlugin = Readonly<{
  config: unknown
  /** What it needs read before it runs. It has the same when it is loaded. */
  declares?: OfficialDeclares
  /** What the deployment grants, purpose by purpose, to each system component the plugin acts as. */
  grants?: Readonly<Record<string, readonly SystemPurpose[]>>
  sees?: readonly ServiceName[]
  /** The rules its tools are judged by. A tool without one asks a person. */
  rules?: readonly Readonly<{ id: string; effect: 'allow' | 'deny'; tool: string }>[]
  /** The commands of its tools that come to no gate, by tool: what they do needs nobody's leave. */
  ungated?: Readonly<Record<string, readonly string[]>>
  /** The settings of a session that a call of its tool, once a person released it, may write there. */
  released?: readonly Readonly<{ tool: string; setting: SettingName; value: unknown }>[]
}>

/** The official Plugins this release brings, by name. Nothing else in the application names one: to leave one out, take its entry away. */
export const OFFICIAL_PLUGINS: Readonly<Record<string, ListedPlugin>> = {
  'general-purpose': { config: {} },
  coding: { config: {} },
  'deep-research': { config: {}, sees: ['definitionMappings'] },
  'office-files': {
    config: {},
    declares: officeDeclares,
    rules: [{ id: 'office-files', effect: 'allow', tool: 'Office' }],
  },
  work: { config: {} },
  goal: {
    config: {
      policy: { reconcileIntervalMs: 5_000 },
      decisions: { pollMs: 50, deadlineMs: 30_000 },
    },
    declares: goalDeclares,
    grants: { goal: ['session-create', 'session-input'] },
    sees: [
      'officialPrincipals',
      'principalIssuer',
      'principalVerifier',
      'tenantStanding',
      'storage',
      'tenantDomainLookup',
      'tenantDomainRegistration',
      'tenantDomainScannerPrincipal',
      'definitionMappings',
      'sessionWorkPrincipals',
      'sessionWorkingDirectory',
    ],
    rules: [{ id: 'goal', effect: 'allow', tool: 'Goal' }],
  },
  guardian: {
    config: {},
    declares: guardianDeclares,
    sees: [
      'principalIssuer',
      'principalVerifier',
      'tenantStanding',
      'storage',
      'tenantDomainLookup',
      'tenantDomainRegistration',
      'tenantDomainScannerPrincipal',
      'sessionWorkPrincipals',
      'sessionWorkingDirectory',
    ],
  },
  im: {
    config: {},
    declares: imDeclares,
    grants: { im: ['session-create', 'session-input'] },
    sees: [
      'definitionMappings',
      'officialPrincipals',
      'principalIssuer',
      'principalVerifier',
      'tenantStanding',
      'storage',
      'tenantDomainLookup',
      'tenantDomainRegistration',
      'tenantDomainScannerPrincipal',
      'sessionWorkPrincipals',
      'settingsSecretCustody',
      'outsideAccounts',
    ],
    rules: [{ id: 'im', effect: 'allow', tool: 'IM' }],
    ungated: { IM: ['ask', 'done'] },
  },
  'long-run': {
    config: { policy: { reconcileIntervalMs: 5_000 } },
    declares: longRunDeclares,
    grants: { 'long-run': ['session-input'] },
    sees: [
      'officialPrincipals',
      'principalIssuer',
      'principalVerifier',
      'tenantStanding',
      'storage',
      'tenantDomainLookup',
      'tenantDomainRegistration',
      'tenantDomainScannerPrincipal',
      'sessionWorkPrincipals',
    ],
    rules: [{ id: 'long-run', effect: 'allow', tool: 'LongRun' }],
    released: [
      {
        tool: 'LongRun',
        setting: { providerId: 'session', definitionId: 'handoffs', itemId: 'unlimited' },
        value: true,
      },
    ],
  },
}

import { randomUUID } from 'node:crypto'
import type { ActingForTenantPrincipal, StandingDestinationResolver } from '@omne-harness/identity'
import type {
  ChangeSignal,
  SettingDefinitions,
  SettingsDefinitionRef,
  SettingsRebase,
  SettingsState,
  SettingsTarget,
} from '@omne-harness/settings'
import type { SettingsValueProjection } from '@omne-harness/settings-local'
import {
  createSettingsPreparationBackend,
  type SettingsPreparationOptions,
  type SettingsPreparationService,
} from '@omne-harness/settings-local/preparation'

type Principal = ActingForTenantPrincipal
type View = SettingsValueProjection['views'][number]
export type Backend = SettingsPreparationOptions<Principal>

export type ReleaseSettingsStored = Readonly<{
  definitionRef: SettingsDefinitionRef
  state: SettingsState
}>
export type ReleaseSettingsRebaseDecision = (
  stored: ReleaseSettingsStored,
  definition: SettingDefinitions,
) => SettingsRebase['assignments'] | undefined
export type ReleaseSettingsRebaseResult =
  | Readonly<{ kind: 'current' }>
  | Readonly<{ kind: 'rebased'; revision: number }>
  | Readonly<{ kind: 'undecided' }>
  | Readonly<{ kind: 'unavailable'; phase: 'snapshot' | 'prepare' | 'commit' }>
/** The preparation that takes rebases only: no person asks for one, so it reserves no standing. */
export function createRebaseBackend(backend: Omit<Backend, 'standing'>) {
  return createSettingsPreparationBackend<Principal>({
    ...backend,
    plan: (principal, input) =>
      input.intent.kind === 'rebase'
        ? backend.plan(principal, input)
        : Promise.resolve({ kind: 'rejected', reason: 'unsupported' } as const),
    standing: {
      reserve: async () => ({ kind: 'denied' }),
      settle: async () => ({ kind: 'operation-conflict' }),
    },
  })
}

type Control = Readonly<{
  destination: StandingDestinationResolver
  changes: ChangeSignal<SettingsTarget>
  close(): Promise<void>
}>
/** The control of what people change together with what is moved for them: whoever follows the settings is told of both. */
export function withMaintenance(people: Control, maintenance: Control): Control {
  return {
    destination: people.destination,
    changes: {
      subscribe(listener) {
        const leaving = [people, maintenance].map(({ changes }) => changes.subscribe(listener))
        return () => leaving.forEach(leave => leave())
      },
    },
    async close() {
      await people.close()
      await maintenance.close()
    },
  }
}

export async function rebaseThrough(
  service: SettingsPreparationService<Principal>,
  writer: Principal,
  target: SettingsTarget,
  values: View | undefined,
  decide: ReleaseSettingsRebaseDecision,
): Promise<ReleaseSettingsRebaseResult> {
  if (values === undefined) return { kind: 'unavailable', phase: 'snapshot' }
  if (values.presence !== 'unavailable') return { kind: 'current' }
  if (values.reason !== 'definition_changed') return { kind: 'unavailable', phase: 'snapshot' }
  const assignments = decide(values.stored, values.view.definition)
  if (assignments === undefined) return { kind: 'undecided' }
  const operationId = randomUUID()
  const staged = await service.prepareRebase(writer, {
    protocol: 'settings-rebase/1',
    requestId: operationId,
    operationId,
    target,
    from: values.stored.definitionRef,
    to: values.view.definitionRef,
    expectedRevision: values.stored.state.revision,
    assignments: [...assignments],
  })
  if (staged.kind !== 'prepared') return { kind: 'unavailable', phase: 'prepare' }
  const committed = await service.commitChange(writer, {
    requestId: `commit-${operationId}`,
    preparation: staged.preparation,
  })
  return committed.kind === 'committed'
    ? { kind: 'rebased', revision: committed.revision }
    : { kind: 'unavailable', phase: 'commit' }
}

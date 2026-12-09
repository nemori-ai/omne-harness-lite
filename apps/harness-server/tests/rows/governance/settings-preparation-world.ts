import { canonicalText } from '@omne-harness/authorization'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import {
  createIdentityQualifiedSettingsPreparation,
  SETTINGS_CHECKPOINT_PARTICIPANTS,
  SETTINGS_READY_PARTICIPANTS,
  SETTINGS_COMMIT_PARTICIPANTS,
  SETTINGS_RECOVERY_PARTICIPANTS,
  type SettingsPreparationService,
} from '@omne-harness/settings-local/preparation'
import {
  SETTINGS_SEED_COMMIT,
  SETTINGS_SEED_READY,
  settingsSeedCurrent,
  settingsSeedParticipants,
} from './settings-value-seed.ts'
import { governanceAdoptionWorld } from './governance-adoption-world.ts'
import { leaseOf } from './lease.ts'

export async function settingsPreparationWorld(
  options: Parameters<typeof governanceAdoptionWorld>[0] = {},
) {
  const configuration = {
    destination: 'settings.preparation',
    required: [],
    sourceRoute: 'settings.preparation',
  }
  const w = await governanceAdoptionWorld({
    ...options,
    extraParticipants: [...settingsSeedParticipants(), ...(options.extraParticipants ?? [])],
  })
  await w.setup()
  const registered = await w.service.contribute(w.access, {
    scope: w.scope,
    contributorId: 'tools',
    generation: '1',
    operationId: 'settings-register-shell',
    declarations: [w.declaration],
  })
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  const catalog = await w.service.readCatalog(w.access, {
    scope: w.scope,
    mode: 'management',
    targets: [],
    cursor: null,
    limit: 10,
  })
  if (catalog.kind !== 'page') throw new Error(JSON.stringify(catalog))
  const epoch = catalog.snapshot.epoch
  const snapshot = await w.captureSnapshot(epoch, 'management')
  if ('kind' in snapshot) throw new Error(JSON.stringify(snapshot))
  const dependencies = w.snapshotParticipants.filter(
    value => !SETTINGS_RECOVERY_PARTICIPANTS.includes(value),
  )
  const registrations = {
    checkpoint: await w.register('settings-checkpoint', SETTINGS_CHECKPOINT_PARTICIPANTS),
    ready: await w.register('settings-ready', [
      ...dependencies,
      ...SETTINGS_READY_PARTICIPANTS,
      SETTINGS_SEED_READY,
    ]),
    commit: await w.register('settings-commit', [
      ...dependencies,
      ...SETTINGS_COMMIT_PARTICIPANTS,
      SETTINGS_SEED_COMMIT,
    ]),
    recovery: await w.register('settings-recovery', SETTINGS_RECOVERY_PARTICIPANTS),
  }
  const projection = settingsSeedCurrent<ActingForTenantPrincipal>({
    snapshot: async () => {
      const taken = await w.captureSnapshot(epoch, 'management')
      if ('kind' in taken) throw new Error(JSON.stringify(taken))
      return taken
    },
    configuration,
  })
  const prepared = createIdentityQualifiedSettingsPreparation({
    identity: w.identity,
    required: [],
    backend: {
      storage: w.storage,
      domain: w.domain,
      destination: configuration.destination,
      registrations,
      ...projection,
      access: {
        async authorize(_principal, request) {
          return canonicalText(request.target) === canonicalText(w.target)
            ? {
                kind: 'authorized',
                scope: request.scope,
                target: request.target,
                principalRef: w.principalRef,
              }
            : { kind: 'rejected', reason: 'forbidden' }
        },
      },
      sources: {
        async reserve() {
          throw new Error('This target has no external source')
        },
        async settle() {
          throw new Error('This target has no external source')
        },
      },
    },
  })
  w.setSettingsDestination(prepared.control.destination)
  const command: Parameters<
    SettingsPreparationService<ActingForTenantPrincipal>['prepareChange']
  >[1] = {
    protocol: 'settings/1',
    requestId: 'request',
    operationId: 'change-first-item',
    target: w.target,
    definitionRef: snapshot.values.view.definitionRef,
    expectedRevision: 0,
    sourceId: 'tenant',
    itemId: w.declaration.settings[0]!.items[0]!.id,
    action: { kind: 'set', value: { pick: 'deny', allowedSet: null } },
  }
  return {
    ...w,
    prepared: prepared.service,
    command,
    epoch,
    registrations,
    projection,
    async withdraw() {
      return w.service.withdraw(w.access, {
        operationId: 'withdraw-settings',
        contribution: leaseOf(registered),
      })
    },
    async close() {
      await prepared.control.close()
      await w.close()
    },
  }
}

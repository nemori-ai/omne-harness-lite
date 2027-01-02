import { readProjectedSettingsState } from './projected-state.ts'
import { defineSettings } from '@omne-harness/settings'
import type { SettingsBasis, SettingsFailure, SettingsPage } from '@omne-harness/settings'
import type { ParticipantModule, ParticipantPort } from '@omne-harness/sql-contract/worker'
import { capturedPage, pageKeyOf, targetViews } from './target-views.ts'
import { canonical, digest, equal, json, withinBudget } from './encoding.ts'
import { CATALOG_TERMINAL_FACT } from './catalog-terminal-schema.ts'
import {
  SNAPSHOT_PARTICIPANT,
  SNAPSHOT_PROTOCOL,
  SnapshotInputSchema,
  snapshotOperation,
} from './snapshot-schema.ts'
const MAX_BASIS_BYTES = 512 * 1024

function captureValues(
  port: ParticipantPort,
  input: ReturnType<typeof SnapshotInputSchema.parse>,
  projected: ReturnType<typeof targetViews>,
  page?: SettingsPage,
): SettingsBasis | SettingsFailure {
  const rejected = (reason: SettingsFailure['reason']): SettingsFailure => ({
    kind: 'rejected',
    reason,
  })
  const operation = snapshotOperation(input)
  const views: SettingsBasis['views'][number][] = [],
    unavailableProviders: string[] = []
  for (const projection of projected) {
    const { definition, definitionRef } = projection
    const defined = defineSettings(definition)
    if (defined.kind !== 'defined' || digest(defined.definition) !== definitionRef.digest)
      return rejected('definition_changed')
    if (
      input.registryTargets.some(target => equal(target, projection.target)) &&
      !input.availability.some(ref => equal(ref, definitionRef))
    ) {
      unavailableProviders.push(definitionRef.providerId)
      continue
    }
    const value = readProjectedSettingsState(port, input.binding.domain.scope, projection)
    if (!('kind' in value)) {
      views.push(value.view)
      continue
    }
    const { reason, stored } = value
    if (input.binding.request.mode === 'runtime') return rejected(reason)
    const { sources, grants, target, asset, enabled } = projection
    views.push({
      target,
      ...(asset === undefined ? {} : { asset }),
      enabled,
      definition,
      definitionRef,
      grants,
      sources,
      unsettled: { reason, stored: stored.state },
    })
  }
  if (input.binding.request.mode === 'runtime' && unavailableProviders.length)
    return rejected('unavailable')
  const basis: SettingsBasis = {
    scopeKey: digest([
      operation.domain,
      operation.principalRef,
      input.binding.request.deploymentRef,
    ]),
    revision: digest([
      projected,
      views,
      input.incarnation,
      input.registryRevision,
      input.expiryEpoch,
      input.selectionDigest,
    ]),
    views,
    completeness: unavailableProviders.length ? 'partial' : 'complete',
    unavailableProviders: [...new Set(unavailableProviders)].sort(),
    ...(page === undefined ? {} : { page }),
  }
  return Buffer.byteLength(canonical(basis)) > MAX_BASIS_BYTES ? rejected('limit_exceeded') : basis
}

/** What was set of the targets comes on top of what they declare: a page that takes too much with it ends at fewer of them. */
function capturedValues(
  port: ParticipantPort,
  input: ReturnType<typeof SnapshotInputSchema.parse>,
  projected: ReturnType<typeof targetViews>,
): SettingsBasis | SettingsFailure {
  let page = capturedPage(port, input.binding)
  let kept = projected
  for (;;) {
    const basis = captureValues(port, input, kept, page)
    const isFull = 'kind' in basis && basis.reason === 'limit_exceeded'
    if (page === undefined || !isFull || kept.length < 2) return basis
    kept = kept.slice(0, Math.ceil(kept.length / 2))
    page = { ...page, next: pageKeyOf(kept.at(-1)!) ?? page.next }
  }
}
export default {
  participant: SNAPSHOT_PARTICIPANT,
  protocol: SNAPSHOT_PROTOCOL,
  execute(facts, port) {
    const fail = (reason: string) => ({
      kind: 'conflict' as const,
      basis: { kind: 'rejected', reason },
    })
    if (!withinBudget(facts)) return fail('limit_exceeded')
    try {
      const input = SnapshotInputSchema.parse(facts['input'])
      const operation = snapshotOperation(input)
      if (!equal(port.requireFact(CATALOG_TERMINAL_FACT), { binding: operation, kind: 'consume' }))
        return fail('forbidden')
      const projected = targetViews(port, input.binding)
      if (
        input.binding.request.targets.some(
          target => !projected.some(view => equal(view.target, target)),
        )
      )
        return fail('forbidden')
      if (input.purpose === 'authority')
        return {
          kind: 'participated',
          response: json({ operation, authority: projected.map(view => view.target) }),
        }
      const basis = capturedValues(port, input, projected)
      if ('kind' in basis) return fail(basis.reason)
      return { kind: 'participated', response: json({ operation, basis }) }
    } catch {
      return { kind: 'failed', diagnostic: 'settings_snapshot_invalid_data' }
    }
  },
} satisfies ParticipantModule

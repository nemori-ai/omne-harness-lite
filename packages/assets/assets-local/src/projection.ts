import {
  projectSettingsSources,
  SettingsOwnerProjectionSchema,
  SettingsTargetProjectionSchema,
  settingsAssetsProjectionFact,
  type SettingsProjectionBinding,
  type SettingsTargetProjection,
} from '@omne-harness/settings-local'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { canonical, digest, equal, json, scopeRef, withinBudget } from './encoding.ts'
import {
  assetsPublicationFact,
  AssetsPublicationProjectionSchema,
  type AssetsPublicationProjection,
} from './publication.ts'
import { readDomain, readHolding, selectedVersion } from './records.ts'

function selectedTarget(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  target: SettingsTargetProjection['target'],
) {
  if (target.kind !== 'asset' || target.scopeRef !== scopeRef(binding.domain)) return null
  const holding = readHolding(port, binding.domain, target.holdingRef)
  if (!holding || holding.state !== 'held') return null
  const selected = selectedVersion(port, holding)
  return selected === null ? null : { holding, ...selected }
}
function settingsView(
  current: NonNullable<ReturnType<typeof selectedTarget>>,
  target: SettingsTargetProjection['target'],
) {
  const { holding, version, ownerRevision } = current
  if (version.declaration.kind === 'none') return 'undeclared' as const
  const { definition, definitionRef } = version.declaration
  const view = SettingsTargetProjectionSchema.parse({
    target,
    asset: { category: holding.category, name: holding.name },
    enabled: holding.enabled,
    definition,
    definitionRef,
    sources: projectSettingsSources(holding.sourceLayout, ownerRevision),
    grants: holding.grants,
    ownerRevision,
  })
  return { view, version }
}
function targetView(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  target: SettingsTargetProjection['target'],
) {
  const current = selectedTarget(port, binding, target)
  return current === null ? null : settingsView(current, target)
}
function heldOutside(port: ParticipantPort, domain: string, excluded: readonly string[]) {
  const ranges = excluded.map(category => `[${canonical(category)},`)
  const outside = ranges.map(() => ' AND NOT (capability_key > ? AND capability_key < ?)').join('')
  return port
    .execute(
      `SELECT holding_ref FROM al_holdings WHERE scope_key = ? AND state = 'held'${outside} ORDER BY holding_ref LIMIT 129`,
      [domain, ...ranges.flatMap(prefix => [prefix, `${prefix.slice(0, -1)}-`])],
    )
    .rows.map(row => String(row[0]))
}
function captureTargets(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  scope: string,
  excluded: readonly string[],
) {
  const targets = binding.request.targets
  if (targets.length > 0 || binding.request.mode !== 'management')
    return targets.filter(target => target.kind === 'asset')
  return heldOutside(port, canonical(binding.domain), excluded).map(holdingRef => ({
    kind: 'asset' as const,
    holdingRef,
    scopeRef: scope,
  }))
}
function currentViews(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  selected: readonly SettingsTargetProjection['target'][],
) {
  const views: {
    view: SettingsTargetProjection
    version: NonNullable<ReturnType<typeof selectedVersion>>['version']
  }[] = []
  const seen = new Set<string>()
  for (const target of selected) {
    const key = canonical(target)
    if (seen.has(key)) continue
    seen.add(key)
    const view = targetView(port, binding, target)
    if (
      view === 'undeclared' &&
      binding.request.targets.length === 0 &&
      binding.request.mode === 'management'
    )
      continue
    if (!view || view === 'undeclared') return undefined
    if (binding.request.mode === 'runtime' && !view.view.enabled) return undefined
    views.push(view)
  }
  return views
}
export function capture(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  excluded: readonly string[],
  publication = false,
) {
  const fail = (reason: 'forbidden' | 'limit_exceeded' | 'invalid_input') => ({
    kind: 'conflict' as const,
    basis: json({ binding, failure: { kind: 'rejected', reason } }),
  })
  if (
    publication &&
    new Set(binding.request.targets.map(canonical)).size !== binding.request.targets.length
  )
    return fail('invalid_input')
  const current = readDomain(port)
  const scope = scopeRef(binding.domain)
  if (scope === null || (current && !equal(current.domain, binding.domain)))
    return fail('forbidden')
  const selected = captureTargets(port, binding, scope, excluded)
  if (selected.length > 128) return fail('limit_exceeded')
  if (publication) return capturePublications(port, binding, selected)
  const currentTargets = currentViews(port, binding, selected)
  if (!currentTargets) return fail('forbidden')
  const projection = { binding, views: currentTargets.map(current => current.view) }
  if (!withinBudget(projection)) return fail('limit_exceeded')
  const fact = json(SettingsOwnerProjectionSchema.parse(projection))
  port.provideFact(settingsAssetsProjectionFact, fact)
  return { kind: 'participated' as const, response: fact }
}

function capturePublications(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  targets: readonly SettingsTargetProjection['target'][],
) {
  const fail = (reason: 'forbidden' | 'limit_exceeded') => ({
    kind: 'conflict' as const,
    basis: json({ binding, failure: { kind: 'rejected', reason } }),
  })
  const views: Array<AssetsPublicationProjection['views'][number]> = []
  const settings: SettingsTargetProjection[] = []
  for (const target of targets) {
    const current = selectedTarget(port, binding, target)
    if (current === null || (binding.request.mode === 'runtime' && !current.holding.enabled))
      return fail('forbidden')
    const view = settingsView(current, target)
    if (view !== 'undeclared') settings.push(view.view)
    const { version, ownerRevision } = current
    views.push({
      target,
      definitionRef: version.declaration.kind === 'none' ? null : version.declaration.definitionRef,
      ownerRevision,
      publicationRef: {
        assetRef: version.assetRef,
        category: version.category,
        name: version.name,
        version: version.version,
        source: version.source,
        bodyDigest: digest(version.body),
      },
    })
  }
  const publications = AssetsPublicationProjectionSchema.parse({ binding, views })
  const projection = SettingsOwnerProjectionSchema.parse({ binding, views: settings })
  if (!withinBudget(publications) || !withinBudget(projection)) return fail('limit_exceeded')
  const publicationFact = json(publications)
  port.provideFact(settingsAssetsProjectionFact, json(projection))
  port.provideFact(assetsPublicationFact, publicationFact)
  return { kind: 'participated' as const, response: publicationFact }
}

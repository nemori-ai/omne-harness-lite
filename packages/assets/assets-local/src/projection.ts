import {
  projectSettingsSources,
  SettingsOwnerProjectionSchema,
  SettingsTargetProjectionSchema,
  SETTINGS_PAGE_BYTES,
  settingsAssetsProjectionFact,
  type SettingsProjectionBinding,
  type SettingsTargetProjection,
} from '@omne-harness/settings-local'
import type { SettingsPage, SettingsPageKey } from '@omne-harness/settings'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { canonical, digest, equal, json, scopeRef, VIEW_BUDGET, withinBudget } from './encoding.ts'
import {
  assetsPublicationFact,
  AssetsPublicationProjectionSchema,
  type AssetsPublicationProjection,
} from './publication.ts'
import { boundHolding, readDomain, readHolding, selectedVersion } from './records.ts'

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
type Scope = Readonly<{ excluded: readonly string[]; within?: readonly string[] }>
type Target = SettingsTargetProjection['target']

function captureTargets(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  scope: string,
  { excluded, within }: Scope,
): readonly Target[] {
  const targets = binding.request.targets
  if (targets.length > 0 || binding.request.mode !== 'management')
    return targets.filter(target => target.kind === 'asset')
  const held =
    within === undefined
      ? heldOutside(port, canonical(binding.domain), excluded)
      : within.filter(ref => readHolding(port, binding.domain, ref)?.state === 'held')
  return held.map(holdingRef => ({ kind: 'asset' as const, holdingRef, scopeRef: scope }))
}

const SCAN_AT_ONCE = 64
/** Holdings looked at for one page; one that finds too few with settings among them ends early. */
const SCAN_MAX = 512

function heldAfter(
  port: ParticipantPort,
  domain: SettingsProjectionBinding['domain'],
  categories: readonly string[] | undefined,
  excluded: readonly string[],
  { after, inclusive }: Readonly<{ after: string; inclusive: boolean }>,
) {
  const rangeOf = (category: string) => {
    const prefix = `[${canonical(category)},`
    return [prefix, `${prefix.slice(0, -1)}-`]
  }
  const only =
    categories === undefined
      ? ''
      : ` AND (${categories.map(() => '(capability_key > ? AND capability_key < ?)').join(' OR ')})`
  const outside = excluded
    .map(() => ' AND NOT (capability_key > ? AND capability_key < ?)')
    .join('')
  return port
    .execute(
      `SELECT record FROM al_holdings WHERE scope_key = ? AND state = 'held' AND capability_key ${inclusive ? '>=' : '>'} ?${only}${outside} ORDER BY capability_key LIMIT ?`,
      [
        canonical(domain),
        after,
        ...(categories ?? []).flatMap(rangeOf),
        ...excluded.flatMap(rangeOf),
        SCAN_AT_ONCE,
      ],
    )
    .rows.map(row => boundHolding(row[0], domain))
}

type Page = NonNullable<SettingsProjectionBinding['request']['page']>

/** The targets of one page in the order of category and name. It ends early where what they declare would take too much. */
function pagedTargets(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  page: Page,
  scope: string,
  excluded: readonly string[],
) {
  const extent = String(readDomain(port)?.revision ?? 0)
  const targets: Target[] = []
  if (page.kind !== 'asset') return { targets, page: undefined }
  let last = page.after
  let bytes = 0
  const upTo = (next: SettingsPageKey | null) => ({ targets, page: { next, extent } })
  for (let scanned = 0; scanned < SCAN_MAX; scanned += SCAN_AT_ONCE) {
    const from = {
      after: last === null ? '' : canonical(last),
      inclusive: scanned === 0 && page.inclusive === true,
    }
    const rows = heldAfter(port, binding.domain, page.categories, excluded, from)
    for (const holding of rows) {
      if (targets.length === page.limit) return upTo(last)
      const declaration = selectedVersion(port, holding)?.version.declaration
      if (declaration?.kind !== 'none') {
        bytes += Buffer.byteLength(canonical(declaration ?? null))
        if (targets.length > 0 && bytes > SETTINGS_PAGE_BYTES) return upTo(last)
        targets.push({ kind: 'asset', holdingRef: holding.holdingRef, scopeRef: scope })
      }
      last = [holding.category, holding.name]
    }
    if (rows.length < SCAN_AT_ONCE) return upTo(null)
  }
  return upTo(last)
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
  within: Scope,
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
  const { request } = binding
  const { targets: selected, page } =
    request.page === undefined
      ? { targets: captureTargets(port, binding, scope, within), page: undefined }
      : pagedTargets(port, binding, request.page, scope, within.excluded)
  if (selected.length > 128) return fail('limit_exceeded')
  if (publication) return capturePublications(port, binding, selected, page)
  const currentTargets = currentViews(port, binding, selected)
  if (!currentTargets) return fail('forbidden')
  const views = currentTargets.map(current => current.view)
  const projection = { binding, views, ...(page === undefined ? {} : { page }) }
  if (!withinBudget(projection, VIEW_BUDGET)) return fail('limit_exceeded')
  const fact = json(SettingsOwnerProjectionSchema.parse(projection))
  port.provideFact(settingsAssetsProjectionFact, fact)
  return { kind: 'participated' as const, response: fact }
}

function capturePublications(
  port: ParticipantPort,
  binding: SettingsProjectionBinding,
  targets: readonly Target[],
  page: SettingsPage | undefined,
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
  const paged = page === undefined ? {} : { page }
  const publications = AssetsPublicationProjectionSchema.parse({ binding, views, ...paged })
  const projection = SettingsOwnerProjectionSchema.parse({ binding, views: settings, ...paged })
  if (!withinBudget(publications, VIEW_BUDGET) || !withinBudget(projection, VIEW_BUDGET))
    return fail('limit_exceeded')
  const publicationFact = json(publications)
  port.provideFact(settingsAssetsProjectionFact, json(projection))
  port.provideFact(assetsPublicationFact, publicationFact)
  return { kind: 'participated' as const, response: publicationFact }
}

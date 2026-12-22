import { settingsIdentity } from '@omne-harness/settings'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import type { DomainRef } from '@omne-harness/sql-contract'
import { canonical, equal, scopeRef, withinBudget } from './encoding.ts'
import {
  assetKey,
  readAsset,
  readDomain,
  readHolding,
  readVersion,
  selectedVersion,
  validateDeclaration,
} from './records.ts'
import {
  holdingSchema,
  type Holding,
  type Mutation,
  type MutationBinding,
  type InstallReleaseCommand,
  type ReleaseItemOutcome,
  type Failure,
  type Summary,
  type Version,
} from './schema.ts'

function rejected(reason: Failure['reason']): Failure {
  return { kind: 'rejected', reason }
}
function nextRevision(port: ParticipantPort, domain: DomainRef): number {
  const current = readDomain(port)
  const revision = (current?.revision ?? 0) + 1
  if (revision >= Number.MAX_SAFE_INTEGER) throw new RangeError('Assets revision exhausted')
  port.execute(
    'INSERT INTO al_domain (id, record) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET record=excluded.record',
    [canonical({ domain, revision })],
  )
  return revision
}
/** A version and its asset summary are written by the same command, so in the same transaction. */
function writeVersion(port: ParticipantPort, version: Version, summary: Summary | null) {
  const { domain, assetRef } = version
  const key = canonical([domain, assetRef, version.version])
  port.execute('INSERT INTO al_versions (version_key, record) VALUES (?, ?)', [
    key,
    canonical(version),
  ])
  if (summary === null) return
  port.execute('INSERT INTO al_summaries (version_key, record) VALUES (?, ?)', [
    key,
    canonical({ domain, assetRef, version: version.version, summary }),
  ])
}
/** What a version is: its declaration counts by what it means, not by its wording or version label. */
function meaningOf(version: Omit<Version, 'ownerRevision' | 'publisher'>) {
  const { declaration } = version
  return {
    ...version,
    declaration:
      declaration.kind === 'none'
        ? declaration
        : { kind: declaration.kind, identity: settingsIdentity(declaration.definition) },
  }
}
function publish(
  port: ParticipantPort,
  domain: DomainRef,
  command: Extract<Mutation, { kind: 'publish' }>,
) {
  const current = readAsset(port, domain, command.assetRef)
  const old = readVersion(port, domain, command.assetRef, command.version)
  const value = {
    domain,
    assetRef: command.assetRef,
    category: command.category,
    name: command.name,
    version: command.version,
    source: command.source,
    body: command.body,
    declaration: command.declaration,
  }
  validateDeclaration(value)
  if (old) {
    const { publisher: _kept, ownerRevision: _revision, ...recorded } = old
    if (!equal(meaningOf(recorded), meaningOf(value))) return rejected('version_conflict')
  }
  if (current && (current.category !== command.category || current.name !== command.name))
    return rejected('identity_conflict')
  if ((current?.revision ?? 0) !== command.expectedRevision) return rejected('revision_conflict')
  if (old) return { revision: current?.revision ?? 0, changed: false }
  if (current?.revision === Number.MAX_SAFE_INTEGER - 1) return rejected('limit_exceeded')
  if (!withinBudget({ ...value, ownerRevision: Number.MAX_SAFE_INTEGER }))
    return rejected('limit_exceeded')
  const ownerRevision = nextRevision(port, domain)
  const publisher = command.publisher === undefined ? {} : { publisher: command.publisher }
  writeVersion(port, { ...value, ownerRevision, ...publisher }, command.summary)
  const asset = {
    domain,
    assetRef: command.assetRef,
    category: command.category,
    name: command.name,
    latestVersion: command.version,
    revision: (current?.revision ?? 0) + 1,
    ownerRevision,
  }
  port.execute(
    'INSERT INTO al_assets (asset_key, record) VALUES (?, ?) ON CONFLICT(asset_key) DO UPDATE SET record=excluded.record',
    [assetKey(domain, command.assetRef), canonical(asset)],
  )
  return { revision: asset.revision, changed: true }
}
function writeHolding(port: ParticipantPort, holding: Holding) {
  port.execute(
    'INSERT INTO al_holdings (scope_key, holding_ref, asset_ref, capability_key, state, record) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope_key, holding_ref) DO UPDATE SET state=excluded.state, record=excluded.record',
    [
      canonical(holding.domain),
      holding.holdingRef,
      holding.assetRef,
      canonical([holding.category, holding.name]),
      holding.state,
      canonical(holding),
    ],
  )
}
/** Another holding of this capability is held in the domain: there is one at most. */
function occupied(
  port: ParticipantPort,
  domain: DomainRef,
  capability: Readonly<{ category: string; name: string }>,
): boolean {
  const found = port.execute(
    "SELECT holding_ref FROM al_holdings WHERE scope_key = ? AND capability_key = ? AND state = 'held' LIMIT 1",
    [canonical(domain), canonical([capability.category, capability.name])],
  ).rows[0]
  return found !== undefined
}
function hold(
  port: ParticipantPort,
  domain: DomainRef,
  command: Extract<Mutation, { kind: 'hold' }>,
) {
  if (command.scopeRef !== scopeRef(domain)) return rejected('forbidden')
  const current = readHolding(port, domain, command.holdingRef)
  if (current) return rejected(current.state === 'removed' ? 'holding_removed' : 'holding_exists')
  const asset = readAsset(port, domain, command.assetRef)
  if (!asset) return rejected('missing_definition')
  if (occupied(port, domain, asset)) return rejected('holding_exists')
  const holding = holdingSchema.parse({
    domain,
    holdingRef: command.holdingRef,
    scopeRef: command.scopeRef,
    assetRef: command.assetRef,
    category: asset.category,
    name: asset.name,
    revision: 1,
    ownerRevision: 0,
    state: 'held',
    enabled: true,
    selection: command.selection,
    sourceLayout: command.sources,
    grants: command.grants,
  })
  if (!selectedVersion(port, holding)) return rejected('invalid_selection')
  holding.ownerRevision = nextRevision(port, domain)
  writeHolding(port, holding)
  return { revision: 1, changed: true }
}
function changedHolding(
  holding: Holding,
  change: Extract<Mutation, { kind: 'changeHolding' }>['change'],
): Holding {
  switch (change.kind) {
    case 'remove':
      return { ...holding, state: 'removed' }
    case 'withdraw':
      return { ...holding, state: 'withdrawn' }
    case 'restore':
      return { ...holding, state: 'held' }
    case 'setEnabled':
      return { ...holding, enabled: change.enabled }
    case 'selectVersion':
      return { ...holding, selection: change.selection }
    case 'updateSources':
      return {
        ...holding,
        sourceLayout: change.sources,
        grants: change.grants,
      }
    case 'updateGrants':
      return { ...holding, grants: change.grants }
  }
}
function changeHolding(
  port: ParticipantPort,
  domain: DomainRef,
  command: Extract<Mutation, { kind: 'changeHolding' }>,
) {
  if (command.scopeRef !== scopeRef(domain)) return rejected('forbidden')
  const current = readHolding(port, domain, command.holdingRef)
  if (!current) return rejected('missing_definition')
  if (current.revision !== command.expectedRevision) return rejected('revision_conflict')
  if (current.state === 'removed')
    return command.change.kind === 'remove'
      ? { revision: current.revision, changed: false }
      : rejected('holding_removed')
  const { kind } = command.change
  if (current.state === 'withdrawn' && kind !== 'withdraw' && kind !== 'restore')
    return rejected('holding_withdrawn')
  if (current.state === 'withdrawn' && kind === 'restore' && occupied(port, domain, current))
    return rejected('holding_exists')
  const next = holdingSchema.safeParse(changedHolding(current, command.change))
  if (!next.success) return rejected('invalid_input')
  if (!selectedVersion(port, next.data)) return rejected('invalid_selection')
  if (equal(current, next.data)) return { revision: current.revision, changed: false }
  if (current.revision === Number.MAX_SAFE_INTEGER - 1) return rejected('limit_exceeded')
  const holding = {
    ...next.data,
    revision: current.revision + 1,
    ownerRevision: nextRevision(port, domain),
  }
  writeHolding(port, holding)
  return { revision: holding.revision, changed: true }
}
/** The holding selects the version submitted: a new one follows it when it is the latest, else is pinned to it. */
function holdPublished(
  port: ParticipantPort,
  domain: DomainRef,
  command: Extract<Mutation, { kind: 'publishAndHold' }>,
) {
  const { operationId, assetRef, version, holding } = command
  const current = readHolding(port, domain, holding.holdingRef)
  if (!current) {
    const latest = readAsset(port, domain, assetRef)?.latestVersion === version
    return hold(port, domain, {
      kind: 'hold',
      operationId,
      assetRef,
      selection: latest ? { kind: 'follow' } : { kind: 'pinned', version },
      ...holding,
    })
  }
  if (current.state === 'removed') return rejected('holding_removed')
  if (current.state === 'withdrawn') return rejected('holding_withdrawn')
  if (current.assetRef !== assetRef) return rejected('holding_exists')
  if (selectedVersion(port, current)?.version.version === version)
    return { revision: current.revision, changed: false }
  return changeHolding(port, domain, {
    kind: 'changeHolding',
    operationId,
    holdingRef: holding.holdingRef,
    scopeRef: holding.scopeRef,
    expectedRevision: current.revision,
    change: { kind: 'selectVersion', selection: { kind: 'pinned', version } },
  })
}
/** One transaction: a rejection of the holding rolls back the version written before it. */
function publishAndHold(
  port: ParticipantPort,
  domain: DomainRef,
  command: Extract<Mutation, { kind: 'publishAndHold' }>,
) {
  if (command.holding.scopeRef !== scopeRef(domain)) return rejected('forbidden')
  const published = publish(port, domain, { ...command, kind: 'publish' })
  if ('kind' in published) return published
  const held = holdPublished(port, domain, command)
  if ('kind' in held) return held
  return { revision: published.revision, changed: published.changed || held.changed }
}
function installRelease(port: ParticipantPort, domain: DomainRef, command: InstallReleaseCommand) {
  for (const item of command.items)
    if (item.holding.scopeRef !== scopeRef(domain)) return rejected('forbidden')
  if (!withinBudget(command.items)) return rejected('limit_exceeded')
  let changed = false
  const outcomes: ReleaseItemOutcome[] = []
  for (const item of command.items) {
    const current = readAsset(port, domain, item.assetRef)
    const published = publish(port, domain, {
      kind: 'publish',
      operationId: command.operationId,
      assetRef: item.assetRef,
      expectedRevision: current?.revision ?? 0,
      category: item.category,
      name: item.name,
      version: item.version,
      source: item.source,
      body: item.body,
      declaration: item.declaration,
      summary: item.summary,
      ...(item.publisher === undefined ? {} : { publisher: item.publisher }),
    })
    if ('kind' in published) return published
    changed = changed || published.changed
    const existing = readHolding(port, domain, item.holding.holdingRef)
    if (existing === null) {
      const held = hold(port, domain, {
        kind: 'hold',
        operationId: command.operationId,
        holdingRef: item.holding.holdingRef,
        scopeRef: item.holding.scopeRef,
        assetRef: item.assetRef,
        selection: { kind: 'pinned', version: item.version },
        sources: item.holding.sources,
        grants: item.holding.grants,
      })
      if ('kind' in held) return held
      changed = changed || held.changed
      outcomes.push({
        assetRef: item.assetRef,
        holdingRef: item.holding.holdingRef,
        status: 'ready',
      })
      continue
    }
    if (existing.assetRef !== item.assetRef) return rejected('holding_exists')
    if (existing.state === 'removed') {
      outcomes.push({
        assetRef: item.assetRef,
        holdingRef: item.holding.holdingRef,
        status: 'inactive',
      })
      continue
    }
    let holding = existing
    if (holding.state === 'withdrawn') {
      const restored = changeHolding(port, domain, {
        kind: 'changeHolding',
        operationId: command.operationId,
        holdingRef: item.holding.holdingRef,
        scopeRef: item.holding.scopeRef,
        expectedRevision: holding.revision,
        change: { kind: 'restore' },
      })
      if ('kind' in restored) {
        if (restored.reason !== 'holding_exists') return restored
        outcomes.push({
          assetRef: item.assetRef,
          holdingRef: item.holding.holdingRef,
          status: 'inactive',
        })
        continue
      }
      changed = changed || restored.changed
      const next = readHolding(port, domain, item.holding.holdingRef)
      if (next === null) return rejected('missing_definition')
      holding = next
    }
    if (selectedVersion(port, holding)?.version.version !== item.version) {
      const selected = changeHolding(port, domain, {
        kind: 'changeHolding',
        operationId: command.operationId,
        holdingRef: item.holding.holdingRef,
        scopeRef: item.holding.scopeRef,
        expectedRevision: holding.revision,
        change: { kind: 'selectVersion', selection: { kind: 'pinned', version: item.version } },
      })
      if ('kind' in selected) return selected
      changed = changed || selected.changed
      const next = readHolding(port, domain, item.holding.holdingRef)
      if (next === null) return rejected('missing_definition')
      holding = next
    }
    outcomes.push({
      assetRef: item.assetRef,
      holdingRef: item.holding.holdingRef,
      status: holding.enabled ? 'ready' : 'inactive',
    })
  }
  return {
    kind: 'committed' as const,
    operationId: command.operationId,
    revision: readDomain(port)?.revision ?? 0,
    changed,
    items: outcomes,
  }
}
function apply(port: ParticipantPort, domain: DomainRef, command: Mutation) {
  switch (command.kind) {
    case 'publish':
      return publish(port, domain, command)
    case 'publishAndHold':
      return publishAndHold(port, domain, command)
    case 'hold':
      return hold(port, domain, command)
    case 'changeHolding':
      return changeHolding(port, domain, command)
    case 'installRelease':
      return installRelease(port, domain, command)
  }
}
export function mutate(port: ParticipantPort, binding: MutationBinding) {
  const { domain, command } = binding
  const current = readDomain(port)
  if (scopeRef(domain) === null || (current && !equal(current.domain, domain)))
    return rejected('forbidden')
  if (current?.revision === Number.MAX_SAFE_INTEGER - 1) return rejected('limit_exceeded')
  const result = apply(port, domain, command)
  return 'kind' in result
    ? result
    : { kind: 'committed' as const, operationId: command.operationId, ...result }
}

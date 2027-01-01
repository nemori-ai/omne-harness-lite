import { awaitsOutcome, isLoopDetachAction } from '@omne-harness/agent-contract'
import type { ToolLedgerStore, ToolSourceGuard } from '@omne-harness/tool'
import { canonicalDigest, type AccessVerdict, type CallRecord } from '@omne-harness/tool'
import { fail } from '@omne-harness/operation-result'
import type { Adoption, FixedToolRequest } from '@omne-harness/tool-contract'
import { fixedRequestReference, type ToolSourceEntry } from '@omne-harness/tool-contract/provider'
import {
  commandStanding,
  SOURCE_ENTRY_SETTINGS,
  TARGET_CHANGED,
  TARGET_GONE,
  TOOL_FORWARDING_OWNER,
  TOOL_PROGRAM_OWNER,
  type CommandStanding,
  type LocalToolCatalogView,
  type ToolTargetAvailability,
} from '@omne-harness/tool-host-local'
import type { SourcedEntries } from '../../entry/tool-entry-sources.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import { targetResidency, type TargetView } from '../../entry/tool-target-residency.ts'

const requestDigest = (request: FixedToolRequest): string =>
  canonicalDigest(fixedRequestReference(request))

export function withTargetResidency(
  original: ToolSourceGuard<unknown>,
  store: ToolLedgerStore,
  residency: ToolTargetAvailability<unknown>,
): ToolSourceGuard<unknown> {
  return {
    async verify(input) {
      const source = await original.verify(input)
      if (source.kind !== 'trusted') return source
      const current = await store.read({ kind: 'call', tenant: input.tenant, call: input.call })
      if (current.kind !== 'complete')
        return { kind: 'unavailable', diagnostic: 'The original Tool admission is unavailable.' }
      const row = current.records.find(record => record.kind === 'call')
      if (row?.kind === 'call') {
        const call = row.call
        if (
          call.call !== input.call ||
          call.admission !== input.operation ||
          canonicalDigest(call.tenant) !== canonicalDigest(input.tenant) ||
          requestDigest(call.request) !== requestDigest(input.request)
        )
          return { kind: 'forged', reason: 'The source disagrees with the admitted Tool call.' }
        return source
      }
      const verdict = await residency.qualify(input)
      return verdict.kind === 'allowed' ? source : verdict
    },
  }
}

/** What the view must say of the target, by who consumes the call; a program may call any tool it lists. */
const AGENT = '@omne-harness/agent'
const REQUIRED: Readonly<Partial<Record<string, Parameters<typeof targetResidency>[3]>>> = {
  [AGENT]: 'resident',
  [TOOL_FORWARDING_OWNER]: 'nonresident',
  [TOOL_PROGRAM_OWNER]: 'listed',
}

/** A call a loop makes for itself is like a program's: its definition named the tool, so the view only has to list it. */
function requiredOf({ owner, position }: FixedToolRequest['consumer']) {
  if (owner === AGENT && (awaitsOutcome(position) || isLoopDetachAction(position))) return 'listed'
  return REQUIRED[owner]
}

export function currentTargetResidency(
  view: () => TargetView | undefined,
  sourced?: () => SourcedEntries,
): ToolTargetAvailability<unknown> {
  return {
    async qualify(input) {
      const required = requiredOf(input.request.consumer)
      if (required === undefined) return { kind: 'allowed' }
      const target = await targetResidency(
        view(),
        input,
        input.request.availability,
        required,
        sourced?.(),
      )
      if ('ok' in target) return { kind: 'allowed' }
      return target.failure.kind === 'denied'
        ? { kind: 'denied', reason: target.failure.action }
        : { kind: 'unavailable', diagnostic: 'The current target residency cannot be verified.' }
    },
  }
}

type Target = Parameters<ToolTargetAvailability<unknown>['qualify']>[0]
type Accepted = Extract<Target['request']['availability'], { kind: 'available' }>
type Judged = CommandStanding | 'unread'
type Waited = Readonly<{
  view(): TargetView | undefined
  sourced(): SourcedEntries
  mayStillCome(tenant: Target['tenant'], name: string): Promise<boolean>
  /** The release whole: with the tools of the official Plugins that are not up now. */
  release(): ToolRelease
}>

const sameAdoption = (left: Adoption, right: Adoption): boolean =>
  canonicalDigest(left) === canonicalDigest(right)

/** A source may not have listed since the service started, or have listed while something it reads was away: only what it says when asked now ends a call. */
async function inSource(
  { sourced: sourcedNow, mayStillCome }: Waited,
  { request, ...asker }: Target,
  accepted: Accepted,
): Promise<Judged> {
  const sourced = sourcedNow()
  const { name } = accepted.definition
  const standingIn = (entry: ToolSourceEntry) => commandStanding(accepted, entry, request.command)
  const known = sourced.entry(asker, name)
  if (known !== undefined && standingIn(known) === 'stands') return 'stands'
  const seen = await sourced.look(asker, name)
  if (seen.kind === 'listed') return standingIn(seen.entry)
  if (seen.kind === 'unread') return 'unread'
  return (await mayStillCome(asker.tenant, name)) ? 'unread' : 'gone'
}

/** The tools of the release are known whole from its manifest, also while their Plugin is down; what their commands are now, only of those that are up. */
function inRelease(
  release: ToolRelease,
  entries: LocalToolCatalogView['entries'],
  accepted: Accepted,
  command: string | null,
): Judged {
  if (release.kind !== 'trusted') return 'unread'
  const { name, adoption } = accepted.definition
  const shipped = release.manifest.entries.find(({ asset }) => asset.name === name)
  if (shipped === undefined) return 'gone'
  const { executor } = shipped.module
  if (!sameAdoption(executor, accepted.executor)) return 'changed'
  if (sameAdoption(shipped.asset.adoption, adoption)) return 'stands'
  const definition = entries.find(
    ({ key }) => key.layer.kind === 'official' && key.asset.name === name,
  )?.knownDefinition
  return definition === undefined
    ? 'unread'
    : commandStanding(accepted, { definition, executor }, command)
}

function standingTarget(waited: Waited): ToolTargetAvailability<unknown> {
  const { view, release } = waited
  const judged = async (
    input: Target,
    entries: LocalToolCatalogView['entries'],
  ): Promise<Judged> => {
    const { availability, command, settings } = input.request
    if (availability.kind !== 'available') return 'gone'
    if (availability.layer.kind === 'official')
      return inRelease(release(), entries, availability, command)
    return sameAdoption(settings, SOURCE_ENTRY_SETTINGS)
      ? inSource(waited, input, availability)
      : // A tool a tenant holds runs in one segment, so no call of one waits.
        'unread'
  }
  return {
    async qualify(input) {
      if (requiredOf(input.request.consumer) === undefined) return { kind: 'allowed' }
      const read = (await view()?.read(input)) ?? NO_VIEW
      if ('failure' in read)
        return read.failure.kind === 'denied'
          ? { kind: 'denied', reason: read.failure.action }
          : { kind: 'unavailable', diagnostic: 'What the session may call cannot be read.' }
      return VERDICTS[await judged(input, read.ok.entries)]
    },
  }
}

const NO_VIEW = fail({
  kind: 'unavailable',
  dependency: 'toolCatalogView',
  diagnostic: 'The current target view is absent.',
} as const)

const VERDICTS: Readonly<Record<Judged, AccessVerdict>> = {
  stands: { kind: 'allowed' },
  changed: { kind: 'denied', reason: TARGET_CHANGED },
  gone: { kind: 'denied', reason: TARGET_GONE },
  unread: {
    kind: 'unavailable',
    diagnostic: 'It cannot be told yet whether the command of the call is still offered.',
  },
}

const hasWaited = ({ state, start }: CallRecord): boolean =>
  state.phase === 'suspended' || start?.kind === 'resume'

export function admittedTargetResidency(
  store: ToolLedgerStore,
  residency: ToolTargetAvailability<unknown>,
  waited: Waited,
): ToolTargetAvailability<unknown> {
  const unavailable = () => ({
    kind: 'unavailable' as const,
    diagnostic: 'The original Tool admission is unavailable.',
  })
  const standing = standingTarget(waited)
  return {
    async qualify(input) {
      try {
        const current = await store.read({ kind: 'call', tenant: input.tenant, call: input.call })
        if (current.kind !== 'complete') return unavailable()
        const rows = current.records.filter(record => record.kind === 'call')
        if (rows.length !== 1 || rows[0]?.kind !== 'call') return unavailable()
        const call = rows[0].call
        if (
          call.call !== input.call ||
          canonicalDigest(call.tenant) !== canonicalDigest(input.tenant) ||
          requestDigest(call.request) !== requestDigest(input.request)
        )
          return { kind: 'denied', reason: 'The target disagrees with the original Tool call.' }
        return await (hasWaited(call) ? standing : residency).qualify(input)
      } catch {
        return unavailable()
      }
    },
  }
}

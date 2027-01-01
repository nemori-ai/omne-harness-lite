import { awaitsOutcome, isLoopDetachAction } from '@omne-harness/agent-contract'
import type { ToolLedgerStore, ToolSourceGuard } from '@omne-harness/tool'
import { canonicalDigest, type CallRecord } from '@omne-harness/tool'
import type { Adoption, FixedToolRequest } from '@omne-harness/tool-contract'
import { fixedRequestReference } from '@omne-harness/tool-contract/provider'
import {
  SOURCE_ENTRY_SETTINGS,
  TOOL_FORWARDING_OWNER,
  TOOL_PROGRAM_OWNER,
  type ToolTargetAvailability,
} from '@omne-harness/tool-host-local'
import type { SourcedEntries } from '../../entry/tool-entry-sources.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import {
  NOT_INCLUDED,
  targetResidency,
  type TargetView,
} from '../../entry/tool-target-residency.ts'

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

/** Whether a tool the view does not hold was replaced or taken away. An official Plugin may be down for now, and after a restart what a tenant brings comes in over time: until it is read, or its source lists it, nobody can tell. */
export function targetGone(
  view: () => TargetView | undefined,
  sourced: () => SourcedEntries,
  wholeRelease: () => ToolRelease,
): (input: Target) => Promise<boolean> {
  return async input => {
    const { availability, settings } = input.request
    if (availability.kind !== 'available') return true
    const { name, adoption } = availability.definition
    const isSame = (found: Adoption) => canonicalDigest(found) === canonicalDigest(adoption)
    if (availability.layer.kind === 'official') {
      const release = wholeRelease()
      return (
        release.kind === 'trusted' &&
        !release.manifest.entries.some(({ asset }) => asset.name === name && isSame(asset.adoption))
      )
    }
    // Its source may have listed it since it was missed: the very same one is no replacement.
    const listed = sourced().entry(input, name)
    if (listed !== undefined) return !isSame(listed.definition.adoption)
    if (canonicalDigest(settings) === canonicalDigest(SOURCE_ENTRY_SETTINGS)) return false
    const read = await view()?.read(input)
    if (read === undefined || 'failure' in read) return false
    const held = read.ok.entries.filter(({ key }) => key.asset.name === name)
    if (held.length > 0) return !held.some(({ key }) => isSame(key.asset.adoption))
    return availability.layer.kind === 'tenant' && read.ok.unread !== true
  }
}

const UNREAD = {
  kind: 'unavailable',
  diagnostic: 'The tool of the call is not listed by what could be read so far.',
} as const

const hasWaited = ({ state, start }: CallRecord): boolean =>
  state.phase === 'suspended' || start?.kind === 'resume'

export function admittedTargetResidency(
  store: ToolLedgerStore,
  residency: ToolTargetAvailability<unknown>,
  isGone: (input: Target) => Promise<boolean>,
): ToolTargetAvailability<unknown> {
  const unavailable = () => ({
    kind: 'unavailable' as const,
    diagnostic: 'The original Tool admission is unavailable.',
  })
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
        const verdict = await residency.qualify(input)
        const isMissing = verdict.kind === 'denied' && verdict.reason === NOT_INCLUDED
        return isMissing && hasWaited(call) && !(await isGone(input)) ? UNREAD : verdict
      } catch {
        return unavailable()
      }
    },
  }
}

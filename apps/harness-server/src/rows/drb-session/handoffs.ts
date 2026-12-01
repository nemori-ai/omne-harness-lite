import type { Handoffs, PortAnswer } from '@omne-harness/drb-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  parseInputSourceName,
  sourceRequestIdentities,
  type InputSourceDeclaration,
  type InputSourceName,
  type SessionDirectory,
  type SessionId,
} from '@omne-harness/session-contract'
import type { SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { refusalOf, sourceInputOf } from '../session-input-sources/port.ts'
import { unarchived } from './consumers.ts'

export const DRB_HANDOFF_SOURCE = parseInputSourceName('drb.handoff') as InputSourceName

/** The source a handoff enters a session as: asked by a person of the tenant, it wakes the session. */
export function drbHandoffSource(): InputSourceDeclaration {
  return {
    name: DRB_HANDOFF_SOURCE,
    label: 'DRB',
    accepts: { subject: 'member' },
    wake: 'always',
  }
}

export type HandoffReads = Readonly<{
  directory(): SessionDirectory<unknown> | undefined
  system: unknown
  accept(): SessionService['work']['accept'] | undefined
}>

const PAGE = 200
const ARCHIVED: PortAnswer = { kind: 'refused', reason: 'the session is archived' }
const ABSENT: PortAnswer = { kind: 'refused', reason: 'there is no such session of this tenant' }
const NO_TENANT: PortAnswer = { kind: 'refused', reason: 'the tenant is no tenant of Session' }

async function archived(
  reads: HandoffReads,
  tenant: TenantId,
  session: string,
): Promise<boolean | PortAnswer> {
  const directory = reads.directory()
  if (directory === undefined)
    return { kind: 'unavailable', reason: 'the session directory is not there' }
  let after: string | null = null
  do {
    const page = await directory.listArchived({
      principal: reads.system,
      tenant,
      after,
      limit: PAGE,
      from: null,
      to: null,
      by: null,
      titleContains: null,
    })
    if ('failure' in page)
      return { kind: 'unavailable', reason: `the session directory answered ${page.failure.kind}` }
    if (page.ok.items.some(item => item.session === session)) return true
    after = page.ok.next
  } while (after !== null)
  return false
}

/** DRB's handoffs port over Session: one input to the session named, through the intake as the asker,
 * under DRB's own source; its ids come from the request key, so the same handoff again is the same input. */
export function drbHandoffs(reads: HandoffReads): Handoffs {
  return {
    async able(asker, to) {
      const legal = tenantCodec.parse(asker.tenant)
      if (!legal.ok) return NO_TENANT
      const items = await unarchived(reads, legal.value)
      if ('kind' in items) return items
      if (items.some(item => item.session === to && item.lifecycle !== 'archived'))
        return { kind: 'done' }
      const gone = await archived(reads, legal.value, to)
      if (typeof gone !== 'boolean') return gone
      return gone ? ARCHIVED : ABSENT
    },

    async hand(asker, to, input, words) {
      const legal = tenantCodec.parse(asker.tenant)
      if (!legal.ok) return NO_TENANT
      const accept = reads.accept()
      if (accept === undefined) return { kind: 'unavailable', reason: 'Session is not there now' }
      if (words === '') return { kind: 'refused', reason: 'a handoff says what to take over' }
      const send = {
        source: DRB_HANDOFF_SOURCE,
        session: to as SessionId,
        text: words,
        request: input,
      }
      const ids = sourceRequestIdentities({ ...send, tenant: legal.value })
      const value = sourceInputOf('@omne-harness/drb', send, ids.input)
      if ('refused' in value) return { kind: 'refused', reason: value.refused }
      const request = { principal: asker.principal, tenant: legal.value, session: send.session }
      const answer = await accept({ ...request, value, operation: ids.accept }).catch(() => null)
      if (answer === null) return { kind: 'unknown' }
      if ('ok' in answer) return { kind: 'done' }
      const { failure } = answer
      if (failure.kind === 'commit-unknown') return { kind: 'unknown' }
      if (failure.kind === 'unavailable' || failure.kind === 'quarantined')
        return { kind: 'unavailable', reason: `the session answered ${failure.kind}` }
      return { kind: 'refused', reason: refusalOf(failure) }
    },
  }
}

import { createHash } from 'node:crypto'
import type { Handoffs, PortAnswer } from '@omne-harness/drb-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  parseInputSourceName,
  sourceRequestIdentities,
  type InputId,
  type InputSourceDeclaration,
  type InputSourceName,
  type RoutedInput,
  type SessionDirectory,
  type SessionId,
} from '@omne-harness/session-contract'
import type { SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { refusalOf } from '../session-input-sources/port.ts'
import { answered, unarchived } from './consumers.ts'

export const DRB_HANDOFF_SOURCE = parseInputSourceName('drb.handoff') as InputSourceName

/** The source a handoff enters a session as: DRB's own component sends it, and it wakes the session. */
export function drbHandoffSource(component: string): InputSourceDeclaration {
  return {
    name: DRB_HANDOFF_SOURCE,
    label: 'DRB',
    accepts: { subject: 'system', component, screened: false },
    wake: 'always',
  }
}

/** A system part authors system reminders only: the handoff is one, its identities from the input identity. */
function reminderInput(
  text: string,
  request: string,
  input: InputId,
): Extract<RoutedInput, { kind: 'ordinary' }> {
  const id = createHash('sha256').update(`drb-handoff/1:message/${input}`).digest('hex')
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text,
      },
    ],
  } as unknown as Extract<RoutedInput, { kind: 'ordinary' }>['message']
  return {
    kind: 'ordinary',
    input,
    message,
    origin: { owner: '@omne-harness/drb', record: request, revision: '1', digest: `sha256:${id}` },
    source: DRB_HANDOFF_SOURCE,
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
      return {
        kind: 'unavailable',
        reason: `the session directory answered ${answered(page.failure)}`,
      }
    if (page.ok.items.some(item => item.session === session)) return true
    after = page.ok.next
  } while (after !== null)
  return false
}

/** DRB's handoffs port over Session: DRB is an input source of the session named, so the input goes in as DRB's own
 * component under its source (who may hand it over was decided where it was asked); the same request key is the same input. */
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
      const value = reminderInput(send.text, send.request, ids.input)
      const request = { principal: reads.system, tenant: legal.value, session: send.session }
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

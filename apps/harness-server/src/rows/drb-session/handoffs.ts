import { createHash } from 'node:crypto'
import type {
  HandAnswer,
  Handoffs,
  HandoffStanding,
  PortAnswer,
  PortRead,
} from '@omne-harness/drb-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  parseInputSourceName,
  type InputId,
  type InputSourceDeclaration,
  type InputSourceName,
  type RoutedInput,
  type SessionId,
  type WorkFate,
  type WorkPort,
} from '@omne-harness/session-contract'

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

/** Where a handoff stands, from where its input is; work a session handed on is not over with the run that took it. */
export function handoffStandingOf(
  to: string,
  { session, fate }: Extract<WorkFate, { kind: 'known' }>,
): HandoffStanding {
  const wentOn = session === to ? {} : { session }
  switch (fate.kind) {
    case 'pending':
      return { kind: 'waiting', returnedFrom: fate.returnedFrom, ...wentOn }
    case 'taken':
      return { kind: 'working', run: fate.run, ...wentOn }
    case 'answered':
      return fate.terminal === 'active' || fate.continuedBy !== undefined
        ? { kind: 'working', run: fate.run, ...wentOn }
        : { kind: 'ended', outcome: fate.terminal, run: fate.run, ...wentOn }
    case 'settled':
      return { kind: 'settled', by: fate.by, ...wentOn }
    case 'refused':
      return { kind: 'not-taken', reason: fate.reason, ...wentOn }
  }
}

const refused = (reason: string) => ({ kind: 'refused', reason }) as const
const unavailable = (reason: string) => ({ kind: 'unavailable', reason }) as const
const NO_TENANT = refused('the tenant is no tenant of Session')

/** DRB's handoffs port over Session: DRB is an input source of the session named, so the input goes in as DRB's own
 * component under its source (who may hand it over was decided where it was asked); the same request key is the same input. */
export function drbHandoffs(lines: Pick<WorkPort, 'standing' | 'send' | 'fate'>): Handoffs {
  return {
    async able(asker, to): Promise<PortAnswer> {
      const legal = tenantCodec.parse(asker.tenant)
      if (!legal.ok) return NO_TENANT
      const at = await lines.standing({ tenant: legal.value, session: to as SessionId })
      if (at.kind === 'none') return refused('there is no such session of this tenant')
      if (at.kind === 'on-the-way')
        return unavailable(`the session that goes on from ${at.from} is not created yet`)
      if (at.kind === 'unavailable') return unavailable('the session cannot be read now')
      return at.stands === 'archived' || at.stands === 'frozen'
        ? refused(`the session is ${at.stands}`)
        : { kind: 'done' }
    },

    async hand(asker, to, request, words): Promise<HandAnswer> {
      const legal = tenantCodec.parse(asker.tenant)
      if (!legal.ok) return NO_TENANT
      if (words === '') return refused('a handoff says what to take over')
      const sent = await lines.send({
        tenant: legal.value,
        address: to as SessionId,
        source: DRB_HANDOFF_SOURCE,
        request,
        input: id => reminderInput(words, request, id),
      })
      switch (sent.kind) {
        case 'arrived':
          return { kind: 'done', to: sent.session }
        case 'later':
          return unavailable(sent.diagnostic)
        case 'unknown':
          return { kind: 'unknown' }
        case 'refused':
          return refused(sent.detail)
      }
    },

    async fate(asker, to, request): Promise<PortRead<HandoffStanding>> {
      const legal = tenantCodec.parse(asker.tenant)
      if (!legal.ok) return { kind: 'read', value: { kind: 'absent' } }
      const known = await lines.fate({
        tenant: legal.value,
        address: to as SessionId,
        source: DRB_HANDOFF_SOURCE,
        request,
      })
      if (known.kind === 'unavailable') return unavailable(known.diagnostic)
      return {
        kind: 'read',
        value: known.kind === 'absent' ? known : handoffStandingOf(to, known),
      }
    },
  }
}

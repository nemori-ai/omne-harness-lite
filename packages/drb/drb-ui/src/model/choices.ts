import type { DrbBody, DrbProtocol } from '@omne-harness/drb-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { UNREADABLE_TEXT, readOnce, type Reading } from './reading.ts'
import { refusedText } from './words.ts'

type Client = Pick<ClientOf<DrbProtocol>, 'list' | 'show'>

/** One DRB a session may work through: its identity, its title, and whether it can be picked now. */
export type DrbChoice = Readonly<{
  drb: string
  label: string
  selectable: boolean
  note: string | null
}>

export type DrbChoiceListing =
  | Readonly<{ kind: 'listed'; choices: readonly DrbChoice[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** The DRBs of a tenant in use, for whoever shows a choice of them. */
export interface DrbChoices {
  list(tenant: string): Promise<DrbChoiceListing>
  /** The title of one DRB, in use or not; null when it cannot be read. */
  title(tenant: string, drb: string): Promise<string | null>
  /** Calls the listener when the DRBs may have changed; returns how to stop. */
  changed(listener: () => void): () => void
}

const LIMIT = 100

const choiceOf = (drb: DrbBody): DrbChoice => ({
  drb: drb.id,
  label: drb.definition.title === '' ? drb.id : drb.definition.title,
  selectable: true,
  note: null,
})

function failedText<T>(reading: Reading<T>): string {
  if (reading.kind === 'unreadable') return UNREADABLE_TEXT[reading.reason]
  return reading.kind === 'refused' ? refusedText(reading.outcome, reading.body) : ''
}

export function createDrbChoices(client: Client): DrbChoices & { touch(): void } {
  const listeners = new Set<() => void>()
  return {
    changed(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    touch() {
      for (const listener of listeners) listener()
    },
    async list(tenant) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return { kind: 'unavailable', reason: '读不懂当前的租户。' }
      const reading = await readOnce<{ drbs: readonly DrbBody[] }>(() =>
        client.list({ tenant: owner, state: 'open', text: '', limit: LIMIT }),
      )
      if (reading.kind === 'read')
        return { kind: 'listed', choices: reading.value.drbs.map(choiceOf) }
      return { kind: 'unavailable', reason: failedText(reading) }
    },
    async title(tenant, drb) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return null
      const reading = await readOnce<{ drb: DrbBody }>(() => client.show({ tenant: owner, drb }))
      const title = reading.kind === 'read' ? reading.value.drb.definition.title : ''
      return title === '' ? null : title
    },
  }
}

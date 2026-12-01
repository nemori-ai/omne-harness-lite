import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { latestFirst } from './paper.ts'
import { notSent } from './session-driver.ts'
import { sessionName, type ListAnswer, type ListedSession } from './session-list.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'list-sessions'>

/** A session someone may hand work to, as a person reads it. */
export type SessionChoice = Readonly<{ session: string; label: string }>

export type SessionChoiceListing =
  | Readonly<{ kind: 'listed'; sessions: readonly SessionChoice[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What the session interface gives whoever lets a person pick a session; what is done with it is theirs. */
export interface SessionPicker {
  list(tenant: string): Promise<SessionChoiceListing>
}

const PAGES = 10

const REASONS: Readonly<Record<string, string>> = {
  denied: '这次登录不能读这个租户的会话。',
  unavailable: '连不上服务端，读不到会话。',
  'basis-unavailable': '服务端暂时取不到依据，读不到会话。',
}

// Only a session that can take work is offered: frozen ones cannot, archived ones are not listed.
export function createSessionPicker(client: Client): SessionPicker {
  return {
    async list(tenant) {
      const owner = readTenantText(tenant)
      if (owner === undefined)
        return { kind: 'unavailable', reason: '读不出当前账户，重新登录再试。' }
      const rows: ListedSession[] = []
      let cursor: string | null = null
      for (let page = 0; page < PAGES; page += 1) {
        const at: string | null = cursor
        const answer: ListAnswer | Readonly<{ outcome: 'unavailable' }> = await notSent(
          (): Promise<ListAnswer> => client['list-sessions']({ tenant: owner, cursor: at }),
        )
        if (answer.outcome !== 'succeeded')
          return {
            kind: 'unavailable',
            reason: REASONS[answer.outcome] ?? '会话的清单读不出来。',
          }
        rows.push(...answer.body.sessions)
        cursor = answer.body.next
        if (cursor === null) break
      }
      const sessions = rows
        .filter(row => row.lifecycle !== 'frozen' && row.lifecycle !== 'archived')
        .toSorted(latestFirst)
        .map(row => ({ session: row.session, label: sessionName(row) }))
      return { kind: 'listed', sessions }
    },
  }
}

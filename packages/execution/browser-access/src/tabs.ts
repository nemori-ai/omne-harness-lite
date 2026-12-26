import type {
  AccessContribution,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import type { SeenTab, Turned } from '@omne-harness/browser'
import type { BrowserProtocol, BrowserTold } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  AgentNotices,
  BrowserPeople,
  BrowserSettings,
  HandoffCards,
  NoticeOf,
  Reach,
  SessionScopes,
} from './ports.ts'
import {
  BASIS_UNAVAILABLE,
  DENIED,
  DONE,
  INVALID,
  NOT_FOUND,
  UNKNOWN,
  reached,
} from './outcomes.ts'
import { answerOf, holdView, inputOf } from './views.ts'

type Operations = AccessContribution<BrowserProtocol>['operations']
type OfTab =
  | 'list-tabs'
  | 'read-tab'
  | 'open-tab'
  | 'close-tab'
  | 'take-tab'
  | 'lock-tab'
  | 'unlock-tab'
  | 'return-tab'

type OfHand = 'use-tab' | 'hand-file' | 'answer-tab'

export type TabsInput = Readonly<{
  prepare: (
    login: LoginIdentity,
    tenant: TenantId,
  ) => Promise<
    | Readonly<{ principal: Principal; people: BrowserPeople }>
    | typeof DENIED
    | typeof BASIS_UNAVAILABLE
  >
  scopes: () => SessionScopes | undefined
  settings: () => BrowserSettings | undefined
  notices: () => AgentNotices | undefined
  cards: () => HandoffCards | undefined
}>

/** What a commit answers when the holder did not: no browser there has no such tab. */
function unreached(reach: Readonly<{ kind: 'absent' | 'unavailable' | 'unknown' }>) {
  if (reach.kind === 'absent') return NOT_FOUND
  return reach.kind === 'unknown' ? UNKNOWN : BASIS_UNAVAILABLE
}

const conflict = <const R extends string>(reason: R) =>
  ({ outcome: 'conflict', body: { reason } }) as const
const said = (agent: BrowserTold) => ({ outcome: 'succeeded', body: { agent } }) as const

const tabView = ({ tab, url, title, busy, hold }: SeenTab, session: string) => ({
  tab,
  url,
  title,
  busy,
  session,
  hold: holdView(hold),
})

export function tabOperations(input: TabsInput): Pick<Operations, OfTab> {
  /** The gate is shut by now; whether the agent heard of it is said, and asking again tells it again. */
  async function tell(
    people: BrowserPeople,
    tenant: TenantId,
    tab: string,
    of: NoticeOf,
    turned: Turned,
  ) {
    const { scope, notice: name } = turned
    if (name === null) return said('not-needed')
    const heard = await reached(async () => ({
      kind: 'answered' as const,
      value: await input.notices()?.tell(tenant, { name, scope, tab, of }),
    }))
    if (heard.kind !== 'answered' || heard.value === undefined || heard.value === 'not-told')
      return said('not-told')
    if (of !== 'closed')
      await reached(() => people.heard(tenant, tab, name, heard.value === 'interrupted'))
    return said(heard.value === 'idle' ? 'not-needed' : 'told')
  }

  const turning =
    (
      of: NoticeOf,
      turn: (
        people: BrowserPeople,
        tenant: TenantId,
        tab: string,
      ) => Promise<Reach<Turned | 'not-found'>>,
    ): Operations['take-tab'] =>
    async (call, { tenant, tab }) => {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => turn(ready.people, tenant, tab))
      if (reach.kind !== 'answered') return unreached(reach)
      return reach.value === 'not-found'
        ? NOT_FOUND
        : tell(ready.people, tenant, tab, of, reach.value)
    }

  const choices = async (tenant: TenantId) => {
    const settings = input.settings()
    if (settings === undefined) throw new Error('the settings of the browser are not here')
    return settings.of(tenant)
  }

  return {
    async 'list-tabs'(call, { tenant, session }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.list(tenant))
      const open = reach.kind === 'answered' ? reach.value : []
      if (reach.kind === 'unavailable' || reach.kind === 'unknown') return BASIS_UNAVAILABLE
      const scopes = [...new Set(open.map(({ scope }) => scope))]
      const places = await input
        .scopes()
        ?.placesOf(ready.principal, tenant, session, scopes)
        .catch(() => undefined)
      if (places?.kind === 'denied') return DENIED
      if (places?.kind !== 'placed') return BASIS_UNAVAILABLE
      const tabs = open.flatMap(seen => {
        const place = places.of.get(seen.scope)
        return typeof place === 'object' ? [tabView(seen, place.session)] : []
      })
      const unplaced = open.filter(({ scope }) => (places.of.get(scope) ?? 'unknown') === 'unknown')
      return { outcome: 'succeeded', body: { tabs, unplaced: unplaced.length } }
    },
    async 'read-tab'(call, { tenant, tab }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.list(tenant))
      if (reach.kind !== 'answered') return reach.kind === 'absent' ? NOT_FOUND : BASIS_UNAVAILABLE
      const seen = reach.value.find(each => each.tab === tab)
      if (seen === undefined) return NOT_FOUND
      const session = await input
        .scopes()
        ?.openerOf(tenant, seen.scope)
        .catch(() => undefined)
      if (session === undefined) return BASIS_UNAVAILABLE
      return { outcome: 'succeeded', body: tabView(seen, session) }
    },
    async 'open-tab'(call, { tenant, session, url }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const scope = await input
        .scopes()
        ?.scopeOf(ready.principal, tenant, session)
        .catch(() => undefined)
      if (scope?.kind === 'denied') return DENIED
      if (scope?.kind === 'ended') return conflict('session-ended')
      if (scope?.kind !== 'scope') return BASIS_UNAVAILABLE
      const chosen = await choices(tenant).catch(() => undefined)
      if (chosen === undefined) return BASIS_UNAVAILABLE
      const reach = await reached(() =>
        ready.people.open(tenant, scope.scope, { ...chosen, url: url ?? null }),
      )
      if (reach.kind !== 'answered') return reach.kind === 'unknown' ? UNKNOWN : BASIS_UNAVAILABLE
      const opened = reach.value
      if (opened.kind === 'done') return { outcome: 'succeeded', body: { tab: opened.value } }
      if (opened.kind === 'unknown') return UNKNOWN
      if (opened.reason === 'capacity') return conflict('no-room')
      return opened.reason === 'invalidInput' ? INVALID : BASIS_UNAVAILABLE
    },
    'take-tab': turning('taken', async (people, tenant, tab) => {
      const { returnAfterMs } = await choices(tenant)
      return people.take(tenant, tab, returnAfterMs)
    }),
    'lock-tab': turning('locked', (people, tenant, tab) => people.lock(tenant, tab)),
    'close-tab': turning('closed', (people, tenant, tab) => people.close(tenant, tab)),
    async 'unlock-tab'(call, { tenant, tab }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.unlock(tenant, tab))
      if (reach.kind !== 'answered') return unreached(reach)
      return reach.value === 'unlocked' ? DONE : NOT_FOUND
    },
    async 'return-tab'(call, { tenant, tab, did }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.giveBack(tenant, tab, did))
      if (reach.kind !== 'answered') return unreached(reach)
      const back = reach.value
      if (back === 'not-found') return NOT_FOUND
      if (back.reply === null) return tell(ready.people, tenant, tab, 'returned', back)
      // The tab is back already; asked for again, the same card is answered again.
      const { token, did: answer } = back.reply
      const card = await reached(async () => ({
        kind: 'answered' as const,
        value: await input.cards()?.answer(ready.principal, tenant, token, answer),
      }))
      if (card.kind !== 'answered' || card.value === undefined || card.value === 'unknown')
        return UNKNOWN
      if (card.value === 'waits') return conflict('card-waits')
      // The call that gave the tab wakes with the answer, and its result tells the agent.
      const heard = card.value === 'answered'
      const then = await reached(() => ready.people.replied(tenant, tab, token, heard))
      if (then.kind !== 'answered') return unreached(then)
      if (then.value === 'not-found') return NOT_FOUND
      return heard ? said('told') : tell(ready.people, tenant, tab, 'returned', then.value)
    },
  }
}

/** What the person does in a page they have their hands in. */
export function handOperations({ prepare }: Pick<TabsInput, 'prepare'>): Pick<Operations, OfHand> {
  return {
    async 'use-tab'(call, { tenant, tab, by, number, inputs }) {
      const ready = await prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const batch = { by, number, inputs: inputs.map(inputOf) }
      const reach = await reached(() => ready.people.use(tenant, tab, batch))
      if (reach.kind !== 'answered') return unreached(reach)
      if (reach.value === 'done') return DONE
      if (reach.value === 'invalid') return INVALID
      return reach.value === 'not-found' ? NOT_FOUND : conflict('not-operating')
    },
    async 'hand-file'(call, { tenant, tab, ...part }) {
      const ready = await prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.handFile(tenant, tab, part))
      if (reach.kind !== 'answered') return unreached(reach)
      if (reach.value === 'taken') return DONE
      if (reach.value === 'not-found') return NOT_FOUND
      return conflict(reach.value === 'invalid' ? 'not-operating' : reach.value)
    },
    async 'answer-tab'(call, { tenant, tab, ask, answer }) {
      const ready = await prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.answer(tenant, tab, ask, answerOf(answer)))
      if (reach.kind !== 'answered') return unreached(reach)
      if (reach.value === 'done') return DONE
      return reach.value === 'not-found' ? NOT_FOUND : conflict('not-operating')
    },
  }
}

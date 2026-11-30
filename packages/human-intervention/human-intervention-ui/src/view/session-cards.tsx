import type { TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { RetryIcon, NoticeLine } from '@omne-harness/ui-kit'
import { useCallback, useMemo, useRef, useSyncExternalStore, type JSX } from 'react'
import { sheetOf, type State } from '../model/cards-machine.ts'
import type { CardsHub } from '../model/cards-hub.ts'
import type { RunsEnded } from '../model/runs-ended.ts'
import { CardArea } from './card-area.tsx'
import { lastEditorOf, useFocusHandoff } from './handoff.ts'
import { useCards, useTenant } from './use-cards.ts'
import { humanInterventionSessionCards } from '../parts.ts'

export type SessionCardsProps = Readonly<{
  hub: CardsHub
  tenant: string
  session: string
  ended?: Reader<RunsEnded>
}>

export const SESSION_CARDS_LABEL = '这个会话待答的问题'

export function SessionCards(props: SessionCardsProps): JSX.Element | null {
  const tenant = useTenant(props.tenant)
  if (tenant === undefined) return null
  return (
    <Cards
      hub={props.hub}
      tenant={tenant}
      text={props.tenant}
      session={props.session}
      ended={props.ended}
    />
  )
}

const NOTHING = (): void => {}

/** The keys of the cards whose run the client already holds the end of. */
function useEnded(
  reader: Reader<RunsEnded> | undefined,
  tenant: string,
  session: string,
  state: State,
): string {
  const subscribe = useCallback(
    (listener: () => void) => {
      let stopEnded = NOTHING
      const follow = (): void => {
        stopEnded()
        stopEnded = reader?.get()?.subscribe(tenant, listener) ?? NOTHING
      }
      follow()
      const stopReader =
        reader?.subscribe(() => {
          follow()
          listener()
        }) ?? NOTHING
      return () => {
        stopReader()
        stopEnded()
      }
    },
    [reader, tenant],
  )
  return useSyncExternalStore(subscribe, () => {
    const ended = reader?.get()
    if (ended === undefined) return ''
    return state.entries
      .filter(entry => {
        const run = entry.item.origin.runRef
        return run !== undefined && ended.ended(tenant, session, run)
      })
      .map(entry => entry.key)
      .join('\n')
  })
}

/** The cards as the session can still answer them: those of a run that has ended are no longer drawn, whatever the service still lists. */
function withoutEnded(state: State, ended: string): State {
  if (ended === '') return state
  const keys = new Set(ended.split('\n'))
  return { ...state, entries: state.entries.filter(entry => !keys.has(entry.key)) }
}

function Cards({
  hub,
  tenant,
  text,
  session,
  ended: reader,
}: {
  readonly hub: CardsHub
  readonly tenant: TenantId
  readonly text: string
  readonly session: string
  readonly ended: Reader<RunsEnded> | undefined
}): JSX.Element | null {
  const { driver, state: listed } = useCards(hub, tenant)
  const ended = useEnded(reader, text, session, listed)
  const state = useMemo(() => withoutEnded(listed, ended), [listed, ended])
  const host = useRef<HTMLElement>(null)
  useFocusHandoff(host, region => {
    if (region !== null) lastEditorOf(region)?.focus({ preventScroll: true })
  })
  const sheet = sheetOf(state, session)
  const failed = state.read.kind === 'failed' ? state.read.notice : null
  if (
    sheet.entries.length === 0 &&
    sheet.closed.length === 0 &&
    sheet.recorded.length === 0 &&
    failed === null
  )
    return null
  return (
    <section
      ref={host}
      className="hitl-session-cards"
      role="region"
      aria-label={SESSION_CARDS_LABEL}
      {...humanInterventionSessionCards.props}
    >
      {failed === null ? null : (
        <NoticeLine
          notice={{ kind: failed.kind, text: `这个会话的问题读不出来：${failed.text}` }}
          action={{ label: '重试', icon: RetryIcon, onClick: () => driver.readList() }}
        />
      )}
      <CardArea driver={driver} state={state} group={session} />
    </section>
  )
}

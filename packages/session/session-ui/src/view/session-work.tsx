import { Disclosure } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { refused } from '../model/notices.ts'
import type { QueuedInput, SessionWorkStore } from '../model/session-work.ts'
import { sessionQueue } from '../parts.ts'
import { REREAD_EVERY_MS, usePaced } from './paced.ts'

const because = (outcome: string): string =>
  outcome === 'unavailable' ? '连不上服务。' : refused(outcome, '').text

function useSessionWork(store: SessionWorkStore, tenant: string, session: string, at: unknown) {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  const work = useSyncExternalStore(subscribe, () => store.read(tenant, session))
  const paced = usePaced(at, REREAD_EVERY_MS)
  useEffect(() => {
    void store.refresh(tenant, session)
  }, [store, tenant, session, paced])
  return work
}

const heading = (count: number, more: boolean, moved: boolean): string =>
  `${more ? '至少' : ''}还有 ${count} 句话排着没处理${moved ? '，会在新的工作区里做' : ''}`

const SHOWN = 2

type WorkProps = Readonly<{
  store: SessionWorkStore
  tenant: string
  session: string
  /** The log position last seen; each new one reads again. */
  revision: string | null
}>

/** What the log says of the input accepted at a position: that it waits in line, and that the session was put in another workspace since. */
export type QueueReads = Readonly<{
  inLine: (position: string) => boolean
  movedSince: (position: string) => boolean
}>

function Inputs({ items }: { readonly items: readonly QueuedInput[] }) {
  return (
    <ul className="omne-session-work-list">
      {items.map(input => (
        <li key={input.input}>{input.preview}</li>
      ))}
    </ul>
  )
}

/** The words a person sent while a run was underway that no run took yet: the first ones written out, the rest behind a fold. */
export function SessionWork({
  store,
  tenant,
  session,
  revision,
  inLine,
  movedSince,
}: WorkProps & QueueReads) {
  const pending = useSessionWork(store, tenant, session, revision).pending
  const items =
    pending.kind === 'read'
      ? pending.items.filter(input => input.role === 'user' && inLine(input.position))
      : []
  if (pending.kind === 'unread' || (pending.kind === 'read' && items.length === 0)) return null
  return (
    <section className="omne-session-work" aria-label="排着的话" {...sessionQueue.props}>
      {pending.kind === 'unreadable' ? (
        <p className="omne-session-work-line">还排着哪些话现在读不到：{because(pending.outcome)}</p>
      ) : (
        <>
          <p className="omne-session-work-line">
            {heading(
              items.length,
              pending.more,
              items.some(input => movedSince(input.position)),
            )}
          </p>
          <Inputs items={items.slice(0, SHOWN)} />
          {items.length <= SHOWN ? null : (
            <Disclosure label={`另外 ${items.length - SHOWN} 句`} triggerClassName="text-xs">
              <Inputs items={items.slice(SHOWN)} />
            </Disclosure>
          )}
        </>
      )}
    </section>
  )
}

/** The same inputs as a bare list, for a place that says how many there are itself: a failed run's notice. */
export function QueuedInputs({ store, tenant, session, revision }: WorkProps) {
  const pending = useSessionWork(store, tenant, session, revision).pending
  switch (pending.kind) {
    case 'unread':
      return null
    case 'unreadable':
      return <p className="omne-waiting-note">是哪几条现在读不到：{because(pending.outcome)}</p>
    case 'read':
      return <Inputs items={pending.items} />
  }
}
